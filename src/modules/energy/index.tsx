import React from 'react';
import {Zap} from 'lucide-react';
import {api, type EnergySummary, type SocketsSummary} from '../../api/client';
import {EnergySettingsForm} from './SettingsForm';
import {ErrorState, ScreenSkeleton, WidgetSkeleton} from '../../components/States';
import {useApiQuery} from '../../hooks/useApiQuery';
import type {AppModule} from '../../types/module';
import {num, withUnit} from '../../utils/format';

const NBSP = '\u00a0';
const KWH = 'кВт·ч';
const kwhNum = (value: number) => num(value, value < 10 ? 2 : 1);
const kwh = (value: number) => `${kwhNum(value)}${NBSP}${KWH}`;
const moneyNum = (value: number) => num(value, value < 10 ? 1 : 0);
const money = (value: number, currency: string) => `${moneyNum(value)}${NBSP}${currency}`;
const watts = (value: number) => withUnit(value, 'Вт', 1);

const MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

function dayLabel(date: string): string {
  const [, month, day] = date.split('-').map(Number);
  return `${day}${NBSP}${MONTHS_GEN[month - 1]}`;
}

const EnergyWidget: React.FC = () => {
  const {data, loading, error, refetch} = useApiQuery('energy_summary', api.energy.getSummary);

  if (loading) return <WidgetSkeleton />;
  if (error || !data) {
    return <ErrorState compact message={error ?? 'Нет данных'} onRetry={() => void refetch()} />;
  }

  return (
    <div className="surface-card flex h-full flex-col justify-between gap-3.5">
      <div className="flex items-center gap-2.5">
        <div className="flex items-center text-ink">
          <Zap className="h-[18px] w-[18px]" />
        </div>
        <span className="text-base font-bold text-ink">Энергия</span>
      </div>
      <div>
        <p className="text-2xl font-bold tabular-nums text-ink">
          {data.nowWatts !== null ? watts(data.nowWatts) : 'Нет замера'}
        </p>
        <p className="mt-0.5 text-xs text-mute">
          за месяц {kwh(data.month.kwh)} · {money(data.month.cost, data.tariff.currency)}
        </p>
      </div>
    </div>
  );
};

/** Столбики без осей и сетки: высота — расход за день, подписи только у краёв и максимума. */
const DaysChart: React.FC<{days: EnergySummary['days']; currency: string}> = ({days, currency}) => {
  const known = days.filter((day) => day.kwh !== null);
  const max = Math.max(0, ...known.map((day) => day.kwh ?? 0));
  if (known.length === 0 || max === 0) {
    return (
      <p className="py-6 text-sm text-mute">
        Замеры только начались — график появится через день.
      </p>
    );
  }
  const peak = known.reduce((best, day) => ((day.kwh ?? 0) > (best.kwh ?? 0) ? day : best));

  return (
    <div>
      <div className="flex h-28 items-end gap-[3px]" role="img" aria-label="Расход по дням за 30 дней">
        {days.map((day) => (
          <div
            key={day.date}
            title={
              day.kwh === null
                ? `${dayLabel(day.date)}: нет замеров`
                : `${dayLabel(day.date)}: ${kwh(day.kwh)}, ${money(day.cost ?? 0, currency)}`
            }
            className={`min-w-0 flex-1 rounded-[2px] ${
              day.kwh === null
                ? 'bg-wash-2 '
                : day.date === peak.date
                  ? 'bg-ink '
                  : 'bg-mute '
            }`}
            style={{height: day.kwh === null ? '2px' : `${Math.max(3, (day.kwh / max) * 100)}%`}}
          />
        ))}
      </div>
      <div className="mt-2 flex justify-between text-xs text-mute tabular-nums">
        <span>{dayLabel(days[0].date)}</span>
        <span>
          максимум {kwh(peak.kwh ?? 0)} — {dayLabel(peak.date)}
        </span>
        <span>сегодня</span>
      </div>
    </div>
  );
};

/** Число жирное, единица обычным начертанием: читается число, единица его только поясняет. */
const Figure: React.FC<{label: string; value: string; unit: string; note?: string}> = ({label, value, unit, note}) => (
  <div className="border-t border-ink pt-2">
    <p className="text-xs text-mute">{label}</p>
    <p className="mt-1 text-[26px] leading-none tracking-tight tabular-nums text-ink">
      <b>{value}</b>
      <span className="text-base tracking-normal text-mute">
        {NBSP}
        {unit}
      </span>
    </p>
    {note && <p className="mt-1.5 text-xs text-mute tabular-nums">{note}</p>}
  </div>
);

/** Семь столбиков расхода розетки по дням; подсказка при наведении — точный расход. */
const SocketWeek: React.FC<{socket: SocketsSummary['sockets'][number]; currency: string}> = ({socket, currency}) => {
  const max = Math.max(0.001, ...socket.week.map((day) => day.kwh));
  return (
    <div className="flex h-8 items-end gap-[2px]" role="img" aria-label="Расход за неделю по дням">
      {socket.week.map((day) => (
        <div
          key={day.date}
          title={`${dayLabel(day.date)}: ${kwh(day.kwh)}${day.kwh > 0 ? `, ${money(day.cost, currency)}` : ''}`}
          className={`min-w-[4px] flex-1 rounded-[2px] ${day.kwh > 0 ? 'bg-mute' : 'bg-wash-2'}`}
          style={{height: day.kwh > 0 ? `${Math.max(6, (day.kwh / max) * 100)}%` : '2px'}}
        />
      ))}
    </div>
  );
};

/** Измеренный расход по розеткам; без Home Assistant и розеток раздела нет. */
const Sockets: React.FC = () => {
  const {data} = useApiQuery('energy_sockets', api.energy.getSockets);
  if (!data || data.sockets.length === 0) return null;
  const anomaly = data.sockets.find((socket) => socket.anomaly)?.anomaly;

  return (
    <>
      <h2 className="mt-10 text-base font-bold text-ink">Розетки</h2>
      {anomaly && (
        <p className="mt-2 max-w-xl border-l-2 border-accent pl-3 text-sm text-ink">
          {dayLabel(anomaly.date)} расход розетки холодильника {kwh(anomaly.kwh)} против обычных {kwh(anomaly.averageKwh)} в сутки —{' '}
          {anomaly.kind === 'high' ? 'заметно больше' : 'заметно меньше'} обычного. Проверьте холодильник.
        </p>
      )}
      <table className="mt-2 w-full max-w-xl text-sm tabular-nums">
        <thead className="text-xs text-mute">
          <tr>
            <th className="py-1 text-left font-normal">Где</th>
            <th className="py-1 text-right font-normal">Сейчас</th>
            <th className="py-1 text-right font-normal">Сегодня</th>
            <th className="py-1 text-right font-normal">За месяц</th>
            <th className="py-1 pl-4 text-right font-normal">7 дней</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-rule">
          {data.sockets.map((socket) => (
            <tr key={socket.id}>
              <td className="py-2 text-mute">{socket.name}</td>
              <td className="py-2 text-right text-ink">
                {socket.watts === null ? 'нет связи' : socket.on === false ? 'выключена' : watts(socket.watts)}
              </td>
              <td className="py-2 text-right text-ink">{kwh(socket.today.kwh)}</td>
              <td className="py-2 text-right text-ink">
                {kwh(socket.month.kwh)} · {money(socket.month.cost, data.currency)}
              </td>
              <td className="w-28 py-2 pl-4">
                <SocketWeek socket={socket} currency={data.currency} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {data.sockets.some((socket) => socket.averageKwh !== null) && (
        <p className="mt-2 text-xs text-mute">
          Столбики — расход по дням за неделю. Средний суточный расход за прошлую неделю:{' '}
          {data.sockets
            .filter((socket) => socket.averageKwh !== null)
            .map((socket) => `${socket.name} — ${kwh(socket.averageKwh ?? 0)}`)
            .join(', ')}
          .
        </p>
      )}
    </>
  );
};

const EnergyScreen: React.FC = () => {
  const {data, loading, error, refetch} = useApiQuery('energy_summary', api.energy.getSummary);

  if (loading) return <ScreenSkeleton />;
  if (error || !data) {
    return <ErrorState message={error ?? 'Нет данных'} onRetry={() => void refetch()} />;
  }

  const {currency} = data.tariff;
  const monthName = MONTHS[new Date().getMonth()];
  // Пока сказать нечего, молчим: ноль за месяц и среднее, равное текущему, ничего не сообщают.
  const hasMonth = Number(data.month.kwh.toFixed(2)) > 0;
  const hasForecast = Boolean(data.monthForecast && data.yearForecast);
  const today = new Date();
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const underDay = !data.monthForecast || !data.since || data.since >= todayIso;
  const showAverage =
    data.averageWatts !== null &&
    !underDay &&
    (data.nowWatts === null || num(data.averageWatts, 1) !== num(data.nowWatts, 1));

  return (
    <div className="surface-card">
      <p className="text-sm text-mute">
        Сервер потребляет сейчас
      </p>
      {data.nowWatts !== null ? (
        <p className="mt-1 text-[64px] leading-none font-bold tracking-tight tabular-nums text-ink sm:text-[80px]">
          {num(data.nowWatts, 1)}
          <span className="ml-2 text-2xl font-normal tracking-normal text-mute">Вт</span>
        </p>
      ) : (
        <p className="mt-2 text-base text-mute">Замера пока нет — он делается раз в минуту.</p>
      )}

      {(hasMonth || hasForecast) && (
        <p className="mt-5 max-w-[38rem] text-[15px] leading-relaxed text-ink">
          {hasMonth && (
            <>
              За {monthName} набежало {kwh(data.month.kwh)} — это {money(data.month.cost, currency)}.
            </>
          )}
          {data.monthForecast && data.yearForecast && (
            <>
              {hasMonth && ' '}
              При такой нагрузке месяц обойдётся в {money(data.monthForecast.cost, currency)}, а
              год — в {money(data.yearForecast.cost, currency)}.
            </>
          )}
        </p>
      )}

      <div className="mt-8 grid grid-cols-2 gap-x-6 gap-y-6 lg:grid-cols-4">
        <Figure
          label="Сегодня"
          value={kwhNum(data.today.kwh)}
          unit={KWH}
          note={money(data.today.cost, currency)}
        />
        {showAverage && data.averageWatts !== null && (
          <Figure
            label="В среднем"
            value={num(data.averageWatts, 1)}
            unit="Вт"
            note={data.since ? `с ${dayLabel(data.since)}` : undefined}
          />
        )}
        {data.monthForecast && (
          <Figure
            label="Прогноз на месяц"
            value={kwhNum(data.monthForecast.kwh)}
            unit={KWH}
            note={money(data.monthForecast.cost, currency)}
          />
        )}
        {data.yearForecast && (
          <Figure
            label="Прогноз на год"
            value={kwhNum(data.yearForecast.kwh)}
            unit={KWH}
            note={money(data.yearForecast.cost, currency)}
          />
        )}
      </div>
      {/* Чего нет, то не показываем прочерком, а один раз говорим, когда появится. */}
      {!data.monthForecast && (
        <p className="mt-4 text-sm text-mute">Среднее и прогноз появятся через сутки замеров.</p>
      )}

      <h2 className="mt-10 text-base font-bold text-ink">
        Расход по дням
      </h2>
      <div className="mt-3">
        <DaysChart days={data.days} currency={currency} />
      </div>

      <Sockets />

      <h2 className="mt-10 text-base font-bold text-ink">Тариф</h2>
      <table className="mt-2 w-full max-w-sm text-sm tabular-nums">
        <tbody className="divide-y divide-rule">
          <tr>
            <td className="py-2 text-mute">Днём</td>
            <td className="py-2 text-right text-ink">
              {num(data.tariff.day, 2)}
              {NBSP}
              {currency} за кВт·ч
            </td>
          </tr>
          <tr>
            <td className="py-2 text-mute">Ночью</td>
            <td className="py-2 text-right text-ink">
              {num(data.tariff.night, 2)}
              {NBSP}
              {currency} за кВт·ч
            </td>
          </tr>
        </tbody>
      </table>

      <p className="mt-8 max-w-[38rem] text-xs leading-relaxed text-mute">
        Расход сервера — это оценка, а не показания счётчика: у Raspberry Pi 4 нет датчика мощности. Расход
        считается раз в минуту по загрузке процессора — от {num(data.model.idleWatts, 1)}
        {NBSP}Вт в простое до {num(data.model.fullWatts, 1)}
        {NBSP}Вт под полной нагрузкой, плюс {num(data.model.extraWatts, 1)}
        {NBSP}Вт на подключённые устройства. Расход по розеткам измерен ими самими.
      </p>
      <EnergySettingsForm onSaved={() => void refetch()} />
    </div>
  );
};

export const energyModule: AppModule = {
  id: 'energy',
  title: 'Энергия',
  icon: Zap,
  Widget: EnergyWidget,
  Screen: EnergyScreen,
};
