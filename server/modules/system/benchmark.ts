import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import type {BenchmarkResult} from '../../../src/api/client.ts';
import type {JobTask} from '../../jobs.ts';
import {parsePing} from './resources.ts';

function exec(command: string, args: string[], timeoutMs: number): Promise<{out: string; err: string} | null> {
  return new Promise((resolve) => {
    execFile(command, args, {timeout: timeoutMs}, (error, out, err) =>
      resolve(error ? null : {out, err})
    );
  });
}

/** Процессор: сколько мегабайт в секунду хешируется на одном ядре. */
export async function benchCpu(durationMs = 2000): Promise<number> {
  const block = Buffer.alloc(1024 * 1024, 7);
  const startedAt = Date.now();
  let megabytes = 0;
  while (Date.now() - startedAt < durationMs) {
    createHash('sha256').update(block).digest();
    megabytes++;
    // Сервер продолжает отвечать на запросы во время замера.
    if (megabytes % 20 === 0) await new Promise((resolve) => setImmediate(resolve));
  }
  return Math.round(megabytes / ((Date.now() - startedAt) / 1000));
}

/** Память: скорость копирования, МБ/с. */
export function benchMemory(): number {
  const size = 64 * 1024 * 1024;
  const from = Buffer.alloc(size, 1);
  const to = Buffer.alloc(size);
  const startedAt = process.hrtime.bigint();
  for (let i = 0; i < 8; i++) from.copy(to);
  const seconds = Number(process.hrtime.bigint() - startedAt) / 1e9;
  return Math.round((8 * 64) / seconds);
}

/** Скорость из итоговой строки dd: «… copied, 1.5 s, 44.7 MB/s». */
export function parseDd(stderr: string): number | null {
  const match = /([\d.,]+) ([kMG])B\/s\s*$/m.exec(stderr.trim());
  if (!match) return null;
  const value = Number(match[1].replace(',', '.'));
  const scale = match[2] === 'G' ? 1000 : match[2] === 'k' ? 0.001 : 1;
  return Number((value * scale).toFixed(1));
}

/** Диск: запись и чтение 64 МБ мимо кэша системы. Временный файл удаляется. */
async function benchDisk(dir: string): Promise<{write: number | null; read: number | null}> {
  mkdirSync(dir, {recursive: true});
  const file = path.join(dir, 'benchmark.tmp');
  const env = ['env', 'LC_ALL=C', 'dd'];
  try {
    const write = await exec(env[0], [...env.slice(1), 'if=/dev/zero', `of=${file}`, 'bs=1M', 'count=64', 'oflag=direct', 'conv=fsync'], 120_000);
    const read = await exec(env[0], [...env.slice(1), `if=${file}`, 'of=/dev/null', 'bs=1M', 'iflag=direct'], 120_000);
    return {write: write ? parseDd(write.err) : null, read: read ? parseDd(read.err) : null};
  } finally {
    rmSync(file, {force: true});
  }
}

/** Интернет: загрузка 10 МБ с тестового адреса Cloudflare, Мбит/с. */
async function benchDownload(): Promise<number | null> {
  const result = await exec(
    'curl',
    ['-s', '-o', '/dev/null', '-m', '30', '-w', '%{speed_download}', 'https://speed.cloudflare.com/__down?bytes=10000000'],
    35_000
  );
  const bytesPerSecond = Number(result?.out);
  return Number.isFinite(bytesPerSecond) && bytesPerSecond > 0
    ? Number(((bytesPerSecond * 8) / 1e6).toFixed(1))
    : null;
}

export interface BenchmarkStore {
  list(): BenchmarkResult[];
  add(result: BenchmarkResult): void;
}

export function createBenchmarkStore(filePath: string | null): BenchmarkStore {
  let results: BenchmarkResult[] = [];
  if (filePath) {
    try {
      const stored = JSON.parse(readFileSync(filePath, 'utf8')) as BenchmarkResult[];
      if (Array.isArray(stored)) results = stored;
    } catch {
      // Замеров ещё не было.
    }
  }
  return {
    list: () => [...results],
    add(result) {
      results = [result, ...results].slice(0, 20);
      if (!filePath) return;
      try {
        mkdirSync(path.dirname(filePath), {recursive: true});
        writeFileSync(filePath, JSON.stringify(results));
      } catch (error) {
        console.error('[system] не удалось сохранить замер:', error);
      }
    },
  };
}

export function benchmarkTask(store: BenchmarkStore, workDir: string): JobTask {
  return async (progress) => {
    progress('Процессор: хеширование на одном ядре...');
    const cpuMbs = await benchCpu();
    progress('Память: скорость копирования...');
    const memoryMbs = benchMemory();
    progress('Диск: запись и чтение 64 МБ...');
    const disk = await benchDisk(workDir);
    progress('Сеть: задержка и скорость загрузки...');
    const ping = await exec('ping', ['-c', '1', '-W', '2', '1.1.1.1'], 5_000);
    const downloadMbit = await benchDownload();
    store.add({
      at: new Date().toISOString(),
      cpuMbs,
      memoryMbs,
      diskWriteMbs: disk.write,
      diskReadMbs: disk.read,
      pingMs: parsePing(ping?.out ?? null),
      downloadMbit,
    });
    return 'Замер завершён.';
  };
}
