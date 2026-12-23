import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import type {AddressInfo} from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {describe, test} from 'node:test';
import {createApp} from '../../app.ts';
import type {Role} from '../../config.ts';
import {createJobsModule, createJobStore} from '../../jobs.ts';
import type {ActionRunner} from './actions.ts';
import {formatFreed} from './actions.ts';
import {createHistorySampler} from './history.ts';
import {createSystemModule} from './index.ts';

const roles = new Map<string, Role>([
  ['owner@b.test', 'superuser'],
  ['admin@b.test', 'admin'],
]);

const start = async (run: ActionRunner, extra: {freeBytes?: () => Promise<number>} = {}) => {
  const jobs = createJobStore(null);
  const sampler = createHistorySampler({read: async () => ({cpu: 12, temp: 50.5})});
  const app = createApp({
    verifier: async (token) =>
      token === 'owner' || token === 'admin' ? {id: token, email: `${token}@b.test`} : null,
    gateway: {signIn: async () => null, refresh: async () => null, signOut: async () => {}},
    roles,
    modules: [
      createSystemModule({
        jobs,
        sampler,
        actions: {run, rebootDelayMs: 0, rebootWaitMs: 30, ...extra},
      }),
      createJobsModule(jobs),
    ],
    staticDir: null,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = (method: string, url: string, token = 'owner') =>
    fetch(`${base}${url}`, {method, headers: {authorization: `Bearer ${token}`}});
  const waitJob = async (id: string) => {
    for (let i = 0; i < 100; i++) {
      const job = await (await call('GET', `/jobs/${id}`)).json();
      if (job.status === 'done' || job.status === 'failed') return job;
      await sleep(10);
    }
    throw new Error('задача не завершилась');
  };
  return {call, waitJob, close: () => new Promise((resolve) => server.close(resolve))};
};

describe('действия «Системы»', () => {
  test('администратору действия запрещены, команды не запускаются', async () => {
    const calls: string[] = [];
    const api = await start(async (command, args) => {
      calls.push([command, ...args].join(' '));
    });
    try {
      for (const action of ['reboot', 'update', 'clean-disk']) {
        const res = await api.call('POST', `/system/${action}`, 'admin');
        assert.equal(res.status, 403, action);
        assert.equal((await res.json()).error.code, 'FORBIDDEN');
      }
      assert.equal((await api.call('POST', '/system/reboot', 'nobody')).status, 401);
      assert.deepEqual(calls, []);
      // Читать состояние администратор может.
      assert.equal((await api.call('GET', '/system/history', 'admin')).status, 200);
    } finally {
      await api.close();
    }
  });

  test('обновление: команды по порядку, задача завершается', async () => {
    const calls: string[] = [];
    const api = await start(async (command, args) => {
      calls.push([command, ...args].join(' '));
    });
    try {
      const res = await api.call('POST', '/system/update');
      assert.equal(res.status, 202);
      const {jobId} = await res.json();
      const job = await api.waitJob(jobId);
      assert.equal(job.status, 'done');
      assert.equal(job.message, 'Пакеты системы обновлены.');
      assert.ok(job.finishedAt);
      assert.deepEqual(calls, [
        'sudo -n apt-get update',
        'sudo -n env DEBIAN_FRONTEND=noninteractive apt-get -y -o Dpkg::Options::=--force-confold upgrade',
      ]);
    } finally {
      await api.close();
    }
  });

  test('очистка считает освобождённое место и не трогает образы с именами', async () => {
    const calls: string[] = [];
    let free = 10 * 1024 ** 3;
    const api = await start(
      async (command, args) => {
        calls.push([command, ...args].join(' '));
        free += 256 * 1024 ** 2;
      },
      {freeBytes: async () => free}
    );
    try {
      const {jobId} = await (await api.call('POST', '/system/clean-disk')).json();
      const job = await api.waitJob(jobId);
      assert.equal(job.message, 'Очистка завершена. Освобождено 1.0 ГБ.');
      assert.deepEqual(calls, [
        'sudo -n apt-get clean',
        'sudo -n journalctl --vacuum-time=14d',
        'docker image prune --force',
        'docker builder prune --force',
      ]);
      assert.ok(!calls.some((call) => call.includes('--all') || call.includes('volume')));
    } finally {
      await api.close();
    }
  });

  test('сбой команды: задача провалена, подробности наружу не уходят', async () => {
    const api = await start(async () => {
      throw new Error('E: Could not get lock /var/lib/dpkg/lock-frontend');
    });
    try {
      const {jobId} = await (await api.call('POST', '/system/update')).json();
      const job = await api.waitJob(jobId);
      assert.equal(job.status, 'failed');
      assert.ok(!job.message.includes('dpkg'));
    } finally {
      await api.close();
    }
  });

  test('вторая задача не запускается, пока идёт первая', async () => {
    let release: () => void = () => {};
    const api = await start(() => new Promise<void>((resolve) => (release = resolve)));
    try {
      const first = await api.call('POST', '/system/update');
      assert.equal(first.status, 202);
      const second = await api.call('POST', '/system/clean-disk');
      assert.equal(second.status, 409);
      release();
    } finally {
      await api.close();
    }
  });

  test('перезагрузка, которая не состоялась, отмечается ошибкой', async () => {
    const calls: string[] = [];
    const api = await start(async (command, args) => {
      calls.push([command, ...args].join(' '));
    });
    try {
      const {jobId} = await (await api.call('POST', '/system/reboot')).json();
      const job = await api.waitJob(jobId);
      assert.deepEqual(calls, ['sudo -n systemctl reboot']);
      assert.equal(job.status, 'failed');
    } finally {
      await api.close();
    }
  });

  test('неизвестная задача — 404', async () => {
    const api = await start(async () => {});
    try {
      assert.equal((await api.call('GET', '/jobs/nope')).status, 404);
    } finally {
      await api.close();
    }
  });

  test('объём освобождённого места', () => {
    assert.equal(formatFreed(-5), '0 МБ');
    assert.equal(formatFreed(300 * 1024 ** 2), '300 МБ');
    assert.equal(formatFreed(2.5 * 1024 ** 3), '2.5 ГБ');
  });
});

describe('задачи после перезапуска сервера', () => {
  test('перезагрузка считается выполненной, остальное — с неизвестным итогом', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'pi-control-jobs-'));
    const file = path.join(dir, 'nested', 'jobs.json');
    try {
      const first = createJobStore(file);
      const job = first.start('update', 'идёт', () => new Promise(() => {}));
      assert.ok(job);
      const saved = JSON.parse(await readFile(file, 'utf8'));
      assert.equal(saved[0].status, 'running');

      // Тот же файл читает «новый» сервер после перезапуска.
      assert.equal(createJobStore(file).get(job.id)?.status, 'failed');

      await writeFile(
        file,
        JSON.stringify([{id: 'r1', kind: 'reboot', status: 'running', message: 'x', startedAt: 'a', finishedAt: null}])
      );
      const afterReboot = createJobStore(file).get('r1');
      assert.equal(afterReboot?.status, 'done');
      assert.match(afterReboot?.message ?? '', /снова в сети/);

      await writeFile(file, 'не json');
      assert.equal(createJobStore(file).get('r1'), null);
    } finally {
      await rm(dir, {recursive: true, force: true});
    }
  });
});

describe('история нагрузки', () => {
  test('копит точки и держит только последние', async () => {
    let value = 0;
    const sampler = createHistorySampler({
      read: async () => {
        value++;
        if (value === 3) throw new Error('датчик недоступен');
        return {cpu: value, temp: null};
      },
      intervalMs: 5,
      size: 3,
      now: () => new Date(2026, 11, 24, 9, 5),
    });
    assert.deepEqual(sampler.points(), []);
    sampler.start();
    sampler.start();
    await sleep(60);
    const points = sampler.points();
    assert.equal(points.length, 3);
    assert.deepEqual(points[0], {time: '09:05', cpu: points[0].cpu, temp: null});
    assert.ok((points[2].cpu as number) > (points[0].cpu as number));
  });
});
