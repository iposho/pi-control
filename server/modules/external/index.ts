import {timingSafeEqual} from 'node:crypto';
import express, {Router} from 'express';
import type {NextFunction, Request, RequestHandler, Response} from 'express';
import {requireSuperuser} from '../../auth.ts';
import {sendError} from '../../errors.ts';
import type {RowReader} from '../climate/sensors.ts';
import type {PublicContext, ServerModule} from '../types.ts';
import {SUMMARY_HOURS, temperatureResponse, weatherError, weatherResponse} from './legacy.ts';
import type {Row} from './legacy.ts';
import {GROUPS, isGroupId} from './settings.ts';
import type {Enabled, ExternalStore, GroupId} from './settings.ts';

export interface ExternalOptions {
  store: ExternalStore;
  readRows: RowReader;
  /** Адрес сайта приложения: показывается в настройках как основа адресов. */
  publicUrl: string | null;
  now?: () => Date;
  /** Сколько держать готовый ответ о климате: сайт спрашивает его раз в минуту. */
  cacheMs?: number;
}

const WEATHER_SELECT =
  'id,created_at,temperature,ds18_temperature,humidity,pressure,pm1_0,pm2_5,pm10_0,climate_updated_at,pms_updated_at';
const FLAT_SELECT = 'id,created_at,temperature,humidity,pressure,eco2,tvoc';
const latest = (select: string) => ({select, order: 'created_at.desc', limit: '1'});

const same = (a: string, b: string) => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

/** Ключ из заголовка X-Api-Key либо из пароля Basic-авторизации (логин любой — так ходил сайт к боту). */
export function keyFromRequest(req: Request): string | null {
  const direct = req.get('x-api-key');
  if (direct) return direct.trim();
  const header = req.get('authorization') ?? '';
  if (!header.startsWith('Basic ')) return null;
  const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
  const colon = decoded.indexOf(':');
  return colon < 0 ? null : decoded.slice(colon + 1);
}

const hint = (key: string) => `…${key.slice(-4)}`;

export function createExternalModule(options: ExternalOptions): ServerModule {
  const {store, readRows} = options;
  const now = options.now ?? (() => new Date());
  const cacheMs = options.cacheMs ?? 30_000;
  const cache = new Map<string, {at: number; body: unknown}>();

  const view = (canManage: boolean) => {
    const settings = store.get();
    return {
      baseUrl: options.publicUrl,
      keyHint: hint(settings.key),
      canManage,
      groups: GROUPS.map((group) => ({
        id: group.id,
        title: group.title,
        description: group.description,
        endpoints: group.endpoints,
        enabled: settings.enabled[group.id],
      })),
    };
  };

  const cached = async (name: string, build: () => Promise<unknown>) => {
    const hit = cache.get(name);
    const at = now().getTime();
    if (hit && at - hit.at < cacheMs) return hit.body;
    const body = await build();
    cache.set(name, {at, body});
    return body;
  };

  /** Выключенная группа отвечает так же, как несуществующий адрес. */
  const group = (id: GroupId): RequestHandler => (_req, res, next) => {
    if (store.get().enabled[id]) next();
    else sendError(res, 404, 'NOT_FOUND', 'Такого адреса в API нет');
  };

  return {
    id: 'external',
    title: 'Внешний API',
    internal: true,
    createRouter() {
      const router = Router();
      router.use(express.json({limit: '8kb'}));
      const isSuperuser = (res: Response) => (res.locals.user as {role?: string} | undefined)?.role === 'superuser';

      /** GET /api/v1/external — группы адресов и что из них включено */
      router.get('/', (_req, res) => {
        res.json(view(isSuperuser(res)));
      });

      /** PUT /api/v1/external — включить или выключить группы: {enabled: {phone: true}} */
      router.put('/', requireSuperuser, (req, res) => {
        const raw = (req.body as {enabled?: unknown} | undefined)?.enabled;
        if (!raw || typeof raw !== 'object') {
          sendError(res, 400, 'BAD_REQUEST', 'Нужно поле enabled');
          return;
        }
        const patch: Partial<Enabled> = {};
        for (const [id, value] of Object.entries(raw)) {
          if (!isGroupId(id) || typeof value !== 'boolean') {
            sendError(res, 400, 'BAD_REQUEST', `Неизвестная группа или значение: ${id}`);
            return;
          }
          patch[id] = value;
        }
        store.setEnabled(patch);
        res.json(view(true));
      });

      /** GET /api/v1/external/key — ключ целиком, чтобы вставить его в настройки сайта */
      router.get('/key', requireSuperuser, (_req, res) => {
        res.set('cache-control', 'no-store').json({key: store.get().key});
      });

      /** POST /api/v1/external/key — выпустить новый ключ; прежний перестаёт работать */
      router.post('/key', requireSuperuser, (_req, res) => {
        const settings = store.renewKey();
        res.set('cache-control', 'no-store').json({key: settings.key, message: 'Новый ключ выпущен, прежний больше не подходит'});
      });

      return router;
    },
    createPublicRouter(context: PublicContext) {
      const router = Router();

      /** GET /ping — жив ли сервер; ключ не нужен */
      router.get('/ping', (_req, res) => {
        res.type('text/plain').send('pong');
      });

      const api = Router();
      // Ключ проверяется только у существующих адресов: неизвестный адрес остаётся обычным 404.
      const auth = (req: Request, res: Response, next: NextFunction) => {
        const key = keyFromRequest(req);
        if (key !== null && same(key, store.get().key)) {
          next();
          return;
        }
        res.set('www-authenticate', 'Basic realm="Pi Control API"');
        sendError(res, 401, 'UNAUTHORIZED', 'Нужен ключ внешнего API');
      };

      /** GET /api/temperature — температура на балконе и в квартире (вид бота) */
      api.get('/temperature', auth, group('climate'), async (_req, res) => {
        const body = await cached('temperature', async () => {
          const [flat, balcony] = await Promise.all([
            readRows('flat_climate_metrics', latest(FLAT_SELECT)).catch(() => [] as Row[]),
            readRows('weather_logs', latest(WEATHER_SELECT)).catch(() => [] as Row[]),
          ]);
          return temperatureResponse(flat[0] ?? null, balcony[0] ?? null, now());
        });
        res.json(body);
      });

      /** GET /api/weather — погода на балконе, пыль и сводка за сутки (вид бота) */
      api.get('/weather', auth, group('climate'), async (_req, res) => {
        try {
          const body = await cached('weather', async () => {
            const since = new Date(now().getTime() - SUMMARY_HOURS * 3_600_000).toISOString();
            const [log, flat] = await Promise.all([
              readRows('weather_logs', latest(WEATHER_SELECT)),
              readRows('flat_climate_metrics', latest(FLAT_SELECT)).catch(() => [] as Row[]),
            ]);
            const history = log[0]
              ? await readRows('weather_logs', {
                  select: 'temperature,ds18_temperature,humidity,pressure,pm1_0,pm2_5,pm10_0',
                  created_at: `gte.${since}`,
                  order: 'created_at.desc',
                  limit: String(SUMMARY_HOURS * 12),
                })
              : [];
            return weatherResponse(log[0] ?? null, flat[0] ?? null, history, now());
          });
          res.json(body);
        } catch (error) {
          res.status(500).json(weatherError(error instanceof Error ? error.message : String(error), now()));
        }
      });

      // Остальное отдаётся так, как это видит само приложение.
      api.get('/tv', auth, group('tv'), context.forward('devices', '/tv'));
      api.get('/camera/status', auth, group('camera'), context.forward('camera', '/state'));
      api.get('/performance/status', auth, group('performance'), context.forward('system', '/status'));
      api.get('/performance/chart', auth, group('performance'), context.forward('system', '/history'));
      api.get('/phone/status', auth, group('phone'), context.forward('devices', '/phone'));
      api.get('/phone/info', auth, group('phone'), context.forward('devices', '/phone'));

      router.use('/api', api);
      return router;
    },
  };
}
