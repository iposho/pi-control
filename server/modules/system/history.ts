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
 * После перезапуска сервера история начинается заново.
 */
export function createHistorySampler(options: {
  read: () => Promise<{cpu: number | null; temp: number | null}>;
  intervalMs?: number;
  size?: number;
  now?: () => Date;
}): HistorySampler {
  const intervalMs = options.intervalMs ?? 5 * 60_000;
  const size = options.size ?? 12;
  const now = options.now ?? (() => new Date());
  const buffer: SystemHistoryPoint[] = [];
  let started = false;

  const sample = async () => {
    try {
      const reading = await options.read();
      buffer.push({time: formatTime(now()), cpu: reading.cpu, temp: reading.temp});
      if (buffer.length > size) buffer.shift();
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
      return [...buffer];
    },
  };
}
