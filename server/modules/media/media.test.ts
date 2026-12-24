import assert from 'node:assert/strict';
import type {AddressInfo} from 'node:net';
import {describe, test} from 'node:test';
import {createApp} from '../../app.ts';
import {createLastTrackStore, createMediaModule} from './index.ts';
import {MediaError, parseMixer, parsePlayback} from './player.ts';
import type {CommandRunner} from './player.ts';
import {formatLogLine, LOG_LINES, parsePlayerLog, redact} from './log.ts';

const LOADING =
  'Dec 23 17:38:09 pi librespot[1]: [2026-12-23T13:38:09Z INFO  librespot_playback::player] Loading <Masters of the Universe> from <Juno Reactor> with Spotify URI <spotify:track:2uf2VzI3JYp>';
const INACTIVE =
  'Dec 23 17:42:10 pi librespot[1]: [2026-12-23T13:42:10Z INFO  librespot_connect::spirc] device became inactive';

describe('разбор состояния плеера', () => {
  test('последняя отметка решает, играет ли музыка', () => {
    assert.deepEqual(parsePlayback(`${INACTIVE}\n${LOADING}\nшум`), {
      isPlaying: true,
      track: {title: 'Masters of the Universe', artist: 'Juno Reactor', album: null, coverUrl: null},
      trackId: '2uf2VzI3JYp',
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

describe('журнал плеера', () => {
  const line = (time: string, text: string) =>
    `2026-12-24T${time}+0400 pi librespot[1234]: [2026-12-24T09:00:00Z ${text}`;

  test('строка укорачивается до даты, времени и текста', () => {
    assert.equal(
      formatLogLine(line('13:47:25', 'INFO librespot_playback::player] Loading <Song> from <Artist> with Spotify URI <spotify:track:2uf2VzI3JYp>')),
      '24.12 13:47:25 Loading <Song> from <Artist> with Spotify URI <spotify:track:2uf2VzI3JYp>'
    );
    assert.equal(
      formatLogLine(line('13:47:26', 'WARN librespot_connect::state] couldn\'t load context info')),
      "24.12 13:47:26 WARN couldn't load context info"
    );
    assert.equal(
      formatLogLine('2026-12-24T13:00:00+0400 pi systemd[1]: Started raspotify.service.'),
      '24.12 13:00:00 Started raspotify.service.'
    );
    assert.equal(formatLogLine('  что-то без времени '), 'что-то без времени');
  });

  test('ключи и имя учётной записи вырезаются', () => {
    const secret = 'A1b2C3d4E5f6A1b2C3d4E5f6A1b2C3d4E5f6';
    const cases = [
      `Authenticated as 'someaccount123' !`,
      `request failed: Authorization: Bearer abc.DEF-123_xyz`,
      `login with username=listener password="p@ss word" ok`,
      `token: ${secret}`,
      `GET https://api.example.test/v1/me?access_token=shortone&x=1 failed`,
      `cached credentials blob ${secret}`,
    ];
    for (const text of cases) {
      const clean = redact(text);
      for (const leak of ['someaccount123', 'abc.DEF-123_xyz', 'listener', 'p@ss', secret, 'shortone']) {
        assert.ok(!clean.includes(leak), `${leak} осталось в «${clean}»`);
      }
    }
    assert.equal(redact(`Authenticated as 'someaccount123' !`), `Authenticated as '…' !`);
    assert.equal(redact('GET https://api.example.test/v1/me?access_token=x failed'), 'GET https://api.example.test/v1/me?… failed');
    // Обычные строки и короткий номер трека остаются как есть.
    const plain = 'Loading <Song> from <Artist> with Spotify URI <spotify:track:2uf2VzI3JYpAbCdEfGhIjK>';
    assert.equal(redact(plain), plain);
  });

  test('служебные строки journalctl отбрасываются, остаются последние', () => {
    assert.deepEqual(parsePlayerLog('-- No entries --\n'), []);
    const many = Array.from({length: LOG_LINES + 5}, (_, index) => `строка ${index}`).join('\n');
    const parsed = parsePlayerLog(`-- Boot 0123 --\n${many}\n\n`);
    assert.equal(parsed.length, LOG_LINES);
    assert.equal(parsed.at(-1), `строка ${LOG_LINES + 4}`);
  });
});

describe('последний игравший трек', () => {
  const track = {title: 'Masters of the Universe', artist: 'Juno Reactor', album: null, coverUrl: null};

  test('запоминается вместе со временем и переживает перезапуск', async () => {
    const {mkdtempSync, rmSync} = await import('node:fs');
    const os = await import('node:os');
    const nodePath = await import('node:path');
    const dir = mkdtempSync(nodePath.join(os.tmpdir(), 'pi-control-media-'));
    try {
      const file = nodePath.join(dir, 'nested', 'last.json');
      const store = createLastTrackStore(file);
      assert.equal(store.get(), null);
      store.remember(track, new Date('2026-12-24T10:00:00Z'));
      assert.deepEqual(store.get(), {...track, playedAt: '2026-12-24T10:00:00.000Z'});
      assert.deepEqual(createLastTrackStore(file).get(), {...track, playedAt: '2026-12-24T10:00:00.000Z'});
    } finally {
      rmSync(dir, {recursive: true, force: true});
    }
  });

  test('без файла помнит до перезапуска; испорченный файл не мешает', () => {
    const store = createLastTrackStore(null);
    store.remember(track, new Date('2026-12-24T10:00:00Z'));
    assert.equal(store.get()?.title, track.title);
    assert.equal(createLastTrackStore('/nonexistent/last.json').get(), null);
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

  test('журнал плеера: фиксированная команда, без ключей, сбой — понятная ошибка', async () => {
    const calls: string[][] = [];
    let ok = true;
    const run: CommandRunner = async (command, args) => {
      calls.push([command, ...args]);
      return {
        stdout:
          "2026-12-24T13:47:22+0400 pi librespot[1]: [2026-12-24T09:47:22Z INFO librespot_core::session] Authenticated as 'someaccount123' !\n" +
          '2026-12-24T13:47:23+0400 pi librespot[1]: [2026-12-24T09:47:23Z INFO librespot_connect::spirc] device became inactive\n',
        ok,
      };
    };
    const api = await start(run);
    try {
      assert.equal((await api.call('GET', '/log', undefined, 'bad')).status, 401);
      const res = await api.call('GET', '/log?unit=ssh&lines=100000');
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), {
        lines: ["24.12 13:47:22 Authenticated as '…' !", '24.12 13:47:23 device became inactive'],
      });
      // Из запроса в команду ничего не попадает.
      assert.deepEqual(calls, [['journalctl', '-u', 'raspotify', '-n', '50', '--no-pager', '-o', 'short-iso']]);

      ok = false;
      const failed = await api.call('GET', '/log');
      assert.equal(failed.status, 502);
      assert.match((await failed.json()).error.message, /^Журнал плеера не прочитался\. /);
    } finally {
      await api.close();
    }
  });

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
        // Пока трек играет, «последний игравший» не нужен.
        lastTrack: null,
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

describe('обложка трека', () => {
  test('берётся только с серверов Spotify и запоминается', async () => {
    const {createSpotifyCoverFinder, readMediaState} = await import('./player.ts');
    const asked: string[] = [];
    const answers: Record<string, unknown> = {
      good: {thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/abc'},
      evil: {thumbnail_url: 'https://evil.test/x.jpg'},
    };
    const find = createSpotifyCoverFinder((async (input: string | URL | Request) => {
      const url = String(input);
      asked.push(url);
      const id = url.split('track:')[1];
      return id in answers ? Response.json(answers[id]) : new Response('', {status: 404});
    }) as typeof fetch);
    assert.equal(await find('good'), 'https://image-cdn-ak.spotifycdn.com/image/abc');
    assert.equal(await find('good'), 'https://image-cdn-ak.spotifycdn.com/image/abc');
    assert.equal(await find('evil'), null);
    assert.equal(await find('none'), null);
    assert.equal(asked.length, 3);
    assert.equal(asked[0], 'https://open.spotify.com/oembed?url=spotify:track:good');

    const state = await readMediaState(async (command) => {
      if (command === 'systemctl') return {ok: true, stdout: 'active\n'};
      if (command === 'journalctl') {
        return {ok: true, stdout: 'x Loading <Song> from <Band> with Spotify URI <spotify:track:good>\n'};
      }
      return {ok: true, stdout: "  Mono: Playback 70 [70%] [on]\n"};
    }, find);
    assert.equal(state.track?.coverUrl, 'https://image-cdn-ak.spotifycdn.com/image/abc');
    assert.ok(!('trackId' in state));
  });
});

describe('ключ Spotify', () => {
  const ID = 'a'.repeat(32);
  const SECRET = 'b'.repeat(32);

  test('проверка, сохранение, альбом и обложка; секрет наружу не возвращается', async () => {
    const {createMediaModule: make} = await import('./index.ts');
    const {createSpotifyClient, createSpotifyKeyStore} = await import('./spotify.ts');
    const {createApp} = await import('../../app.ts');
    const store = createSpotifyKeyStore(null);
    const calls: string[] = [];
    const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('/api/token')) {
        const auth = new Headers(init?.headers).get('authorization') ?? '';
        const good = auth === `Basic ${Buffer.from(`${ID}:${SECRET}`).toString('base64')}`;
        return good
          ? Response.json({access_token: 'TOKEN', expires_in: 3600})
          : Response.json({error: 'invalid_client'}, {status: 400});
      }
      return Response.json({album: {name: 'Bible of Dreams', images: [{url: 'https://i.scdn.co/image/x'}]}});
    }) as typeof fetch;

    const app = createApp({
      verifier: async (token) =>
        token === 'owner' || token === 'admin' ? {id: token, email: `${token}@b.test`} : null,
      gateway: {signIn: async () => null, refresh: async () => null, signOut: async () => {}},
      roles: new Map([
        ['owner@b.test', 'superuser' as const],
        ['admin@b.test', 'admin' as const],
      ]),
      modules: [
        make(
          async (command) => {
            if (command === 'systemctl') return {ok: true, stdout: 'active\n'};
            if (command === 'journalctl') return {ok: true, stdout: `${LOADING}\n`};
            return {ok: true, stdout: '  Mono: Playback 70 [70%] [on]\n'};
          },
          undefined,
          {store, client: createSpotifyClient(store, fakeFetch)}
        ),
      ],
      staticDir: null,
    });
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/media`;
    const call = (method: string, url: string, body?: unknown, token = 'owner') =>
      fetch(`${base}${url}`, {
        method,
        headers: {authorization: `Bearer ${token}`, 'content-type': 'application/json'},
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    try {
      assert.deepEqual(await (await call('GET', '/spotify', undefined, 'admin')).json(), {
        configured: false,
        clientIdHint: null,
        canEdit: false,
      });
      assert.equal((await call('PUT', '/spotify', {clientId: ID, clientSecret: SECRET}, 'admin')).status, 403);
      assert.equal((await call('PUT', '/spotify', {clientId: 'короткий', clientSecret: SECRET})).status, 400);
      const rejected = await call('PUT', '/spotify', {clientId: ID, clientSecret: 'c'.repeat(32)});
      assert.equal(rejected.status, 400);
      assert.match((await rejected.json()).error.message, /не принял ключи/);
      assert.equal(store.get(), null, 'непринятые ключи не сохраняются');
      assert.equal((await call('POST', '/spotify/test')).status, 400);

      const saved = await call('PUT', '/spotify', {clientId: ID, clientSecret: SECRET});
      const savedText = await saved.text();
      assert.equal(saved.status, 200);
      assert.ok(!savedText.includes(SECRET) && !savedText.includes(ID));
      assert.equal(JSON.parse(savedText).clientIdHint, '…aaaa');
      assert.equal((await call('POST', '/spotify/test')).status, 200);

      const state = await (await call('GET', '/state')).json();
      assert.deepEqual(state.track, {
        title: 'Masters of the Universe',
        artist: 'Juno Reactor',
        album: 'Bible of Dreams',
        coverUrl: 'https://i.scdn.co/image/x',
      });
      assert.ok(calls.at(-1)?.endsWith('/v1/tracks/2uf2VzI3JYp'));

      assert.equal((await call('DELETE', '/spotify')).status, 200);
      assert.equal(store.get(), null);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
