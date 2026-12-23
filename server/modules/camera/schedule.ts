import {readdir, unlink} from 'node:fs/promises';
import path from 'node:path';
import {findLatestSnapshot, isSnapshotName} from './snapshots.ts';

/**
 * Оставляет в папке `keep` самых свежих снимков. Удаляются только файлы
 * с именами снимков; всё остальное в папке не трогается.
 */
export async function pruneSnapshots(dir: string, keep: number): Promise<string[]> {
  if (keep < 1) return [];
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const old = names.filter(isSnapshotName).sort().reverse().slice(keep);
  const removed: string[] = [];
  for (const name of old) {
    try {
      await unlink(path.join(dir, name));
      removed.push(name);
    } catch {
      // Файл уже удалён кем-то другим.
    }
  }
  return removed;
}

export interface SchedulerOptions {
  snapshotsDir: string;
  /** Как часто нужен свежий снимок. */
  intervalMs: number;
  /**
   * Запас сверх интервала. Пока снимки по своему расписанию делает кто-то ещё
   * (бот), свежий кадр всегда появляется раньше, и сервер камеру не трогает.
   */
  graceMs?: number;
  /** Пауза после неудачи: отвалившуюся камеру не дёргаем каждую минуту. */
  retryAfterMs?: number;
  capture: () => Promise<unknown>;
  now?: () => number;
}

export interface SnapshotScheduler {
  /** Одна проверка: делает снимок, если последний устарел. Возвращает, что произошло. */
  tick(): Promise<'fresh' | 'captured' | 'failed' | 'waiting'>;
  start(checkEveryMs?: number): void;
}

export function createSnapshotScheduler(options: SchedulerOptions): SnapshotScheduler {
  const now = options.now ?? Date.now;
  const graceMs = options.graceMs ?? 2 * 60_000;
  const retryAfterMs = options.retryAfterMs ?? 5 * 60_000;
  let retryNotBefore = 0;
  let busy = false;
  let started = false;

  const tick: SnapshotScheduler['tick'] = async () => {
    if (busy || now() < retryNotBefore) return 'waiting';
    busy = true;
    try {
      const latest = await findLatestSnapshot(options.snapshotsDir);
      if (latest && now() - latest.capturedAt.getTime() < options.intervalMs + graceMs) {
        return 'fresh';
      }
      try {
        await options.capture();
        return 'captured';
      } catch (error) {
        retryNotBefore = now() + retryAfterMs;
        console.error(
          '[camera] снимок по расписанию не удался:',
          error instanceof Error ? error.message : error
        );
        return 'failed';
      }
    } finally {
      busy = false;
    }
  };

  return {
    tick,
    start(checkEveryMs = 60_000) {
      if (started) return;
      started = true;
      // Таймер не мешает серверу завершиться.
      setInterval(() => void tick(), checkEveryMs).unref();
    },
  };
}
