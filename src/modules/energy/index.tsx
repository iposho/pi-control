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
    <div className="surface-card animate-card-enter flex h-full flex-col justify-between gap-3.5 rounded-[22px] p-5 transition-transform active:scale-[0.99]">
      <div className="flex items-center gap-2.5">
        <div className="flex h-9 w-9 items-center justify-center rounded-[12px] bg-[#0D9488]/10 text-[#0D9488] dark:bg-[#14B8A6]/12 dark:text-[#2DD4BF]">
          <Zap className="h-[18px] w-[18px]" />
        </div>
        <span className="text-sm font-semibold text-slate-900 dark:text-[#EEF2F6]">Энергия</span>
      </div>
      <div>
        <p className="text-2xl font-semibold tabular-nums text-slate-900 dark:text-[#EEF2F6]">
          {data.nowWatts !== null ? `${num(data.nowWatts, 1)}${NBSP}Вт` : '—'}
        </p>
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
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
      <p className="py-6 text-sm text-slate-500 dark:text-slate-400">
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
                ? 'bg-slate-200/70 dark:bg-white/[0.05]'
                : day.date === peak.date
                  ? 'bg-slate-900 dark:bg-[#EEF2F6]'
                  : 'bg-slate-400 dark:bg-slate-500'
            }`}
            style={{height: day.kwh === null ? '2px' : `${Math.max(3, (day.kwh / max) * 100)}%`}}
          />
        ))}
      </div>
      <div className="mt-2 flex justify-between text-xs text-slate-500 tabular-nums dark:text-slate-400">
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
  <div className="border-t border-slate-900/80 pt-2 dark:border-white/60">
    <p className="text-xs text-slate-500 dark:text-slate-400">{label}</p>
    <p className="mt-1 text-[26px] leading-none font-semibold tracking-tight tabular-nums text-slate-900 dark:text-[#EEF2F6]">
      {value}
    </p>
    {note && <p className="mt-1.5 text-xs text-slate-500 tabular-nums dark:text-slate-400">{note}</p>}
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
    <div className="surface-card animate-card-enter rounded-[22px] p-6 sm:p-8">
      <p className="text-xs tracking-wide text-slate-500 uppercase dark:text-slate-400">
        Сервер потребляет сейчас
      </p>
      <p className="mt-1 text-[64px] leading-none font-semibold tracking-tight tabular-nums text-slate-900 sm:text-[80px] dark:text-[#EEF2F6]">
        {data.nowWatts !== null ? num(data.nowWatts, 1) : '—'}
        <span className="ml-2 text-2xl font-medium text-slate-500 dark:text-slate-400">Вт</span>
      </p>

      <p className="mt-5 max-w-[38rem] text-[15px] leading-relaxed text-slate-800 dark:text-slate-200">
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

      <h2 className="mt-10 text-sm font-semibold text-slate-900 dark:text-[#EEF2F6]">
        Расход по дням
      </h2>
      <div className="mt-3">
        <DaysChart days={data.days} currency={currency} />
      </div>

      <h2 className="mt-10 text-sm font-semibold text-slate-900 dark:text-[#EEF2F6]">Тариф</h2>
      <table className="mt-2 w-full max-w-sm text-sm tabular-nums">
        <tbody className="divide-y divide-slate-200 dark:divide-white/[0.08]">
          <tr>
            <td className="py-2 text-slate-600 dark:text-slate-300">Днём</td>
            <td className="py-2 text-right text-slate-900 dark:text-[#EEF2F6]">
              {num(data.tariff.day, 2)}
              {NBSP}
              {currency} за кВт·ч
            </td>
          </tr>
          <tr>
            <td className="py-2 text-slate-600 dark:text-slate-300">Ночью</td>
            <td className="py-2 text-right text-slate-900 dark:text-[#EEF2F6]">
              {num(data.tariff.night, 2)}
              {NBSP}
              {currency} за кВт·ч
            </td>
          </tr>
        </tbody>
      </table>

      <p className="mt-8 max-w-[38rem] text-xs leading-relaxed text-slate-500 dark:text-slate-400">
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
