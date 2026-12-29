import assert from 'node:assert/strict';
import type {AddressInfo} from 'node:net';
import {after, before, describe, test} from 'node:test';
import {createApp} from './app.ts';
import {AuthServiceError, createSupabaseVerifier} from './auth.ts';
import type {TokenVerifier} from './auth.ts';
import {ConfigError, loadConfig} from './config.ts';
import type {Role} from './config.ts';
import {createServerModules} from './modules/index.ts';

// Адрес Supabase здесь не используется: тесты не обращаются к модулю «Климат».
const serverModules = createServerModules({
  supabaseUrl: 'http://supabase.invalid',
  supabaseAnonKey: 'anon',
  camera: {
    snapshotsDir: '/nonexistent',
    snapshotCommand: '/bin/false',
    scheduleMinutes: 0,
    keepSnapshots: 10,
  },
  dataDir: null,
  publicUrl: null,
  birdfeeder: null,
  energy: {
    model: {idleWatts: 2.7, fullWatts: 6.4, extraWatts: 1.5},
    tariff: {day: 46.48, night: 36.48, dayStartsAt: 7, nightStartsAt: 23, currency: '֏'},
  },
});
import {
  buildSystemStatus,
  cpuUsageBetween,
  parseMeminfo,
  parseProcStat,
} from './modules/system/status.ts';
import type {RawSystemMetrics} from './modules/system/status.ts';
import type {AuthGateway} from './session.ts';

// В этих тестах вход не используется.
const fakeGateway: AuthGateway = {
  signIn: async () => null,
  refresh: async () => null,
  signOut: async () => {},
};

const roles = new Map<string, Role>([
  ['owner@example.test', 'superuser'],
  ['admin@example.test', 'admin'],
]);

// Подставная проверка токенов: настоящий Supabase в тестах не нужен.
const fakeVerifier: TokenVerifier = async (token) => {
  switch (token) {
    case 'owner-token':
      return {id: 'u1', email: 'owner@example.test'};
    case 'admin-token':
      return {id: 'u2', email: 'Admin@Example.Test'};
    case 'stranger-token':
      return {id: 'u3', email: 'stranger@example.test'};
    case 'broken-auth':
      throw new AuthServiceError('Supabase Auth недоступен');
    default:
      // Просроченный или поддельный токен Supabase отвергает одинаково.
      return null;
  }
};

describe('API', () => {
  let baseUrl = '';
  let close: () => Promise<void>;

  before(async () => {
    const app = createApp({
      verifier: fakeVerifier,
      gateway: fakeGateway,
      roles,
      modules: serverModules,
      staticDir: null,
      voiceGuidePath: new URL('./fixtures/voice.md', import.meta.url),
    });
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => new Promise((resolve) => server.close(() => resolve()));
  });

  after(async () => {
    await close();
  });

  const get = (path: string, token?: string) =>
    fetch(`${baseUrl}${path}`, {
      headers: token ? {authorization: `Bearer ${token}`} : {},
    });

  test('health отвечает без входа', async () => {
    const res = await get('/api/v1/health');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {ok: true});
  });

  test('без токена — 401', async () => {
    const res = await get('/api/v1/modules');
    assert.equal(res.status, 401);
    assert.equal((await res.json()).error.code, 'UNAUTHORIZED');
  });

  test('заголовок не Bearer — 401', async () => {
    const res = await fetch(`${baseUrl}/api/v1/modules`, {
      headers: {authorization: 'Basic b3duZXI6cGFzcw=='},
    });
    assert.equal(res.status, 401);
  });

  test('просроченный токен — 401', async () => {
    const res = await get('/api/v1/system/status', 'expired-token');
    assert.equal(res.status, 401);
    assert.equal((await res.json()).error.code, 'UNAUTHORIZED');
  });

  test('пользователь не из списка — 403', async () => {
    const res = await get('/api/v1/system/status', 'stranger-token');
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error.code, 'FORBIDDEN');
  });

  test('сервис входа недоступен — 502, а не доступ', async () => {
    const res = await get('/api/v1/modules', 'broken-auth');
    assert.equal(res.status, 502);
    assert.equal((await res.json()).error.code, 'SERVER');
  });

  test('me возвращает роль, почта сравнивается без учёта регистра', async () => {
    const owner = await (await get('/api/v1/me', 'owner-token')).json();
    assert.deepEqual(owner, {id: 'u1', email: 'owner@example.test', role: 'superuser'});
    const admin = await (await get('/api/v1/me', 'admin-token')).json();
    assert.equal(admin.role, 'admin');
  });

  test('шпаргалка по фразам отдаётся только после входа', async () => {
    assert.equal((await get('/api/v1/voice-guide')).status, 401);
    const res = await get('/api/v1/voice-guide', 'admin-token');
    assert.match((await res.json()).text, /Дом голосом/);
  });

  test('modules отдаёт реестр', async () => {
    const res = await get('/api/v1/modules', 'admin-token');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), [
      {id: 'system', title: 'Система'},
      {id: 'docker', title: 'Docker'},
      {id: 'services', title: 'Сервисы'},
      {id: 'climate', title: 'Климат'},
      {id: 'boards', title: 'Датчики'},
      {id: 'camera', title: 'Камера'},
      {id: 'assistant', title: 'Помощник'},
      {id: 'media', title: 'Медиа'},
      {id: 'energy', title: 'Энергия'},
      {id: 'daily', title: 'Сводка'},
      {id: 'devices', title: 'Устройства'},
      {id: 'shopping', title: 'Покупки'},
    ]);
  });

  test('system/status отдаёт все поля SystemStatus нужных типов', async () => {
    const res = await get('/api/v1/system/status', 'admin-token');
    assert.equal(res.status, 200);
    const body = await res.json();

    const nullableNumbers = [
      'cpuLoad',
      'cpuTemp',
      'memoryUsedGb',
      'memoryTotalGb',
      'memoryPercent',
      'diskUsedGb',
      'diskTotalGb',
      'diskPercent',
      'uptimeSeconds',
    ];
    const strings = ['hostname', 'ipAddress', 'kernelVersion', 'appVersion', 'updatedAt'];

    assert.deepEqual(
      Object.keys(body).sort(),
      [...nullableNumbers, ...strings, 'online', 'appUptimeSeconds'].sort()
    );
    for (const key of nullableNumbers) {
      assert.ok(body[key] === null || typeof body[key] === 'number', key);
    }
    for (const key of strings) {
      assert.equal(typeof body[key], 'string', key);
    }
    assert.equal(body.online, true);
    assert.equal(typeof body.appUptimeSeconds, 'number');
    assert.ok(!Number.isNaN(Date.parse(body.updatedAt)));
  });

  test('неизвестный адрес API — 404 в JSON и только после входа', async () => {
    assert.equal((await get('/api/v1/nope')).status, 401);
    const res = await get('/api/v1/nope', 'admin-token');
    assert.equal(res.status, 404);
    assert.equal((await res.json()).error.code, 'NOT_FOUND');
    assert.equal((await get('/api/v2/anything')).status, 404);
  });
});

describe('проверка токена через Supabase', () => {
  const make = (
    respond: () => Response | Promise<Response>,
    extra: {now?: () => number} = {}
  ) => {
    const calls: Array<{url: string; headers: Record<string, string>}> = [];
    const verifier = createSupabaseVerifier({
      supabaseUrl: 'http://supabase.test',
      anonKey: 'anon',
      fetchImpl: (async (url: string, init: {headers: Record<string, string>}) => {
        calls.push({url, headers: init.headers});
        return respond();
      }) as unknown as typeof fetch,
      ...extra,
    });
    return {verifier, calls};
  };

  test('действительный токен: пользователь, почта в нижнем регистре', async () => {
    const {verifier, calls} = make(() => Response.json({id: 'u1', email: 'Owner@Example.Test'}));
    assert.deepEqual(await verifier('t'), {id: 'u1', email: 'owner@example.test'});
    assert.equal(calls[0].url, 'http://supabase.test/auth/v1/user');
    assert.equal(calls[0].headers.apikey, 'anon');
    assert.equal(calls[0].headers.authorization, 'Bearer t');
  });

  test('401 от Supabase — null', async () => {
    const {verifier} = make(() => new Response('{}', {status: 401}));
    assert.equal(await verifier('expired'), null);
  });

  test('ошибка Supabase — исключение, а не пропуск', async () => {
    const {verifier} = make(() => new Response('oops', {status: 500}));
    await assert.rejects(verifier('t'), AuthServiceError);
  });

  test('сеть недоступна — исключение', async () => {
    const {verifier} = make(() => {
      throw new Error('ECONNREFUSED');
    });
    await assert.rejects(verifier('t'), AuthServiceError);
  });

  test('ответ без почты — null', async () => {
    const {verifier} = make(() => Response.json({id: 'u1'}));
    assert.equal(await verifier('t'), null);
  });

  test('результат кэшируется на 30 секунд, отказ не кэшируется', async () => {
    let time = 0;
    const ok = make(() => Response.json({id: 'u1', email: 'a@b.test'}), {now: () => time});
    await ok.verifier('t');
    await ok.verifier('t');
    assert.equal(ok.calls.length, 1);
    time = 30_001;
    await ok.verifier('t');
    assert.equal(ok.calls.length, 2);

    const denied = make(() => new Response('{}', {status: 401}));
    await denied.verifier('t');
    await denied.verifier('t');
    assert.equal(denied.calls.length, 2);
  });
});

describe('конфигурация', () => {
  const base = {
    SUPABASE_URL: 'http://localhost:8008/',
    SUPABASE_ANON_KEY: 'anon',
    SUPERUSER_EMAILS: 'Owner@Example.Test',
  };

  test('читает роли, суперпользователь перекрывает администратора', () => {
    const config = loadConfig({
      ...base,
      ADMIN_EMAILS: ' admin@example.test , owner@example.test ',
    });
    assert.equal(config.supabaseUrl, 'http://localhost:8008');
    assert.equal(config.roles.get('owner@example.test'), 'superuser');
    assert.equal(config.roles.get('admin@example.test'), 'admin');
    assert.equal(config.host, '127.0.0.1');
    assert.equal(config.port, 5060);
  });

  test('без обязательных значений не запускается', () => {
    assert.throws(() => loadConfig({...base, SUPABASE_URL: ''}), ConfigError);
    assert.throws(() => loadConfig({...base, SUPABASE_ANON_KEY: undefined}), ConfigError);
    assert.throws(() => loadConfig({...base, SUPERUSER_EMAILS: ' , '}), ConfigError);
    assert.throws(() => loadConfig({...base, PORT: 'abc'}), ConfigError);
  });
});

describe('показания системы', () => {
  const raw: RawSystemMetrics = {
    hostname: 'pi',
    cpuUsagePercent: 12.6,
    cpuTempC: 51.44,
    memoryTotalBytes: 8 * 1024 ** 3,
    memoryAvailableBytes: 6 * 1024 ** 3,
    diskTotalBytes: 100 * 1024 ** 3,
    diskUsedBytes: 40 * 1024 ** 3,
    diskAvailableBytes: 40 * 1024 ** 3,
    uptimeSeconds: 1234.9,
    ipAddress: '192.0.2.10',
    kernelVersion: 'Linux 6.12',
    appVersion: '1.2.3',
    appUptimeSeconds: 99.7,
    now: new Date('2026-12-23T10:00:00.000Z'),
  };

  test('округляет и считает проценты', () => {
    assert.deepEqual(buildSystemStatus(raw), {
      online: true,
      hostname: 'pi',
      cpuLoad: 13,
      cpuTemp: 51.4,
      memoryUsedGb: 2,
      memoryTotalGb: 8,
      memoryPercent: 25,
      diskUsedGb: 40,
      diskTotalGb: 100,
      diskPercent: 50,
      uptimeSeconds: 1234,
      ipAddress: '192.0.2.10',
      kernelVersion: 'Linux 6.12',
      appVersion: '1.2.3',
      appUptimeSeconds: 99,
      updatedAt: '2026-12-23T10:00:00.000Z',
    });
  });

  test('недоступные показания остаются null, а не нулём', () => {
    const status = buildSystemStatus({
      ...raw,
      cpuUsagePercent: null,
      cpuTempC: null,
      memoryTotalBytes: null,
      diskTotalBytes: null,
      uptimeSeconds: null,
      ipAddress: null,
    });
    assert.equal(status.cpuLoad, null);
    assert.equal(status.cpuTemp, null);
    assert.equal(status.memoryUsedGb, null);
    assert.equal(status.memoryPercent, null);
    assert.equal(status.diskPercent, null);
    assert.equal(status.uptimeSeconds, null);
    assert.equal(status.ipAddress, '—');
  });

  test('разбор /proc/stat и /proc/meminfo', () => {
    const first = parseProcStat('cpu  100 0 100 700 100 0 0 0 0 0\ncpu0 1 2 3 4\n');
    const second = parseProcStat('cpu  150 0 150 750 100 0 0 0 0 0\n');
    assert.deepEqual(first, {idle: 800, total: 1000});
    assert.ok(first && second);
    assert.equal(Math.round(cpuUsageBetween(first, second) as number), 67);
    assert.equal(cpuUsageBetween(first, first), null);
    assert.equal(parseProcStat('garbage'), null);

    assert.deepEqual(
      parseMeminfo('MemTotal:        8000 kB\nMemFree: 100 kB\nMemAvailable:    6000 kB\n'),
      {total: 8000 * 1024, available: 6000 * 1024}
    );
    assert.equal(parseMeminfo('MemTotal: 8000 kB\n'), null);
  });
});

describe('раздача приложения', () => {
  test('страница и service worker не кэшируются, отсутствующий файл — 404', async () => {
    const {mkdtemp, rm, writeFile} = await import('node:fs/promises');
    const os = await import('node:os');
    const path = await import('node:path');
    const dir = await mkdtemp(path.join(os.tmpdir(), 'pi-control-static-'));
    await writeFile(path.join(dir, 'index.html'), '<title>app</title>');
    await writeFile(path.join(dir, 'sw.js'), '// sw');
    const app = createApp({
      verifier: fakeVerifier,
      gateway: fakeGateway,
      roles,
      modules: [],
      staticDir: dir,
    });
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      for (const url of ['/', '/sw.js', '/settings']) {
        const res = await fetch(`${base}${url}`);
        assert.equal(res.status, 200, url);
        assert.equal(res.headers.get('cache-control'), 'no-store', url);
        assert.equal(res.headers.get('cdn-cache-control'), 'no-store', url);
      }
      assert.match(await (await fetch(`${base}/settings`)).text(), /app/);
      assert.equal((await fetch(`${base}/assets/index-old.js`)).status, 404);
    } finally {
      await new Promise((resolve) => server.close(resolve));
      await rm(dir, {recursive: true, force: true});
    }
  });
});
