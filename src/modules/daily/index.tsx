import React, {useState} from 'react';
import {CloudSun} from 'lucide-react';
import {api, type WeatherPlace} from '../../api/client';
import {ErrorState, ScreenSkeleton, WidgetSkeleton} from '../../components/States';
import {useApp} from '../../context/AppContext';
import {useApiQuery} from '../../hooks/useApiQuery';
import type {AppModule} from '../../types/module';
import {formatWhen} from '../../utils/format';

const NBSP = '\u00a0';
// Минус — настоящий знак, а не дефис.
const degrees = (value: number) => `${Math.round(value) < 0 ? '−' : ''}${Math.abs(Math.round(value))}°`;
const amount = (value: number) =>
  value.toLocaleString('ru-RU', {maximumFractionDigits: value < 20 ? 2 : 0}).replace(/\u00a0/g, '\u202f');
const WEEKDAYS = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
const dayName = (date: string, index: number) =>
  index === 0 ? 'сегодня' : index === 1 ? 'завтра' : WEEKDAYS[new Date(`${date}T12:00:00`).getDay()];

const card = 'surface-card animate-card-enter rounded-[22px] p-5 sm:p-6';
const heading = 'text-base font-semibold text-slate-900 dark:text-[#EEF2F6]';
const muted = 'text-slate-500 dark:text-slate-400';
const field =
  'min-h-[44px] w-full rounded-[12px] border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#0D9488] dark:border-white/[0.1] dark:bg-[#151B26] dark:text-[#EEF2F6]';
const button =
  'min-h-[44px] rounded-[12px] bg-slate-100 px-4 text-sm font-medium text-slate-900 transition-colors hover:bg-slate-200/80 disabled:opacity-50 dark:bg-white/[0.06] dark:text-[#EEF2F6] dark:hover:bg-white/[0.1]';

const DailyWidget: React.FC = () => {
  const weather = useApiQuery('daily_weather', api.daily.getWeather);
  const rates = useApiQuery('daily_rates', api.daily.getRates);

  if (weather.loading) return <WidgetSkeleton />;
  if (weather.error || !weather.data) {
    return <ErrorState compact message={weather.error ?? 'Нет данных'} onRetry={() => void weather.refetch()} />;
  }
  const usd = rates.data?.currencies.find((currency) => currency.code === 'USD');

  return (
    <div className="surface-card animate-card-enter flex h-full flex-col justify-between gap-3.5 rounded-[22px] p-5 transition-transform active:scale-[0.99]">
      <div className="flex items-center gap-2.5">
        <div className="flex h-9 w-9 items-center justify-center rounded-[12px] bg-[#0D9488]/10 text-[#0D9488] dark:bg-[#14B8A6]/12 dark:text-[#2DD4BF]">
          <CloudSun className="h-[18px] w-[18px]" />
        </div>
        <span className="text-sm font-semibold text-slate-900 dark:text-[#EEF2F6]">{weather.data.place.name}</span>
      </div>
      <div>
        <p className="text-2xl font-semibold tabular-nums text-slate-900 dark:text-[#EEF2F6]">
          {degrees(weather.data.current.temperature)}
          <span className={`ml-2 text-sm font-normal ${muted}`}>{weather.data.current.text.toLowerCase()}</span>
        </p>
        {usd && (
          <p className={`mt-0.5 text-xs tabular-nums ${muted}`}>
            доллар {amount(usd.buy)} / {amount(usd.sell)} ֏
          </p>
        )}
      </div>
    </div>
  );
};

const PlacePicker: React.FC<{onChosen: () => void}> = ({onChosen}) => {
  const {showToast} = useApp();
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<WeatherPlace[] | null>(null);
  const [busy, setBusy] = useState(false);

  const guard = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (err) {
      showToast({title: 'Не получилось', description: err instanceof Error ? err.message : undefined, variant: 'error'});
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4">
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void guard(async () => setFound(await api.daily.searchPlaces(query.trim())));
        }}
      >
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Город"
          aria-label="Город"
          minLength={2}
          maxLength={60}
          required
          className={field}
        />
        <button type="submit" disabled={busy} className={`${button} shrink-0`}>
          Найти
        </button>
      </form>
      {found && found.length === 0 && <p className={`mt-2 text-sm ${muted}`}>Такого города не нашлось.</p>}
      {found && found.length > 0 && (
        <ul className="mt-2 divide-y divide-slate-100 dark:divide-white/[0.06]">
          {found.map((place) => (
            <li key={`${place.latitude},${place.longitude}`}>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void guard(async () => {
                    await api.daily.setPlace(place);
                    onChosen();
                  })
                }
                className="flex min-h-[44px] w-full items-baseline gap-2 py-2 text-left text-sm text-slate-900 dark:text-[#EEF2F6]"
              >
                {place.name}
                {place.country && <span className={`text-xs ${muted}`}>{place.country}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

// Цикл сна — около полутора часов, заснуть — около четверти часа.
const CYCLE_MINUTES = 90;
const FALL_ASLEEP_MINUTES = 14;
const CYCLES = [6, 5, 4];
const clock = (date: Date) => date.toLocaleTimeString('ru-RU', {hour: '2-digit', minute: '2-digit'});
const hours = (cycles: number) => `${((cycles * CYCLE_MINUTES) / 60).toLocaleString('ru-RU')}${NBSP}ч`;

const SleepCard: React.FC = () => {
  const [wake, setWake] = useState('07:30');
  const [now] = useState(() => new Date());

  const [wakeHours, wakeMinutes] = wake.split(':').map(Number);
  const wakeAt = new Date(now);
  wakeAt.setHours(wakeHours || 0, wakeMinutes || 0, 0, 0);
  if (wakeAt <= now) wakeAt.setDate(wakeAt.getDate() + 1);
  const shift = (from: Date, minutes: number) => new Date(from.getTime() + minutes * 60_000);

  const rows = CYCLES.map((cycles) => ({
    cycles,
    bed: shift(wakeAt, -(cycles * CYCLE_MINUTES + FALL_ASLEEP_MINUTES)),
    up: shift(now, cycles * CYCLE_MINUTES + FALL_ASLEEP_MINUTES),
  }));

  return (
    <div className={card}>
      <h2 className={heading}>Сон</h2>
      <label className={`mt-3 flex items-center gap-3 text-sm ${muted}`}>
        Встать в
        <input
          type="time"
          value={wake}
          onChange={(event) => setWake(event.target.value)}
          className={`${field} w-auto tabular-nums`}
        />
      </label>
      <table className="mt-3 w-full text-left text-sm tabular-nums">
        <thead className={`text-xs ${muted}`}>
          <tr>
            <th className="py-1.5 font-normal">Сон</th>
            <th className="py-1.5 text-right font-normal">Лечь, чтобы встать в {wake}</th>
            <th className="py-1.5 text-right font-normal">Встать, если лечь сейчас</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
          {rows.map((row) => (
            <tr key={row.cycles} className="text-slate-900 dark:text-[#EEF2F6]">
              <td className="py-2.5">
                {hours(row.cycles)}
                <span className={`ml-2 text-xs ${muted}`}>{row.cycles} циклов</span>
              </td>
              <td className="py-2.5 text-right font-medium">{row.bed < now ? '—' : clock(row.bed)}</td>
              <td className="py-2.5 text-right font-medium">{clock(row.up)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className={`mt-2 text-xs ${muted}`}>
        Считается по циклам сна в полтора часа и 14 минутам на засыпание: проснуться в конце
        цикла легче, чем посередине.
      </p>
    </div>
  );
};

const DailyScreen: React.FC = () => {
  const weather = useApiQuery('daily_weather', api.daily.getWeather);
  const rates = useApiQuery('daily_rates', api.daily.getRates);
  const [picking, setPicking] = useState(false);

  if (weather.loading && rates.loading) return <ScreenSkeleton />;

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className={`${card} lg:row-span-2`}>
        {weather.error || !weather.data ? (
          <ErrorState compact message={weather.error ?? 'Нет данных о погоде'} onRetry={() => void weather.refetch()} />
        ) : (
          <>
            <p className={`text-xs tracking-wide uppercase ${muted}`}>
              {weather.data.place.name}
              {weather.data.place.country ? `, ${weather.data.place.country}` : ''}
            </p>
            <p className="mt-1 text-[64px] leading-none font-semibold tracking-tight tabular-nums text-slate-900 dark:text-[#EEF2F6]">
              {degrees(weather.data.current.temperature)}
            </p>
            <p className="mt-3 text-[15px] text-slate-800 dark:text-slate-200">
              {weather.data.current.text}
              {weather.data.current.feelsLike !== null && `, ощущается как ${degrees(weather.data.current.feelsLike)}`}
            </p>
            <p className={`mt-1 text-sm tabular-nums ${muted}`}>
              {[
                weather.data.current.wind !== null && `ветер ${amount(weather.data.current.wind)}${NBSP}м/с`,
                weather.data.current.humidity !== null && `влажность ${Math.round(weather.data.current.humidity)}${NBSP}%`,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            <table className="mt-5 w-full text-sm tabular-nums">
              <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                {weather.data.days.map((day, index) => (
                  <tr key={day.date}>
                    <td className={`w-20 py-2.5 ${muted}`}>{dayName(day.date, index)}</td>
                    <td className="py-2.5 text-slate-800 dark:text-slate-200">
                      {day.text}
                      {day.precipitation !== null && day.precipitation >= 30 && (
                        <span className={`ml-2 text-xs ${muted}`}>осадки {Math.round(day.precipitation)}{NBSP}%</span>
                      )}
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap text-slate-900 dark:text-[#EEF2F6]">
                      <span className={muted}>{degrees(day.min)}</span> … <span className="font-medium">{degrees(day.max)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <p className={`text-xs ${muted}`}>Open-Meteo, обновлено в {new Date(weather.data.updatedAt).toLocaleTimeString('ru-RU', {hour: '2-digit', minute: '2-digit'})}</p>
              <button type="button" onClick={() => setPicking((value) => !value)} className={button}>
                {picking ? 'Оставить этот город' : 'Сменить город'}
              </button>
            </div>
            {picking && (
              <PlacePicker
                onChosen={() => {
                  setPicking(false);
                  void weather.refetch();
                }}
              />
            )}
          </>
        )}
      </div>

      <div className={card}>
        <h2 className={heading}>Курс валют</h2>
        {rates.error || !rates.data ? (
          <ErrorState compact message={rates.error ?? 'Нет данных о курсах'} onRetry={() => void rates.refetch()} />
        ) : rates.data.currencies.length === 0 ? (
          <p className={`mt-2 text-sm ${muted}`}>Курсов в базе пока нет.</p>
        ) : (
          <>
            <table className="mt-2 w-full text-sm tabular-nums">
              <thead className={`text-xs ${muted}`}>
                <tr>
                  <th className="py-1.5 text-left font-normal">За 1</th>
                  <th className="py-1.5 text-right font-normal">Банк покупает</th>
                  <th className="py-1.5 text-right font-normal">Банк продаёт</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                {rates.data.currencies.map((currency) => (
                  <tr key={currency.code} className="text-slate-900 dark:text-[#EEF2F6]">
                    <td className="py-2.5">{currency.code}</td>
                    <td className="py-2.5 text-right font-medium">{amount(currency.buy)} ֏</td>
                    <td className="py-2.5 text-right font-medium">{amount(currency.sell)} ֏</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rates.data.cross.length > 0 && (
              <p className="mt-3 text-sm tabular-nums text-slate-800 dark:text-slate-200">
                {rates.data.cross.map((pair) => `${pair.pair} — ${amount(pair.value)}`).join(' · ')}
              </p>
            )}
            <p className={`mt-2 text-xs ${muted}`}>
              {rates.data.source ?? 'Источник неизвестен'}
              {rates.data.at && `, ${formatWhen(rates.data.at)}`}
            </p>
          </>
        )}
      </div>

      <SleepCard />
    </div>
  );
};

export const dailyModule: AppModule = {
  id: 'daily',
  title: 'Сводка',
  icon: CloudSun,
  Widget: DailyWidget,
  Screen: DailyScreen,
};
