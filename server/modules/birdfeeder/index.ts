import {Router} from 'express';
import type {Response} from 'express';
import type {BirdfeederState} from '../../../src/api/client.ts';
import {sendError} from '../../errors.ts';
import type {ServerModule} from '../types.ts';

export interface BirdfeederOptions {
  /** Адрес шлюза ESP32 в локальной сети. */
  url: string;
  /** Токен шлюза: остаётся на сервере и в приложение не попадает. */
  token: string;
  fetch?: typeof fetch;
}

const STATE_TTL_MS = 5_000;

type Json = Record<string, unknown>;
const str = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

/** Собирает состояние кормушки из трёх ответов шлюза; списки могут отсутствовать. */
/** Местная дата в виде ГГГГ-ММ-ДД. */
const localDay = (at: Date) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;

/** Сколько снимков за сегодня показывать лентой и сколько дней — в счёте. */
const TODAY_LIMIT = 60;
const DAYS_SHOWN = 14;

export function buildState(main: Json, birds: Json | null, stats: Json | null, now: Date = new Date()): BirdfeederState {
  const shots = (Array.isArray(birds?.shots) ? (birds.shots as Json[]) : []).filter((shot) => Number.isInteger(shot.id));
  const toShot = (shot: Json) => ({
    id: shot.id as number,
    at: str(shot.at),
    species: str(shot.species),
    url: `/api/v1/birdfeeder/shots/${shot.id as number}`,
  });
  const today = localDay(now);
  const byDay = (Array.isArray(stats?.byDay) ? (stats.byDay as Json[]) : [])
    .filter((row) => typeof row.date === 'string')
    .slice(-DAYS_SHOWN)
    .map((row) => ({date: row.date as string, visits: num(row.visits)}));
  const species = Array.isArray(stats?.species) ? (stats.species as Json[]) : [];
  return {
    online: main.online === true,
    daylight: main.daylight === true,
    motion: main.motion === true,
    lastVisitAt: str(main.birdLastAt),
    lastSpecies: str(main.species),
    visitsToday: num(main.visitsToday),
    totalVisits: num(stats?.totalVisits),
    updatedAt: str(main.updatedAt),
    frameUrl: '/api/v1/birdfeeder/frame',
    lastShotUrl: num(main.birdPhotoId) > 0 ? `/api/v1/birdfeeder/shots/${num(main.birdPhotoId)}` : null,
    shots: shots.slice(0, 12).map(toShot),
    today: shots
      .filter((shot) => {
        const at = str(shot.at);
        return at !== null && localDay(new Date(at)) === today;
      })
      .slice(0, TODAY_LIMIT)
      .map(toShot),
    byDay,
    species: species.slice(0, 10).map((row) => ({
      name: str(row.species) ?? 'Неизвестный вид',
      latin: str(row.latin),
      visits: num(row.visits),
      lastSeenAt: str(row.lastSeenAt),
    })),
  };
}

export function createBirdfeederModule(options: BirdfeederOptions): ServerModule {
  return {
    id: 'birdfeeder',
    title: 'Кормушка',
    createRouter() {
      const router = Router();
      const doFetch = options.fetch ?? fetch;
      const base = `${options.url.replace(/\/$/, '')}/api/camera/birdfeeder`;

      const call = (path: string) =>
        doFetch(`${base}${path}`, {
          headers: {authorization: `Bearer ${options.token}`},
          signal: AbortSignal.timeout(8_000),
        });

      const json = async (path: string): Promise<Json> => {
        const response = await call(path);
        if (!response.ok) throw new Error(`шлюз ответил ${response.status} на ${path}`);
        return (await response.json()) as Json;
      };

      const failed = (res: Response, error: unknown) => {
        console.error('[birdfeeder]', error instanceof Error ? error.message : error);
        sendError(res, 502, 'SERVER', 'Кормушка не ответила');
      };

      let cached: {at: number; value: Promise<BirdfeederState>} | null = null;

      /** GET /api/v1/birdfeeder/state */
      router.get('/state', async (_req, res) => {
        if (!cached || Date.now() - cached.at > STATE_TTL_MS) {
          const value = Promise.all([
            json(''),
            json('/birds').catch(() => null),
            json('/stats').catch(() => null),
          ]).then(([main, birds, stats]) => buildState(main, birds, stats));
          cached = {at: Date.now(), value};
          value.catch(() => {
            if (cached?.value === value) cached = null;
          });
        }
        try {
          res.json(await cached.value);
        } catch (error) {
          failed(res, error);
        }
      });

      const sendImage = async (res: Response, path: string, cacheControl: string) => {
        try {
          const response = await call(path);
          if (!response.ok) {
            sendError(res, response.status === 404 ? 404 : 502, response.status === 404 ? 'NOT_FOUND' : 'SERVER', 'Кадр недоступен');
            return;
          }
          res.setHeader('Content-Type', 'image/jpeg');
          res.setHeader('Cache-Control', cacheControl);
          res.send(Buffer.from(await response.arrayBuffer()));
        } catch (error) {
          failed(res, error);
        }
      };

      /** GET /api/v1/birdfeeder/frame — живой кадр */
      router.get('/frame', (_req, res) => sendImage(res, '/frame', 'no-store'));

      /** GET /api/v1/birdfeeder/shots/:id — снимок с птицей */
      router.get('/shots/:id', (req, res) => {
        if (!/^\d{1,9}$/.test(req.params.id)) {
          sendError(res, 400, 'BAD_REQUEST', 'Некорректный номер снимка');
          return;
        }
        return sendImage(res, `/bird?id=${req.params.id}`, 'private, max-age=86400');
      });

      return router;
    },
  };
}
