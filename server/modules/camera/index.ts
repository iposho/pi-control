import path from 'node:path';
import express, {Router} from 'express';
import type {CameraState} from '../../../src/api/client.ts';
import {sendError} from '../../errors.ts';
import type {ServerModule} from '../types.ts';
import {createSnapshotScheduler, pruneSnapshots} from './schedule.ts';
import {createCameraStream, STREAM_BOUNDARY} from './stream.ts';
import type {CameraStream} from './stream.ts';
import {
  CameraError,
  findLatestSnapshot,
  isSnapshotName,
  runSnapshotCommand,
  takeSnapshot,
} from './snapshots.ts';
import type {CameraOptions, SnapshotFile, SnapshotRunner} from './snapshots.ts';


export function createCameraModule(
  options: CameraOptions,
  run: SnapshotRunner = runSnapshotCommand,
  streamOverride?: CameraStream
): ServerModule {
  return {
    id: 'camera',
    title: 'Камера',
    createRouter() {
      const router = Router();
      const stream = streamOverride ?? createCameraStream({});

      // Камера одна: одновременные запросы снимка получают один и тот же кадр.
      let inFlight: Promise<SnapshotFile> | null = null;
      const capture = (): Promise<SnapshotFile> => {
        // Камера одна: пока идёт трансляция, отдельный снимок сделать нельзя.
        if (stream.isOn()) return Promise.reject(new CameraError('камера занята трансляцией'));
        inFlight ??= takeSnapshot(options, run)
          .then(async (snapshot) => {
            if (options.keepSnapshots) {
              await pruneSnapshots(options.snapshotsDir, options.keepSnapshots);
            }
            return snapshot;
          })
          .finally(() => {
            inFlight = null;
          });
        return inFlight;
      };

      const scheduleMinutes = options.scheduleMinutes ?? 0;
      if (scheduleMinutes > 0) {
        createSnapshotScheduler({
          snapshotsDir: options.snapshotsDir,
          intervalMs: scheduleMinutes * 60_000,
          capture,
        }).start();
      }

      /** GET /api/v1/camera/state */
      router.get('/state', async (_req, res) => {
        const latest = await findLatestSnapshot(options.snapshotsDir);
        const state: CameraState = {
          cameraName: 'USB-камера',
          snapshotUrl: stream.isOn()
            ? '/api/v1/camera/stream'
            : latest
              ? `/api/v1/camera/snapshots/${latest.name}`
              : null,
          capturedAt: stream.isOn()
            ? new Date().toISOString()
            : latest
              ? latest.capturedAt.toISOString()
              : null,
          resolution: '1280 × 720',
          isStreaming: stream.isOn(),
          snapshotIntervalSec: scheduleMinutes * 60,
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
        if (stream.isOn()) {
          sendError(res, 409, 'BAD_REQUEST', 'Сначала выключите трансляцию: камера занята');
          return;
        }
        try {
          const snapshot = await capture();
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

      /** POST /api/v1/camera/stream {enabled} — включить или выключить трансляцию */
      router.post('/stream', express.json({limit: '1kb'}), (req, res) => {
        const enabled = (req.body as {enabled?: unknown} | undefined)?.enabled;
        if (typeof enabled !== 'boolean') {
          sendError(res, 400, 'BAD_REQUEST', 'Некорректный запрос');
          return;
        }
        stream.setOn(enabled);
        res.json({
          ok: true,
          message: enabled ? 'Трансляция включена на 5 минут' : 'Трансляция выключена',
        });
      });

      /** GET /api/v1/camera/stream — видеопоток (MJPEG) */
      router.get('/stream', (req, res) => {
        if (!stream.isOn()) {
          sendError(res, 409, 'BAD_REQUEST', 'Трансляция выключена');
          return;
        }
        res.writeHead(200, {
          'Content-Type': `multipart/x-mixed-replace; boundary=${STREAM_BOUNDARY}`,
          'Cache-Control': 'no-store',
          'X-Accel-Buffering': 'no',
        });
        const detach = stream.attach(res);
        req.on('close', detach);
      });

      return router;
    },
  };
}
