import express, {Router} from 'express';
import type {Response} from 'express';
import type {MediaState} from '../../../src/api/client.ts';
import {sendError} from '../../errors.ts';
import type {ServerModule} from '../types.ts';
import {
  createSpotifyCoverFinder,
  MediaError,
  readMediaState,
  runCommand,
  setVolume,
  toggleMute,
} from './player.ts';
import type {CoverFinder} from './player.ts';
import {createSpotifyClient, createSpotifyKeyStore, isKey, SpotifyError} from './spotify.ts';
import type {SpotifyClient, SpotifyKeyStore} from './spotify.ts';
import {getUser, requireSuperuser} from '../../auth.ts';
import type {CommandRunner} from './player.ts';

// Состояние запрашивается часто, а каждый запрос — это три системные команды.
const STATE_TTL_MS = 5_000;

export function createMediaModule(
  run: CommandRunner = runCommand,
  findCover?: CoverFinder,
  spotifyOptions?: {store: SpotifyKeyStore; client?: SpotifyClient}
): ServerModule {
  return {
    id: 'media',
    title: 'Медиа',
    createRouter() {
      const router = Router();
      router.use(express.json({limit: '1kb'}));
      const keyStore = spotifyOptions?.store ?? null;
      const spotify = keyStore ? (spotifyOptions?.client ?? createSpotifyClient(keyStore)) : null;
      let cached: {at: number; value: Promise<MediaState>} | null = null;

      const getState = (): Promise<MediaState> => {
        if (!cached || Date.now() - cached.at > STATE_TTL_MS) {
          const value = readMediaState(run, findCover, spotify ? (id) => spotify.track(id) : undefined);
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

      const spotifyState = () => {
        const keys = keyStore?.get() ?? null;
        return {
          configured: keys !== null,
          // Сам ключ в приложение не возвращается: только хвост, чтобы его узнать.
          clientIdHint: keys ? `…${keys.clientId.slice(-4)}` : null,
        };
      };

      /** GET /api/v1/media/spotify — настроен ли ключ */
      router.get('/spotify', (_req, res) => {
        res.json({...spotifyState(), canEdit: getUser(res).role === 'superuser'});
      });

      /** PUT /api/v1/media/spotify {clientId, clientSecret} — проверить и сохранить ключи */
      router.put('/spotify', requireSuperuser, async (req, res) => {
        const body = (req.body ?? {}) as {clientId?: unknown; clientSecret?: unknown};
        const clientId = typeof body.clientId === 'string' ? body.clientId.trim() : '';
        const clientSecret = typeof body.clientSecret === 'string' ? body.clientSecret.trim() : '';
        if (!keyStore || !spotify) {
          sendError(res, 503, 'SERVER', 'Хранилище настроек недоступно');
          return;
        }
        if (!isKey(clientId) || !isKey(clientSecret)) {
          sendError(res, 400, 'BAD_REQUEST', 'Client ID и Client Secret — по 32 символа из цифр и букв a–f');
          return;
        }
        try {
          // Сохраняются только ключи, которые Spotify принял.
          await spotify.check({clientId, clientSecret});
        } catch (error) {
          if (!(error instanceof SpotifyError)) throw error;
          sendError(res, 400, 'BAD_REQUEST', error.message);
          return;
        }
        keyStore.set({clientId, clientSecret});
        cached = null;
        res.json({ok: true, message: 'Ключи приняты Spotify и сохранены', ...spotifyState()});
      });

      /** POST /api/v1/media/spotify/test — проверить сохранённые ключи */
      router.post('/spotify/test', requireSuperuser, async (_req, res) => {
        const keys = keyStore?.get();
        if (!keys || !spotify) {
          sendError(res, 400, 'BAD_REQUEST', 'Ключи ещё не заданы');
          return;
        }
        try {
          await spotify.check(keys);
          res.json({ok: true, message: 'Связь со Spotify есть, ключи действуют'});
        } catch (error) {
          if (!(error instanceof SpotifyError)) throw error;
          sendError(res, 502, 'SERVER', error.message);
        }
      });

      /** DELETE /api/v1/media/spotify — удалить ключи */
      router.delete('/spotify', requireSuperuser, (_req, res) => {
        keyStore?.clear();
        cached = null;
        res.json({ok: true, message: 'Ключи удалены', ...spotifyState()});
      });

      return router;
    },
  };
}

/** Модуль «Медиа» с настоящими командами; ключи Spotify — в `spotifyFile`. */
export function createRealMediaModule(spotifyFile: string | null): ServerModule {
  return createMediaModule(runCommand, createSpotifyCoverFinder(), {
    store: createSpotifyKeyStore(spotifyFile),
  });
}
