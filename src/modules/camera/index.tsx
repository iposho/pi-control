import React, {useEffect, useRef, useState} from 'react';
import {Camera, Radio, Video} from 'lucide-react';
import {api, ApiError, formatTimeShort, type CameraClip} from '../../api/client';
import {ConfirmAction} from '../../components/ConfirmAction';
import {ErrorState, ScreenSkeleton, WidgetSkeleton} from '../../components/States';
import {useApp} from '../../context/AppContext';
import {useApiQuery} from '../../hooks/useApiQuery';
import type {AppModule} from '../../types/module';
import {formatBytes, formatWhen, plural} from '../../utils/format';

const NBSP = '\u00a0';

function formatSnapshotInterval(sec: number): string {
  if (sec <= 0) return 'Снимки по расписанию выключены';
  const mins = Math.max(1, Math.round(sec / 60));
  return `Снимок по расписанию — ${plural(mins, 'каждую', 'каждые', 'каждые')} ${mins}${NBSP}${plural(mins, 'минуту', 'минуты', 'минут')}`;
}

/** «10 секунд», «1 секунда». */
function secondsWords(seconds: number): string {
  return `${seconds}${NBSP}${plural(seconds, 'секунда', 'секунды', 'секунд')}`;
}

/** «Записать 10 секунд», «…1 секунду»: после глагола — винительный падеж. */
function secondsToRecord(seconds: number): string {
  return `${seconds}${NBSP}${plural(seconds, 'секунду', 'секунды', 'секунд')}`;
}

const CameraFrame: React.FC<{
  src: string;
  alt: string;
  captionLeft: string;
  captionRight: string;
  compact?: boolean;
}> = ({src, alt, captionLeft, captionRight, compact = false}) => {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [src]);

  return (
    <div
      className={`relative aspect-video w-full overflow-hidden bg-black ${
        compact ? 'rounded-ui' : ''
      }`}
    >
      {imgError ? (
        <div className="flex h-full w-full items-center justify-center bg-wash px-4 text-center text-sm text-mute">
          Снимок не загрузился. Сделайте новый.
        </div>
      ) : (
        <img
          src={src}
          alt={alt}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="h-full w-full object-cover"
        />
      )}

      {!imgError && (
      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/35 to-transparent px-3.5 pt-8 pb-3">
        <div className="flex items-center justify-between gap-2 text-xs text-white/95">
          <span className="truncate font-medium">{captionLeft}</span>
          <span className="shrink-0 tabular-nums text-white/80">{captionRight}</span>
        </div>
      </div>
      )}
    </div>
  );
};

const CameraWidget: React.FC = () => {
  const {data, loading, error, isStale, updatedAt, refetch} = useApiQuery(
    'camera_state',
    api.camera.getState
  );

  if (loading) return <WidgetSkeleton />;
  if (error || !data) {
    return (
      <ErrorState
        compact
        message={error ?? 'Камера не отвечает'}
        onRetry={() => void refetch()}
      />
    );
  }

  const hasSnapshot = data.snapshotUrl !== null && data.capturedAt !== null;

  return (
    <div className="surface-card flex h-full flex-col justify-between gap-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex items-center text-ink">
            <Camera className="h-[18px] w-[18px]" />
          </div>
          <span className="text-base font-bold text-ink">
            Камера
          </span>
        </div>
        {data.isStreaming && <span className="text-xs text-mute">Идёт трансляция</span>}
      </div>

      {hasSnapshot ? (
        <CameraFrame
          compact
          src={data.snapshotUrl!}
          alt={`Последний снимок — ${data.cameraName}`}
          captionLeft={data.cameraName}
          captionRight={
            isStale && updatedAt
              ? `нет связи, данные на ${formatTimeShort(updatedAt)}`
              : formatTimeShort(data.capturedAt)
          }
        />
      ) : (
        <p className="text-sm text-mute">
          Снимков пока нет. {formatSnapshotInterval(data.snapshotIntervalSec)}.
        </p>
      )}
    </div>
  );
};

/** Раздел «Видео»: короткая запись с камеры и последние записи. */
const VideoSection: React.FC<{isStreaming: boolean}> = ({isStreaming}) => {
  const {logAction, showToast, handleApiError} = useApp();
  const videosQuery = useApiQuery('camera_videos', api.camera.getVideos);
  const [seconds, setSeconds] = useState(10);
  const [starting, setStarting] = useState(false);
  const [openClip, setOpenClip] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<CameraClip | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [, setTick] = useState(0);

  const videos = videosQuery.data;
  const recording = videos?.recording ?? null;
  const refetch = videosQuery.refetch;
  const wasRecording = useRef(false);

  // Пока идёт запись, спрашиваем сервер раз в секунду и двигаем полосу между ответами.
  useEffect(() => {
    if (!recording) return;
    const poll = window.setInterval(() => void refetch(), 1000);
    const tick = window.setInterval(() => setTick((value) => value + 1), 250);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(tick);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording !== null]);

  // Запись закончилась: говорим, чем.
  useEffect(() => {
    if (recording) {
      wasRecording.current = true;
      return;
    }
    if (!wasRecording.current || !videos) return;
    wasRecording.current = false;
    const failed = videos.lastError !== null;
    logAction({
      action: 'Запись видео',
      module: 'Камера',
      status: failed ? 'error' : 'success',
      result: failed ? (videos.lastError ?? '') : 'Видео записано',
    });
    showToast(
      failed
        ? {title: 'Видео не записалось', description: videos.lastError ?? undefined, variant: 'error'}
        : {title: 'Видео записано', variant: 'success'}
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording !== null, videos?.lastError]);

  const handleRecord = async () => {
    setStarting(true);
    try {
      await api.camera.recordVideo(seconds);
      await refetch();
    } catch (err) {
      const msg = handleApiError(err);
      logAction({action: 'Запись видео', module: 'Камера', status: 'error', result: msg});
      if (!(err instanceof ApiError && err.code === 'FORBIDDEN')) {
        showToast({title: 'Запись не началась', description: msg, variant: 'error'});
      }
    } finally {
      setStarting(false);
    }
  };

  const handleDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    try {
      const res = await api.camera.deleteVideo(toDelete.name);
      logAction({action: 'Удаление видео', module: 'Камера', status: 'success', result: res.message});
      if (openClip === toDelete.name) setOpenClip(null);
      setToDelete(null);
      await refetch();
    } catch (err) {
      const msg = handleApiError(err);
      logAction({action: 'Удаление видео', module: 'Камера', status: 'error', result: msg});
      if (!(err instanceof ApiError && err.code === 'FORBIDDEN')) {
        showToast({title: 'Видео не удалено', description: msg, variant: 'error'});
      }
    } finally {
      setDeleting(false);
    }
  };

  let body: React.ReactNode;
  if (!videos) {
    body = (
      <p className="mt-2 text-sm text-mute">
        {videosQuery.loading
          ? 'Загружаю записи…'
          : `Список записей не загрузился${videosQuery.error ? `: ${videosQuery.error}` : ''}. Обновите страницу.`}
      </p>
    );
  } else if (!videos.available) {
    body = (
      <p className="mt-2 text-sm text-mute">
        Записывать некуда: серверу не задана папка для видео. Это настраивается на сервере, не в
        приложении.
      </p>
    );
  } else {
    const elapsedMs = recording
      ? recording.elapsedMs + (videosQuery.updatedAt ? Date.now() - videosQuery.updatedAt : 0)
      : 0;
    const elapsedSec = recording ? Math.min(recording.seconds, Math.floor(elapsedMs / 1000)) : 0;
    const saving = recording !== null && elapsedMs >= recording.seconds * 1000;

    body = (
      <>
        {recording ? (
          <div className="mt-3" role="status">
            <p className="text-base text-ink">
              {saving
                ? 'Сохраняю запись…'
                : `Идёт запись: ${elapsedSec} из ${secondsWords(recording.seconds)}`}
            </p>
            <div className="mt-2 h-1 w-full max-w-sm bg-wash-2">
              <div
                className="h-full bg-ink"
                style={{width: `${Math.min(100, (elapsedMs / (recording.seconds * 1000)) * 100)}%`}}
              />
            </div>
          </div>
        ) : (
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <button
              type="button"
              disabled={starting || isStreaming}
              onClick={() => void handleRecord()}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-ui bg-accent px-5 text-sm font-bold text-on-accent disabled:opacity-60"
            >
              <Video className="h-[18px] w-[18px]" />
              Записать {secondsToRecord(seconds)}
            </button>
            <div className="flex items-center gap-1" role="group" aria-label="Длительность записи">
              {videos.durations.map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={seconds === value}
                  aria-label={secondsWords(value)}
                  onClick={() => setSeconds(value)}
                  className={`min-h-[40px] min-w-[40px] px-2.5 text-sm ${seconds === value ? 'bg-accent font-bold text-on-accent' : 'link-action'}`}
                >
                  {value}
                </button>
              ))}
              <span className="ml-1 text-sm text-mute">секунд</span>
            </div>
          </div>
        )}

        {isStreaming && !recording && (
          <p className="mt-2 text-sm text-mute">
            Пока идёт трансляция, записать видео нельзя: камера одна. Сначала выключите трансляцию.
          </p>
        )}
        {videos.lastError && !recording && (
          <p className="mt-2 text-sm text-danger">{videos.lastError}</p>
        )}

        {videos.clips.length === 0 ? (
          <p className="mt-4 text-sm text-mute">
            Записей пока нет. Храним последние {videos.keep}, старые удаляются сами.
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-rule border-t border-rule">
            {videos.clips.map((clip) => (
              <li key={clip.name} className="py-2">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <p className="min-w-0 text-base text-ink">
                    {formatWhen(clip.recordedAt)}
                    <span className="text-mute">
                      {' · '}
                      {secondsWords(clip.seconds)}
                      {' · '}
                      {formatBytes(clip.sizeBytes)}
                    </span>
                  </p>
                  <span className="flex gap-4">
                    <button
                      type="button"
                      aria-expanded={openClip === clip.name}
                      onClick={() => setOpenClip(openClip === clip.name ? null : clip.name)}
                      className="link-action min-h-[44px] text-sm"
                    >
                      {openClip === clip.name ? 'Скрыть' : 'Смотреть'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setToDelete(clip)}
                      className="link-action min-h-[44px] text-sm text-danger"
                    >
                      Удалить
                    </button>
                  </span>
                </div>
                {openClip === clip.name && (
                  <video
                    controls
                    playsInline
                    preload="metadata"
                    src={api.camera.videoUrl(clip.name)}
                    className="mt-1 aspect-video w-full max-w-2xl bg-black"
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </>
    );
  }

  return (
    <section className="surface-card">
      <h2 className="section-title text-ink">Видео</h2>
      {body}

      <ConfirmAction
        open={toDelete !== null}
        title="Удалить видео?"
        description={
          toDelete
            ? `Запись от ${formatWhen(toDelete.recordedAt)} сотрётся с сервера. Вернуть её не получится.`
            : ''
        }
        confirmLabel="Удалить видео"
        danger
        loading={deleting}
        onConfirm={() => void handleDelete()}
        onClose={() => setToDelete(null)}
      />
    </section>
  );
};

const CameraScreen: React.FC = () => {
  const {logAction, showToast, handleApiError} = useApp();
  const cameraQuery = useApiQuery('camera_state', api.camera.getState);
  const videosQuery = useApiQuery('camera_videos', api.camera.getVideos);
  const [capturing, setCapturing] = useState(false);
  const [togglingStream, setTogglingStream] = useState(false);
  const [liveClock, setLiveClock] = useState(() => formatTimeShort(Date.now()));

  const isStreaming = cameraQuery.data?.isStreaming ?? false;

  useEffect(() => {
    if (!isStreaming) return;
    const timer = window.setInterval(() => {
      setLiveClock(formatTimeShort(Date.now()));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isStreaming]);

  if (cameraQuery.loading) return <ScreenSkeleton />;
  if (cameraQuery.error || !cameraQuery.data) {
    return (
      <ErrorState
        message={cameraQuery.error ?? 'Камера не ответила'}
        onRetry={() => void cameraQuery.refetch()}
      />
    );
  }

  const cam = cameraQuery.data;
  // Камера одна: пока пишется видео, снимок и трансляция ждут.
  const recordingNow = Boolean(videosQuery.data?.recording);
  const hasSnapshot = cam.snapshotUrl !== null && cam.capturedAt !== null;

  const handleTakeSnapshot = async () => {
    setCapturing(true);
    try {
      const res = await api.camera.takeSnapshot();
      logAction({
        action: 'Снимок с камеры',
        module: 'Камера',
        status: 'success',
        result: res.message,
      });
      showToast({
        title: 'Снимок обновлён',
        description: res.message,
        variant: 'success',
      });
      await cameraQuery.refetch();
    } catch (err) {
      const msg = handleApiError(err);
      logAction({
        action: 'Снимок с камеры',
        module: 'Камера',
        status: 'error',
        result: msg,
      });
      if (!(err instanceof ApiError && err.code === 'FORBIDDEN')) {
        showToast({
          title: 'Не удалось сделать снимок',
          description: msg,
          variant: 'error',
        });
      }
    } finally {
      setCapturing(false);
    }
  };

  const handleToggleStream = async () => {
    const nextEnabled = !cam.isStreaming;
    setTogglingStream(true);
    try {
      const res = await api.camera.setStream(nextEnabled);
      const label = nextEnabled ? 'Запуск трансляции' : 'Остановка трансляции';
      logAction({
        action: label,
        module: 'Камера',
        status: 'success',
        result: res.message,
      });
      showToast({
        title: res.message,
        variant: 'info',
      });
      await cameraQuery.refetch();
    } catch (err) {
      const msg = handleApiError(err);
      logAction({
        action: 'Переключение трансляции',
        module: 'Камера',
        status: 'error',
        result: msg,
      });
      if (!(err instanceof ApiError && err.code === 'FORBIDDEN')) {
        showToast({
          title: 'Ошибка камеры',
          description: msg,
          variant: 'error',
        });
      }
    } finally {
      setTogglingStream(false);
    }
  };

  return (
    <div className="space-y-10">
      <div className="surface-card">
        {hasSnapshot ? (
          <CameraFrame
            src={cam.snapshotUrl!}
            alt={`Камера ${cam.cameraName}`}
            captionLeft={cam.isStreaming ? `Трансляция · ${cam.cameraName}` : cam.cameraName}
            captionRight={cam.isStreaming ? liveClock : formatTimeShort(cam.capturedAt)}
          />
        ) : (
          <p className="text-base text-mute">Снимков пока нет. Нажмите «Сделать снимок».</p>
        )}

        <p className="mt-4 text-sm text-mute">
          {hasSnapshot && cam.capturedAt && !cam.isStreaming
            ? `Последний снимок — ${formatWhen(cam.capturedAt)}. `
            : ''}
          {formatSnapshotInterval(cam.snapshotIntervalSec)}. {cam.cameraName}, {cam.resolution}.
        </p>

        <div className="mt-5 flex flex-col gap-3 sm:flex-row">
          <button
            type="button"
            disabled={capturing || recordingNow}
            onClick={() => void handleTakeSnapshot()}
            className="inline-flex min-h-[50px] flex-1 items-center justify-center gap-2 rounded-ui bg-accent px-5 text-sm font-bold text-on-accent disabled:opacity-60"
          >
            <Camera className="h-[18px] w-[18px]" />
            {capturing ? 'Снимаю…' : 'Сделать снимок'}
          </button>

          {api.camera.canStream && (
          <button
            type="button"
            role="switch"
            aria-checked={cam.isStreaming}
            disabled={togglingStream || recordingNow}
            onClick={() => void handleToggleStream()}
            className="flex min-h-[50px] flex-1 items-center justify-between gap-3 rounded-ui bg-wash px-4 transition-colors hover:bg-wash-2 disabled:opacity-60"
          >
            <span className="flex items-center gap-2.5 text-sm font-medium text-ink">
              {cam.isStreaming ? (
                <Radio className="h-[18px] w-[18px] text-ink" />
              ) : (
                <Video className="h-[18px] w-[18px] text-mute" />
              )}
              Трансляция
            </span>
            <span
              className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${
                cam.isStreaming ? 'bg-ink' : 'bg-faint'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-paper shadow ${
                  cam.isStreaming ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </span>
          </button>
          )}
        </div>
      </div>

      <VideoSection isStreaming={cam.isStreaming} />
    </div>
  );
};

export const cameraModule: AppModule = {
  id: 'camera',
  title: 'Камера',
  icon: Camera,
  Widget: CameraWidget,
  Screen: CameraScreen,
};
