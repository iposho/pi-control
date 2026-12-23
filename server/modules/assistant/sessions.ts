import {chmodSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import type Anthropic from '@anthropic-ai/sdk';
import type {AssistantItem} from '../../../src/api/client.ts';
import type {Effort} from './settings.ts';

export interface PendingAction {
  itemId: string;
  toolUseId: string;
  name: string;
  input: Record<string, unknown>;
}

export interface Session {
  id: string;
  userId: string;
  title: string;
  model: string;
  effort: Effort;
  createdAt: string;
  updatedAt: string;
  status: 'idle' | 'working' | 'waiting' | 'error';
  messages: Anthropic.Beta.BetaMessageParam[];
  items: AssistantItem[];
  pending: PendingAction[];
  /** Результаты чтения из того же хода: уйдут модели вместе с решениями по действиям. */
  held: Anthropic.Beta.BetaToolResultBlockParam[];
  error: string | null;
}

export interface SessionStore {
  list(userId: string): Session[];
  get(userId: string, id: string): Session | null;
  create(userId: string, model: string, effort: Effort): Session;
  /** Записывает разговор на диск: он переживает перезапуск сервера. */
  save(session: Session): void;
  remove(userId: string, id: string): void;
}

const MAX_PER_USER = 50;

export function createSessionStore(dir: string | null): SessionStore {
  const sessions = new Map<string, Session>();
  const fileOf = (id: string) => path.join(dir ?? '', `${id}.json`);

  if (dir) {
    mkdirSync(dir, {recursive: true, mode: 0o700});
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.json')) continue;
      try {
        const session = JSON.parse(readFileSync(path.join(dir, name), 'utf8')) as Session;
        if (typeof session.id !== 'string' || typeof session.userId !== 'string') continue;
        if (session.status === 'working') {
          // Сервер перезапустился посреди ответа: незавершённый ход отбрасывается.
          session.status = 'error';
          session.error = 'Сервер был перезапущен, пока помощник отвечал. Повторите вопрос.';
          while (session.messages.length > 0 && session.messages.at(-1)?.role !== 'assistant') session.messages.pop();
          const last = session.messages.at(-1);
          if (last && Array.isArray(last.content) && last.content.some((block) => block.type === 'tool_use')) {
            session.messages.pop();
          }
          while (session.messages.length > 0 && session.messages.at(-1)?.role !== 'assistant') session.messages.pop();
        }
        sessions.set(session.id, session);
      } catch {
        // Повреждённый файл разговора пропускается.
      }
    }
  }

  const store: SessionStore = {
    list: (userId) =>
      [...sessions.values()]
        .filter((session) => session.userId === userId)
        .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)),
    get(userId, id) {
      const session = sessions.get(id);
      return session && session.userId === userId ? session : null;
    },
    create(userId, model, effort) {
      const mine = store.list(userId);
      // Самые старые разговоры уступают место новым.
      for (const old of mine.slice(MAX_PER_USER - 1)) {
        if (old.status !== 'working') store.remove(userId, old.id);
      }
      const at = new Date().toISOString();
      const session: Session = {
        id: randomUUID(),
        userId,
        title: 'Новый разговор',
        model,
        effort,
        createdAt: at,
        updatedAt: at,
        status: 'idle',
        messages: [],
        items: [],
        pending: [],
        held: [],
        error: null,
      };
      sessions.set(session.id, session);
      store.save(session);
      return session;
    },
    save(session) {
      session.updatedAt = new Date().toISOString();
      if (!dir) return;
      try {
        // В разговоре могут быть вложения и вывод команд: файл закрыт для других пользователей системы.
        writeFileSync(fileOf(session.id), JSON.stringify(session), {mode: 0o600});
        chmodSync(fileOf(session.id), 0o600);
      } catch (error) {
        console.error('[assistant] не удалось сохранить разговор:', error);
      }
    },
    remove(userId, id) {
      if (!store.get(userId, id)) return;
      sessions.delete(id);
      if (dir) rmSync(fileOf(id), {force: true});
    },
  };
  return store;
}
