/**
 * Ответы в том же виде, в каком их отдавал Telegram-бот (`/api/temperature`, `/api/weather`):
 * ими пользуется внешний сайт, поэтому имена полей и статусы повторены точно.
 */
export type Row = Record<string, unknown>;

export const STALE_AFTER_MS = 2 * 60 * 60 * 1000;
export const SUMMARY_HOURS = 24;

const present = (value: unknown) => value !== null && value !== undefined;

export const roundOne = (value: unknown): number | null => {
  if (!present(value)) return null;
  const num = Number(value);
  return Number.isFinite(num) ? parseFloat(num.toFixed(1)) : null;
};

export const roundInt = (value: unknown): number | null => {
  if (!present(value)) return null;
  const num = Number(value);
  return Number.isFinite(num) ? Math.round(num) : null;
};

const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

const isStale = (recordedAt: string | null, now: Date) =>
  recordedAt === null || now.getTime() - new Date(recordedAt).getTime() > STALE_AFTER_MS;

function flatArray(log: Row | null) {
  if (!log) return [];
  return [
    {
      id: log.id,
      temperature: roundOne(log.temperature),
      pressure: roundOne(log.pressure),
      humidity: roundOne(log.humidity),
      eco2: roundInt(log.eco2),
      tvoc: roundInt(log.tvoc),
      created_at: log.created_at,
    },
  ];
}

function temperatureBlock(log: Row | null, source: string, field: 'temperature' | 'ds18_temperature', now: Date) {
  const isDs18 = field === 'ds18_temperature';
  const sensor = isDs18 ? 'DS18B20' : 'BME280';
  if (!log) {
    return {
      temperature: 'Датчик недоступен',
      temperature_value: null,
      unit: '°C',
      pressure: null,
      pressure_unit: 'мм рт. ст.',
      humidity: null,
      humidity_unit: '%',
      sensor,
      source,
      timestamp: null,
      status: 'error',
    };
  }
  const temp = roundOne(log[field]);
  const recordedAt = text(log.climate_updated_at) ?? text(log.created_at);
  return {
    temperature: temp !== null ? `${temp}°C` : 'Датчик недоступен',
    temperature_value: temp,
    unit: '°C',
    pressure: roundOne(log.pressure),
    pressure_unit: 'мм рт. ст.',
    humidity: roundOne(log.humidity),
    humidity_unit: '%',
    sensor,
    source,
    timestamp: recordedAt,
    status: isStale(recordedAt, now) ? 'stale' : 'online',
    ...(isDs18 ? {bme280: {temperature: roundOne(log.temperature), deprecated: true}} : {}),
  };
}

/** GET /api/temperature */
export function temperatureResponse(flatLog: Row | null, balconyLog: Row | null, now: Date) {
  const flat = temperatureBlock(flatLog, 'flat_climate_metrics', 'temperature', now);
  const balcony = temperatureBlock(balconyLog, 'weather_logs', 'ds18_temperature', now);
  const {source: _source, ...data} = balcony;
  return {success: true, data, flat, balcony};
}

function stats(records: Row[], field: string) {
  // Пустые значения пропускаем: Number(null) дал бы ноль и занизил минимум.
  const values = records
    .filter((record) => present(record[field]))
    .map((record) => Number(record[field]))
    .filter((value) => Number.isFinite(value));
  if (!values.length) return null;
  return {
    min: roundOne(Math.min(...values)),
    max: roundOne(Math.max(...values)),
    avg: roundOne(values.reduce((a, b) => a + b, 0) / values.length),
  };
}

const emptyWeather = (timestamp: string | null) => ({
  ds18b20: {temperature: null, unit: '°C', timestamp, status: 'error'},
  bme280: {
    temperature: null,
    deprecated: true,
    unit: '°C',
    pressure: null,
    pressure_unit: 'мм рт. ст.',
    humidity: null,
    humidity_unit: '%',
    timestamp,
    status: 'error',
  },
  pms5003: {pm1_0: null, pm2_5: null, pm10_0: null, pm_unit: 'мкг/м³', timestamp, status: 'error'},
});

/** GET /api/weather */
export function weatherResponse(log: Row | null, flatLog: Row | null, history: Row[], now: Date) {
  const flat = flatArray(flatLog);
  if (!log) return {success: true, ...emptyWeather(null), flat};

  const bmeAt = text(log.climate_updated_at) ?? text(log.created_at);
  const pmsAt = text(log.pms_updated_at) ?? text(log.created_at);
  const bmeStatus = isStale(bmeAt, now) ? 'stale' : 'online';
  // Так было у бота: свежая пыль помечена «no_data», а не «online». Сайт к этому привык.
  const pmsStatus = isStale(pmsAt, now) ? 'stale' : 'no_data';
  return {
    success: true,
    ds18b20: {
      temperature: roundOne(log.ds18_temperature),
      unit: '°C',
      timestamp: bmeAt,
      status: present(log.ds18_temperature) ? bmeStatus : 'no_data',
    },
    bme280: {
      temperature: roundOne(log.temperature),
      deprecated: true,
      unit: '°C',
      pressure: roundOne(log.pressure),
      pressure_unit: 'мм рт. ст.',
      humidity: roundOne(log.humidity),
      humidity_unit: '%',
      timestamp: bmeAt,
      status: bmeStatus,
    },
    pms5003: {
      pm1_0: roundOne(log.pm1_0),
      pm2_5: roundOne(log.pm2_5),
      pm10_0: roundOne(log.pm10_0),
      pm_unit: 'мкг/м³',
      timestamp: pmsAt,
      status: log.pm1_0 !== null ? pmsStatus : 'no_data',
    },
    flat,
    summary: {
      hours: SUMMARY_HOURS,
      ds18b20: {temperature: stats(history, 'ds18_temperature')},
      bme280: {
        temperature: stats(history, 'temperature'),
        humidity: stats(history, 'humidity'),
        pressure: stats(history, 'pressure'),
      },
      pms5003: {
        pm1_0: stats(history, 'pm1_0'),
        pm2_5: stats(history, 'pm2_5'),
        pm10_0: stats(history, 'pm10_0'),
      },
      records: history.length,
      generated_at: now.toISOString(),
    },
  };
}

/** Ответ при сбое базы — тоже в виде бота. */
export function weatherError(message: string, now: Date) {
  return {success: false, error: message, ...emptyWeather(now.toISOString()), flat: []};
}
