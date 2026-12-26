import assert from 'node:assert/strict';
import {describe, test} from 'node:test';
import {evaluate, INITIAL_STATE} from '../notifications/rules.ts';
import type {Snapshot} from '../notifications/rules.ts';
import {createKettle} from './device.ts';
import {DEFAULT_SETTINGS, parseKettleSettings} from './index.ts';

const config = {url: 'http://ha', token: 't', entities: {tv: '', xbox: '', secondTv: ''}};

function fake(lifted: string, target = '80') {
  const calls: string[] = [];
  const states = [
    {entity_id: 'binary_sensor.k_kettle_lifting_p_3_7', state: lifted},
    {entity_id: 'sensor.k_status_p_2_1', state: 'Режим ожидания'},
    {entity_id: 'number.k_target_temperature_p_2_4', state: target},
    {entity_id: 'event.k_boiling_complete_e_3_6', state: '2026-12-26T10:00:00+00:00'},
    {entity_id: 'event.k_start_keep_warm_e_3_5', state: 'unknown'},
  ];
  const fetchImpl = (async (url: string, init?: {body?: string}) => {
    if (url.endsWith('/states')) return Response.json(states);
    calls.push(`${url.split('/services/')[1]} ${init?.body}`);
    return Response.json([]);
  }) as typeof fetch;
  return {calls, kettle: createKettle(config, fetchImpl, async () => {})};
}

describe('чайник', () => {
  test('кипячение: температура, без тепла, включение последним', async () => {
    const {calls, kettle} = fake('off');
    await kettle.boil(DEFAULT_SETTINGS);
    assert.deepEqual(calls, [
      'number/set_value {"entity_id":"number.k_target_temperature_p_2_4","value":99}',
      'switch/turn_off {"entity_id":"switch.k_auto_keep_warm_p_2_5"}',
      'switch/turn_on {"entity_id":"switch.k_on_p_2_7"}',
    ]);
    assert.equal(await kettle.readyAt(), '2026-12-26T10:00:00+00:00');
  });

  test('та же температура второй раз: сначала соседняя, чтобы чайник заметил смену', async () => {
    const {calls, kettle} = fake('off', '99.0');
    await kettle.boil(DEFAULT_SETTINGS);
    assert.deepEqual(calls.slice(0, 2).map((line) => JSON.parse(line.slice(line.indexOf('{'))).value), [98, 99]);
  });

  test('снятый с базы чайник не включается', async () => {
    const {calls, kettle} = fake('on');
    await assert.rejects(kettle.keepWarm(DEFAULT_SETTINGS), /снят с базы/);
    assert.deepEqual(calls, []);
  });

  test('настройки вне границ не принимаются', () => {
    assert.deepEqual(parseKettleSettings(DEFAULT_SETTINGS), DEFAULT_SETTINGS);
    assert.equal(parseKettleSettings({...DEFAULT_SETTINGS, boilTemperature: 120}), null);
    assert.equal(parseKettleSettings({...DEFAULT_SETTINGS, warmMinutes: 1.5}), null);
  });

  test('пуш «вода готова»: только о свежем и один раз', () => {
    const snap = (kettleReadyAt: string | null): Snapshot => ({cpuTemp: null, sensors: null, containers: null, updates: null, kettleReadyAt});
    const now = Date.parse('2026-12-26T10:00:30+00:00');
    const first = evaluate(INITIAL_STATE, snap('2026-12-26T10:00:00+00:00'), now);
    assert.equal(first.events[0].kind, 'kettleReady');
    // Следом пришло «начал держать тепло» — это та же вода.
    assert.equal(evaluate(first.state, snap('2026-12-26T10:00:20+00:00'), now).events.length, 0);
    assert.equal(evaluate(INITIAL_STATE, snap('2026-12-26T08:00:00+00:00'), now).events.length, 0);
  });
});
