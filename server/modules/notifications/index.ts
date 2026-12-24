import express, {Router} from 'express';
import {getUser} from '../../auth.ts';
import {sendError} from '../../errors.ts';
import type {ServerModule} from '../types.ts';
import {deliver, deliverEvent, flushHeld, parsePrefs, parseQuiet, parseSubscription, wants} from './push.ts';
import type {PushSender} from './push.ts';
import {evaluate} from './rules.ts';
import type {PushEvent, Snapshot} from './rules.ts';
import type {PushStore} from './store.ts';
import type {TelegramSender} from './telegram.ts';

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
    /** Если задано, о запуске и остановке пишем администратору в Telegram, а не пушем. */
    telegram?: TelegramSender;
  };
}

/** Система загрузилась недавно — значит, перезагружался весь сервер, а не только приложение. */
export const FRESH_BOOT_SECONDS = 300;

export function startupEvent(uptimeSeconds: number): PushEvent {
  return uptimeSeconds < FRESH_BOOT_SECONDS
    ? {kind: 'serverLifecycle', title: 'Сервер снова в сети', body: 'Raspberry Pi перезагрузился, Pi Control запущен.', tag: 'server-lifecycle'}
    : {kind: 'serverLifecycle', title: 'Pi Control запущен', body: 'Приложение перезапустилось и снова работает.', tag: 'server-lifecycle'};
}

const STATUS_WORDS: Record<string, string> = {
  completed: 'выполнено',
  success: 'выполнено',
  ok: 'выполнено',
  failed: 'ошибка',
  error: 'ошибка',
  warning: 'предупреждение',
  started: 'запущено',
};

/** Разметка Telegram в уведомлении не работает — остаётся голый текст. */
function plain(text: string, limit: number): string {
  const clean = text
    .replace(/<[^>]{1,40}>/g, '')
    .replace(/[*_`]/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return clean.length > limit ? `${clean.slice(0, limit)}…` : clean;
}

/** Отчёт скрипта в том же виде, в каком его принимал бот: job_name, status, message. */
export function scriptEvent(raw: unknown): PushEvent | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const body = raw as Record<string, unknown>;
  const job = typeof body.job_name === 'string' ? plain(body.job_name, 60) : '';
  const status = typeof body.status === 'string' ? body.status.trim().toLowerCase() : '';
  const message = typeof body.message === 'string' ? plain(body.message, 600) : '';
  if (job === '' || (status === '' && message === '')) return null;
  const word = STATUS_WORDS[status] ?? plain(status, 30);
  return {
    kind: 'scripts',
    title: word ? `${job}: ${word}` : job,
    body: message || `Задача ${job}: ${word}.`,
    // У каждой задачи своя метка: новый отчёт заменяет старый отчёт той же задачи.
    tag: `script-${job.toLowerCase().replace(/[^a-z0-9а-яё]+/gi, '-')}`,
  };
}

/** Одна проверка: читает состояние, сравнивает с прошлым, рассылает новые события. */
export async function runCheck(
  options: Pick<NotificationsOptions, 'store' | 'send' | 'readSnapshot'>
): Promise<number> {
  // Сначала — придержанное за тихие часы: оно не зависит от того, прочитается ли состояние сервера.
  await flushHeld(options.store, options.send).catch((error: unknown) => console.error('[notifications] придержанные уведомления:', error));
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
  const lifecycleOn = () => Boolean(options.lifecycle && (options.lifecycle.telegram || options.publicKey));
  /** Запуск и остановка — служебные события: при подключённом Telegram идут туда и телефон не будят. */
  const announce = async (event: PushEvent) => {
    const telegram = options.lifecycle?.telegram;
    if (telegram) await telegram(`${event.title}\n${event.body}`);
    else await deliverEvent(options.store, options.send, event);
  };
  return {
    id: 'notifications',
    title: 'Уведомления',
    internal: true,
    async onShutdown() {
      if (!lifecycleOn()) return;
      await announce({
        kind: 'serverLifecycle',
        title: 'Pi Control останавливается',
        body: 'Сервер получил команду на остановку или перезапуск.',
        tag: 'server-lifecycle',
      }).catch((error: unknown) => console.error('[notifications] сообщение об остановке не отправлено:', error));
    },
    createMachineRouter() {
      const router = Router();
      router.use(express.json({limit: '32kb'}));
      /** POST /api/v1/hooks/notifications/script — отчёт cron-скрипта */
      router.post('/script', async (req, res) => {
        const event = scriptEvent(req.body);
        if (!event) {
          sendError(res, 400, 'BAD_REQUEST', 'Нужны job_name и status или message');
          return;
        }
        const sent = await deliverEvent(options.store, options.send, event);
        res.json({ok: true, sent});
      });
      return router;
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
          announce(startupEvent(uptimeSeconds())).catch((error: unknown) =>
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

      const readIds = (body: unknown): string[] | undefined | null => {
        const ids = (body as {ids?: unknown} | undefined)?.ids;
        if (ids === undefined) return undefined;
        return Array.isArray(ids) && ids.length <= 500 && ids.every((id) => typeof id === 'string') ? ids : null;
      };

      /** POST /api/v1/notifications/history/read — отметить прочитанными: {ids: [...]}, без ids — все */
      router.post('/history/read', (req, res) => {
        const ids = readIds(req.body);
        if (ids === null) {
          sendError(res, 400, 'BAD_REQUEST', 'ids — список номеров уведомлений');
          return;
        }
        res.json({changed: store.markRead(ids)});
      });

      /** POST /api/v1/notifications/history/delete — удалить: {ids: [...]}, без ids — очистить всё */
      router.post('/history/delete', (req, res) => {
        const ids = readIds(req.body);
        if (ids === null) {
          sendError(res, 400, 'BAD_REQUEST', 'ids — список номеров уведомлений');
          return;
        }
        res.json({removed: store.forget(ids)});
      });

      /** POST /api/v1/notifications/subscribe — включить на устройстве или обновить выбор событий */
      router.post('/subscribe', (req, res) => {
        if (!options.publicKey) {
          sendError(res, 503, 'SERVER', 'Уведомления на сервере не настроены');
          return;
        }
        const body = (req.body ?? {}) as {subscription?: unknown; prefs?: unknown; quiet?: unknown};
        const subscription = parseSubscription(body.subscription);
        const prefs = parsePrefs(body.prefs);
        const quiet = parseQuiet(body.quiet);
        if (!subscription || !prefs || quiet === undefined) {
          sendError(res, 400, 'BAD_REQUEST', 'Некорректная подписка');
          return;
        }
        store.upsert({
          ...subscription,
          userId: getUser(res).id,
          prefs,
          quiet,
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
