import assert from 'node:assert/strict';
import {describe, test} from 'node:test';
import {
  bucketByHour,
  bucketByWeek,
  ClimateSourceError,
  createSupabaseRowReader,
  evaluateAirQuality,
  isHistoryPeriod,
  isSensorId,
  readHistory,
  readSensors,
  toReading,
} from './sensors.ts';
import type {RowReader} from './sensors.ts';
import {createClimateModule} from './index.ts';
import express from 'express';
import {buildDigestText, describeRoom, readClimateDigest, temperatureRange} from './digest.ts';
import {CLIMATE_NORMS} from './norms.ts';
import {NORMS} from '../../../src/utils/norms.ts';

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

describe('история за неделю', () => {
  test('56 точек по три часа, среднее за отрезок, старше недели не попадает', () => {
    const points = bucketByWeek(
      [
        toReading({created_at: '2026-12-24T10:05:00Z', temperature: 20, humidity: 40, pressure: 688}),
        toReading({created_at: '2026-12-24T10:25:00Z', temperature: 21, humidity: 42, pressure: 688}),
        toReading({created_at: '2026-12-21T10:25:00Z', temperature: 15, humidity: 50, pressure: 690}),
        toReading({created_at: '2026-12-10T10:25:00Z', temperature: 5, humidity: 44, pressure: 687}),
      ],
      NOW
    );
    assert.equal(points.length, 56);
    assert.equal(points[55].temperature, 20.5);
    assert.equal(points[55].humidity, 41);
    assert.equal(points[54].temperature, null);
    // Трое суток назад — на 24 отрезка раньше.
    assert.equal(points[31].temperature, 15);
    assert.equal(points.filter((point) => point.temperature !== null).length, 2);
    assert.match(points[55].time, /^(пн|вт|ср|чт|пт|сб|вс) \d{2}:00$/);
    // Подписи в пределах недели не повторяются: по ним строится ось графика.
    assert.equal(new Set(points.map((point) => point.time)).size, 56);
  });

  test('редкий датчик читается сутками, частый — по одному показанию на отрезок', async () => {
    const count = async (id: 'apartment' | 'bedroom') => {
      const queries: Array<Record<string, string>> = [];
      let running = 0;
      let peak = 0;
      const points = await readHistory(
        async (_table, query) => {
          queries.push(query);
          running++;
          peak = Math.max(peak, running);
          await new Promise((resolve) => setImmediate(resolve));
          running--;
          return [];
        },
        id,
        NOW,
        'week'
      );
      assert.equal(points.length, 56);
      return {queries, peak};
    };

    const apartment = await count('apartment');
    assert.equal(apartment.queries.length, 7);
    assert.ok(apartment.queries.every((query) => query.limit === '1000' && query.and.includes('created_at.lt.')));
    // Окна идут подряд и вместе покрывают ровно семь суток.
    const edges = apartment.queries.map((query) => /gte\.([^,]+),created_at\.lt\.([^)]+)/.exec(query.and) as RegExpExecArray);
    for (let i = 1; i < edges.length; i++) assert.equal(edges[i][1], edges[i - 1][2]);
    assert.equal(Date.parse(edges[6][2]) - Date.parse(edges[0][1]), 7 * 24 * 3600_000);
    assert.ok(Date.parse(edges[6][2]) > NOW.getTime());

    const bedroom = await count('bedroom');
    assert.equal(bedroom.queries.length, 56);
    assert.ok(bedroom.queries.every((query) => query.limit === '1' && query.device_id === 'eq.esp32-bedroom'));
    // Десятки запросов не уходят в базу разом.
    assert.ok(bedroom.peak <= 8);
  });

  test('период в запросе: по умолчанию сутки, неделя — 56 точек, прочее — 400', async () => {
    assert.equal(isHistoryPeriod('week'), true);
    assert.equal(isHistoryPeriod('month'), false);
    assert.equal(isHistoryPeriod(['day']), false);

    let reads = 0;
    const app = express();
    app.use(
      createClimateModule(async () => {
        reads++;
        return [];
      }).createRouter()
    );
    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const {port} = server.address() as {port: number};
    const get = (path: string) => fetch(`http://127.0.0.1:${port}${path}`);
    try {
      assert.equal(((await (await get('/sensors/apartment/history')).json()) as unknown[]).length, 24);
      assert.equal(((await (await get('/sensors/apartment/history?period=day')).json()) as unknown[]).length, 24);
      const week = await get('/sensors/apartment/history?period=week');
      assert.equal(((await week.json()) as unknown[]).length, 56);
      // Сутки и неделя запоминаются порознь: 1 запрос за сутки (второй раз — из памяти) и 7 за неделю.
      assert.equal(reads, 8);
      assert.equal((await get('/sensors/apartment/history?period=month')).status, 400);
      assert.equal((await get('/sensors/apartment/history?period=day&period=week')).status, 400);
      assert.equal((await get('/sensors/attic/history?period=week')).status, 404);
      assert.equal(reads, 8);
    } finally {
      server.close();
    }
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

describe('вечерняя сводка климата', () => {
  const NBSP = '\u00a0';
  type Point = Parameters<typeof describeRoom>[0]['points'][number];
  const point = (values: Partial<Point>): Point => ({
    time: '00:00',
    temperature: null,
    humidity: null,
    pressure: null,
    co2: null,
    pm25: null,
    pm10: null,
    ...values,
  });

  test('диапазон температуры: тире, многоточие с минусом, одно число', () => {
    assert.equal(temperatureRange([22.4, 24.6, 23]), '22–25°');
    assert.equal(temperatureRange([-4.2, -1.3]), '−4…−1°');
    assert.equal(temperatureRange([-2, 3.4]), '−2…+3°');
    assert.equal(temperatureRange([21.2, 21.4]), '21°');
    assert.equal(temperatureRange([-0.2, 0.3]), '0°');
    assert.equal(temperatureRange([]), null);
  });

  test('по предложению на комнату: цифры и только то, что вышло из нормы', () => {
    const text = buildDigestText([
      {
        name: 'Квартира',
        outdoor: false,
        points: [
          point({temperature: 22.1, humidity: 14, co2: 650}),
          point({temperature: 24.8, humidity: 16, co2: 900}),
          point({temperature: 23, humidity: 15, co2: 1200}),
        ],
      },
      {name: 'Спальня', outdoor: false, points: [point({temperature: 21, humidity: 45}), point({})]},
      {
        name: 'Балкон',
        outdoor: true,
        points: [
          ...Array.from({length: 6}, () => point({temperature: -4, humidity: 80, pm25: 40})),
          point({temperature: -1, humidity: 85, pm25: 15}),
        ],
      },
    ]);
    assert.equal(
      text,
      `Квартира: 22–25°, влажность 15${NBSP}%, сухо, душно было 2${NBSP}часа. ` +
        `Спальня: 21°, влажность 45${NBSP}%. ` +
        `Балкон: −4…−1°, пыль была выше нормы 6${NBSP}часов.`
    );
  });

  test('влажно, один час, молчащий датчик и пустые сутки', () => {
    assert.equal(
      describeRoom({name: 'Ванная', outdoor: false, points: [point({humidity: 71, co2: 801})]}),
      `Ванная: влажность 71${NBSP}%, влажно, душно было 1${NBSP}час.`
    );
    const silent = {name: 'Спальня', outdoor: false, points: [point({}), point({})]};
    assert.equal(describeRoom(silent), 'Спальня: показаний за день нет.');
    assert.equal(buildDigestText([silent]), null, 'сообщать не о чем');
    assert.match(
      buildDigestText([silent, {name: 'Балкон', outdoor: true, points: [point({temperature: 3})]}]) ?? '',
      /^Спальня: показаний за день нет\. Балкон: 3°\.$/
    );
  });

  test('сводка читает историю всех датчиков', async () => {
    const tables: string[] = [];
    const read: RowReader = async (table) => {
      tables.push(table);
      if (table === 'weather_logs') {
        return [{created_at: fresh, temperature: 5, ds18_temperature: -3.2, humidity: 70, pm2_5: 4, pm25: 4}];
      }
      return [{created_at: fresh, temperature: 22.6, humidity: 41, pressure: 690}];
    };
    const text = await readClimateDigest(read, NOW);
    assert.equal(text, `Квартира: 23°, влажность 41${NBSP}%. Спальня: 23°, влажность 41${NBSP}%. Балкон: −3°.`);
    assert.deepEqual([...new Set(tables)].sort(), ['flat_climate_metrics', 'telemetry', 'weather_logs']);
  });

  test('границы нормы совпадают с теми, что рисует приложение', () => {
    assert.deepEqual(CLIMATE_NORMS.humidity, NORMS.humidity);
    assert.deepEqual(CLIMATE_NORMS.co2, NORMS.co2);
    assert.deepEqual(CLIMATE_NORMS.pm25, NORMS.pm25);
  });
});
