import assert from 'node:assert/strict';
import {mkdtemp, stat} from 'node:fs/promises';
import type {AddressInfo} from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {describe, test} from 'node:test';
import {Router} from 'express';
import {createApp} from '../../app.ts';
import type {ServerModule} from '../types.ts';
import {createExternalModule} from './index.ts';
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
    const devices: ServerModule = {
      id: 'devices',
      title: 'Устройства',
      createRouter() {
        const router = Router();
        router.get('/tv', (_req, res) => void res.json({on: true}));
        router.get('/phone', (_req, res) => void res.json({battery: 80}));
        router.post('/tv', (_req, res) => void res.json({changed: true}));
        return router;
      },
    };
    const app = createApp({
      verifier: async () => null,
      gateway: {signIn: async () => null, refresh: async () => null, signOut: async () => {}},
      roles: new Map(),
      modules: [
        devices,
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
    return {store, base, key, basic, close: () => server.close()};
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
      assert.deepEqual(await phone.json(), {battery: 80});
      assert.equal((await fetch(`${base}/api/weather`, {headers: basic})).status, 404);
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
