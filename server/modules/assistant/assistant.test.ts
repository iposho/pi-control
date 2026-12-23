import assert from 'node:assert/strict';
import type {AddressInfo} from 'node:net';
import {describe, test} from 'node:test';
import {createApp} from '../../app.ts';
import {createAssistantModule} from './index.ts';
import type {ModelReply} from './index.ts';
import {createSettingsStore} from './settings.ts';
import {TOOLS} from './tools.ts';
import {costOf, createUsageMeter} from './usage.ts';

const KEY = `sk-ant-${'x'.repeat(40)}`;
const usage = {input_tokens: 1000, output_tokens: 100};
const text = (value: string) => ({type: 'text', text: value}) as ModelReply['content'][number];
const call = (id: string, name: string, input: object) =>
  ({type: 'tool_use', id, name, input}) as ModelReply['content'][number];

async function start(replies: ModelReply[]) {
  const settings = createSettingsStore(null);
  const meter = createUsageMeter(null);
  const sent: {messages: unknown[]}[] = [];
  const ran: string[] = [];
  const app = createApp({
    verifier: async (token) => (token === 'owner' || token === 'admin' ? {id: token, email: `${token}@b.test`} : null),
    gateway: {signIn: async () => null, refresh: async () => null, signOut: async () => {}},
    roles: new Map([
      ['owner@b.test', 'superuser' as const],
      ['admin@b.test', 'admin' as const],
    ]),
    modules: [
      createAssistantModule({
        settingsFile: null,
        usageFile: null,
        settings,
        usage: meter,
        client: {
          async send(_key, params) {
            sent.push({messages: structuredClone(params.messages)});
            const reply = replies.shift();
            if (!reply) throw new Error('нет ответа');
            return reply;
          },
          async check(key) {
            if (key !== KEY) throw new Error('плохой ключ');
          },
        },
        exec: async (command, args) => {
          ran.push([command, ...args].join(' '));
          return {ok: true, out: 'вывод команды'};
        },
      }),
    ],
    staticDir: null,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/assistant`;
  const http = (method: string, url: string, body?: unknown, token = 'owner') =>
    fetch(`${base}${url}`, {
      method,
      headers: {authorization: `Bearer ${token}`, 'content-type': 'application/json'},
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const settled = async (token = 'owner') => {
    for (let i = 0; i < 100; i++) {
      const state = await (await http('GET', '/conversation', undefined, token)).json();
      if (state.status !== 'working') return state;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('помощник не ответил');
  };
  return {http, settled, sent, ran, settings, meter, close: () => new Promise((resolve) => server.close(resolve))};
}

describe('помощник', () => {
  test('ключ проверяется перед сохранением и не возвращается; менять может суперпользователь', async () => {
    const t = await start([]);
    try {
      assert.equal((await t.http('POST', '/message', {text: 'привет'})).status, 400);
      assert.equal((await t.http('PUT', '/settings', {apiKey: KEY}, 'admin')).status, 403);
      assert.equal((await t.http('PUT', '/settings', {apiKey: `sk-ant-${'y'.repeat(40)}`})).status, 400);
      assert.equal(t.settings.get().apiKey, null);
      assert.equal((await t.http('PUT', '/settings', {model: 'gpt'})).status, 400);
      assert.equal((await t.http('PUT', '/settings', {apiKey: KEY, model: 'claude-sonnet-5-6', monthlyLimitUsd: 3})).status, 200);
      const body = await (await t.http('GET', '/settings', undefined, 'admin')).text();
      assert.ok(!body.includes(KEY));
      const view = JSON.parse(body);
      assert.equal(view.keyHint, '…xxxx');
      assert.equal(view.model, 'claude-sonnet-5-6');
      assert.equal(view.canEdit, false);
      assert.equal((await t.http('POST', '/settings/test')).status, 200);
    } finally {
      await t.close();
    }
  });

  test('чтение выполняется сразу, действие ждёт кнопки; расход считается', async () => {
    const t = await start([
      {content: [text('Посмотрю контейнеры.'), call('t1', 'list_containers', {}), call('t2', 'container_action', {name: 'n8n', action: 'restart'})], stop_reason: 'tool_use', usage},
      {content: [text('Перезапустил n8n.')], stop_reason: 'end_turn', usage},
    ]);
    try {
      t.settings.update({apiKey: KEY});
      assert.equal((await t.http('POST', '/message', {text: 'перезапусти n8n'})).status, 202);
      const waiting = await t.settled();
      assert.equal(waiting.status, 'waiting');
      const action = waiting.items.find((item: {kind: string}) => item.kind === 'action');
      assert.deepEqual({text: action.text, state: action.state}, {text: 'Перезапустить контейнер n8n', state: 'pending'});
      assert.ok(t.ran.some((line) => line.startsWith('docker ps')));
      assert.ok(!t.ran.includes('docker restart n8n'), 'без подтверждения действие не выполняется');
      assert.equal((await t.http('POST', '/message', {text: 'ещё'})).status, 409);
      assert.equal((await t.http('POST', '/decide', {decisions: []})).status, 400);

      assert.equal((await t.http('POST', '/decide', {decisions: [{id: action.id, approve: true}]})).status, 202);
      const done = await t.settled();
      assert.equal(done.status, 'idle');
      assert.ok(t.ran.includes('docker restart n8n'));
      assert.equal(done.items.find((item: {kind: string}) => item.kind === 'action').state, 'done');
      assert.equal(done.items.at(-1).text, 'Перезапустил n8n.');
      // Оба результата инструментов уходят модели одним сообщением.
      const last = t.sent[1].messages.at(-1) as {content: {tool_use_id: string}[]};
      assert.deepEqual(last.content.map((block) => block.tool_use_id), ['t1', 't2']);
      assert.equal(t.meter.summary().month.requests, 2);
      const report = await (await t.http('GET', '/usage')).json();
      assert.equal(report.creditUsd, 100);
      assert.ok(Math.abs(report.remainingUsd - (100 - report.month.costUsd)) < 1e-9 && report.remainingUsd < 100);
      assert.ok(Math.abs(t.meter.monthCostUsd() - 2 * costOf('claude-opus-5-6', usage)) < 1e-12);
    } finally {
      await t.close();
    }
  });

  test('отклонённое действие не выполняется; администратор не подтверждает установку', async () => {
    const t = await start([
      {content: [call('t1', 'install_package', {name: 'htop'})], stop_reason: 'tool_use', usage},
      {content: [text('Хорошо, не ставлю.')], stop_reason: 'end_turn', usage},
    ]);
    try {
      t.settings.update({apiKey: KEY});
      await t.http('POST', '/message', {text: 'поставь htop'}, 'admin');
      const waiting = await t.settled('admin');
      const id = waiting.items.find((item: {kind: string}) => item.kind === 'action').id;
      assert.equal((await t.http('POST', '/decide', {decisions: [{id, approve: true}]}, 'admin')).status, 403);
      assert.equal((await t.http('POST', '/decide', {decisions: [{id, approve: false}]}, 'admin')).status, 202);
      const done = await t.settled('admin');
      assert.equal(done.items.find((item: {kind: string}) => item.kind === 'action').state, 'rejected');
      assert.deepEqual(t.ran, []);
      const last = t.sent[1].messages.at(-1) as {content: {is_error: boolean}[]};
      assert.equal(last.content[0].is_error, true);
    } finally {
      await t.close();
    }
  });

  test('потолок расхода останавливает помощника до обращения к модели', async () => {
    const t = await start([]);
    try {
      t.settings.update({apiKey: KEY, monthlyLimitUsd: 0.001});
      t.meter.record('claude-opus-5-6', {input_tokens: 1_000_000});
      await t.http('POST', '/message', {text: 'привет'});
      const state = await t.settled();
      assert.equal(state.status, 'idle');
      assert.match(state.items.at(-1).text, /потолок расхода/);
      assert.equal(t.sent.length, 0);
    } finally {
      await t.close();
    }
  });

  test('опасные цели и неверные данные отсекаются до подтверждения', () => {
    const tool = (name: string) => TOOLS.find((item) => item.name === name)!;
    assert.equal(tool('remove_package').describe({name: 'sudo'}), null);
    assert.equal(tool('remove_package').describe({name: 'docker-ce'}), null);
    assert.equal(tool('remove_package').describe({name: 'htop'}), 'Удалить пакет htop');
    assert.equal(tool('install_package').describe({name: 'htop; rm -rf /'}), null);
    assert.equal(tool('install_package').describe({name: '-o'}), null);
    assert.equal(tool('container_action').describe({name: 'supabase-db', action: 'stop'}), null);
    assert.equal(tool('clean_disk').describe({mode: 'всё'}), null);
    assert.equal(costOf('claude-opus-5-6', {input_tokens: 1e6, output_tokens: 1e6}), 24);
  });
});
