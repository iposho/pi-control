import assert from 'node:assert/strict';
import type {AddressInfo} from 'node:net';
import {after, before, describe, test} from 'node:test';
import {createApp} from './app.ts';
import type {TokenVerifier} from './auth.ts';
import type {Role} from './config.ts';
import {
  AuthGatewayError,
  createAttemptLimiter,
  createSupabaseGateway,
} from './session.ts';
import type {AuthGateway, SupabaseSession} from './session.ts';

const roles = new Map<string, Role>([['owner@example.test', 'superuser']]);

const session = (email: string, suffix = '1'): SupabaseSession => ({
  accessToken: `access-${suffix}`,
  refreshToken: `refresh-${suffix}`,
  expiresInS: 3600,
  user: {id: 'u1', email},
});

const signedOut: string[] = [];
const gateway: AuthGateway = {
  async signIn(email, password) {
    if (email === 'down@example.test') throw new AuthGatewayError('нет связи');
    if (password !== 'correct') return null;
    return session(email);
  },
  async refresh(refreshToken) {
    if (refreshToken === 'refresh-1') return session('owner@example.test', '2');
    if (refreshToken === 'refresh-stranger') return session('stranger@example.test', '3');
    return null;
  },
  async signOut(accessToken) {
    signedOut.push(accessToken);
  },
};

const verifier: TokenVerifier = async (token) =>
  token.startsWith('access-') ? {id: 'u1', email: 'owner@example.test'} : null;

describe('сессия', () => {
  let baseUrl = '';
  let close: () => Promise<void>;

  before(async () => {
    const app = createApp({verifier, gateway, roles, modules: [], staticDir: null});
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => new Promise((resolve) => server.close(() => resolve()));
  });

  after(async () => {
    await close();
  });

  const post = (path: string, body?: unknown, headers: Record<string, string> = {}) =>
    fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: {'content-type': 'application/json', ...headers},
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  const cookiesOf = (res: Response) => res.headers.getSetCookie();

  test('вход: cookie недоступны скриптам, в ответе нет токенов', async () => {
    const res = await post('/api/v1/auth/login', {
      email: ' Owner@Example.Test ',
      password: 'correct',
    });
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.deepEqual(JSON.parse(text), {
      user: {id: 'u1', email: 'owner@example.test', role: 'superuser'},
    });
    assert.ok(!text.includes('access-1') && !text.includes('refresh-1'));

    const cookies = cookiesOf(res);
    const access = cookies.find((c) => c.startsWith('pc_at=access-1'));
    const refresh = cookies.find((c) => c.startsWith('pc_rt=refresh-1'));
    assert.ok(access && refresh);
    for (const cookie of [access, refresh]) {
      assert.match(cookie, /HttpOnly/i);
      assert.match(cookie, /SameSite=Strict/i);
    }
    assert.match(access, /Path=\/api(;|$)/);
    assert.match(refresh, /Path=\/api\/v1\/auth/);
  });

  test('неверный пароль и учётная запись без доступа отвечают одинаково', async () => {
    const wrong = await post('/api/v1/auth/login', {email: 'owner@example.test', password: 'x'});
    const stranger = await post('/api/v1/auth/login', {
      email: 'stranger@example.test',
      password: 'correct',
    });
    assert.equal(wrong.status, 401);
    assert.equal(stranger.status, 401);
    assert.deepEqual(await wrong.json(), await stranger.json());
    assert.equal(cookiesOf(stranger).length, 0);
    // Сессия чужого пользователя в Supabase сразу закрывается.
    assert.ok(signedOut.includes('access-1'));
  });

  test('пустые поля — 400, недоступный Supabase — 502', async () => {
    assert.equal((await post('/api/v1/auth/login', {email: 'a@b.test'})).status, 400);
    assert.equal((await post('/api/v1/auth/login', {})).status, 400);
    const down = await post('/api/v1/auth/login', {email: 'down@example.test', password: 'p'});
    assert.equal(down.status, 502);
  });

  test('запрос по cookie проходит проверку входа', async () => {
    const res = await fetch(`${baseUrl}/api/v1/me`, {headers: {cookie: 'pc_at=access-1'}});
    assert.equal(res.status, 200);
    assert.equal((await res.json()).role, 'superuser');
  });

  test('изменяющий запрос по cookie без служебного заголовка — 403', async () => {
    const without = await post('/api/v1/anything', {}, {cookie: 'pc_at=access-1'});
    assert.equal(without.status, 403);
    const withHeader = await post(
      '/api/v1/anything',
      {},
      {cookie: 'pc_at=access-1', 'x-pi-control': '1'}
    );
    assert.equal(withHeader.status, 404);
  });

  test('обновление сессии выдаёт новые cookie', async () => {
    const res = await post('/api/v1/auth/refresh', undefined, {cookie: 'pc_rt=refresh-1'});
    assert.equal(res.status, 200);
    const cookies = cookiesOf(res);
    assert.ok(cookies.some((c) => c.startsWith('pc_at=access-2')));
    assert.ok(cookies.some((c) => c.startsWith('pc_rt=refresh-2')));
  });

  test('обновление без cookie, с отозванным токеном и для чужого — 401', async () => {
    assert.equal((await post('/api/v1/auth/refresh')).status, 401);
    const revoked = await post('/api/v1/auth/refresh', undefined, {cookie: 'pc_rt=revoked'});
    assert.equal(revoked.status, 401);
    assert.ok(cookiesOf(revoked).some((c) => c.startsWith('pc_at=;')));
    const stranger = await post('/api/v1/auth/refresh', undefined, {
      cookie: 'pc_rt=refresh-stranger',
    });
    assert.equal(stranger.status, 401);
  });

  test('выход снимает cookie и закрывает сессию в Supabase', async () => {
    const res = await post('/api/v1/auth/logout', undefined, {cookie: 'pc_at=access-9'});
    assert.equal(res.status, 200);
    assert.ok(signedOut.includes('access-9'));
    const cookies = cookiesOf(res);
    assert.ok(cookies.some((c) => c.startsWith('pc_at=;')));
    assert.ok(cookies.some((c) => c.startsWith('pc_rt=;')));
  });
});

describe('ограничение попыток входа', () => {
  test('после пяти неудач вход блокируется, даже с верным паролем', async () => {
    const app = createApp({verifier, gateway, roles, modules: [], staticDir: null});
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/auth/login`;
    const attempt = (password: string) =>
      fetch(url, {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({email: 'owner@example.test', password}),
      });
    try {
      for (let i = 0; i < 5; i++) {
        assert.equal((await attempt('wrong')).status, 401);
      }
      const blocked = await attempt('correct');
      assert.equal(blocked.status, 429);
      assert.equal((await blocked.json()).error.code, 'RATE_LIMITED');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  test('окно сдвигается, успешный вход сбрасывает счётчик', () => {
    let time = 0;
    const limiter = createAttemptLimiter({maxFailures: 2, windowMs: 1000, now: () => time});
    limiter.recordFailure('a');
    limiter.recordFailure('a');
    assert.equal(limiter.isBlocked('a'), true);
    assert.equal(limiter.isBlocked('b'), false);
    time = 1001;
    assert.equal(limiter.isBlocked('a'), false);
    limiter.recordFailure('a');
    limiter.recordFailure('a');
    limiter.reset('a');
    assert.equal(limiter.isBlocked('a'), false);
  });
});

describe('клиент Supabase Auth', () => {
  const make = (respond: () => Response) => {
    const calls: Array<{url: string; body: string | undefined; headers: Record<string, string>}> =
      [];
    const client = createSupabaseGateway({
      supabaseUrl: 'http://supabase.test',
      anonKey: 'anon',
      fetchImpl: (async (
        url: string,
        init: {body?: string; headers: Record<string, string>}
      ) => {
        calls.push({url, body: init.body, headers: init.headers});
        return respond();
      }) as unknown as typeof fetch,
    });
    return {client, calls};
  };
  const ok = () =>
    Response.json({
      access_token: 'a',
      refresh_token: 'r',
      expires_in: 900,
      user: {id: 'u1', email: 'Owner@Example.Test'},
    });

  test('вход отправляет почту и пароль, разбирает сессию', async () => {
    const {client, calls} = make(ok);
    assert.deepEqual(await client.signIn('o@e.test', 'pw'), {
      accessToken: 'a',
      refreshToken: 'r',
      expiresInS: 900,
      user: {id: 'u1', email: 'owner@example.test'},
    });
    assert.equal(calls[0].url, 'http://supabase.test/auth/v1/token?grant_type=password');
    assert.deepEqual(JSON.parse(calls[0].body as string), {email: 'o@e.test', password: 'pw'});
    assert.equal(calls[0].headers.apikey, 'anon');
  });

  test('отказ Supabase — null, сбой — исключение', async () => {
    assert.equal(await make(() => new Response('{}', {status: 400})).client.signIn('a', 'b'), null);
    assert.equal(await make(() => new Response('{}', {status: 401})).client.refresh('x'), null);
    await assert.rejects(
      make(() => new Response('x', {status: 500})).client.signIn('a', 'b'),
      AuthGatewayError
    );
    await assert.rejects(make(() => Response.json({})).client.signIn('a', 'b'), AuthGatewayError);
  });
});
