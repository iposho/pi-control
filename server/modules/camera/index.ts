import {unlink} from 'node:fs/promises';
import path from 'node:path';
import express, {Router} from 'express';
import type {CameraState, CameraVideos} from '../../../src/api/client.ts';
import {sendError} from '../../errors.ts';
import type {ServerModule} from '../types.ts';
import {createSnapshotScheduler, pruneSnapshots} from './schedule.ts';
import {createShareStore} from './share.ts';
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
import {
  isClipName,
  isVideoSeconds,
  KEEP_CLIPS,
  listClips,
  recordClip,
  recordWithFfmpeg,
  VIDEO_SECONDS,
} from './video.ts';
import type {VideoRecorder} from './video.ts';

export function createCameraModule(
  options: CameraOptions,
  run: SnapshotRunner = runSnapshotCommand,
  streamOverride?: CameraStream,
  record: VideoRecorder = recordWithFfmpeg
): ServerModule {
  const shares = createShareStore();
  return {
    id: 'camera',
    title: 'Камера',
    createPublicRouter() {
      const router = Router();
      /** GET /s/:token — снимок по ссылке на час; вход не нужен, ключ в самой ссылке */
      router.get('/s/:token', (req, res) => {
        const name = shares.resolve(String(req.params.token));
        const gone = () => res.status(404).type('text/plain; charset=utf-8').send('Ссылка не действует: её срок вышел или её отозвали.');
        if (!name || !isSnapshotName(name)) {
          gone();
          return;
        }
        // Снимок не должен оседать в кэшах и поисковиках: через час его здесь уже нет.
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        res.setHeader('Referrer-Policy', 'no-referrer');
        res.sendFile(path.join(path.resolve(options.snapshotsDir), name), (error) => {
          if (error && !res.headersSent) gone();
        });
      });
      return router;
    },
    createRouter() {
      const router = Router();

      const shareList = () => shares.active().map((share) => ({path: `/s/${share.token}`, expiresAt: new Date(share.expiresAt).toISOString()}));

      /** GET /api/v1/camera/shares — действующие ссылки на снимки */
      router.get('/shares', (_req, res) => {
        res.json(shareList());
      });

      /** POST /api/v1/camera/share — ссылка на последний снимок, действует час */
      router.post('/share', async (_req, res) => {
        const latest = await findLatestSnapshot(options.snapshotsDir);
        if (!latest) {
          sendError(res, 409, 'BAD_REQUEST', 'Снимков пока нет — делиться нечем');
          return;
        }
        const share = shares.create(latest.name);
        res.json({path: `/s/${share.token}`, expiresAt: new Date(share.expiresAt).toISOString(), capturedAt: latest.capturedAt.toISOString()});
      });

      /** DELETE /api/v1/camera/shares — отозвать все ссылки сразу */
      router.delete('/shares', (_req, res) => {
        const count = shares.revokeAll();
        res.json({ok: true, message: count > 0 ? `Отозвано ссылок: ${count}` : 'Действующих ссылок не было'});
      });

      const stream = streamOverride ?? createCameraStream({});

      // Камера одна: одновременные запросы снимка получают один и тот же кадр.
      let inFlight: Promise<SnapshotFile> | null = null;
      // Идущая запись видео: камера занята, пока она не закончится.
      let recording: {startedAt: number; seconds: number; done: Promise<void>} | null = null;
      let lastVideoError: string | null = null;

      const capture = (): Promise<SnapshotFile> => {
        // Камера одна: пока идёт трансляция или запись, отдельный снимок сделать нельзя.
        if (stream.isOn()) return Promise.reject(new CameraError('камера занята трансляцией'));
        if (recording) return Promise.reject(new CameraError('камера занята записью видео'));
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
          // Снимок по расписанию ждёт конца записи, а не считается неудавшимся.
          capture: async () => {
            await recording?.done;
            return capture();
          },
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
      router.get('/snapshots/:name', async (req, res) => {
        const isLatest = req.params.name === 'latest.jpg';
        const name = isLatest ? ((await findLatestSnapshot(options.snapshotsDir))?.name ?? '') : req.params.name;
        // Имя проверяется по шаблону, поэтому выйти за пределы папки нельзя.
        if (!isSnapshotName(name)) {
          sendError(res, 404, 'NOT_FOUND', 'Снимок не найден');
          return;
        }
        res.setHeader('Cache-Control', isLatest ? 'private, no-store' : 'private, max-age=86400, immutable');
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
        if (recording) {
          sendError(res, 409, 'BAD_REQUEST', 'Идёт запись видео: камера занята. Снимок можно сделать, когда она закончится');
          return;
        }
        try {
          const snapshot = await capture();
          const time = snapshot.capturedAt.toLocaleTimeString('ru-RU', {
            hour: '2-digit',
            minute: '2-digit',
          });
          res.json({ok: true, message: `Снимок сохранён (${time})`, name: snapshot.name, capturedAt: snapshot.capturedAt.toISOString()});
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
        if (enabled && recording) {
          sendError(res, 409, 'BAD_REQUEST', 'Идёт запись видео: камера занята. Трансляцию можно включить, когда она закончится');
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

      const clipsDir = options.clipsDir ? path.resolve(options.clipsDir) : null;

      /** GET /api/v1/camera/videos — записи, идущая запись и чем кончилась последняя неудачная */
      router.get('/videos', async (_req, res) => {
        const videos: CameraVideos = {
          available: clipsDir !== null,
          durations: [...VIDEO_SECONDS],
          keep: KEEP_CLIPS,
          recording: recording
            ? {seconds: recording.seconds, elapsedMs: Date.now() - recording.startedAt}
            : null,
          lastError: lastVideoError,
          clips: clipsDir ? await listClips(clipsDir) : [],
        };
        res.json(videos);
      });

      /**
       * POST /api/v1/camera/video {seconds} — записать короткое видео.
       * Отвечает сразу; ход и итог читаются по GET /videos.
       */
      router.post('/video', express.json({limit: '1kb'}), (req, res) => {
        const seconds = (req.body as {seconds?: unknown} | undefined)?.seconds;
        if (!isVideoSeconds(seconds)) {
          sendError(res, 400, 'BAD_REQUEST', `Длительность — ${VIDEO_SECONDS.join(', ')} секунд`);
          return;
        }
        if (!clipsDir) {
          sendError(res, 503, 'SERVER', 'На сервере не задана папка для видео');
          return;
        }
        if (stream.isOn()) {
          sendError(res, 409, 'BAD_REQUEST', 'Сначала выключите трансляцию: камера занята');
          return;
        }
        if (recording) {
          sendError(res, 409, 'BAD_REQUEST', 'Запись уже идёт. Дождитесь, пока она закончится');
          return;
        }
        if (inFlight) {
          sendError(res, 409, 'BAD_REQUEST', 'Камера делает снимок. Повторите через несколько секунд');
          return;
        }
        lastVideoError = null;
        const done = recordClip(
          {dir: clipsDir, device: options.videoDevice ?? '/dev/video0', seconds},
          record
        ).then(
          () => {},
          (error: unknown) => {
            console.error('[camera] видео не записалось:', error instanceof Error ? error.message : error);
            // Подробности остаются в журнале сервера; человеку — что случилось и что делать.
            lastVideoError =
              'Видео не записалось: камера не ответила или занята другой программой. Попробуйте ещё раз через минуту.';
          }
        );
        const current = {startedAt: Date.now(), seconds, done};
        recording = current;
        void done.finally(() => {
          if (recording === current) recording = null;
        });
        res.json({ok: true, message: `Запись началась: ${seconds} секунд`});
      });

      /** GET /api/v1/camera/videos/:name — файл записи, только после входа; отдаётся и по частям (Range) */
      router.get('/videos/:name', (req, res) => {
        const name = req.params.name;
        // Имя проверяется по шаблону, поэтому выйти за пределы папки нельзя.
        if (!clipsDir || !isClipName(name)) {
          sendError(res, 404, 'NOT_FOUND', 'Запись не найдена');
          return;
        }
        res.setHeader('Cache-Control', 'private, max-age=86400, immutable');
        res.sendFile(path.join(clipsDir, name), (error) => {
          if (error && !res.headersSent) {
            sendError(res, 404, 'NOT_FOUND', 'Запись не найдена');
          }
        });
      });

      /** DELETE /api/v1/camera/videos/:name — удалить запись; вернуть её нельзя */
      router.delete('/videos/:name', async (req, res) => {
        const name = req.params.name;
        if (!clipsDir || !isClipName(name)) {
          sendError(res, 404, 'NOT_FOUND', 'Запись не найдена');
          return;
        }
        try {
          await unlink(path.join(clipsDir, name));
        } catch {
          sendError(res, 404, 'NOT_FOUND', 'Запись не найдена');
          return;
        }
        res.json({ok: true, message: 'Запись удалена'});
      });

      return router;
    },
  };
}
