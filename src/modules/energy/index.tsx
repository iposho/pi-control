import React from 'react';
import {Zap} from 'lucide-react';
import {api, type EnergySummary} from '../../api/client';
import {EnergySettingsForm} from './SettingsForm';
import {ErrorState, ScreenSkeleton, WidgetSkeleton} from '../../components/States';
import {useApiQuery} from '../../hooks/useApiQuery';
import type {AppModule} from '../../types/module';

// Числа по-русски: запятая в дробях, узкий пробел между разрядами.
const num = (value: number, digits = 0) =>
  new Intl.NumberFormat('ru-RU', {minimumFractionDigits: digits, maximumFractionDigits: digits})
    .format(value)
    .replace(/\u00a0/g, '\u202f');

const NBSP = '\u00a0';
const kwh = (value: number) => `${num(value, value < 10 ? 2 : 1)}${NBSP}кВт·ч`;
const money = (value: number, currency: string) =>
  `${num(value, value < 10 ? 1 : 0)}${NBSP}${currency}`;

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
          {data.nowWatts !== null ? `${num(data.nowWatts, 1)}${NBSP}Вт` : '—'}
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

const Figure: React.FC<{label: string; value: string; note?: string}> = ({label, value, note}) => (
  <div className="border-t border-ink pt-2">
    <p className="text-xs text-mute">{label}</p>
    <p className="mt-1 text-[26px] leading-none font-bold tracking-tight tabular-nums text-ink">
      {value}
    </p>
    {note && <p className="mt-1.5 text-xs text-mute tabular-nums">{note}</p>}
  </div>
);

const EnergyScreen: React.FC = () => {
  const {data, loading, error, refetch} = useApiQuery('energy_summary', api.energy.getSummary);

  if (loading) return <ScreenSkeleton />;
  if (error || !data) {
    return <ErrorState message={error ?? 'Нет данных'} onRetry={() => void refetch()} />;
  }

  const {currency} = data.tariff;
  const monthName = MONTHS[new Date().getMonth()];

  return (
    <div className="surface-card">
      <p className="text-sm text-mute">
        Сервер потребляет сейчас
      </p>
      <p className="mt-1 text-[64px] leading-none font-bold tracking-tight tabular-nums text-ink sm:text-[80px]">
        {data.nowWatts !== null ? num(data.nowWatts, 1) : '—'}
        <span className="ml-2 text-2xl font-medium text-mute">Вт</span>
      </p>

      <p className="mt-5 max-w-[38rem] text-[15px] leading-relaxed text-ink">
        За {monthName} набежало {kwh(data.month.kwh)} — это {money(data.month.cost, currency)}.
        {data.monthForecast && data.yearForecast && (
          <>
            {' '}
            При такой нагрузке месяц обойдётся в {money(data.monthForecast.cost, currency)}, а
            год — в {money(data.yearForecast.cost, currency)}.
          </>
        )}
      </p>

      <div className="mt-8 grid grid-cols-2 gap-x-6 gap-y-6 lg:grid-cols-4">
        <Figure
          label="Сегодня"
          value={kwh(data.today.kwh)}
          note={money(data.today.cost, currency)}
        />
        <Figure
          label="В среднем"
          value={data.averageWatts !== null ? `${num(data.averageWatts, 1)}${NBSP}Вт` : '—'}
          note={data.since ? `с ${dayLabel(data.since)}` : undefined}
        />
        <Figure
          label="Прогноз на месяц"
          value={data.monthForecast ? kwh(data.monthForecast.kwh) : '—'}
          note={data.monthForecast ? money(data.monthForecast.cost, currency) : 'нужны сутки замеров'}
        />
        <Figure
          label="Прогноз на год"
          value={data.yearForecast ? kwh(data.yearForecast.kwh) : '—'}
          note={data.yearForecast ? money(data.yearForecast.cost, currency) : undefined}
        />
      </div>

      <h2 className="mt-10 text-base font-bold text-ink">
        Расход по дням
      </h2>
      <div className="mt-3">
        <DaysChart days={data.days} currency={currency} />
      </div>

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
        Это оценка, а не показания счётчика: у Raspberry Pi 4 нет датчика мощности. Расход
        считается раз в минуту по загрузке процессора — от {num(data.model.idleWatts, 1)}
        {NBSP}Вт в простое до {num(data.model.fullWatts, 1)}
        {NBSP}Вт под полной нагрузкой, плюс {num(data.model.extraWatts, 1)}
        {NBSP}Вт на подключённые устройства. Точные цифры даст розетка с измерителем.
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
