import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {statfs} from 'node:fs/promises';
import path from 'node:path';
import express, {Router} from 'express';
import type {DownloadItem} from '../../../src/api/client.ts';
import {getUser} from '../../auth.ts';
import {sendError} from '../../errors.ts';
import type {ServerModule} from '../types.ts';

interface Stored extends Omit<DownloadItem, 'mine'> {
  userId: string;
}

export type Quality = '480' | '720' | '1080';
const QUALITIES: Quality[] = ['480', '720', '1080'];
const KEEP_MS = 3 * 24 * 60 * 60_000;
const MAX_ITEMS = 20;
const MAX_FILE = '2000M';
const MIN_FREE_BYTES = 4 * 1024 ** 3;

/**
 * Ссылка, которую можно отдавать yt-dlp: только http(s) и только на сайт в интернете.
 * Адреса домашней сети и самого сервера отклоняются.
 */
export function cleanUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 2000) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  if (!host.includes('.') || /^[\d.]+$/.test(host) || host.includes(':') || host.startsWith('[')) return null;
  if (/(^|\.)(localhost|local|lan|internal|home|arpa|test)$/.test(host)) return null;
  return url.toString();
}

export function formatArgs(format: DownloadItem['format'], quality: Quality): string[] {
  if (format === 'audio') return ['-x', '--audio-format', 'mp3', '--audio-quality', '0'];
  return [
    '-f',
    `bestvideo[height<=${quality}][ext=mp4]+bestaudio[ext=m4a]/best[height<=${quality}][ext=mp4]/best[height<=${quality}]/best`,
    '--merge-output-format',
    'mp4',
  ];
}

/** Строка вывода yt-dlp → что из неё понятно. */
export function parseLine(line: string): {title?: string; progress?: number; error?: string} {
  if (line.startsWith('TITLE:')) return {title: line.slice(6).trim().slice(0, 200)};
  const percent = /\[download\]\s+([\d.]+)%/.exec(line);
  if (percent) return {progress: Math.min(100, Number(percent[1]))};
  if (line.startsWith('ERROR:')) return {error: line.slice(6).trim().slice(0, 300)};
  return {};
}

/** Запускает загрузку в папку `dir`. Подменяется в тестах. */
export type Downloader = (
  args: {url: string; dir: string; format: DownloadItem['format']; quality: Quality},
  onLine: (line: string) => void,
  signal: AbortSignal
) => Promise<void>;

export function createYtDlp(command: string): Downloader {
  return ({url, dir, format, quality}, onLine, signal) =>
    new Promise<void>((resolve, reject) => {
      const child = spawn(
        command,
        [
          '--ignore-config', '--no-playlist', '--newline', '--progress', '--no-colors',
          // YouTube требует выполнять его скрипты; для этого yt-dlp получает тот же Node.js, что и сервер.
          '--js-runtimes', `node:${process.execPath}`,
          '--print', 'before_dl:TITLE:%(title)s',
          '--max-filesize', MAX_FILE,
          '-P', dir,
          '-o', '%(title).100B [%(id)s].%(ext)s',
          ...formatArgs(format, quality),
          // Всё после «--» — адрес, а не параметр.
          '--', url,
        ],
        {stdio: ['ignore', 'pipe', 'pipe'], signal, timeout: 45 * 60_000}
      );
      let rest = '';
      const onData = (chunk: Buffer) => {
        const lines = (rest + chunk.toString('utf8')).split(/[\r\n]+/);
        rest = lines.pop() ?? '';
        lines.filter(Boolean).forEach(onLine);
      };
      child.stdout.on('data', onData);
      child.stderr.on('data', onData);
      child.on('error', (error) => reject(error));
      child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`yt-dlp завершился с кодом ${code}`))));
    });
}

export function createDownloadsModule(options: {
  /** Папка для файлов и списка загрузок; null — раздел работает в памяти (тесты без файлов не обойдутся). */
  dir: string;
  downloader?: Downloader;
  command?: string;
  freeBytes?: () => Promise<number>;
  now?: () => number;
}): ServerModule {
  const downloader = options.downloader ?? createYtDlp(options.command ?? 'yt-dlp');
  const now = options.now ?? Date.now;
  const listFile = path.join(options.dir, 'downloads.json');
  const freeBytes =
    options.freeBytes ?? (async () => { const info = await statfs(options.dir); return info.bavail * info.bsize; });
  let items: Stored[] = [];
  const aborts = new Map<string, AbortController>();
  let busy = false;

  mkdirSync(options.dir, {recursive: true});
  try {
    items = JSON.parse(readFileSync(listFile, 'utf8')) as Stored[];
    for (const item of items) {
      if (item.status === 'queued' || item.status === 'running') {
        // Сервер перезапустился посреди загрузки.
        item.status = 'error';
        item.message = 'Загрузка прервана перезапуском сервера';
        item.finishedAt = new Date(now()).toISOString();
      }
    }
  } catch {
    // Списка ещё нет.
  }

  const save = () => {
    try {
      writeFileSync(listFile, JSON.stringify(items));
    } catch (error) {
      console.error('[downloads] список не сохранён:', error);
    }
  };
  const folder = (id: string) => path.join(options.dir, id);
  const drop = (id: string) => {
    aborts.get(id)?.abort();
    rmSync(folder(id), {recursive: true, force: true});
    items = items.filter((item) => item.id !== id);
  };
  /** Удаляет старые загрузки: файлы хранятся три дня. */
  const prune = () => {
    const before = items.length;
    for (const item of [...items]) {
      const done = item.finishedAt ? Date.parse(item.finishedAt) : null;
      if (done !== null && now() - done > KEEP_MS) drop(item.id);
    }
    while (items.length > MAX_ITEMS) {
      const oldest = [...items].reverse().find((item) => item.status === 'done' || item.status === 'error');
      if (!oldest) break;
      drop(oldest.id);
    }
    if (items.length !== before) save();
  };

  /** Загрузки идут по одной: Raspberry Pi не тянет несколько перекодирований сразу. */
  const pump = async (): Promise<void> => {
    if (busy) return;
    const item = items.findLast((candidate) => candidate.status === 'queued');
    if (!item) return;
    busy = true;
    item.status = 'running';
    item.message = 'Получаю сведения о ролике...';
    save();
    const abort = new AbortController();
    aborts.set(item.id, abort);
    let failure: string | null = null;
    try {
      mkdirSync(folder(item.id), {recursive: true});
      await downloader(
        {url: item.url, dir: folder(item.id), format: item.format, quality: item.quality as Quality},
        (line) => {
          const parsed = parseLine(line);
          if (parsed.title) item.title = parsed.title;
          if (parsed.progress !== undefined) {
            item.progress = parsed.progress;
            item.message = 'Скачиваю...';
          }
          if (parsed.error) failure = parsed.error;
        },
        abort.signal
      );
      const file = readdirSync(folder(item.id)).find((name) => !name.endsWith('.part') && !name.endsWith('.ytdl'));
      if (!file) throw new Error('Файл не получен: возможно, он больше 2 ГБ');
      item.fileName = file;
      item.sizeBytes = statSync(path.join(folder(item.id), file)).size;
      item.status = 'done';
      item.progress = 100;
      item.message = 'Готово';
    } catch (error) {
      item.status = 'error';
      item.message = failure ?? (error instanceof Error ? error.message : 'Загрузка не удалась');
      rmSync(folder(item.id), {recursive: true, force: true});
      console.error('[downloads]', item.message);
    } finally {
      aborts.delete(item.id);
      item.finishedAt = new Date(now()).toISOString();
      busy = false;
      if (items.includes(item)) save();
      void pump();
    }
  };

  return {
    id: 'downloads',
    title: 'Загрузки',
    createRouter() {
      const router = Router();
      router.use(express.json({limit: '8kb'}));
      prune();
      setInterval(prune, 60 * 60_000).unref();

      const view = (item: Stored, userId: string): DownloadItem => {
        const {userId: owner, ...rest} = item;
        return {...rest, mine: owner === userId};
      };

      /** GET /api/v1/downloads — загрузки, новые первыми */
      router.get('/', (_req, res) => {
        const user = getUser(res);
        res.json(items.map((item) => view(item, user.id)));
      });

      /** POST /api/v1/downloads {url, format, quality?} — поставить ролик в очередь */
      router.post('/', async (req, res) => {
        const body = (req.body ?? {}) as Record<string, unknown>;
        const url = cleanUrl(body.url);
        if (!url) return sendError(res, 400, 'BAD_REQUEST', 'Нужна ссылка на страницу с видео в интернете (http или https)');
        if (body.format !== 'video' && body.format !== 'audio') return sendError(res, 400, 'BAD_REQUEST', 'Формат — видео или звук');
        const quality = body.quality === undefined ? '720' : body.quality;
        if (!QUALITIES.includes(quality as Quality)) return sendError(res, 400, 'BAD_REQUEST', 'Качество — 480, 720 или 1080');
        if (items.filter((item) => item.status === 'queued' || item.status === 'running').length >= 5) {
          return sendError(res, 409, 'BAD_REQUEST', 'В очереди уже пять загрузок, дождитесь их');
        }
        if ((await freeBytes().catch(() => Infinity)) < MIN_FREE_BYTES) {
          return sendError(res, 409, 'BAD_REQUEST', 'На диске меньше 4 ГБ свободного места — сначала освободите его');
        }
        const user = getUser(res);
        const item: Stored = {
          id: randomUUID(), userId: user.id, url, title: null, format: body.format, quality: quality as Quality,
          status: 'queued', progress: null, message: 'В очереди', fileName: null, sizeBytes: null,
          createdAt: new Date(now()).toISOString(), finishedAt: null,
        };
        items.unshift(item);
        prune();
        save();
        void pump();
        res.status(202).json(view(item, user.id));
      });

      /** GET /api/v1/downloads/:id/file — готовый файл */
      router.get('/:id/file', (req, res) => {
        const item = items.find((candidate) => candidate.id === req.params.id);
        if (!item || item.status !== 'done' || !item.fileName) return sendError(res, 404, 'NOT_FOUND', 'Файл не найден');
        res.download(path.resolve(folder(item.id), item.fileName), item.fileName, (error) => {
          if (error && !res.headersSent) sendError(res, 404, 'NOT_FOUND', 'Файл не найден');
        });
      });

      /** DELETE /api/v1/downloads/:id — отменить загрузку или удалить файл */
      router.delete('/:id', (req, res) => {
        const user = getUser(res);
        const item = items.find((candidate) => candidate.id === req.params.id);
        if (!item) return sendError(res, 404, 'NOT_FOUND', 'Загрузка не найдена');
        if (item.userId !== user.id && user.role !== 'superuser') {
          return sendError(res, 403, 'FORBIDDEN', 'Чужую загрузку может удалить только суперпользователь');
        }
        drop(item.id);
        save();
        res.json({ok: true, message: 'Удалено'});
      });

      return router;
    },
  };
}
