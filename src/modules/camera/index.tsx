import React, {useEffect, useState} from 'react';
import {Camera, ImageOff, Radio, Video} from 'lucide-react';
import {api, ApiError, formatDateTime, formatTimeShort} from '../../api/client';
import {ErrorState, ScreenSkeleton, WidgetSkeleton} from '../../components/States';
import {useApp} from '../../context/AppContext';
import {useApiQuery} from '../../hooks/useApiQuery';
import type {AppModule} from '../../types/module';

function formatSnapshotInterval(sec: number): string {
  if (sec <= 0) return 'Автоснимок выключен';
  const mins = Math.max(1, Math.round(sec / 60));
  return `Автоснимок каждые ${mins} мин`;
}

const CameraFrame: React.FC<{
  src: string;
  alt: string;
  isStreaming: boolean;
  captionLeft: string;
  captionRight: string;
  compact?: boolean;
}> = ({src, alt, isStreaming, captionLeft, captionRight, compact = false}) => {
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
        <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#131922] to-[#1E293B] text-faint">
          <Camera className="h-8 w-8 opacity-60" />
          <span className="mt-2 text-xs">Снимок недоступен</span>
        </div>
      ) : (
        <img
          src={src}
          alt={alt}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="h-full w-full object-cover transition-opacity duration-300"
        />
      )}

      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/35 to-transparent px-3.5 pt-8 pb-3">
        <div className="flex items-center justify-between gap-2 text-xs text-white/95">
          <span className="flex items-center gap-1.5 truncate font-medium">
            {isStreaming && (
              <span className="h-2 w-2 shrink-0 rounded-full bg-danger animate-pulse" />
            )}
            <span className="truncate">{captionLeft}</span>
          </span>
          <span className="shrink-0 font-mono-data text-[11px] text-white/80">
            {captionRight}
          </span>
        </div>
      </div>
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
        <span
          className={`text-xs font-medium ${
            data.isStreaming
              ? 'text-mute'
              : 'text-mute '
          }`}
        >
          {data.isStreaming ? 'В эфире' : 'Ожидание'}
        </span>
      </div>

      {hasSnapshot ? (
        <CameraFrame
          compact
          src={data.snapshotUrl!}
          alt={`Последний снимок — ${data.cameraName}`}
          isStreaming={data.isStreaming}
          captionLeft={data.cameraName}
          captionRight={
            isStale && updatedAt
              ? `кэш ${formatTimeShort(updatedAt)}`
              : formatTimeShort(data.capturedAt)
          }
        />
      ) : (
        <div className="surface-elevated flex aspect-video w-full flex-col items-center justify-center rounded-ui px-4 text-center">
          <ImageOff className="h-6 w-6 text-faint" />
          <p className="mt-2 text-xs font-medium text-mute">
            Снимков пока нет
          </p>
          <p className="mt-0.5 text-[11px] text-faint">
            {formatSnapshotInterval(data.snapshotIntervalSec)}
          </p>
        </div>
      )}
    </div>
  );
};

const CameraScreen: React.FC = () => {
  const {logAction, showToast, handleApiError} = useApp();
  const cameraQuery = useApiQuery('camera_state', api.camera.getState);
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
        message={cameraQuery.error ?? 'Не удалось подключиться к модулю камеры'}
        onRetry={() => void cameraQuery.refetch()}
      />
    );
  }

  const cam = cameraQuery.data;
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
            isStreaming={cam.isStreaming}
            captionLeft={cam.isStreaming ? `Прямой эфир · ${cam.cameraName}` : cam.cameraName}
            captionRight={cam.isStreaming ? liveClock : formatTimeShort(cam.capturedAt)}
          />
        ) : (
          <div className="surface-elevated flex aspect-video w-full flex-col items-center justify-center px-6 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-ui bg-wash-2 text-mute">
              <ImageOff className="h-6 w-6" />
            </div>
            <p className="mt-3 text-base font-bold text-ink">
              Снимков пока нет
            </p>
            <p className="mt-1 text-xs text-mute">
              {formatSnapshotInterval(cam.snapshotIntervalSec)}
            </p>
            <button
              type="button"
              disabled={capturing}
              onClick={() => void handleTakeSnapshot()}
              className="mt-4 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-ui bg-accent px-4 text-sm font-bold text-on-accent disabled:opacity-60"
            >
              <Camera className="h-4 w-4" />
              {capturing ? 'Получение кадра...' : 'Сделать снимок'}
            </button>
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-mute">
          <span>
            {cam.cameraName} · {cam.resolution}
          </span>
          <span className="tabular-nums">
            {formatSnapshotInterval(cam.snapshotIntervalSec)}
          </span>
        </div>

        {hasSnapshot && (
          <p className="mt-1 text-xs text-faint tabular-nums">
            Последний снимок: {formatDateTime(cam.capturedAt)}
          </p>
        )}

        <div className="mt-5 flex flex-col gap-3 sm:flex-row">
          <button
            type="button"
            disabled={capturing}
            onClick={() => void handleTakeSnapshot()}
            className="inline-flex min-h-[50px] flex-1 items-center justify-center gap-2 rounded-ui bg-accent px-5 text-sm font-bold text-on-accent disabled:opacity-60"
          >
            <Camera className="h-[18px] w-[18px]" />
            {capturing ? 'Получение кадра...' : 'Сделать снимок'}
          </button>

          {api.camera.canStream && (
          <button
            type="button"
            role="switch"
            aria-checked={cam.isStreaming}
            disabled={togglingStream}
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
