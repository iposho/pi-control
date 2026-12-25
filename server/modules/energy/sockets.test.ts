import assert from 'node:assert/strict';
import {describe, test} from 'node:test';
import {createSocketsMeter, createSocketsReader, toSocketReadings} from './sockets.ts';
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
