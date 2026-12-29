import {generateVAPIDKeys, sendNotification} from 'web-push';
import type {NotificationSettings} from '../../../src/context/AppContext.tsx';
import type {PushEvent} from './rules.ts';
import type {PushStore, PushSubscriptionData, QuietHours, StoredSubscription, VapidKeys} from './store.ts';

export interface PushPayload {
  title: string;
  body: string;
  tag: string;
  /** Адрес внутри приложения, который откроется по нажатию. */
  url?: string;
}

/** Отправляет одно уведомление. 'gone' — подписка больше не существует. */
export type PushSender = (
  subscription: PushSubscriptionData,
  payload: PushPayload
) => Promise<'ok' | 'gone'>;

export const generateVapidKeys = (): VapidKeys => generateVAPIDKeys();

export function createWebPushSender(vapid: VapidKeys, subject: string): PushSender {
  return async (subscription, payload) => {
    try {
      await sendNotification(subscription, JSON.stringify(payload), {
        vapidDetails: {subject, publicKey: vapid.publicKey, privateKey: vapid.privateKey},
        // Через час событие уже не новость: устаревшее уведомление не доставляется.
        TTL: 60 * 60,
        urgency: 'high',
        timeout: 15_000,
      });
      return 'ok';
    } catch (error) {
      const status = (error as {statusCode?: number}).statusCode;
      if (status === 404 || status === 410) return 'gone';
      throw error;
    }
  };
}

// Адрес подписки приходит от браузера, и сервер сам шлёт на него запросы.
// Разрешены только настоящие службы доставки, чтобы сервер нельзя было
// заставить стучаться в произвольные адреса, в том числе внутри домашней сети.
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^(?:[a-z0-9-]+\.)*push\.services\.mozilla\.com$/,
  /^(?:[a-z0-9-]+\.)*push\.apple\.com$/,
  /^(?:[a-z0-9-]+\.)*notify\.windows\.com$/,
];

const KEY = /^[A-Za-z0-9_-]{16,200}$/;

export function parseSubscription(raw: unknown): PushSubscriptionData | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const {endpoint, keys} = raw as {endpoint?: unknown; keys?: {p256dh?: unknown; auth?: unknown}};
  if (typeof endpoint !== 'string' || endpoint.length > 1000) return null;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username !== '') return null;
  if (!PUSH_HOSTS.some((host) => host.test(url.hostname))) return null;
  if (typeof keys?.p256dh !== 'string' || typeof keys.auth !== 'string') return null;
  if (!KEY.test(keys.p256dh) || !KEY.test(keys.auth)) return null;
  return {endpoint, keys: {p256dh: keys.p256dh, auth: keys.auth}};
}

const PREF_KEYS: (keyof NotificationSettings)[] = [
  'highCpuTemp',
  'highCo2',
  'containerStopped',
  'systemUpdates',
  'serverLifecycle',
  'climateDigest',
  'scripts',
  'weeklyReport',
  'kettleReady',
  'fridgeAnomaly',
];

// Появились позже остальных: старая версия приложения их не присылает, и за неё решает значение отсюда.
// Вечерняя сводка выключена, пока человек сам её не включит: такую же шлёт в Telegram бот.
const LATE_DEFAULTS: Partial<Record<keyof NotificationSettings, boolean>> = {
  serverLifecycle: true,
  climateDigest: false,
  scripts: true,
  weeklyReport: true,
  kettleReady: true,
  fridgeAnomaly: true,
};

/** Хочет ли подписка получать события этого вида. */
export function wants(prefs: NotificationSettings, kind: keyof NotificationSettings): boolean {
  return prefs[kind] ?? LATE_DEFAULTS[kind] ?? false;
}

export function parsePrefs(raw: unknown): NotificationSettings | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const prefs = {} as NotificationSettings;
  for (const key of PREF_KEYS) {
    const value = (raw as Record<string, unknown>)[key] ?? LATE_DEFAULTS[key];
    if (typeof value !== 'boolean') return null;
    prefs[key] = value;
  }
  return prefs;
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Тихие часы из запроса: null — выключены; undefined — прислано что-то не то. */
export function parseQuiet(raw: unknown): QuietHours | null | undefined {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object') return undefined;
  const {from, to} = raw as Record<string, unknown>;
  if (typeof from !== 'string' || typeof to !== 'string' || !TIME.test(from) || !TIME.test(to) || from === to) return undefined;
  return {from, to};
}

/** Идут ли сейчас тихие часы; промежуток может переходить через полночь. */
export function isQuiet(quiet: QuietHours | null | undefined, now: Date): boolean {
  if (!quiet) return false;
  const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  const [from, to, at] = [minutes(quiet.from), minutes(quiet.to), now.getHours() * 60 + now.getMinutes()];
  return from < to ? at >= from && at < to : at >= from || at < to;
}

/** Срочное приходит и в тихие часы: перегрев, упавший контейнер, остановка сервера. */
export const URGENT_KINDS: ReadonlySet<string> = new Set(['highCpuTemp', 'containerStopped', 'serverLifecycle']);

/** Рассылает уведомление подпискам и удаляет те, что больше не существуют. */
export async function deliver(
  store: PushStore,
  send: PushSender,
  subscriptions: StoredSubscription[],
  payload: PushPayload
): Promise<number> {
  let sent = 0;
  await Promise.all(
    subscriptions.map(async (subscription) => {
      try {
        if ((await send(subscription, payload)) === 'gone') {
          store.remove(subscription.endpoint);
        } else {
          sent++;
        }
      } catch (error) {
        console.error(
          '[notifications] не удалось отправить:',
          error instanceof Error ? error.message : error
        );
      }
    })
  );
  return sent;
}

/** Куда ведёт нажатие на уведомление: список уведомлений в журнале. */
export const NOTIFICATIONS_URL = '/#/log?tab=notifications';

export async function deliverEvent(store: PushStore, send: PushSender, event: PushEvent, now: Date = new Date()): Promise<number> {
  const wanted = store.list().filter((subscription) => wants(subscription.prefs, event.kind));
  const urgent = URGENT_KINDS.has(event.kind);
  const targets = wanted.filter((subscription) => urgent || !isQuiet(subscription.quiet, now));
  // В тихие часы несрочное не будит: оно остаётся в истории, а устройство потом получит одно общее уведомление.
  for (const subscription of wanted) {
    if (!targets.includes(subscription)) store.setHeld(subscription.endpoint, (subscription.held ?? 0) + 1);
  }
  const sent = await deliver(store, send, targets, {title: event.title, body: event.body, tag: event.tag, url: event.url ?? NOTIFICATIONS_URL});
  // Событие остаётся в истории, даже если получать его было некому.
  store.remember({at: new Date().toISOString(), kind: event.kind, title: event.title, body: event.body, sent});
  return sent;
}

const many = (count: number) => {
  const tail = count % 100 > 10 && count % 100 < 20 ? 'уведомлений' : count % 10 === 1 ? 'уведомление' : count % 10 >= 2 && count % 10 <= 4 ? 'уведомления' : 'уведомлений';
  return `${count} ${tail}`;
};

/** Тихие часы кончились: устройству, для которого что-то придержали, уходит одно уведомление со счётом. */
export async function flushHeld(store: PushStore, send: PushSender, now: Date = new Date()): Promise<number> {
  const due = store.list().filter((subscription) => (subscription.held ?? 0) > 0 && !isQuiet(subscription.quiet, now));
  for (const subscription of due) {
    const held = subscription.held ?? 0;
    store.setHeld(subscription.endpoint, 0);
    await deliver(store, send, [subscription], {
      title: 'Пока было тихо',
      body: `${many(held).replace(/^./, (letter) => letter.toUpperCase())} — в журнале.`,
      tag: 'quiet-hours',
      url: NOTIFICATIONS_URL,
    });
  }
  return due.length;
}
