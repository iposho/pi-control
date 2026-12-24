import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import type {EnergySummary} from '../../../src/api/client.ts';

/**
 * Счётчика мощности у Raspberry Pi 4 нет, поэтому расход — оценка по загрузке
 * процессора: от мощности в простое до мощности под полной нагрузкой, плюс
 * постоянная добавка на подключённые устройства. Значения по умолчанию —
 * типичные измерения Raspberry Pi 4 Model B.
 */
export interface PowerModel {
  idleWatts: number;
  fullWatts: number;
  /** USB-устройства, вентилятор и потери блока питания. */
  extraWatts: number;
}

export interface Tariff {
  /** Цена кВт·ч днём и ночью. */
  day: number;
  night: number;
  /** С какого часа начинается дневной и ночной тариф. */
  dayStartsAt: number;
  nightStartsAt: number;
  currency: string;
}

export function estimateWatts(cpuPercent: number, model: PowerModel): number {
  const load = Math.min(100, Math.max(0, cpuPercent)) / 100;
  return model.idleWatts + (model.fullWatts - model.idleWatts) * load + model.extraWatts;
}

export function isDayHour(hour: number, tariff: Tariff): boolean {
  return tariff.dayStartsAt <= tariff.nightStartsAt
    ? hour >= tariff.dayStartsAt && hour < tariff.nightStartsAt
    : hour >= tariff.dayStartsAt || hour < tariff.nightStartsAt;
}

/** Расход за сутки, Вт·ч: отдельно по дневному и ночному тарифу. */
export interface DayRecord {
  day: number;
  night: number;
  /** Сколько часов из суток учтено: сервер мог быть выключен. */
  hours: number;
}

export type DayLog = Record<string, DayRecord>;

export function dateKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Добавляет в журнал расход за промежуток времени при данной мощности. */
export function addSample(log: DayLog, at: Date, watts: number, hours: number, tariff: Tariff): void {
  const record = (log[dateKey(at)] ??= {day: 0, night: 0, hours: 0});
  record[isDayHour(at.getHours(), tariff) ? 'day' : 'night'] += watts * hours;
  record.hours += hours;
}

const cost = (record: DayRecord, tariff: Tariff) =>
  (record.day * tariff.day + record.night * tariff.night) / 1000;
const kwh = (record: DayRecord) => (record.day + record.night) / 1000;
const round = (value: number, digits: number) => Number(value.toFixed(digits));

export function buildSummary(
  log: DayLog,
  nowWatts: number | null,
  now: Date,
  tariff: Tariff,
  model: PowerModel
): EnergySummary {
  const today = log[dateKey(now)] ?? {day: 0, night: 0, hours: 0};
  const monthPrefix = dateKey(now).slice(0, 7);
  const month = Object.entries(log)
    .filter(([key]) => key.startsWith(monthPrefix))
    .reduce(
      (sum, [, r]) => ({day: sum.day + r.day, night: sum.night + r.night, hours: sum.hours + r.hours}),
      {day: 0, night: 0, hours: 0}
    );

  // Средняя мощность и цена часа по всему журналу: на них строятся прогнозы.
  const all = Object.values(log);
  const hours = all.reduce((sum, r) => sum + r.hours, 0);
  const avgWatts = hours > 0 ? all.reduce((sum, r) => sum + r.day + r.night, 0) / hours : null;
  const costPerHour = hours > 0 ? all.reduce((sum, r) => sum + cost(r, tariff), 0) / hours : null;
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const forecast = (periodHours: number) =>
    avgWatts === null || costPerHour === null
      ? null
      : {kwh: round((avgWatts * periodHours) / 1000, 2), cost: round(costPerHour * periodHours, 0)};

  const days: EnergySummary['days'] = [];
  for (let back = 29; back >= 0; back--) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
    const record = log[dateKey(date)];
    days.push({
      date: dateKey(date),
      kwh: record ? round(kwh(record), 3) : null,
      cost: record ? round(cost(record, tariff), 1) : null,
    });
  }

  const byMonth = new Map<string, {record: DayRecord; days: number}>();
  for (const [key, r] of Object.entries(log)) {
    const entry = byMonth.get(key.slice(0, 7)) ?? {record: {day: 0, night: 0, hours: 0}, days: 0};
    entry.record = {day: entry.record.day + r.day, night: entry.record.night + r.night, hours: entry.record.hours + r.hours};
    entry.days++;
    byMonth.set(key.slice(0, 7), entry);
  }
  const months = [...byMonth]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-12)
    .map(([key, entry]) => ({month: key, kwh: round(kwh(entry.record), 2), cost: round(cost(entry.record, tariff), 0), days: entry.days}));

  const firstDay = Object.keys(log).sort()[0] ?? null;
  return {
    nowWatts: nowWatts === null ? null : round(nowWatts, 1),
    averageWatts: avgWatts === null ? null : round(avgWatts, 1),
    today: {kwh: round(kwh(today), 3), cost: round(cost(today, tariff), 1)},
    month: {kwh: round(kwh(month), 2), cost: round(cost(month, tariff), 0)},
    monthForecast: forecast(daysInMonth * 24),
    yearForecast: forecast(365 * 24),
    days,
    months,
    since: firstDay,
    tariff: {day: tariff.day, night: tariff.night, currency: tariff.currency},
    model: {idleWatts: model.idleWatts, fullWatts: model.fullWatts, extraWatts: model.extraWatts},
  };
}

export interface EnergyMeter {
  start(): void;
  /** Один замер; вызывается по таймеру, в тестах — вручную. */
  sample(): Promise<void>;
  summary(): EnergySummary;
}

const KEEP_DAYS = 400;

export function createEnergyMeter(options: {
  /** Средняя загрузка процессора в процентах с прошлого вызова; null — ещё неизвестна. */
  readCpu: () => Promise<number | null>;
  model: PowerModel;
  tariff: Tariff;
  filePath: string | null;
  intervalMs?: number;
  now?: () => Date;
}): EnergyMeter {
  const intervalMs = options.intervalMs ?? 60_000;
  const now = options.now ?? (() => new Date());
  let log: DayLog = {};
  let lastAt: number | null = null;
  let nowWatts: number | null = null;
  let started = false;

  if (options.filePath) {
    try {
      const stored = JSON.parse(readFileSync(options.filePath, 'utf8')) as DayLog;
      if (stored && typeof stored === 'object') log = stored;
    } catch {
      // Журнала ещё нет.
    }
  }

  const save = () => {
    if (!options.filePath) return;
    try {
      for (const key of Object.keys(log).sort().slice(0, -KEEP_DAYS)) delete log[key];
      mkdirSync(path.dirname(options.filePath), {recursive: true});
      writeFileSync(options.filePath, JSON.stringify(log));
    } catch (error) {
      console.error('[energy] не удалось сохранить журнал:', error);
    }
  };

  const sample = async () => {
    const at = now();
    const cpu = await options.readCpu().catch(() => null);
    const previous = lastAt;
    lastAt = at.getTime();
    if (cpu === null) return;
    nowWatts = estimateWatts(cpu, options.model);
    if (previous === null) return;
    const hours = (at.getTime() - previous) / 3_600_000;
    // Слишком длинный промежуток — сервер спал или часы перевели: такой замер не считаем.
    if (hours <= 0 || hours > (intervalMs * 3) / 3_600_000) return;
    addSample(log, at, nowWatts, hours, options.tariff);
    save();
  };

  return {
    start() {
      if (started) return;
      started = true;
      void sample();
      setInterval(() => void sample(), intervalMs).unref();
    },
    sample,
    summary: () => buildSummary(log, nowWatts, now(), options.tariff, options.model),
  };
}
