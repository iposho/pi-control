import assert from 'node:assert/strict';
import {test} from 'node:test';
import {dayFromHash, dayTitle, shiftDay} from '../../../src/screens/digest-day.ts';
import {buildDigestReport, isDay, reportEnd} from './digest.ts';

const point = (patch: Record<string, number | null>) => ({
  time: '10:00', temperature: null, humidity: null, pressure: null, co2: null, pm25: null, pm10: null, ...patch,
});

test('день отчёта: настоящая дата, будущего нет, прошедший день кончается его полночью', () => {
  assert.equal(isDay('2026-12-24'), true);
  assert.equal(isDay('2026-02-30'), false);
  assert.equal(isDay('24.12.2026'), false);
  assert.equal(isDay(undefined), false);
  const now = new Date(2026, 11, 24, 15, 30);
  assert.equal(reportEnd('2026-12-25', now), null);
  assert.equal(reportEnd('2026-12-24', now), now);
  assert.deepEqual(reportEnd('2026-12-23', now), new Date(2026, 11, 24, 0, 0, 0));
  assert.deepEqual(reportEnd('2026-12-31', new Date(2027, 0, 2)), new Date(2027, 0, 1, 0, 0, 0));
});

test('отчёт: по комнате минимум, среднее, максимум и часы выше нормы', () => {
  const report = buildDigestReport(
    [
      {id: 'apartment', name: 'Квартира', outdoor: false, points: [
        point({temperature: 21.04, humidity: 28, co2: 700}),
        point({temperature: 23, humidity: 30, co2: 900}),
        point({temperature: 22, humidity: 29, co2: 1000}),
      ]},
      {id: 'bedroom', name: 'Спальня', outdoor: false, points: [point({})]},
    ],
    '2026-12-24',
    true
  );
  assert.equal(report.day, '2026-12-24');
  assert.equal(report.complete, true);
  const flat = report.rooms[0];
  assert.equal(flat.summary, '21–23°, влажность 29\u00a0%, сухо, душно было 2\u00a0часа.');
  assert.deepEqual(flat.metrics.map((m) => m.key), ['temperature', 'humidity', 'co2']);
  assert.deepEqual(flat.metrics[0], {key: 'temperature', min: 21, max: 23, avg: 22, hoursOver: null});
  assert.deepEqual(flat.metrics[2], {key: 'co2', min: 700, max: 1000, avg: 866.7, hoursOver: 2});
  assert.deepEqual(report.rooms[1].metrics, []);
  assert.equal(report.rooms[1].summary, 'показаний за день нет.');
  assert.equal(buildDigestReport([{id: 'bedroom', name: 'Спальня', outdoor: false, points: []}], '2026-12-24', false).text, null);
});

test('день в адресе экрана: читается, неверный заменяется, соседние дни считаются через месяц', () => {
  assert.equal(dayFromHash('#/digest?day=2026-12-23', '2026-12-24'), '2026-12-23');
  assert.equal(dayFromHash('#/digest', '2026-12-24'), '2026-12-24');
  assert.equal(dayFromHash('#/digest?day=2026-02-31', '2026-12-24'), '2026-12-24');
  assert.equal(shiftDay('2026-12-01', -1), '2026-11-30');
  assert.equal(shiftDay('2026-12-31', 1), '2027-01-01');
  assert.equal(dayTitle('2026-12-24'), '24\u00a0декабря, четверг');
});
