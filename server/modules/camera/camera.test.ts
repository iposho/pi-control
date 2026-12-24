import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readdir, rm, utimes, writeFile} from 'node:fs/promises';
import type {AddressInfo} from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {after, before, describe, test} from 'node:test';
import {createApp} from '../../app.ts';
import {createCameraModule} from './index.ts';
import {CameraError, findLatestSnapshot, isSnapshotName, snapshotName} from './snapshots.ts';
import type {SnapshotRunner} from './snapshots.ts';
import type {CameraStream} from './stream.ts';
import {clipName, isClipName, listClips, pruneClips, recordClip} from './video.ts';
import type {VideoRecorder} from './video.ts';

describe('камера', () => {
  let dir = '';
  let base = '';
  let close: () => Promise<unknown>;
  let runner: SnapshotRunner;
  let runs = 0;

  // Подставной скрипт: пишет «кадр» в папку, которую ему передали.
  const okRunner: SnapshotRunner = async (_command, args) => {
    runs++;
    const outputDir = path.join(args[args.indexOf('--output-dir') + 1], '2026');
    await mkdir(outputDir, {recursive: true});
    await writeFile(path.join(outputDir, '.кадр.jpg.partial'), 'x');
    await writeFile(path.join(outputDir, 'кадр.jpg'), 'JPEGDATA');
  };

  before(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'pi-control-camera-test-'));
    runner = okRunner;
    const app = createApp({
      verifier: async (token) => (token === 'ok' ? {id: 'u', email: 'a@b.test'} : null),
      gateway: {signIn: async () => null, refresh: async () => null, signOut: async () => {}},
      roles: new Map([['a@b.test', 'admin' as const]]),
      modules: [
        createCameraModule(
          {snapshotsDir: path.join(dir, 'snapshots'), snapshotCommand: '/bin/false'},
          (command, args) => runner(command, args)
        ),
      ],
      staticDir: null,
    });
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/camera`;
    close = () => new Promise((resolve) => server.close(resolve));
  });

  after(async () => {
    await close();
    await rm(dir, {recursive: true, force: true});
  });

  const call = (method: string, url: string, token = 'ok') =>
    fetch(`${base}${url}`, {method, headers: {authorization: `Bearer ${token}`}});

  test('без снимков состояние пустое', async () => {
    const state = await (await call('GET', '/state')).json();
    assert.equal(state.snapshotUrl, null);
    assert.equal(state.capturedAt, null);
    assert.equal(state.isStreaming, false);
  });

  test('снимок сохраняется, появляется в состоянии и отдаётся только после входа', async () => {
    const res = await call('POST', '/snapshot');
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.match(body.message, /^Снимок сохранён \(\d{2}:\d{2}\)$/);

    const files = await readdir(path.join(dir, 'snapshots'));
    assert.equal(files.length, 1);
    assert.ok(isSnapshotName(files[0]));

    const state = await (await call('GET', '/state')).json();
    assert.equal(state.snapshotUrl, `/api/v1/camera/snapshots/${files[0]}`);
    assert.ok(!Number.isNaN(Date.parse(state.capturedAt)));

    const image = await call('GET', `/snapshots/${files[0]}`);
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('content-type'), 'image/jpeg');
    assert.equal(await image.text(), 'JPEGDATA');

    assert.equal((await call('GET', `/snapshots/${files[0]}`, 'bad')).status, 401);
    assert.equal((await call('POST', '/snapshot', 'bad')).status, 401);
  });

  test('чужие имена файлов не отдаются', async () => {
    await writeFile(path.join(dir, 'secret.txt'), 'секрет');
    for (const name of ['..%2Fsecret.txt', 'secret.txt', 'snapshot_1.jpg', '%2e%2e%2f%2e%2e%2fetc%2fpasswd']) {
      assert.equal((await call('GET', `/snapshots/${name}`)).status, 404, name);
    }
    assert.equal((await call('GET', '/snapshots/snapshot_20200101_000000.jpg')).status, 404);
  });

  test('одновременные запросы делают один кадр', async () => {
    runs = 0;
    runner = async (command, args) => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      await okRunner(command, args);
    };
    const results = await Promise.all([call('POST', '/snapshot'), call('POST', '/snapshot')]);
    assert.deepEqual(results.map((res) => res.status), [200, 200]);
    assert.equal(runs, 1);
    runner = okRunner;
  });

  test('камера не ответила — 502 без подробностей', async () => {
    runner = async () => {
      throw new CameraError('/dev/video0: Device or resource busy');
    };
    const failed = await call('POST', '/snapshot');
    assert.equal(failed.status, 502);
    assert.deepEqual(await failed.json(), {error: {code: 'SERVER', message: 'Камера не ответила'}});

    runner = async () => {};
    assert.equal((await call('POST', '/snapshot')).status, 502);
    runner = okRunner;
  });
});

describe('файлы снимков', () => {
  test('имя по дате и самый свежий непустой файл', async () => {
    const name = snapshotName(new Date(2026, 11, 24, 0, 6, 23));
    assert.equal(name, 'snapshot_20261224_000623.jpg');
    assert.equal(isSnapshotName(name), true);
    assert.equal(isSnapshotName('snapshot_20261224_000623.jpg/../x'), false);

    const dir = await mkdtemp(path.join(os.tmpdir(), 'pi-control-camera-test-'));
    try {
      assert.equal(await findLatestSnapshot(path.join(dir, 'нет')), null);
      await writeFile(path.join(dir, 'snapshot_20261223_100000.jpg'), 'старый');
      await writeFile(path.join(dir, 'snapshot_20261224_100000.jpg'), '');
      await writeFile(path.join(dir, 'заметка.jpg'), 'чужой');
      const when = new Date('2026-12-23T06:00:00Z');
      await utimes(path.join(dir, 'snapshot_20261223_100000.jpg'), when, when);
      const latest = await findLatestSnapshot(dir);
      assert.equal(latest?.name, 'snapshot_20261223_100000.jpg');
      assert.equal(latest?.capturedAt.toISOString(), when.toISOString());
    } finally {
      await rm(dir, {recursive: true, force: true});
    }
  });
});

describe('видео с камеры', () => {
  const start = async (options: {clips: boolean; record: VideoRecorder; stream?: CameraStream}) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'pi-control-video-test-'));
    const clipsDir = path.join(dir, 'clips');
    let snapshotGate: Promise<void> = Promise.resolve();
    const app = createApp({
      verifier: async (token) => (token === 'ok' ? {id: 'u', email: 'a@b.test'} : null),
      gateway: {signIn: async () => null, refresh: async () => null, signOut: async () => {}},
      roles: new Map([['a@b.test', 'admin' as const]]),
      modules: [
        createCameraModule(
          {
            snapshotsDir: path.join(dir, 'snapshots'),
            snapshotCommand: '/bin/false',
            ...(options.clips ? {clipsDir, videoDevice: '/dev/null'} : {}),
          },
          async (_command, args) => {
            await snapshotGate;
            const out = args[args.indexOf('--output-dir') + 1];
            await writeFile(path.join(out, 'кадр.jpg'), 'JPEGDATA');
          },
          options.stream,
          options.record
        ),
      ],
      staticDir: null,
    });
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/camera`;
    return {
      clipsDir,
      holdSnapshot: (gate: Promise<void>) => {
        snapshotGate = gate;
      },
      call: (method: string, url: string, body?: unknown, headers: Record<string, string> = {}, token = 'ok') =>
        fetch(`${base}${url}`, {
          method,
          headers: {authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers},
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
      close: async () => {
        await new Promise((resolve) => server.close(resolve));
        await rm(dir, {recursive: true, force: true});
      },
    };
  };

  /** Опрашивает список, пока запись не закончится. */
  const settle = async (api: Awaited<ReturnType<typeof start>>) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      const videos = await (await api.call('GET', '/videos')).json();
      if (!videos.recording) return videos;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('запись не закончилась');
  };

  test('имена записей, список и чистка старых', async () => {
    const name = clipName(new Date(2026, 11, 24, 13, 5, 9), 10);
    assert.equal(name, 'clip_20261224_130509_10s.mp4');
    assert.equal(isClipName(name), true);
    assert.equal(isClipName(`${name}/../x`), false);
    assert.equal(isClipName('clip_20261224_130509_10s.mp4.partial'), false);

    const dir = await mkdtemp(path.join(os.tmpdir(), 'pi-control-video-test-'));
    try {
      assert.deepEqual(await listClips(path.join(dir, 'нет')), []);
      await writeFile(path.join(dir, 'clip_20261223_100000_5s.mp4'), 'старое');
      await writeFile(path.join(dir, name), 'новое!');
      await writeFile(path.join(dir, 'clip_20261224_140000_30s.mp4'), '');
      await writeFile(path.join(dir, 'заметка.mp4'), 'чужой');
      assert.deepEqual(await listClips(dir), [
        {name, sizeBytes: 11, recordedAt: new Date(2026, 11, 24, 13, 5, 9).toISOString(), seconds: 10},
        {
          name: 'clip_20261223_100000_5s.mp4',
          sizeBytes: 12,
          recordedAt: new Date(2026, 11, 23, 10, 0, 0).toISOString(),
          seconds: 5,
        },
      ]);
      assert.deepEqual(await pruneClips(dir, 2), ['clip_20261223_100000_5s.mp4']);
      assert.deepEqual((await readdir(dir)).sort(), ['clip_20261224_130509_10s.mp4', 'clip_20261224_140000_30s.mp4', 'заметка.mp4'].sort());
    } finally {
      await rm(dir, {recursive: true, force: true});
    }
  });

  test('запись пишется во временный файл, а хранится не больше положенного', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'pi-control-video-test-'));
    try {
      const seen: string[] = [];
      let tick = 0;
      const record: VideoRecorder = async (_device, _seconds, outFile) => {
        seen.push(path.basename(outFile));
        await writeFile(outFile, 'MP4');
      };
      for (let index = 0; index < 4; index++) {
        await recordClip({dir, device: '/dev/null', seconds: 5, keep: 3}, record, () => new Date(2026, 11, 24, 10, 0, tick++));
      }
      assert.ok(seen.every((name) => name.startsWith('.clip_') && name.endsWith('.partial')));
      assert.deepEqual((await readdir(dir)).sort(), [
        'clip_20261224_100001_5s.mp4',
        'clip_20261224_100002_5s.mp4',
        'clip_20261224_100003_5s.mp4',
      ]);

      await assert.rejects(recordClip({dir, device: '/dev/null', seconds: 5}, async (_d, _s, out) => writeFile(out, '')), CameraError);
      await assert.rejects(recordClip({dir, device: '/dev/null', seconds: 5}, async () => {}), CameraError);
      assert.equal((await readdir(dir)).length, 3, 'неудачная запись следов не оставляет');
    } finally {
      await rm(dir, {recursive: true, force: true});
    }
  });

  test('запись, список, просмотр по частям и удаление', async () => {
    let release = () => {};
    const recorded: [string, number][] = [];
    const record: VideoRecorder = async (device, seconds, outFile) => {
      recorded.push([device, seconds]);
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      await writeFile(outFile, '0123456789');
    };
    const api = await start({clips: true, record});
    try {
      const empty = await (await api.call('GET', '/videos')).json();
      assert.deepEqual(empty, {available: true, durations: [5, 10, 30], keep: 10, recording: null, lastError: null, clips: []});

      assert.equal((await api.call('POST', '/video', {seconds: 10}, {}, 'bad')).status, 401);
      for (const seconds of [7, '10', 600, null]) {
        assert.equal((await api.call('POST', '/video', {seconds})).status, 400, String(seconds));
      }

      const started = await api.call('POST', '/video', {seconds: 10});
      assert.deepEqual(await started.json(), {ok: true, message: 'Запись началась: 10 секунд'});
      const busy = await (await api.call('GET', '/videos')).json();
      assert.equal(busy.recording.seconds, 10);
      assert.ok(busy.recording.elapsedMs >= 0);
      assert.deepEqual(busy.clips, [], 'недописанный файл не показывается');

      // Камера одна: пока идёт запись, остальное ждёт.
      assert.equal((await api.call('POST', '/video', {seconds: 5})).status, 409);
      assert.equal((await api.call('POST', '/snapshot')).status, 409);
      assert.equal((await api.call('POST', '/stream', {enabled: true})).status, 409);

      release();
      const done = await settle(api);
      assert.deepEqual(recorded, [['/dev/null', 10]]);
      assert.equal(done.lastError, null);
      assert.equal(done.clips.length, 1);
      const clip = done.clips[0];
      assert.ok(isClipName(clip.name));
      assert.deepEqual([clip.sizeBytes, clip.seconds], [10, 10]);

      const file = await api.call('GET', `/videos/${clip.name}`);
      assert.equal(file.status, 200);
      assert.equal(file.headers.get('content-type'), 'video/mp4');
      assert.equal(file.headers.get('accept-ranges'), 'bytes');
      assert.equal(await file.text(), '0123456789');
      const part = await api.call('GET', `/videos/${clip.name}`, undefined, {range: 'bytes=2-5'});
      assert.equal(part.status, 206);
      assert.equal(part.headers.get('content-range'), 'bytes 2-5/10');
      assert.equal(await part.text(), '2345');
      assert.equal((await api.call('GET', `/videos/${clip.name}`, undefined, {}, 'bad')).status, 401);

      await writeFile(path.join(api.clipsDir, 'secret.txt'), 'секрет');
      for (const name of ['..%2Fsecret.txt', 'secret.txt', 'clip_1.mp4', '%2e%2e%2f%2e%2e%2fetc%2fpasswd']) {
        assert.equal((await api.call('GET', `/videos/${name}`)).status, 404, name);
        assert.equal((await api.call('DELETE', `/videos/${name}`)).status, 404, name);
      }
      assert.deepEqual(await readdir(api.clipsDir), [clip.name, 'secret.txt'].sort());

      assert.equal((await api.call('DELETE', `/videos/${clip.name}`, undefined, {}, 'bad')).status, 401);
      assert.deepEqual(await (await api.call('DELETE', `/videos/${clip.name}`)).json(), {ok: true, message: 'Запись удалена'});
      assert.equal((await api.call('DELETE', `/videos/${clip.name}`)).status, 404);
      assert.deepEqual((await (await api.call('GET', '/videos')).json()).clips, []);
    } finally {
      release();
      await api.close();
    }
  });

  test('камера не ответила: ошибка без подробностей, следующая запись её стирает', async () => {
    let fail = true;
    const api = await start({
      clips: true,
      record: async (_device, _seconds, outFile) => {
        if (fail) throw new CameraError('/dev/video0: Device or resource busy');
        await writeFile(outFile, 'MP4');
      },
    });
    try {
      assert.equal((await api.call('POST', '/video', {seconds: 5})).status, 200);
      const failed = await settle(api);
      assert.match(failed.lastError, /^Видео не записалось: /);
      assert.ok(!failed.lastError.includes('/dev/video0'));
      assert.deepEqual(failed.clips, []);

      fail = false;
      await api.call('POST', '/video', {seconds: 5});
      const done = await settle(api);
      assert.equal(done.lastError, null);
      assert.equal(done.clips.length, 1);
    } finally {
      await api.close();
    }
  });

  test('трансляция и снимок занимают камеру; без папки записи нет', async () => {
    const stream: CameraStream = {isOn: () => true, setOn: () => {}, attach: () => () => {}};
    const streaming = await start({clips: true, record: async () => {}, stream});
    try {
      const res = await streaming.call('POST', '/video', {seconds: 5});
      assert.equal(res.status, 409);
      assert.match((await res.json()).error.message, /выключите трансляцию/);
    } finally {
      await streaming.close();
    }

    const snapping = await start({clips: true, record: async () => {}});
    try {
      let release = () => {};
      snapping.holdSnapshot(new Promise<void>((resolve) => {
        release = resolve;
      }));
      const snapshot = snapping.call('POST', '/snapshot');
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.equal((await snapping.call('POST', '/video', {seconds: 5})).status, 409);
      release();
      assert.equal((await snapshot).status, 200);
    } finally {
      await snapping.close();
    }

    const bare = await start({clips: false, record: async () => {}});
    try {
      assert.equal((await (await bare.call('GET', '/videos')).json()).available, false);
      assert.equal((await bare.call('POST', '/video', {seconds: 5})).status, 503);
      assert.equal((await bare.call('GET', '/videos/clip_20261224_130509_10s.mp4')).status, 404);
    } finally {
      await bare.close();
    }
  });
});
