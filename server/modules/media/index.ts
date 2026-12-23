import express, {Router} from 'express';
import type {Response} from 'express';
import type {MediaState} from '../../../src/api/client.ts';
import {sendError} from '../../errors.ts';
import type {ServerModule} from '../types.ts';
import {MediaError, readMediaState, runCommand, setVolume, toggleMute} from './player.ts';
import type {CommandRunner} from './player.ts';

// Состояние запрашивается часто, а каждый запрос — это три системные команды.
const STATE_TTL_MS = 5_000;

export function createMediaModule(run: CommandRunner = runCommand): ServerModule {
  return {
    id: 'media',
    title: 'Медиа',
    createRouter() {
      const router = Router();
      router.use(express.json({limit: '1kb'}));
      let cached: {at: number; value: Promise<MediaState>} | null = null;

      const getState = (): Promise<MediaState> => {
        if (!cached || Date.now() - cached.at > STATE_TTL_MS) {
          const value = readMediaState(run);
          cached = {at: Date.now(), value};
          value.catch(() => {
            if (cached?.value === value) cached = null;
          });
        }
        return cached.value;
      };

      const failed = (res: Response, error: unknown) => {
        if (!(error instanceof MediaError)) throw error;
        console.error('[media]', error.message);
        sendError(res, 502, 'SERVER', 'Звуковая система не ответила');
      };

      /** GET /api/v1/media/state */
      router.get('/state', async (_req, res) => {
        try {
          res.json(await getState());
        } catch (error) {
          failed(res, error);
        }
      });

      /** POST /api/v1/media/volume — {volume: 0..100} */
      router.post('/volume', async (req, res) => {
        const volume = (req.body as {volume?: unknown} | undefined)?.volume;
        if (typeof volume !== 'number' || !Number.isInteger(volume) || volume < 0 || volume > 100) {
          sendError(res, 400, 'BAD_REQUEST', 'Громкость — целое число от 0 до 100');
          return;
        }
        try {
          const actual = await setVolume(run, volume);
          cached = null;
          res.json({ok: true, message: `Громкость ${actual}%`});
        } catch (error) {
          failed(res, error);
        }
      });

      /** POST /api/v1/media/mute — переключить звук */
      router.post('/mute', async (_req, res) => {
        try {
          const muted = await toggleMute(run);
          cached = null;
          res.json({ok: true, message: muted ? 'Звук выключен' : 'Звук включён'});
        } catch (error) {
          failed(res, error);
        }
      });

      return router;
    },
  };
}

export const mediaModule = createMediaModule();
