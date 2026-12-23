import React, {useEffect, useRef, useState} from 'react';
import {Music, Volume2, VolumeX} from 'lucide-react';
import {api, ApiError, formatTimeShort, type MediaState} from '../../api/client';
import {ErrorState, ScreenSkeleton, WidgetSkeleton} from '../../components/States';
import {useApp} from '../../context/AppContext';
import {useApiQuery} from '../../hooks/useApiQuery';
import type {AppModule} from '../../types/module';

function getMediaStatusMeta(state: MediaState): {label: string; textClass: string} {
  if (!state.isRunning) {
    return {
      label: 'Плеер не запущен',
      textClass: 'text-slate-500 dark:text-slate-400',
    };
  }
  if (state.isPlaying) {
    return {
      label: 'Играет',
      textClass: 'text-[#0D9488] dark:text-[#2DD4BF]',
    };
  }
  return {
    label: 'Тишина',
    textClass: 'text-slate-500 dark:text-slate-400',
  };
}

const AlbumCover: React.FC<{src: string | null; alt: string; className?: string}> = ({
  src,
  alt,
  className = '',
}) => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <div
        className={`surface-elevated flex items-center justify-center text-slate-400 dark:text-slate-500 ${className}`}
      >
        <Music className="h-8 w-8" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`object-cover ${className}`}
    />
  );
};

const MediaWidget: React.FC = () => {
  const {data, loading, error, isStale, updatedAt, refetch} = useApiQuery(
    'media_state',
    api.media.getState
  );

  if (loading) return <WidgetSkeleton />;
  if (error || !data) {
    return (
      <ErrorState
        compact
        message={error ?? 'Медиаплеер недоступен'}
        onRetry={() => void refetch()}
      />
    );
  }

  const statusMeta = getMediaStatusMeta(data);

  return (
    <div className="surface-card animate-card-enter flex h-full flex-col justify-between gap-4 rounded-[22px] p-5 transition-transform active:scale-[0.99]">
      <div>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-[12px] bg-[#0D9488]/10 text-[#0D9488] dark:bg-[#14B8A6]/12 dark:text-[#2DD4BF]">
              <Music className="h-[18px] w-[18px]" />
            </div>
            <span className="text-sm font-semibold text-slate-900 dark:text-[#EEF2F6]">
              Медиа
            </span>
          </div>
          <span className={`text-xs font-medium ${statusMeta.textClass}`}>
            {statusMeta.label}
          </span>
        </div>

        <div className="mt-4 flex items-center gap-3.5">
          <AlbumCover
            src={data.track?.coverUrl ?? null}
            alt={data.track ? `Обложка ${data.track.title}` : 'Обложка отсутствует'}
            className="h-14 w-14 shrink-0 rounded-[14px]"
          />
          <div className="min-w-0 flex-1">
            {data.track ? (
              <>
                <p className="truncate text-sm font-semibold text-slate-900 dark:text-[#EEF2F6]">
                  {data.track.title}
                </p>
                <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                  {data.track.artist ?? '—'}
                </p>
              </>
            ) : (
              <>
                <p className="truncate text-sm font-medium text-slate-500 dark:text-slate-400">
                  {data.isRunning ? 'Трек не определён' : 'Нет воспроизведения'}
                </p>
                <p className="mt-0.5 truncate text-xs text-slate-400 dark:text-slate-500">
                  —
                </p>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs text-slate-500 tabular-nums dark:border-white/[0.06] dark:text-slate-400">
        <span className="inline-flex items-center gap-1.5">
          {data.muted ? (
            <VolumeX className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
          ) : (
            <Volume2 className="h-3.5 w-3.5" />
          )}
          {data.muted ? 'Без звука' : `Громкость ${data.volume}%`}
        </span>
        {isStale && updatedAt && (
          <span className="text-amber-600 dark:text-amber-400">
            кэш {formatTimeShort(updatedAt)}
          </span>
        )}
      </div>
    </div>
  );
};

const MediaScreen: React.FC = () => {
  const {logAction, showToast, handleApiError} = useApp();
  const mediaQuery = useApiQuery('media_state', api.media.getState);
  const [muteBusy, setMuteBusy] = useState(false);
  const [localVolume, setLocalVolume] = useState<number | null>(null);
  const volumeTimerRef = useRef<number | null>(null);

  const serverVolume = mediaQuery.data?.volume ?? 0;
  const displayVolume = localVolume ?? serverVolume;

  useEffect(() => {
    return () => {
      if (volumeTimerRef.current !== null) {
        window.clearTimeout(volumeTimerRef.current);
      }
    };
  }, []);

  if (mediaQuery.loading) return <ScreenSkeleton />;
  if (mediaQuery.error || !mediaQuery.data) {
    return (
      <ErrorState
        message={mediaQuery.error ?? 'Не удалось подключиться к аудиосерверу'}
        onRetry={() => void mediaQuery.refetch()}
      />
    );
  }

  const m = mediaQuery.data;
  const statusMeta = getMediaStatusMeta(m);

  const handleToggleMute = async () => {
    setMuteBusy(true);
    try {
      const res = await api.media.toggleMute();
      logAction({
        action: m.muted ? 'Включение звука' : 'Отключение звука',
        module: 'Медиа',
        status: 'success',
        result: res.message,
      });
      showToast({
        title: res.message,
        variant: 'info',
      });
      await mediaQuery.refetch();
    } catch (err) {
      const msg = handleApiError(err);
      logAction({
        action: 'Переключение звука',
        module: 'Медиа',
        status: 'error',
        result: msg,
      });
      if (!(err instanceof ApiError && err.code === 'FORBIDDEN')) {
        showToast({
          title: 'Ошибка медиаплеера',
          description: msg,
          variant: 'error',
        });
      }
    } finally {
      setMuteBusy(false);
    }
  };

  const commitVolume = (nextVol: number) => {
    setLocalVolume(nextVol);
    if (volumeTimerRef.current !== null) {
      window.clearTimeout(volumeTimerRef.current);
    }
    volumeTimerRef.current = window.setTimeout(async () => {
      try {
        const res = await api.media.setVolume(nextVol);
        setLocalVolume(null);
        logAction({
          action: 'Изменение громкости',
          module: 'Медиа',
          status: 'success',
          result: res.message,
        });
        await mediaQuery.refetch();
      } catch (err) {
        setLocalVolume(null);
        const msg = handleApiError(err);
        if (!(err instanceof ApiError && err.code === 'FORBIDDEN')) {
          showToast({
            title: 'Не удалось изменить громкость',
            description: msg,
            variant: 'error',
          });
        }
      }
    }, 260);
  };

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <div className="surface-card animate-card-enter rounded-[24px] p-5 sm:p-6">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Состояние плеера
          </span>
          <span className={`text-xs font-semibold ${statusMeta.textClass}`}>
            {statusMeta.label}
          </span>
        </div>

        {/* Обложка или нейтральная заглушка */}
        <div className="mx-auto mt-5 aspect-square w-full max-w-[260px] overflow-hidden rounded-[20px]">
          <AlbumCover
            src={m.track?.coverUrl ?? null}
            alt={m.track ? `Обложка ${m.track.title}` : 'Нет обложки'}
            className="h-full w-full"
          />
        </div>

        <div className="mt-6 text-center">
          {m.track ? (
            <>
              <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-[#EEF2F6]">
                {m.track.title}
              </h2>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                {[m.track.artist, m.track.album].filter(Boolean).join(' · ') || '—'}
              </p>
            </>
          ) : (
            <>
              <h2 className="text-lg font-semibold text-slate-700 dark:text-slate-300">
                {m.isRunning ? 'Нет данных о треке' : 'Плеер не запущен'}
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {m.isRunning
                  ? 'Сервер не передал название текущего трека'
                  : 'Запустите воспроизведение на сервере Raspberry Pi'}
              </p>
            </>
          )}
        </div>
      </div>

      {/* Громкость и кнопка «Без звука» */}
      <div className="surface-card animate-card-enter rounded-[22px] p-5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-medium text-slate-900 dark:text-[#EEF2F6]">
            Громкость
          </span>
          <span className="text-sm font-semibold text-slate-900 tabular-nums dark:text-[#EEF2F6]">
            {m.muted ? 'Без звука' : `${displayVolume}%`}
          </span>
        </div>

        <div className="mt-4 flex items-center gap-3">
          <Volume2
            className={`h-5 w-5 shrink-0 ${
              m.muted
                ? 'text-slate-400 dark:text-slate-600'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          />
          <input
            type="range"
            min={0}
            max={100}
            disabled={!m.isRunning}
            value={displayVolume}
            aria-label="Громкость воспроизведения"
            onChange={(e) => commitVolume(Number(e.target.value))}
            className="pi-slider w-full bg-slate-200 disabled:opacity-40 dark:bg-white/[0.1]"
            style={{
              background: `linear-gradient(to right, #14B8A6 0%, #14B8A6 ${displayVolume}%, rgba(148,163,184,0.25) ${displayVolume}%, rgba(148,163,184,0.25) 100%)`,
            }}
          />
        </div>

        <button
          type="button"
          disabled={!m.isRunning || muteBusy}
          onClick={() => void handleToggleMute()}
          className={`mt-4 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[14px] px-4 text-sm font-medium transition-colors active:scale-[0.99] disabled:opacity-50 ${
            m.muted
              ? 'bg-[#0D9488] font-semibold text-white dark:bg-[#14B8A6] dark:text-[#071513]'
              : 'bg-slate-100 text-slate-800 hover:bg-slate-200/80 dark:bg-white/[0.07] dark:text-slate-100 dark:hover:bg-white/[0.11]'
          }`}
        >
          {m.muted ? (
            <>
              <Volume2 className="h-[18px] w-[18px]" />
              Включить звук
            </>
          ) : (
            <>
              <VolumeX className="h-[18px] w-[18px]" />
              Без звука
            </>
          )}
        </button>
      </div>
    </div>
  );
};

export const mediaModule: AppModule = {
  id: 'media',
  title: 'Медиа',
  icon: Music,
  Widget: MediaWidget,
  Screen: MediaScreen,
};
