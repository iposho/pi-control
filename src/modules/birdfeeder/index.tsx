import React, {useEffect, useState} from 'react';
import {Bird, ImageOff} from 'lucide-react';
import {api, formatDateTime, formatTimeShort} from '../../api/client';
import {ErrorState, ScreenSkeleton, WidgetSkeleton} from '../../components/States';
import {useApiQuery} from '../../hooks/useApiQuery';
import type {AppModule} from '../../types/module';
import {num, plural} from '../../utils/format';

const NBSP = '\u00a0';
const visitsWord = (n: number) => plural(n, 'визит', 'визита', 'визитов');
const visitsLabel = (n: number) => `${num(n)}${NBSP}${visitsWord(n)}`;

/** Что с кормушкой прямо сейчас. Норму («на связи») не пишем — только то, что от неё отличается. */
function statusText(state: {online: boolean; daylight: boolean; motion: boolean}): string | null {
  if (!state.online) return 'Не на связи';
  if (!state.daylight) return 'Ночь';
  return state.motion ? 'Движение' : null;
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
    <div className="relative aspect-[4/3] w-full overflow-hidden bg-wash">
      {failed ? (
        <div className="flex h-full w-full flex-col items-center justify-center text-faint">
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
    <div className="surface-card flex h-full flex-col justify-between gap-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex items-center text-ink">
            <Bird className="h-[18px] w-[18px]" />
          </div>
          <span className="text-base font-bold text-ink">Кормушка</span>
        </div>
        <span className="text-xs text-mute">{statusText(data)}</span>
      </div>

      <div>
        <p className="text-2xl font-bold tabular-nums text-ink">
          {num(data.visitsToday)}
        </p>
        <p className="mt-0.5 text-xs text-mute">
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

  // Пока сегодня никто не прилетал, лента показывает последние снимки.
  const feedIsToday = data.today.length > 0;
  const feed = feedIsToday ? data.today : data.shots;
  const dayLabel = (date: string) => `${Number(date.slice(8))}.${date.slice(5, 7)}`;
  const daysTotal = data.byDay.reduce((sum, day) => sum + day.visits, 0);
  const dayTop = Math.max(1, ...data.byDay.map((day) => day.visits));
  const busiest = data.byDay.reduce((best, day) => (day.visits > best.visits ? day : best), data.byDay[0] ?? {date: '', visits: 0});

  return (
    <div className="space-y-10">
      {/* Главная цифра и вывод словами — раньше картинок. */}
      <div>
        <p className="text-sm text-mute">Сегодня</p>
        <p className="figure mt-1 text-ink">
          {num(data.visitsToday)}
          <span className="figure-unit">
            {NBSP}
            {visitsWord(data.visitsToday)}
          </span>
        </p>
        <p className="mt-3 max-w-2xl text-base text-ink">
          {data.lastSpecies
            ? `Последней была ${data.lastSpecies.toLowerCase()}${data.lastVisitAt ? ` — ${formatDateTime(data.lastVisitAt)}` : ''}. `
            : data.totalVisits === 0
              ? 'Птиц пока не было. '
              : ''}
          {data.totalVisits > 0 && `За всё время — ${visitsLabel(data.totalVisits)}.`}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-x-10 gap-y-10 lg:grid-cols-2">
        <div className="surface-card">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="section-title text-ink">Сейчас</h2>
            <span className="text-xs text-mute">{statusText(data)}</span>
          </div>
          {data.online ? (
            <FeederImage src={data.frameUrl} alt="Живой кадр кормушки" refreshMs={2000} />
          ) : (
            <p className="text-sm text-mute">
              Камера кормушки не на связи. Живой кадр появится, как только она вернётся в сеть.
            </p>
          )}
        </div>

        <div className="surface-card">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="section-title text-ink">
              Последняя птица
            </h2>
            {data.lastVisitAt && <span className="text-xs text-mute tabular-nums">{formatDateTime(data.lastVisitAt)}</span>}
          </div>
          {data.lastShotUrl ? (
            <FeederImage src={data.lastShotUrl} alt={data.lastSpecies ?? 'Последний снимок с птицей'} />
          ) : (
            <p className="text-sm text-mute">Снимков пока нет — первый появится, когда прилетит птица.</p>
          )}
          {data.lastSpecies && (
            <p className="mt-3 text-sm font-medium text-ink">
              {data.lastSpecies}
            </p>
          )}
        </div>
      </div>

      <div className="surface-card">
        <h2 className="section-title text-ink">Сегодня</h2>
        {feed.length > 0 ? (
          <>
            <p className="mt-1 text-sm text-mute">
              {feedIsToday ? `${feed.length} ${plural(feed.length, 'снимок', 'снимка', 'снимков')} с птицами, новые первыми.` : 'Сегодня птиц ещё не снимали — вот последние снимки.'}
            </p>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {feed.map((shot) => (
                <figure key={shot.id}>
                  <a href={shot.url} target="_blank" rel="noreferrer" aria-label={`Открыть снимок: ${shot.species ?? 'птица'}`}>
                    <FeederImage src={shot.url} alt={shot.species ?? 'Снимок с птицей'} />
                  </a>
                  <figcaption className="mt-1.5 flex items-baseline justify-between gap-2 text-xs">
                    <span className="truncate font-medium text-ink">{shot.species ?? 'Движение'}</span>
                    <span className="shrink-0 text-mute tabular-nums">{shot.at ? (feedIsToday ? formatTimeShort(shot.at) : formatDateTime(shot.at)) : ''}</span>
                  </figcaption>
                </figure>
              ))}
            </div>
          </>
        ) : (
          <p className="mt-1 text-sm text-mute">Снимков с птицами пока нет.</p>
        )}
      </div>

      {data.byDay.some((day) => day.visits > 0) && (
        <div className="surface-card">
          <h2 className="section-title text-ink">Визиты по дням</h2>
          <p className="mt-1 text-sm text-mute">
            За {data.byDay.length} {plural(data.byDay.length, 'день', 'дня', 'дней')} — {daysTotal} {plural(daysTotal, 'визит', 'визита', 'визитов')}, больше всего {dayLabel(busiest.date)}: {busiest.visits}.
          </p>
          <div className="mt-3 flex h-24 items-end gap-1" role="img" aria-label={`Визиты по дням: ${data.byDay.map((day) => `${dayLabel(day.date)} — ${day.visits}`).join(', ')}`}>
            {data.byDay.map((day) => (
              <div key={day.date} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-0.5" title={`${dayLabel(day.date)}: ${day.visits}`}>
                <span className="text-[10px] leading-none text-mute tabular-nums">{day.visits > 0 ? day.visits : ''}</span>
                <span className={`w-full ${day.visits > 0 ? 'bg-ink' : 'bg-rule'}`} style={{height: `${Math.max(2, (day.visits / dayTop) * 78)}%`}} />
              </div>
            ))}
          </div>
          <p className="mt-1 flex justify-between text-xs text-mute tabular-nums">
            <span>{dayLabel(data.byDay[0].date)}</span>
            <span>{dayLabel(data.byDay[data.byDay.length - 1].date)}</span>
          </p>
        </div>
      )}

      {data.species.length > 0 && (
        <div className="surface-card">
          <h2 className="section-title text-ink">Кто прилетал</h2>
          <dl className="mt-2 divide-y divide-rule text-sm">
            {data.species.map((row) => (
              <div key={row.name} className="flex items-center justify-between gap-4 py-3">
                <dt className="min-w-0">
                  <span className="block truncate font-medium text-ink">
                    {row.name}
                  </span>
                  {row.lastSeenAt && (
                    <span className="block text-xs text-mute">
                      последний раз {formatDateTime(row.lastSeenAt)}
                    </span>
                  )}
                </dt>
                <dd className="shrink-0 text-mute tabular-nums">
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
