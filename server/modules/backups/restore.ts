import {spawn} from 'node:child_process';
import {createReadStream, createWriteStream} from 'node:fs';
import {mkdir, rename, stat, unlink} from 'node:fs/promises';
import path from 'node:path';
import {createInterface} from 'node:readline';
import type {BackupEntry} from '../../../src/api/client.ts';
import type {JobTask} from '../../jobs.ts';

/** Где лежит оглавление копии: список её файлов, по строке на файл. */
export function indexFile(indexDir: string, archiveName: string): string {
  return path.join(indexDir, `${archiveName}.list`);
}

export async function indexInfo(file: string): Promise<{indexed: boolean; at: string | null}> {
  try {
    return {indexed: true, at: (await stat(file)).mtime.toISOString()};
  } catch {
    return {indexed: false, at: null};
  }
}

const tail = (text: string) => text.trim().split('\n').at(-1)?.slice(0, 200) ?? '';

/**
 * Задача «прочитать оглавление»: tar проходит весь архив и выписывает имена файлов.
 * Архив в пару гигабайт читается минуту-две, поэтому это задача, а не запрос.
 */
export function indexTask(archive: string, file: string): JobTask {
  return async (progress) => {
    await mkdir(path.dirname(file), {recursive: true});
    const partial = `${file}.part`;
    const count = await new Promise<number>((resolve, reject) => {
      const child = spawn('tar', ['-tzf', archive], {stdio: ['ignore', 'pipe', 'pipe']});
      const out = createWriteStream(partial, {mode: 0o600});
      let lines = 0;
      let errors = '';
      child.stdout.on('data', (chunk: Buffer) => {
        for (const byte of chunk) if (byte === 10) lines++;
        out.write(chunk);
        if (lines % 5000 < 50) progress(`Читаю оглавление: ${lines} файлов...`);
      });
      child.stderr.on('data', (chunk: Buffer) => (errors += chunk.toString('utf8')));
      child.on('error', (error) => reject(new Error(`tar не запустился: ${error.message}`)));
      child.on('close', (code) => {
        out.end(() => (code === 0 ? resolve(lines) : reject(new Error(`Копию не удалось прочитать: ${tail(errors) || 'архив повреждён'}`))));
      });
    }).catch(async (error) => {
      await unlink(partial).catch(() => {});
      throw error;
    });
    await rename(partial, file);
    return `Оглавление готово: ${count} файлов`;
  };
}

/** Столько строк показываем за раз: больше на телефоне не прочитать. */
export const SEARCH_LIMIT = 100;

/**
 * Ищет в оглавлении. Пустой запрос и `dir` — содержимое папки (один уровень);
 * запрос — файлы и папки, в пути которых он встречается, без учёта регистра.
 */
export async function searchIndex(
  file: string,
  options: {query?: string; dir?: string; limit?: number}
): Promise<{entries: BackupEntry[]; more: boolean}> {
  const limit = options.limit ?? SEARCH_LIMIT;
  const query = (options.query ?? '').trim().toLowerCase();
  const dir = (options.dir ?? '').replace(/^\/+/, '');
  const prefix = dir === '' || dir.endsWith('/') ? dir : `${dir}/`;
  const found = new Map<string, BackupEntry>();
  let more = false;
  const lines = createInterface({input: createReadStream(file, 'utf8'), crlfDelay: Infinity});
  for await (const raw of lines) {
    const line = raw.replace(/^\.\//, '');
    if (line === '' || line === './') continue;
    let entryPath: string;
    if (query) {
      if (!line.toLowerCase().includes(query)) continue;
      entryPath = line;
    } else {
      if (!line.startsWith(prefix) || line === prefix) continue;
      // Один уровень: «a/b/c.txt» внутри «a/» показывается как папка «a/b/».
      const rest = line.slice(prefix.length);
      const slash = rest.indexOf('/');
      entryPath = slash === -1 ? line : prefix + rest.slice(0, slash + 1);
    }
    if (found.has(entryPath)) continue;
    if (found.size >= limit) {
      more = true;
      break;
    }
    found.set(entryPath, {path: entryPath, isDir: entryPath.endsWith('/')});
  }
  lines.close();
  const entries = [...found.values()].sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.path.localeCompare(b.path));
  return {entries, more};
}

/** Имя в архиве, как его записал tar (с «./» или без), для пути из оглавления; null — такого нет. */
export async function memberName(file: string, entryPath: string): Promise<string | null> {
  const wanted = entryPath.replace(/^\.\//, '');
  const lines = createInterface({input: createReadStream(file, 'utf8'), crlfDelay: Infinity});
  let found: string | null = null;
  for await (const raw of lines) {
    const line = raw.replace(/^\.\//, '');
    // Папка может не иметь своей строки: тогда годится любой файл внутри неё.
    if (line === wanted || (wanted.endsWith('/') && line.startsWith(wanted))) {
      found = raw.startsWith('./') ? `./${wanted}` : wanted;
      break;
    }
  }
  lines.close();
  return found;
}

/**
 * Задача «достать из копии»: файл или папка распаковываются в отдельную папку,
 * а не поверх рабочих файлов — вернуть на место решает человек.
 */
export function restoreTask(archive: string, member: string, destination: string): JobTask {
  return async (progress) => {
    await mkdir(destination, {recursive: true});
    progress(`Достаю ${member.replace(/^\.\//, '')} — архив читается целиком, это минута-две...`);
    await new Promise<void>((resolve, reject) => {
      // Владельца и права из архива не переносим: копия снята с правами root.
      const child = spawn('tar', ['-xzf', archive, '-C', destination, '--no-same-owner', '--no-same-permissions', '--', member], {
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      let errors = '';
      child.stderr.on('data', (chunk: Buffer) => (errors += chunk.toString('utf8')));
      child.on('error', (error) => reject(new Error(`tar не запустился: ${error.message}`)));
      child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`Достать не удалось: ${tail(errors) || 'ошибка tar'}`))));
    });
    return `Готово: лежит в ${path.join(destination, member.replace(/^\.\//, ''))}`;
  };
}
