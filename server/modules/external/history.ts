/**
 * История климата в том же виде, в каком её отдавал Telegram-бот
 * (`/api/weather/history`, `/api/temperature/chart`): по ней рисует графики внешний сайт.
 */
import {roundInt, roundOne} from './legacy.ts';
import type {Row} from './legacy.ts';

export const DEFAULT_HOURS = 24;
const MAX_HOURS = 24 * 30;
/** Комнатный замер годится, если сделан не дальше этого от уличного. */
export const ROOM_TOLERANCE_MS = 30 * 60 * 1000;

/** Число часов из адреса: пусто или мусор — сутки, больше месяца — месяц. */
export function parseHours(raw: unknown): number {
  const hours = Number.parseInt(String(raw), 10);
  return Number.isFinite(hours) && hours > 0 ? Math.min(hours, MAX_HOURS) : DEFAULT_HOURS;
}

/** Сколько записей просить у базы: замеры идут раз в пять минут. */
export const rowLimit = (hours: number) => Math.min(hours * 12, 2016);

const timeOf = (row: Row) => new Date(String(row.created_at)).getTime();

/** К каждому уличному замеру добавляет ближайший по времени комнатный. */
export function historyResponse(weather: Row[], rooms: Row[], hours: number, now: Date) {
  const sorted = rooms
    .map((row) => ({row, at: timeOf(row)}))
    .filter((entry) => Number.isFinite(entry.at))
    .sort((a, b) => a.at - b.at);
  const nearest = (at: number): Row | null => {
    let low = 0;
    let high = sorted.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (sorted[middle].at < at) low = middle + 1;
      else high = middle;
    }
    let best: {row: Row; gap: number} | null = null;
    for (const entry of [sorted[low], sorted[low - 1]]) {
      if (!entry) continue;
      const gap = Math.abs(entry.at - at);
      if (gap <= ROOM_TOLERANCE_MS && (!best || gap < best.gap)) best = {row: entry.row, gap};
    }
    return best?.row ?? null;
  };
  const records = weather.map((row) => {
    const at = timeOf(row);
    const room = Number.isFinite(at) ? nearest(at) : null;
    return {
      ...row,
      room_temperature: roundOne(room?.temperature),
      room_humidity: roundOne(room?.humidity),
      co2: roundInt(room?.eco2),
    };
  });
  return {success: true, hours, records, meta: {total: records.length, generated_at: now.toISOString()}};
}

function thin(rows: Row[], max: number): Row[] {
  if (rows.length <= max) return rows;
  const step = Math.ceil(rows.length / max);
  return rows.filter((_, index) => index % step === 0 || index === rows.length - 1);
}

const line = (label: string, data: (number | null)[], color: string, fill: string, axis: 'y' | 'y1', dash?: number[]) => ({
  label,
  data,
  borderColor: color,
  backgroundColor: fill,
  ...(dash ? {borderDash: dash} : {}),
  yAxisID: axis,
  fill: false,
  tension: 0.25,
  spanGaps: true,
  pointRadius: 2,
});

function zoneChart(rows: Row[], zone: 'flat' | 'balcony', hours: number, now: Date) {
  const points = thin([...rows].sort((a, b) => timeOf(a) - timeOf(b)), hours <= 24 ? 36 : 48);
  const column = (field: string) => points.map((row) => roundOne(row[field]));
  const day = hours > 24 ? ('2-digit' as const) : undefined;
  const labels = points.map((row) =>
    new Date(String(row.created_at)).toLocaleString('ru-RU', {day, month: day, hour: '2-digit', minute: '2-digit'})
  );
  const datasets = points.length
    ? [
        line('Температура °C', column(zone === 'balcony' ? 'ds18_temperature' : 'temperature'), '#ef4444', 'rgba(239, 68, 68, 0.14)', 'y'),
        ...(zone === 'balcony'
          ? [line('BME280 °C (deprecated)', column('temperature'), '#94a3b8', 'rgba(148, 163, 184, 0.14)', 'y', [6, 4])]
          : []),
        line('Влажность %', column('humidity'), '#3b82f6', 'rgba(59, 130, 246, 0.14)', 'y'),
        line('Давление мм рт. ст.', column('pressure'), '#10b981', 'rgba(16, 185, 129, 0.14)', 'y1'),
      ]
    : [];
  return {
    labels,
    datasets,
    meta: {zone, hours, points: labels.length, records: rows.length, generated_at: now.toISOString()},
  };
}

/** Готовые данные для Chart.js: `data` — выбранная зона, рядом обе. */
export function chartResponse(flatRows: Row[], balconyRows: Row[], zone: 'flat' | 'balcony', hours: number, now: Date) {
  const flat = zoneChart(flatRows, 'flat', hours, now);
  const balcony = zoneChart(balconyRows, 'balcony', hours, now);
  return {success: true, data: zone === 'balcony' ? balcony : flat, flat, balcony};
}
