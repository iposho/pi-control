import assert from 'node:assert/strict';
import type {AddressInfo} from 'node:net';
import {describe, test} from 'node:test';
import {createApp} from '../../app.ts';
import {
  buildContainers,
  DockerError,
  formatLogs,
  formatPorts,
  isContainerId,
  parseMemoryMb,
  parsePercent,
} from './containers.ts';
import type {DockerRunner} from './containers.ts';
import {createDockerModule} from './index.ts';

const PS = [
  JSON.stringify({ID: 'bbbbbbbbbbbb', Names: 'web', Image: 'nginx', State: 'running', Status: 'Up 2 hours', Ports: '0.0.0.0:3000->80/tcp, [::]:3000->80/tcp, 9000/tcp'}),
  JSON.stringify({ID: 'aaaaaaaaaaaa', Names: 'db', Image: 'postgres', State: 'exited', Status: 'Exited (0) 3 days ago', Ports: ''}),
  'мусор',
].join('\n');
const STATS = [
  JSON.stringify({ID: 'bbbbbbbbbbbb', CPUPerc: '1.47%', MemUsage: '85.98MiB / 7.637GiB'}),
  JSON.stringify({ID: 'aaaaaaaaaaaa', CPUPerc: '9.99%', MemUsage: '1GiB / 7.637GiB'}),
].join('\n');

describe('разбор вывода Docker', () => {
  test('список: сортировка, статусы, нагрузка только у работающих', () => {
    assert.deepEqual(buildContainers(PS, STATS), [
      {id: 'aaaaaaaaaaaa', name: 'db', image: 'postgres', status: 'exited', statusText: 'Exited (0) 3 days ago', cpuPercent: null, memoryMb: null, ports: ''},
      {id: 'bbbbbbbbbbbb', name: 'web', image: 'nginx', status: 'running', statusText: 'Up 2 hours', cpuPercent: 1.5, memoryMb: 86, ports: '3000→80'},
    ]);
  });

  test('без статистики нагрузка — null', () => {
    const [, web] = buildContainers(PS, null);
    assert.equal(web.cpuPercent, null);
    assert.equal(web.memoryMb, null);
  });

  test('единицы памяти, проценты, порты', () => {
    assert.equal(parseMemoryMb('512KiB / 1GiB'), 1);
    assert.equal(parseMemoryMb('1.5GiB / 8GiB'), 1536);
    assert.equal(parseMemoryMb('--'), null);
    assert.equal(parsePercent('0.02%'), 0);
    assert.equal(parsePercent('--'), null);
    assert.equal(formatPorts('0.0.0.0:53->53/udp, 0.0.0.0:8000-8001->8000-8001/tcp'), '53→53/udp, 8000-8001→8000-8001');
  });

  test('идентификатор контейнера принимает только hex', () => {
    assert.equal(isContainerId('dbbb1a6df01a'), true);
    assert.equal(isContainerId('web'), false);
    assert.equal(isContainerId('--follow'), false);
    assert.equal(isContainerId('dbbb1a6df01a;rm'), false);
  });

  test('логи: порядок по времени, без цветовых кодов, длинные строки обрезаются', () => {
    const lines = formatLogs(
      '2026-12-24T10:00:02.5Z \u001b[32mвторая\u001b[0m\n2026-12-24T10:00:03.1Z ' + 'x'.repeat(600),
      '2026-12-24T10:00:01.0Z первая\n',
      100
    );
    assert.equal(lines.length, 3);
    assert.match(lines[0], /^\[\d{2}:\d{2}:\d{2}\] первая$/);
    assert.match(lines[1], /\] вторая$/);
    assert.ok(lines[2].endsWith('…') && lines[2].length < 520);
    assert.equal(formatLogs('a\nb\nc', '', 2).length, 2);
  });
});

describe('API Docker', () => {
  const start = async (run: DockerRunner) => {
    const app = createApp({
      verifier: async (token) => (token === 'ok' ? {id: 'u', email: 'a@b.test'} : null),
      gateway: {signIn: async () => null, refresh: async () => null, signOut: async () => {}},
      roles: new Map([['a@b.test', 'admin' as const]]),
      modules: [createDockerModule(run)],
      staticDir: null,
    });
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/docker`;
    return {
      get: (path: string, token = 'ok') =>
        fetch(`${base}${path}`, {headers: {authorization: `Bearer ${token}`}}),
      close: () => new Promise((resolve) => server.close(resolve)),
    };
  };

  test('список и логи; логи только для известного контейнера', async () => {
    const calls: string[][] = [];
    const api = await start(async (args) => {
      calls.push(args);
      if (args[0] === 'ps') return {stdout: PS, stderr: ''};
      if (args[0] === 'stats') return {stdout: STATS, stderr: ''};
      return {stdout: '2026-12-24T10:00:00Z готово\n', stderr: ''};
    });
    try {
      assert.equal((await api.get('/containers', 'bad')).status, 401);

      const list = await api.get('/containers');
      assert.equal(list.status, 200);
      assert.equal((await list.json()).length, 2);
      // Повторный запрос берётся из кэша: Docker не вызывается заново.
      await api.get('/containers');
      assert.equal(calls.filter((args) => args[0] === 'ps').length, 1);

      const logs = await api.get('/containers/bbbbbbbbbbbb/logs');
      assert.equal(logs.status, 200);
      assert.match((await logs.json())[0], /готово$/);
      assert.deepEqual(calls.at(-1), ['logs', '--tail', '100', '--timestamps', 'bbbbbbbbbbbb']);

      assert.equal((await api.get('/containers/cccccccccccc/logs')).status, 404);
      assert.equal((await api.get('/containers/--help/logs')).status, 400);
      assert.equal(calls.filter((args) => args[0] === 'logs').length, 1);
    } finally {
      await api.close();
    }
  });

  test('Docker недоступен — 502 без подробностей', async () => {
    const api = await start(async () => {
      throw new DockerError('permission denied /var/run/docker.sock');
    });
    try {
      const res = await api.get('/containers');
      assert.equal(res.status, 502);
      assert.deepEqual(await res.json(), {error: {code: 'SERVER', message: 'Docker не ответил'}});
    } finally {
      await api.close();
    }
  });
});

describe('управление контейнерами', () => {
  const PS_ALL = [
    JSON.stringify({ID: 'bbbbbbbbbbbb', Names: 'web', Image: 'nginx', State: 'running', Status: 'Up', Ports: ''}),
    JSON.stringify({ID: 'cccccccccccc', Names: 'supabase-auth', Image: 'gotrue', State: 'running', Status: 'Up', Ports: ''}),
  ].join('\n');

  const start = async (calls: string[][], fail = false) => {
    const run: DockerRunner = async (args) => {
      calls.push(args);
      if (args[0] === 'ps') return {stdout: PS_ALL, stderr: ''};
      if (args[0] === 'stats') return {stdout: '', stderr: ''};
      if (fail) throw new DockerError('permission denied /var/run/docker.sock');
      return {stdout: '', stderr: ''};
    };
    const app = createApp({
      verifier: async (token) =>
        token === 'owner' || token === 'admin' ? {id: token, email: `${token}@b.test`} : null,
      gateway: {signIn: async () => null, refresh: async () => null, signOut: async () => {}},
      roles: new Map([
        ['owner@b.test', 'superuser' as const],
        ['admin@b.test', 'admin' as const],
      ]),
      modules: [createDockerModule(run)],
      staticDir: null,
    });
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/docker`;
    return {
      post: (path: string, token = 'admin') =>
        fetch(`${base}${path}`, {method: 'POST', headers: {authorization: `Bearer ${token}`}}),
      close: () => new Promise((resolve) => server.close(resolve)),
    };
  };
  const actions = (calls: string[][]) => calls.filter((c) => c[0] !== 'ps' && c[0] !== 'stats');

  test('запуск, остановка и перезапуск обычного контейнера', async () => {
    const calls: string[][] = [];
    const api = await start(calls);
    try {
      for (const action of ['restart', 'stop', 'start']) {
        const res = await api.post(`/containers/bbbbbbbbbbbb/${action}`);
        assert.equal(res.status, 200, action);
        assert.match((await res.json()).message, /^web: /);
      }
      assert.deepEqual(actions(calls), [
        ['restart', 'bbbbbbbbbbbb'],
        ['stop', 'bbbbbbbbbbbb'],
        ['start', 'bbbbbbbbbbbb'],
      ]);
    } finally {
      await api.close();
    }
  });

  test('чужие команды и неизвестные контейнеры до Docker не доходят', async () => {
    const calls: string[][] = [];
    const api = await start(calls);
    try {
      assert.equal((await api.post('/containers/bbbbbbbbbbbb/rm')).status, 400);
      assert.equal((await api.post('/containers/bbbbbbbbbbbb/kill')).status, 400);
      assert.equal((await api.post('/containers/web;reboot/stop')).status, 400);
      assert.equal((await api.post('/containers/dddddddddddd/stop')).status, 404);
      assert.equal((await api.post('/containers/bbbbbbbbbbbb/stop', 'nobody')).status, 401);
      assert.deepEqual(actions(calls), []);
    } finally {
      await api.close();
    }
  });

  test('контейнер входа: остановить нельзя никому, перезапустить — только суперпользователю', async () => {
    const calls: string[][] = [];
    const api = await start(calls);
    try {
      assert.equal((await api.post('/containers/cccccccccccc/stop', 'owner')).status, 403);
      assert.equal((await api.post('/containers/cccccccccccc/restart', 'admin')).status, 403);
      assert.equal((await api.post('/containers/cccccccccccc/restart', 'owner')).status, 200);
      assert.deepEqual(actions(calls), [['restart', 'cccccccccccc']]);
    } finally {
      await api.close();
    }
  });

  test('сбой Docker — 502 без подробностей', async () => {
    const api = await start([], true);
    try {
      const res = await api.post('/containers/bbbbbbbbbbbb/stop');
      assert.equal(res.status, 502);
      assert.ok(!JSON.stringify(await res.json()).includes('docker.sock'));
    } finally {
      await api.close();
    }
  });
});
