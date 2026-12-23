import assert from 'node:assert/strict';
import type {AddressInfo} from 'node:net';
import {describe, test} from 'node:test';
import {createApp} from '../../app.ts';
import {createAssistantModule} from './index.ts';
import type {ModelReply} from './index.ts';
import {buildContent} from './attachments.ts';
import {BUILTIN, createPriceBook, parsePrices} from './prices.ts';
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
        prices: createPriceBook({filePath: null, fetch: async () => { throw new Error('сеть выключена'); }}),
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
  const ids: Record<string, string> = {};
  const http = async (method: string, url: string, body?: unknown, token = 'owner'): Promise<Response> => {
    if (/^\/(message|decide|conversation)$/.test(url)) {
      ids[token] ??= (await (await http('POST', '/sessions', undefined, token)).json()).id;
      url = `/sessions/${ids[token]}${url === '/conversation' ? '' : url}`;
    }
    return fetch(`${base}${url}`, {
      method,
      headers: {authorization: `Bearer ${token}`, 'content-type': 'application/json'},
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  };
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
      assert.ok(Math.abs(t.meter.monthCostUsd() - 2 * costOf(BUILTIN[0], usage)) < 1e-12);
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
      t.meter.record(BUILTIN[3], {input_tokens: 1_000_000});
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
    assert.equal(costOf(BUILTIN[3], {input_tokens: 1e6, output_tokens: 1e6}), 24);
  });

  test('сессии: у каждого свои, модель меняется, рассуждения видны', async () => {
    const t = await start([
      {content: [{type: 'thinking', thinking: 'Думаю над ответом.', signature: 's'} as ModelReply['content'][number], text('Привет!')], stop_reason: 'end_turn', usage},
    ]);
    try {
      t.settings.update({apiKey: KEY});
      const created = await (await t.http('POST', '/sessions')).json();
      assert.equal(created.model, 'claude-haiku-5-5', 'по умолчанию — самая дешёвая модель');
      assert.equal((await t.http('GET', `/sessions/${created.id}`, undefined, 'admin')).status, 404);
      assert.equal((await t.http('PATCH', `/sessions/${created.id}`, {model: 'gpt-4'})).status, 400);
      const patched = await (await t.http('PATCH', `/sessions/${created.id}`, {model: 'claude-sonnet-5-6', effort: 'xhigh'})).json();
      assert.deepEqual([patched.model, patched.effort], ['claude-sonnet-5-6', 'xhigh']);
      await t.http('POST', `/sessions/${created.id}/message`, {text: 'привет, как дела'});
      let state;
      for (let i = 0; i < 100; i++) {
        state = await (await t.http('GET', `/sessions/${created.id}`)).json();
        if (state.status !== 'working') break;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.deepEqual(state.items.map((item: {kind: string}) => item.kind), ['user', 'thinking', 'assistant']);
      const list = await (await t.http('GET', '/sessions')).json();
      assert.deepEqual([list.length, list[0].title], [1, 'привет, как дела']);
      assert.equal((await t.http('GET', '/sessions', undefined, 'admin').then((r) => r.json())).length, 0);
      assert.equal((await t.http('DELETE', `/sessions/${created.id}`)).status, 200);
      const models = await (await t.http('GET', '/models')).json();
      assert.equal(models.source, 'встроенные');
      assert.equal(models.models[0].id, 'claude-haiku-5-5');
    } finally {
      await t.close();
    }
  });

  test('вложения: картинка, PDF, текст; лишнее отклоняется', () => {
    const b64 = (value: string) => Buffer.from(value).toString('base64');
    const built = buildContent('что тут?', [
      {name: 'screen.png', mediaType: 'image/png', data: b64('png')},
      {name: 'doc.pdf', mediaType: 'application/pdf', data: b64('pdf')},
      {name: 'app.log', mediaType: '', data: b64('строка журнала')},
    ]);
    assert.ok(!('error' in built));
    assert.deepEqual(built.content.map((block) => block.type), ['image', 'document', 'text', 'text']);
    assert.match((built.content[2] as {text: string}).text, /Файл «app.log»:[\s\S]*строка журнала/);
    assert.deepEqual(built.names, ['screen.png', 'doc.pdf', 'app.log']);
    assert.ok('error' in buildContent('', []));
    assert.ok('error' in buildContent('x', [{name: 'a.zip', mediaType: 'application/zip', data: b64('zip')}]));
    assert.ok('error' in buildContent('x', [{name: 'a.png', mediaType: 'image/png', data: 'не base64!'}]));
    assert.ok('error' in buildContent('x', Array(7).fill({name: 'a.txt', mediaType: 'text/plain', data: b64('a')})));
    assert.ok(!('error' in buildContent('', [{name: 'a.txt', mediaType: 'text/plain', data: b64('a')}])));
  });

  test('тарифы из справочника: берутся известные модели, мусор пропускается', async () => {
    const json = {
      'claude-haiku-5-5': {input_cost_per_token: 2e-7, output_cost_per_token: 1e-6, cache_read_input_token_cost: 2e-8},
      'claude-opus-5-6': {input_cost_per_token: 'дорого'},
      'gpt-x': {input_cost_per_token: 1e-6, output_cost_per_token: 1e-6},
    };
    assert.deepEqual(parsePrices(json), {'claude-haiku-5-5': {input: 0.2, output: 1, cacheRead: 0.02, cacheWrite: 0.25}});
    assert.deepEqual(parsePrices(null), {});
    const book = createPriceBook({filePath: null, fetch: (async () => Response.json(json)) as typeof fetch});
    assert.equal(book.get('claude-haiku-5-5').input, 0.1);
    assert.equal(await book.refresh(), true);
    assert.equal(book.get('claude-haiku-5-5').input, 0.2);
    assert.equal(book.get('claude-opus-5-6').input, 4, 'без данных остаётся встроенная цена');
    assert.equal(book.info().source, 'справочник');
  });
});
