import {execFile, spawn} from 'node:child_process';
import {access, constants, readdir, stat} from 'node:fs/promises';
import path from 'node:path';
import {Router} from 'express';
import type {BackupFile, BackupsInfo} from '../../../src/api/client.ts';
import {getUser, requireSuperuser} from '../../auth.ts';
import {sendError} from '../../errors.ts';
import type {JobStore, JobTask} from '../../jobs.ts';
import type {ServerModule} from '../types.ts';

export interface BackupsConfig {
  /** Папка с локальными копиями. */
  dir: string;
  /** Скрипт, который делает копию. */
  command: string;
  /** Хранилище rclone с копиями (например, `drive-crypt:`); пусто — не показывать. */
  remote: string;
  /** Хранилище rclone, у которого спрашивать свободное место; пусто — не показывать. */
  quotaRemote: string;
}

/** Запускает команду и возвращает вывод; null — команда не удалась. Подменяется в тестах. */
export type Run = (command: string, args: string[]) => Promise<string | null>;

const realRun: Run = (command, args) =>
  new Promise((resolve) => {
    execFile(command, args, {timeout: 30_000, maxBuffer: 4 * 1024 * 1024}, (error, stdout) => resolve(error ? null : stdout));
  });

const ARCHIVE = /^[\w.-]+\.(tar\.gz|tgz|sql\.gz|gz|zip)$/;

export async function readLocal(dir: string): Promise<BackupFile[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const files: BackupFile[] = [];
  for (const name of names.filter((item) => ARCHIVE.test(item))) {
    try {
      const info = await stat(path.join(dir, name));
      if (info.isFile()) files.push({name, sizeBytes: info.size, at: info.mtime.toISOString()});
    } catch {
      // Файл исчез между чтением папки и запросом — пропускаем.
    }
  }
  return files.sort((a, b) => b.at.localeCompare(a.at));
}

/** Вывод `rclone lsjson` → список копий; null — вывод не разобрать. */
export function parseRemote(output: string | null): BackupFile[] | null {
  if (output === null) return null;
  try {
    const items = JSON.parse(output) as {Name?: unknown; Size?: unknown; ModTime?: unknown}[];
    return items
      .filter((item) => typeof item.Name === 'string' && typeof item.Size === 'number' && typeof item.ModTime === 'string')
      .map((item) => ({name: item.Name as string, sizeBytes: item.Size as number, at: new Date(item.ModTime as string).toISOString()}))
      .sort((a, b) => b.at.localeCompare(a.at));
  } catch {
    return null;
  }
}

/** Вывод `rclone about --json` → место в хранилище. */
export function parseQuota(output: string | null): BackupsInfo['quota'] {
  if (output === null) return null;
  try {
    const data = JSON.parse(output) as Record<string, unknown>;
    const {total, used, free} = data;
    if (typeof total !== 'number' || typeof used !== 'number' || typeof free !== 'number') return null;
    return {totalBytes: total, usedBytes: used, freeBytes: free};
  } catch {
    return null;
  }
}

// Управляющие последовательности терминала: скрипт раскрашивает свой вывод.
const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;

/** Задача «сделать копию»: запускает скрипт и передаёт его строки как ход работы. */
export function backupTask(command: string, timeoutMs = 90 * 60_000): JobTask {
  return (progress) =>
    new Promise<string>((resolve, reject) => {
      const child = spawn(command, [], {stdio: ['ignore', 'pipe', 'pipe']});
      const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMs);
      let last = '';
      const onData = (chunk: Buffer) => {
        const lines = chunk.toString('utf8').replace(ANSI, '').split(/[\r\n]+/).map((line) => line.trim()).filter(Boolean);
        const line = lines.at(-1);
        if (!line) return;
        // Метка времени в начале строки приложению не нужна.
        last = line.replace(/^\[\d{2}:\d{2}:\d{2}\]\s*/, '').slice(0, 200);
        progress(last);
      };
      child.stdout.on('data', onData);
      child.stderr.on('data', onData);
      child.on('error', (error) => {
        clearTimeout(timer);
        reject(new Error(`Скрипт копирования не запустился: ${error.message}`));
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve('Резервная копия создана');
        else reject(new Error(last ? `Копирование не удалось: ${last}` : 'Копирование не удалось'));
      });
    });
}

export function createBackupsModule(options: BackupsConfig & {jobs: JobStore; run?: Run; task?: JobTask}): ServerModule {
  const run = options.run ?? realRun;
  // Список в облаке и квота меняются раз в сутки, а rclone отвечает секунды.
  let cloud: {at: number; remote: BackupFile[] | null; quota: BackupsInfo['quota']} | null = null;

  const readCloud = async () => {
    if (cloud && Date.now() - cloud.at < 5 * 60_000) return cloud;
    const [remote, quota] = await Promise.all([
      options.remote ? run('rclone', ['lsjson', options.remote, '--files-only']).then(parseRemote) : null,
      options.quotaRemote ? run('rclone', ['about', options.quotaRemote, '--json']).then(parseQuota) : null,
    ]);
    cloud = {at: Date.now(), remote, quota};
    return cloud;
  };

  return {
    id: 'backups',
    title: 'Резервные копии',
    internal: true,
    createRouter() {
      const router = Router();

      /** GET /api/v1/backups — копии на сервере и в облаке */
      router.get('/', async (_req, res) => {
        const [local, {remote, quota}, runnable] = await Promise.all([
          readLocal(options.dir),
          readCloud(),
          access(options.command, constants.X_OK).then(() => true, () => false),
        ]);
        const info: BackupsInfo = {local, remote, quota, canRun: runnable && getUser(res).role === 'superuser'};
        res.json(info);
      });

      /** POST /api/v1/backups/run — сделать копию сейчас */
      router.post('/run', requireSuperuser, (_req, res) => {
        const task = options.task ?? backupTask(options.command);
        const job = options.jobs.start('backup', 'Запускаю резервное копирование...', async (progress) => {
          try {
            return await task(progress);
          } finally {
            cloud = null;
          }
        });
        if (!job) return sendError(res, 409, 'BAD_REQUEST', 'Уже выполняется другая задача. Дождитесь её завершения.');
        res.status(202).json({jobId: job.id});
      });

      return router;
    },
  };
}
