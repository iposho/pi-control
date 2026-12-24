import {Router} from 'express';
import type {ServiceMonitor, ServicesState} from '../../../src/api/client.ts';
import {sendError} from '../../errors.ts';
import type {ServerModule} from '../types.ts';

/** Строки из базы Uptime Kuma, как они там лежат. */
export interface KumaRows {
  monitors: {id: number; name: string; type: string; active: number}[];
  /** Последняя проверка каждого монитора. */
  latest: {monitor_id: number; status: number; msg: string | null; time: string; ping: number | null}[];
  /** Удачные и неудачные проверки за сутки. */
  day: {monitor_id: number; up: number; down: number}[];
}

export type KumaReader = () => Promise<KumaRows>;

// Uptime Kuma: 0 — не отвечает, 1 — работает, 2 — проверяется, 3 — обслуживание.
const STATUS: Record<number, ServiceMonitor['status']> = {0: 'down', 1: 'up', 2: 'pending', 3: 'maintenance'};

/** Время в базе — по Гринвичу, без пометки пояса: `2026-12-24 00:31:10.409`. */
const toIso = (time: string): string | null => {
  const date = new Date(`${time.replace(' ', 'T')}Z`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

/** Собирает состояние сервисов; группы мониторов сервисами не считаются. */
export function buildServices(rows: KumaRows): ServiceMonitor[] {
  const latest = new Map(rows.latest.map((row) => [row.monitor_id, row]));
  const day = new Map(rows.day.map((row) => [row.monitor_id, row]));
  const rank: Record<ServiceMonitor['status'], number> = {down: 0, pending: 1, maintenance: 2, unknown: 3, up: 4, paused: 5};
  return rows.monitors
    .filter((monitor) => monitor.type !== 'group')
    .map((monitor): ServiceMonitor => {
      const last = latest.get(monitor.id);
      const stats = day.get(monitor.id);
      const checks = stats ? stats.up + stats.down : 0;
      return {
        id: monitor.id,
        name: monitor.name,
        type: monitor.type,
        status: monitor.active !== 1 ? 'paused' : last ? (STATUS[last.status] ?? 'unknown') : 'unknown',
        message: last?.msg?.slice(0, 200) || null,
        checkedAt: last ? toIso(last.time) : null,
        pingMs: last?.ping ?? null,
        uptimeDay: stats && checks > 0 ? Math.round((stats.up / checks) * 1000) / 10 : null,
      };
    })
    // То, что не работает, — наверх; дальше по алфавиту.
    .sort((a, b) => rank[a.status] - rank[b.status] || a.name.localeCompare(b.name, 'ru'));
}

/** Читает базу Uptime Kuma напрямую, только на чтение: ни пароля, ни ключа для этого не нужно. */
export function createKumaReader(dbPath: string, now: () => Date = () => new Date()): KumaReader {
  return async () => {
    const {DatabaseSync} = await import('node:sqlite');
    const db = new DatabaseSync(dbPath, {readOnly: true});
    try {
      const since = new Date(now().getTime() - 24 * 60 * 60_000).toISOString().replace('T', ' ').replace('Z', '');
      return {
        monitors: db.prepare('select id, name, type, active from monitor').all() as KumaRows['monitors'],
        latest: db
          .prepare(
            `select h.monitor_id, h.status, h.msg, h.time, h.ping from heartbeat h
             join (select max(id) as id from heartbeat group by monitor_id) l on l.id = h.id`
          )
          .all() as KumaRows['latest'],
        day: db
          .prepare(
            `select monitor_id, sum(status = 1) as up, sum(status = 0) as down
             from heartbeat where time >= ? group by monitor_id`
          )
          .all(since) as KumaRows['day'],
      };
    } finally {
      db.close();
    }
  };
}

/** Проверки каждого сервиса за неделю: сколько удачных и неудачных и как часто он проверяется. */
export function createKumaWeekReader(dbPath: string, now: () => Date = () => new Date()) {
  return async (): Promise<{name: string; up: number; down: number; intervalSeconds: number}[]> => {
    const {DatabaseSync} = await import('node:sqlite');
    const db = new DatabaseSync(dbPath, {readOnly: true});
    try {
      const since = new Date(now().getTime() - 7 * 24 * 60 * 60_000).toISOString().replace('T', ' ').replace('Z', '');
      return db
        .prepare(
          `select m.name as name, m.interval as intervalSeconds, sum(h.status = 1) as up, sum(h.status = 0) as down
           from heartbeat h join monitor m on m.id = h.monitor_id
           where h.time >= ? and m.type != 'group' and m.active = 1 group by m.id`
        )
        .all(since) as {name: string; up: number; down: number; intervalSeconds: number}[];
    } finally {
      db.close();
    }
  };
}

// Kuma проверяет сервисы раз в минуту: чаще читать базу незачем.
const STATE_TTL_MS = 15_000;

/** Раздел «Сервисы»: что из домашних служб отвечает. `read` = null — Uptime Kuma не подключён. */
export function createServicesModule(read: KumaReader | null): ServerModule {
  return {
    id: 'services',
    title: 'Сервисы',
    createRouter() {
      const router = Router();
      let cached: {at: number; value: Promise<ServiceMonitor[]>} | null = null;

      /** GET /api/v1/services */
      router.get('/', async (_req, res) => {
        if (!read) {
          res.json({configured: false, monitors: []} satisfies ServicesState);
          return;
        }
        if (!cached || Date.now() - cached.at > STATE_TTL_MS) {
          const value = read().then(buildServices);
          cached = {at: Date.now(), value};
          value.catch(() => {
            if (cached?.value === value) cached = null;
          });
        }
        try {
          res.json({configured: true, monitors: await cached.value} satisfies ServicesState);
        } catch (error) {
          console.error('[services]', error instanceof Error ? error.message : error);
          sendError(res, 502, 'SERVER', 'База Uptime Kuma не читается');
        }
      });

      return router;
    },
  };
}
