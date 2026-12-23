import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import type {SystemHistoryPoint} from '../../../src/api/client.ts';

export interface HistorySampler {
  start(): void;
  points(): SystemHistoryPoint[];
}

function formatTime(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/**
 * Копит историю нагрузки в памяти: по точке раз в пять минут, последний час.
 * С `filePath` история сохраняется на диск и переживает перезапуск сервера.
 */
export function createHistorySampler(options: {
  read: () => Promise<{cpu: number | null; temp: number | null}>;
  intervalMs?: number;
  size?: number;
  now?: () => Date;
  filePath?: string | null;
}): HistorySampler {
  const intervalMs = options.intervalMs ?? 5 * 60_000;
  const size = options.size ?? 12;
  const now = options.now ?? (() => new Date());
  const filePath = options.filePath ?? null;
  type Entry = {at: number; cpu: number | null; temp: number | null};
  let buffer: Entry[] = [];
  let started = false;

  // Точки старше окна графика не нужны: после долгого простоя история начинается заново.
  const fresh = (entries: Entry[]) =>
    entries.filter((entry) => now().getTime() - entry.at <= intervalMs * size).slice(-size);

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
    points() {
      return buffer.map((entry) => ({
        time: formatTime(new Date(entry.at)),
        cpu: entry.cpu,
        temp: entry.temp,
      }));
    },
  };
}
