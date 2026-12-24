import assert from 'node:assert/strict';
import type {AddressInfo} from 'node:net';
import {describe, test} from 'node:test';
import {createApp} from '../../app.ts';
import {
  buildContainers,
  buildImages,
  buildLogFile,
  DockerError,
  formatLogs,
  formatPorts,
  isContainerId,
  LOG_FILE_BYTES,
  LOG_FILE_LINES,
  parseImageDate,
  parseImageSize,
  parseLogLimit,
  parseMemoryMb,
  parsePercent,
} from './containers.ts';
import type {DockerRunner, LogDumper} from './containers.ts';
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

const IMAGES = [
  JSON.stringify({Containers: '1', CreatedAt: '2026-12-23 21:41:31 +0400 +04', ID: '9c9e7582f16f', Repository: 'gateway-admin', Size: '213MB', Tag: 'latest'}),
  JSON.stringify({Containers: '0', CreatedAt: '2026-11-02 08:00:00 +0000 UTC', ID: 'sha256:fcd3314ccdfd0000', Repository: 'postgres', Size: '1.2GB', Tag: '16'}),
  JSON.stringify({Containers: 'N/A', CreatedAt: 'вчера', ID: 'aaaa1111bbbb', Repository: '<none>', Size: '45.6kB', Tag: '<none>'}),
  'мусор',
].join('\n');

describe('образы и полный журнал', () => {
  test('образы: размер в байтах, время в ISO, занятость; крупные сверху', () => {
    assert.deepEqual(buildImages(IMAGES), [
      {id: 'fcd3314ccdfd', repository: 'postgres', tag: '16', sizeBytes: 1_200_000_000, createdAt: '2026-11-02T08:00:00.000Z', inUse: false},
      {id: '9c9e7582f16f', repository: 'gateway-admin', tag: 'latest', sizeBytes: 213_000_000, createdAt: '2026-12-23T17:41:31.000Z', inUse: true},
      {id: 'aaaa1111bbbb', repository: null, tag: null, sizeBytes: 45_600, createdAt: null, inUse: null},
    ]);
    assert.equal(parseImageSize('0B'), 0);
    assert.equal(parseImageSize('N/A'), null);
    assert.equal(parseImageDate(''), null);
  });

  test('число строк журнала: только 100, 500 и 2000', () => {
    assert.equal(parseLogLimit(undefined), 100);
    assert.equal(parseLogLimit('500'), 500);
    assert.equal(parseLogLimit('2000'), 2000);
    assert.equal(parseLogLimit('99999'), null);
    assert.equal(parseLogLimit('100; rm'), null);
    assert.equal(parseLogLimit(['100', '500']), null);
  });

  test('файл журнала: по времени, без цветов, длинные строки целы, при переполнении — свежий хвост', () => {
    const long = 'x'.repeat(900);
    const file = buildLogFile(`2026-12-24T10:00:02Z \u001b[32mвторая\u001b[0m\n2026-12-24T10:00:03Z ${long}\n`, '2026-12-24T10:00:01Z первая\n');
    assert.equal(file.text, `2026-12-24T10:00:01Z первая\n2026-12-24T10:00:02Z вторая\n2026-12-24T10:00:03Z ${long}\n`);
    assert.equal(file.truncated, false);

    const tight = buildLogFile('2026-12-24T10:00:01Z старая\n2026-12-24T10:00:02Z новая\n', '', 40);
    assert.deepEqual(tight, {text: '2026-12-24T10:00:02Z новая\n', truncated: true});
    assert.deepEqual(buildLogFile('', ''), {text: '', truncated: false});
  });

  const start = async (run: DockerRunner, dump?: LogDumper) => {
    const app = createApp({
      verifier: async (token) => (token === 'ok' ? {id: 'u', email: 'a@b.test'} : null),
      gateway: {signIn: async () => null, refresh: async () => null, signOut: async () => {}},
      roles: new Map([['a@b.test', 'admin' as const]]),
      modules: [createDockerModule(run, dump)],
      staticDir: null,
    });
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/docker`;
    return {
      get: (path: string, token = 'ok') => fetch(`${base}${path}`, {headers: {authorization: `Bearer ${token}`}}),
      close: () => new Promise((resolve) => server.close(resolve)),
    };
  };

  const fakeRun = (calls: string[][]): DockerRunner => async (args) => {
    calls.push(args);
    if (args[0] === 'ps') return {stdout: PS, stderr: ''};
    if (args[0] === 'stats') return {stdout: STATS, stderr: ''};
    if (args[0] === 'images') return {stdout: IMAGES, stderr: ''};
    return {stdout: '2026-12-24T10:00:00Z готово\n', stderr: ''};
  };

  test('GET /images и ?lines=: до Docker доходит только разрешённое число', async () => {
    const calls: string[][] = [];
    const api = await start(fakeRun(calls));
    try {
      assert.equal((await api.get('/images', 'bad')).status, 401);
      const images = await api.get('/images');
      assert.equal(images.status, 200);
      assert.equal((await images.json()).length, 3);
      assert.deepEqual(calls.find((args) => args[0] === 'images'), ['images', '--format', '{{json .}}']);

      assert.equal((await api.get('/containers/bbbbbbbbbbbb/logs?lines=2000')).status, 200);
      assert.equal((await api.get('/containers/bbbbbbbbbbbb/logs')).status, 200);
      assert.equal((await api.get('/containers/bbbbbbbbbbbb/logs?lines=5000')).status, 400);
      assert.equal((await api.get('/containers/bbbbbbbbbbbb/logs?lines=-1')).status, 400);
      assert.deepEqual(
        calls.filter((args) => args[0] === 'logs').map((args) => args[2]),
        ['2000', '100']
      );
    } finally {
      await api.close();
    }
  });

  test('файл журнала: вложение с потолком, только для известного контейнера', async () => {
    const dumps: unknown[][] = [];
    const api = await start(fakeRun([]), async (id, lines, maxBytes) => {
      dumps.push([id, lines, maxBytes]);
      return {stdout: '2026-12-24T10:00:02Z вторая\n', stderr: '2026-12-24T10:00:01Z первая\n', truncated: id === 'aaaaaaaaaaaa'};
    });
    try {
      const file = await api.get('/containers/bbbbbbbbbbbb/logs/file');
      assert.equal(file.status, 200);
      assert.match(file.headers.get('content-disposition') ?? '', /^attachment; filename="?web-\d{4}-\d{2}-\d{2}\.log\.txt"?$/);
      assert.match(file.headers.get('content-type') ?? '', /^text\/plain/);
      assert.equal(await file.text(), '2026-12-24T10:00:01Z первая\n2026-12-24T10:00:02Z вторая\n');
      assert.deepEqual(dumps, [['bbbbbbbbbbbb', LOG_FILE_LINES, LOG_FILE_BYTES]]);
      assert.deepEqual([LOG_FILE_LINES, LOG_FILE_BYTES], [10_000, 5 * 1024 * 1024]);

      // Обрезанный журнал предупреждает об этом первой строкой.
      assert.match(await (await api.get('/containers/aaaaaaaaaaaa/logs/file')).text(), /^# Журнал длиннее 5 МБ/);

      assert.equal((await api.get('/containers/dddddddddddd/logs/file')).status, 404);
      assert.equal((await api.get('/containers/--follow/logs/file')).status, 400);
      assert.equal((await api.get('/containers/bbbbbbbbbbbb/logs/file', 'bad')).status, 401);
      assert.equal(dumps.length, 2);
    } finally {
      await api.close();
    }
  });

  test('сбой при сборе файла — 502 без подробностей', async () => {
    const api = await start(fakeRun([]), async () => {
      throw new DockerError('permission denied /var/run/docker.sock');
    });
    try {
      const res = await api.get('/containers/bbbbbbbbbbbb/logs/file');
      assert.equal(res.status, 502);
      assert.ok(!JSON.stringify(await res.json()).includes('docker.sock'));
    } finally {
      await api.close();
    }
  });
});
