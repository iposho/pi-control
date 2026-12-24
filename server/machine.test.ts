import assert from 'node:assert/strict';
import {mkdtemp, readFile, stat} from 'node:fs/promises';
import type {AddressInfo} from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {describe, test} from 'node:test';
import {createApp} from './app.ts';
import {loadMachineKey} from './machine.ts';
import {createClimateModule} from './modules/climate/index.ts';
import {createNotificationsModule, scriptEvent} from './modules/notifications/index.ts';
import {createPushStore} from './modules/notifications/store.ts';

describe('машинный ключ', () => {
  test('создаётся один раз и закрыт от посторонних', async () => {
    const file = path.join(await mkdtemp(path.join(os.tmpdir(), 'pi-key-')), 'machine-key');
    const key = loadMachineKey(file);
    assert.equal(key.length, 64);
    assert.equal(loadMachineKey(file), key);
    assert.equal((await readFile(file, 'utf8')).trim(), key);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
  });
});

describe('отчёт скрипта', () => {
  test('превращается в уведомление без разметки', () => {
    assert.deepEqual(scriptEvent({job_name: 'backup', status: 'completed', message: '*Готово*: `3,2 ГБ`'}), {
      kind: 'scripts',
      title: 'backup: выполнено',
      body: 'Готово: 3,2 ГБ',
      tag: 'script-backup',
    });
    assert.equal(scriptEvent({job_name: 'x', status: 'failed'})?.body, 'Задача x: ошибка.');
    assert.equal(scriptEvent({status: 'failed'}), null);
    assert.equal(scriptEvent({job_name: 'x'}), null);
    assert.equal(scriptEvent('строка'), null);
  });
});

describe('адреса для скриптов', () => {
  const start = async (machineKey: string | null) => {
    const store = createPushStore(null);
    const app = createApp({
      verifier: async () => null,
      gateway: {signIn: async () => null, refresh: async () => null, signOut: async () => {}},
      roles: new Map(),
      modules: [
        createNotificationsModule({
          store,
          publicKey: null,
          send: async () => 'ok' as const,
          readSnapshot: async () => ({}) as never,
          checkEveryMs: 0,
        }),
        createClimateModule(async (table) =>
          table === 'weather_logs' ? [{created_at: new Date().toISOString(), temperature: 5, pm25: 12, pm10: 20}] : []
        ),
      ],
      staticDir: null,
      machineKey,
    });
    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/hooks`;
    return {store, base, close: () => server.close()};
  };
  const post = (url: string, headers: Record<string, string>) =>
    fetch(url, {
      method: 'POST',
      headers: {'content-type': 'application/json', ...headers},
      body: JSON.stringify({event: 'cron_notification', job_name: 'backup', status: 'completed', message: 'Готово'}),
    });

  test('пускают только с верным ключом и только с самого сервера', async () => {
    const {store, base, close} = await start('k'.repeat(64));
    try {
      const url = `${base}/notifications/script`;
      assert.equal((await post(url, {})).status, 401);
      assert.equal((await post(url, {'x-machine-key': 'wrong'})).status, 401);
      // Через туннель адрес выглядит несуществующим даже с верным ключом.
      assert.equal((await post(url, {'x-machine-key': 'k'.repeat(64), 'cf-connecting-ip': '1.2.3.4'})).status, 404);
      assert.equal(store.history().length, 0);

      const ok = await post(url, {'x-machine-key': 'k'.repeat(64)});
      assert.equal(ok.status, 200);
      assert.equal(store.history()[0].title, 'backup: выполнено');

      const air = await fetch(`${base}/climate/air`, {headers: {'x-machine-key': 'k'.repeat(64)}});
      assert.equal(air.status, 200);
      const body = (await air.json()) as {pm25: number; pm10: number};
      assert.deepEqual([body.pm25, body.pm10], [12, 20]);
      assert.equal((await fetch(`${base}/climate/air`)).status, 401);
    } finally {
      close();
    }
  });

  test('без ключа на сервере адресов нет', async () => {
    const {base, close} = await start(null);
    try {
      assert.equal((await post(`${base}/notifications/script`, {'x-machine-key': 'x'})).status, 404);
    } finally {
      close();
    }
  });
});
