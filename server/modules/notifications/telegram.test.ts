import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createNotificationsModule} from './index.ts';
import {createTelegramSender, readTelegramTarget} from './telegram.ts';

const TOKEN = '123456:AAbb-cc_dd';

test('адрес в Telegram: из своих переменных или из файла настроек бота', () => {
  assert.deepEqual(readTelegramTarget({TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: '42'}), {token: TOKEN, chatId: '42'});
  const file = `# бот\nTELEGRAM_BOT_TOKEN="${TOKEN}"\nALLOWED_USER_IDS=111, 222\n`;
  assert.deepEqual(readTelegramTarget({TELEGRAM_ENV_FILE: '/x/.env'}, () => file), {token: TOKEN, chatId: '111'});
  // Свой чат важнее списка из файла бота.
  assert.equal(readTelegramTarget({TELEGRAM_ENV_FILE: '/x/.env', TELEGRAM_CHAT_ID: '-100500'}, () => file)?.chatId, '-100500');
});

test('адрес в Telegram: без токена, без чата и при нечитаемом файле — не настроено', () => {
  assert.equal(readTelegramTarget({}), null);
  assert.equal(readTelegramTarget({TELEGRAM_BOT_TOKEN: TOKEN}), null);
  assert.equal(readTelegramTarget({TELEGRAM_BOT_TOKEN: 'мусор', TELEGRAM_CHAT_ID: '42'}), null);
  assert.equal(
    readTelegramTarget({TELEGRAM_ENV_FILE: '/нет'}, () => {
      throw new Error('ENOENT');
    }),
    null
  );
});

test('отправка в Telegram: тихое сообщение нужному чату, в ошибке нет токена', async () => {
  const calls: {url: string; body: unknown}[] = [];
  const ok = (async (url: string, init: {body: string}) => {
    calls.push({url, body: JSON.parse(init.body)});
    return {ok: true, status: 200};
  }) as unknown as typeof fetch;
  await createTelegramSender({token: TOKEN, chatId: '42'}, ok)('Pi Control запущен');
  assert.equal(calls[0].url, `https://api.telegram.org/bot${TOKEN}/sendMessage`);
  assert.deepEqual(calls[0].body, {chat_id: '42', text: 'Pi Control запущен', disable_notification: true});

  const fail = (async () => ({ok: false, status: 403})) as unknown as typeof fetch;
  await assert.rejects(createTelegramSender({token: TOKEN, chatId: '42'}, fail)('x'), (error: Error) => {
    assert.match(error.message, /403/);
    assert.ok(!error.message.includes(TOKEN));
    return true;
  });
});

test('остановка сервера: при подключённом Telegram пуш не уходит', async () => {
  const pushes: unknown[] = [];
  const texts: string[] = [];
  const module = createNotificationsModule({
    store: {
      list: () => [{userId: 'u', subscription: {endpoint: 'https://push.example/1', keys: {p256dh: 'a', auth: 'b'}}, prefs: null}],
      save: () => {},
      remove: () => {},
      setPrefs: () => {},
    } as never,
    publicKey: 'key',
    send: async (...args: unknown[]) => {
      pushes.push(args);
      return 'ok' as never;
    },
    readSnapshot: async () => ({}) as never,
    lifecycle: {
      uptimeSeconds: () => 10_000,
      telegram: async (text) => {
        texts.push(text);
      },
    },
  });
  await module.onShutdown?.();
  assert.equal(pushes.length, 0);
  assert.deepEqual(texts, ['Pi Control останавливается\nСервер получил команду на остановку или перезапуск.']);
});

test('история уведомлений: новые не прочитаны, их можно прочитать, удалить и очистить', async () => {
  const {createPushStore} = await import('./store.ts');
  const store = createPushStore(null);
  for (const title of ['a', 'b', 'c']) store.remember({at: '2026-12-24T10:00:00Z', kind: 'scripts', title, body: '', sent: 0});
  const [c, b, a] = store.history();
  assert.deepEqual([c.title, c.read, typeof c.id], ['c', false, 'string']);
  assert.equal(store.markRead([a.id, 'нет такого']), 1);
  assert.equal(store.history().filter((item) => !item.read).length, 2);
  assert.equal(store.markRead(), 2);
  assert.equal(store.markRead(), 0);
  assert.equal(store.forget([b.id]), 1);
  assert.deepEqual(store.history().map((item) => item.title), ['c', 'a']);
  assert.equal(store.forget(), 2);
  assert.equal(store.history().length, 0);
});
