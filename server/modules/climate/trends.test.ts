import assert from 'node:assert/strict';
import {test} from 'node:test';
import {buildTrends, peakSlot} from './trends.ts';

const point = (time: string, patch: Record<string, number | null>) => ({
  time, temperature: null, humidity: null, pressure: null, co2: null, pm25: null, pm10: null, ...patch,
});
/** Неделя по точке на три часа: значение задаётся по часу суток. */
const week = (value: (hour: number) => Record<string, number | null>) =>
  Array.from({length: 56}, (_, index) => {
    const hour = (index * 3) % 24;
    return point(`пн ${String(hour).padStart(2, '0')}:00`, value(hour));
  });

test('неделя против прошлой: заметные сдвиги словами, часы духоты и время пика', () => {
  const trends = buildTrends([
    {
      id: 'apartment', name: 'Квартира', outdoor: false,
      lastWeek: week((hour) => ({temperature: 22, humidity: 40, co2: hour === 18 ? 1100 : 700, pm25: 5})),
      thisWeek: week((hour) => ({temperature: 24.5, humidity: 30, co2: hour === 18 ? 1500 : 720, pm25: 5})),
    },
    {id: 'balcony', name: 'Балкон', outdoor: true, lastWeek: [], thisWeek: week(() => ({temperature: 3, humidity: 80, co2: 400}))},
    {id: 'bedroom', name: 'Спальня', outdoor: false, lastWeek: [], thisWeek: []},
  ]);
  const [flat, balcony, bedroom] = trends.rooms;
  assert.equal(flat.summary, 'за неделю стало теплее на 2,5°, суше на 10\u00a0%, душнее на 68\u00a0ppm');
  assert.deepEqual(flat.metrics.find((metric) => metric.key === 'temperature'), {key: 'temperature', now: 24.5, before: 22, change: 2.5});
  // Семь вечеров по одной трёхчасовой точке выше нормы.
  assert.deepEqual(flat.stuffyHours, {now: 21, before: 21});
  assert.equal(flat.stuffyPeak, '18:00–21:00');
  assert.deepEqual(flat.dustyHours, {now: 0, before: 0});
  assert.equal(flat.points.length, 56);

  // На улице CO₂ не сравнивается; без прошлой недели сравнивать не с чем.
  assert.deepEqual(balcony.metrics.map((metric) => metric.key), ['temperature', 'humidity']);
  assert.equal(balcony.summary, 'сравнить не с чем: за прошлую неделю показаний нет');
  assert.equal(balcony.stuffyHours, null);
  assert.equal(bedroom.summary, 'за неделю показаний нет');
});

test('мелкие колебания — «почти без изменений»; ровный день — пика нет', () => {
  const same = week(() => ({temperature: 22, humidity: 40, co2: 700}));
  const trends = buildTrends([{id: 'apartment', name: 'Квартира', outdoor: false, lastWeek: same, thisWeek: week(() => ({temperature: 22.4, humidity: 41, co2: 720}))}]);
  assert.equal(trends.rooms[0].summary, 'за неделю почти без изменений');
  assert.equal(peakSlot(same, 'co2'), null);
  assert.equal(peakSlot([], 'co2'), null);
  assert.equal(peakSlot(week((hour) => ({co2: hour === 21 ? 1200 : 600})), 'co2'), '21:00–00:00');
});
