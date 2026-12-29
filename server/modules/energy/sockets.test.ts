import assert from 'node:assert/strict';
import {describe, test} from 'node:test';
import {createSocketsMeter, createSocketsReader, toSocketReadings} from './sockets.ts';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {SocketReading} from './sockets.ts';

const tariff = {day: 50, night: 30, dayStartsAt: 7, nightStartsAt: 23, currency: '֏'};
const reading = (totalKwh: number | null): SocketReading => ({
  id: 'a', name: 'Спальня', on: true, watts: 100, volts: 230, amps: 0.4, totalKwh,
});

describe('розетки', () => {
  test('расход — прибавка счётчика по тарифу; сброс и долгий перерыв не считаются', async () => {
    let at = new Date(2026, 11, 26, 12, 0);
    let value: number | null = 5;
    let broken = false;
    const meter = createSocketsMeter({
      read: async () => {
        if (broken) throw new Error('нет связи');
        return [reading(value)];
      },
      tariff,
      filePath: null,
      now: () => at,
    });
    const step = async (next: number | null, minutes = 1) => {
      value = next;
      at = new Date(at.getTime() + minutes * 60_000);
      await meter.sample();
    };
    await meter.sample(); // точка отсчёта
    await step(5.2);
    await step(null); // датчик молчит
    await step(5.3);
    await step(0.1); // сброс
    await step(0.2);
    await step(9, 180); // перерыв
    assert.deepEqual(meter.summary().sockets[0].today, {kwh: 0.4, cost: 20});

    broken = true;
    await step(10);
    const summary = meter.summary();
    assert.equal(summary.available, false);
    assert.equal(summary.sockets[0].watts, null);
    assert.equal(summary.sockets[0].month.kwh, 0.4);
  });

  test('ответ Home Assistant: недоступные датчики — null', () => {
    const [socket] = toSocketReadings([{id: 'x_rozetka', area: null, on: 'unavailable', watts: 'unavailable', volts: '230.0', amps: '0', total: ''}]);
    assert.deepEqual(socket, {id: 'x_rozetka', name: 'x_rozetka', on: null, watts: null, volts: 230, amps: 0, totalKwh: null});
  });

  test('отказ Home Assistant бросается', async () => {
    const read = createSocketsReader(
      {url: 'http://ha', token: 't', entities: {tv: '', xbox: '', secondTv: ''}},
      (async () => new Response('', {status: 401})) as typeof fetch
    );
    await assert.rejects(read(), /401/);
  });
});

describe('неделя и аномалии розеток', () => {
  test('видит рост и падение суточного расхода', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'sockets-'));
    try {
      const days: Record<string, {day: number; night: number; hours: number}> = {};
      for (let day = 20; day <= 27; day += 1) {
        days[`2026-12-${day}`] = {day: day === 27 ? 2000 : 1000, night: 0, hours: 1};
      }
      const file = path.join(dir, 'sockets.json');
      await writeFile(file, JSON.stringify({fridge: {days, last: null}}));
      const meter = createSocketsMeter({
        read: async () => [{...reading(100), id: 'fridge', name: 'Кухня'}],
        tariff,
        filePath: file,
        now: () => new Date(2026, 11, 28, 12, 0),
      });
      await meter.sample();
      const [socket] = meter.summary().sockets;
      assert.equal(socket.week.length, 7);
      assert.equal(socket.averageKwh, 1);
      assert.deepEqual(socket.anomaly, {kind: 'high', date: '2026-12-27', kwh: 2, averageKwh: 1, ratio: 2});

      days['2026-12-27'] = {day: 200, night: 0, hours: 1};
      await writeFile(file, JSON.stringify({fridge: {days, last: null}}));
      const lowMeter = createSocketsMeter({
        read: async () => [{...reading(100), id: 'fridge', name: 'Кухня'}],
        tariff,
        filePath: file,
        now: () => new Date(2026, 11, 28, 12, 0),
      });
      await lowMeter.sample();
      const low = lowMeter.summary().sockets[0];
      assert.equal(low.anomaly?.kind, 'low');
    } finally {
      await rm(dir, {recursive: true, force: true});
    }
  });
});
