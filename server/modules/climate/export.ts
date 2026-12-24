import type {ClimateHistoryPoint} from '../../../src/api/client.ts';
import {bucketStarts, readHistory} from './sensors.ts';
import type {RowReader, SensorId} from './sensors.ts';

export type ExportPeriod = 'day' | 'week' | 'month';
export const isExportPeriod = (value: unknown): value is ExportPeriod => value === 'day' || value === 'week' || value === 'month';

const WEEK_MS = 7 * 24 * 3600_000;
/** «Месяц» — четыре недели: недельная история режется на отрезки по три часа, и недели стыкуются без швов. */
const MONTH_WEEKS = 4;

export interface ExportRow {
  at: Date;
  point: ClimateHistoryPoint;
}

/** Сутки — по часу, неделя и месяц — по три часа; от ранних к поздним. */
export async function readExport(read: RowReader, id: SensorId, now: Date, period: ExportPeriod): Promise<ExportRow[]> {
  if (period === 'day') {
    const points = await readHistory(read, id, now, 'day');
    return bucketStarts('day', now).map((at, index) => ({at, point: points[index]}));
  }
  const rows: ExportRow[] = [];
  // Недели читаются по очереди: каждая — до полутора десятков запросов к базе.
  for (let back = period === 'month' ? MONTH_WEEKS - 1 : 0; back >= 0; back--) {
    const end = new Date(now.getTime() - back * WEEK_MS);
    const points = await readHistory(read, id, end, 'week');
    bucketStarts('week', end).forEach((at, index) => rows.push({at, point: points[index]}));
  }
  return rows;
}

const COLUMNS: [keyof Omit<ClimateHistoryPoint, 'time'>, string][] = [
  ['temperature', 'Температура, °C'],
  ['humidity', 'Влажность, %'],
  ['pressure', 'Давление, мм рт. ст.'],
  ['co2', 'CO2, ppm'],
  ['pm25', 'PM2.5, мкг/м3'],
  ['pm10', 'PM10, мкг/м3'],
];

const pad = (value: number) => String(value).padStart(2, '0');
/** Время по часам сервера: «2026-12-24 09:00» — так его понимают и таблицы, и глаза. */
const stamp = (at: Date) => `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`;

/**
 * CSV для русской Excel и Google Таблиц: точка с запятой между столбцами, запятая в дробях, метка UTF-8 в начале.
 * Столбцы, в которых за весь период пусто, пропускаются; отрезки без показаний остаются пустыми строками.
 */
export function toCsv(rows: ExportRow[]): string {
  const columns = COLUMNS.filter(([key]) => rows.some((row) => row.point?.[key] !== null && row.point?.[key] !== undefined));
  const lines = [['Время', ...columns.map(([, title]) => title)].join(';')];
  for (const row of rows) {
    lines.push([stamp(row.at), ...columns.map(([key]) => (row.point?.[key] === null || row.point?.[key] === undefined ? '' : String(row.point[key]).replace('.', ',')))].join(';'));
  }
  return `\ufeff${lines.join('\r\n')}\r\n`;
}

export function exportFileName(id: string, period: ExportPeriod, now: Date): string {
  return `climate-${id}-${period}-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.csv`;
}
