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
      className={`relative aspect-video w-full overflow-hidden bg-slate-900 ${
        compact ? 'rounded-[16px]' : 'rounded-[18px]'
      }`}
    >
      {imgError ? (
        <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#131922] to-[#1E293B] text-slate-400">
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
              <span className="h-2 w-2 shrink-0 rounded-full bg-red-500 animate-pulse" />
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
    <div className="surface-card animate-card-enter flex h-full flex-col justify-between gap-3.5 rounded-[22px] p-5 transition-transform active:scale-[0.99]">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-[12px] bg-[#0D9488]/10 text-[#0D9488] dark:bg-[#14B8A6]/12 dark:text-[#2DD4BF]">
            <Camera className="h-[18px] w-[18px]" />
          </div>
          <span className="text-sm font-semibold text-slate-900 dark:text-[#EEF2F6]">
            Камера
          </span>
        </div>
        <span
          className={`text-xs font-medium ${
            data.isStreaming
              ? 'text-emerald-600 dark:text-emerald-400'
              : 'text-slate-500 dark:text-slate-400'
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
        <div className="surface-elevated flex aspect-video w-full flex-col items-center justify-center rounded-[16px] px-4 text-center">
          <ImageOff className="h-6 w-6 text-slate-400 dark:text-slate-500" />
          <p className="mt-2 text-xs font-medium text-slate-600 dark:text-slate-300">
            Снимков пока нет
          </p>
          <p className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500">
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
    <div className="space-y-4">
      <div className="surface-card animate-card-enter rounded-[22px] p-4 sm:p-5">
        {hasSnapshot ? (
          <CameraFrame
            src={cam.snapshotUrl!}
            alt={`Камера ${cam.cameraName}`}
            isStreaming={cam.isStreaming}
            captionLeft={cam.isStreaming ? `Прямой эфир · ${cam.cameraName}` : cam.cameraName}
            captionRight={cam.isStreaming ? liveClock : formatTimeShort(cam.capturedAt)}
          />
        ) : (
          <div className="surface-elevated flex aspect-video w-full flex-col items-center justify-center rounded-[18px] px-6 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-[16px] bg-slate-200/70 text-slate-500 dark:bg-white/[0.06] dark:text-slate-400">
              <ImageOff className="h-6 w-6" />
            </div>
            <p className="mt-3 text-base font-semibold text-slate-900 dark:text-[#EEF2F6]">
              Снимков пока нет
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {formatSnapshotInterval(cam.snapshotIntervalSec)}
            </p>
            <button
              type="button"
              disabled={capturing}
              onClick={() => void handleTakeSnapshot()}
              className="mt-4 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[13px] bg-[#0D9488] px-4 text-sm font-semibold text-white transition-transform active:scale-[0.98] disabled:opacity-60 dark:bg-[#14B8A6] dark:text-[#071513]"
            >
              <Camera className="h-4 w-4" />
              {capturing ? 'Получение кадра...' : 'Сделать снимок'}
            </button>
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span>
            {cam.cameraName} · {cam.resolution}
          </span>
          <span className="tabular-nums">
            {formatSnapshotInterval(cam.snapshotIntervalSec)}
          </span>
        </div>

        {hasSnapshot && (
          <p className="mt-1 text-xs text-slate-400 tabular-nums dark:text-slate-500">
            Последний снимок: {formatDateTime(cam.capturedAt)}
          </p>
        )}

        <div className="mt-5 flex flex-col gap-3 sm:flex-row">
          <button
            type="button"
            disabled={capturing}
            onClick={() => void handleTakeSnapshot()}
            className="inline-flex min-h-[50px] flex-1 items-center justify-center gap-2 rounded-[14px] bg-[#0D9488] px-5 text-sm font-semibold text-white transition-transform active:scale-[0.98] disabled:opacity-60 dark:bg-[#14B8A6] dark:text-[#071513]"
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
            className="flex min-h-[50px] flex-1 items-center justify-between gap-3 rounded-[14px] bg-slate-100 px-4 transition-colors hover:bg-slate-200/80 disabled:opacity-60 dark:bg-white/[0.06] dark:hover:bg-white/[0.1]"
          >
            <span className="flex items-center gap-2.5 text-sm font-medium text-slate-900 dark:text-[#EEF2F6]">
              {cam.isStreaming ? (
                <Radio className="h-[18px] w-[18px] text-[#0D9488] dark:text-[#2DD4BF]" />
              ) : (
                <Video className="h-[18px] w-[18px] text-slate-500 dark:text-slate-400" />
              )}
              Трансляция
            </span>
            <span
              className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${
                cam.isStreaming
                  ? 'bg-[#0D9488] dark:bg-[#14B8A6]'
                  : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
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
