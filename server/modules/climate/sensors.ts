import type {
  AirQualityLevel,
  ClimateHistoryPoint,
  ClimateSensor,
} from '../../../src/api/client.ts';

export type SensorId = ClimateSensor['id'];
type Row = Record<string, unknown>;

/** Читает строки таблицы через REST локального Supabase. Подменяется в тестах. */
export type RowReader = (table: string, query: Record<string, string>) => Promise<Row[]>;

export class ClimateSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ClimateSourceError';
  }
}

export function createSupabaseRowReader(options: {
  supabaseUrl: string;
  anonKey: string;
  fetchImpl?: typeof fetch;
}): RowReader {
  const fetchImpl = options.fetchImpl ?? fetch;
  return async (table, query) => {
    const url = `${options.supabaseUrl}/rest/v1/${table}?${new URLSearchParams(query)}`;
    let response: globalThis.Response;
    try {
      response = await fetchImpl(url, {
        headers: {apikey: options.anonKey, authorization: `Bearer ${options.anonKey}`},
        signal: AbortSignal.timeout(8_000),
      });
    } catch (error) {
      throw new ClimateSourceError(
        `База показаний недоступна: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    if (!response.ok) {
      throw new ClimateSourceError(`База показаний ответила ${response.status} (${table})`);
    }
    const body: unknown = await response.json();
    return Array.isArray(body) ? (body as Row[]) : [];
  };
}

/** Откуда берутся показания каждого датчика. */
interface SensorSource {
  id: SensorId;
  name: string;
  table: string;
  /** Поля ответа: время и шесть показаний (null — датчик этого не измеряет). */
  select: string;
  filter: Record<string, string>;
  /** Строк в сутки немного — историю можно забрать одним запросом. */
  sparse: boolean;
  /** Датчик на улице: комнатные нормы к нему не относятся. */
  outdoor: boolean;
}

const SOURCES: SensorSource[] = [
  {
    id: 'apartment',
    name: 'Квартира',
    table: 'flat_climate_metrics',
    select: 'created_at,temperature,humidity,pressure,co2:eco2',
    filter: {},
    sparse: true,
    outdoor: false,
  },
  {
    id: 'bedroom',
    name: 'Спальня',
    table: 'telemetry',
    select:
      'created_at,temperature:payload->temperature,humidity:payload->humidity,pressure:payload->pressure',
    filter: {device_id: 'eq.esp32-bedroom'},
    // Спальня пишет каждые 10 секунд: за сутки это тысячи строк.
    sparse: false,
    outdoor: false,
  },
  {
    id: 'balcony',
    name: 'Балкон',
    table: 'weather_logs',
    // Уличный щуп DS18 точнее датчика в корпусе, поэтому он в приоритете.
    select: 'created_at,temperature,ds18_temperature,humidity,pressure,pm25:pm2_5,pm10:pm10_0',
    filter: {},
    sparse: true,
    outdoor: true,
  },
];

/** Комнаты с датчиками — в том порядке, в каком о них говорит приложение. */
export function listRooms(): {id: SensorId; name: string; outdoor: boolean}[] {
  return SOURCES.map(({id, name, outdoor}) => ({id, name, outdoor}));
}

export function isSensorId(value: string): value is SensorId {
  return SOURCES.some((source) => source.id === value);
}

function num(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function inRange(value: number | null, min: number, max: number): number | null {
  return value !== null && value >= min && value <= max ? value : null;
}

function round(value: number | null, decimals: number): number | null {
  if (value === null) return null;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

interface Reading {
  at: string | null;
  temperature: number | null;
  humidity: number | null;
  pressure: number | null;
  co2: number | null;
  pm25: number | null;
  pm10: number | null;
}

/**
 * Приводит строку таблицы к показаниям и отбрасывает физически невозможные значения:
 * неисправный датчик присылает числа вроде влажности 0 % или давления 1096 мм рт. ст.
 * Давление — в мм рт. ст., как его присылают датчики.
 */
export function toReading(row: Row): Reading {
  let temperature = inRange(num(row.ds18_temperature) ?? num(row.temperature), -50, 60);
  const rawHumidity = num(row.humidity);
  const rawPressure = num(row.pressure);
  const humidity = inRange(rawHumidity, 1, 100);
  const pressure = inRange(rawPressure, 450, 820);

  // Температура, влажность и давление идут с одного чипа: если два из трёх показаний
  // невозможны, температуре с него тоже нельзя верить.
  const chipBroken =
    rawHumidity !== null && humidity === null && rawPressure !== null && pressure === null;
  if (chipBroken && num(row.ds18_temperature) === null) temperature = null;

  return {
    at: typeof row.created_at === 'string' ? row.created_at : null,
    temperature: round(temperature, 1),
    humidity: round(humidity, 0),
    pressure: round(pressure, 0),
    co2: round(inRange(num(row.co2), 300, 10_000), 0),
    pm25: round(inRange(num(row.pm25), 0, 1000), 0),
    pm10: round(inRange(num(row.pm10), 0, 2000), 0),
  };
}

export function evaluateAirQuality(
  co2: number | null,
  pm25: number | null
): {level: AirQualityLevel; label: string} | null {
  if (co2 === null && pm25 === null) return null;
  if ((co2 !== null && co2 >= 1100) || (pm25 !== null && pm25 >= 35)) {
    return {level: 'poor', label: 'Плохое'};
  }
  if ((co2 !== null && co2 >= 800) || (pm25 !== null && pm25 >= 15)) {
    return {level: 'moderate', label: 'Умеренное'};
  }
  return {level: 'good', label: 'Отличное'};
}

/** Показания старше этого срока считаются пропавшими: датчик не на связи. */
export const STALE_AFTER_MS = 60 * 60 * 1000;

export async function readSensors(read: RowReader, now: Date = new Date()): Promise<ClimateSensor[]> {
  return Promise.all(
    SOURCES.map(async (source): Promise<ClimateSensor> => {
      const rows = await read(source.table, {
        select: source.select,
        ...source.filter,
        order: 'created_at.desc',
        limit: '1',
      });
      const reading = rows[0] ? toReading(rows[0]) : null;
      const at = reading?.at ? new Date(reading.at) : null;
      const fresh = at !== null && now.getTime() - at.getTime() <= STALE_AFTER_MS;
      const value = fresh ? reading : null;
      const quality = evaluateAirQuality(value?.co2 ?? null, value?.pm25 ?? null);
      return {
        id: source.id,
        name: source.name,
        temperature: value?.temperature ?? null,
        humidity: value?.humidity ?? null,
        pressure: value?.pressure ?? null,
        co2: value?.co2 ?? null,
        pm25: value?.pm25 ?? null,
        pm10: value?.pm10 ?? null,
        airQuality: quality?.level ?? null,
        airQualityLabel: quality?.label ?? null,
        // Время самого показания, а не запроса: по нему видно, что датчик замолчал.
        updatedAt: (at ?? now).toISOString(),
      };
    })
  );
}

const HOUR_MS = 60 * 60 * 1000;
const METRICS = ['temperature', 'humidity', 'pressure', 'co2', 'pm25', 'pm10'] as const;

function hourLabel(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:00`;
}

/** Усредняет показания по часам; час без показаний остаётся пустым. */
export function bucketByHour(readings: Reading[], now: Date): ClimateHistoryPoint[] {
  const currentHour = Math.floor(now.getTime() / HOUR_MS) * HOUR_MS;
  const points: ClimateHistoryPoint[] = [];
  for (let offset = 23; offset >= 0; offset--) {
    const start = currentHour - offset * HOUR_MS;
    const inHour = readings.filter((reading) => {
      const time = reading.at ? Date.parse(reading.at) : NaN;
      return time >= start && time < start + HOUR_MS;
    });
    const point: ClimateHistoryPoint = {
      time: hourLabel(new Date(start)),
      temperature: null,
      humidity: null,
      pressure: null,
      co2: null,
      pm25: null,
      pm10: null,
    };
    for (const metric of METRICS) {
      const values = inHour.map((reading) => reading[metric]).filter((v): v is number => v !== null);
      if (values.length > 0) {
        const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
        point[metric] = round(mean, metric === 'temperature' ? 1 : 0);
      }
    }
    points.push(point);
  }
  return points;
}

/** История за 24 часа, по точке на час. */
export async function readHistory(
  read: RowReader,
  sensorId: SensorId,
  now: Date = new Date()
): Promise<ClimateHistoryPoint[]> {
  const source = SOURCES.find((item) => item.id === sensorId) as SensorSource;
  const currentHour = Math.floor(now.getTime() / HOUR_MS) * HOUR_MS;
  const since = new Date(currentHour - 23 * HOUR_MS);

  if (source.sparse) {
    const rows = await read(source.table, {
      select: source.select,
      ...source.filter,
      created_at: `gte.${since.toISOString()}`,
      order: 'created_at.desc',
      limit: '1000',
    });
    return bucketByHour(rows.map(toReading), now);
  }

  // Частый датчик: вместо тысяч строк берём по одному последнему показанию за каждый час.
  const readings = await Promise.all(
    Array.from({length: 24}, async (_, index) => {
      const start = new Date(since.getTime() + index * HOUR_MS);
      const end = new Date(start.getTime() + HOUR_MS);
      const rows = await read(source.table, {
        select: source.select,
        ...source.filter,
        and: `(created_at.gte.${start.toISOString()},created_at.lt.${end.toISOString()})`,
        order: 'created_at.desc',
        limit: '1',
      });
      return rows[0] ? toReading(rows[0]) : null;
    })
  );
  return bucketByHour(
    readings.filter((reading): reading is Reading => reading !== null),
    now
  );
}
