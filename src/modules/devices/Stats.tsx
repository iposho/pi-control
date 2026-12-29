import React from 'react';
import {api, type DeviceStats} from '../../api/client';
import {useApiQuery} from '../../hooks/useApiQuery';
import {durationWords, num, plural} from '../../utils/format';

const muted = 'text-mute ';

const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const dayLabel = (date: string) => {
  const [, month, day] = date.split('-').map(Number);
  return `${day} ${MONTHS_GEN[month - 1]}`;
};

/** Часы работы за неделю: число крупно, подпись мелко. */
const Figure: React.FC<{label: string; seconds?: number; value?: string; note?: string}> = ({label, seconds, value, note}) => (
  <div className="border-t border-ink pt-2">
    <p className={`text-xs ${muted}`}>{label}</p>
    <p className="mt-1 text-base font-bold tabular-nums text-ink">{value ?? (seconds ? durationWords(seconds) : '—')}</p>
    {note && <p className={`mt-0.5 text-xs tabular-nums ${muted}`}>{note}</p>}
  </div>
);

const Bars: React.FC<{stats: DeviceStats}> = ({stats}) => {
  const max = Math.max(1, ...stats.daily.flatMap((day) => [day.tv.seconds, day.secondTv.seconds, day.xbox.seconds]));
  const bar = (seconds: number, label: string) => (
    <div
      title={`${label}: ${seconds > 0 ? durationWords(seconds) : '0'}`}
      className={`min-w-0 flex-1 rounded-[2px] ${seconds > 0 ? 'bg-mute' : 'bg-wash-2'}`}
      style={{height: seconds > 0 ? `${Math.max(4, (seconds / max) * 100)}%` : '2px'}}
    />
  );
  return (
    <div className="mt-4">
      <p className={`text-xs ${muted}`}>По дням: ТВ · ТВ в спальне · Xbox</p>
      <div className="mt-2 flex items-end gap-2">
        {stats.daily.map((day) => (
          <div key={day.date} className="min-w-0 flex-1">
            <div className="flex h-16 items-end gap-[2px]">
              {bar(day.tv.seconds, 'Телевизор')}
              {bar(day.secondTv.seconds, 'Телевизор в спальне')}
              {bar(day.xbox.seconds, 'Xbox')}
            </div>
            <p className={`mt-1 truncate text-[10px] tabular-nums ${muted}`}>{dayLabel(day.date).replace(' ', '\u00a0')}</p>
          </div>
        ))}
      </div>
    </div>
  );
};

export const DeviceStatsCard: React.FC = () => {
  const {data, loading} = useApiQuery('devices_stats', () => api.stats.getDevices(7));
  if (loading || !data) return null;
  if (!data.available && data.lastSampleAt === null) {
    return (
      <div className="surface-card lg:col-span-3">
        <h2 className="section-title text-ink">Статистика устройств</h2>
        <p className={`mt-2 text-sm ${muted}`}>Замеры только начались — через несколько минут появится время работы телевизоров, Xbox и чайника.</p>
      </div>
    );
  }
  const {totals} = data;
  const active = [...totals.lights, ...totals.switches].filter((item) => item.seconds > 0 || item.activations > 0);
  const kettle = totals.kettle;
  const kettleNote = kettle.heatingSeconds > 0 || kettle.warmSeconds > 0
    ? [kettle.heatingSeconds > 0 ? `нагрев ${durationWords(kettle.heatingSeconds)}` : null, kettle.warmSeconds > 0 ? `подогрев ${durationWords(kettle.warmSeconds)}` : null]
        .filter(Boolean)
        .join(' · ')
    : undefined;

  return (
    <div className="surface-card lg:col-span-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="section-title text-ink">Статистика устройств за неделю</h2>
        {data.lastSampleAt && <p className={`text-xs ${muted}`}>последний замер {new Date(data.lastSampleAt).toLocaleTimeString('ru-RU', {hour: '2-digit', minute: '2-digit'})}</p>}
      </div>
      {data.lastSampleAt ? (
        <>
          <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-4 lg:grid-cols-4">
            <Figure label="Телевизор в гостиной" seconds={totals.tv.seconds} note={totals.tv.activations > 0 ? `${totals.tv.activations} ${plural(totals.tv.activations, 'включение', 'включения', 'включений')}` : undefined} />
            <Figure label="Телевизор в спальне" seconds={totals.secondTv.seconds} note={totals.secondTv.activations > 0 ? `${totals.secondTv.activations} ${plural(totals.secondTv.activations, 'включение', 'включения', 'включений')}` : undefined} />
            <Figure label="Xbox" seconds={totals.xbox.seconds} note={totals.xbox.activations > 0 ? `${totals.xbox.activations} ${plural(totals.xbox.activations, 'включение', 'включения', 'включений')}` : undefined} />
            <Figure
              label="Чайник"
              value={kettle.boils > 0 ? `${num(kettle.boils)} ${plural(kettle.boils, 'кипячение', 'кипячения', 'кипячений')}` : '—'}
              note={kettleNote}
            />
          </div>
          <Bars stats={data} />
          {active.length > 0 && (
            <div className="mt-5">
              <p className={`text-xs ${muted}`}>Свет и розетки</p>
              <dl className="mt-1 grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
                {active.map((item) => (
                  <div key={item.id} className="flex items-baseline justify-between gap-3 border-t border-rule py-1.5">
                    <dt className={muted}>{item.name}</dt>
                    <dd className="tabular-nums text-ink">
                      {item.seconds > 0 ? durationWords(item.seconds) : `${item.activations} вкл.`}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </>
      ) : (
        <p className={`mt-2 text-sm ${muted}`}>Замеры только начались — через несколько минут появится время работы устройств.</p>
      )}
    </div>
  );
};
