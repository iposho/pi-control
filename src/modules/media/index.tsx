import React, {useEffect, useRef, useState} from 'react';
import {Music, Volume2, VolumeX} from 'lucide-react';
import {api, ApiError, formatTimeShort, type MediaState} from '../../api/client';
import {ErrorState, ScreenSkeleton, WidgetSkeleton} from '../../components/States';
import {useApp} from '../../context/AppContext';
import {useApiQuery} from '../../hooks/useApiQuery';
import type {AppModule} from '../../types/module';
import {formatWhen} from '../../utils/format';

function getMediaStatusMeta(state: MediaState): {label: string; textClass: string} {
  if (!state.isRunning) {
    return {
      label: 'Плеер не запущен',
      textClass: 'text-mute ',
    };
  }
  if (state.isPlaying) {
    return {
      label: 'Играет',
      textClass: 'text-link ',
    };
  }
  return {
    label: 'Тишина',
    textClass: 'text-mute ',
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
        className={`surface-elevated flex items-center justify-center text-faint ${className}`}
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
    <div className="surface-card flex h-full flex-col justify-between gap-4">
      <div>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex items-center text-ink">
              <Music className="h-[18px] w-[18px]" />
            </div>
            <span className="text-base font-bold text-ink">
              Медиа
            </span>
          </div>
          <span className={`text-xs font-medium ${statusMeta.textClass}`}>
            {statusMeta.label}
          </span>
        </div>

        {(() => {
          // Когда тихо, показываем то, что играло последним.
          const shown = data.track ?? data.lastTrack ?? null;
          return (
            <div className="mt-4 flex items-center gap-3.5">
              <AlbumCover
                src={shown?.coverUrl ?? null}
                alt={shown ? `Обложка ${shown.title}` : 'Обложка отсутствует'}
                className="h-14 w-14 shrink-0"
              />
              <div className="min-w-0 flex-1">
                {shown ? (
                  <>
                    <p className="truncate text-sm font-bold text-ink">{shown.title}</p>
                    <p className="mt-0.5 truncate text-xs text-mute">
                      {data.track ? '' : 'играл последним · '}
                      {shown.artist ?? '—'}
                    </p>
                  </>
                ) : (
                  <p className="text-sm text-mute">
                    {data.isRunning ? 'Ничего не играет' : 'Плеер не запущен'}
                  </p>
                )}
              </div>
            </div>
          );
        })()}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-rule pt-3 text-xs text-mute tabular-nums">
        <span className="inline-flex items-center gap-1.5">
          {data.muted ? (
            <VolumeX className="h-3.5 w-3.5 text-warn" />
          ) : (
            <Volume2 className="h-3.5 w-3.5" />
          )}
          {data.muted ? 'Без звука' : `Громкость ${data.volume}%`}
        </span>
        {isStale && updatedAt && (
          <span className="text-warn">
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
    <div className="max-w-xl space-y-10">
      <div>
        {m.track ? (
          <>
            {/* Обложка есть только у играющего трека: пустую заглушку не показываем. */}
            <div className="aspect-square w-full max-w-[260px] overflow-hidden">
              <AlbumCover
                src={m.track.coverUrl ?? null}
                alt={`Обложка ${m.track.title}`}
                className="h-full w-full"
              />
            </div>
            <p className="mt-4 text-sm text-mute">{statusMeta.label}</p>
            <h2 className="figure mt-1 text-ink">{m.track.title}</h2>
            <p className="mt-2 text-base text-mute">
              {[m.track.artist, m.track.album].filter(Boolean).join(' · ') || '—'}
            </p>
          </>
        ) : m.lastTrack ? (
          <>
            <h2 className="figure text-ink">{m.isRunning ? 'Тишина' : 'Плеер не запущен'}</h2>
            <p className="mt-4 text-sm text-mute">
              Последним играл, {formatWhen(m.lastTrack.playedAt)}
            </p>
            <div className="mt-2 flex items-center gap-4">
              <AlbumCover
                src={m.lastTrack.coverUrl}
                alt={`Обложка ${m.lastTrack.title}`}
                className="h-20 w-20 shrink-0"
              />
              <div className="min-w-0">
                <p className="section-title text-ink">{m.lastTrack.title}</p>
                <p className="mt-1 text-base text-mute">
                  {[m.lastTrack.artist, m.lastTrack.album].filter(Boolean).join(' · ') || '—'}
                </p>
              </div>
            </div>
          </>
        ) : (
          <>
            <h2 className="figure text-ink">{m.isRunning ? 'Тишина' : 'Плеер не запущен'}</h2>
            <p className="mt-2 max-w-md text-base text-mute">
              {m.isRunning
                ? 'Сейчас ничего не играет. Когда что-нибудь включите, здесь останется последний трек.'
                : 'Включите музыку на Raspberry Pi — здесь появятся название и обложка.'}
            </p>
          </>
        )}
      </div>

      {/* Громкость и кнопка «Без звука» */}
      <div className="surface-card">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-medium text-ink">
            Громкость
          </span>
          <span className="text-sm font-bold text-ink tabular-nums">
            {m.muted ? 'Без звука' : `${displayVolume}%`}
          </span>
        </div>

        <div className="mt-4 flex items-center gap-3">
          <Volume2
            className={`h-5 w-5 shrink-0 ${
              m.muted
                ? 'text-faint '
                : 'text-mute '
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
            className="pi-slider w-full bg-wash-2 disabled:opacity-40"
            style={{
              background: `linear-gradient(to right, var(--ink) 0%, var(--ink) ${displayVolume}%, var(--wash-2) ${displayVolume}%, rgba(148,163,184,0.25) 100%)`,
            }}
          />
        </div>

        <button
          type="button"
          disabled={!m.isRunning || muteBusy}
          onClick={() => void handleToggleMute()}
          className={`mt-4 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-ui px-4 text-sm font-medium transition-colors  disabled:opacity-50 ${
            m.muted
              ? 'bg-accent font-bold text-on-accent  '
              : 'bg-wash text-ink hover:bg-wash-2   '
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
