import assert from 'node:assert/strict';
import {describe, test} from 'node:test';
import type {KettleState, MediaDevices} from '../../../src/api/client.ts';
import {createDeviceStats} from './devices.ts';
import {parseStatsDays} from './index.ts';
import {buildHomeSummary} from './summary.ts';
import {toHomeStates} from './ha.ts';
import {createVoiceStats, parseVoiceLog, pyString} from './voice.ts';

const media = (tv: boolean, secondTv: boolean, xbox: boolean): MediaDevices => {
  const player = (name: string, on: boolean) => ({
    name,
    power: on ? ('on' as const) : ('off' as const),
    state: on ? 'on' : 'off',
    title: null,
    app: null,
    artist: null,
    source: null,
    changedAt: null,
    volume: null,
  });
  return {
    error: null,
    tv: player('Телевизор в гостиной', tv),
    secondTv: player('Телевизор в спальне', secondTv),
    xbox: player('Xbox', xbox),
    xboxInfo: null,
  };
};

const kettle = (status: string | null): KettleState => ({
  online: status !== null,
  status,
  temperature: status ? 80 : null,
  lifted: false,
});

describe('статистика устройств', () => {
  test('копит время включения и считает включения', async () => {
    let at = new Date('2026-12-24T10:00:00');
    let tv = true;
    const stats = createDeviceStats({
      filePath: null,
      readMedia: async () => media(tv, false, false),
      readStates: async () => ({lights: [{id: 'light.lamp', name: 'Лампа', on: tv}], switches: []}),
      now: () => at,
    });
    await stats.sample(); // 10:00 — только запоминаем состояние
    at = new Date('2026-12-24T10:01:00');
    await stats.sample();
    tv = false;
    at = new Date('2026-12-24T10:02:00');
    await stats.sample();
    at = new Date('2026-12-24T10:03:00');
    tv = true;
    await stats.sample();
    at = new Date('2026-12-24T10:04:00');
    await stats.sample();

    const body = stats.summary(7);
    assert.equal(body.available, true);
    assert.equal(body.days, 7);
    assert.equal(body.daily.length, 7);
    assert.equal(body.totals.tv.seconds, 180);
    assert.equal(body.totals.tv.activations, 1);
    assert.equal(body.daily.at(-1)?.date, '2026-12-24');
    assert.equal(body.daily.at(-1)?.tv.seconds, 180);
    assert.equal(body.daily.at(-1)?.lights[0]?.seconds, 180);
    assert.equal(body.daily.at(-1)?.lights[0]?.activations, 1);
  });

  test('долгий перерыв не считается временем работы', async () => {
    let at = new Date('2026-12-24T10:00:00');
    const stats = createDeviceStats({
      filePath: null,
      readMedia: async () => media(true, false, false),
      now: () => at,
    });
    await stats.sample();
    at = new Date('2026-12-24T12:00:00');
    await stats.sample();
    const body = stats.summary(1);
    assert.equal(body.daily[0]?.tv.seconds, 0);
  });

  test('чайник: нагрев, поддержание тепла и кипячение', async () => {
    let at = new Date('2026-12-24T10:00:00');
    let status: string | null = 'Нагрев';
    const stats = createDeviceStats({
      filePath: null,
      readKettle: async () => kettle(status),
      now: () => at,
    });
    await stats.sample();
    at = new Date('2026-12-24T10:01:00');
    status = 'Кипячение';
    await stats.sample();
    at = new Date('2026-12-24T10:02:00');
    status = 'Поддержание тепла';
    await stats.sample();
    at = new Date('2026-12-24T10:03:00');
    await stats.sample();
    const body = stats.summary(1);
    assert.equal(body.totals.kettle.heatingSeconds, 120);
    assert.equal(body.totals.kettle.warmSeconds, 60);
    assert.equal(body.totals.kettle.boils, 1);
  });

  test('нет источников — статистика недоступна, а не падает', async () => {
    const stats = createDeviceStats({filePath: null});
    await stats.sample();
    const body = stats.summary(7);
    assert.equal(body.available, false);
    assert.equal(body.lastSampleAt, null);
  });

  test('дни из адреса: по умолчанию 7, не больше 90', () => {
    assert.deepEqual([undefined, 'abc', '0', '3', '999'].map(parseStatsDays), [7, 7, 1, 3, 90]);
  });
});

describe('сводка по дому', () => {
  test('сбой одного раздела не ломает остальные', async () => {
    const body = await buildHomeSummary(
      {
        climate: async () => {
          throw new Error('база молчит');
        },
        energy: () => null,
        media: async () => media(true, false, false),
        kettle: async () => kettle('Ожидание'),
        stats: () => createDeviceStats({filePath: null}).summary(7),
      },
      7,
      () => new Date('2026-12-24T12:00:00.000Z')
    );
    assert.equal(body.climate, null);
    assert.equal(body.devices.media?.tv?.power, 'on');
    assert.equal(body.devices.kettle?.status, 'Ожидание');
    assert.deepEqual(body.errors, ['climate: база молчит']);
    assert.equal(body.generatedAt, '2026-12-24T12:00:00.000Z');
  });
});

test('лампы и переключатели из Home Assistant: техника пропускается', () => {
  const states = toHomeStates([
    {entity_id: 'light.lamp', state: 'on', attributes: {friendly_name: 'Свет в спальне'}},
    {entity_id: 'switch.gostinaia_rozetka_socket', state: 'off', attributes: {friendly_name: 'Холодильник'}},
    {entity_id: 'switch.gostinaia_rozetka_child_lock', state: 'off'},
    {entity_id: 'switch.raspberry_mute', state: 'off'},
    {entity_id: 'switch.xiaomi_ru_920989742_v20_on_p_2_7', state: 'off'},
    {entity_id: 'sensor.x', state: '42'},
  ]);
  assert.deepEqual(states.lights, [{id: 'light.lamp', name: 'Свет в спальне', on: true}]);
  assert.deepEqual(states.switches, [{id: 'switch.gostinaia_rozetka_socket', name: 'Холодильник', on: false}]);
});

describe('статистика голосового ассистента', () => {
  const log = [
    "2026-12-28T20:00:00.100000000Z INFO:linux_voice_assistant.pipeline.standard:Voice event: type=VOICE_ASSISTANT_RUN_START, data={'url': 'http://x'}",
    "2026-12-28T20:00:01.000000000Z INFO:linux_voice_assistant.pipeline.standard:Voice event: type=VOICE_ASSISTANT_STT_END, data={'text': 'включи свет в спальне'}",
    "2026-12-28T20:00:02.000000000Z INFO:linux_voice_assistant.pipeline.standard:Voice event: type=VOICE_ASSISTANT_INTENT_END, data={'conversation_id': 'c1', 'speech': 'Включаю свет'}",
    "2026-12-28T20:00:02.100000000Z INFO:linux_voice_assistant.pipeline.standard:Voice event: type=VOICE_ASSISTANT_RUN_END, data={}",
    "2026-12-28T20:01:00.000000000Z INFO:linux_voice_assistant.pipeline.standard:Voice event: type=VOICE_ASSISTANT_RUN_START, data={'url': 'http://x'}",
    "2026-12-28T20:01:01.000000000Z INFO:linux_voice_assistant.pipeline.standard:Voice event: type=VOICE_ASSISTANT_ERROR, data={'code': 'stt-no-text-recognized', 'message': 'No text recognized'}",
    "2026-12-28T20:01:01.100000000Z INFO:linux_voice_assistant.pipeline.standard:Voice event: type=VOICE_ASSISTANT_RUN_END, data={}",
    "2026-12-28T20:02:00.000000000Z INFO:linux_voice_assistant.pipeline.standard:Voice event: type=VOICE_ASSISTANT_RUN_START, data={'url': 'http://x'}",
    "2026-12-28T20:02:01.000000000Z INFO:linux_voice_assistant.pipeline.standard:Voice event: type=VOICE_ASSISTANT_STT_END, data={'text': 'чайник'}",
    "2026-12-28T20:02:02.000000000Z INFO:linux_voice_assistant.pipeline.standard:Voice event: type=VOICE_ASSISTANT_INTENT_END, data={'conversation_id': 'c2', 'speech': 'Обращение не распознано'}",
    "2026-12-28T20:02:02.100000000Z INFO:linux_voice_assistant.pipeline.standard:Voice event: type=VOICE_ASSISTANT_RUN_END, data={}",
  ].join('\n');

  test('разбирает строки лога и строки питона', () => {
    const lines = parseVoiceLog(log);
    assert.equal(lines.length, 11);
    assert.equal(lines[0].event, 'VOICE_ASSISTANT_RUN_START');
    assert.equal(pyString("{'text': 'включи свет', 'x': 1}", 'text'), 'включи свет');
  });

  test('считает команды, осечки STT и нераспознанные фразы', async () => {
    const stats = createVoiceStats({
      filePath: null,
      readLogs: async () => log,
      now: () => new Date('2026-12-29T01:00:00'),
    });
    await stats.sample();
    const body = stats.summary(7);
    assert.equal(body.available, true);
    assert.equal(body.totals.attempts, 3);
    assert.equal(body.totals.commands, 2);
    assert.equal(body.totals.successful, 1);
    assert.equal(body.totals.failed, 2);
    assert.equal(body.totals.noText, 1);
    assert.deepEqual(body.topPhrases.map((item) => item.text).sort(), ['включи свет в спальне', 'чайник']);
    assert.equal(body.topPhrases.find((item) => item.text === 'чайник')?.failed, 1);
    assert.equal(body.recentFailed.length, 2);
    assert.equal(body.recentFailed.find((event) => event.text === 'чайник')?.response, 'Обращение не распознано');
  });
});
