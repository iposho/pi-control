import assert from 'node:assert/strict';
import {describe, test} from 'node:test';
import {bedroomEntities, createHaRoomReader, rangeOf, toRows, withHaBedroom} from './ha-room.ts';

const entities = {temperature: 'sensor.t', humidity: 'sensor.h', pressure: 'sensor.p'};
const config = {url: 'http://ha.test', token: 'token'};

describe('спальня из Home Assistant', () => {
  test('показания одной посылки — одна строка; значение действует до следующего', () => {
    const rows = toRows({
      temperature: [
        {state: '20.26', last_changed: '2026-12-29T10:00:00.100Z'},
        {state: '20.50', last_changed: '2026-12-29T10:05:00.100Z'},
      ],
      humidity: [{state: '42.3', last_changed: '2026-12-29T10:00:00.200Z'}],
      pressure: [{state: '900', last_changed: '2026-12-29T10:00:00.300Z', attributes: {unit_of_measurement: 'hPa'}}],
    });
    assert.equal(rows.length, 2);
    assert.deepEqual(
      {...rows[0], pressure: Math.round(rows[0].pressure as number)},
      {created_at: '2026-12-29T10:00:00.300Z', temperature: 20.26, humidity: 42.3, pressure: 675}
    );
    // Влажность не менялась — в следующей строке она прежняя.
    assert.equal(rows[1].temperature, 20.5);
    assert.equal(rows[1].humidity, 42.3);
  });

  test('датчик не на связи — строки нет', () => {
    const off = [{state: 'unavailable', last_changed: '2026-12-29T10:00:00Z'}];
    assert.deepEqual(toRows({temperature: off, humidity: off, pressure: [{state: 'unknown', last_changed: '2026-12-29T10:00:00Z'}]}), []);
  });

  test('границы времени берутся из запроса к базе', () => {
    assert.deepEqual(rangeOf({limit: '1'}), {since: null, until: null});
    assert.deepEqual(rangeOf({created_at: 'gte.2026-12-29T00:00:00.000Z'}), {since: Date.parse('2026-12-29T00:00:00Z'), until: null});
    assert.deepEqual(rangeOf({and: '(created_at.gte.2026-12-28T00:00:00.000Z,created_at.lt.2026-12-29T00:00:00.000Z)'}), {
      since: Date.parse('2026-12-28T00:00:00Z'),
      until: Date.parse('2026-12-29T00:00:00Z'),
    });
  });

  test('последнее показание: три состояния, время — самое свежее', async () => {
    const asked: string[] = [];
    const read = createHaRoomReader(config, entities, (async (url: string, init: RequestInit) => {
      asked.push(url);
      assert.equal((init.headers as Record<string, string>).authorization, 'Bearer token');
      const id = url.split('/').pop();
      return Response.json({
        state: id === 'sensor.t' ? '20.27' : id === 'sensor.h' ? '42.3' : '674.9',
        last_changed: '2026-12-29T09:00:00Z',
        last_reported: id === 'sensor.h' ? '2026-12-29T10:00:05Z' : '2026-12-29T10:00:00Z',
        attributes: {unit_of_measurement: id === 'sensor.p' ? 'mmHg' : ''},
      });
    }) as typeof fetch);
    assert.deepEqual(await read({order: 'created_at.desc', limit: '1'}), [
      {created_at: '2026-12-29T10:00:05.000Z', temperature: 20.27, humidity: 42.3, pressure: 674.9},
    ]);
    assert.deepEqual(asked, ['http://ha.test/api/states/sensor.t', 'http://ha.test/api/states/sensor.h', 'http://ha.test/api/states/sensor.p']);
  });

  test('история: новые первыми, состояние на начало окна в строки не попадает', async () => {
    let asked = '';
    const read = createHaRoomReader(config, entities, (async (url: string) => {
      asked = url;
      return Response.json([
        [
          {entity_id: 'sensor.t', state: '19', last_changed: '2026-12-28T23:59:59Z', attributes: {unit_of_measurement: '°C'}},
          {state: '20', last_changed: '2026-12-29T01:00:00Z'},
          {state: '21', last_changed: '2026-12-29T02:00:00Z'},
        ],
        [{entity_id: 'sensor.h', state: '40', last_changed: '2026-12-28T23:59:59Z', attributes: {}}],
      ]);
    }) as typeof fetch);
    const rows = await read({and: '(created_at.gte.2026-12-29T00:00:00.000Z,created_at.lt.2026-12-30T00:00:00.000Z)', limit: '1'});
    assert.deepEqual(rows.map((row) => [row.created_at, row.temperature, row.humidity]), [
      ['2026-12-29T02:00:00.000Z', 21, 40],
      ['2026-12-29T01:00:00.000Z', 20, 40],
    ]);
    assert.match(asked, /\/api\/history\/period\/2026-12-29T00%3A00%3A00\.000Z\?/);
    assert.match(asked, /filter_entity_id=sensor\.t%2Csensor\.h%2Csensor\.p/);
    assert.match(asked, /end_time=2026-12-30T00%3A00%3A00\.000Z/);
  });

  test('Home Assistant недоступен — пусто, остальные датчики читаются', async () => {
    const broken = createHaRoomReader(config, entities, (async () => new Response('', {status: 502})) as unknown as typeof fetch);
    const read = withHaBedroom(async (table) => [{table}], broken);
    assert.deepEqual(await read('ha_bedroom', {limit: '1'}), []);
    assert.deepEqual(await read('weather_logs', {}), [{table: 'weather_logs'}]);
    assert.deepEqual(await withHaBedroom(async () => [{a: 1}], null)('ha_bedroom', {}), []);
  });

  test('имена датчиков можно заменить в настройках; мусор не принимается', () => {
    assert.equal(bedroomEntities({}).temperature, 'sensor.spalnia_esp32_ir_remote_temperatura_spalni');
    assert.equal(bedroomEntities({HA_BEDROOM_TEMPERATURE_ENTITY: 'sensor.other'}).temperature, 'sensor.other');
    assert.equal(bedroomEntities({HA_BEDROOM_HUMIDITY_ENTITY: '../x'}).humidity, 'sensor.spalnia_esp32_ir_remote_vlazhnost_spalni');
  });
});
