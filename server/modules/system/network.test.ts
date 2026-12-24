import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {averageDownload} from '../../../src/modules/system/network-words.ts';
import {createDeviceRegistry, createSpeedMonitor, deviceId, isDeviceId, NEW_FOR_MS, parseSpeedtest, SPEED_EVERY_HOURS} from './network.ts';

const seen = (address: string, mac: string | null) => ({address, mac, name: null, state: 'reachable' as const, isGateway: false});

test('учёт устройств: в первый день никто не новый, пришедший позже — новый, пока без имени и не старше трёх дней', () => {
  const file = path.join(mkdtempSync(path.join(os.tmpdir(), 'lan-')), 'lan.json');
  const registry = createDeviceRegistry(file);
  const day1 = new Date('2026-12-20T10:00:00Z');
  const first = registry.observe([seen('192.0.2.1', '02:00:00:00:00:01'), seen('192.0.2.9', null)], day1);
  assert.deepEqual(first.map((device) => device.isNew), [false, false]);
  assert.equal(first[1].id, null);

  const day2 = new Date('2026-12-21T10:00:00Z');
  const second = registry.observe([seen('192.0.2.1', '02:00:00:00:00:01'), seen('192.0.2.5', '02:00:00:00:00:05')], day2);
  assert.deepEqual(second.map((device) => device.isNew), [false, true]);
  assert.equal(second[1].firstSeenAt, day2.toISOString());

  // Наружу уходит метка, а не аппаратный адрес.
  const id = second[1].id as string;
  assert.ok(isDeviceId(id));
  assert.equal(id, deviceId('02:00:00:00:00:05'));
  assert.ok(!JSON.stringify(second).includes('02:00:00'));

  // Имя снимает пометку; пустое имя её возвращает.
  assert.equal(registry.rename(id, '  Телефон  '), true);
  assert.equal(registry.rename('000000000000', 'x'), false);
  const named = registry.observe([seen('192.0.2.5', '02:00:00:00:00:05')], day2)[0];
  assert.deepEqual([named.label, named.isNew], ['Телефон', false]);
  registry.rename(id, '');
  assert.equal(registry.observe([seen('192.0.2.5', '02:00:00:00:00:05')], day2)[0].isNew, true);
  // Через три дня устройство уже не новое.
  const later = new Date(day2.getTime() + NEW_FOR_MS + 1000);
  assert.equal(registry.observe([seen('192.0.2.5', '02:00:00:00:00:05')], later)[0].isNew, false);

  // Учёт переживает перезапуск: тот же файл — те же знания.
  const again = createDeviceRegistry(file).observe([seen('192.0.2.77', '02:00:00:00:00:05')], later)[0];
  assert.equal(again.firstSeenAt, day2.toISOString());
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).devices['02:00:00:00:00:05'].address, '192.0.2.77');
});

test('speedtest-cli: биты в секунду переводятся в мегабиты; мусор и нулевая скорость — не замер', () => {
  const out = JSON.stringify({download: 93_456_789.1, upload: 41_200_000, ping: 12.6, server: {sponsor: 'Provider', name: 'City'}});
  assert.deepEqual(parseSpeedtest(out, '2026-12-24T10:00:00.000Z'), {
    at: '2026-12-24T10:00:00.000Z', downloadMbit: 93.5, uploadMbit: 41.2, pingMs: 13, server: 'Provider, City',
  });
  assert.equal(parseSpeedtest('ERROR: Unable to connect', 'x'), null);
  assert.equal(parseSpeedtest(null, 'x'), null);
  assert.equal(parseSpeedtest(JSON.stringify({download: 0}), 'x'), null);
});

test('замеры скорости: история новыми вперёд, второй замер не стартует поверх первого, ошибка запоминается', async () => {
  let release: (value: string | null) => void = () => {};
  let answer: string | null = JSON.stringify({download: 50_000_000, upload: 10_000_000, ping: 20});
  const monitor = createSpeedMonitor({
    filePath: null,
    now: () => new Date('2026-12-24T10:00:00Z'),
    runner: () => new Promise((resolve) => (release = resolve)),
  });
  assert.equal(monitor.state().everyHours, SPEED_EVERY_HOURS);
  assert.equal(monitor.run(), true);
  assert.equal(monitor.run(), false);
  assert.equal(monitor.state().running, true);
  release(answer);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(monitor.state().results.map((result) => result.downloadMbit), [50]);
  assert.equal(monitor.state().running, false);

  answer = null;
  monitor.run();
  release(answer);
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(monitor.state().lastError ?? '', /не получился/);
  assert.equal(monitor.state().results.length, 1);

  monitor.setEnabled(false);
  assert.equal(monitor.state().enabled, false);
  assert.equal(averageDownload([{downloadMbit: 50}, {downloadMbit: 61}]), 55.5);
  assert.equal(averageDownload([]), null);
});
