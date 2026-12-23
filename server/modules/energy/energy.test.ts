import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {describe, test} from 'node:test';
import {createCpuReader} from './index.ts';
import {addSample, buildSummary, createEnergyMeter, estimateWatts, isDayHour} from './meter.ts';
import type {DayLog} from './meter.ts';

const model = {idleWatts: 3, fullWatts: 7, extraWatts: 1};
const tariff = {day: 50, night: 30, dayStartsAt: 7, nightStartsAt: 23, currency: '֏'};

describe('учёт энергии', () => {
  test('мощность растёт с нагрузкой и не выходит за границы модели', () => {
    assert.equal(estimateWatts(0, model), 4);
    assert.equal(estimateWatts(50, model), 6);
    assert.equal(estimateWatts(100, model), 8);
    assert.equal(estimateWatts(250, model), 8);
    assert.equal(estimateWatts(-5, model), 4);
  });

  test('дневной и ночной тариф, в том числе через полночь', () => {
    assert.equal(isDayHour(7, tariff), true);
    assert.equal(isDayHour(22, tariff), true);
    assert.equal(isDayHour(23, tariff), false);
    assert.equal(isDayHour(3, tariff), false);
    const inverted = {...tariff, dayStartsAt: 22, nightStartsAt: 6};
    assert.equal(isDayHour(23, inverted), true);
    assert.equal(isDayHour(2, inverted), true);
    assert.equal(isDayHour(12, inverted), false);
  });

  test('сводка: сегодня, месяц, прогнозы', () => {
    const log: DayLog = {};
    // 23 декабря: 16 часов днём и 8 ночью по 5 Вт; 24 декабря: 10 часов днём по 10 Вт.
    addSample(log, new Date(2026, 11, 23, 12), 5, 16, tariff);
    addSample(log, new Date(2026, 11, 23, 2), 5, 8, tariff);
    addSample(log, new Date(2026, 11, 24, 9), 10, 10, tariff);
    const s = buildSummary(log, 6.04, new Date(2026, 11, 24, 17), tariff, model);
    assert.equal(s.nowWatts, 6);
    assert.deepEqual(s.today, {kwh: 0.1, cost: 5});
    assert.deepEqual(s.month, {kwh: 0.22, cost: 10}); // 80·50 + 40·30 + 100·50 = 10 200 → 10,2
    assert.equal(s.averageWatts, 6.5); // 220 Вт·ч за 34 часа
    assert.equal(s.monthForecast?.kwh, 4.81); // 6,47 Вт × 744 ч
    assert.equal(s.yearForecast?.cost, 2628); // 0,3 за час × 8760
    assert.equal(s.days.length, 30);
    assert.deepEqual(s.days.at(-1), {date: '2026-12-24', kwh: 0.1, cost: 5});
    assert.deepEqual(s.days[0], {date: '2026-11-25', kwh: null, cost: null});
    assert.equal(s.since, '2026-12-23');
  });

  test('пустой журнал — без прогнозов', () => {
    const s = buildSummary({}, null, new Date(2026, 11, 24), tariff, model);
    assert.equal(s.monthForecast, null);
    assert.equal(s.nowWatts, null);
    assert.deepEqual(s.today, {kwh: 0, cost: 0});
  });

  test('счётчик копит расход, пропускает простои и переживает перезапуск', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'pi-control-energy-'));
    const file = path.join(dir, 'energy.json');
    try {
      const clock = {now: new Date(2026, 11, 24, 10, 0).getTime()};
      const make = () =>
        createEnergyMeter({
          readCpu: async () => 50,
          model,
          tariff,
          filePath: file,
          intervalMs: 60_000,
          now: () => new Date(clock.now),
        });
      const meter = make();
      await meter.sample(); // первый замер только запоминает время
      clock.now += 60_000;
      await meter.sample();
      clock.now += 60_000;
      await meter.sample();
      assert.equal(meter.summary().today.kwh, 0); // 6 Вт × 2 мин = 0,2 Вт·ч
      assert.equal(meter.summary().nowWatts, 6);
      clock.now += 5 * 3_600_000; // сервер был выключен пять часов
      await meter.sample();
      const restarted = make();
      const hours = 2 / 60;
      assert.equal(restarted.summary().averageWatts, 6);
      assert.ok(Math.abs((restarted.summary().month.kwh * 1000) / 6 - hours) < 1);
    } finally {
      await rm(dir, {recursive: true, force: true});
    }
  });

  test('загрузка процессора считается между вызовами', async () => {
    const stats = ['cpu  100 0 100 800 0 0 0 0', 'cpu  150 0 150 900 0 0 0 0'];
    const read = createCpuReader(async () => stats.shift() ?? '');
    assert.equal(await read(), null);
    assert.equal(await read(), 50);
  });
});

test('настройки энергии: проверка значений', async () => {
  const {validateEnergySettings} = await import('./index.ts');
  const good = {
    model: {idleWatts: 2.7, fullWatts: 6.4, extraWatts: 1.5},
    tariff: {day: 46.48, night: 36.48, dayStartsAt: 7, nightStartsAt: 23, currency: '֏'},
  };
  assert.equal(validateEnergySettings(good), null);
  assert.match(validateEnergySettings({...good, model: {...good.model, fullWatts: 1}}) ?? '', /не может быть меньше/);
  assert.ok(validateEnergySettings({...good, tariff: {...good.tariff, dayStartsAt: 23}}));
  assert.ok(validateEnergySettings({...good, tariff: {...good.tariff, day: -1}}));
  assert.ok(validateEnergySettings({...good, tariff: {...good.tariff, currency: '<b>'}}));
  assert.ok(validateEnergySettings({model: good.model}));
});
