import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import type {AddressInfo} from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {describe, test} from 'node:test';
import {createApp} from '../../app.ts';
import {buildServices} from '../services/index.ts';
import {createPushStore} from '../notifications/store.ts';
import {deliverEvent} from '../notifications/push.ts';
import {createJournalModule, createJournalStore, JOURNAL_SIZE} from './index.ts';

describe('общий журнал', () => {
  const start = async () => {
    const app = createApp({
      verifier: async (token) =>
        token === 'root' ? {id: 'r', email: 'root@b.test'} : token === 'adm' ? {id: 'a', email: 'adm@b.test'} : null,
      gateway: {signIn: async () => null, refresh: async () => null, signOut: async () => {}},
      roles: new Map([
        ['root@b.test', 'superuser' as const],
        ['adm@b.test', 'admin' as const],
      ]),
      modules: [createJournalModule({store: createJournalStore(null), now: () => new Date('2026-12-24T10:00:00Z')})],
      staticDir: null,
    });
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/journal`;
    return {
      call: (method: string, token: string, body?: unknown) =>
        fetch(base, {
          method,
          headers: {authorization: `Bearer ${token}`, 'content-type': 'application/json'},
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
      close: () => new Promise((resolve) => server.close(resolve)),
    };
  };
  const entry = {id: 'act-1-abcde', action: 'Перезапуск контейнера n8n', module: 'Docker', status: 'running', result: ''};

  test('запись видна всем, автора ставит сервер, исход дописывает только автор', async () => {
    const api = await start();
    try {
      assert.equal((await api.call('GET', 'bad')).status, 401);
      assert.equal((await api.call('POST', 'adm', {...entry, user: 'root@b.test'})).status, 200);
      assert.deepEqual(await (await api.call('GET', 'root')).json(), [
        {...entry, timestamp: '2026-12-24T10:00:00.000Z', user: 'adm@b.test'},
      ]);

      assert.equal((await api.call('POST', 'root', {...entry, status: 'success'})).status, 403);
      assert.equal((await api.call('POST', 'adm', {...entry, status: 'success', result: 'Готово'})).status, 200);
      const list = (await (await api.call('GET', 'adm')).json()) as {status: string; result: string}[];
      assert.deepEqual([list.length, list[0].status, list[0].result], [1, 'success', 'Готово']);

      for (const bad of [{...entry, id: '../x'}, {...entry, status: 'done'}, {...entry, action: ''}, {...entry, action: 'я'.repeat(201)}]) {
        assert.equal((await api.call('POST', 'adm', bad)).status, 400);
      }

      assert.equal((await api.call('DELETE', 'adm')).status, 403, 'очищает только суперпользователь');
      assert.equal((await api.call('DELETE', 'root')).status, 200);
      assert.deepEqual(await (await api.call('GET', 'adm')).json(), []);
    } finally {
      await api.close();
    }
  });

  test('переживает перезапуск и не растёт без конца', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'pi-control-journal-'));
    try {
      const file = path.join(dir, 'journal.json');
      const store = createJournalStore(file);
      for (let i = 0; i < JOURNAL_SIZE + 5; i++) {
        store.put({id: `act-${i}-aaaaa`, action: 'x', module: 'm', status: 'success', result: '', timestamp: 't', user: 'u'});
      }
      const again = createJournalStore(file).list();
      assert.equal(again.length, JOURNAL_SIZE);
      assert.equal(again[0].id, `act-${JOURNAL_SIZE + 4}-aaaaa`, 'новые сверху');
    } finally {
      await rm(dir, {recursive: true, force: true});
    }
  });
});

describe('история уведомлений', () => {
  test('событие запоминается, даже если получать его некому', async () => {
    const store = createPushStore(null);
    const sent = await deliverEvent(store, async () => 'ok', {
      kind: 'containerStopped',
      title: 'Контейнер n8n остановился',
      body: 'Статус: exited',
      tag: 'container-n8n',
    });
    assert.equal(sent, 0);
    const [item] = store.history();
    assert.deepEqual(
      [item.kind, item.title, item.body, item.sent],
      ['containerStopped', 'Контейнер n8n остановился', 'Статус: exited', 0]
    );
  });
});

describe('сервисы из Uptime Kuma', () => {
  test('состояние, доля удачных проверок, сломанное наверху', () => {
    const monitors = buildServices({
      monitors: [
        {id: 1, name: 'n8n', type: 'http', active: 1},
        {id: 2, name: 'MQTT', type: 'port', active: 1},
        {id: 3, name: 'Дом', type: 'group', active: 1},
        {id: 4, name: 'Старый сайт', type: 'http', active: 0},
        {id: 5, name: 'Новый', type: 'ping', active: 1},
      ],
      latest: [
        {monitor_id: 1, status: 1, msg: '200 - OK', time: '2026-12-24 00:31:10.409', ping: 12},
        {monitor_id: 2, status: 0, msg: 'connect ECONNREFUSED', time: '2026-12-24 00:31:09.184', ping: null},
        {monitor_id: 4, status: 1, msg: null, time: '2026-12-01 00:00:00.000', ping: 5},
      ],
      day: [
        {monitor_id: 1, up: 1438, down: 2},
        {monitor_id: 2, up: 0, down: 10},
      ],
    });
    assert.deepEqual(
      monitors.map((monitor) => [monitor.name, monitor.status, monitor.uptimeDay]),
      [
        ['MQTT', 'down', 0],
        ['Новый', 'unknown', null],
        ['n8n', 'up', 99.9],
        ['Старый сайт', 'paused', null],
      ]
    );
    assert.equal(monitors[2].checkedAt, '2026-12-24T00:31:10.409Z');
    assert.equal(monitors[0].message, 'connect ECONNREFUSED');
  });
});
