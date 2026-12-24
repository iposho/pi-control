import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {EnergySummary} from '../../../src/api/client.ts';
import {boardsSentence, diskSentence, energySentence, servicesSentence, weekTitle} from '../../../src/screens/weekly-words.ts';
import {createWeekly} from './index.ts';
import {buildWeekly, energyWeek, forecastDisk, isReportTime} from './report.ts';

const GB = 1024 ** 3;
const days = (count: number, start: number, perDay: number) =>
  Array.from({length: count}, (_, index) => ({day: `2026-12-${String(index + 1).padStart(2, '0')}`, usedBytes: start + index * perDay, totalBytes: 100 * GB}));

test('прогноз по диску: мало замеров, ровный рост, место не убывает', () => {
  assert.equal(forecastDisk([]), null);
  const few = forecastDisk(days(3, 50 * GB, GB));
  assert.equal(few?.daysLeft, null);
  assert.match(few?.note ?? '', /пока их 3/);
  const growing = forecastDisk(days(10, 50 * GB, GB));
  assert.equal(growing?.growthPerDayBytes, GB);
  // Занято 59 из 100, по гигабайту в день — 41 день.
  assert.equal(growing?.daysLeft, 41);
  const flat = forecastDisk(days(10, 50 * GB, 1024));
  assert.deepEqual([flat?.daysLeft, flat?.note], [null, 'Место не убывает.']);
  assert.match(forecastDisk(days(10, 50 * GB, 30 * 1024 * 1024))?.note ?? '', /больше чем на два года/);
});

const energy = {
  days: Array.from({length: 16}, (_, index) => ({date: `2026-12-${String(index + 5).padStart(2, '0')}`, kwh: index < 2 ? null : 0.1 + (index >= 9 ? 0.02 : 0), cost: index < 2 ? null : 5})),
  tariff: {currency: 'драм'},
} as unknown as EnergySummary;

test('электричество: неделя и сравнение только с полной прошлой неделей', () => {
  const week = energyWeek(energy, '2026-12-20');
  assert.deepEqual([week.kwh, week.days, week.beforeKwh, week.cost], [0.84, 7, 0.7, 35]);
  assert.match(energySentence(week), /на 20 % больше, чем неделей раньше/);
  // Неделей раньше два дня без данных: сравнения нет.
  const early = energyWeek(energy, '2026-12-13');
  assert.equal(early.beforeKwh, null);
  assert.match(energySentence(early), /Сравнить не с чем/);
});

const input = {
  day: '2026-12-27',
  now: new Date('2026-12-27T10:00:00'),
  trends: null,
  energy: null,
  services: [
    {name: 'Home Assistant', up: 10000, down: 0, intervalSeconds: 60},
    {name: 'n8n', up: 9900, down: 135, intervalSeconds: 60},
  ],
  boards: [
    {name: 'Балкон', drops: 2},
    {name: 'Фламинго', drops: 11500},
  ],
  disk: days(10, 50 * GB, GB),
};

test('отчёт: простои по убыванию, заголовок называет главное, пустые источники не ломают', () => {
  const report = buildWeekly(input);
  assert.equal(report.from, '2026-12-21');
  assert.deepEqual(report.services?.[0], {name: 'n8n', downMinutes: 135, upPercent: 98.65});
  assert.equal(report.boards?.[0].name, 'Фламинго');
  assert.equal(report.headline, 'За неделю: n8n не отвечал 2 ч 15 мин; плата «Фламинго» теряла связь 11500 раз; места на диске осталось на 41 день.');
  assert.deepEqual([report.climate, report.energy], [null, null]);
  assert.match(servicesSentence(report.services ?? []), /1 из 2 не отвечала, в сумме 2 ч 15 мин/);
  assert.match(boardsSentence(report.boards ?? []), /больше всего у «Фламинго»/);
  assert.match(diskSentence(report.disk!), /занято 59 %.*около 1,0\sГБ в день.*через 41 день\./);
  assert.equal(weekTitle(report.from, report.day), 'Неделя с 21 по 27 декабря 2026');
  assert.equal(weekTitle('2026-12-28', '2027-01-03'), 'Неделя с 28 декабря по 3 января 2027');

  const calm = buildWeekly({...input, services: [input.services[0]], boards: [input.boards[0]], disk: []});
  assert.match(calm.headline, /Спокойная неделя/);
  assert.equal(calm.disk, null);
});

test('по воскресеньям после десяти отчёт собирается один раз; упавший источник оставляет раздел пустым', async () => {
  assert.deepEqual([isReportTime(new Date('2026-12-27T09:59:00')), isReportTime(new Date('2026-12-27T10:00:00')), isReportTime(new Date('2026-12-26T12:00:00'))], [false, true, false]);
  let built = 0;
  const weekly = createWeekly({
    dataDir: null,
    sources: {
      trends: async () => {
        built++;
        throw new Error('база молчит');
      },
      energy: () => null,
      services: async () => input.services,
      boards: async () => input.boards,
      disk: () => ({usedBytes: 40 * GB, totalBytes: 100 * GB}),
    },
  });
  assert.equal(await weekly.tick(new Date('2026-12-26T12:00:00')), null);
  const report = await weekly.tick(new Date('2026-12-27T10:05:00'));
  assert.equal(report?.day, '2026-12-27');
  assert.equal(report?.climate, null);
  assert.equal(report?.services?.length, 2);
  // Два дня замеров: суббота и воскресенье.
  assert.match(report?.disk?.note ?? '', /пока их 2/);
  assert.equal(await weekly.tick(new Date('2026-12-27T10:06:00')), null);
  assert.equal(built, 1);
  assert.deepEqual(weekly.days(), ['2026-12-27']);
  assert.equal(weekly.saved('2026-12-27')?.headline, report?.headline);
  assert.equal(weekly.saved('../etc'), null);
});
