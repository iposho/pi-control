import assert from 'node:assert/strict';
import type {AddressInfo} from 'node:net';
import {describe, test} from 'node:test';
import express from 'express';
import type {AssistantSession} from '../../../src/api/client.ts';
import {KettleError} from '../kettle/device.ts';
import type {Kettle} from '../kettle/device.ts';
import {createHomeTools} from './home.ts';
import {createAssistantModule} from './index.ts';
import type {ModelReply} from './index.ts';
import {createPriceBook} from './prices.ts';
import {createSettingsStore} from './settings.ts';
import type {Exec} from './tools.ts';

const config = {url: 'http://ha', token: 't', entities: {tv: '', xbox: '', secondTv: ''}};
const exec: Exec = async () => ({ok: true, out: ''});

/** Дом, в котором команды и правда меняют состояние; stuck — устройство на них не реагирует. */
function home() {
  const base = {brightness: null, modes: [], features: 0, volume: null, title: null, watts: 'unknown'};
  const devices = [
    {...base, id: 'light.sign', name: 'Вывеска', room: 'Кухня', state: 'off', modes: ['brightness'], brightness: null as number | null},
    {...base, id: 'light.lamp', name: 'Лампа', room: 'Спальня', state: 'unavailable', modes: ['hs']},
    {...base, id: 'switch.hall_socket', name: 'Розетка', room: 'Гостиная', state: 'off', watts: '12.5'},
    {...base, id: 'media_player.tv', name: 'Телевизор', room: null, state: 'playing', features: 1 | 4 | 256, volume: 0.3 as number | null},
    {...base, id: 'automation.night', name: 'Чужое', room: null, state: 'on'},
  ];
  const calls: string[] = [];
  const flags = {stuck: false, down: false};
  const fetchImpl = (async (url: string, init: {body: string}) => {
    if (flags.down) throw new Error('ECONNREFUSED');
    if (url.endsWith('/template')) return Response.json(devices);
    const body = JSON.parse(init.body) as {entity_id: string; brightness_pct?: number; volume_level?: number};
    const service = url.split('/services/')[1];
    calls.push(`${service} ${init.body}`);
    const device = devices.find((item) => item.id === body.entity_id)!;
    if (!flags.stuck) {
      if (service.endsWith('turn_on')) device.state = 'on';
      if (service.endsWith('turn_off')) device.state = 'off';
      if (service.endsWith('media_pause')) device.state = 'paused';
      if (body.brightness_pct) device.brightness = Math.round(body.brightness_pct * 2.55);
      if (body.volume_level !== undefined) device.volume = body.volume_level;
    }
    return Response.json([]);
  }) as unknown as typeof fetch;

  const water = {status: 'Режим ожидания', heats: true, lifted: false, target: 0};
  const kettle: Kettle = {
    state: async () => ({online: true, status: water.status, temperature: 40, lifted: water.lifted}),
    async boil({boilTemperature}) {
      if (water.lifted) throw new KettleError(409, 'Чайник снят с базы');
      water.target = boilTemperature;
      if (water.heats) water.status = 'Нагрев';
    },
    keepWarm: async () => {},
    stop: async () => void (water.status = 'Режим ожидания'),
    readyAt: async () => null,
  };
  const tools = createHomeTools({config, kettle, fetchImpl, pause: async () => {}});
  const tool = (name: string) => tools.find((item) => item.name === name)!;
  return {devices, calls, flags, water, tools, tool};
}

describe('устройства дома', () => {
  test('модель видит только лампы, розетки, плееры и чайник', async () => {
    const {tool} = home();
    const seen = JSON.parse(await tool('home_devices').run({}, exec));
    assert.deepEqual(seen.devices.map((item: {id: string}) => item.id), ['light.sign', 'light.lamp', 'switch.hall_socket', 'media_player.tv']);
    assert.equal(seen.devices[1].state, 'не на связи');
    assert.equal(seen.devices[2].state, 'выключено, 12.5 Вт');
    assert.deepEqual(seen.devices[3].actions, ['off', 'pause', 'louder', 'quieter', 'volume']);
    assert.equal(seen.kettle.temperature, 40);
  });

  test('чужое, неизвестное и то, чего устройство не умеет, не предлагается', async () => {
    const {tool} = home();
    assert.equal(await tool('home_socket').describe({id: 'automation.night', on: false}), null);
    assert.equal(await tool('home_socket').describe({id: 'light.sign', on: false}), null);
    assert.equal(await tool('home_light').describe({id: 'light.sign', on: true, color: '#ff0000'}), null);
    assert.equal(await tool('home_light').describe({id: 'light.sign', on: true, brightness: 0}), null);
    assert.equal(await tool('home_player').describe({id: 'media_player.tv', action: 'next'}), null);
    assert.equal(await tool('home_player').describe({id: 'media_player.tv', action: 'constructor'}), null);
    assert.equal(await tool('home_kettle').describe({action: 'heat', temperature: 120}), null);
    assert.equal(await tool('home_light').describe({id: 'light.sign', on: true, brightness: 40}), 'Включить: Вывеска (Кухня), яркость 40 %');
  });

  test('итог — по состоянию устройства, а не по отправленной команде', async () => {
    const {tool, calls, flags} = home();
    assert.match(await tool('home_light').run({id: 'light.sign', on: true, brightness: 40}, exec), /^Готово\. Вывеска \(Кухня\): включено, яркость 40 %/);
    assert.match(await tool('home_player').run({id: 'media_player.tv', action: 'volume', volume: 15}, exec), /^Готово.*громкость 15 %/);
    assert.deepEqual(calls, [
      'light/turn_on {"entity_id":"light.sign","brightness_pct":40}',
      'media_player/volume_set {"entity_id":"media_player.tv","volume_level":0.15}',
    ]);
    assert.match(await tool('home_light').run({id: 'light.lamp', on: true}, exec), /^Команда завершилась с ошибкой\n.*не на связи/);
    flags.stuck = true;
    assert.match(await tool('home_socket').run({id: 'switch.hall_socket', on: true}, exec), /^Команда завершилась с ошибкой\n.*выключено/);
    flags.down = true;
    assert.match(await tool('home_devices').run({}, exec), /Home Assistant не отвечает/);
  });

  test('чайник: успех только если пошёл нагрев', async () => {
    const {tool, water} = home();
    const kettle = tool('home_kettle');
    assert.equal(kettle.immediate?.({action: 'heat'}), false);
    assert.equal(kettle.immediate?.({action: 'stop'}), true);
    assert.match(await kettle.run({action: 'heat', temperature: 80}, exec), /^Готово: чайник греется до 80/);
    assert.equal(water.target, 80);
    assert.match(await kettle.run({action: 'stop'}, exec), /^Готово: чайник не греет/);
    water.heats = false;
    assert.match(await kettle.run({action: 'heat'}, exec), /^Команда завершилась с ошибкой\nчайник не начал греть/);
    water.lifted = true;
    assert.match(await kettle.run({action: 'heat'}, exec), /снят с базы/);
  });
});

describe('устройства дома в разговоре', () => {
  const usage = {input_tokens: 1, output_tokens: 1};
  const call = (id: string, name: string, input: object) => ({type: 'tool_use', id, name, input}) as ModelReply['content'][number];
  const say = (text: string) => ({type: 'text', text}) as ModelReply['content'][number];

  test('свет переключается сразу, розетка ждёт кнопки', async () => {
    const {tools, calls} = home();
    const replies: ModelReply[] = [
      {content: [call('a', 'home_light', {id: 'light.sign', on: true}), call('b', 'home_socket', {id: 'switch.hall_socket', on: true})], stop_reason: 'tool_use', usage},
      {content: [say('Готово.')], stop_reason: 'end_turn', usage},
    ];
    const systems: string[] = [];
    const settings = createSettingsStore(null);
    settings.update({keys: {...settings.get().keys, anthropic: `sk-ant-${'x'.repeat(40)}`}});
    const assistant = createAssistantModule({
      settingsFile: null, usageFile: null, settings, homeTools: tools,
      prices: createPriceBook({filePath: null, fetch: async () => { throw new Error('сеть выключена'); }}),
      client: {
        async send(_key, params) {
          systems.push(String(params.system));
          return replies.shift()!;
        },
        check: async () => {},
      },
    });
    const app = express();
    app.use((_req, res, next) => {
      res.locals.user = {id: 'u', email: 'u@b.test', role: 'admin'};
      next();
    });
    const server = app.use(assistant.createRouter()).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const http = async (method: string, url: string, body?: unknown): Promise<AssistantSession> =>
      (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${url}`, {
        method, headers: {'content-type': 'application/json'}, ...(body ? {body: JSON.stringify(body)} : {}),
      })).json() as Promise<AssistantSession>;
    const settled = async (id: string) => {
      for (let i = 0; i < 200; i++) {
        const state = await http('GET', `/sessions/${id}`);
        if (state.status !== 'working') return state;
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      throw new Error('помощник не ответил');
    };
    try {
      const {id} = await http('POST', '/sessions');
      await http('POST', `/sessions/${id}/message`, {text: 'включи свет и розетку'});
      const waiting = await settled(id);
      const actions = waiting.items.filter((item) => item.kind === 'action');
      assert.deepEqual(actions.map((item) => [item.text, item.state]), [
        ['Включить: Вывеска (Кухня)', 'done'],
        ['Включить розетку: Розетка (Гостиная)', 'pending'],
      ]);
      assert.deepEqual(calls, ['light/turn_on {"entity_id":"light.sign"}']);
      await http('POST', `/sessions/${id}/decide`, {decisions: [{id: actions[1].id, approve: true}]});
      const done = await settled(id);
      assert.equal(done.items.find((item) => item.id === actions[1].id)?.state, 'done');
      assert.equal(calls.length, 2);
      assert.match(systems[0], /home_devices/);
    } finally {
      server.close();
    }
  });
});
