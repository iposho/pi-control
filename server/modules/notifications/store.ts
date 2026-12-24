import {randomUUID} from 'node:crypto';
import {chmodSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import type {NotificationSettings} from '../../../src/context/AppContext.tsx';
import {INITIAL_STATE} from './rules.ts';
import type {RuleState} from './rules.ts';

export interface PushSubscriptionData {
  endpoint: string;
  keys: {p256dh: string; auth: string};
}

export interface StoredSubscription extends PushSubscriptionData {
  userId: string;
  prefs: NotificationSettings;
  createdAt: string;
  /** Тихие часы этого устройства по часам сервера; нет — уведомления приходят всегда. */
  quiet?: QuietHours | null;
  /** Сколько несрочных уведомлений придержано в тихие часы. */
  held?: number;
}

/** «23:00»–«08:00»; может переходить через полночь. */
export interface QuietHours {
  from: string;
  to: string;
}

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

/** Отправленное уведомление: что случилось и скольким устройствам дошло. */
export interface SentNotification {
  /** Номер записи: по нему уведомление отмечают прочитанным и удаляют. */
  id: string;
  /** Прочитано ли. Отметка общая для всех, кто входит в приложение. */
  read: boolean;
  at: string;
  kind: string;
  title: string;
  body: string;
  sent: number;
}

/** Сколько уведомлений помнить. */
export const HISTORY_SIZE = 200;

interface FileShape {
  vapid: VapidKeys | null;
  subscriptions: StoredSubscription[];
  rules: RuleState;
  history: SentNotification[];
}

export interface PushStore {
  /** Ключи сервера для push: создаются один раз и хранятся в файле. */
  vapid(generate: () => VapidKeys): VapidKeys;
  list(): StoredSubscription[];
  listFor(userId: string): StoredSubscription[];
  upsert(subscription: StoredSubscription): void;
  remove(endpoint: string, userId?: string): boolean;
  /** Запоминает, сколько уведомлений придержано для подписки. */
  setHeld(endpoint: string, held: number): void;
  rules(): RuleState;
  setRules(state: RuleState): void;
  /** Что сервер сообщал, новые сверху. */
  history(): SentNotification[];
  remember(item: Omit<SentNotification, 'id' | 'read'>): void;
  /** Отмечает прочитанными названные записи; без списка — все. Возвращает, сколько изменилось. */
  markRead(ids?: string[]): number;
  /** Удаляет названные записи; без списка — все. Возвращает, сколько удалено. */
  forget(ids?: string[]): number;
}

export const MAX_SUBSCRIPTIONS_PER_USER = 10;

/** Хранилище в файле; filePath = null — только в памяти (тесты). */
export function createPushStore(filePath: string | null): PushStore {
  let data: FileShape = {vapid: null, subscriptions: [], rules: {...INITIAL_STATE}, history: []};

  if (filePath) {
    try {
      const stored = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<FileShape>;
      data = {
        vapid: stored.vapid ?? null,
        subscriptions: Array.isArray(stored.subscriptions) ? stored.subscriptions : [],
        rules: {...INITIAL_STATE, ...(stored.rules ?? {})},
        // Записи, сделанные до появления отметок, получают номер и считаются прочитанными.
        history: (Array.isArray(stored.history) ? stored.history : []).map((item) => ({
          ...item,
          id: typeof item.id === 'string' ? item.id : randomUUID(),
          read: typeof item.read === 'boolean' ? item.read : true,
        })),
      };
    } catch {
      // Файла ещё нет — начинаем с пустого.
    }
  }

  const save = () => {
    if (!filePath) return;
    try {
      mkdirSync(path.dirname(filePath), {recursive: true});
      // В файле закрытый ключ сервера: доступ только владельцу.
      writeFileSync(filePath, JSON.stringify(data), {mode: 0o600});
      chmodSync(filePath, 0o600);
    } catch (error) {
      console.error('[notifications] не удалось сохранить данные:', error);
    }
  };

  return {
    vapid(generate) {
      if (!data.vapid) {
        data.vapid = generate();
        save();
      }
      return data.vapid;
    },
    list: () => [...data.subscriptions],
    listFor: (userId) => data.subscriptions.filter((s) => s.userId === userId),
    upsert(subscription) {
      // Придержанное в тихие часы не теряется, когда устройство обновляет свой выбор.
      const held = data.subscriptions.find((s) => s.endpoint === subscription.endpoint)?.held ?? 0;
      data.subscriptions = data.subscriptions.filter((s) => s.endpoint !== subscription.endpoint);
      data.subscriptions.push({...subscription, held});
      // У одного человека остаются самые новые подписки.
      const own = data.subscriptions.filter((s) => s.userId === subscription.userId);
      const extra = own.slice(0, Math.max(0, own.length - MAX_SUBSCRIPTIONS_PER_USER));
      data.subscriptions = data.subscriptions.filter((s) => !extra.includes(s));
      save();
    },
    remove(endpoint, userId) {
      const before = data.subscriptions.length;
      data.subscriptions = data.subscriptions.filter(
        (s) => !(s.endpoint === endpoint && (userId === undefined || s.userId === userId))
      );
      if (data.subscriptions.length === before) return false;
      save();
      return true;
    },
    setHeld(endpoint, held) {
      const subscription = data.subscriptions.find((s) => s.endpoint === endpoint);
      if (!subscription || (subscription.held ?? 0) === held) return;
      subscription.held = held;
      save();
    },
    rules: () => data.rules,
    setRules(state) {
      data.rules = state;
      save();
    },
    history: () => [...data.history],
    remember(item) {
      data.history = [{...item, id: randomUUID(), read: false}, ...data.history].slice(0, HISTORY_SIZE);
      save();
    },
    markRead(ids) {
      const wanted = ids ? new Set(ids) : null;
      let changed = 0;
      data.history = data.history.map((item) => {
        if (item.read || (wanted && !wanted.has(item.id))) return item;
        changed++;
        return {...item, read: true};
      });
      if (changed) save();
      return changed;
    },
    forget(ids) {
      const wanted = ids ? new Set(ids) : null;
      const before = data.history.length;
      data.history = wanted ? data.history.filter((item) => !wanted.has(item.id)) : [];
      if (data.history.length !== before) save();
      return before - data.history.length;
    },
  };
}
