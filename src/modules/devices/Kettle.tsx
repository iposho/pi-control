import React, {useState} from 'react';
import {api, type KettleSettings, type KettleView, type SocketsSummary} from '../../api/client';
import {useApp} from '../../context/AppContext';
import {useApiQuery} from '../../hooks/useApiQuery';
import {num} from '../../utils/format';
import {kettleHeadline, scaleMarks, scalePosition} from './kettleWords';

const button = 'min-h-[44px] rounded-ui px-4 text-sm font-medium disabled:opacity-50';
const field =
  'mt-1 min-h-[44px] w-full rounded-ui border border-rule bg-paper px-3 text-sm tabular-nums text-ink outline-none focus:border-ink';

const FIELDS: [keyof KettleSettings, string][] = [
  ['boilTemperature', 'Кипятить до, °C (40–99)'],
  ['warmTemperature', 'Держать тепло, °C (40–90)'],
  ['warmMinutes', 'Сколько держать, минут (60–1440)'],
];

const Settings: React.FC<{data: KettleView; onSaved: () => void}> = ({data, onSaved}) => {
  const {showToast} = useApp();
  const [values, setValues] = useState(() => Object.fromEntries(FIELDS.map(([key]) => [key, String(data.settings[key])])));

  return (
    <form
      className="mt-3"
      onSubmit={(event) => {
        event.preventDefault();
        const next = Object.fromEntries(FIELDS.map(([key]) => [key, Number(values[key])])) as unknown as KettleSettings;
        api.kettle
          .saveSettings(next)
          .then((result) => {
            showToast({title: result.message, variant: 'success'});
            onSaved();
          })
          .catch((err: unknown) =>
            showToast({title: 'Не сохранилось', description: err instanceof Error ? err.message : undefined, variant: 'error'})
          );
      }}
    >
      {FIELDS.map(([key, label]) => (
        <label key={key} className="mt-3 block text-xs text-mute">
          {label}
          <input inputMode="numeric" value={values[key]} onChange={(event) => setValues({...values, [key]: event.target.value})} className={field} />
        </label>
      ))}
      <button type="submit" className={`${button} mt-4 bg-wash text-ink`}>
        Сохранить
      </button>
    </form>
  );
};

const link = 'min-h-[44px] text-sm font-medium text-ink underline underline-offset-4 disabled:opacity-50';

/** Вода на шкале; подписи стоят слева от своей черты, чтобы не наезжать друг на друга. */
const Scale: React.FC<{temperature: number | null; warm: number; boil: number}> = ({temperature, warm, boil}) => (
  <div
    className="relative mt-5 h-[104px] overflow-hidden"
    role="img"
    aria-label={`${temperature === null ? 'Температура неизвестна' : `Сейчас ${Math.round(temperature)} °C`}, тепло ${warm} °C, по кнопке «Вскипятить» ${boil} °C`}
  >
    <div className="h-14 bg-wash">
      {temperature !== null && <div className="h-full bg-mute" style={{width: `${scalePosition(temperature)}%`}} />}
    </div>
    {scaleMarks(warm, boil).map((mark) => (
      <span
        key={mark.label}
        className="absolute top-0 h-full -translate-x-full border-r-2 border-ink pt-[60px] pr-1.5 text-right whitespace-nowrap"
        style={{left: `${scalePosition(mark.temperature)}%`}}
      >
        <b className="block text-xl leading-6 tabular-nums text-ink">{mark.temperature}&nbsp;°C</b>
        <span className="block text-xs text-mute">{mark.label}</span>
      </span>
    ))}
  </div>
);

/** Розетки под чайником одной-двумя фразами; подробности — в разделе «Энергия». */
export const socketsSentence = (sockets: SocketsSummary['sockets']): string =>
  sockets
    .map((socket) => {
      const now = socket.watts === null ? 'нет связи' : socket.on === false ? 'выключена' : `${num(socket.watts, 1)}\u00a0Вт`;
      return `${socket.name}: ${now}, за месяц ${num(socket.month.kwh, 3)}\u00a0кВт·ч.`;
    })
    .join(' ');

export const KettlePanel: React.FC<{
  data: KettleView;
  sockets: SocketsSummary['sockets'];
  busy: boolean;
  onRun: (action: 'boil' | 'warm' | 'stop') => void;
  onSaved: () => void;
}> = ({data, sockets, busy, onRun, onSaved}) => {
  const [open, setOpen] = useState(false);
  const ready = data.online && !data.lifted;
  const {warmTemperature, boilTemperature, warmMinutes} = data.settings;

  return (
    <section className="surface-card">
      <h2 className="max-w-2xl text-2xl leading-tight font-bold text-balance tabular-nums text-ink sm:text-4xl">
        {kettleHeadline(data)}
      </h2>
      <Scale temperature={data.online && !data.lifted ? data.temperature : null} warm={warmTemperature} boil={boilTemperature} />
      <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-1">
        <button type="button" disabled={busy || !ready} onClick={() => onRun('boil')} className={`${button} bg-accent text-on-accent`}>
          Вскипятить
        </button>
        <button type="button" disabled={busy || !ready} onClick={() => onRun('warm')} className={link}>
          Держать {warmTemperature}&nbsp;°C
        </button>
        <button type="button" disabled={busy || !data.online} onClick={() => onRun('stop')} className={link}>
          Выключить
        </button>
      </div>
      <p className="mt-4 max-w-[38rem] text-sm leading-relaxed text-mute">
        {data.lifted && data.online
          ? 'Поставьте чайник на базу, чтобы включить его.'
          : !data.online
            ? 'Home Assistant его сейчас не видит: проверьте, что чайник в розетке.'
            : `Тепло держится ${num(warmMinutes)}\u00a0мин. Когда вода нагреется, придёт уведомление, если оно включено.`}
      </p>
      {sockets.length > 0 && (
        <p className="mt-3 max-w-[38rem] text-sm leading-relaxed text-ink">
          {socketsSentence(sockets)}{' '}
          <a href="#/energy" className="underline underline-offset-4">
            Расход электричества
          </a>
        </p>
      )}
      {data.canEdit && (
        <>
          <button type="button" onClick={() => setOpen(!open)} className="mt-2 min-h-[44px] text-sm text-mute underline">
            {open ? 'Скрыть настройки' : 'Температура и время'}
          </button>
          {open && (
            <div className="max-w-sm">
              <Settings data={data} onSaved={onSaved} />
            </div>
          )}
        </>
      )}
    </section>
  );
};

/** Чайник из Home Assistant; нет чайника — нет и блока. */
export const KettleCard: React.FC = () => {
  const {showToast} = useApp();
  const {data, refetch} = useApiQuery('kettle', api.kettle.get);
  const sockets = useApiQuery('energy_sockets', api.energy.getSockets);
  const [busy, setBusy] = useState(false);
  if (!data) return null;
  const run = (action: 'boil' | 'warm' | 'stop') => {
    setBusy(true);
    api.kettle
      .run(action)
      .then((result) => {
        showToast({title: result.message, variant: 'success'});
        void refetch();
      })
      .catch((err: unknown) =>
        showToast({title: 'Чайник не послушался', description: err instanceof Error ? err.message : undefined, variant: 'error'})
      )
      .finally(() => setBusy(false));
  };
  return (
    <div className="min-w-0 lg:col-span-3">
      <KettlePanel data={data} sockets={sockets.data?.sockets ?? []} busy={busy} onRun={run} onSaved={() => void refetch()} />
    </div>
  );
};
