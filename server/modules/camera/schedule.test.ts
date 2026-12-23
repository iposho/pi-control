import assert from 'node:assert/strict';
import {mkdtemp, readdir, rm, utimes, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {describe, test} from 'node:test';
import {loadConfig} from '../../config.ts';
import {createSnapshotScheduler, pruneSnapshots} from './schedule.ts';

const MIN = 60_000;
const NOW = Date.parse('2026-12-24T10:00:00Z');

async function withDir(run: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pi-control-schedule-'));
  try {
    await run(dir);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
}

async function addSnapshot(dir: string, name: string, ageMs: number) {
  const file = path.join(dir, name);
  await writeFile(file, 'JPEG');
  const when = new Date(NOW - ageMs);
  await utimes(file, when, when);
}

describe('расписание снимков', () => {
  const scheduler = (dir: string, capture: () => Promise<unknown>, clock = {now: NOW}) =>
    createSnapshotScheduler({
      snapshotsDir: dir,
      intervalMs: 15 * MIN,
      capture,
      now: () => clock.now,
    });

  test('пока кто-то другой снимает вовремя, камера не трогается', () =>
    withDir(async (dir) => {
      let captures = 0;
      const s = scheduler(dir, async () => void captures++);
      // Бот снимает раз в 15 минут: его кадр всегда моложе 15 минут + запас.
      await addSnapshot(dir, 'snapshot_20261224_134400.jpg', 16 * MIN);
      assert.equal(await s.tick(), 'fresh');
      assert.equal(captures, 0);
    }));

  test('снимок устарел или его нет — сервер снимает сам', () =>
    withDir(async (dir) => {
      let captures = 0;
      const s = scheduler(dir, async () => void captures++);
      assert.equal(await s.tick(), 'captured');
      await addSnapshot(dir, 'snapshot_20261224_134000.jpg', 18 * MIN);
      assert.equal(await s.tick(), 'captured');
      assert.equal(captures, 2);
    }));

  test('после сбоя камеры — пауза, потом новая попытка', () =>
    withDir(async (dir) => {
      const clock = {now: NOW};
      let attempts = 0;
      const s = scheduler(
        dir,
        async () => {
          attempts++;
          throw new Error('/dev/video0: No such device');
        },
        clock
      );
      assert.equal(await s.tick(), 'failed');
      clock.now += 1 * MIN;
      assert.equal(await s.tick(), 'waiting');
      assert.equal(attempts, 1);
      clock.now += 5 * MIN;
      assert.equal(await s.tick(), 'failed');
      assert.equal(attempts, 2);
    }));

  test('проверки не накладываются друг на друга', () =>
    withDir(async (dir) => {
      let release: () => void = () => {};
      const s = scheduler(dir, () => new Promise<void>((resolve) => (release = resolve)));
      const first = s.tick();
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(await s.tick(), 'waiting');
      release();
      assert.equal(await first, 'captured');
    }));
});

describe('хранение снимков', () => {
  test('остаются самые свежие, чужие файлы не удаляются', () =>
    withDir(async (dir) => {
      for (const hour of ['08', '09', '10', '11']) {
        await writeFile(path.join(dir, `snapshot_20261224_${hour}0000.jpg`), 'x');
      }
      await writeFile(path.join(dir, 'отпуск.jpg'), 'личное фото');
      await writeFile(path.join(dir, 'snapshot_notes.txt'), 'заметки');

      const removed = await pruneSnapshots(dir, 2);
      assert.deepEqual(removed.sort(), ['snapshot_20261224_080000.jpg', 'snapshot_20261224_090000.jpg']);
      assert.deepEqual((await readdir(dir)).sort(), [
        'snapshot_20261224_100000.jpg',
        'snapshot_20261224_110000.jpg',
        'snapshot_notes.txt',
        'отпуск.jpg',
      ]);
      assert.deepEqual(await pruneSnapshots(dir, 0), []);
      assert.deepEqual(await pruneSnapshots(path.join(dir, 'нет'), 2), []);
    }));
});

describe('настройки расписания', () => {
  const base = {SUPABASE_URL: 'http://x', SUPABASE_ANON_KEY: 'k', SUPERUSER_EMAILS: 'a@b.test'};
  test('значения по умолчанию и проверка', () => {
    assert.equal(loadConfig(base).camera.scheduleMinutes, 15);
    assert.equal(loadConfig(base).camera.keepSnapshots, 10);
    assert.equal(loadConfig({...base, CAMERA_SCHEDULE_MINUTES: '0'}).camera.scheduleMinutes, 0);
    assert.throws(() => loadConfig({...base, CAMERA_SCHEDULE_MINUTES: '-5'}));
    assert.throws(() => loadConfig({...base, CAMERA_KEEP_SNAPSHOTS: '0'}));
    assert.throws(() => loadConfig({...base, CAMERA_KEEP_SNAPSHOTS: 'много'}));
  });
});
