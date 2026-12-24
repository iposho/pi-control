import {execFile, spawn} from 'node:child_process';
import {access, constants, lstat, readdir, stat, unlink} from 'node:fs/promises';
import path from 'node:path';
import express, {Router} from 'express';
import type {BackupFile, BackupsInfo} from '../../../src/api/client.ts';
import {getUser, requireSuperuser} from '../../auth.ts';
import {sendError} from '../../errors.ts';
import type {JobStore, JobTask} from '../../jobs.ts';
import type {ServerModule} from '../types.ts';
import {applySchedule, cleanChange, type CrontabRunner, readSchedule, ScheduleError} from './schedule.ts';
import {DEFAULT_SETTINGS, readSettings, validateSettings, writeSettings} from './settings.ts';
import {indexFile, indexInfo, indexTask, memberName, restoreTask, searchIndex} from './restore.ts';

export interface BackupsConfig {
  /** Папка с локальными копиями. */
  dir: string;
  /** Скрипт, который делает копию. */
  command: string;
  /** Хранилище rclone с копиями (например, `drive-crypt:`); пусто — не показывать. */
  remote: string;
  /** Хранилище rclone, у которого спрашивать свободное место; пусто — не показывать. */
  quotaRemote: string;
  /** Файл настроек, который читает скрипт копирования; не задан — настройки из приложения не меняются. */
  settingsFile?: string;
  /** Доступ к crontab; не задан — расписание только для чтения и неизвестно. */
  crontab?: CrontabRunner;
  /** Куда сохранять crontab перед изменением. */
  crontabBackupFile?: string;
  /** Где держать оглавления копий; не задано — доставать файлы из копий нельзя. */
  indexDir?: string;
  /** Куда распаковывать то, что достали из копии. */
  restoreDir?: string;
}

/** Запускает команду и возвращает вывод; null — команда не удалась. Подменяется в тестах. */
export type Run = (command: string, args: string[]) => Promise<string | null>;

const realRun: Run = (command, args) =>
  new Promise((resolve) => {
    execFile(command, args, {timeout: 30_000, maxBuffer: 4 * 1024 * 1024}, (error, stdout) => resolve(error ? null : stdout));
  });

const ARCHIVE = /^[\w.-]+\.(tar\.gz|tgz|sql\.gz|gz|zip)$/;

/** Имя копии, которую разрешено удалять: строже, чем в списке, и без единого разделителя пути. */
const DELETABLE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,150}\.(tar\.gz|tgz|sql\.gz|gz|zip)$/;

export function isDeletableName(name: unknown): name is string {
  return typeof name === 'string' && DELETABLE.test(name) && !name.includes('..');
}

/** Адрес файла в хранилище rclone: `drive-crypt:` + имя или `drive:папка` + `/` + имя. */
export function remotePath(remote: string, name: string): string {
  return remote.endsWith(':') || remote.endsWith('/') ? remote + name : `${remote}/${name}`;
}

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

/**
 * Сколько байт свободно в хранилище копий; null — rclone не ответил или ответ не разобрать.
 * Вызов медленный (секунды): тот, кто зовёт, сам следит, чтобы не делать это часто.
 */
export async function readDriveFree(quotaRemote: string, run: Run = realRun): Promise<number | null> {
  return parseQuota(await run('rclone', ['about', quotaRemote, '--json']))?.freeBytes ?? null;
}

export function createBackupsModule(options: BackupsConfig & {jobs: JobStore; run?: Run; task?: JobTask}): ServerModule {
  const run = options.run ?? realRun;
  // Список в облаке и квота меняются раз в сутки, а rclone отвечает секунды.
  let cloud: {at: number; remote: BackupFile[] | null; quota: BackupsInfo['quota']} | null = null;

  let scheduleQueue: Promise<unknown> = Promise.resolve();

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
        const superuser = getUser(res).role === 'superuser';
        const info: BackupsInfo = {local, remote, quota, canRun: runnable && superuser, canManage: superuser};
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

      // Копию запускает не только приложение: по расписанию её делает cron, и сервер о ней не знает.
      // Поэтому кроме своей задачи ищем сам процесс скрипта.
      const scriptPattern = `(^|/| )(ba)?sh ${options.command.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( |$)`;
      const backupRunning = async () =>
        options.jobs.active()?.kind === 'backup' || Boolean((await run('pgrep', ['-f', scriptPattern]))?.trim());
      const busy = 'Сейчас делается резервная копия. Дождитесь её окончания и повторите.';

      /** DELETE /api/v1/backups/local/:name — удалить копию с сервера */
      router.delete('/local/:name', requireSuperuser, async (req, res) => {
        const name = req.params.name;
        if (!isDeletableName(name)) return sendError(res, 400, 'BAD_REQUEST', 'Такое имя копии не подходит');
        if (await backupRunning()) return sendError(res, 409, 'BAD_REQUEST', busy);
        if (!(await readLocal(options.dir)).some((file) => file.name === name)) {
          return sendError(res, 404, 'NOT_FOUND', 'Такой копии на сервере нет. Обновите список.');
        }
        const dir = path.resolve(options.dir);
        const target = path.resolve(dir, name);
        try {
          // Только обычный файл прямо в папке копий: ни подпапок, ни ссылок.
          if (path.dirname(target) !== dir || !(await lstat(target)).isFile()) {
            return sendError(res, 400, 'BAD_REQUEST', 'Это не файл копии');
          }
          await unlink(target);
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          return sendError(
            res, 500, 'SERVER',
            code === 'EACCES' || code === 'EPERM'
              ? 'Серверу не хватает прав удалить этот файл. Удалите его на сервере вручную.'
              : 'Не удалось удалить копию. Обновите список и попробуйте ещё раз.'
          );
        }
        res.json({ok: true, message: `Копия ${name} удалена с сервера`});
      });

      /** DELETE /api/v1/backups/remote/:name — убрать копию из облака в корзину Google Drive */
      router.delete('/remote/:name', requireSuperuser, async (req, res) => {
        const name = req.params.name;
        if (!isDeletableName(name)) return sendError(res, 400, 'BAD_REQUEST', 'Такое имя копии не подходит');
        if (!options.remote) return sendError(res, 404, 'NOT_FOUND', 'Облако для копий не настроено');
        if (await backupRunning()) return sendError(res, 409, 'BAD_REQUEST', busy);
        // Список берём свежий, а не из памяти: удаляем только то, что в облаке есть прямо сейчас.
        const listed = parseRemote(await run('rclone', ['lsjson', options.remote, '--files-only']));
        if (!listed) return sendError(res, 500, 'SERVER', 'Облако не ответило. Попробуйте позже.');
        if (!listed.some((file) => file.name === name)) {
          cloud = null;
          return sendError(res, 404, 'NOT_FOUND', 'Такой копии в облаке нет. Обновите список.');
        }
        // Без --drive-use-trash=false: файл уходит в корзину Google Drive, откуда его можно вернуть.
        const deleted = await run('rclone', ['deletefile', remotePath(options.remote, name)]);
        cloud = null;
        if (deleted === null) return sendError(res, 500, 'SERVER', 'Облако не удалило копию. Попробуйте позже.');
        res.json({ok: true, message: `Копия ${name} перенесена в корзину Google Drive`});
      });

      /* ---------- Достать файл или папку из копии ---------- */

      /** Проверяет имя и находит копию на сервере; null — ответ с ошибкой уже отправлен. */
      const localArchive = async (name: string, res: express.Response): Promise<{archive: string; index: string} | null> => {
        if (!options.indexDir || !options.restoreDir) {
          sendError(res, 404, 'NOT_FOUND', 'Восстановление на этом сервере не настроено');
          return null;
        }
        if (!isDeletableName(name) || !(await readLocal(options.dir)).some((file) => file.name === name)) {
          sendError(res, 404, 'NOT_FOUND', 'Такой копии на сервере нет. Обновите список.');
          return null;
        }
        return {archive: path.join(path.resolve(options.dir), name), index: indexFile(options.indexDir, name)};
      };

      /** GET /api/v1/backups/local/:name/index — прочитано ли оглавление копии */
      router.get('/local/:name/index', requireSuperuser, async (req, res) => {
        const found = await localArchive(String(req.params.name), res);
        if (found) res.json(await indexInfo(found.index));
      });

      /** POST /api/v1/backups/local/:name/index — прочитать оглавление (минута-две) */
      router.post('/local/:name/index', requireSuperuser, async (req, res) => {
        const found = await localArchive(String(req.params.name), res);
        if (!found) return;
        if (await backupRunning()) return sendError(res, 409, 'BAD_REQUEST', busy);
        const job = options.jobs.start('backupIndex', 'Открываю копию...', indexTask(found.archive, found.index));
        if (!job) return sendError(res, 409, 'BAD_REQUEST', 'Уже выполняется другая задача. Дождитесь её завершения.');
        res.status(202).json({jobId: job.id});
      });

      /** GET /api/v1/backups/local/:name/files?q=…&dir=… — что лежит в копии */
      router.get('/local/:name/files', requireSuperuser, async (req, res) => {
        const found = await localArchive(String(req.params.name), res);
        if (!found) return;
        if (!(await indexInfo(found.index)).indexed) return sendError(res, 409, 'BAD_REQUEST', 'Сначала прочитайте оглавление копии');
        const text = (value: unknown) => (typeof value === 'string' ? value.slice(0, 300) : '');
        res.json(await searchIndex(found.index, {query: text(req.query.q), dir: text(req.query.dir)}));
      });

      /** POST /api/v1/backups/local/:name/restore — достать файл или папку в отдельную папку */
      router.post('/local/:name/restore', requireSuperuser, express.json({limit: '4kb'}), async (req, res) => {
        const name = String(req.params.name);
        const found = await localArchive(name, res);
        if (!found) return;
        const wanted = (req.body as {path?: unknown} | undefined)?.path;
        if (typeof wanted !== 'string' || wanted === '' || wanted.length > 1000 || wanted.split('/').includes('..')) {
          return sendError(res, 400, 'BAD_REQUEST', 'Укажите файл или папку из копии');
        }
        if (!(await indexInfo(found.index)).indexed) return sendError(res, 409, 'BAD_REQUEST', 'Сначала прочитайте оглавление копии');
        // Достаём только то, что есть в оглавлении: имя для tar берётся оттуда, а не из запроса.
        const member = await memberName(found.index, wanted);
        if (member === null) return sendError(res, 404, 'NOT_FOUND', 'В этой копии такого нет');
        if (await backupRunning()) return sendError(res, 409, 'BAD_REQUEST', busy);
        const destination = path.join(options.restoreDir as string, name.replace(/\.tar\.gz$/, ''));
        const job = options.jobs.start('restore', 'Открываю копию...', restoreTask(found.archive, member, destination));
        if (!job) return sendError(res, 409, 'BAD_REQUEST', 'Уже выполняется другая задача. Дождитесь её завершения.');
        res.status(202).json({jobId: job.id, destination});
      });

      /** GET /api/v1/backups/settings — настройки скрипта копирования */
      router.get('/settings', async (_req, res) => {
        try {
          res.json(options.settingsFile ? await readSettings(options.settingsFile) : {...DEFAULT_SETTINGS});
        } catch {
          sendError(res, 500, 'SERVER', 'Файл настроек копирования не читается. Проверьте его на сервере.');
        }
      });

      /** PUT /api/v1/backups/settings — сохранить настройки; действуют со следующей копии */
      router.put('/settings', requireSuperuser, express.json({limit: '16kb'}), async (req, res) => {
        const checked = validateSettings(req.body);
        if (!checked.ok) return sendError(res, 400, 'BAD_REQUEST', checked.message);
        if (!options.settingsFile) return sendError(res, 500, 'SERVER', 'На сервере не задан файл настроек копирования.');
        try {
          await writeSettings(options.settingsFile, checked.settings);
        } catch {
          return sendError(res, 500, 'SERVER', 'Не удалось записать настройки копирования. Проверьте права на папку данных.');
        }
        res.json(checked.settings);
      });

      const noCrontab = {editable: false, reason: 'Расписание на этом сервере приложению недоступно.', enabled: null, time: null, days: null};

      /** GET /api/v1/backups/schedule — когда копия делается сама */
      router.get('/schedule', async (_req, res) => {
        res.json(options.crontab ? await readSchedule(options.crontab, options.command) : noCrontab);
      });

      /** PUT /api/v1/backups/schedule {enabled, time, days} — изменить расписание в crontab */
      router.put('/schedule', requireSuperuser, express.json({limit: '4kb'}), async (req, res) => {
        const change = cleanChange(req.body);
        if (!change) return sendError(res, 400, 'BAD_REQUEST', 'Расписание не разобрать: нужно время ЧЧ:ММ и дни недели');
        const {crontab, crontabBackupFile} = options;
        if (!crontab || !crontabBackupFile) return sendError(res, 409, 'BAD_REQUEST', noCrontab.reason);
        // Изменения идут строго по одному: два одновременных запроса не должны перечитать и переписать crontab вперемешку.
        const result = scheduleQueue.then(() =>
          applySchedule({crontab, command: options.command, backupFile: crontabBackupFile, change})
        );
        scheduleQueue = result.catch(() => {});
        try {
          res.json(await result);
        } catch (error) {
          if (error instanceof ScheduleError) return sendError(res, error.status, error.status === 409 ? 'BAD_REQUEST' : 'SERVER', error.message);
          sendError(res, 500, 'SERVER', 'Не удалось изменить расписание. Ничего не изменено.');
        }
      });

      return router;
    },
  };
}
