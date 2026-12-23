import React, {useEffect, useState} from 'react';
import {Bird, ImageOff} from 'lucide-react';
import {api, formatDateTime, formatTimeShort} from '../../api/client';
import {ErrorState, ScreenSkeleton, WidgetSkeleton} from '../../components/States';
import {useApiQuery} from '../../hooks/useApiQuery';
import type {AppModule} from '../../types/module';

function visitsLabel(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} визит`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} визита`;
  return `${n} визитов`;
}

function statusText(state: {online: boolean; daylight: boolean; motion: boolean}): string {
  if (!state.online) return 'Не на связи';
  if (!state.daylight) return 'Ночь';
  return state.motion ? 'Движение' : 'На связи';
}

/** Кадр кормушки; `refreshMs` — как часто подгружать свежий. */
const FeederImage: React.FC<{src: string; alt: string; refreshMs?: number}> = ({
  src,
  alt,
  refreshMs = 0,
}) => {
  const [tick, setTick] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (refreshMs <= 0) return;
    const timer = window.setInterval(() => {
      // Вкладка в фоне камеру не дёргает.
      if (document.visibilityState === 'visible') {
        setFailed(false);
        setTick((value) => value + 1);
      }
    }, refreshMs);
    return () => window.clearInterval(timer);
  }, [refreshMs]);

  return (
    <div className="relative aspect-[4/3] w-full overflow-hidden rounded-[16px] bg-slate-900">
      {failed ? (
        <div className="flex h-full w-full flex-col items-center justify-center text-slate-400">
          <ImageOff className="h-7 w-7 opacity-60" />
          <span className="mt-2 text-xs">Кадр недоступен</span>
        </div>
      ) : (
        <img
          src={refreshMs > 0 ? `${src}?t=${tick}` : src}
          alt={alt}
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      )}
    </div>
  );
};

const BirdfeederWidget: React.FC = () => {
  const {data, loading, error, refetch} = useApiQuery('birdfeeder_state', api.birdfeeder.getState);

  if (loading) return <WidgetSkeleton />;
  if (error || !data) {
    return (
      <ErrorState compact message={error ?? 'Кормушка не отвечает'} onRetry={() => void refetch()} />
    );
  }

  return (
    <div className="surface-card animate-card-enter flex h-full flex-col justify-between gap-3.5 rounded-[22px] p-5 transition-transform active:scale-[0.99]">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-[12px] bg-[#0D9488]/10 text-[#0D9488] dark:bg-[#14B8A6]/12 dark:text-[#2DD4BF]">
            <Bird className="h-[18px] w-[18px]" />
          </div>
          <span className="text-sm font-semibold text-slate-900 dark:text-[#EEF2F6]">Кормушка</span>
        </div>
        <span
          className={`text-xs font-medium ${
            data.online
              ? 'text-emerald-600 dark:text-emerald-400'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          {statusText(data)}
        </span>
      </div>

      <div>
        <p className="text-2xl font-semibold tabular-nums text-slate-900 dark:text-[#EEF2F6]">
          {data.visitsToday}
        </p>
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
          {data.lastVisitAt
            ? `птиц сегодня · последняя ${formatDateTime(data.lastVisitAt)}`
            : 'птиц сегодня'}
        </p>
      </div>
    </div>
  );
};

const BirdfeederScreen: React.FC = () => {
  const {data, loading, error, refetch} = useApiQuery('birdfeeder_state', api.birdfeeder.getState);

  if (loading) return <ScreenSkeleton />;
  if (error || !data) {
    return <ErrorState message={error ?? 'Кормушка не отвечает'} onRetry={() => void refetch()} />;
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="surface-card animate-card-enter rounded-[22px] p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-[#EEF2F6]">Сейчас</h2>
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {statusText(data)}
            </span>
          </div>
          {data.online ? (
            <FeederImage src={data.frameUrl} alt="Живой кадр кормушки" refreshMs={2000} />
          ) : (
            <div className="surface-elevated flex aspect-[4/3] w-full items-center justify-center rounded-[16px] text-sm text-slate-500 dark:text-slate-400">
              Камера не на связи
            </div>
          )}
        </div>

        <div className="surface-card animate-card-enter rounded-[22px] p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-[#EEF2F6]">
              Последняя птица
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {data.lastVisitAt ? formatDateTime(data.lastVisitAt) : 'ещё не было'}
            </span>
          </div>
          {data.lastShotUrl ? (
            <FeederImage src={data.lastShotUrl} alt={data.lastSpecies ?? 'Последний снимок с птицей'} />
          ) : (
            <div className="surface-elevated flex aspect-[4/3] w-full items-center justify-center rounded-[16px] text-sm text-slate-500 dark:text-slate-400">
              Снимков пока нет
            </div>
          )}
          {data.lastSpecies && (
            <p className="mt-3 text-sm font-medium text-slate-900 dark:text-[#EEF2F6]">
              {data.lastSpecies}
            </p>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4">
        {[
          {label: 'Сегодня', value: visitsLabel(data.visitsToday)},
          {label: 'За всё время', value: visitsLabel(data.totalVisits)},
        ].map((tile) => (
          <div key={tile.label} className="surface-card animate-card-enter rounded-[22px] p-5">
            <p className="text-xs text-slate-500 dark:text-slate-400">{tile.label}</p>
            <p className="mt-1 text-xl font-semibold tabular-nums text-slate-900 dark:text-[#EEF2F6]">
              {tile.value}
            </p>
          </div>
        ))}
      </div>

      {data.shots.length > 0 && (
        <div className="surface-card animate-card-enter rounded-[22px] p-5">
          <h2 className="text-base font-semibold text-slate-900 dark:text-[#EEF2F6]">
            Недавние снимки
          </h2>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {data.shots.map((shot) => (
              <figure key={shot.id}>
                <FeederImage src={shot.url} alt={shot.species ?? 'Снимок с птицей'} />
                <figcaption className="mt-1.5 flex items-baseline justify-between gap-2 text-xs">
                  <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                    {shot.species ?? 'Движение'}
                  </span>
                  <span className="shrink-0 text-slate-500 tabular-nums dark:text-slate-400">
                    {shot.at ? formatTimeShort(shot.at) : ''}
                  </span>
                </figcaption>
              </figure>
            ))}
          </div>
        </div>
      )}

      {data.species.length > 0 && (
        <div className="surface-card animate-card-enter rounded-[22px] p-5">
          <h2 className="text-base font-semibold text-slate-900 dark:text-[#EEF2F6]">Кто прилетал</h2>
          <dl className="mt-2 divide-y divide-slate-100 text-sm dark:divide-white/[0.06]">
            {data.species.map((row) => (
              <div key={row.name} className="flex items-center justify-between gap-4 py-3">
                <dt className="min-w-0">
                  <span className="block truncate font-medium text-slate-900 dark:text-[#EEF2F6]">
                    {row.name}
                  </span>
                  {row.lastSeenAt && (
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      последний раз {formatDateTime(row.lastSeenAt)}
                    </span>
                  )}
                </dt>
                <dd className="shrink-0 text-slate-600 tabular-nums dark:text-slate-300">
                  {visitsLabel(row.visits)}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </div>
  );
};

export const birdfeederModule: AppModule = {
  id: 'birdfeeder',
  title: 'Кормушка',
  icon: Bird,
  Widget: BirdfeederWidget,
  Screen: BirdfeederScreen,
};
