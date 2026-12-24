import express, {Router} from 'express';
import {getUser} from '../../auth.ts';
import {sendError} from '../../errors.ts';
import type {ServerModule} from '../types.ts';
import {deliver, deliverEvent, parsePrefs, parseSubscription, wants} from './push.ts';
import type {PushSender} from './push.ts';
import {evaluate} from './rules.ts';
import type {PushEvent, Snapshot} from './rules.ts';
import type {PushStore} from './store.ts';

export interface NotificationsOptions {
  store: PushStore;
  /** Открытый ключ сервера; null — уведомления не настроены. */
  publicKey: string | null;
  send: PushSender;
  readSnapshot: () => Promise<Snapshot>;
  /** Как часто проверять состояние; 0 — не проверять (тесты). */
  checkEveryMs?: number;
  /** Сообщать о запуске и остановке сервера. Не задано — не сообщать (тесты). */
  lifecycle?: {
    /** Сколько секунд назад загрузилась система. */
    uptimeSeconds: () => number;
    /** Через сколько после запуска слать сообщение. */
    delayMs?: number;
  };
}

/** Система загрузилась недавно — значит, перезагружался весь сервер, а не только приложение. */
export const FRESH_BOOT_SECONDS = 300;

export function startupEvent(uptimeSeconds: number): PushEvent {
  return uptimeSeconds < FRESH_BOOT_SECONDS
    ? {kind: 'serverLifecycle', title: 'Сервер снова в сети', body: 'Raspberry Pi перезагрузился, Pi Control запущен.', tag: 'server-lifecycle'}
    : {kind: 'serverLifecycle', title: 'Pi Control запущен', body: 'Приложение перезапустилось и снова работает.', tag: 'server-lifecycle'};
}

/** Одна проверка: читает состояние, сравнивает с прошлым, рассылает новые события. */
export async function runCheck(
  options: Pick<NotificationsOptions, 'store' | 'send' | 'readSnapshot'>
): Promise<number> {
  const {state, events} = evaluate(options.store.rules(), await options.readSnapshot());
  options.store.setRules(state);
  for (const event of events) {
    // Сводка выключена по умолчанию: пока её никто не включил, она не шлётся и в историю не попадает.
    if (
      event.kind === 'climateDigest' &&
      !options.store.list().some((subscription) => wants(subscription.prefs, 'climateDigest'))
    ) {
      continue;
    }
    await deliverEvent(options.store, options.send, event);
  }
  return events.length;
}

export function createNotificationsModule(options: NotificationsOptions): ServerModule {
  const lifecycleOn = () => Boolean(options.publicKey && options.lifecycle);
  return {
    id: 'notifications',
    title: 'Уведомления',
    internal: true,
    async onShutdown() {
      if (!lifecycleOn()) return;
      await deliverEvent(options.store, options.send, {
        kind: 'serverLifecycle',
        title: 'Pi Control останавливается',
        body: 'Сервер получил команду на остановку или перезапуск.',
        tag: 'server-lifecycle',
      });
    },
    createRouter() {
      const router = Router();
      const {store, send} = options;
      router.use(express.json({limit: '4kb'}));

      const checkEveryMs = options.checkEveryMs ?? 60_000;
      if (options.publicKey && checkEveryMs > 0) {
        let busy = false;
        setInterval(() => {
          if (busy) return;
          busy = true;
          runCheck(options)
            .catch((error: unknown) => console.error('[notifications] проверка не удалась:', error))
            .finally(() => {
              busy = false;
            });
        }, checkEveryMs).unref();
      }

      if (lifecycleOn() && options.lifecycle) {
        const {uptimeSeconds, delayMs = 8_000} = options.lifecycle;
        setTimeout(() => {
          deliverEvent(store, send, startupEvent(uptimeSeconds())).catch((error: unknown) =>
            console.error('[notifications] сообщение о запуске не отправлено:', error)
          );
        }, delayMs).unref();
      }

      /** GET /api/v1/notifications/config */
      router.get('/config', (_req, res) => {
        res.json({publicKey: options.publicKey});
      });

      /** GET /api/v1/notifications/history — что сервер сообщал, новые сверху */
      router.get('/history', (_req, res) => {
        res.json(store.history());
      });

      /** POST /api/v1/notifications/subscribe — включить на устройстве или обновить выбор событий */
      router.post('/subscribe', (req, res) => {
        if (!options.publicKey) {
          sendError(res, 503, 'SERVER', 'Уведомления на сервере не настроены');
          return;
        }
        const body = (req.body ?? {}) as {subscription?: unknown; prefs?: unknown};
        const subscription = parseSubscription(body.subscription);
        const prefs = parsePrefs(body.prefs);
        if (!subscription || !prefs) {
          sendError(res, 400, 'BAD_REQUEST', 'Некорректная подписка');
          return;
        }
        store.upsert({
          ...subscription,
          userId: getUser(res).id,
          prefs,
          createdAt: new Date().toISOString(),
        });
        res.json({ok: true});
      });

      /** POST /api/v1/notifications/unsubscribe */
      router.post('/unsubscribe', (req, res) => {
        const endpoint = (req.body as {endpoint?: unknown} | undefined)?.endpoint;
        if (typeof endpoint !== 'string') {
          sendError(res, 400, 'BAD_REQUEST', 'Не указана подписка');
          return;
        }
        // Чужую подписку отключить нельзя.
        store.remove(endpoint, getUser(res).id);
        res.json({ok: true});
      });

      /** POST /api/v1/notifications/test — проверочное уведомление на свои устройства */
      router.post('/test', async (_req, res) => {
        const own = store.listFor(getUser(res).id);
        if (own.length === 0) {
          sendError(res, 400, 'BAD_REQUEST', 'На ваших устройствах уведомления не включены');
          return;
        }
        const sent = await deliver(store, send, own, {
          title: 'Pi Control',
          body: 'Проверка: уведомления работают.',
          tag: 'test',
        });
        if (sent === 0) {
          sendError(res, 502, 'SERVER', 'Служба уведомлений не приняла сообщение');
          return;
        }
        res.json({ok: true, sent});
      });

      return router;
    },
  };
}
