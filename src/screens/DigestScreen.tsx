import React, {useEffect, useState} from 'react';
import {api, type ClimateDigestMetric, type ClimateDigestRoom} from '../api/client';
import {Reading} from '../components/Reading';
import {Sparkline} from '../components/Sparkline';
import {ErrorState, ScreenSkeleton} from '../components/States';
import {useApp} from '../context/AppContext';
import {useApiQuery} from '../hooks/useApiQuery';
import {degrees, num, plural, withUnit} from '../utils/format';
import {NORMS, outOfNorm, type Norm} from '../utils/norms';
import {dayFromHash, dayOf, dayTitle, digestRoute, shiftDay} from './digest-day';

const METRICS: Record<ClimateDigestMetric['key'], {label: string; unit: string; digits: number; norm: (outdoor: boolean) => Norm | null}> = {
  temperature: {label: 'Температура', unit: '°', digits: 1, norm: (outdoor) => (outdoor ? null : NORMS.roomTemperature)},
  humidity: {label: 'Влажность', unit: '%', digits: 0, norm: (outdoor) => (outdoor ? null : NORMS.humidity)},
  co2: {label: 'CO₂', unit: 'ppm', digits: 0, norm: () => NORMS.co2},
  // Единица длинная и в узкой карточке не помещается трижды в строку, поэтому она в подписи.
  pm25: {label: 'Пыль PM2.5, мкг/м³', unit: '', digits: 0, norm: () => NORMS.pm25},
};

function show(value: number, key: ClimateDigestMetric['key']): string {
  const {unit, digits} = METRICS[key];
  if (unit === '') return num(value, digits);
  return unit === '°' ? degrees(value, digits) : withUnit(value, unit, digits);
}

const Room: React.FC<{room: ClimateDigestRoom}> = ({room}) => (
  <section className="surface-card">
    <h2 className="section-title text-ink">{room.name}</h2>
    <p className="mt-1 text-base text-ink">{room.summary.replace(/^./, (letter) => letter.toUpperCase())}</p>

    {room.metrics.length > 0 && (
      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-sm tabular-nums">
          <thead>
            <tr className="border-b border-ink text-left text-xs text-mute">
              <th className="py-2 pr-3 font-normal">Показатель</th>
              <th className="py-2 pr-3 text-right font-normal">Мин.</th>
              <th className="py-2 pr-3 text-right font-normal">Средн.</th>
              <th className="py-2 text-right font-normal">Макс.</th>
            </tr>
          </thead>
          <tbody>
            {room.metrics.map((metric) => {
              const meta = METRICS[metric.key];
              const norm = meta.norm(room.outdoor);
              const bad = (value: number) => norm !== null && outOfNorm(value, norm);
              return (
                <React.Fragment key={metric.key}>
                <tr className="align-middle">
                  <th scope="row" className="py-2.5 pr-3 text-left font-normal text-mute">
                    {meta.label}
                    {metric.hoursOver !== null && metric.hoursOver > 0 && (
                      <span className="block text-xs text-danger">
                        выше нормы {metric.hoursOver}&nbsp;{plural(metric.hoursOver, 'час', 'часа', 'часов')}
                      </span>
                    )}
                  </th>
                  <td className="py-2.5 pr-3 text-right whitespace-nowrap">
                    <Reading text={show(metric.min, metric.key)} bad={bad(metric.min)} />
                  </td>
                  <td className="py-2.5 pr-3 text-right font-bold whitespace-nowrap">
                    <Reading text={show(metric.avg, metric.key)} bad={bad(metric.avg)} />
                  </td>
                  <td className="py-2.5 text-right whitespace-nowrap">
                    <Reading text={show(metric.max, metric.key)} bad={bad(metric.max)} />
                  </td>
                </tr>
                <tr className="border-b border-rule">
                  <td colSpan={4} className="pb-3">
                    <Sparkline
                      className="mt-0.5"
                      values={room.points.map((point) => point[metric.key])}
                      norm={norm ?? undefined}
                      width={320}
                      height={36}
                      label={`${meta.label} по часам: от ${num(metric.min, meta.digits)} до ${num(metric.max, meta.digits)}`}
                    />
                  </td>
                </tr>
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    )}
  </section>
);

export const DigestScreen: React.FC = () => {
  const today = dayOf(new Date());
  const [day, setDay] = useState(() => dayFromHash(window.location.hash, today));

  useEffect(() => {
    const onHash = () => setDay(dayFromHash(window.location.hash, today));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [today]);

  // Ключ пересоздаёт отчёт при смене дня: запрос и черновое состояние начинаются заново.
  return <DigestDay key={day} day={day} today={today} />;
};

const DigestDay: React.FC<{day: string; today: string}> = ({day, today}) => {
  const {navigateTo} = useApp();
  const report = useApiQuery(`climate_digest_${day}`, () => api.climate.getDigest(day));
  const data = report.data?.day === day ? report.data : null;

  return (
    <div className="space-y-8">
      <header>
        <p className="text-2xl font-bold tracking-tight text-ink">{dayTitle(day)}</p>
        <p className="mt-1 text-sm text-mute">
          {data && !data.complete
            ? 'День ещё идёт: здесь последние 24 часа. Вечерняя сводка приходит в 23:00.'
            : 'Климат за сутки по каждому датчику: от и до, среднее и ход по часам.'}
        </p>
        <nav aria-label="Другой день" className="mt-3 flex flex-wrap gap-x-6 text-sm">
          <button type="button" onClick={() => navigateTo(digestRoute(shiftDay(day, -1)))} className="link min-h-[44px]">
            Раньше: {dayTitle(shiftDay(day, -1)).split(',')[0]}
          </button>
          {day < today && (
            <button type="button" onClick={() => navigateTo(digestRoute(shiftDay(day, 1)))} className="link min-h-[44px]">
              Позже: {dayTitle(shiftDay(day, 1)).split(',')[0]}
            </button>
          )}
          {day !== today && (
            <button type="button" onClick={() => navigateTo(digestRoute(today))} className="link min-h-[44px]">
              Сегодня
            </button>
          )}
          <button type="button" onClick={() => navigateTo('trends')} className="link min-h-[44px]">
            Тенденции
          </button>
          <button type="button" onClick={() => navigateTo('weekly')} className="link min-h-[44px]">
            Итоги недели
          </button>
          <button type="button" onClick={() => navigateTo('climate')} className="link min-h-[44px]">
            Климат сейчас
          </button>
        </nav>
      </header>

      {report.error && !data ? (
        <ErrorState message={report.error} onRetry={() => void report.refetch()} />
      ) : !data ? (
        <ScreenSkeleton />
      ) : data.text === null ? (
        <p className="text-base text-mute">За этот день показаний нет ни с одного датчика.</p>
      ) : (
        <div className="grid grid-cols-1 gap-x-10 gap-y-10 xl:grid-cols-2">
          {data.rooms.map((room) => (
            <Room key={room.id} room={room} />
          ))}
        </div>
      )}
    </div>
  );
};
