import type {Weather, WeatherPlace} from '../../../src/api/client.ts';

const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search';

/** Город по умолчанию, пока не выбран другой. */
export const DEFAULT_PLACE: WeatherPlace = {name: 'Ереван', country: 'Армения', latitude: 40.1777, longitude: 44.5126};

// Коды погоды ВМО, которые отдаёт Open-Meteo.
const CODES: [number[], string][] = [
  [[0], 'Ясно'],
  [[1], 'Преимущественно ясно'],
  [[2], 'Переменная облачность'],
  [[3], 'Пасмурно'],
  [[45, 48], 'Туман'],
  [[51, 53, 55], 'Морось'],
  [[56, 57], 'Ледяная морось'],
  [[61], 'Небольшой дождь'],
  [[63], 'Дождь'],
  [[65], 'Сильный дождь'],
  [[66, 67], 'Ледяной дождь'],
  [[71], 'Небольшой снег'],
  [[73], 'Снег'],
  [[75], 'Сильный снег'],
  [[77], 'Снежная крупа'],
  [[80, 81], 'Ливень'],
  [[82], 'Сильный ливень'],
  [[85, 86], 'Снегопад'],
  [[95], 'Гроза'],
  [[96, 99], 'Гроза с градом'],
];

export function describeCode(code: number): string {
  return CODES.find(([codes]) => codes.includes(code))?.[1] ?? 'Погода неизвестна';
}

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

export function isPlace(value: unknown): value is WeatherPlace {
  if (typeof value !== 'object' || value === null) return false;
  const place = value as Record<string, unknown>;
  const latitude = num(place.latitude);
  const longitude = num(place.longitude);
  return (
    typeof place.name === 'string' &&
    place.name.trim().length > 0 &&
    place.name.length <= 80 &&
    (place.country === undefined || (typeof place.country === 'string' && place.country.length <= 80)) &&
    latitude !== null &&
    Math.abs(latitude) <= 90 &&
    longitude !== null &&
    Math.abs(longitude) <= 180
  );
}

/** Разбирает ответ Open-Meteo; null — ответ не похож на прогноз. */
export function parseForecast(json: unknown, place: WeatherPlace, now: Date): Weather | null {
  const data = json as {current?: Record<string, unknown>; daily?: Record<string, unknown[]>} | null;
  const temperature = num(data?.current?.temperature_2m);
  const code = num(data?.current?.weather_code);
  const dates = data?.daily?.time;
  if (temperature === null || code === null || !Array.isArray(dates)) return null;
  const days: Weather['days'] = [];
  dates.forEach((date, index) => {
    const min = num(data?.daily?.temperature_2m_min?.[index]);
    const max = num(data?.daily?.temperature_2m_max?.[index]);
    const dayCode = num(data?.daily?.weather_code?.[index]);
    if (typeof date !== 'string' || min === null || max === null || dayCode === null) return;
    days.push({
      date,
      min,
      max,
      code: dayCode,
      text: describeCode(dayCode),
      precipitation: num(data?.daily?.precipitation_probability_max?.[index]),
    });
  });
  return {
    place,
    current: {
      temperature,
      feelsLike: num(data?.current?.apparent_temperature),
      humidity: num(data?.current?.relative_humidity_2m),
      wind: num(data?.current?.wind_speed_10m),
      code,
      text: describeCode(code),
    },
    days,
    updatedAt: now.toISOString(),
  };
}

export function parsePlaces(json: unknown): WeatherPlace[] {
  const results = (json as {results?: unknown[]} | null)?.results;
  if (!Array.isArray(results)) return [];
  const places: WeatherPlace[] = [];
  for (const raw of results as Record<string, unknown>[]) {
    const place = {
      name: raw.name,
      country: [raw.admin1, raw.country].filter((part) => typeof part === 'string' && part !== raw.name).join(', ') || undefined,
      latitude: raw.latitude,
      longitude: raw.longitude,
    };
    if (isPlace(place)) places.push(place);
  }
  return places;
}

export interface WeatherSource {
  forecast(place: WeatherPlace): Promise<Weather | null>;
  search(query: string): Promise<WeatherPlace[]>;
}

export function createWeatherSource(fetchImpl: typeof fetch = fetch, now: () => Date = () => new Date()): WeatherSource {
  const get = async (url: string, params: Record<string, string>): Promise<unknown> => {
    const response = await fetchImpl(`${url}?${new URLSearchParams(params)}`, {signal: AbortSignal.timeout(10_000)});
    if (!response.ok) throw new Error(`Open-Meteo ответил ${response.status}`);
    return response.json();
  };
  // Прогноз меняется редко: одного запроса на десять минут достаточно.
  let cached: {key: string; at: number; weather: Weather} | null = null;
  return {
    async forecast(place) {
      const key = `${place.latitude},${place.longitude}`;
      if (cached && cached.key === key && now().getTime() - cached.at < 10 * 60_000) return cached.weather;
      const weather = parseForecast(
        await get(FORECAST_URL, {
          latitude: String(place.latitude),
          longitude: String(place.longitude),
          current: 'temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code',
          daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
          timezone: 'auto',
          forecast_days: '5',
          wind_speed_unit: 'ms',
        }),
        place,
        now()
      );
      if (weather) cached = {key, at: now().getTime(), weather};
      return weather;
    },
    async search(query) {
      return parsePlaces(await get(GEOCODING_URL, {name: query, count: '6', language: 'ru'}));
    },
  };
}
