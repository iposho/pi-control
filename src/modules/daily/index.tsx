import React, {useState} from 'react';
import {TimeField} from '../../components/TimeField';
import {Banknote, CloudSun} from 'lucide-react';
import {api, type WeatherPlace} from '../../api/client';
import {ErrorState, ScreenSkeleton, WidgetSkeleton} from '../../components/States';
import {useApp} from '../../context/AppContext';
import {useApiQuery} from '../../hooks/useApiQuery';
import type {AppModule} from '../../types/module';
import {degrees, formatWhen, num, plural, withUnit} from '../../utils/format';

const NBSP = '\u00a0';
// Курс дешёвой валюты — с копейками, дорогой — целым числом.
const amount = (value: number) => num(value, value < 20 ? 2 : 0);
const drams = (value: number) => withUnit(value, '֏', value < 20 ? 2 : 0);
const wind = (value: number) => withUnit(value, 'м/с', Number.isInteger(value) ? 0 : 1);
const percent = (value: number) => withUnit(Math.round(value), '%');
const WEEKDAYS = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
const dayName = (date: string, index: number) =>
  index === 0 ? 'сегодня' : index === 1 ? 'завтра' : WEEKDAYS[new Date(`${date}T12:00:00`).getDay()];

const card = 'surface-card ';
const heading = 'section-title text-ink ';
const muted = 'text-mute ';
const field =
  'min-h-[44px] w-full rounded-ui border border-rule bg-paper px-3 text-sm text-ink outline-none focus:border-ink ';
const button =
  'min-h-[44px] rounded-ui bg-wash px-4 text-sm font-medium text-ink transition-colors hover:bg-wash-2 disabled:opacity-50 ';

/** Плитка на главной: погода сейчас. */
const WeatherWidget: React.FC = () => {
  const weather = useApiQuery('daily_weather', api.daily.getWeather);

  if (weather.loading) return <WidgetSkeleton />;
  if (weather.error || !weather.data) {
    return <ErrorState compact message={weather.error ?? 'Нет данных'} onRetry={() => void weather.refetch()} />;
  }
  const {current, days, place} = weather.data;
  const today = days[0];
  const details = [
    current.feelsLike !== null && `ощущается как ${degrees(current.feelsLike)}`,
    current.wind !== null && `ветер ${wind(current.wind)}`,
    current.humidity !== null && `влажность ${percent(current.humidity)}`,
  ].filter(Boolean);

  return (
    <div className="surface-card">
      <div className="flex items-center gap-2.5">
        <CloudSun className="h-[18px] w-[18px]" />
        <span className="text-base font-bold text-ink">Погода · {place.name}</span>
      </div>
      <p className="mt-3 text-[28px] leading-none font-bold tracking-tight tabular-nums text-ink">
        {degrees(current.temperature)}
        <span className={`ml-2 text-sm font-normal tracking-normal ${muted}`}>{current.text.toLowerCase()}</span>
      </p>
      {details.length > 0 && <p className={`mt-2 text-xs tabular-nums ${muted}`}>{details.join(' · ')}</p>}
      {today && (
        <p className={`mt-0.5 text-xs tabular-nums ${muted}`}>
          сегодня {degrees(today.min)} … {degrees(today.max)}
          {today.precipitation !== null && today.precipitation >= 30
            ? `, осадки ${percent(today.precipitation)}`
            : ''}
        </p>
      )}
    </div>
  );
};

/** Плитка на главной: курсы всех валют. */
const RatesWidget: React.FC = () => {
  const rates = useApiQuery('daily_rates', api.daily.getRates);

  if (rates.loading) return <WidgetSkeleton />;
  if (rates.error || !rates.data) {
    return <ErrorState compact message={rates.error ?? 'Нет данных о курсах'} onRetry={() => void rates.refetch()} />;
  }

  return (
    <div className="surface-card">
      <div className="flex items-center gap-2.5">
        <Banknote className="h-[18px] w-[18px]" />
        <span className="text-base font-bold text-ink">Курсы валют</span>
      </div>
      {rates.data.currencies.length === 0 ? (
        <p className={`mt-3 text-sm ${muted}`}>Курсов пока нет.</p>
      ) : (
        <table className="mt-2 w-full text-sm tabular-nums">
          <thead className={`text-xs ${muted}`}>
            <tr>
              <th className="py-1 text-left font-normal">За 1</th>
              <th className="py-1 text-right font-normal">покупка</th>
              <th className="py-1 text-right font-normal">продажа</th>
            </tr>
          </thead>
          <tbody>
            {rates.data.currencies.map((currency) => (
              <tr key={currency.code} className="border-t border-rule text-ink">
                <td className="py-1.5">{currency.code}</td>
                <td className="py-1.5 text-right font-medium">{drams(currency.buy)}</td>
                <td className="py-1.5 text-right font-medium">{drams(currency.sell)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {rates.data.cross.length > 0 && (
        <p className={`mt-2 text-xs tabular-nums ${muted}`}>
          {rates.data.cross.map((pair) => `${pair.pair} — ${amount(pair.value)}`).join(' · ')}
        </p>
      )}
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
        <ul className="mt-2 divide-y divide-rule">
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
                className="flex min-h-[44px] w-full items-baseline gap-2 py-2 text-left text-sm text-ink"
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
// Словами, а не «7,5 ч»; при дробном числе — «часа».
const hours = (cycles: number) => {
  const value = (cycles * CYCLE_MINUTES) / 60;
  const whole = Number.isInteger(value);
  return `${num(value, whole ? 0 : 1)}${NBSP}${whole ? plural(value, 'час', 'часа', 'часов') : 'часа'}`;
};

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
      <label className={`mt-1 flex items-baseline gap-1.5 text-base ${muted}`}>
        <span className="whitespace-nowrap">Встать в</span>
        <TimeField value={wake} onChange={setWake} />
      </label>
      <table className="mt-3 w-full text-left text-sm tabular-nums">
        <thead className={`text-xs ${muted}`}>
          <tr>
            <th className="py-1.5 font-normal">Сон</th>
            <th className="py-1.5 text-right font-normal">Лечь, чтобы встать в {wake}</th>
            <th className="py-1.5 text-right font-normal">Встать, если лечь сейчас</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-rule">
          {rows.map((row) => (
            <tr key={row.cycles} className="text-ink">
              <td className="py-2.5">
                {hours(row.cycles)}
                <span className={`ml-2 text-xs ${muted}`}>{row.cycles}{NBSP}{plural(row.cycles, 'цикл', 'цикла', 'циклов')}</span>
              </td>
              <td className="py-2.5 text-right font-medium">
                {/* Время уже прошло — говорим об этом словами, а не прочерком. */}
                {row.bed < now ? <span className={`font-normal ${muted}`}>уже поздно</span> : clock(row.bed)}
              </td>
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
    <div className="grid grid-cols-1 gap-x-10 gap-y-10 lg:grid-cols-2">
      <div className={`${card} lg:row-span-2`}>
        {weather.error || !weather.data ? (
          <ErrorState compact message={weather.error ?? 'Нет данных о погоде'} onRetry={() => void weather.refetch()} />
        ) : (
          <>
            <p className={`text-sm ${muted}`}>
              {weather.data.place.name}
              {weather.data.place.country ? `, ${weather.data.place.country}` : ''}
            </p>
            <p className="mt-1 text-[64px] leading-none font-bold tracking-tight tabular-nums text-ink">
              {degrees(weather.data.current.temperature)}
            </p>
            <p className="mt-3 text-[15px] text-ink">
              {weather.data.current.text}
              {weather.data.current.feelsLike !== null && `, ощущается как ${degrees(weather.data.current.feelsLike)}`}
            </p>
            <p className={`mt-1 text-sm tabular-nums ${muted}`}>
              {[
                weather.data.current.wind !== null && `ветер ${wind(weather.data.current.wind)}`,
                weather.data.current.humidity !== null && `влажность ${percent(weather.data.current.humidity)}`,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            <table className="mt-5 w-full text-sm tabular-nums">
              <tbody className="divide-y divide-rule">
                {weather.data.days.map((day, index) => (
                  <tr key={day.date}>
                    <td className={`w-20 py-2.5 ${muted}`}>{dayName(day.date, index)}</td>
                    <td className="py-2.5 text-ink">
                      {day.text}
                      {day.precipitation !== null && day.precipitation >= 30 && (
                        <span className={`ml-2 whitespace-nowrap text-xs ${muted}`}>осадки {percent(day.precipitation)}</span>
                      )}
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap text-ink">
                      <span className={muted}>{degrees(day.min)}</span> … <span className="font-medium">{degrees(day.max)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <p className={`text-xs ${muted}`}>Open-Meteo, обновлено в {new Date(weather.data.updatedAt).toLocaleTimeString('ru-RU', {hour: '2-digit', minute: '2-digit'})}</p>
              <button type="button" onClick={() => setPicking((value) => !value)} className="link-action min-h-[44px] text-sm">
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
          <p className={`mt-2 text-sm ${muted}`}>Курсов пока нет — появятся, когда сервер получит их от банка.</p>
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
              <tbody className="divide-y divide-rule">
                {rates.data.currencies.map((currency) => (
                  <tr key={currency.code} className="text-ink">
                    <td className="py-2.5">{currency.code}</td>
                    <td className="py-2.5 text-right font-medium">{drams(currency.buy)}</td>
                    <td className="py-2.5 text-right font-medium">{drams(currency.sell)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rates.data.cross.length > 0 && (
              <p className="mt-3 text-sm tabular-nums text-ink">
                {rates.data.cross.map((pair) => `${pair.pair} — ${amount(pair.value)}`).join(' · ')}
              </p>
            )}
            <p className={`mt-2 text-xs ${muted}`}>
              {[rates.data.source, rates.data.at && formatWhen(rates.data.at)].filter(Boolean).join(', ')}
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
  Widget: WeatherWidget,
  extraWidgets: [RatesWidget],
  Screen: DailyScreen,
};
