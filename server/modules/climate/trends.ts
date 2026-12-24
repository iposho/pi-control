import type {ClimateHistoryPoint, ClimateTrendMetric, ClimateTrends} from '../../../src/api/client.ts';
import {CLIMATE_NORMS} from './norms.ts';
import {listRooms, readHistory, WEEK_BUCKET_HOURS} from './sensors.ts';
import type {RowReader, SensorId} from './sensors.ts';

const WEEK_MS = 7 * 24 * 3600_000;
const NBSP = '\u00a0';

type Key = ClimateTrendMetric['key'];
const mean = (list: number[]) => (list.length === 0 ? null : list.reduce((sum, value) => sum + value, 0) / list.length);
const round1 = (value: number | null) => (value === null ? null : Math.round(value * 10) / 10);
const pick = (points: ClimateHistoryPoint[], key: Key) =>
  points.map((point) => point[key]).filter((value): value is number => value !== null);

/** Насколько должно измениться среднее, чтобы об этом стоило говорить. */
export const NOTICEABLE: Record<Key, number> = {temperature: 1, humidity: 4, co2: 50, pm25: 5};

const WORDS: Record<Key, {up: string; down: string; unit: string}> = {
  temperature: {up: 'теплее', down: 'холоднее', unit: '°'},
  humidity: {up: 'влажнее', down: 'суше', unit: `${NBSP}%`},
  co2: {up: 'душнее', down: 'свежее', unit: `${NBSP}ppm`},
  pm25: {up: 'пыльнее', down: 'чище', unit: `${NBSP}мкг/м³`},
};

export interface TrendRoomInput {
  id: SensorId;
  name: string;
  outdoor: boolean;
  /** Последние семь дней и семь дней до них, по точке на три часа. */
  thisWeek: ClimateHistoryPoint[];
  lastWeek: ClimateHistoryPoint[];
}

/** Часы выше нормы: точка — три часа. */
const hoursOver = (points: ClimateHistoryPoint[], key: 'co2' | 'pm25') =>
  pick(points, key).filter((value) => value > CLIMATE_NORMS[key].hi).length * WEEK_BUCKET_HOURS;

/** В какое время суток показатель обычно выше всего: «18:00–21:00»; null — данных мало. */
export function peakSlot(points: ClimateHistoryPoint[], key: Key): string | null {
  const slots = new Map<string, number[]>();
  for (const point of points) {
    const value = point[key];
    const time = /(\d{2}):00$/.exec(point.time)?.[1];
    if (value === null || !time) continue;
    slots.set(time, [...(slots.get(time) ?? []), value]);
  }
  // Меньше трёх замеров в отрезке — случайность, а не привычка.
  const ranked = [...slots].filter(([, list]) => list.length >= 3).map(([time, list]) => [time, mean(list) as number] as const);
  if (ranked.length < 2) return null;
  ranked.sort((a, b) => b[1] - a[1]);
  // Разницы между отрезками почти нет — пика нет.
  if (ranked[0][1] - ranked[ranked.length - 1][1] < NOTICEABLE[key]) return null;
  const from = Number(ranked[0][0]);
  const pad = (hour: number) => `${String(hour % 24).padStart(2, '0')}:00`;
  return `${pad(from)}–${pad(from + WEEK_BUCKET_HOURS)}`;
}

export function buildTrends(rooms: TrendRoomInput[]): ClimateTrends {
  return {
    rooms: rooms.map((room) => {
      const keys: Key[] = room.outdoor ? ['temperature', 'humidity', 'pm25'] : ['temperature', 'humidity', 'co2', 'pm25'];
      const metrics: ClimateTrendMetric[] = [];
      for (const key of keys) {
        const now = round1(mean(pick(room.thisWeek, key)));
        const before = round1(mean(pick(room.lastWeek, key)));
        if (now === null) continue;
        metrics.push({key, now, before, change: before === null ? null : round1(now - before)});
      }
      const notes: string[] = [];
      for (const metric of metrics) {
        if (metric.change === null || Math.abs(metric.change) < NOTICEABLE[metric.key]) continue;
        const word = WORDS[metric.key];
        // Десятые имеют смысл только у температуры.
        const size = Math.abs(metric.change);
        const amount = String(metric.key === 'temperature' ? size : Math.round(size)).replace('.', ',');
        notes.push(`${metric.change > 0 ? word.up : word.down} на ${amount}${word.unit}`);
      }
      const stuffy = {now: hoursOver(room.thisWeek, 'co2'), before: hoursOver(room.lastWeek, 'co2')};
      const dusty = {now: hoursOver(room.thisWeek, 'pm25'), before: hoursOver(room.lastWeek, 'pm25')};
      return {
        id: room.id,
        name: room.name,
        outdoor: room.outdoor,
        summary:
          metrics.length === 0
            ? 'за неделю показаний нет'
            : !metrics.some((metric) => metric.before !== null)
              ? 'сравнить не с чем: за прошлую неделю показаний нет'
              : notes.length > 0
                ? `за неделю стало ${notes.join(', ')}`
                : 'за неделю почти без изменений',
        metrics,
        stuffyHours: metrics.some((metric) => metric.key === 'co2') ? stuffy : null,
        dustyHours: metrics.some((metric) => metric.key === 'pm25') ? dusty : null,
        stuffyPeak: peakSlot([...room.lastWeek, ...room.thisWeek], 'co2'),
        points: room.thisWeek,
      };
    }),
  };
}

export async function readTrends(read: RowReader, now: Date = new Date()): Promise<ClimateTrends> {
  const before = new Date(now.getTime() - WEEK_MS);
  // Комнаты читаются по очереди: на каждую уходит до полутора десятков запросов к базе.
  const rooms: TrendRoomInput[] = [];
  for (const room of listRooms()) {
    const [thisWeek, lastWeek] = await Promise.all([
      readHistory(read, room.id, now, 'week'),
      readHistory(read, room.id, before, 'week'),
    ]);
    rooms.push({id: room.id, name: room.name, outdoor: room.outdoor, thisWeek, lastWeek});
  }
  return buildTrends(rooms);
}
