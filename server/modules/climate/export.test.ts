import assert from 'node:assert/strict';
import {test} from 'node:test';
import {exportFileName, isExportPeriod, toCsv} from './export.ts';
import {bucketStarts} from './sensors.ts';

const point = (patch: Record<string, number | null>) => ({time: '', temperature: null, humidity: null, pressure: null, co2: null, pm25: null, pm10: null, ...patch});

test('CSV: точка с запятой, запятая в дробях, пустые столбцы пропущены, пустые отрезки остаются', () => {
  const csv = toCsv([
    {at: new Date(2026, 11, 24, 9, 0), point: point({temperature: 21.5, co2: 700})},
    {at: new Date(2026, 11, 24, 10, 0), point: point({})},
    {at: new Date(2026, 11, 24, 11, 0), point: point({temperature: 22, co2: 812.4})},
  ]);
  assert.equal(csv, '\ufeffВремя;Температура, °C;CO2, ppm\r\n2026-12-24 09:00;21,5;700\r\n2026-12-24 10:00;;\r\n2026-12-24 11:00;22;812,4\r\n');
  assert.equal(toCsv([]), '\ufeffВремя\r\n');
});

test('отрезки выгрузки: сутки — 24 часа до текущего, неделя — 56 отрезков по три часа; недели стыкуются', () => {
  const now = new Date(2026, 11, 24, 15, 30);
  const day = bucketStarts('day', now);
  assert.equal(day.length, 24);
  assert.deepEqual(day.at(-1), new Date(2026, 11, 24, 15, 0));
  const week = bucketStarts('week', now);
  assert.equal(week.length, 56);
  assert.deepEqual(week.at(-1), new Date(2026, 11, 24, 15, 0));
  const before = bucketStarts('week', new Date(now.getTime() - 7 * 24 * 3600_000));
  assert.equal(week[0].getTime() - (before.at(-1) as Date).getTime(), 3 * 3600_000);
  assert.equal(exportFileName('apartment', 'month', now), 'climate-apartment-month-2026-12-24.csv');
  assert.deepEqual([isExportPeriod('month'), isExportPeriod('year'), isExportPeriod(undefined)], [true, false, false]);
});
