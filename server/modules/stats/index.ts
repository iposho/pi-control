import express, {Router} from 'express';
import {sendError} from '../../errors.ts';
import type {ServerModule} from '../types.ts';
import type {DeviceStatsCollector} from './devices.ts';
import type {VoiceStatsCollector} from './voice.ts';
import {buildHomeSummary} from './summary.ts';
import type {SummaryReaders} from './summary.ts';

export const MAX_STATS_DAYS = 90;

export function parseStatsDays(value: unknown): number {
  const parsed = typeof value === 'string' ? Number(value) : typeof value === 'number' ? value : Number.NaN;
  if (!Number.isFinite(parsed)) return 7;
  return Math.min(MAX_STATS_DAYS, Math.max(1, Math.round(parsed)));
}

export function createStatsModule(options: {
  stats: DeviceStatsCollector;
  voice?: VoiceStatsCollector;
  readers: Omit<SummaryReaders, 'stats'>;
  now?: () => Date;
}): ServerModule {
  const now = options.now ?? (() => new Date());
  const summary = (days: number) =>
    buildHomeSummary({...options.readers, stats: (period) => options.stats.summary(period)}, days, now);

  return {
    id: 'stats',
    title: 'Статистика',
    internal: true,
    createRouter() {
      const router = Router();
      router.use(express.json({limit: '2kb'}));

      /** GET /api/v1/stats/devices?days=7 — время работы телевизоров, Xbox, чайника, света и розеток */
      router.get('/devices', (req, res) => {
        res.json(options.stats.summary(parseStatsDays(req.query.days)));
      });

      /** GET /api/v1/stats/home?days=7 — сводка по дому одним ответом */
      router.get('/home', async (req, res) => {
        res.json(await summary(parseStatsDays(req.query.days)));
      });

      /** GET /api/v1/stats/voice?days=7 — статистика голосового ассистента из логов спутника */
      router.get('/voice', (req, res) => {
        if (!options.voice) {
          sendError(res, 503, 'SERVER', 'Статистика голоса не собирается');
          return;
        }
        res.json(options.voice.summary(parseStatsDays(req.query.days)));
      });

      return router;
    },
  };
}

export {buildHomeSummary};
