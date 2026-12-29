import React, {useEffect, useState} from 'react';
import {api, type ClimateTrendMetric, type WeeklyReport} from '../api/client';
import {ErrorState, ScreenSkeleton} from '../components/States';
import {useApp} from '../context/AppContext';
import {useApiQuery} from '../hooks/useApiQuery';
import {degrees, formatWhen, num, withUnit} from '../utils/format';
import {boardsSentence, devicesSentence, diskSentence, downtime, energySentence, servicesSentence, voiceSentence, weekTitle} from './weekly-words';

const dayFromHash = (hash: string): string | null => /[?&]day=(\d{4}-\d{2}-\d{2})/.exec(hash)?.[1] ?? null;

const METRIC: Record<ClimateTrendMetric['key'], {label: string; show: (value: number) => string}> = {
  temperature: {label: 'Температура', show: (value) => degrees(value, 1)},
  humidity: {label: 'Влажность', show: (value) => withUnit(value, '%')},
  co2: {label: 'CO₂', show: (value) => withUnit(value, 'ppm')},
  pm25: {label: 'Пыль PM2.5', show: (value) => withUnit(value, 'мкг/м³')},
};

const Missing: React.FC<{what: string}> = ({what}) => <p className="mt-1 text-sm text-mute">{what}</p>;

const Body: React.FC<{report: WeeklyReport}> = ({report}) => (
  <>
    <section className="surface-card">
      <h2 className="section-title text-ink">Климат</h2>
      {!report.climate ? (
        <Missing what="База показаний не ответила, когда собирался отчёт." />
      ) : (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-sm tabular-nums">
            <tbody>
              {report.climate.map((room) => (
                <tr key={room.name} className="border-b border-rule align-top">
                  <th scope="row" className="py-2.5 pr-4 text-left font-bold whitespace-nowrap text-ink">
                    {room.name}
                  </th>
                  <td className="py-2.5 text-ink">
                    {room.summary.replace(/^./, (letter) => letter.toUpperCase())}
                    <span className="mt-0.5 block text-xs text-mute">
                      {room.metrics.map((metric) => `${METRIC[metric.key].label} ${METRIC[metric.key].show(metric.now)}`).join(' · ')}
                      {room.stuffyHours !== null && room.stuffyHours > 0 && ` · душно ${room.stuffyHours} ч`}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>

    <section className="surface-card">
      <h2 className="section-title text-ink">Электричество</h2>
      {report.energy && report.energy.days > 0 ? (
        <>
          <p className="mt-1 text-base text-ink">{energySentence(report.energy)}</p>
          <p className="mt-1 text-xs text-mute">Это оценка по загрузке процессора, а не показания счётчика.</p>
        </>
      ) : (
        <Missing what="Расход за эту неделю не записан." />
      )}
      {report.anomalies && report.anomalies.length > 0 && (
        <ul className="mt-2 divide-y divide-rule text-sm">
          {report.anomalies.map((item) => (
            <li key={`${item.name}-${item.date}`} className="py-2 text-ink">
              {item.name}: {new Date(`${item.date}T12:00:00`).toLocaleDateString('ru-RU', {day: 'numeric', month: 'long'})} — {num(item.kwh, 2)} кВт·ч против обычных {num(item.averageKwh, 2)} кВт·ч в сутки ({item.kind === 'high' ? 'больше' : 'меньше'} обычного).
            </li>
          ))}
        </ul>
      )}
    </section>

    {report.devices && (
      <section className="surface-card">
        <h2 className="section-title text-ink">Устройства</h2>
        <p className="mt-1 text-base text-ink">{devicesSentence(report.devices)}</p>
      </section>
    )}

    {report.voice && (
      <section className="surface-card">
        <h2 className="section-title text-ink">Голосовой ассистент</h2>
        <p className="mt-1 text-base text-ink">{voiceSentence(report.voice)}</p>
      </section>
    )}

    <section className="surface-card">
      <h2 className="section-title text-ink">Простои служб</h2>
      {!report.services ? (
        <Missing what="Uptime Kuma не подключён или его база не прочиталась." />
      ) : (
        <>
          <p className="mt-1 text-base text-ink">{servicesSentence(report.services)}</p>
          {report.services.some((item) => item.downMinutes > 0) && (
            <table className="mt-2 w-full text-sm tabular-nums">
              <tbody>
                {report.services
                  .filter((item) => item.downMinutes > 0)
                  .map((item) => (
                    <tr key={item.name} className="border-b border-rule">
                      <th scope="row" className="py-2 pr-3 text-left font-normal text-ink">
                        {item.name}
                      </th>
                      <td className="py-2 pr-3 text-right whitespace-nowrap text-ink">{downtime(item.downMinutes)}</td>
                      <td className="py-2 text-right whitespace-nowrap text-mute">
                        {item.upPercent === null ? '' : `отвечал ${num(item.upPercent, item.upPercent > 99 ? 2 : 1)} %`}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          )}
          <p className="mt-1 text-xs text-mute">Простой — число неудачных проверок, умноженное на их период: точность до минуты-двух.</p>
        </>
      )}
    </section>

    <section className="surface-card">
      <h2 className="section-title text-ink">Обрывы плат</h2>
      {!report.boards ? (
        <Missing what="База событий плат не ответила." />
      ) : (
        <>
          <p className="mt-1 text-base text-ink">{boardsSentence(report.boards)}</p>
          <table className="mt-2 w-full text-sm tabular-nums">
            <tbody>
              {report.boards.map((board) => (
                <tr key={board.name} className="border-b border-rule">
                  <th scope="row" className="py-2 pr-3 text-left font-normal text-ink">
                    {board.name}
                  </th>
                  <td className={`py-2 text-right ${board.drops >= 100 ? 'font-bold text-danger' : 'text-ink'}`}>{num(board.drops)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>

    <section className="surface-card">
      <h2 className="section-title text-ink">Место на диске</h2>
      {report.disk ? <p className="mt-1 text-base text-ink">{diskSentence(report.disk)}</p> : <Missing what="Замеров диска ещё нет." />}
    </section>
  </>
);

export const WeeklyScreen: React.FC = () => {
  const [day, setDay] = useState(() => dayFromHash(window.location.hash));
  useEffect(() => {
    const onHash = () => setDay(dayFromHash(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  return <Week key={day ?? 'now'} day={day} />;
};

const Week: React.FC<{day: string | null}> = ({day}) => {
  const {navigateTo} = useApp();
  const report = useApiQuery(`weekly_${day ?? 'now'}`, () => api.weekly.report(day ?? undefined));
  const saved = useApiQuery('weekly_days', api.weekly.days);
  const days = saved.data?.days ?? [];
  const data = report.data;

  return (
    <div className="space-y-8">
      <header>
        <p className="text-2xl font-bold tracking-tight text-ink">{data ? weekTitle(data.from, data.day) : 'Итоги недели'}</p>
        {data && <p className="mt-2 text-base text-ink">{data.headline}</p>}
        <p className="mt-1 text-sm text-mute">
          {day
            ? data
              ? `Отчёт собран ${formatWhen(data.generatedAt)}.`
              : ''
            : 'Последние семь дней, на сейчас. Отчёт за неделю сохраняется и приходит по воскресеньям в 10:00.'}
        </p>
        <nav aria-label="Другая неделя" className="mt-3 flex flex-wrap gap-x-6 text-sm">
          {day && (
            <button type="button" onClick={() => navigateTo('weekly')} className="link min-h-[44px]">
              Последние семь дней
            </button>
          )}
          {days
            .filter((item) => item !== day)
            .slice(0, 6)
            .map((item) => (
              <button key={item} type="button" onClick={() => navigateTo(`weekly?day=${item}`)} className="link min-h-[44px]">
                до {new Date(`${item}T12:00:00`).toLocaleDateString('ru-RU', {day: 'numeric', month: 'long'})}
              </button>
            ))}
          <button type="button" onClick={() => navigateTo('trends')} className="link min-h-[44px]">
            Тенденции климата
          </button>
        </nav>
      </header>

      {report.error && !data ? (
        <ErrorState message={report.error} onRetry={() => void report.refetch()} />
      ) : !data ? (
        <>
          <p className="text-sm text-mute">Собираю отчёт — до минуты…</p>
          <ScreenSkeleton />
        </>
      ) : (
        <Body report={data} />
      )}
    </div>
  );
};
