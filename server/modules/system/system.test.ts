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
import {parseDd} from './benchmark.ts';
import {parseDf, parseDockerDf, parsePing, parseWifiSignal} from './resources.ts';
import {describePower, parseDisks, parseUsb, readInventory} from './inventory.ts';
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
  return {call, waitJob, url: (path: string) => `${base}${path}`, close: () => new Promise((resolve) => server.close(resolve))};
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

  test('варианты очистки: команды и подсчёт освобождённого места', async () => {
    const calls: string[] = [];
    let free = 10 * 1024 ** 3;
    const api = await start(
      async (command, args) => {
        calls.push([command, ...args].join(' '));
        free += 512 * 1024 ** 2;
      },
      {freeBytes: async () => free}
    );
    const clean = async (mode?: string) => {
      calls.length = 0;
      const res = await fetch(api.url('/system/clean-disk'), {
        method: 'POST',
        headers: {authorization: 'Bearer owner', 'content-type': 'application/json'},
        body: mode ? JSON.stringify({mode}) : undefined,
      });
      if (res.status !== 202) return {status: res.status, message: '', calls: [...calls]};
      const job = await api.waitJob((await res.json()).jobId);
      return {status: 202, message: job.message, calls: [...calls]};
    };
    try {
      const quick = await clean();
      assert.equal(quick.message, 'Очистка завершена. Освобождено 1.0 ГБ.');
      assert.deepEqual(quick.calls, ['sudo -n apt-get clean', 'sudo -n journalctl --vacuum-time=14d']);
      assert.deepEqual((await clean('docker')).calls, [
        'docker image prune --force',
        'docker builder prune --force',
      ]);
      const deep = await clean('deep');
      assert.deepEqual(deep.calls, [
        'sudo -n apt-get clean',
        'sudo -n env DEBIAN_FRONTEND=noninteractive apt-get -y autoremove',
        'sudo -n journalctl --vacuum-time=7d',
        'docker image prune --all --force',
        'docker builder prune --force',
      ]);
      // Тома и контейнеры не трогает ни один вариант.
      for (const result of [quick, deep]) {
        assert.ok(!result.calls.some((c) => /volume|system prune|container|rm /.test(c)));
      }
      assert.equal((await clean('everything')).status, 400);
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
  test('переживает перезапуск, устаревшие точки отбрасываются', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'pi-control-history-'));
    const file = path.join(dir, 'history.json');
    try {
      const clock = {now: new Date(2026, 11, 24, 9, 0).getTime()};
      const make = () =>
        createHistorySampler({
          read: async () => ({cpu: 10, temp: 50}),
          intervalMs: 5 * 60_000,
          size: 12,
          filePath: file,
          now: () => new Date(clock.now),
        });
      make().start();
      await sleep(30);
      clock.now += 10 * 60_000;
      const afterRestart = make();
      assert.deepEqual(afterRestart.points(), [{time: '09:00', cpu: 10, temp: 50}]);
      clock.now += 2 * 60 * 60_000;
      assert.deepEqual(make().points(), [], 'после долгого простоя история пустая');
    } finally {
      await rm(dir, {recursive: true, force: true});
    }
  });


  test('сутки и неделя — усреднённо, с днём недели в подписи', async () => {
    const clock = {now: new Date(2026, 11, 24, 9, 0).getTime()};
    const sampler = createHistorySampler({
      read: async () => ({cpu: 10, temp: null}),
      intervalMs: 60 * 60_000,
      size: 2,
      now: () => new Date(clock.now),
    });
    sampler.start();
    await sleep(20);
    assert.deepEqual(sampler.points('day'), [{time: '09:00', cpu: 10, temp: null}]);
    assert.deepEqual(sampler.points('week'), [{time: 'чт 09:00', cpu: 10, temp: null}]);
    clock.now += 2 * 24 * 60 * 60_000;
    assert.deepEqual(sampler.points('day'), [], 'позавчерашнее в сутки не попадает');
    assert.equal(sampler.points('week').length, 1);
  });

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

describe('оборудование и программы', () => {
  test('питание', () => {
    assert.equal(describePower('throttled=0x0'), 'В норме, просадок не было');
    assert.equal(describePower('throttled=0x50005'), 'Сейчас: низкое напряжение, процессор замедлен');
    assert.equal(describePower('throttled=0x50000'), 'С момента включения было: низкое напряжение, замедление процессора');
    assert.equal(describePower(null), null);
  });

  test('диски и USB', () => {
    assert.deepEqual(parseDisks('mmcblk0 119.4G \nzram0 3.8G \nsda 931.5G Samsung T7\n'), [
      'SD-карта, 119.4 ГБ',
      'Samsung T7, 931.5 ГБ',
    ]);
    assert.deepEqual(
      parseUsb(
        'Bus 002 Device 001: ID 1d6b:0003 Linux Foundation 3.0 root hub\n' +
          'Bus 001 Device 006: ID 1b3f:2008 Generalplus Technology Inc. USB Audio Device\n' +
          'Bus 001 Device 005: ID 214b:7250 Huasheng Electronics USB2.0 HUB\n'
      ),
      ['Generalplus Technology Inc. USB Audio Device']
    );
  });

  test('недоступные команды не ломают ответ', async () => {
    const sections = await readInventory(async () => null, '1.2.3');
    const programs = sections.find((section) => section.title === 'Программы');
    assert.ok(programs?.items.some((item) => item.label === 'Pi Control' && item.value === '1.2.3'));
    assert.ok(!sections.some((section) => section.title === 'USB-устройства'));
  });
});

describe('диски, сеть, замеры', () => {
  test('разделы и место Docker', () => {
    const df = 'Filesystem Type 1B-blocks Used Avail Mounted on\n/dev/mmcblk0p2 ext4 125567021056 43725131776 75443347456 /\n/dev/mmcblk0p1 vfat 534763520 48762880 486000640 /boot/firmware\n';
    assert.deepEqual(parseDf(df)[0], {
      device: '/dev/mmcblk0p2', type: 'ext4', mount: '/', totalGb: 116.9, usedGb: 40.7, freeGb: 70.3, percent: 37,
    });
    assert.equal(parseDf(df)[1].totalGb, 0.5);
    assert.deepEqual(parseDf(null), []);
    assert.deepEqual(
      parseDockerDf('{"Reclaimable":"1.481GB (73%)","Size":"2.023GB","Type":"Build Cache"}\nмусор\n{"Type":"Other"}'),
      [{title: 'Кэш сборки', size: '2.023GB', reclaimable: '1.481GB'}]
    );
  });

  test('задержка, сигнал Wi-Fi, скорость dd', () => {
    assert.equal(parsePing('64 bytes from 1.1.1.1: icmp_seq=1 ttl=57 time=23.46 ms'), 23.5);
    assert.equal(parsePing('100% packet loss'), null);
    assert.equal(parseWifiSignal(' wlan0: 0000   70.  -17.  -256        0', 'wlan0'), -17);
    assert.equal(parseWifiSignal('', 'wlan0'), null);
    assert.equal(parseDd('64+0 records out\n67108864 bytes (67 MB, 64 MiB) copied, 1.5 s, 44.7 MB/s'), 44.7);
    assert.equal(parseDd('copied, 0.03 s, 2.1 GB/s'), 2100);
    assert.equal(parseDd('ошибка'), null);
  });
});
