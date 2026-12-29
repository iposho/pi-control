import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, stat} from 'node:fs/promises';
import type {AddressInfo} from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {describe, test} from 'node:test';
import {createApp} from '../../app.ts';
import type {Role} from '../../config.ts';
import {createNotificationsModule, runCheck} from './index.ts';
import {parsePrefs, parseSubscription} from './push.ts';
import type {PushPayload, PushSender} from './push.ts';
import {DRIVE_ALERT_BYTES, DRIVE_CLEAR_BYTES, evaluate, INITIAL_STATE, localDay, parseUpgradable} from './rules.ts';
import {createDigestReader, createDriveFreeReader, DRIVE_EVERY_MS} from './snapshot.ts';
import {readDriveFree} from '../backups/index.ts';
import type {Snapshot} from './rules.ts';
import {createPushStore, MAX_SUBSCRIPTIONS_PER_USER} from './store.ts';

const empty: Snapshot = {cpuTemp: null, sensors: null, containers: null, updates: null};
const allOn = {highCpuTemp: true, highCo2: true, containerStopped: true, systemUpdates: true, serverLifecycle: true, climateDigest: true, scripts: true, weeklyReport: true, kettleReady: true, fridgeAnomaly: true};
const KEYS = {p256dh: 'B'.repeat(87), auth: 'a'.repeat(22)};
const sub = (name: string) => ({endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: KEYS});

describe('правила уведомлений', () => {
  test('перегрев: одно уведомление, повтор только после остывания', () => {
    let r = evaluate(INITIAL_STATE, {...empty, cpuTemp: 76});
    assert.equal(r.events.length, 1);
    assert.equal(r.events[0].kind, 'highCpuTemp');
    r = evaluate(r.state, {...empty, cpuTemp: 80});
    assert.equal(r.events.length, 0);
    r = evaluate(r.state, {...empty, cpuTemp: 72}); // ещё не остыл
    r = evaluate(r.state, {...empty, cpuTemp: 76});
    assert.equal(r.events.length, 0);
    r = evaluate(r.state, {...empty, cpuTemp: 69});
    r = evaluate(r.state, {...empty, cpuTemp: 76});
    assert.equal(r.events.length, 1);
  });

  test('CO₂ считается по каждому датчику отдельно', () => {
    let r = evaluate(INITIAL_STATE, {
      ...empty,
      sensors: [
        {name: 'Квартира', co2: 1200},
        {name: 'Спальня', co2: null},
      ],
    });
    assert.deepEqual(r.events.map((e) => e.title), ['Душно: Квартира']);
    r = evaluate(r.state, {...empty, sensors: [{name: 'Квартира', co2: 1300}]});
    assert.equal(r.events.length, 0);
    // Датчик замолчал — состояние не сбрасывается и не шумит.
    r = evaluate(r.state, {...empty, sensors: [{name: 'Квартира', co2: null}]});
    assert.deepEqual(r.state.highCo2, ['Квартира']);
  });

  test('контейнер: сообщаем, только если не поднялся к следующей проверке', () => {
    const run = (status: string) => ({...empty, containers: [{name: 'n8n', status}]});
    let r = evaluate(INITIAL_STATE, run('exited'));
    assert.equal(r.events.length, 0, 'остановленный до запуска сервера — не событие');
    r = evaluate(r.state, run('running'));
    r = evaluate(r.state, run('exited'));
    assert.equal(r.events.length, 0, 'первый раз — только подозрение');
    const recovered = evaluate(r.state, run('running'));
    assert.equal(recovered.events.length, 0, 'перезапуск не шумит');
    r = evaluate(r.state, run('exited'));
    assert.deepEqual(r.events.map((e) => e.body), ['n8n больше не работает.']);
    r = evaluate(r.state, run('exited'));
    assert.equal(r.events.length, 0, 'повторно не сообщаем');
  });

  test('обновления: при появлении и при изменении числа', () => {
    let r = evaluate(INITIAL_STATE, {...empty, updates: 0});
    assert.equal(r.events.length, 0);
    r = evaluate(r.state, {...empty, updates: 3});
    assert.equal(r.events[0].body, '3 пакета ждут обновления.');
    r = evaluate(r.state, {...empty, updates: 3});
    assert.equal(r.events.length, 0);
    r = evaluate(r.state, {...empty, updates: 21});
    assert.equal(r.events[0].body, '21 пакет ждёт обновления.');
    assert.equal(parseUpgradable('x\n5 upgraded, 0 newly installed, 0 to remove\n'), 5);
    assert.equal(parseUpgradable('ошибка'), null);
  });

  test('источник не ответил — ничего не происходит', () => {
    const state = {...INITIAL_STATE, hotCpu: true, running: ['n8n']};
    assert.deepEqual(evaluate(state, empty), {state: {...state, highCo2: [], suspects: []}, events: []});
  });
});

describe('адрес подписки', () => {
  test('принимаются только службы доставки браузеров', () => {
    assert.ok(parseSubscription(sub('abc')));
    assert.ok(parseSubscription({endpoint: 'https://web.push.apple.com/QABC', keys: KEYS}));
    assert.ok(
      parseSubscription({endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/x', keys: KEYS})
    );
    for (const endpoint of [
      'http://fcm.googleapis.com/fcm/send/x',
      'https://192.168.1.1/admin',
      'https://localhost:8008/rest/v1/',
      'https://fcm.googleapis.com.evil.test/x',
      'https://evil.test/fcm.googleapis.com',
      'https://user@fcm.googleapis.com/x',
      'https://fcm.googleapis.com:8443/x',
      'не адрес',
    ]) {
      assert.equal(parseSubscription({endpoint, keys: KEYS}), null, endpoint);
    }
    assert.equal(parseSubscription({endpoint: sub('a').endpoint, keys: {p256dh: 'x', auth: 'y'}}), null);
    assert.equal(parseSubscription(null), null);
  });
});

describe('хранилище подписок', () => {
  test('файл закрыт для других, ключи создаются один раз, лишние подписки вытесняются', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'pi-control-push-'));
    const file = path.join(dir, 'push.json');
    try {
      const store = createPushStore(file);
      let generated = 0;
      const gen = () => ({publicKey: `pub${++generated}`, privateKey: 'priv'});
      assert.equal(store.vapid(gen).publicKey, 'pub1');
      assert.equal(createPushStore(file).vapid(gen).publicKey, 'pub1');
      assert.equal((await stat(file)).mode & 0o777, 0o600);

      for (let i = 0; i < MAX_SUBSCRIPTIONS_PER_USER + 2; i++) {
        store.upsert({...sub(`d${i}`), userId: 'u1', prefs: allOn, createdAt: ''});
      }
      store.upsert({...sub('other'), userId: 'u2', prefs: allOn, createdAt: ''});
      assert.equal(store.listFor('u1').length, MAX_SUBSCRIPTIONS_PER_USER);
      assert.ok(!store.listFor('u1').some((s) => s.endpoint.endsWith('/d0')));
      assert.equal(store.remove(sub('other').endpoint, 'u1'), false, 'чужую удалить нельзя');
      assert.equal(store.listFor('u2').length, 1);
      assert.ok((await readFile(file, 'utf8')).includes('"rules"'));
    } finally {
      await rm(dir, {recursive: true, force: true});
    }
  });
});

describe('API уведомлений', () => {
  const roles = new Map<string, Role>([
    ['owner@b.test', 'superuser'],
    ['admin@b.test', 'admin'],
  ]);

  const start = async (send: PushSender, publicKey: string | null = 'PUBLIC') => {
    const store = createPushStore(null);
    const snapshot = {current: empty};
    const app = createApp({
      verifier: async (token) =>
        token === 'owner' || token === 'admin' ? {id: token, email: `${token}@b.test`} : null,
      gateway: {signIn: async () => null, refresh: async () => null, signOut: async () => {}},
      roles,
      modules: [
        createNotificationsModule({
          store,
          publicKey,
          send,
          readSnapshot: async () => snapshot.current,
          checkEveryMs: 0,
        }),
      ],
      staticDir: null,
    });
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/notifications`;
    const call = (method: string, url: string, body?: unknown, token = 'owner') =>
      fetch(`${base}${url}`, {
        method,
        headers: {authorization: `Bearer ${token}`, 'content-type': 'application/json'},
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    return {
      call,
      store,
      snapshot,
      check: () => runCheck({store, send, readSnapshot: async () => snapshot.current}),
      close: () => new Promise((resolve) => server.close(resolve)),
    };
  };

  test('подписка, выбор событий, проверка, отписка', async () => {
    const sent: {endpoint: string; payload: PushPayload}[] = [];
    const api = await start(async (subscription, payload) => {
      sent.push({endpoint: subscription.endpoint, payload});
      return 'ok';
    });
    try {
      assert.deepEqual(await (await api.call('GET', '/config')).json(), {publicKey: 'PUBLIC'});
      assert.equal((await api.call('POST', '/test')).status, 400, 'без подписки проверять нечего');
      assert.equal(
        (await api.call('POST', '/subscribe', {subscription: {endpoint: 'https://192.168.1.1/x', keys: KEYS}, prefs: allOn})).status,
        400
      );
      assert.equal((await api.call('POST', '/subscribe', {subscription: sub('o'), prefs: {}})).status, 400);

      assert.equal((await api.call('POST', '/subscribe', {subscription: sub('o'), prefs: allOn})).status, 200);
      await api.call('POST', '/subscribe', {subscription: sub('a'), prefs: {...allOn, highCpuTemp: false}}, 'admin');

      assert.equal((await api.call('POST', '/test')).status, 200);
      assert.deepEqual(sent.map((s) => s.endpoint), [sub('o').endpoint], 'проверка — только на свои устройства');

      sent.length = 0;
      api.snapshot.current = {...empty, cpuTemp: 81.26};
      assert.equal(await api.check(), 1);
      assert.deepEqual(sent.map((s) => s.endpoint), [sub('o').endpoint], 'админ перегрев отключил');
      assert.equal(sent[0].payload.body, 'Температура 81.3 °C — выше 75 °C.');
      assert.equal(await api.check(), 0, 'повторно не шлём');

      await api.call('POST', '/unsubscribe', {endpoint: sub('o').endpoint}, 'admin');
      assert.equal(api.store.listFor('owner').length, 1, 'чужую подписку не снять');
      await api.call('POST', '/unsubscribe', {endpoint: sub('o').endpoint});
      assert.equal(api.store.listFor('owner').length, 0);
    } finally {
      await api.close();
    }
  });

  test('исчезнувшая подписка удаляется, сбой отправки не роняет проверку', async () => {
    const api = await start(async (subscription) => {
      if (subscription.endpoint.endsWith('/gone')) return 'gone';
      throw new Error('служба недоступна');
    });
    try {
      await api.call('POST', '/subscribe', {subscription: sub('gone'), prefs: allOn});
      await api.call('POST', '/subscribe', {subscription: sub('down'), prefs: allOn});
      assert.equal((await api.call('POST', '/test')).status, 502);
      assert.deepEqual(api.store.list().map((s) => s.endpoint), [sub('down').endpoint]);
      api.snapshot.current = {...empty, updates: 2};
      assert.equal(await api.check(), 1);
    } finally {
      await api.close();
    }
  });

  test('вечерняя сводка уходит только тем, кто её включил, и один раз в день', async () => {
    const sent: {endpoint: string; payload: PushPayload}[] = [];
    const api = await start(async (subscription, payload) => {
      sent.push({endpoint: subscription.endpoint, payload});
      return 'ok';
    });
    const digest = {day: '2026-12-24', text: 'Квартира: 22–25°.'};
    try {
      // Старая версия приложения о сводке не знает: для неё сводка выключена.
      const {climateDigest: _unknown, ...oldPrefs} = allOn;
      await api.call('POST', '/subscribe', {subscription: sub('old'), prefs: oldPrefs});
      assert.equal(api.store.list()[0].prefs.climateDigest, false);

      api.snapshot.current = {...empty, climateDigest: digest};
      await api.check();
      assert.equal(sent.length, 0);
      assert.equal(api.store.history().length, 0, 'никто не включил — в историю не попадает');

      await api.call('POST', '/subscribe', {subscription: sub('new'), prefs: allOn}, 'admin');
      api.snapshot.current = {...empty, climateDigest: {...digest, day: '2026-12-25'}};
      assert.equal(await api.check(), 1);
      assert.deepEqual(sent.map((s) => s.endpoint), [sub('new').endpoint]);
      assert.deepEqual(sent[0].payload, {title: 'Климат за день', body: digest.text, tag: 'climate-digest', url: '/#/digest?day=2026-12-25'});
      assert.equal(api.store.history()[0].kind, 'climateDigest');
      assert.equal(await api.check(), 0, 'второй раз за день не шлём');
    } finally {
      await api.close();
    }
  });

  test('без входа и без настройки', async () => {
    const api = await start(async () => 'ok', null);
    try {
      assert.equal((await api.call('GET', '/config', undefined, 'nobody')).status, 401);
      assert.equal((await api.call('POST', '/subscribe', {subscription: sub('o'), prefs: allOn})).status, 503);
    } finally {
      await api.close();
    }
  });
});

describe('вечерняя сводка климата', () => {
  test('правило: один раз за день, день переживает перезапуск вместе с состоянием', () => {
    const digest = {day: '2026-12-24', text: 'Квартира: 22–25°.'};
    let r = evaluate(INITIAL_STATE, {...empty, climateDigest: digest});
    assert.deepEqual(r.events, [
      {kind: 'climateDigest', title: 'Климат за день', body: digest.text, tag: 'climate-digest', url: '/#/digest?day=2026-12-24'},
    ]);
    assert.equal(r.state.digestDay, '2026-12-24');
    // Состояние сохраняется в файл: после перезапуска в тот же вечер сводка не повторится.
    const restored = JSON.parse(JSON.stringify(r.state)) as typeof r.state;
    assert.equal(evaluate(restored, {...empty, climateDigest: digest}).events.length, 0);
    r = evaluate(restored, {...empty, climateDigest: null});
    assert.equal(r.events.length, 0);
    assert.equal(r.state.digestDay, '2026-12-24');
    r = evaluate(r.state, {...empty, climateDigest: {day: '2026-12-25', text: 'x'}});
    assert.equal(r.events.length, 1);
  });

  test('выбор событий: сводка по умолчанию выключена', () => {
    const base = {highCpuTemp: true, highCo2: true, containerStopped: true, systemUpdates: false};
    assert.equal(parsePrefs(base)?.climateDigest, false);
    assert.equal(parsePrefs({...base, climateDigest: true})?.climateDigest, true);
    assert.equal(parsePrefs({...base, climateDigest: 'да'}), null);
  });

  test('собирается только в 23 часа и один раз за вечер; сбой базы — новая попытка', async () => {
    let clock = new Date(2026, 11, 24, 22, 59);
    let reads = 0;
    let fail = false;
    const read = async (table: string) => {
      reads++;
      if (fail) throw new Error('база не ответила');
      // Показание попадает в текущий час по часам теста.
      return table === 'weather_logs' ? [{created_at: clock.toISOString(), ds18_temperature: -2}] : [];
    };
    const readDigest = createDigestReader(read, () => clock);

    assert.equal(await readDigest(), null);
    assert.equal(reads, 0, 'до 23:00 базу не трогаем');

    clock = new Date(2026, 11, 24, 23, 0);
    fail = true;
    await assert.rejects(readDigest());
    fail = false;
    const digest = await readDigest();
    assert.deepEqual(digest, {day: localDay(clock), text: 'Квартира: показаний за день нет. Спальня: показаний за день нет. Балкон: −2°.'});

    const before = reads;
    clock = new Date(2026, 11, 24, 23, 40);
    assert.deepEqual(await readDigest(), digest);
    assert.equal(reads, before, 'второй раз за вечер не читаем');

    clock = new Date(2026, 11, 25, 0, 0);
    assert.equal(await readDigest(), null, 'после полуночи сводка не нужна');
  });
});

describe('место на Google Drive', () => {
  const GIB = 1024 ** 3;

  test('одно уведомление ниже 2 ГБ, повтор — только после отбоя выше 2,5 ГБ', () => {
    let r = evaluate(INITIAL_STATE, {...empty, driveFreeBytes: 10 * GIB});
    assert.equal(r.events.length, 0);

    r = evaluate(r.state, {...empty, driveFreeBytes: 1.46 * GIB});
    assert.equal(r.events.length, 1);
    assert.equal(r.events[0].kind, 'scripts');
    assert.equal(r.events[0].title, 'На Google Drive мало места');
    assert.match(r.events[0].body, /^Свободно 1,4\u00a0ГБ — меньше 2\u00a0ГБ\./);
    assert.equal(r.events[0].tag, 'drive-space');
    assert.equal(r.state.lowDrive, true);

    r = evaluate(r.state, {...empty, driveFreeBytes: 1 * GIB});
    assert.equal(r.events.length, 0);
    r = evaluate(r.state, {...empty, driveFreeBytes: 2.2 * GIB}); // выше порога, но ещё не отбой
    assert.equal(r.state.lowDrive, true);
    r = evaluate(r.state, {...empty, driveFreeBytes: 1.9 * GIB});
    assert.equal(r.events.length, 0);

    r = evaluate(r.state, {...empty, driveFreeBytes: 3 * GIB});
    assert.equal(r.state.lowDrive, false);
    assert.equal(r.events.length, 0);
    r = evaluate(r.state, {...empty, driveFreeBytes: 1.5 * GIB});
    assert.equal(r.events.length, 1);
  });

  test('ровно на границах ничего не меняется, объём округляется вниз', () => {
    assert.equal(evaluate(INITIAL_STATE, {...empty, driveFreeBytes: DRIVE_ALERT_BYTES}).events.length, 0);
    const low = {...INITIAL_STATE, lowDrive: true};
    assert.equal(evaluate(low, {...empty, driveFreeBytes: DRIVE_CLEAR_BYTES}).state.lowDrive, true);
    assert.match(evaluate(INITIAL_STATE, {...empty, driveFreeBytes: 1.99 * GIB}).events[0].body, /^Свободно 1,9\u00a0ГБ/);
    assert.match(evaluate(INITIAL_STATE, {...empty, driveFreeBytes: 0}).events[0].body, /^Свободно 0,0\u00a0ГБ/);
  });

  test('место не прочитано — правило пропускается и состояние не трогает', () => {
    const low = {...INITIAL_STATE, lowDrive: true};
    for (const snap of [empty, {...empty, driveFreeBytes: null}]) {
      assert.equal(evaluate(INITIAL_STATE, snap).events.length, 0);
      assert.equal(evaluate(INITIAL_STATE, snap).state.lowDrive, false);
      assert.equal(evaluate(low, snap).state.lowDrive, true);
    }
    // Состояние из файла старой версии: поля ещё нет.
    const {lowDrive: _dropped, ...old} = INITIAL_STATE;
    const r = evaluate(old as typeof INITIAL_STATE, {...empty, driveFreeBytes: GIB});
    assert.equal(r.events.length, 1);
  });

  test('rclone спрашивают не чаще раза в час; в остальные проверки — null', async () => {
    let clock = 1_000_000;
    let calls = 0;
    const read = createDriveFreeReader(
      async () => {
        calls++;
        return 5 * GIB;
      },
      () => clock
    );
    assert.equal(await read(), 5 * GIB);
    for (let minute = 1; minute < 60; minute++) {
      clock += 60_000;
      assert.equal(await read(), null);
    }
    assert.equal(calls, 1);
    clock += 60_000;
    assert.equal(await read(), 5 * GIB);
    assert.equal(calls, 2);
    assert.equal(DRIVE_EVERY_MS, 60 * 60_000);
  });

  test('сбой чтения — null, и следующая попытка тоже через час', async () => {
    let clock = 0;
    let calls = 0;
    const read = createDriveFreeReader(
      async () => {
        calls++;
        return null;
      },
      () => clock
    );
    assert.equal(await read(), null);
    clock += 30 * 60_000;
    assert.equal(await read(), null);
    assert.equal(calls, 1);
  });

  test('ответ rclone: свободное место в байтах; сбой и мусор — null', async () => {
    const commands: string[][] = [];
    const free = await readDriveFree('drive:', async (command, args) => {
      commands.push([command, ...args]);
      return JSON.stringify({total: 100, used: 60, free: 40});
    });
    assert.equal(free, 40);
    assert.deepEqual(commands, [['rclone', 'about', 'drive:', '--json']]);
    assert.equal(await readDriveFree('drive:', async () => null), null);
    assert.equal(await readDriveFree('drive:', async () => 'не json'), null);
    assert.equal(await readDriveFree('drive:', async () => JSON.stringify({total: 100})), null);
  });

  test('уведомление уходит как отчёт скрипта: тем, у кого этот вид включён', async () => {
    const store = createPushStore(null);
    store.upsert({...sub('on'), userId: 'a', prefs: allOn, createdAt: ''});
    store.upsert({...sub('off'), userId: 'b', prefs: {...allOn, scripts: false, kettleReady: true}, createdAt: ''});
    const sent: string[] = [];
    const send: PushSender = async (subscription, payload) => {
      sent.push(`${subscription.endpoint.split('/').at(-1)}:${payload.title}`);
      return 'ok';
    };
    const readSnapshot = async () => ({...empty, driveFreeBytes: GIB});
    assert.equal(await runCheck({store, send, readSnapshot}), 1);
    assert.deepEqual(sent, ['on:На Google Drive мало места']);
    assert.equal(await runCheck({store, send, readSnapshot}), 0);
    assert.equal(sent.length, 1);
  });
});

test('тихие часы: несрочное придерживается и приходит одним уведомлением после, срочное — сразу', async () => {
  const {createPushStore} = await import('./store.ts');
  const {deliverEvent, flushHeld, isQuiet, parseQuiet} = await import('./push.ts');
  assert.deepEqual(parseQuiet({from: '23:00', to: '08:00'}), {from: '23:00', to: '08:00'});
  assert.equal(parseQuiet(null), null);
  assert.equal(parseQuiet({from: '25:00', to: '08:00'}), undefined);
  assert.equal(parseQuiet({from: '08:00', to: '08:00'}), undefined);
  const night = {from: '23:00', to: '08:00'};
  const at = (time: string) => new Date(`2026-12-25T${time}:00`);
  assert.deepEqual([isQuiet(night, at('23:00')), isQuiet(night, at('03:00')), isQuiet(night, at('08:00')), isQuiet(night, at('12:00'))], [true, true, false, false]);
  assert.deepEqual([isQuiet({from: '13:00', to: '15:00'}, at('14:00')), isQuiet({from: '13:00', to: '15:00'}, at('16:00')), isQuiet(null, at('03:00'))], [true, false, false]);

  const store = createPushStore(null);
  const key = {keys: {p256dh: 'k', auth: 'a'}, userId: 'u', prefs: {...allOn}, createdAt: ''};
  store.upsert({...key, endpoint: 'quiet', quiet: night});
  store.upsert({...key, endpoint: 'loud', quiet: null});
  const got: string[] = [];
  const send = async (subscription: {endpoint: string}, payload: {title: string; body: string}) => {
    got.push(`${subscription.endpoint}: ${payload.title} ${payload.body}`);
    return 'ok' as const;
  };
  await deliverEvent(store, send, {kind: 'highCo2', title: 'Душно', body: '', tag: 't'}, at('02:00'));
  await deliverEvent(store, send, {kind: 'scripts', title: 'Копия', body: '', tag: 't2'}, at('02:10'));
  await deliverEvent(store, send, {kind: 'containerStopped', title: 'Упал n8n', body: '', tag: 't3'}, at('02:20'));
  assert.deepEqual(got.sort(), ['loud: Душно ', 'loud: Копия ', 'loud: Упал n8n ', 'quiet: Упал n8n ']);
  // Всё придержанное осталось в истории, и счёт переживает обновление подписки.
  assert.equal(store.history().length, 3);
  store.upsert({...key, endpoint: 'quiet', quiet: night});
  got.length = 0;
  assert.equal(await flushHeld(store, send, at('07:59')), 0);
  assert.equal(await flushHeld(store, send, at('08:00')), 1);
  assert.deepEqual(got, ['quiet: Пока было тихо 2 уведомления — в журнале.']);
  assert.equal(await flushHeld(store, send, at('08:01')), 0);
});
