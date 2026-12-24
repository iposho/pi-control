import assert from 'node:assert/strict';
import {test} from 'node:test';
import {withMedia} from './index.ts';
import {createMediaReader, readHomeAssistantConfig, toMediaDevices} from './homeassistant.ts';
import type {TvStatus} from '../../../src/api/client.ts';

const entities = {tv: 'media_player.tv', xbox: 'media_player.xbox_living', secondTv: ''};
const states = [
  {entity_id: 'media_player.tv', state: 'playing', last_changed: '2026-12-24T10:00:00+00:00',
    attributes: {friendly_name: 'Android\u00a0TV', media_title: 'Dune', app_name: 'Netflix', volume_level: 0.25, is_volume_muted: false}},
  {entity_id: 'media_player.xbox_living', state: 'on', attributes: {friendly_name: 'Xbox'}},
  {entity_id: 'sensor.someone_now_playing', state: 'Forza Horizon 5'},
  {entity_id: 'sensor.someone_gamerscore', state: '15718'},
  {entity_id: 'sensor.xbox_living_free_space_internal', state: '127.3'},
  {entity_id: 'sensor.xbox_living_total_space_internal', state: '802'},
];

test('настройки Home Assistant: из переменных или из файла бота; без токена — не подключён', () => {
  assert.equal(readHomeAssistantConfig({}), null);
  assert.equal(readHomeAssistantConfig({HA_TOKEN: 't'}), null);
  const file = 'HA_URL=http://127.0.0.1:8123/\nHA_TOKEN="secret"\nHA_TV_ENTITY=media_player.tv\n';
  assert.deepEqual(readHomeAssistantConfig({HA_ENV_FILE: '/x'}, () => file), {
    url: 'http://127.0.0.1:8123', token: 'secret', entities: {tv: 'media_player.tv', xbox: '', secondTv: ''},
  });
  assert.equal(readHomeAssistantConfig({HA_TOKEN: 't', HA_TV_ENTITY: '../states'}), null);
});

test('состояния Home Assistant превращаются в телевизор и Xbox с игрой и памятью', () => {
  const media = toMediaDevices(states, entities);
  assert.deepEqual(media.tv, {
    name: 'Android TV', power: 'on', state: 'playing', title: 'Dune', app: 'Netflix', artist: null, source: null,
    changedAt: '2026-12-24T10:00:00+00:00', volume: {level: 25, max: 100, muted: false},
  });
  assert.equal(media.secondTv, null);
  assert.deepEqual(media.xboxInfo, {nowPlaying: 'Forza Horizon 5', gamerscore: 15718, freeGb: 127.3, totalGb: 802});
  assert.equal(toMediaDevices([], entities).tv?.state, 'not_found');
  assert.equal(toMediaDevices([{entity_id: 'sensor.a_now_playing', state: 'unknown'}], entities).xboxInfo?.nowPlaying, null);
});

test('чтение Home Assistant: сбой не бросается, ответ держится в памяти', async () => {
  const config = {url: 'http://ha', token: 't', entities};
  let calls = 0;
  const ok = (async () => {
    calls++;
    return {ok: true, status: 200, json: async () => states};
  }) as unknown as typeof fetch;
  const read = createMediaReader(config, ok, () => 1000);
  assert.equal((await read())?.tv?.title, 'Dune');
  await read();
  assert.equal(calls, 1);
  const denied = (async () => ({ok: false, status: 401})) as unknown as typeof fetch;
  assert.equal((await createMediaReader(config, denied)())?.error, 'unauthorized');
  assert.equal(await createMediaReader(null)(), null);
});

test('лаунчер молчит — включён ли телевизор, говорит Home Assistant', () => {
  const silent = {reachable: false, on: false, volume: null, source: 'none', media: null} as TvStatus;
  const merged = withMedia(silent, toMediaDevices(states, entities));
  assert.equal(merged.on, true);
  assert.equal(merged.source, 'home_assistant');
  assert.deepEqual(merged.volume, {level: 25, max: 100, muted: false});
  assert.equal(withMedia(silent, null), silent);
});
