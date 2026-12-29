import express from 'express';
import {getUser, requireSuperuser} from '../../auth.ts';
import type {JobStore} from '../../jobs.ts';
import {firmwareProblem, flashTask, isDeviceId, MAX_FIRMWARE_BYTES} from './firmware.ts';
import type {FirmwareDeps} from './firmware.ts';
import type {BoardHistory} from '../../../src/api/client.ts';
import {execFile} from 'node:child_process';
import {Router} from 'express';
import type {Board} from '../../../src/api/client.ts';
import {sendError} from '../../errors.ts';
import {FLAKY_DROPS} from '../../../src/modules/boards/words.ts';
import {plural} from '../../../src/utils/format.ts';
import {ClimateSourceError} from '../climate/sensors.ts';
import type {ServerModule} from '../types.ts';

/**
 * Устройства, о которых приложение знает заранее: молчащее устройство тоже должно быть в списке.
 * Платы спальни здесь нет: она на ESPHome и пишет не в базу, а в Home Assistant.
 */
export const KNOWN_BOARDS: Record<string, string> = {
  'esp32-flat': 'Квартира',
  'esp32-balcony': 'Балкон',
  'esp32-bird-cam': 'Камера кормушки',
  'esp32-flamingo': 'Фламинго',
};

/** Устройства пишут раз в 10 секунд: три минуты тишины — уже не на связи. */
export const SILENT_AFTER_MS = 3 * 60_000;

/** Сколько ждать возвращения платы после обрыва, прежде чем показать «молчит». */
export const RECONNECT_GRACE_MS = 30_000;

type Row = Record<string, unknown>;
type Json = Record<string, unknown>;

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const str = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

/** Счётчики сбоев в телеметрии: имя поля → как назвать человеку: одно, два, пять. */
const COUNTERS: Record<string, [string, string, string]> = {
  bme_bad: ['сбойное чтение датчика климата', 'сбойных чтения датчика климата', 'сбойных чтений датчика климата'],
  stale_bme: ['устаревшее показание климата', 'устаревших показания климата', 'устаревших показаний климата'],
  stale_pms: ['устаревшее показание пыли', 'устаревших показания пыли', 'устаревших показаний пыли'],
  supabase_errors: ['ошибка записи в базу', 'ошибки записи в базу', 'ошибок записи в базу'],
  frame_errors: ['сбойный кадр', 'сбойных кадра', 'сбойных кадров'],
  bme_reinits: ['перезапуск датчика климата', 'перезапуска датчика климата', 'перезапусков датчика климата'],
};

/** Признаки готовности: имя поля → что не работает, если там false. */
const READY: Record<string, string> = {
  bme_ready: 'датчик климата не отвечает',
  aht_ready: 'датчик влажности не отвечает',
  ds18_ready: 'уличный термометр не отвечает',
  ens160_ready: 'датчик воздуха не отвечает',
  camera_ready: 'камера не отвечает',
  sd_ready: 'карта памяти не читается',
};

/** Что не так с устройством, по его же телеметрии. */
export function findProblems(payload: Json): string[] {
  const problems: string[] = [];
  for (const [key, text] of Object.entries(READY)) if (payload[key] === false) problems.push(text);
  if (payload.bme_valid === false) problems.push('датчик климата присылает невозможные значения');
  for (const [key, forms] of Object.entries(COUNTERS)) {
    const count = num(payload[key]);
    if (count !== null && count > 0) problems.push(`${count} ${plural(count, ...forms)}`);
  }
  return problems;
}


export function toBoard(id: string, telemetry: Row | null, status: Row | null, now: number, drops = 0): Board {
  const payload = (telemetry?.payload && typeof telemetry.payload === 'object' ? telemetry.payload : {}) as Json;
  const lastSeenAt = str(telemetry?.created_at);
  const statusAt = str(status?.created_at);
  const statusText = str((status?.payload as Json | undefined)?.status);
  // «offline» присылает брокер, когда связь оборвалась; оно важно, только если новее телеметрии.
  // Плата, у которой связь рвётся, возвращается за секунды: даём ей полминуты, прежде чем считать замолчавшей.
  const wentOffline =
    statusText === 'offline' &&
    statusAt !== null &&
    (lastSeenAt === null || Date.parse(statusAt) > Date.parse(lastSeenAt)) &&
    now - Date.parse(statusAt) > RECONNECT_GRACE_MS;
  const fresh = lastSeenAt !== null && now - Date.parse(lastSeenAt) <= SILENT_AFTER_MS;
  const online = fresh && !wentOffline;
  return {
    id,
    name: KNOWN_BOARDS[id] ?? id,
    online,
    lastSeenAt: lastSeenAt ?? (wentOffline ? statusAt : null),
    address: str(payload.ip),
    signalDbm: num(payload.rssi),
    uptimeSeconds: num(payload.uptime),
    firmware: str(payload.fw_version),
    firmwareBuild: str(payload.fw_build),
    freeMemoryBytes: num(payload.heap),
    resetReason: str(payload.reset_reason),
    // У замолчавшего устройства старые счётчики ни о чём не говорят.
    problems: online ? [...(drops >= FLAKY_DROPS ? [`связь рвалась ${drops} ${plural(drops, 'раз', 'раза', 'раз')} за сутки`] : []), ...findProblems(payload)] : [],
    dropsDay: drops,
  };
}

/** Последние сообщения одной платы: телеметрия и статус связи. */
export interface BoardRows {
  device_id: string;
  telemetry_at: string | null;
  telemetry: Json | null;
  status_at: string | null;
  status: Json | null;
  /** Сколько раз за сутки связь обрывалась. */
  drops?: number | null;
}

/** Откуда берутся строки; подменяется в тестах. */
export type BoardSource = () => Promise<BoardRows[]>;

/**
 * Запрос к базе: по последней телеметрии и последнему статусу на каждую плату.
 * Незнакомые платы находятся по свежим строкам. Идентификаторы в запросе — только из KNOWN_BOARDS.
 */
export const BOARDS_SQL = `
with ids as (
  select distinct device_id from (select device_id from public.mqtt_events order by created_at desc limit 300) recent
  union select unnest(array[${Object.keys(KNOWN_BOARDS).map((id) => `'${id}'`).join(',')}])
)
select coalesce(json_agg(row_to_json(x)), '[]') from (
  select i.device_id, t.created_at as telemetry_at, t.payload as telemetry, s.created_at as status_at, s.payload as status,
    (select count(*) from public.mqtt_events e where e.device_id = i.device_id and e.event_type = 'status'
      and e.payload->>'status' = 'offline' and e.created_at > now() - interval '1 day') as drops
  from ids i
  left join lateral (select created_at, payload from public.mqtt_events e
    where e.device_id = i.device_id and e.event_type = 'telemetry' order by created_at desc limit 1) t on true
  left join lateral (select created_at, payload from public.mqtt_events e
    where e.device_id = i.device_id and e.event_type = 'status' and e.created_at > now() - interval '1 day'
    order by created_at desc limit 1) s on true
) x`;

/**
 * Таблица телеметрии закрыта для ключа, с которым приложение читает показания,
 * поэтому строки берём у самой базы на этом же сервере — тем же способом, что и скрипт копий.
 */
export const databaseSource: BoardSource = () =>
  new Promise((resolve, reject) => {
    execFile(
      'docker',
      ['exec', 'supabase-db', 'psql', '-U', 'supabase_admin', '-d', 'postgres', '-At', '-c', BOARDS_SQL],
      {timeout: 15_000, maxBuffer: 4 * 1024 * 1024},
      (error, out) => {
        if (error) return reject(new ClimateSourceError('база не ответила на запрос о платах'));
        try {
          const rows = JSON.parse(out) as BoardRows[];
          resolve(Array.isArray(rows) ? rows : []);
        } catch {
          reject(new ClimateSourceError('база вернула непонятный ответ о платах'));
        }
      }
    );
  });

/** Обрывы связи каждой платы за неделю — для недельного отчёта. */
export const WEEK_DROPS_SQL = `
select coalesce(json_agg(row_to_json(x)), '[]') from (
  select device_id, count(*) as drops from public.mqtt_events
  where event_type = 'status' and payload->>'status' = 'offline' and created_at > now() - interval '7 days'
  group by device_id
) x`;

export function readWeekDrops(): Promise<{name: string; drops: number}[]> {
  return new Promise((resolve, reject) => {
    execFile('docker', ['exec', 'supabase-db', 'psql', '-U', 'supabase_admin', '-d', 'postgres', '-At', '-c', WEEK_DROPS_SQL], {timeout: 30_000}, (error, out) => {
      if (error) return reject(new ClimateSourceError('база не ответила на запрос об обрывах'));
      try {
        const rows = JSON.parse(out) as {device_id: string; drops: number}[];
        const known = Object.keys(KNOWN_BOARDS).map((id) => ({name: KNOWN_BOARDS[id], drops: Number(rows.find((row) => row.device_id === id)?.drops ?? 0)}));
        const extra = rows.filter((row) => !(row.device_id in KNOWN_BOARDS)).map((row) => ({name: row.device_id, drops: Number(row.drops)}));
        resolve([...known, ...extra]);
      } catch {
        reject(new ClimateSourceError('база вернула непонятный ответ об обрывах'));
      }
    });
  });
}

export async function readBoards(source: BoardSource, now: Date = new Date()): Promise<Board[]> {
  const rows = (await source()).filter((row) => typeof row.device_id === 'string' && /^[\w-]{1,64}$/.test(row.device_id));
  // Известные платы есть в списке всегда, даже если база о них ничего не знает.
  const byId = new Map(rows.map((row) => [row.device_id, row]));
  for (const id of Object.keys(KNOWN_BOARDS)) {
    if (!byId.has(id)) byId.set(id, {device_id: id, telemetry_at: null, telemetry: null, status_at: null, status: null});
  }
  const boards = [...byId.values()].map((row) =>
    toBoard(
      row.device_id,
      row.telemetry_at ? {created_at: row.telemetry_at, payload: row.telemetry} : null,
      row.status_at ? {created_at: row.status_at, payload: row.status} : null,
      now.getTime(),
      num(row.drops) ?? 0
    )
  );
  // Сначала те, с кем что-то не так.
  const weight = (board: Board) => (board.online ? (board.problems.length > 0 ? 1 : 2) : 0);
  return boards.sort((a, b) => weight(a) - weight(b) || a.name.localeCompare(b.name, 'ru'));
}

/** По дням за две недели: обрывы связи, средний сигнал и число сообщений каждой платы. */
export const historySql = (timeZone: string) => `
select coalesce(json_agg(row_to_json(x)), '[]') from (
  select device_id, to_char(date_trunc('day', created_at at time zone '${timeZone.replace(/[^A-Za-z0-9_+/-]/g, '')}'), 'YYYY-MM-DD') as day,
    count(*) filter (where event_type = 'status' and payload->>'status' = 'offline') as drops,
    round(avg((payload->>'rssi')::numeric) filter (where event_type = 'telemetry' and payload->>'rssi' ~ '^-?[0-9]+$')) as rssi,
    count(*) filter (where event_type = 'telemetry') as messages
  from public.mqtt_events where created_at > now() - interval '14 days' group by 1, 2 order by 1, 2
) x`;

export interface HistoryRow {
  device_id: string;
  day: string;
  drops: number | string;
  rssi: number | string | null;
  messages: number | string;
}

/** Раскладывает строки базы по платам; дни идут от старых к новым. */
export function buildHistory(rows: HistoryRow[]): BoardHistory {
  const history: BoardHistory = {};
  for (const row of rows) {
    (history[row.device_id] ??= []).push({
      day: row.day,
      drops: Number(row.drops) || 0,
      signalDbm: row.rssi === null ? null : Number(row.rssi),
      messages: Number(row.messages) || 0,
    });
  }
  return history;
}

export const readHistory = (): Promise<BoardHistory> =>
  new Promise((resolve, reject) => {
    const sql = historySql(Intl.DateTimeFormat().resolvedOptions().timeZone);
    execFile('docker', ['exec', 'supabase-db', 'psql', '-U', 'supabase_admin', '-d', 'postgres', '-At', '-c', sql], {timeout: 60_000, maxBuffer: 4 * 1024 * 1024}, (error, out) => {
      if (error) return reject(new ClimateSourceError('база не ответила на запрос об истории плат'));
      try {
        resolve(buildHistory(JSON.parse(out) as HistoryRow[]));
      } catch {
        reject(new ClimateSourceError('база вернула непонятный ответ об истории плат'));
      }
    });
  });

const TTL_MS = 20_000;
/** История считается секунд десять и меняется медленно. */
const HISTORY_TTL_MS = 15 * 60_000;

export interface BoardsOptions {
  source?: BoardSource;
  history?: () => Promise<BoardHistory>;
  /** Прошивка по сети; без неё и без задач кнопки в приложении нет. */
  firmware?: (boards: () => Promise<Board[]>) => FirmwareDeps;
  jobs?: JobStore;
}

export function createBoardsModule(options: BoardsOptions = {}): ServerModule {
  const source = options.source ?? databaseSource;
  const history = options.history ?? readHistory;
  let cached: {at: number; value: Promise<Board[]>} | null = null;
  let cachedHistory: {at: number; value: Promise<BoardHistory>} | null = null;
  const firmware = options.firmware && options.jobs ? options.firmware(() => readBoards(source)) : null;
  return {
    id: 'boards',
    title: 'Датчики',
    createRouter() {
      const router = Router();
      /** GET /api/v1/boards — платы ESP32: на связи ли, сигнал, прошивка, сбои */
      router.get('/', async (_req, res) => {
        try {
          if (!cached || Date.now() - cached.at > TTL_MS) {
            const value = readBoards(source);
            cached = {at: Date.now(), value};
            value.catch(() => {
              if (cached?.value === value) cached = null;
            });
          }
          res.json(await cached.value);
        } catch (error) {
          if (!(error instanceof ClimateSourceError)) throw error;
          console.error('[boards]', error.message);
          sendError(res, 502, 'SERVER', 'База показаний не ответила');
        }
      });

      /** GET /api/v1/boards/history — обрывы и сигнал каждой платы по дням за две недели */
      router.get('/history', async (_req, res) => {
        try {
          if (!cachedHistory || Date.now() - cachedHistory.at > HISTORY_TTL_MS) {
            const value = history();
            cachedHistory = {at: Date.now(), value};
            value.catch(() => {
              if (cachedHistory?.value === value) cachedHistory = null;
            });
          }
          res.json(await cachedHistory.value);
        } catch (error) {
          if (!(error instanceof ClimateSourceError)) throw error;
          console.error('[boards]', error.message);
          sendError(res, 502, 'SERVER', 'База показаний не ответила');
        }
      });

      /** GET /api/v1/boards/firmware — можно ли прошивать платы из приложения */
      router.get('/firmware', (_req, res) => {
        res.json({available: firmware !== null, canFlash: firmware !== null && getUser(res).role === 'superuser'});
      });

      /** POST /api/v1/boards/:id/firmware — прошить плату по сети; тело — файл .bin; долгое действие */
      router.post('/:id/firmware', requireSuperuser, express.raw({type: 'application/octet-stream', limit: MAX_FIRMWARE_BYTES + 1}), async (req, res) => {
        const id = String(req.params.id);
        if (!firmware || !options.jobs) {
          sendError(res, 503, 'SERVER', 'Прошивка по сети на сервере не настроена');
          return;
        }
        const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        const problem = isDeviceId(id) ? firmwareProblem(data) : 'Некорректное имя платы';
        if (problem) {
          sendError(res, 400, 'BAD_REQUEST', problem);
          return;
        }
        try {
          const board = (await readBoards(source)).find((item) => item.id === id);
          if (!board) {
            sendError(res, 404, 'NOT_FOUND', 'Такой платы нет');
            return;
          }
          if (!board.online) {
            sendError(res, 409, 'BAD_REQUEST', 'Плата не на связи: команду она не получит');
            return;
          }
          const job = options.jobs.start('firmware', `${board.name}: готовлю прошивку...`, flashTask(firmware, board, data));
          if (!job) {
            sendError(res, 409, 'BAD_REQUEST', 'Уже выполняется другая задача. Дождитесь её завершения.');
            return;
          }
          cached = null;
          res.status(202).json({jobId: job.id});
        } catch (error) {
          if (!(error instanceof ClimateSourceError)) throw error;
          sendError(res, 502, 'SERVER', 'База показаний не ответила');
        }
      });
      return router;
    },
  };
}
