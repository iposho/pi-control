import assert from 'node:assert/strict';
import {describe, test} from 'node:test';
import type {ClimateSensor, DockerContainer, SystemStatus, TvStatus} from '../api/client';
import {collectAttention} from './attention.ts';
import {groupContainers} from '../modules/docker/groups.ts';
import {mergeJournal} from './journal.ts';
import {buildMetrics, buildTiles, xboxSummary} from './digest.ts';
import {compareVersions} from '../version-compare.ts';

const status = (patch: Partial<SystemStatus>): SystemStatus =>
  ({cpuLoad: 10, cpuTemp: 50, memoryPercent: 40, diskPercent: 30, ...patch}) as SystemStatus;
const container = (name: string, state: DockerContainer['status']): DockerContainer =>
  ({id: name, name, status: state}) as DockerContainer;
const sensor = (patch: Partial<ClimateSensor>): ClimateSensor =>
  ({id: 'apartment', name: 'Квартира', co2: null, pm25: null, pm10: null, airQuality: 'good', ...patch}) as ClimateSensor;

describe('collectAttention', () => {
  test('когда всё в норме, список пуст', () => {
    const items = collectAttention({
      status: status({}),
      containers: [container('n8n', 'running')],
      sensors: [sensor({})],
    });
    assert.deepEqual(items, []);
  });

  test('сухой воздух в комнате — повод сказать, на балконе — нет', () => {
    const items = collectAttention({
      status: null,
      containers: null,
      sensors: [
        sensor({humidity: 15}),
        sensor({id: 'bedroom', name: 'Спальня', humidity: 39}),
        sensor({id: 'balcony', name: 'Балкон', humidity: 10}),
      ],
    });
    assert.deepEqual(
      items.map((item) => [item.id, item.level, item.short]),
      [['dry-apartment', 'warn', 'в квартире сухо']]
    );
  });

  test('у каждого замечания есть короткая формулировка для заголовка', () => {
    const items = collectAttention({
      status: status({cpuLoad: 96}),
      containers: [container('n8n', 'exited')],
      sensors: [sensor({id: 'balcony', name: 'Балкон', airQuality: 'poor', pm25: 55})],
    });
    assert.deepEqual(items.map((item) => item.short).sort(), ['контейнер n8n остановлен', 'на балконе пыль', 'процессор перегружен']);
  });

  test('нет данных — нет и замечаний', () => {
    assert.deepEqual(collectAttention({status: null, containers: null, sensors: null}), []);
  });

  test('опасное идёт раньше того, что просто требует внимания', () => {
    const items = collectAttention({
      status: status({memoryPercent: 80, diskPercent: 95}),
      containers: [container('n8n', 'exited'), container('kuma', 'paused')],
      sensors: [sensor({airQuality: 'moderate', co2: 900})],
    });
    assert.deepEqual(
      items.map((item) => [item.id, item.level]),
      [
        ['disk', 'danger'],
        ['container-n8n', 'danger'],
        ['memory', 'warn'],
        ['container-kuma', 'warn'],
        ['air-apartment', 'warn'],
      ]
    );
    assert.match(items[4].text, /CO₂ 900/);
  });

  test('короткий всплеск загрузки процессора замечанием не считается', () => {
    assert.deepEqual(collectAttention({status: status({cpuLoad: 80}), containers: [], sensors: []}), []);
    assert.equal(collectAttention({status: status({cpuLoad: 97}), containers: [], sensors: []})[0].level, 'danger');
  });
});

describe('compareVersions', () => {
  test('сравнивает по числам, а не по буквам', () => {
    assert.ok(compareVersions('0.10.0', '0.9.3') > 0);
    assert.ok(compareVersions('1.0.0', '1.0.1') < 0);
    assert.equal(compareVersions('1.2', '1.2.0'), 0);
  });
});

describe('главная', () => {
  const none = {
    containers: null, services: null, rates: null, tv: null, phone: null, energy: null, media: null,
    birdfeeder: null, camera: null, downloads: null, assistant: null,
  };

  test('показатели: настоящий минус и цвет только у отклонений', () => {
    const metrics = buildMetrics({
      status: {cpuLoad: 96, cpuTemp: 57, memoryPercent: 52, diskPercent: 35} as SystemStatus,
      sensors: [sensor({temperature: 24.8, co2: 806}), sensor({id: 'balcony', name: 'Балкон', temperature: -1.2})],
    });
    assert.deepEqual(
      metrics.map((metric) => [metric.label, metric.value, metric.level]),
      [
        ['Квартира', '24,8°', null],
        ['Балкон', '−1,2°', null],
        ['CO₂', '806', 'warn'],
        ['Процессор', '96\u00a0%', 'danger'],
        ['Нагрев', '57°', null],
        ['Память', '52\u00a0%', null],
        ['Диск', '35\u00a0%', null],
      ]
    );
    assert.deepEqual(buildMetrics({status: null, sensors: null}), []);
  });

  test('мелкие блоки есть и без данных, чтобы в раздел можно было попасть', () => {
    const tiles = buildTiles(none);
    assert.deepEqual(
      tiles.map((tile) => tile.id),
      ['rates', 'docker', 'tv', 'xbox', 'media', 'energy', 'birdfeeder', 'camera', 'downloads', 'assistant']
    );
    assert.equal(tiles.find((tile) => tile.id === 'xbox')?.value, 'Неизвестно');
  });

  test('блоки с данными', () => {
    const tiles = buildTiles({
      ...none,
      containers: [container('a', 'running'), container('b', 'exited')],
      tv: {reachable: true, on: false, xbox: {present: true, connected: false}} as TvStatus,
      rates: {at: null, source: null, cross: [], currencies: [{code: 'USD', buy: 355, sell: 359}, {code: 'RUB', buy: 4.1, sell: 4.37}]},
    });
    const by = (id: string) => tiles.find((tile) => tile.id === id);
    assert.deepEqual(by('rates')?.lines, ['USD 355 / 359', 'RUB 4,10 / 4,37']);
    assert.deepEqual([by('docker')?.value, by('docker')?.level], ['1 из 2', 'danger']);
    assert.equal(by('tv')?.value, 'Выключен');
    assert.equal(by('xbox')?.value, 'Виден, не подключён');
  });

  test('о приставке ничего не известно, пока телевизор молчит', () => {
    assert.equal(xboxSummary({reachable: false, xbox: null} as TvStatus), 'неизвестно');
    assert.equal(xboxSummary(null), 'неизвестно');
  });
});

describe('группы контейнеров и журнал', () => {
  test('семейство из трёх и больше сворачивается, при поиске — нет', () => {
    const list = [
      container('n8n', 'running'),
      container('supabase-db', 'running'),
      container('mqtt-broker', 'running'),
      container('supabase-auth', 'exited'),
      container('supabase_rest', 'running'),
      container('mqtt-ui', 'running'),
    ];
    const items = groupContainers(list);
    assert.deepEqual(
      items.map((item) => (item.kind === 'group' ? `${item.name}:${item.containers.length}` : item.container.name)),
      ['n8n', 'supabase:3', 'mqtt-broker', 'mqtt-ui']
    );
    assert.equal(groupContainers(list, true).length, 6);
  });

  test('записи, не дошедшие до сервера, показываются без автора; новые сверху', () => {
    const base = {action: 'a', module: 'm', status: 'success' as const, result: ''};
    const merged = mergeJournal(
      [{...base, id: 'one', timestamp: '2026-12-24T10:00:00Z', user: 'a@b.test'}],
      [
        {...base, id: 'one', timestamp: '2026-12-24T10:00:01Z'},
        {...base, id: 'two', timestamp: '2026-12-24T11:00:00Z'},
      ]
    );
    assert.deepEqual(merged.map((entry) => [entry.id, entry.user]), [['two', ''], ['one', 'a@b.test']]);
  });
});
