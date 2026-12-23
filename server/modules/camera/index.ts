import path from 'node:path';
import {Router} from 'express';
import type {CameraState} from '../../../src/api/client.ts';
import {sendError} from '../../errors.ts';
import type {ServerModule} from '../types.ts';
import {
  CameraError,
  findLatestSnapshot,
  isSnapshotName,
  runSnapshotCommand,
  takeSnapshot,
} from './snapshots.ts';
import type {CameraOptions, SnapshotFile, SnapshotRunner} from './snapshots.ts';

// Снимки по расписанию пока делает бот: раз в 15 минут в ту же папку.
const SCHEDULE_INTERVAL_SEC = 15 * 60;

export function createCameraModule(
  options: CameraOptions,
  run: SnapshotRunner = runSnapshotCommand
): ServerModule {
  return {
    id: 'camera',
    title: 'Камера',
    createRouter() {
      const router = Router();
      // Камера одна: одновременные запросы снимка получают один и тот же кадр.
      let inFlight: Promise<SnapshotFile> | null = null;

      /** GET /api/v1/camera/state */
      router.get('/state', async (_req, res) => {
        const latest = await findLatestSnapshot(options.snapshotsDir);
        const state: CameraState = {
          cameraName: 'USB-камера',
          snapshotUrl: latest ? `/api/v1/camera/snapshots/${latest.name}` : null,
          capturedAt: latest ? latest.capturedAt.toISOString() : null,
          resolution: '1280 × 720',
          isStreaming: false,
          snapshotIntervalSec: SCHEDULE_INTERVAL_SEC,
        };
        res.json(state);
      });

      /** GET /api/v1/camera/snapshots/:name — файл снимка, только после входа */
      router.get('/snapshots/:name', (req, res) => {
        const name = req.params.name;
        // Имя проверяется по шаблону, поэтому выйти за пределы папки нельзя.
        if (!isSnapshotName(name)) {
          sendError(res, 404, 'NOT_FOUND', 'Снимок не найден');
          return;
        }
        res.setHeader('Cache-Control', 'private, max-age=86400, immutable');
        res.sendFile(path.join(path.resolve(options.snapshotsDir), name), (error) => {
          if (error && !res.headersSent) {
            sendError(res, 404, 'NOT_FOUND', 'Снимок не найден');
          }
        });
      });

      /** POST /api/v1/camera/snapshot — сделать снимок сейчас */
      router.post('/snapshot', async (_req, res) => {
        inFlight ??= takeSnapshot(options, run).finally(() => {
          inFlight = null;
        });
        try {
          const snapshot = await inFlight;
          const time = snapshot.capturedAt.toLocaleTimeString('ru-RU', {
            hour: '2-digit',
            minute: '2-digit',
          });
          res.json({ok: true, message: `Снимок сохранён (${time})`});
        } catch (error) {
          if (!(error instanceof CameraError)) throw error;
          console.error('[camera]', error.message);
          sendError(res, 502, 'SERVER', 'Камера не ответила');
        }
      });

      return router;
    },
  };
}
