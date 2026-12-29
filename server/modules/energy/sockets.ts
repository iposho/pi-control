import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import type {SocketAnomaly, SocketsSummary} from '../../../src/api/client.ts';

type SocketSummaryAnomaly = SocketAnomaly;
import type {HomeAssistantConfig} from '../devices/homeassistant.ts';
import {addSample, dateKey} from './meter.ts';
import type {DayLog, Tariff} from './meter.ts';

/** Одна розетка так, как её сейчас видит Home Assistant; null — датчик молчит. */
export interface SocketReading {
  id: string;
  name: string;
  on: boolean | null;
  watts: number | null;
  volts: number | null;
  amps: number | null;
  /** Накопительный счётчик самой розетки, кВт·ч. */
  totalKwh: number | null;
}

export type SocketsReader = () => Promise<SocketReading[]>;

// Розетка — это switch.<имя>_socket класса outlet, рядом с ним датчики <имя>_power и другие.
const TEMPLATE = `
{% set out = namespace(list=[]) %}
{% for s in states.switch if s.attributes.device_class == 'outlet' and s.entity_id.endswith('_socket') %}
{% set id = s.entity_id[7:-7] %}
{% set base = 'sensor.' ~ id %}
{% if states[base ~ '_power'] is not none %}
{% set out.list = out.list + [{'id': id, 'area': area_name(s.entity_id), 'label': s.name, 'on': s.state,
  'watts': states(base ~ '_power'), 'volts': states(base ~ '_voltage'),
  'amps': states(base ~ '_current'), 'total': states(base ~ '_total_energy')}] %}
{% endif %}
{% endfor %}
{{ out.list | to_json }}`;

const number = (value: unknown): number | null => {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
};

export function toSocketReadings(raw: unknown): SocketReading[] {
  if (!Array.isArray(raw)) throw new Error('неожиданный ответ');
  return (raw as Record<string, unknown>[]).map((item) => {
    const id = String(item.id);
    return {
      id,
      name:
        typeof item.label === 'string' && item.label
          ? item.label.slice(0, 80)
          : typeof item.area === 'string' && item.area
            ? item.area.slice(0, 80)
            : id,
      on: item.on === 'on' ? true : item.on === 'off' ? false : null,
      watts: number(item.watts),
      volts: number(item.volts),
      amps: number(item.amps),
      totalKwh: number(item.total),
    };
  });
}

export function createSocketsReader(config: HomeAssistantConfig, fetchImpl: typeof fetch = fetch): SocketsReader {
  return async () => {
    const response = await fetchImpl(`${config.url}/api/template`, {
      method: 'POST',
      headers: {authorization: `Bearer ${config.token}`, 'content-type': 'application/json'},
      body: JSON.stringify({template: TEMPLATE}),
      signal: AbortSignal.timeout(4_000),
    });
    if (!response.ok) throw new Error(`ответ ${response.status}`);
    return toSocketReadings(JSON.parse(await response.text()));
  };
}

interface Stored {
  [id: string]: {
    days: DayLog;
    /** Показание счётчика, от которого считается следующая прибавка. */
    last: {kwh: number; at: number} | null;
  };
}

export interface SocketsMeter {
  start(): void;
  sample(): Promise<void>;
  summary(): SocketsSummary;
}

const KEEP_DAYS = 400;
/** Прибавку после долгого перерыва нельзя честно отнести ни к дню, ни к тарифу. */
const MAX_GAP_MS = 3_600_000;
const round = (value: number, digits: number) => Number(value.toFixed(digits));

export function createSocketsMeter(options: {
  read: SocketsReader;
  tariff: Tariff;
  filePath: string | null;
  intervalMs?: number;
  now?: () => Date;
}): SocketsMeter {
  const now = options.now ?? (() => new Date());
  let stored: Stored = {};
  let readings: SocketReading[] = [];
  let failed = false;
  let started = false;

  if (options.filePath) {
    try {
      const raw = JSON.parse(readFileSync(options.filePath, 'utf8')) as Stored;
      if (raw && typeof raw === 'object') stored = raw;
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
      console.error('[energy] не удалось сохранить расход розеток:', error);
    }
  };

  const sample = async () => {
    try {
      readings = await options.read();
      failed = false;
    } catch (error) {
      if (!failed) console.error('[energy] розетки не прочитаны:', error);
      failed = true;
      return;
    }
    const at = now();
    for (const {id, totalKwh} of readings) {
      if (totalKwh === null) continue;
      const socket = (stored[id] ??= {days: {}, last: null});
      const {last} = socket;
      socket.last = {kwh: totalKwh, at: at.getTime()};
      if (!last || at.getTime() - last.at > MAX_GAP_MS) continue;
      // Счётчик пошёл назад — розетку сбросили: начинаем отсчёт заново.
      if (totalKwh < last.kwh) continue;
      // Вт·ч за промежуток передаются как «мощность» за один час.
      addSample(socket.days, at, (totalKwh - last.kwh) * 1000, 1, options.tariff);
      for (const key of Object.keys(socket.days).sort().slice(0, -KEEP_DAYS)) delete socket.days[key];
    }
    save();
  };

  const total = (days: DayLog, prefix: string) => {
    let wh = 0;
    let cost = 0;
    for (const [key, record] of Object.entries(days)) {
      if (!key.startsWith(prefix)) continue;
      wh += record.day + record.night;
      cost += (record.day * options.tariff.day + record.night * options.tariff.night) / 1000;
    }
    return {kwh: round(wh / 1000, 3), cost: round(cost, 1)};
  };

  return {
    start() {
      if (started) return;
      started = true;
      void sample();
      setInterval(() => void sample(), options.intervalMs ?? 60_000).unref();
    },
    sample,
    summary() {
      const current = now();
      const today = dateKey(current);
      const dateOf = (offsetDays: number) => {
        const date = new Date(current.getFullYear(), current.getMonth(), current.getDate());
        date.setDate(date.getDate() - offsetDays);
        return dateKey(date);
      };
      const weekKeys = Array.from({length: 7}, (_, index) => dateOf(6 - index));
      const baselineKeys = Array.from({length: 7}, (_, index) => dateOf(index + 2));
      const dayKwh = (days: DayLog, key: string): number | null => {
        const record = days[key];
        return record ? (record.day + record.night) / 1000 : null;
      };
      const dayCost = (days: DayLog, key: string): number => total(days, key).cost;

      return {
        available: !failed,
        currency: options.tariff.currency,
        sockets: readings.map(({totalKwh: _total, ...reading}) => {
          const days = stored[reading.id]?.days ?? {};
          // Пока Home Assistant молчит, старые показания за текущие не выдаются.
          const live = failed ? {on: null, watts: null, volts: null, amps: null} : {};
          const baseline = baselineKeys
            .map((key) => dayKwh(days, key))
            .filter((value): value is number => value !== null);
          const averageKwh = baseline.length >= 3
            ? round(baseline.reduce((sum, value) => sum + value, 0) / baseline.length, 3)
            : null;
          const yesterday = dayKwh(days, dateOf(1));
          let anomaly: SocketSummaryAnomaly | null = null;
          if (averageKwh !== null && averageKwh >= 0.15 && yesterday !== null) {
            const ratio = yesterday / averageKwh;
            if (ratio >= 1.5 || ratio <= 0.5) {
              anomaly = {
                kind: ratio >= 1.5 ? 'high' : 'low',
                date: dateOf(1),
                kwh: round(yesterday, 3),
                averageKwh,
                ratio: round(ratio, 2),
              };
            }
          }
          return {
            ...reading,
            ...live,
            today: total(days, today),
            month: total(days, today.slice(0, 7)),
            week: weekKeys.map((date) => ({date, kwh: round(dayKwh(days, date) ?? 0, 3), cost: round(dayCost(days, date), 1)})),
            averageKwh,
            anomaly,
            since: Object.keys(days).sort()[0] ?? null,
          };
        }),
      };
    },
  };
}
