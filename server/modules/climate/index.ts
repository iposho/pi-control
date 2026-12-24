import {Router} from 'express';
import type {Response} from 'express';
import {sendError} from '../../errors.ts';
import type {ServerModule} from '../types.ts';
import {ClimateSourceError, isHistoryPeriod, isSensorId, readHistory, readSensors} from './sensors.ts';
import type {RowReader} from './sensors.ts';
import {isDay, localDayOf, readDigestReport} from './digest.ts';
import {readTrends} from './trends.ts';
import {exportFileName, isExportPeriod, readExport, toCsv} from './export.ts';

const SENSORS_TTL_MS = 15_000;
const HISTORY_TTL_MS = 5 * 60_000;
// Точка недельной истории — три часа: за полчаса график не меняется.
const WEEK_HISTORY_TTL_MS = 30 * 60_000;

/** Запоминает результат на время; ошибка не запоминается. */
function createCache<T>(ttlMs: number) {
  const entries = new Map<string, {at: number; value: Promise<T>}>();
  return (key: string, load: () => Promise<T>): Promise<T> => {
    const entry = entries.get(key);
    if (entry && Date.now() - entry.at <= ttlMs) return entry.value;
    const value = load();
    entries.set(key, {at: Date.now(), value});
    value.catch(() => {
      if (entries.get(key)?.value === value) entries.delete(key);
    });
    return value;
  };
}

export function createClimateModule(read: RowReader): ServerModule {
  return {
    id: 'climate',
    title: 'Климат',
    createMachineRouter() {
      const router = Router();
      const cache = createCache<Awaited<ReturnType<typeof readSensors>>>(SENSORS_TTL_MS);
      /** GET /api/v1/hooks/climate/air — пыль на балконе для скрипта sensor.community */
      router.get('/air', async (_req, res) => {
        try {
          const balcony = (await cache('all', () => readSensors(read))).find((sensor) => sensor.id === 'balcony');
          if (!balcony) {
            sendError(res, 404, 'NOT_FOUND', 'Датчик не найден');
            return;
          }
          res.json(balcony);
        } catch (error) {
          if (!(error instanceof ClimateSourceError)) throw error;
          console.error('[climate]', error.message);
          sendError(res, 502, 'SERVER', 'База показаний не ответила');
        }
      });
      return router;
    },
    createRouter() {
      const router = Router();
      const sensorsCache = createCache<Awaited<ReturnType<typeof readSensors>>>(SENSORS_TTL_MS);
      const historyCaches = {
        day: createCache<Awaited<ReturnType<typeof readHistory>>>(HISTORY_TTL_MS),
        week: createCache<Awaited<ReturnType<typeof readHistory>>>(WEEK_HISTORY_TTL_MS),
      };

      const sourceFailed = (res: Response, error: unknown) => {
        console.error('[climate]', error instanceof Error ? error.message : error);
        sendError(res, 502, 'SERVER', 'База показаний не ответила');
      };

      /** GET /api/v1/climate/sensors */
      router.get('/sensors', async (_req, res) => {
        try {
          res.json(await sensorsCache('all', () => readSensors(read)));
        } catch (error) {
          if (!(error instanceof ClimateSourceError)) throw error;
          sourceFailed(res, error);
        }
      });

      /** GET /api/v1/climate/sensors/:id/history?period=day|week — сутки по часу или неделя по три часа */
      router.get('/sensors/:id/history', async (req, res) => {
        const id = req.params.id;
        if (!isSensorId(id)) {
          sendError(res, 404, 'NOT_FOUND', 'Датчик не найден');
          return;
        }
        const period = req.query.period ?? 'day';
        if (!isHistoryPeriod(period)) {
          sendError(res, 400, 'BAD_REQUEST', 'Период истории — day или week');
          return;
        }
        try {
          res.json(await historyCaches[period](id, () => readHistory(read, id, new Date(), period)));
        } catch (error) {
          if (!(error instanceof ClimateSourceError)) throw error;
          sourceFailed(res, error);
        }
      });

      /** GET /api/v1/climate/sensors/:id/export?period=day|week|month — показания файлом CSV */
      router.get('/sensors/:id/export', async (req, res) => {
        const id = req.params.id;
        const period = req.query.period ?? 'week';
        if (!isSensorId(id)) {
          sendError(res, 404, 'NOT_FOUND', 'Датчик не найден');
          return;
        }
        if (!isExportPeriod(period)) {
          sendError(res, 400, 'BAD_REQUEST', 'Период выгрузки — day, week или month');
          return;
        }
        try {
          const now = new Date();
          const csv = toCsv(await readExport(read, id, now, period));
          res.setHeader('content-type', 'text/csv; charset=utf-8');
          res.setHeader('content-disposition', `attachment; filename="${exportFileName(id, period, now)}"`);
          res.setHeader('cache-control', 'no-store');
          res.send(csv);
        } catch (error) {
          if (!(error instanceof ClimateSourceError)) throw error;
          sourceFailed(res, error);
        }
      });

      /** GET /api/v1/climate/trends — эта неделя против прошлой; считается долго, поэтому держится час */
      const trendsCache = createCache<Awaited<ReturnType<typeof readTrends>>>(60 * 60_000);
      router.get('/trends', async (_req, res) => {
        try {
          res.json(await trendsCache('all', () => readTrends(read)));
        } catch (error) {
          if (!(error instanceof ClimateSourceError)) throw error;
          sourceFailed(res, error);
        }
      });

      /** GET /api/v1/climate/digest?day=2026-12-24 — «Итоги дня»; без day — последние сутки */
      const digestCache = createCache<Awaited<ReturnType<typeof readDigestReport>>>(HISTORY_TTL_MS);
      router.get('/digest', async (req, res) => {
        const day = req.query.day ?? localDayOf(new Date());
        if (!isDay(day)) {
          sendError(res, 400, 'BAD_REQUEST', 'День — в виде 2026-12-24');
          return;
        }
        try {
          const report = await digestCache(day, () => readDigestReport(read, day));
          if (report === null) {
            sendError(res, 404, 'NOT_FOUND', 'Этот день ещё не наступил');
            return;
          }
          res.json(report);
        } catch (error) {
          if (!(error instanceof ClimateSourceError)) throw error;
          sourceFailed(res, error);
        }
      });

      return router;
    },
  };
}
