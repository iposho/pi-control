import assert from 'node:assert/strict';
import type {AddressInfo} from 'node:net';
import {describe, test} from 'node:test';
import {createApp} from '../../app.ts';
import {buildState, createBirdfeederModule} from './index.ts';

describe('кормушка', () => {
  test('состояние собирается и без списков', () => {
    const state = buildState({online: true, birdPhotoId: 0}, null, null);
    assert.equal(state.online, true);
    assert.equal(state.lastShotUrl, null);
    assert.deepEqual(state.shots, []);
    assert.deepEqual(state.species, []);
  });

  test('API: токен шлюза не уходит в приложение, номера снимков проверяются', async () => {
    const seen: {url: string; auth: string | null}[] = [];
    const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      seen.push({url, auth: new Headers(init?.headers).get('authorization')});
      if (url.endsWith('/frame') || url.includes('/bird?id=7')) {
        return new Response(new Uint8Array([0xff, 0xd8, 0xff]), {status: 200});
      }
      if (url.includes('/bird?id=')) return new Response('', {status: 404});
      if (url.endsWith('/birds')) {
        return Response.json({shots: [{id: 7, at: '2026-12-01T10:00:00Z', species: 'Сизый голубь'}, {id: 'x'}]});
      }
      if (url.endsWith('/stats')) return new Response('', {status: 500});
      return Response.json({online: true, daylight: true, visitsToday: 3, birdPhotoId: 7, species: 'Сизый голубь'});
    }) as typeof fetch;

    const app = createApp({
      verifier: async (token) => (token === 'ok' ? {id: 'u', email: 'a@b.test'} : null),
      gateway: {signIn: async () => null, refresh: async () => null, signOut: async () => {}},
      roles: new Map([['a@b.test', 'admin' as const]]),
      modules: [createBirdfeederModule({url: 'http://gw.test:3000/', token: 'SECRET', fetch: fakeFetch})],
      staticDir: null,
    });
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/birdfeeder`;
    const get = (path: string, token = 'ok') =>
      fetch(`${base}${path}`, {headers: {authorization: `Bearer ${token}`}});
    try {
      const res = await get('/state');
      const text = await res.text();
      assert.equal(res.status, 200);
      assert.ok(!text.includes('SECRET') && !text.includes('gw.test'));
      const state = JSON.parse(text);
      assert.equal(state.visitsToday, 3);
      assert.deepEqual(state.shots, [
        {id: 7, at: '2026-12-01T10:00:00Z', species: 'Сизый голубь', url: '/api/v1/birdfeeder/shots/7'},
      ]);
      assert.equal(state.totalVisits, 0, 'статистика недоступна — остальное отдаётся');
      assert.ok(seen.every((call) => call.auth === 'Bearer SECRET'));
      assert.equal(seen[0].url, 'http://gw.test:3000/api/camera/birdfeeder');

      const frame = await get('/frame');
      assert.equal(frame.headers.get('content-type'), 'image/jpeg');
      assert.equal(frame.headers.get('cache-control'), 'no-store');
      assert.equal((await get('/shots/7')).status, 200);
      assert.equal((await get('/shots/8')).status, 404);
      assert.equal((await get('/shots/7%26token%3Dx')).status, 400);
      assert.equal((await get('/shots/..%2Fframe')).status, 400);
      assert.equal((await get('/state', 'nobody')).status, 401);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

test('лента за сегодня и визиты по дням: чужие дни в ленту не попадают, счёт — за две недели', async () => {
  const {buildState} = await import('./index.ts');
  const now = new Date(2026, 11, 25, 15, 0);
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 0).toISOString();
  const state = buildState(
    {online: true},
    {shots: [{id: 3, at: at(25, 14), species: 'Синица'}, {id: 2, at: at(25, 9), species: null}, {id: 1, at: at(24, 16), species: 'Воробей'}, {id: 'x', at: at(25, 8)}]},
    {byDay: Array.from({length: 30}, (_, index) => ({date: `2026-11-${String(index + 1).padStart(2, '0')}`, visits: index}))},
    now
  );
  assert.deepEqual(state.today.map((shot) => shot.id), [3, 2]);
  assert.equal(state.shots.length, 3);
  assert.equal(state.byDay.length, 14);
  assert.deepEqual(state.byDay.at(-1), {date: '2026-11-30', visits: 29});
  assert.deepEqual(buildState({}, null, null, now).byDay, []);
});
