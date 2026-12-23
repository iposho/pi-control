import assert from 'node:assert/strict';
import type {AddressInfo} from 'node:net';
import {describe, test} from 'node:test';
import {createApp} from '../../app.ts';
import {createMediaModule} from './index.ts';
import {MediaError, parseMixer, parsePlayback} from './player.ts';
import type {CommandRunner} from './player.ts';

const LOADING =
  'Dec 23 17:38:09 pi librespot[1]: [2026-12-23T13:38:09Z INFO  librespot_playback::player] Loading <Masters of the Universe> from <Juno Reactor> with Spotify URI <spotify:track:2uf2VzI3JYp>';
const INACTIVE =
  'Dec 23 17:42:10 pi librespot[1]: [2026-12-23T13:42:10Z INFO  librespot_connect::spirc] device became inactive';

describe('разбор состояния плеера', () => {
  test('последняя отметка решает, играет ли музыка', () => {
    assert.deepEqual(parsePlayback(`${INACTIVE}\n${LOADING}\nшум`), {
      isPlaying: true,
      track: {title: 'Masters of the Universe', artist: 'Juno Reactor', album: null, coverUrl: null},
    });
    assert.deepEqual(parsePlayback(`${LOADING}\n${INACTIVE}\nшум`), {isPlaying: false, track: null});
    assert.deepEqual(parsePlayback(''), {isPlaying: false, track: null});
  });

  test('громкость и отключённый звук', () => {
    assert.deepEqual(parseMixer('  Front Left: Playback 45875 [70%] [on]\n'), {volume: 70, muted: false});
    assert.deepEqual(parseMixer('  Mono: Playback 0 [0%] [-99.00dB] [off]'), {volume: 0, muted: true});
    assert.equal(parseMixer('amixer: Unable to find simple control'), null);
  });
});

describe('API «Медиа»', () => {
  const start = async (run: CommandRunner) => {
    const app = createApp({
      verifier: async (token) => (token === 'ok' ? {id: 'u', email: 'a@b.test'} : null),
      gateway: {signIn: async () => null, refresh: async () => null, signOut: async () => {}},
      roles: new Map([['a@b.test', 'admin' as const]]),
      modules: [createMediaModule(run)],
      staticDir: null,
    });
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/media`;
    return {
      call: (method: string, path: string, body?: unknown, token = 'ok') =>
        fetch(`${base}${path}`, {
          method,
          headers: {authorization: `Bearer ${token}`, 'content-type': 'application/json'},
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
      close: () => new Promise((resolve) => server.close(resolve)),
    };
  };

  // Подставная звуковая система с состоянием.
  const fakeSystem = (service: 'active' | 'inactive') => {
    const state = {volume: 70, muted: false};
    const calls: string[][] = [];
    const run: CommandRunner = async (command, args) => {
      calls.push([command, ...args]);
      if (command === 'systemctl') return {stdout: `${service}\n`, ok: service === 'active'};
      if (command === 'journalctl') return {stdout: LOADING, ok: true};
      if (args[0] === 'get') {
        return {stdout: `[${state.volume}%] [${state.muted ? 'off' : 'on'}]`, ok: true};
      }
      if (args[3] === 'toggle') state.muted = !state.muted;
      else state.volume = Number(args[3].replace('%', ''));
      return {stdout: '', ok: true};
    };
    return {run, calls};
  };

  test('состояние, громкость и звук', async () => {
    const system = fakeSystem('active');
    const api = await start(system.run);
    try {
      assert.equal((await api.call('GET', '/state', undefined, 'bad')).status, 401);

      const state = await (await api.call('GET', '/state')).json();
      assert.deepEqual(state, {
        isRunning: true,
        isPlaying: true,
        track: {title: 'Masters of the Universe', artist: 'Juno Reactor', album: null, coverUrl: null},
        volume: 70,
        muted: false,
      });

      const volume = await api.call('POST', '/volume', {volume: 35});
      assert.deepEqual(await volume.json(), {ok: true, message: 'Громкость 35%'});
      assert.ok(system.calls.some((call) => call.join(' ') === 'amixer -q sset Master 35%'));
      // После изменения состояние читается заново, а не из кэша.
      assert.equal((await (await api.call('GET', '/state')).json()).volume, 35);

      assert.equal((await (await api.call('POST', '/mute')).json()).message, 'Звук выключен');
      assert.equal((await (await api.call('POST', '/mute')).json()).message, 'Звук включён');
    } finally {
      await api.close();
    }
  });

  test('некорректная громкость не доходит до системы', async () => {
    const system = fakeSystem('active');
    const api = await start(system.run);
    try {
      for (const volume of [101, -1, 50.5, '50', null, '50%; reboot']) {
        assert.equal((await api.call('POST', '/volume', {volume})).status, 400, String(volume));
      }
      assert.equal((await api.call('POST', '/volume')).status, 400);
      assert.equal(system.calls.length, 0);
    } finally {
      await api.close();
    }
  });

  test('плеер остановлен: журнал не читается, сервис не запускается', async () => {
    const system = fakeSystem('inactive');
    const api = await start(system.run);
    try {
      const state = await (await api.call('GET', '/state')).json();
      assert.equal(state.isRunning, false);
      assert.equal(state.isPlaying, false);
      assert.equal(state.track, null);
      assert.equal(state.volume, 70);
      assert.ok(!system.calls.some((call) => call[0] === 'journalctl'));
      assert.ok(!system.calls.some((call) => call.includes('start')));
    } finally {
      await api.close();
    }
  });

  test('звуковая система недоступна — 502 без подробностей', async () => {
    const api = await start(async () => {
      throw new MediaError('spawn amixer ENOENT');
    });
    try {
      const res = await api.call('GET', '/state');
      assert.equal(res.status, 502);
      assert.equal((await res.json()).error.message, 'Звуковая система не ответила');
    } finally {
      await api.close();
    }
  });
});
