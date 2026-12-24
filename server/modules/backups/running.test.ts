import assert from 'node:assert/strict';
import {describe, test} from 'node:test';
import {createJobStore, listRunning} from '../../jobs.ts';
import {backupProcessPattern, findScheduledBackup} from './running.ts';

describe('идущие задачи', () => {
  const now = new Date('2026-12-24T08:10:00Z');

  test('копия по расписанию находится по процессу скрипта', async () => {
    const tasks = await findScheduledBackup(
      '/home/u/bin/backup',
      async (command) => (command === 'pgrep' ? '4242\n' : ' 600\n'),
      now
    );
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0].source, 'schedule');
    assert.equal(tasks[0].startedAt, '2026-12-24T08:00:00.000Z');
    assert.deepEqual(await findScheduledBackup('/home/u/bin/backup', async () => null, now), []);
  });

  test('шаблон не цепляет backup-verify', () => {
    const pattern = new RegExp(backupProcessPattern('/home/u/bin/backup'));
    assert.ok(pattern.test('/bin/bash /home/u/bin/backup'));
    assert.ok(pattern.test('bash /home/u/bin/backup --now'));
    assert.ok(!pattern.test('/bin/bash /home/u/bin/backup-verify'));
    assert.ok(!pattern.test('nano /home/u/bin/backup'));
  });

  test('копия из приложения не показывается второй раз как копия по расписанию', async () => {
    const store = createJobStore(null);
    const outside = async () => await findScheduledBackup('/b', async (c) => (c === 'pgrep' ? '7' : '5'), now);
    assert.equal((await listRunning(store, outside)).length, 1);

    let finish = () => {};
    store.start('backup', 'Запускаю...', () => new Promise((resolve) => (finish = () => resolve('ок'))));
    const running = await listRunning(store, outside);
    assert.deepEqual(running.map((task) => task.source), ['app']);
    finish();

    // Сбой поиска не ломает ответ.
    assert.deepEqual(await listRunning(createJobStore(null), async () => Promise.reject(new Error('x'))), []);
  });
});
