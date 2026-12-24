import type {ClimateHistoryPoint} from '../../../src/api/client.ts';
import {CLIMATE_NORMS} from './norms.ts';
import {listRooms, readHistory} from './sensors.ts';
import type {RowReader} from './sensors.ts';

const NBSP = '\u00a0';

export interface DigestRoom {
  name: string;
  /** Датчик на улице: комнатные нормы влажности к нему не относятся. */
  outdoor: boolean;
  /** История за сутки, по точке на час. */
  points: ClimateHistoryPoint[];
}

function values(points: ClimateHistoryPoint[], metric: keyof Omit<ClimateHistoryPoint, 'time'>): number[] {
  return points.map((point) => point[metric]).filter((value): value is number => value !== null);
}

function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

const hours = (n: number) => `${n}${NBSP}${plural(n, 'час', 'часа', 'часов')}`;

/** Градусы с настоящим минусом; `plus` — ставить ли плюс (в диапазоне через ноль). */
function degree(value: number, plus = false): string {
  if (value < 0) return `−${Math.abs(value)}`;
  return plus && value > 0 ? `+${value}` : String(value);
}

/** Диапазон температуры за сутки: «22–25°», «−4…−1°», «−2…+3°». */
export function temperatureRange(temps: number[]): string | null {
  if (temps.length === 0) return null;
  // «|| 0» убирает отрицательный ноль после округления.
  const lo = Math.round(Math.min(...temps)) || 0;
  const hi = Math.round(Math.max(...temps)) || 0;
  if (lo === hi) return `${degree(lo)}°`;
  // С минусом тире читается как ещё один минус, поэтому многоточие.
  if (lo < 0) return `${degree(lo)}…${degree(hi, true)}°`;
  return `${lo}–${hi}°`;
}

/** Одно предложение о комнате. Норма не упоминается: говорим только цифры и то, что из неё вышло. */
export function describeRoom(room: DigestRoom): string {
  const parts: string[] = [];

  const range = temperatureRange(values(room.points, 'temperature'));
  if (range) parts.push(range);

  if (!room.outdoor) {
    const humidity = values(room.points, 'humidity');
    if (humidity.length > 0) {
      const mean = Math.round(humidity.reduce((sum, value) => sum + value, 0) / humidity.length);
      parts.push(`влажность ${mean}${NBSP}%`);
      if (mean < CLIMATE_NORMS.humidity.lo) parts.push('сухо');
      else if (mean > CLIMATE_NORMS.humidity.hi) parts.push('влажно');
    }
  }

  // Точка — это час, поэтому число точек выше нормы и есть число часов.
  const stuffy = values(room.points, 'co2').filter((value) => value > CLIMATE_NORMS.co2.hi).length;
  if (stuffy > 0) parts.push(`душно было ${hours(stuffy)}`);

  const dusty = values(room.points, 'pm25').filter((value) => value > CLIMATE_NORMS.pm25.hi).length;
  if (dusty > 0) parts.push(`пыль была выше нормы ${hours(dusty)}`);

  return parts.length > 0 ? `${room.name}: ${parts.join(', ')}.` : `${room.name}: показаний за день нет.`;
}

/** Текст вечерней сводки. null — показаний нет ни с одного датчика: сообщать не о чем. */
export function buildDigestText(rooms: DigestRoom[]): string | null {
  const hasData = rooms.some((room) =>
    room.points.some((point) => point.temperature !== null || point.humidity !== null || point.co2 !== null || point.pm25 !== null)
  );
  if (!hasData) return null;
  return rooms.map(describeRoom).join(' ');
}

/** Читает историю за сутки со всех датчиков и собирает сводку. */
export async function readClimateDigest(read: RowReader, now: Date = new Date()): Promise<string | null> {
  const rooms = await Promise.all(
    listRooms().map(async (room): Promise<DigestRoom> => ({
      name: room.name,
      outdoor: room.outdoor,
      points: await readHistory(read, room.id, now),
    }))
  );
  return buildDigestText(rooms);
}
