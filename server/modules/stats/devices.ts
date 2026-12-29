import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import type {
  DeviceStats,
  DeviceStatsDay,
  DeviceUsage,
  KettleState,
  MediaDevices,
} from '../../../src/api/client.ts';
import {dateKey} from '../energy/meter.ts';

/** Состояние одной лампы или переключателя из Home Assistant. */
export interface UsageReading {
  id: string;
  name: string;
  on: boolean;
}

export interface HomeStates {
  lights: UsageReading[];
  switches: UsageReading[];
}

export type HomeStatesReader = () => Promise<HomeStates>;
export type KettleReader = () => Promise<KettleState>;
export type MediaReader = () => Promise<MediaDevices | null>;

interface EntityRecord {
  name: string;
  onSeconds: number;
  activations: number;
}

interface DayRecord {
  tvSeconds: number;
  tvActivations: number;
  secondTvSeconds: number;
  secondTvActivations: number;
  xboxSeconds: number;
  xboxActivations: number;
  kettleHeatingSeconds: number;
  kettleWarmSeconds: number;
  kettleBoils: number;
  lights: Record<string, EntityRecord>;
  switches: Record<string, EntityRecord>;
}

interface LastSample {
  at: number;
  tv: boolean;
  secondTv: boolean;
  xbox: boolean;
  kettleStatus: string | null;
  lights: Record<string, {on: boolean; name: string}>;
  switches: Record<string, {on: boolean; name: string}>;
}

interface Stored {
  days: Record<string, DayRecord>;
  last: LastSample | null;
}

export interface DeviceStatsOptions {
  filePath: string | null;
  readMedia?: MediaReader | null;
  readKettle?: KettleReader | null;
  readStates?: HomeStatesReader | null;
  intervalMs?: number;
  now?: () => Date;
}

export interface DeviceStatsCollector {
  start(): void;
  sample(): Promise<void>;
  summary(days?: number): DeviceStats;
}

const KEEP_DAYS = 90;
const MAX_GAP_MS = 5 * 60_000;
const KETTLE_HEATING = new Set(['Нагрев', 'Кипячение']);
const KETTLE_BOILING = 'Кипячение';
const KETTLE_WARM_MARK = 'Поддерж';

const emptyDay = (): DayRecord => ({
  tvSeconds: 0,
  tvActivations: 0,
  secondTvSeconds: 0,
  secondTvActivations: 0,
  xboxSeconds: 0,
  xboxActivations: 0,
  kettleHeatingSeconds: 0,
  kettleWarmSeconds: 0,
  kettleBoils: 0,
  lights: {},
  switches: {},
});

const roundSeconds = (value: number) => Math.max(0, Math.round(value));
const clampDays = (days: number | undefined) =>
  typeof days === 'number' && Number.isFinite(days) ? Math.min(KEEP_DAYS, Math.max(1, Math.round(days))) : 7;

/** Дни от самого старого к сегодняшнему; сегодня — последний. */
function dayKeys(now: Date, days: number): string[] {
  const keys: string[] = [];
  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  for (let index = days - 1; index >= 0; index -= 1) {
    const date = new Date(cursor);
    date.setDate(cursor.getDate() - index);
    keys.push(dateKey(date));
  }
  return keys;
}

function addEntity(
  log: Record<string, EntityRecord>,
  current: UsageReading[],
  previous: Record<string, {on: boolean; name: string}> | undefined,
  deltaSeconds: number
): void {
  for (const item of current) {
    const record = (log[item.id] ??= {name: item.name, onSeconds: 0, activations: 0});
    if (item.name) record.name = item.name;
    if (previous?.[item.id]?.on && deltaSeconds > 0) record.onSeconds += deltaSeconds;
    if (previous && item.on && !previous[item.id]?.on) record.activations += 1;
  }
}

/** Пустые сутки нужны, чтобы в ответе были все дни периода, даже без данных. */
function toDay(date: string, record: DayRecord | undefined): DeviceStatsDay {
  const day = record ?? emptyDay();
  const list = (log: Record<string, EntityRecord>): DeviceUsage[] =>
    Object.entries(log)
      .map(([id, item]) => ({
        id,
        name: item.name,
        seconds: roundSeconds(item.onSeconds),
        activations: item.activations,
      }))
      .filter((item) => item.seconds > 0 || item.activations > 0)
      .sort((a, b) => b.seconds - a.seconds || a.name.localeCompare(b.name, 'ru'));
  return {
    date,
    tv: {seconds: roundSeconds(day.tvSeconds), activations: day.tvActivations},
    secondTv: {seconds: roundSeconds(day.secondTvSeconds), activations: day.secondTvActivations},
    xbox: {seconds: roundSeconds(day.xboxSeconds), activations: day.xboxActivations},
    kettle: {
      heatingSeconds: roundSeconds(day.kettleHeatingSeconds),
      warmSeconds: roundSeconds(day.kettleWarmSeconds),
      boils: day.kettleBoils,
    },
    lights: list(day.lights),
    switches: list(day.switches),
  };
}

export function createDeviceStats(options: DeviceStatsOptions): DeviceStatsCollector {
  const now = options.now ?? (() => new Date());
  let stored: Stored = {days: {}, last: null};
  let available = false;
  let started = false;
  let failed = false;

  if (options.filePath) {
    try {
      const raw = JSON.parse(readFileSync(options.filePath, 'utf8')) as Partial<Stored>;
      if (raw && typeof raw === 'object' && raw.days && typeof raw.days === 'object') {
        stored = {days: raw.days, last: raw.last ?? null};
        available = stored.last !== null;
      }
    } catch {
      // Журнала ещё нет.
    }
  }

  const save = () => {
    if (!options.filePath) return;
    try {
      mkdirSync(path.dirname(options.filePath), {recursive: true});
      writeFileSync(options.filePath, JSON.stringify(stored));
    } catch (error) {
      console.error('[stats] не удалось сохранить статистику устройств:', error);
    }
  };

  const sample = async () => {
    const at = now();
    const [mediaResult, kettleResult, statesResult] = await Promise.allSettled([
      options.readMedia?.() ?? Promise.resolve(null),
      options.readKettle?.() ?? Promise.resolve(null),
      options.readStates?.() ?? Promise.resolve(null),
    ]);
    const media = mediaResult.status === 'fulfilled' ? mediaResult.value : null;
    const kettle = kettleResult.status === 'fulfilled' ? kettleResult.value : null;
    const states = statesResult.status === 'fulfilled' ? statesResult.value : null;
    const mediaOk = media !== null && media.error === null;
    const kettleOk = kettle !== null && kettle.online;
    const statesOk = states !== null;
    if (!mediaOk && !kettleOk && !statesOk) {
      if (!failed) console.error('[stats] устройства не прочитаны: Home Assistant не ответил');
      failed = true;
      return;
    }
    failed = false;
    available = true;

    const previous = stored.last;
    const elapsed = previous ? at.getTime() - previous.at : 0;
    // После долгого перерыва нельзя честно сказать, сколько устройство было включено.
    const deltaSeconds = previous && elapsed > 0 && elapsed <= MAX_GAP_MS ? elapsed / 1000 : 0;
    const day = (stored.days[dateKey(at)] ??= emptyDay());

    if (mediaOk) {
      const tv = media.tv?.power === 'on';
      const secondTv = media.secondTv?.power === 'on';
      const xbox = media.xbox?.power === 'on';
      if (previous?.tv && deltaSeconds > 0) day.tvSeconds += deltaSeconds;
      if (previous && tv && !previous.tv) day.tvActivations += 1;
      if (previous?.secondTv && deltaSeconds > 0) day.secondTvSeconds += deltaSeconds;
      if (previous && secondTv && !previous.secondTv) day.secondTvActivations += 1;
      if (previous?.xbox && deltaSeconds > 0) day.xboxSeconds += deltaSeconds;
      if (previous && xbox && !previous.xbox) day.xboxActivations += 1;
      stored.last = {
        at: at.getTime(),
        tv,
        secondTv,
        xbox,
        kettleStatus: previous?.kettleStatus ?? null,
        lights: previous?.lights ?? {},
        switches: previous?.switches ?? {},
      };
    }

    const last = stored.last;
    if (kettleOk && last) {
      const status = kettle.status;
      const prevStatus = previous?.kettleStatus ?? null;
      if (prevStatus && KETTLE_HEATING.has(prevStatus) && deltaSeconds > 0) day.kettleHeatingSeconds += deltaSeconds;
      if (prevStatus?.includes(KETTLE_WARM_MARK) && deltaSeconds > 0) day.kettleWarmSeconds += deltaSeconds;
      if (status === KETTLE_BOILING && prevStatus !== KETTLE_BOILING) day.kettleBoils += 1;
      last.kettleStatus = status;
    }

    if (statesOk && last) {
      addEntity(day.lights, states.lights, previous?.lights, deltaSeconds);
      addEntity(day.switches, states.switches, previous?.switches, deltaSeconds);
      last.lights = Object.fromEntries(states.lights.map((item) => [item.id, {on: item.on, name: item.name}]));
      last.switches = Object.fromEntries(states.switches.map((item) => [item.id, {on: item.on, name: item.name}]));
    }

    if (!last) {
      // Первый замер: запоминаем состояние, время начнёт копиться со следующего.
      stored.last = {
        at: at.getTime(),
        tv: mediaOk && media.tv?.power === 'on',
        secondTv: mediaOk && media.secondTv?.power === 'on',
        xbox: mediaOk && media.xbox?.power === 'on',
        kettleStatus: kettleOk ? kettle.status : null,
        lights: Object.fromEntries((states?.lights ?? []).map((item) => [item.id, {on: item.on, name: item.name}])),
        switches: Object.fromEntries((states?.switches ?? []).map((item) => [item.id, {on: item.on, name: item.name}])),
      };
    } else if (mediaOk || kettleOk || statesOk) {
      stored.last = {...last, at: at.getTime()};
    }

    for (const key of Object.keys(stored.days).sort().slice(0, -KEEP_DAYS)) delete stored.days[key];
    save();
  };

  const summary = (days?: number): DeviceStats => {
    const period = clampDays(days);
    const keys = dayKeys(now(), period);
    const daily = keys.map((key) => toDay(key, stored.days[key]));

    const totalEntity = (pickLog: (day: DayRecord) => Record<string, EntityRecord>): DeviceUsage[] => {
      const totals = new Map<string, EntityRecord>();
      for (const key of keys) {
        const record = stored.days[key];
        if (!record) continue;
        for (const [id, item] of Object.entries(pickLog(record))) {
          let total = totals.get(id);
          if (!total) {
            total = {name: item.name, onSeconds: 0, activations: 0};
            totals.set(id, total);
          }
          total.name = item.name || total.name;
          total.onSeconds += item.onSeconds;
          total.activations += item.activations;
        }
      }
      return [...totals.entries()]
        .map(([id, item]) => ({
          id,
          name: item.name,
          seconds: roundSeconds(item.onSeconds),
          activations: item.activations,
        }))
        .filter((item) => item.seconds > 0 || item.activations > 0)
        .sort((a, b) => b.seconds - a.seconds || a.name.localeCompare(b.name, 'ru'));
    };

    const sum = (selector: (day: DayRecord) => number) =>
      keys.reduce((total, key) => total + (stored.days[key] ? selector(stored.days[key]) : 0), 0);
    const sumActivations = (selector: (day: DeviceStatsDay) => {seconds: number; activations: number}) =>
      daily.reduce((acc, day) => ({seconds: acc.seconds + selector(day).seconds, activations: acc.activations + selector(day).activations}), {
        seconds: 0,
        activations: 0,
      });
    const tv = sumActivations((day) => day.tv);
    const secondTv = sumActivations((day) => day.secondTv);
    const xbox = sumActivations((day) => day.xbox);
    const timeKeys = Object.keys(stored.days).sort();

    return {
      available: available && !failed,
      days: period,
      generatedAt: now().toISOString(),
      lastSampleAt: stored.last ? new Date(stored.last.at).toISOString() : null,
      since: timeKeys[0] ?? null,
      totals: {
        tv: {id: 'tv', name: 'Телевизор в гостиной', seconds: tv.seconds, activations: tv.activations},
        secondTv: {id: 'secondTv', name: 'Телевизор в спальне', seconds: secondTv.seconds, activations: secondTv.activations},
        xbox: {id: 'xbox', name: 'Xbox', seconds: xbox.seconds, activations: xbox.activations},
        kettle: {
          name: 'Чайник',
          heatingSeconds: roundSeconds(sum((day) => day.kettleHeatingSeconds)),
          warmSeconds: roundSeconds(sum((day) => day.kettleWarmSeconds)),
          boils: keys.reduce((total, key) => total + (stored.days[key]?.kettleBoils ?? 0), 0),
        },
        lights: totalEntity((day) => day.lights),
        switches: totalEntity((day) => day.switches),
      },
      daily,
    };
  };

  return {
    start() {
      if (started) return;
      started = true;
      void sample();
      setInterval(() => void sample(), options.intervalMs ?? 60_000).unref();
    },
    sample,
    summary,
  };
}
