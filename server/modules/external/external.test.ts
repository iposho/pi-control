import assert from 'node:assert/strict';
import {mkdtemp, stat} from 'node:fs/promises';
import type {AddressInfo} from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {describe, test} from 'node:test';
import express, {Router} from 'express';
import {createApp} from '../../app.ts';
import type {ServerModule} from '../types.ts';
import {createDevicesModule, phoneUrlFromIp} from '../devices/index.ts';
import {createExternalModule} from './index.ts';
import {chartResponse, historyResponse, parseHours} from './history.ts';
import {temperatureResponse, weatherResponse} from './legacy.ts';
import {createExternalStore} from './settings.ts';

const NOW = new Date('2026-12-24T12:00:00.000Z');
const fresh = '2026-12-24T11:58:00.000Z';
const weatherLog = {
  id: 7, created_at: fresh, temperature: 4.26, ds18_temperature: 3.14, humidity: 71.04, pressure: 669.96,
  pm1_0: 5, pm2_5: 8, pm10_0: 9, climate_updated_at: fresh, pms_updated_at: fresh,
};
const flatLog = {id: 3, created_at: fresh, temperature: 22.44, humidity: 40.06, pressure: 670.1, eco2: 612.4, tvoc: 31.6};

describe('ответы в виде бота', () => {
  test('температура: балкон по DS18B20 в data, квартира отдельно', () => {
    const body = temperatureResponse(flatLog, weatherLog, NOW);
    assert.equal(body.success, true);
    assert.deepEqual(body.data, {
      temperature: '3.1°C', temperature_value: 3.1, unit: '°C', pressure: 670, pressure_unit: 'мм рт. ст.',
      humidity: 71, humidity_unit: '%', sensor: 'DS18B20', timestamp: fresh, status: 'online',
      bme280: {temperature: 4.3, deprecated: true},
    });
    assert.equal(body.balcony.source, 'weather_logs');
    assert.equal(body.flat.temperature, '22.4°C');
    assert.equal(body.flat.sensor, 'BME280');
  });

  test('температура: нет записи — «Датчик недоступен», старая запись — stale', () => {
    const none = temperatureResponse(null, null, NOW);
    assert.equal(none.data.temperature, 'Датчик недоступен');
    assert.equal(none.data.status, 'error');
    const old = temperatureResponse(null, {...weatherLog, climate_updated_at: '2026-12-24T09:00:00.000Z'}, NOW);
    assert.equal(old.data.status, 'stale');
  });

  test('погода: датчики, квартира списком и сводка за сутки', () => {
    const history = [
      {ds18_temperature: 1, temperature: 2, humidity: 60, pressure: 670, pm1_0: 1, pm2_5: 4, pm10_0: 6},
      {ds18_temperature: 4, temperature: 5, humidity: 80, pressure: 672, pm1_0: 3, pm2_5: null, pm10_0: 8},
    ];
    const body = weatherResponse(weatherLog, flatLog, history, NOW);
    assert.deepEqual(body.ds18b20, {temperature: 3.1, unit: '°C', timestamp: fresh, status: 'online'});
    assert.equal(body.bme280.pressure, 670);
    assert.deepEqual(body.pms5003, {pm1_0: 5, pm2_5: 8, pm10_0: 9, pm_unit: 'мкг/м³', timestamp: fresh, status: 'no_data'});
    assert.deepEqual(body.flat, [{id: 3, temperature: 22.4, pressure: 670.1, humidity: 40.1, eco2: 612, tvoc: 32, created_at: fresh}]);
    assert.deepEqual(body.summary?.ds18b20.temperature, {min: 1, max: 4, avg: 2.5});
    // Пустое значение пыли в сводку не попадает и минимум не занижает.
    assert.deepEqual(body.summary?.pms5003.pm2_5, {min: 4, max: 4, avg: 4});
    assert.equal(body.summary?.records, 2);
  });

  test('погода: записей нет — пустые датчики без сводки', () => {
    const body = weatherResponse(null, null, [], NOW);
    assert.equal(body.ds18b20.status, 'error');
    assert.deepEqual(body.flat, []);
    assert.equal('summary' in body, false);
  });
});

describe('история климата в виде бота', () => {
  const at = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

  test('часы из адреса: по умолчанию сутки, не больше месяца', () => {
    assert.deepEqual([undefined, 'abc', '-5', '6', '99999'].map(parseHours), [24, 24, 24, 6, 720]);
  });

  test('к уличному замеру добавлен ближайший комнатный; далёкий не годится', () => {
    const body = historyResponse(
      [{...weatherLog, created_at: at(5)}, {...weatherLog, created_at: at(120)}],
      [{...flatLog, created_at: at(24), temperature: 20}, {...flatLog, created_at: at(3)}],
      24,
      NOW
    );
    assert.equal(body.meta.total, 2);
    assert.equal(body.records[0].room_temperature, 22.4);
    assert.equal(body.records[0].co2, 612);
    assert.equal(body.records[1].room_temperature, null);
    assert.equal((body.records[0] as {pm2_5?: number}).pm2_5, 8);
  });

  test('график: по возрастанию времени, не больше 36 точек с последней; на балконе два датчика', () => {
    const rows = Array.from({length: 100}, (_, index) => ({...weatherLog, created_at: at(index * 5), ds18_temperature: index}));
    const body = chartResponse([], rows, 'balcony', 24, NOW);
    assert.ok(body.data.labels.length <= 37);
    assert.equal(body.data.datasets.length, 4);
    assert.equal(body.data.datasets[0].data.at(0), 99);
    assert.equal(body.data.datasets[0].data.at(-1), 0);
    assert.deepEqual(body.flat.labels, []);
    assert.deepEqual(body.flat.datasets, []);
  });
});

describe('телефон без адреса в настройках', () => {
  test('годится только адрес домашней сети', () => {
    assert.equal(phoneUrlFromIp(' 192.168.1.20 '), 'http://192.168.1.20:8091');
    assert.equal(phoneUrlFromIp('172.20.0.5'), 'http://172.20.0.5:8091');
    for (const bad of ['8.8.8.8', '127.0.0.1', '169.254.169.254', '192.168.1.20:80', '10.0.0.1/x', '', null]) {
      assert.equal(phoneUrlFromIp(bad), null);
    }
  });

  test('берётся адрес, который телефон сообщил сам; ответ телефона отдаётся как есть', async () => {
    const asked: string[] = [];
    const devices = createDevicesModule({
      filePath: null,
      findPhone: async () => 'http://192.168.1.20:8091',
      fetchImpl: (async (url: string) => {
        asked.push(String(url));
        return Response.json({success: true, data: {power: {level: 77}, storage: {free: 5}}});
      }) as typeof fetch,
    });
    const server = express().use(devices.createRouter()).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    try {
      const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/phone/raw`);
      assert.deepEqual(await response.json(), {power: {level: 77}, storage: {free: 5}});
      assert.deepEqual(asked, ['http://192.168.1.20:8091/api/status']);
    } finally {
      server.close();
    }
  });
});

describe('настройки внешнего API', () => {
  test('ключ создаётся один раз, файл закрыт, телефон выключен', async () => {
    const file = path.join(await mkdtemp(path.join(os.tmpdir(), 'pi-ext-')), 'external-api.json');
    const store = createExternalStore(file);
    const {key, enabled} = store.get();
    assert.ok(key.length >= 24);
    assert.equal(enabled.phone, false);
    assert.equal(enabled.climate, true);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    store.setEnabled({phone: true});
    const again = createExternalStore(file).get();
    assert.equal(again.key, key);
    assert.equal(again.enabled.phone, true);
    assert.notEqual(store.renewKey().key, key);
  });
});

describe('адреса внешнего API', () => {
  const start = async () => {
    const store = createExternalStore(null);
    const busy = {now: false};
    const devices: ServerModule = {
      id: 'devices',
      title: 'Устройства',
      createRouter() {
        const router = Router();
        router.get('/tv', (_req, res) => void res.json({on: true}));
        router.get('/phone', (_req, res) => void res.json({battery: 80}));
        router.get('/phone/raw', (_req, res) => void res.json({power: {level: 80}, status: 'ok'}));
        router.post('/tv', (_req, res) => void res.json({changed: true}));
        return router;
      },
    };
    const camera: ServerModule = {
      id: 'camera',
      title: 'Камера',
      createRouter() {
        const router = Router();
        router.post('/snapshot', (_req, res) => {
          if (busy.now) return void res.status(409).json({error: {code: 'BAD_REQUEST', message: 'камера занята'}});
          res.json({ok: true, message: 'готово', name: 'snapshot_20261224_120000.jpg', capturedAt: fresh});
        });
        router.get('/snapshots/:name', (req, res) => void res.type('image/jpeg').send(`файл ${req.params.name}`));
        router.post('/stream', (_req, res) => void res.json({changed: true}));
        return router;
      },
    };
    const kettle: ServerModule = {
      id: 'kettle',
      title: 'Чайник',
      createRouter() {
        const router = Router();
        router.get('/', (_req, res) =>
          void res.json({online: true, status: 'standby', temperature: 66, lifted: false, settings: {}, canEdit: false})
        );
        router.post('/boil', (_req, res) => void res.json({changed: true}));
        return router;
      },
    };
    const energy: ServerModule = {
      id: 'energy',
      title: 'Энергия',
      createRouter() {
        const router = Router();
        router.get('/sockets', (_req, res) => void res.json({available: true, currency: '֏', sockets: []}));
        return router;
      },
    };
    const app = createApp({
      verifier: async () => null,
      gateway: {signIn: async () => null, refresh: async () => null, signOut: async () => {}},
      roles: new Map(),
      modules: [
        devices,
        camera,
        kettle,
        energy,
        createExternalModule({
          store,
          readRows: async (table) => (table === 'weather_logs' ? [weatherLog] : [flatLog]),
          publicUrl: null,
          now: () => NOW,
        }),
      ],
      staticDir: null,
      machineKey: null,
    });
    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const key = store.get().key;
    const basic = {authorization: `Basic ${Buffer.from(`site:${key}`).toString('base64')}`};
    return {store, base, key, basic, busy, close: () => server.close()};
  };

  test('без ключа 401, с ключом — ответ; ключ годится и паролем, и заголовком', async () => {
    const {base, key, basic, close} = await start();
    try {
      assert.equal((await fetch(`${base}/ping`)).status, 200);
      assert.equal((await fetch(`${base}/api/temperature`)).status, 401);
      assert.equal((await fetch(`${base}/api/temperature`, {headers: {'x-api-key': 'wrong'}})).status, 401);
      const byBasic = await fetch(`${base}/api/temperature`, {headers: basic});
      assert.equal(byBasic.status, 200);
      assert.equal(((await byBasic.json()) as {data: {temperature: string}}).data.temperature, '3.1°C');
      const byHeader = await fetch(`${base}/api/weather`, {headers: {'x-api-key': key}});
      assert.equal(((await byHeader.json()) as {summary: {records: number}}).summary.records, 1);
    } finally {
      close();
    }
  });

  test('выключенная группа отвечает 404 и включается без перезапуска', async () => {
    const {store, base, basic, close} = await start();
    try {
      assert.equal((await fetch(`${base}/api/phone/status`, {headers: basic})).status, 404);
      store.setEnabled({phone: true, climate: false});
      const phone = await fetch(`${base}/api/phone/status`, {headers: basic});
      assert.deepEqual(await phone.json(), {success: true, data: {power: {level: 80}, timestamp: NOW.toISOString(), status: 'online'}});
      assert.equal((await fetch(`${base}/api/weather`, {headers: basic})).status, 404);
    } finally {
      close();
    }
  });

  test('снимки: выключены сами по себе, включённые отдают файл и снимают по команде', async () => {
    const {store, base, basic, busy, close} = await start();
    try {
      const shoot = () => fetch(`${base}/api/camera/snapshot`, {method: 'POST', headers: basic});
      assert.equal((await shoot()).status, 404);
      assert.equal((await fetch(`${base}/snapshots/latest.jpg`, {headers: basic})).status, 404);
      store.setEnabled({snapshots: true});
      assert.equal((await fetch(`${base}/snapshots/latest.jpg`)).status, 401);
      assert.equal((await fetch(`${base}/api/camera/snapshot`, {method: 'POST'})).status, 401);
      const file = await fetch(`${base}/snapshots/latest.jpg`, {headers: basic});
      assert.equal(await file.text(), 'файл latest.jpg');
      assert.deepEqual(await (await shoot()).json(), {
        success: true,
        data: {filename: 'snapshot_20261224_120000.jpg', timestamp: fresh, url: '/snapshots/snapshot_20261224_120000.jpg'},
      });
      busy.now = true;
      const refused = await shoot();
      assert.equal(refused.status, 409);
      assert.deepEqual(await refused.json(), {success: false, error: 'камера занята'});
      // Остальные команды камеры снаружи по-прежнему недоступны.
      assert.notEqual((await fetch(`${base}/api/camera/stream`, {method: 'POST', headers: basic})).status, 200);
    } finally {
      close();
    }
  });

  test('чайник и розетки: выключены сами по себе, отдаются только на чтение', async () => {
    const {store, base, basic, close} = await start();
    try {
      const get = (url: string) => fetch(`${base}${url}`, {headers: basic});
      assert.equal((await get('/api/kettle')).status, 404);
      assert.equal((await get('/api/sockets')).status, 404);
      store.setEnabled({kettle: true, sockets: true});
      assert.equal((await fetch(`${base}/api/kettle`)).status, 401);
      assert.equal((await fetch(`${base}/api/sockets`)).status, 401);
      assert.deepEqual(await (await get('/api/kettle')).json(), {online: true, status: 'standby', temperature: 66, lifted: false});
      assert.deepEqual(await (await get('/api/sockets')).json(), {available: true, currency: '֏', sockets: []});
      assert.notEqual((await fetch(`${base}/api/kettle/boil`, {method: 'POST', headers: basic})).status, 200);
      assert.notEqual((await fetch(`${base}/api/kettle`, {method: 'POST', headers: basic})).status, 200);
    } finally {
      close();
    }
  });

  test('история и график климата отвечают по ключу', async () => {
    const {base, basic, close} = await start();
    try {
      const history = (await (await fetch(`${base}/api/weather/history?hours=6`, {headers: basic})).json()) as {hours: number; records: {co2: number}[]};
      assert.equal(history.hours, 6);
      assert.equal(history.records[0].co2, 612);
      const chart = (await (await fetch(`${base}/api/temperature/chart?zone=balcony`, {headers: basic})).json()) as {data: {meta: {zone: string}}};
      assert.equal(chart.data.meta.zone, 'balcony');
      assert.equal((await fetch(`${base}/api/weather/history`)).status, 401);
    } finally {
      close();
    }
  });

  test('чужие адреса отдаются только на чтение; прежний ключ после замены не подходит', async () => {
    const {store, base, basic, close} = await start();
    try {
      assert.deepEqual(await (await fetch(`${base}/api/tv`, {headers: basic})).json(), {on: true});
      assert.notEqual((await fetch(`${base}/api/tv`, {method: 'POST', headers: basic})).status, 200);
      store.renewKey();
      assert.equal((await fetch(`${base}/api/tv`, {headers: basic})).status, 401);
      // Настройки и ключ без входа в приложение не отдаются.
      assert.equal((await fetch(`${base}/api/v1/external/key`, {headers: basic})).status, 401);
    } finally {
      close();
    }
  });
});
