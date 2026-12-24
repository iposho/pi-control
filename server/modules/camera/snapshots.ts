import {execFile} from 'node:child_process';
import {copyFile, mkdir, mkdtemp, readdir, rm, stat} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export interface CameraOptions {
  /** Папка с постоянными снимками. */
  snapshotsDir: string;
  /** Внешний скрипт, который делает снимок с камеры. */
  snapshotCommand: string;
  /** Интервал снимков по расписанию в минутах; 0 или не задано — расписание выключено. */
  scheduleMinutes?: number;
  /** Сколько последних снимков хранить; не задано — старые не удаляются. */
  keepSnapshots?: number;
  /** Папка для видеозаписей; не задана — записи видео нет. */
  clipsDir?: string;
  /** Устройство камеры для видео; по умолчанию /dev/video0, как у трансляции. */
  videoDevice?: string;
}

export class CameraError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CameraError';
  }
}

/** Имена снимков: snapshot_ГГГГММДД_ЧЧММСС.jpg. Других файлов сервер не отдаёт. */
const SNAPSHOT_NAME = /^snapshot_(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})\.jpg$/;

export function isSnapshotName(name: string): boolean {
  return SNAPSHOT_NAME.test(name);
}

export function snapshotName(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return (
    `snapshot_${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}.jpg`
  );
}

export interface SnapshotFile {
  name: string;
  capturedAt: Date;
}

/** Самый свежий непустой снимок в папке или null. */
export async function findLatestSnapshot(dir: string): Promise<SnapshotFile | null> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return null;
  }
  // Имя содержит дату и время, поэтому сортировка по имени — сортировка по времени.
  const candidates = names.filter(isSnapshotName).sort().reverse();
  for (const name of candidates) {
    try {
      const info = await stat(path.join(dir, name));
      if (info.isFile() && info.size > 0) {
        return {name, capturedAt: info.mtime};
      }
    } catch {
      // Файл исчез между чтением папки и проверкой — берём следующий.
    }
  }
  return null;
}

/** Запускает скрипт снимка. Подменяется в тестах. */
export type SnapshotRunner = (command: string, args: string[]) => Promise<void>;

export const runSnapshotCommand: SnapshotRunner = (command, args) =>
  new Promise((resolve, reject) => {
    execFile(command, args, {timeout: 90_000, maxBuffer: 1024 * 1024}, (error) => {
      if (error) reject(new CameraError(error.message.split('\n')[0]));
      else resolve();
    });
  });

async function findJpeg(dir: string): Promise<string | null> {
  const entries = await readdir(dir, {withFileTypes: true, recursive: true});
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.jpg') && !entry.name.startsWith('.'))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort();
  return files.at(-1) ?? null;
}

/** Делает новый снимок и кладёт его в папку постоянных снимков. */
export async function takeSnapshot(
  options: CameraOptions,
  run: SnapshotRunner = runSnapshotCommand,
  now: () => Date = () => new Date()
): Promise<SnapshotFile> {
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'pi-control-camera-'));
  try {
    const outputDir = path.join(workDir, 'snapshots');
    const logDir = path.join(workDir, 'logs');
    await mkdir(outputDir, {recursive: true});
    await mkdir(logDir, {recursive: true});

    await run(options.snapshotCommand, ['--output-dir', outputDir, '--log-dir', logDir]);

    const captured = await findJpeg(outputDir);
    if (!captured || (await stat(captured)).size === 0) {
      throw new CameraError('Скрипт снимка не создал файл');
    }
    const capturedAt = now();
    const name = snapshotName(capturedAt);
    await mkdir(options.snapshotsDir, {recursive: true});
    await copyFile(captured, path.join(options.snapshotsDir, name));
    return {name, capturedAt};
  } finally {
    await rm(workDir, {recursive: true, force: true}).catch(() => {});
  }
}
