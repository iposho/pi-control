import {execFile} from 'node:child_process';
import {mkdir, readdir, rename, rm, stat, unlink} from 'node:fs/promises';
import path from 'node:path';
import {CameraError} from './snapshots.ts';

/** Длительности записи на выбор. Произвольную задать нельзя: камера одна, и её ждут снимки. */
export const VIDEO_SECONDS = [5, 10, 30] as const;
export type VideoSeconds = (typeof VIDEO_SECONDS)[number];

export function isVideoSeconds(value: unknown): value is VideoSeconds {
  return VIDEO_SECONDS.some((seconds) => seconds === value);
}

/** Сколько последних записей хранить: старые удаляются сами, диск не забивается. */
export const KEEP_CLIPS = 10;

/** Имена записей: clip_ГГГГММДД_ЧЧММСС_10s.mp4. Других файлов сервер не отдаёт и не удаляет. */
const CLIP_NAME = /^clip_(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})_(\d{1,2})s\.mp4$/;

export function isClipName(name: string): boolean {
  return CLIP_NAME.test(name);
}

export function clipName(date: Date, seconds: number): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return (
    `clip_${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}_${seconds}s.mp4`
  );
}

export interface ClipFile {
  name: string;
  sizeBytes: number;
  /** Когда началась запись — из имени файла, по часам сервера. */
  recordedAt: string;
  seconds: number;
}

/** Записи в папке, новые сверху. Пустые и недописанные файлы не показываются. */
export async function listClips(dir: string): Promise<ClipFile[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const clips: ClipFile[] = [];
  // Имя содержит дату и время, поэтому сортировка по имени — сортировка по времени.
  for (const name of names.filter(isClipName).sort().reverse()) {
    const match = CLIP_NAME.exec(name) as RegExpExecArray;
    try {
      const info = await stat(path.join(dir, name));
      if (!info.isFile() || info.size === 0) continue;
      const [year, month, day, hour, minute, second, seconds] = match.slice(1).map(Number);
      clips.push({
        name,
        sizeBytes: info.size,
        recordedAt: new Date(year, month - 1, day, hour, minute, second).toISOString(),
        seconds,
      });
    } catch {
      // Файл исчез между чтением папки и проверкой.
    }
  }
  return clips;
}

/** Оставляет `keep` самых свежих записей; остальное в папке не трогается. */
export async function pruneClips(dir: string, keep: number): Promise<string[]> {
  if (keep < 1) return [];
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const removed: string[] = [];
  for (const name of names.filter(isClipName).sort().reverse().slice(keep)) {
    try {
      await unlink(path.join(dir, name));
      removed.push(name);
    } catch {
      // Уже удалён.
    }
  }
  return removed;
}

/** Пишет видео с камеры в файл. Подменяется в тестах. */
export type VideoRecorder = (device: string, seconds: number, outFile: string) => Promise<void>;

/**
 * Запись через ffmpeg, как у бота: камера отдаёт MJPEG, на выходе H.264 в mp4 — его играет
 * любой браузер. Звука у камеры нет, пустую дорожку (бот добавлял её для Telegram) не пишем.
 * `+faststart` переносит оглавление в начало файла: видео начинает играть, не скачавшись целиком.
 */
export const recordWithFfmpeg: VideoRecorder = (device, seconds, outFile) =>
  new Promise((resolve, reject) => {
    execFile(
      'ffmpeg',
      ['-hide_banner', '-loglevel', 'error', '-y',
        '-f', 'v4l2', '-input_format', 'mjpeg', '-video_size', '1280x720', '-t', String(seconds), '-i', device,
        '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-b:v', '1M',
        '-movflags', '+faststart', '-f', 'mp4', outFile],
      // Запас сверх длительности — на открытие камеры и дозапись файла.
      {timeout: (seconds + 30) * 1000, maxBuffer: 1024 * 1024},
      (error) => {
        if (error) reject(new CameraError(error.message.split('\n')[0]));
        else resolve();
      }
    );
  });

/**
 * Записывает видео в папку и возвращает имя файла. Пишет во временный файл и переименовывает:
 * недописанная запись не попадает в список и не отдаётся приложению.
 */
export async function recordClip(
  options: {dir: string; device: string; seconds: number; keep?: number},
  record: VideoRecorder = recordWithFfmpeg,
  now: () => Date = () => new Date()
): Promise<string> {
  await mkdir(options.dir, {recursive: true});
  const name = clipName(now(), options.seconds);
  const partial = path.join(options.dir, `.${name}.partial`);
  try {
    await record(options.device, options.seconds, partial);
    if ((await stat(partial)).size === 0) throw new CameraError('ffmpeg создал пустой файл');
    await rename(partial, path.join(options.dir, name));
  } catch (error) {
    await rm(partial, {force: true}).catch(() => {});
    if (error instanceof CameraError) throw error;
    throw new CameraError(error instanceof Error ? error.message : String(error));
  }
  await pruneClips(options.dir, options.keep ?? KEEP_CLIPS);
  return name;
}
