import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import type {SystemHistoryPoint} from '../../../src/api/client.ts';

export type HistoryRange = 'hour' | 'day' | 'week';

export interface HistorySampler {
  start(): void;
  /** Без диапазона — последний час, по точке на замер. */
  points(range?: HistoryRange): SystemHistoryPoint[];
}

const HOUR_MS = 60 * 60_000;
/** Сутки — по получасу, неделя — по три часа: на графике остаётся полсотни точек. */
const RANGES: Record<Exclude<HistoryRange, 'hour'>, {spanMs: number; bucketMs: number}> = {
  day: {spanMs: 24 * HOUR_MS, bucketMs: HOUR_MS / 2},
  week: {spanMs: 7 * 24 * HOUR_MS, bucketMs: 3 * HOUR_MS},
};
const WEEKDAYS = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

export function isHistoryRange(value: unknown): value is HistoryRange {
  return value === 'hour' || value === 'day' || value === 'week';
}

const average = (values: (number | null)[]): number | null => {
  const known = values.filter((value): value is number => value !== null);
  if (known.length === 0) return null;
  return Math.round((known.reduce((sum, value) => sum + value, 0) / known.length) * 10) / 10;
};

function formatTime(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/**
 * Копит историю нагрузки в памяти: по точке раз в пять минут, последняя неделя.
 * С `filePath` история сохраняется на диск и переживает перезапуск сервера.
 */
export function createHistorySampler(options: {
  read: () => Promise<{cpu: number | null; temp: number | null}>;
  intervalMs?: number;
  size?: number;
  /** Сколько хранить; по умолчанию неделя. */
  keepMs?: number;
  now?: () => Date;
  filePath?: string | null;
}): HistorySampler {
  const intervalMs = options.intervalMs ?? 5 * 60_000;
  const size = options.size ?? 12;
  const keepMs = Math.max(options.keepMs ?? RANGES.week.spanMs, intervalMs * size);
  const now = options.now ?? (() => new Date());
  const filePath = options.filePath ?? null;
  type Entry = {at: number; cpu: number | null; temp: number | null};
  let buffer: Entry[] = [];
  let started = false;

  // Точки старше недели не нужны.
  const fresh = (entries: Entry[]) => entries.filter((entry) => now().getTime() - entry.at <= keepMs);

  if (filePath) {
    try {
      const stored = JSON.parse(readFileSync(filePath, 'utf8')) as Entry[];
      if (Array.isArray(stored)) {
        buffer = fresh(stored.filter((entry) => typeof entry?.at === 'number'));
      }
    } catch {
      // Файла ещё нет.
    }
  }

  const sample = async () => {
    try {
      const reading = await options.read();
      buffer = fresh([...buffer, {at: now().getTime(), cpu: reading.cpu, temp: reading.temp}]);
      if (filePath) {
        mkdirSync(path.dirname(filePath), {recursive: true});
        writeFileSync(filePath, JSON.stringify(buffer));
      }
    } catch (error) {
      console.error('[system] не удалось снять показания:', error);
    }
  };

  return {
    start() {
      if (started) return;
      started = true;
      void sample();
      // Таймер не мешает серверу завершиться.
      setInterval(() => void sample(), intervalMs).unref();
    },
    points(range = 'hour') {
      const nowMs = now().getTime();
      if (range === 'hour') {
        // После долгого простоя час начинается заново, а не тянется от старых точек.
        return buffer
          .filter((entry) => nowMs - entry.at <= intervalMs * size)
          .slice(-size)
          .map((entry) => ({time: formatTime(new Date(entry.at)), cpu: entry.cpu, temp: entry.temp}));
      }
      const {spanMs, bucketMs} = RANGES[range];
      const buckets = new Map<number, Entry[]>();
      for (const entry of buffer) {
        if (nowMs - entry.at > spanMs) continue;
        // Отрезки выровнены по местному времени: неделя делится на 00:00, 03:00, 06:00…
        const shift = new Date(entry.at).getTimezoneOffset() * 60_000;
        const start = Math.floor((entry.at - shift) / bucketMs) * bucketMs + shift;
        buckets.set(start, [...(buckets.get(start) ?? []), entry]);
      }
      return [...buckets.entries()]
        .sort(([a], [b]) => a - b)
        .map(([start, entries]) => {
          const date = new Date(start);
          return {
            time: range === 'week' ? `${WEEKDAYS[date.getDay()]} ${formatTime(date)}` : formatTime(date),
            cpu: average(entries.map((entry) => entry.cpu)),
            temp: average(entries.map((entry) => entry.temp)),
          };
        });
    },
  };
}
