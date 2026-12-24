import React from 'react';
import {api, type ClimateTrendMetric, type ClimateTrends} from '../api/client';
import {Sparkline} from '../components/Sparkline';
import {ErrorState, ScreenSkeleton} from '../components/States';
import {useApp} from '../context/AppContext';
import {useApiQuery} from '../hooks/useApiQuery';
import {degrees, num, plural, withUnit} from '../utils/format';
import {NORMS, type Norm} from '../utils/norms';

const METRICS: Record<ClimateTrendMetric['key'], {label: string; unit: string; digits: number; norm: (outdoor: boolean) => Norm | null}> = {
  temperature: {label: 'Температура', unit: '°', digits: 1, norm: (outdoor) => (outdoor ? null : NORMS.roomTemperature)},
  humidity: {label: 'Влажность', unit: '%', digits: 0, norm: (outdoor) => (outdoor ? null : NORMS.humidity)},
  co2: {label: 'CO₂, ppm', unit: '', digits: 0, norm: () => NORMS.co2},
  pm25: {label: 'Пыль PM2.5, мкг/м³', unit: '', digits: 0, norm: () => NORMS.pm25},
};

function show(value: number, key: ClimateTrendMetric['key']): string {
  const {unit, digits} = METRICS[key];
  if (unit === '') return num(value, digits);
  return unit === '°' ? degrees(value, digits) : withUnit(value, unit, digits);
}

/** «+1,2» или «−4»; ноль — «без изменений». */
export function changeText(change: number, digits: number): string {
  const rounded = Number(change.toFixed(digits));
  if (rounded === 0) return '0';
  return `${rounded > 0 ? '+' : '−'}${num(Math.abs(rounded), digits)}`;
}

const hours = (n: number) => `${n}\u00a0${plural(n, 'час', 'часа', 'часов')}`;

const Room: React.FC<{room: ClimateTrends['rooms'][number]}> = ({room}) => (
  <section className="surface-card">
    <h2 className="section-title text-ink">{room.name}</h2>
    <p className="mt-1 text-base text-ink">{room.summary.replace(/^./, (letter) => letter.toUpperCase())}.</p>
    {room.stuffyHours && (room.stuffyHours.now > 0 || room.stuffyHours.before > 0) && (
      <p className="mt-1 text-sm text-mute">
        Душно было {hours(room.stuffyHours.now)}, неделей раньше — {hours(room.stuffyHours.before)}
        {room.stuffyPeak ? `. Обычно душнее всего в ${room.stuffyPeak}` : ''}.
      </p>
    )}
    {room.dustyHours && (room.dustyHours.now > 0 || room.dustyHours.before > 0) && (
      <p className="mt-1 text-sm text-mute">
        Пыль была выше нормы {hours(room.dustyHours.now)}, неделей раньше — {hours(room.dustyHours.before)}.
      </p>
    )}
    {room.metrics.length > 0 && (
      <table className="mt-4 w-full text-sm tabular-nums">
        <thead>
          <tr className="border-b border-ink text-left text-xs text-mute">
            <th className="py-2 pr-3 font-normal">В среднем</th>
            <th className="py-2 pr-3 text-right font-normal">Прошлая</th>
            <th className="py-2 pr-3 text-right font-normal">Эта неделя</th>
            <th className="py-2 text-right font-normal">Разница</th>
          </tr>
        </thead>
        <tbody>
          {room.metrics.map((metric) => {
            const meta = METRICS[metric.key];
            return (
              <React.Fragment key={metric.key}>
                <tr>
                  <th scope="row" className="py-2.5 pr-3 text-left font-normal text-mute">{meta.label}</th>
                  <td className="py-2.5 pr-3 text-right whitespace-nowrap text-mute">
                    {metric.before === null ? '—' : show(metric.before, metric.key)}
                  </td>
                  <td className="py-2.5 pr-3 text-right font-bold whitespace-nowrap text-ink">{show(metric.now, metric.key)}</td>
                  <td className="py-2.5 text-right whitespace-nowrap text-ink">
                    {metric.change === null ? '—' : changeText(metric.change, meta.digits)}
                  </td>
                </tr>
                <tr className="border-b border-rule">
                  <td colSpan={4} className="pb-3">
                    <Sparkline
                      className="mt-0.5"
                      values={room.points.map((point) => point[metric.key])}
                      norm={meta.norm(room.outdoor) ?? undefined}
                      width={320}
                      height={36}
                      label={`${meta.label} за неделю`}
                    />
                  </td>
                </tr>
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    )}
  </section>
);

const MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];

const Energy: React.FC = () => {
  const energy = useApiQuery('energy_summary', api.energy.getSummary);
  const months = energy.data?.months ?? [];
  if (months.length === 0) return null;
  const top = Math.max(...months.map((month) => month.kwh), 0.001);
  const current = new Date().toISOString().slice(0, 7);
  return (
    <section className="surface-card">
      <h2 className="section-title text-ink">Электричество по месяцам</h2>
      <p className="mt-1 text-sm text-mute">Оценка расхода самого сервера. У текущего месяца — то, что уже набежало.</p>
      <table className="mt-4 w-full text-sm tabular-nums">
        <tbody>
          {[...months].reverse().map((month) => {
            const [year, index] = month.month.split('-').map(Number);
            return (
              <tr key={month.month} className="border-b border-rule">
                <th scope="row" className="w-[34%] py-2.5 pr-3 text-left font-normal text-mute">
                  {MONTHS[index - 1]} {year}
                  {month.month === current && <span className="block text-xs">идёт, {month.days} {plural(month.days, 'день', 'дня', 'дней')}</span>}
                </th>
                <td className="py-2.5 pr-3">
                  <span className="block h-2 bg-ink" style={{width: `${Math.max(2, (month.kwh / top) * 100)}%`}} />
                </td>
                <td className="py-2.5 pr-3 text-right font-bold whitespace-nowrap text-ink">{num(month.kwh, 1)}&nbsp;кВт·ч</td>
                <td className="py-2.5 text-right whitespace-nowrap text-mute">
                  {num(month.cost)}&nbsp;{energy.data?.tariff.currency}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
};

export const TrendsScreen: React.FC = () => {
  const {navigateTo} = useApp();
  const trends = useApiQuery('climate_trends', api.climate.getTrends);
  return (
    <div className="space-y-8">
      <header>
        <p className="max-w-2xl text-sm text-mute">
          Последние семь дней против семи дней до них: что изменилось в каждой комнате и когда обычно душно.
        </p>
        <nav aria-label="Соседние экраны" className="mt-2 flex flex-wrap gap-x-6 text-sm">
          <button type="button" onClick={() => navigateTo('digest')} className="link min-h-[44px]">Итоги дня</button>
          <button type="button" onClick={() => navigateTo('weekly')} className="link min-h-[44px]">Итоги недели</button>
          <button type="button" onClick={() => navigateTo('climate')} className="link min-h-[44px]">Климат сейчас</button>
        </nav>
      </header>
      {trends.error && !trends.data ? (
        <ErrorState message={trends.error} onRetry={() => void trends.refetch()} />
      ) : !trends.data ? (
        <>
          <p className="text-sm text-mute">Считаю две недели показаний — первый раз это занимает до минуты.</p>
          <ScreenSkeleton />
        </>
      ) : (
        <div className="grid grid-cols-1 gap-x-10 gap-y-10 xl:grid-cols-2">
          {trends.data.rooms.map((room) => (
            <Room key={room.id} room={room} />
          ))}
        </div>
      )}
      <Energy />
    </div>
  );
};
