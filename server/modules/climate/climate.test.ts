import assert from 'node:assert/strict';
import {describe, test} from 'node:test';
import {
  bucketByHour,
  ClimateSourceError,
  createSupabaseRowReader,
  evaluateAirQuality,
  isSensorId,
  readHistory,
  readSensors,
  toReading,
} from './sensors.ts';
import type {RowReader} from './sensors.ts';

const NOW = new Date('2026-12-24T10:30:00.000Z');
const fresh = '2026-12-24T10:25:00.000Z';

describe('показания датчиков', () => {
  test('невозможные значения отбрасываются, а не показываются', () => {
    // Так выглядит настоящий сбой датчика квартиры.
    const broken = toReading({created_at: fresh, temperature: 42.14, humidity: 0, pressure: 1096.16, co2: 581});
    assert.equal(broken.temperature, null);
    assert.equal(broken.humidity, null);
    assert.equal(broken.pressure, null);
    assert.equal(broken.co2, 581);

    const ok = toReading({created_at: fresh, temperature: 18.46, humidity: 37.9, pressure: 687.3});
    assert.deepEqual(
      [ok.temperature, ok.humidity, ok.pressure, ok.co2, ok.pm25],
      [18.5, 38, 687, null, null]
    );
  });

  test('на балконе уличный щуп важнее датчика в корпусе', () => {
    const reading = toReading({created_at: fresh, temperature: 5.37, ds18_temperature: -1.12, humidity: 45.78, pressure: 687.68, pm25: 52, pm10: 60});
    assert.equal(reading.temperature, -1.1);
    assert.equal(reading.pm25, 52);
    assert.equal(toReading({temperature: 5.37, ds18_temperature: null}).temperature, 5.4);
  });

  test('качество воздуха', () => {
    assert.equal(evaluateAirQuality(null, null), null);
    assert.equal(evaluateAirQuality(600, null)?.level, 'good');
    assert.equal(evaluateAirQuality(900, null)?.level, 'moderate');
    assert.equal(evaluateAirQuality(600, 52)?.level, 'poor');
  });

  test('три датчика; замолчавший датчик отдаёт пустые значения и своё время', async () => {
    const calls: Array<{table: string; query: Record<string, string>}> = [];
    const read: RowReader = async (table, query) => {
      calls.push({table, query});
      if (table === 'flat_climate_metrics') {
        return [{created_at: fresh, temperature: 22.4, humidity: 41, pressure: 688, co2: 900}];
      }
      if (table === 'telemetry') {
        return [{created_at: '2026-12-24T08:00:00.000Z', temperature: 18.5, humidity: 38, pressure: 687}];
      }
      return [];
    };
    const [apartment, bedroom, balcony] = await readSensors(read, NOW);

    assert.equal(apartment.id, 'apartment');
    assert.equal(apartment.temperature, 22.4);
    assert.equal(apartment.airQuality, 'moderate');
    assert.equal(apartment.updatedAt, fresh);

    assert.equal(bedroom.temperature, null);
    assert.equal(bedroom.updatedAt, '2026-12-24T08:00:00.000Z');

    assert.equal(balcony.name, 'Балкон');
    assert.equal(balcony.temperature, null);
    assert.equal(balcony.airQuality, null);

    const telemetry = calls.find((call) => call.table === 'telemetry');
    assert.equal(telemetry?.query.device_id, 'eq.esp32-bedroom');
    assert.equal(telemetry?.query.limit, '1');
  });

  test('идентификатор датчика проверяется по списку', () => {
    assert.equal(isSensorId('bedroom'), true);
    assert.equal(isSensorId('telemetry'), false);
  });
});

describe('история', () => {
  test('24 точки по часам, среднее за час, пустые часы — null', () => {
    const points = bucketByHour(
      [
        toReading({created_at: '2026-12-24T10:05:00Z', temperature: 20, humidity: 40, pressure: 688}),
        toReading({created_at: '2026-12-24T10:25:00Z', temperature: 21, humidity: 42, pressure: 688}),
        toReading({created_at: '2026-12-24T08:10:00Z', temperature: 19, humidity: 44, pressure: 687}),
        toReading({created_at: '2026-12-22T08:10:00Z', temperature: 5, humidity: 44, pressure: 687}),
      ],
      NOW
    );
    assert.equal(points.length, 24);
    assert.equal(points[23].temperature, 20.5);
    assert.equal(points[23].humidity, 41);
    assert.equal(points[22].temperature, null);
    assert.equal(points[21].temperature, 19);
    assert.equal(points[0].temperature, null);
    assert.match(points[23].time, /^\d{2}:00$/);
  });

  test('редкий датчик — один запрос, частый — по одному показанию на час', async () => {
    const count = async (id: 'apartment' | 'bedroom') => {
      const queries: Array<Record<string, string>> = [];
      await readHistory(
        async (_table, query) => {
          queries.push(query);
          return [];
        },
        id,
        NOW
      );
      return queries;
    };
    const apartment = await count('apartment');
    assert.equal(apartment.length, 1);
    assert.equal(apartment[0].created_at, 'gte.2026-12-23T11:00:00.000Z');

    const bedroom = await count('bedroom');
    assert.equal(bedroom.length, 24);
    assert.ok(bedroom.every((query) => query.limit === '1' && query.device_id === 'eq.esp32-bedroom'));
  });
});

describe('чтение из Supabase', () => {
  test('адрес, ключ и ошибки', async () => {
    const calls: Array<{url: string; headers: Record<string, string>}> = [];
    const reader = (respond: () => Response) =>
      createSupabaseRowReader({
        supabaseUrl: 'http://supabase.test',
        anonKey: 'anon',
        fetchImpl: (async (url: string, init: {headers: Record<string, string>}) => {
          calls.push({url, headers: init.headers});
          return respond();
        }) as unknown as typeof fetch,
      });

    const rows = await reader(() => Response.json([{a: 1}]))('weather_logs', {limit: '1'});
    assert.deepEqual(rows, [{a: 1}]);
    assert.equal(calls[0].url, 'http://supabase.test/rest/v1/weather_logs?limit=1');
    assert.equal(calls[0].headers.apikey, 'anon');

    await assert.rejects(reader(() => new Response('x', {status: 500}))('t', {}), ClimateSourceError);
    await assert.rejects(
      reader(() => {
        throw new Error('ECONNREFUSED');
      })('t', {}),
      ClimateSourceError
    );
  });
});
