import type {HomeAssistantConfig} from '../devices/homeassistant.ts';
import {HA_BEDROOM_TABLE} from './sensors.ts';
import type {RowReader} from './sensors.ts';

type Row = Record<string, unknown>;

/** Датчики одной комнаты в Home Assistant. */
export interface RoomEntities {
  temperature: string;
  humidity: string;
  pressure: string;
}

const METRICS = ['temperature', 'humidity', 'pressure'] as const;
type Metric = (typeof METRICS)[number];

/** Плата спальни на ESPHome: имена датчиков можно заменить в настройках. */
const BEDROOM_DEFAULTS: RoomEntities = {
  temperature: 'sensor.spalnia_esp32_ir_remote_temperatura_spalni',
  humidity: 'sensor.spalnia_esp32_ir_remote_vlazhnost_spalni',
  pressure: 'sensor.spalnia_esp32_ir_remote_davlenie_spalni',
};

const ENTITY_ID = /^sensor\.[a-z0-9_]+$/;

/** Датчики спальни: HA_BEDROOM_TEMPERATURE_ENTITY, HA_BEDROOM_HUMIDITY_ENTITY, HA_BEDROOM_PRESSURE_ENTITY. */
export function bedroomEntities(env: Record<string, string | undefined> = process.env): RoomEntities {
  const pick = (key: string, fallback: string) => {
    const value = env[key]?.trim();
    return value && ENTITY_ID.test(value) ? value : fallback;
  };
  return {
    temperature: pick('HA_BEDROOM_TEMPERATURE_ENTITY', BEDROOM_DEFAULTS.temperature),
    humidity: pick('HA_BEDROOM_HUMIDITY_ENTITY', BEDROOM_DEFAULTS.humidity),
    pressure: pick('HA_BEDROOM_PRESSURE_ENTITY', BEDROOM_DEFAULTS.pressure),
  };
}

interface HaState {
  state?: unknown;
  last_changed?: unknown;
  last_updated?: unknown;
  last_reported?: unknown;
  attributes?: {unit_of_measurement?: unknown};
}

const HPA_TO_MMHG = 0.750062;
/** Во что пересчитать значение, чтобы давление было в мм рт. ст., как у остальных датчиков. */
const factorFor = (metric: Metric, unit: unknown): number =>
  metric === 'pressure' && (unit === 'hPa' || unit === 'mbar') ? HPA_TO_MMHG : metric === 'pressure' && unit === 'kPa' ? HPA_TO_MMHG * 10 : 1;

/** «unavailable» и «unknown» — не число: датчик не на связи. */
const value = (state: unknown, factor: number): number | null => {
  const parsed = typeof state === 'string' && state.trim() !== '' ? Number(state) : NaN;
  return Number.isFinite(parsed) ? parsed * factor : null;
};

const timeOf = (state: HaState): number =>
  Date.parse(String(state.last_reported ?? state.last_updated ?? state.last_changed ?? ''));

/**
 * История трёх датчиков → строки «время и три показания».
 * Home Assistant хранит только изменения, поэтому значение действует, пока не придёт следующее.
 * Показания одной посылки приходят с разницей в миллисекунды и собираются в одну строку.
 */
export function toRows(history: Record<Metric, HaState[]>): Row[] {
  const events: {at: number; metric: Metric; value: number | null}[] = [];
  for (const metric of METRICS) {
    const states = history[metric] ?? [];
    // Единица измерения есть только у первой записи сокращённого ответа.
    const factor = factorFor(metric, states[0]?.attributes?.unit_of_measurement);
    for (const state of states) {
      const at = timeOf(state);
      if (Number.isFinite(at)) events.push({at, metric, value: value(state.state, factor)});
    }
  }
  events.sort((a, b) => a.at - b.at);

  const rows: Row[] = [];
  const current: Record<Metric, number | null> = {temperature: null, humidity: null, pressure: null};
  let second = NaN;
  for (const event of events) {
    current[event.metric] = event.value;
    const eventSecond = Math.floor(event.at / 1000);
    const row = {created_at: new Date(event.at).toISOString(), ...current};
    if (eventSecond === second) rows[rows.length - 1] = row;
    else rows.push(row);
    second = eventSecond;
  }
  return rows.filter((row) => METRICS.some((metric) => row[metric] !== null));
}

/** Границы времени из запроса к базе: `created_at=gte.A` либо `and=(created_at.gte.A,created_at.lt.B)`. */
export function rangeOf(query: Record<string, string>): {since: number | null; until: number | null} {
  const since = /gte\.([^,)]+)/.exec(query.created_at ?? query.and ?? '')?.[1];
  const until = /created_at\.lt\.([^,)]+)/.exec(query.and ?? '')?.[1];
  const parse = (text: string | undefined) => (text && Number.isFinite(Date.parse(text)) ? Date.parse(text) : null);
  return {since: parse(since), until: parse(until)};
}

/**
 * Читает показания комнаты из Home Assistant так, как их отдала бы база: строки, новые первыми.
 * Запрос без границ времени — последнее показание. Сбой Home Assistant — пустой ответ:
 * комната «молчит», остальные датчики продолжают отвечать.
 */
export function createHaRoomReader(
  config: Pick<HomeAssistantConfig, 'url' | 'token'>,
  entities: RoomEntities,
  fetchImpl: typeof fetch = fetch
): (query: Record<string, string>) => Promise<Row[]> {
  const get = async (path: string): Promise<unknown> => {
    const response = await fetchImpl(`${config.url}${path}`, {
      headers: {authorization: `Bearer ${config.token}`},
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) throw new Error(`Home Assistant ответил ${response.status}`);
    return response.json();
  };

  const latest = async (): Promise<Row[]> => {
    const states = (await Promise.all(METRICS.map((metric) => get(`/api/states/${entities[metric]}`)))) as HaState[];
    const history = Object.fromEntries(METRICS.map((metric, index) => [metric, [states[index]]])) as Record<Metric, HaState[]>;
    const rows = toRows(history);
    if (rows.length === 0) return [];
    // Три датчика одной платы: время показания — самое свежее из трёх.
    return [{...rows[rows.length - 1], created_at: new Date(Math.max(...states.map(timeOf).filter(Number.isFinite))).toISOString()}];
  };

  const period = async (since: number, until: number | null): Promise<Row[]> => {
    const params = new URLSearchParams({filter_entity_id: METRICS.map((metric) => entities[metric]).join(','), minimal_response: ''});
    if (until !== null) params.set('end_time', new Date(until).toISOString());
    const body = (await get(`/api/history/period/${encodeURIComponent(new Date(since).toISOString())}?${params}`)) as (HaState & {entity_id?: string})[][];
    const history = {temperature: [], humidity: [], pressure: []} as Record<Metric, HaState[]>;
    for (const states of Array.isArray(body) ? body : []) {
      const metric = METRICS.find((name) => entities[name] === states[0]?.entity_id);
      if (metric) history[metric] = states;
    }
    // Первая запись — состояние на начало окна: оно относится к более раннему времени.
    return toRows(history).filter((row) => Date.parse(String(row.created_at)) >= since);
  };

  return async (query) => {
    const {since, until} = rangeOf(query);
    try {
      // Ограничение числа строк нужно базе; история из Home Assistant отдаётся целиком, иначе потерялось бы начало суток.
      return since === null ? await latest() : (await period(since, until)).reverse();
    } catch (error) {
      console.error('[climate] Home Assistant не отдал показания комнаты:', error instanceof Error ? error.message : error);
      return [];
    }
  };
}

/** База показаний, в которой спальня читается из Home Assistant; без него спальня пуста. */
export function withHaBedroom(read: RowReader, readBedroom: ((query: Record<string, string>) => Promise<Row[]>) | null): RowReader {
  return (table, query) => (table === HA_BEDROOM_TABLE ? (readBedroom ? readBedroom(query) : Promise.resolve([])) : read(table, query));
}
