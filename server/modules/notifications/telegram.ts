import {readFileSync} from 'node:fs';

export interface TelegramTarget {
  token: string;
  chatId: string;
}

export type TelegramSender = (text: string) => Promise<void>;

/** Значение переменной из файла вида KEY=value; кавычки вокруг значения снимаются. */
export function readEnvValue(text: string, key: string): string {
  for (const line of text.split('\n')) {
    const match = /^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (match && match[1] === key) return match[2].replace(/^(['"])(.*)\1$/, '$2').trim();
  }
  return '';
}

/**
 * Куда писать администратору в Telegram.
 * Токен и чат задаются в .env приложения (TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID)
 * либо берутся из файла настроек бота (TELEGRAM_ENV_FILE): токен и первый из ALLOWED_USER_IDS.
 */
export function readTelegramTarget(
  env: Record<string, string | undefined>,
  readFile: (file: string) => string = (file) => readFileSync(file, 'utf8')
): TelegramTarget | null {
  let token = env.TELEGRAM_BOT_TOKEN?.trim() ?? '';
  let chatId = env.TELEGRAM_CHAT_ID?.trim() ?? '';
  const file = env.TELEGRAM_ENV_FILE?.trim();
  if (file && (!token || !chatId)) {
    try {
      const text = readFile(file);
      token ||= readEnvValue(text, 'TELEGRAM_BOT_TOKEN');
      chatId ||= readEnvValue(text, 'ALLOWED_USER_IDS').split(',')[0]?.trim() ?? '';
    } catch {
      console.error('[notifications] файл настроек Telegram не прочитан:', file);
    }
  }
  if (!/^\d+:[\w-]+$/.test(token) || !/^-?\d+$/.test(chatId)) return null;
  return {token, chatId};
}

export function createTelegramSender(
  target: TelegramTarget,
  request: typeof fetch = fetch,
  timeoutMs = 5_000
): TelegramSender {
  return async (text) => {
    const response = await request(`https://api.telegram.org/bot${target.token}/sendMessage`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({chat_id: target.chatId, text, disable_notification: true}),
      signal: AbortSignal.timeout(timeoutMs),
    });
    // Текст ответа не выводим целиком: в адресе запроса токен, в ошибке его быть не должно.
    if (!response.ok) throw new Error(`Telegram ответил ${response.status}`);
  };
}
