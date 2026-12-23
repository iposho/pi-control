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
