import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import type {AddressInfo} from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {describe, test} from 'node:test';
import express from 'express';
import {createJobStore} from '../jobs.ts';
import {createBackupsModule, parseQuota, parseRemote, readLocal} from './backups/index.ts';
import {createDailyModule, toRates} from './daily/index.ts';
import {describeCode, isPlace, parseForecast, parsePlaces} from './daily/weather.ts';
import {createDevicesModule, isDeviceUrl, localSubnets, toPhoneStatus, toTvStatus} from './devices/index.ts';
import {cleanUrl, createDownloadsModule, formatArgs, parseLine} from './downloads/index.ts';
import type {Downloader} from './downloads/index.ts';
import {startupEvent} from './notifications/index.ts';
import {parsePrefs} from './notifications/push.ts';
import type {ServerModule} from './types.ts';

/** Поднимает один модуль без проверки входа: пользователь задаётся заголовком. */
async function serve(module: ServerModule) {
  const app = express();
  app.use((req, res, next) => {
    const role = req.headers['x-role'] === 'admin' ? 'admin' : 'superuser';
    res.locals.user = {id: role === 'admin' ? 'u2' : 'u1', email: `${role}@example.com`, role};
    next();
  });
  app.use(module.createRouter());
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    call: (method: string, url: string, body?: unknown, role = 'superuser') =>
      fetch(base + url, {
        method,
        headers: {'content-type': 'application/json', 'x-role': role},
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

const settle = async <T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> => {
  for (let i = 0; i < 200; i++) {
    const value = await read();
    if (done(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('не дождались');
};

describe('перенесённое из бота', () => {
  test('погода: разбор прогноза и городов', () => {
    const place = {name: 'Ереван', latitude: 40.18, longitude: 44.51};
    const weather = parseForecast(
      {
        current: {temperature_2m: -3.8, apparent_temperature: -6.9, relative_humidity_2m: 87, wind_speed_10m: 0.5, weather_code: 3},
        daily: {
          time: ['2026-12-24', '2026-12-25'],
          weather_code: [3, 71],
          temperature_2m_max: [-1.4, 1.6],
          temperature_2m_min: [-3.9, null],
          precipitation_probability_max: [10, 80],
        },
      },
      place,
      new Date('2026-12-24T00:00:00Z')
    );
    assert.equal(weather?.current.text, 'Пасмурно');
    assert.equal(weather?.current.feelsLike, -6.9);
    assert.deepEqual(weather?.days, [{date: '2026-12-24', min: -3.9, max: -1.4, code: 3, text: 'Пасмурно', precipitation: 10}]);
    assert.equal(parseForecast({current: {}}, place, new Date()), null);
    assert.equal(describeCode(71), 'Небольшой снег');
    assert.equal(describeCode(12345), 'Погода неизвестна');
    assert.deepEqual(
      parsePlaces({results: [{name: 'Ереван', admin1: 'Ереван', country: 'Армения', latitude: 40.1, longitude: 44.5}, {name: 5}]}),
      [{name: 'Ереван', country: 'Армения', latitude: 40.1, longitude: 44.5}]
    );
    assert.equal(isPlace({name: 'X', latitude: 91, longitude: 0}), false);
    assert.equal(isPlace({name: '', latitude: 1, longitude: 0}), false);
  });

  test('курсы: строка базы → таблица; город сохраняется', async () => {
    const rates = toRates({
      timestamp: '2026-12-23T08:10:00Z',
      source: 'bank',
      rates: {EUR: {buy: '377', sell: '386'}, USD: {buy: '355', sell: '359'}, USD_RUB: '81.24', BAD: {buy: 'x', sell: 1}, junk: 'нет'},
    });
    assert.deepEqual(rates.currencies, [{code: 'USD', buy: 355, sell: 359}, {code: 'EUR', buy: 377, sell: 386}]);
    assert.deepEqual(rates.cross, [{pair: 'USD/RUB', value: 81.24}]);
    assert.deepEqual(toRates(undefined).currencies, []);

    const asked: string[] = [];
    const api = await serve(
      createDailyModule({
        readRows: async () => [],
        filePath: null,
        weather: {
          forecast: async (place) => {
            asked.push(place.name);
            return null;
          },
          search: async () => [],
        },
      })
    );
    try {
      assert.equal((await api.call('PUT', '/place', {name: 'Гюмри', latitude: 40.79, longitude: 43.85})).status, 200);
      assert.equal((await api.call('PUT', '/place', {name: 'Гюмри'})).status, 400);
      assert.equal((await api.call('GET', '/weather')).status, 502);
      assert.deepEqual(asked, ['Гюмри']);
      assert.equal((await api.call('GET', '/places?query=a')).status, 400);
      assert.deepEqual(await (await api.call('GET', '/rates')).json(), {at: null, source: null, currencies: [], cross: []});
    } finally {
      await api.close();
    }
  });

  test('устройства: телевизор ищется в сети, адреса меняет суперпользователь', async () => {
    const now = new Date('2026-12-24T00:00:00Z');
    const tv = toTvStatus({tv: {on: true, model: 'TV'}, volume: {level: 7, max: 100, muted: false}, inputs: [{label: 'HDMI 1', type: 'hdmi', state: 'standby'}, {}], uptime_s: 60}, 'http://a', now);
    assert.deepEqual([tv.on, tv.model, tv.volume?.level, tv.inputs.length, tv.uptimeSeconds], [true, 'TV', 7, 1, 60]);
    assert.equal(toTvStatus(null, 'http://a', now).on, false);
    const phone = toPhoneStatus({power: {percentage: 81, status: 'CHARGING', plugged: 'PLUGGED_AC'}, network: {link_speed_mbps: 433}}, 'http://p', now);
    assert.deepEqual([phone.battery?.level, phone.battery?.status, phone.network?.linkSpeedMbps], [81, 'CHARGING', 433]);
    assert.equal(isDeviceUrl('http://192.168.1.20:8091'), true);
    assert.equal(isDeviceUrl(''), true);
    assert.equal(isDeviceUrl('https://example.com'), false);
    assert.equal(isDeviceUrl('http://192.168.1.20:8091/path'), false);
    assert.deepEqual(
      localSubnets({
        eth0: [{address: '192.168.1.10', netmask: '255.255.255.0', family: 'IPv4', internal: false, mac: '', cidr: null}],
        docker0: [{address: '172.17.0.1', netmask: '255.255.255.0', family: 'IPv4', internal: false, mac: '', cidr: null}],
        tailscale0: [{address: '100.1.1.1', netmask: '255.255.255.255', family: 'IPv4', internal: false, mac: '', cidr: null}],
      }),
      ['192.168.1']
    );

    let scans = 0;
    const fetchImpl = (async (url: string | URL | Request) => {
      if (String(url) === 'http://192.168.1.13:8765/status') return Response.json({tv: {on: false}});
      throw new Error('нет ответа');
    }) as typeof fetch;
    const api = await serve(
      createDevicesModule({filePath: null, fetchImpl, scan: async () => { scans++; return ['http://192.168.1.99:8765', 'http://192.168.1.13:8765']; }})
    );
    try {
      const found = await (await api.call('GET', '/tv')).json();
      assert.deepEqual([found.reachable, found.address, scans], [true, 'http://192.168.1.13:8765', 1]);
      await api.call('GET', '/tv');
      assert.equal(scans, 1, 'найденный адрес запоминается');
      assert.deepEqual([(await (await api.call('GET', '/phone')).json()).configured], [false]);
      assert.equal((await api.call('PUT', '/settings', {phoneUrl: 'http://192.168.1.20:8091'}, 'admin')).status, 403);
      assert.equal((await api.call('PUT', '/settings', {phoneUrl: 'ftp://x'})).status, 400);
      assert.equal((await api.call('PUT', '/settings', {phoneUrl: 'http://192.168.1.20:8091'})).status, 200);
      const unreachable = await (await api.call('GET', '/phone')).json();
      assert.deepEqual([unreachable.configured, unreachable.reachable], [true, false]);

      // Названия и убранные устройства: меняет только суперпользователь, пустое название возвращает обычное.
      assert.equal((await api.call('PUT', '/settings', {names: {tv: 'Гостиная'}}, 'admin')).status, 403);
      assert.equal((await api.call('PUT', '/settings', {names: {fridge: 'Холодильник'}})).status, 400);
      assert.equal((await api.call('PUT', '/settings', {names: {tv: 'x'.repeat(41)}})).status, 400);
      assert.equal((await api.call('PUT', '/settings', {hidden: ['fridge']})).status, 400);
      assert.equal((await api.call('PUT', '/settings', {names: {tv: '  Гостиная ', phone: 'Мой'}, hidden: ['xbox', 'xbox']})).status, 200);
      assert.equal((await api.call('PUT', '/settings', {names: {phone: ''}})).status, 200);
      const saved = await (await api.call('GET', '/settings')).json();
      assert.deepEqual([saved.names, saved.hidden, saved.phoneUrl], [{tv: 'Гостиная'}, ['xbox'], 'http://192.168.1.20:8091']);
    } finally {
      await api.close();
    }
  });

  test('копии: список, облако, запуск только суперпользователем', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'pi-control-backups-'));
    try {
      await writeFile(path.join(dir, 'backup_2026-12-23.tar.gz'), 'x'.repeat(10));
      await writeFile(path.join(dir, 'notes.txt'), 'не копия');
      assert.deepEqual((await readLocal(dir)).map((file) => [file.name, file.sizeBytes]), [['backup_2026-12-23.tar.gz', 10]]);
      assert.deepEqual(await readLocal(path.join(dir, 'нет')), []);
      assert.deepEqual(parseRemote('[{"Name":"a.tar.gz","Size":5,"ModTime":"2026-12-23T04:15:00Z"},{"Name":1}]'), [{name: 'a.tar.gz', sizeBytes: 5, at: '2026-12-23T04:15:00.000Z'}]);
      assert.equal(parseRemote('не json'), null);
      assert.deepEqual(parseQuota('{"total":15,"used":6,"free":9}'), {totalBytes: 15, usedBytes: 6, freeBytes: 9});
      assert.equal(parseQuota(null), null);

      const script = path.join(dir, 'run');
      await writeFile(script, '#!/bin/sh\n', {mode: 0o755});
      let ran = 0;
      const api = await serve(
        createBackupsModule({
          dir, command: script, remote: 'r:', quotaRemote: '', jobs: createJobStore(null),
          run: async (_command, args) => (args[0] === 'lsjson' ? '[]' : null),
          task: async () => { ran++; return 'ok'; },
        })
      );
      try {
        const info = await (await api.call('GET', '/')).json();
        assert.deepEqual([info.local.length, info.remote, info.quota, info.canRun], [1, [], null, true]);
        assert.equal((await (await api.call('GET', '/', undefined, 'admin')).json()).canRun, false);
        assert.equal((await api.call('POST', '/run', undefined, 'admin')).status, 403);
        assert.equal((await api.call('POST', '/run')).status, 202);
        await settle(async () => ran, (value) => value === 1);
      } finally {
        await api.close();
      }
    } finally {
      await rm(dir, {recursive: true, force: true});
    }
  });

  test('загрузки: ссылки, очередь, файл, удаление', async () => {
    assert.equal(cleanUrl('https://youtu.be/abc'), 'https://youtu.be/abc');
    for (const bad of ['file:///etc/passwd', 'http://localhost/x', 'http://192.168.1.1/x', 'http://[::1]/x', 'http://router.lan/x', 'http://nas/x', 'https://u:p@example.com/x', '--exec=rm', 5]) {
      assert.equal(cleanUrl(bad), null, String(bad));
    }
    assert.deepEqual(formatArgs('audio', '720').slice(0, 1), ['-x']);
    assert.match(formatArgs('video', '480')[1], /height<=480/);
    assert.deepEqual(parseLine('TITLE: Ролик '), {title: 'Ролик'});
    assert.deepEqual(parseLine('[download]  42.5% of 10MiB'), {progress: 42.5});
    assert.deepEqual(parseLine('ERROR: Video unavailable'), {error: 'Video unavailable'});

    const dir = await mkdtemp(path.join(os.tmpdir(), 'pi-control-downloads-'));
    const seen: string[] = [];
    const downloader: Downloader = async (args, onLine) => {
      seen.push(`${args.format}:${args.quality}`);
      if (args.url.includes('broken')) {
        onLine('ERROR: Video unavailable');
        throw new Error('код 1');
      }
      onLine('TITLE:Мой ролик');
      onLine('[download]  50.0% of 1MiB');
      await writeFile(path.join(args.dir, 'Мой ролик [abc].mp4'), 'видео');
    };
    const api = await serve(createDownloadsModule({dir, downloader, freeBytes: async () => 10 * 1024 ** 3}));
    try {
      assert.equal((await api.call('POST', '/', {url: 'http://192.168.1.1/', format: 'video'})).status, 400);
      assert.equal((await api.call('POST', '/', {url: 'https://example.com/v', format: 'gif'})).status, 400);
      assert.equal((await api.call('POST', '/', {url: 'https://example.com/v', format: 'video', quality: '4k'})).status, 400);
      const added = await (await api.call('POST', '/', {url: 'https://example.com/v', format: 'video', quality: '1080'}, 'admin')).json();
      const list = await settle(async () => (await (await api.call('GET', '/')).json()) as {status: string; title: string; mine: boolean; sizeBytes: number}[], (items) => items[0].status === 'done');
      assert.deepEqual([list[0].title, list[0].sizeBytes, list[0].mine, seen[0]], ['Мой ролик', 10, false, 'video:1080']);
      const file = await api.call('GET', `/${added.id}/file`);
      assert.equal(await file.text(), 'видео');
      assert.match(file.headers.get('content-disposition') ?? '', /attachment/);

      await api.call('POST', '/', {url: 'https://example.com/broken', format: 'audio'});
      const failed = await settle(async () => (await (await api.call('GET', '/')).json()) as {status: string; message: string}[], (items) => items[0].status === 'error');
      assert.equal(failed[0].message, 'Video unavailable');

      assert.equal((await api.call('DELETE', `/${added.id}`)).status, 200, 'суперпользователь удаляет чужое');
      assert.equal((await api.call('GET', `/${added.id}/file`)).status, 404);
      assert.equal(JSON.parse(await readFile(path.join(dir, 'downloads.json'), 'utf8')).length, 1);
    } finally {
      await api.close();
      await rm(dir, {recursive: true, force: true});
    }

    const full = await mkdtemp(path.join(os.tmpdir(), 'pi-control-downloads-'));
    const tight = await serve(createDownloadsModule({dir: full, downloader, freeBytes: async () => 1024}));
    try {
      assert.equal((await tight.call('POST', '/', {url: 'https://example.com/v', format: 'video'})).status, 409);
    } finally {
      await tight.close();
      await rm(full, {recursive: true, force: true});
    }
  });

  test('запуск сервера: перезагрузка отличается от перезапуска приложения', () => {
    assert.equal(startupEvent(40).title, 'Сервер снова в сети');
    assert.equal(startupEvent(4000).title, 'Pi Control запущен');
    assert.equal(startupEvent(40).kind, 'serverLifecycle');
    // Старая версия приложения не знает нового переключателя: он считается включённым.
    assert.equal(parsePrefs({highCpuTemp: true, highCo2: false, containerStopped: true, systemUpdates: false})?.serverLifecycle, true);
    assert.equal(parsePrefs({highCpuTemp: true, highCo2: false, containerStopped: true, systemUpdates: false, serverLifecycle: false})?.serverLifecycle, false);
  });
});
