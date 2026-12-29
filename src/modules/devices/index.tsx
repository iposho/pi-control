import React, {useEffect, useState} from 'react';
import {Tv} from 'lucide-react';
import {api, type DevicesSettings, type PhoneStatus, type TvStatus} from '../../api/client';
import {ErrorState, ScreenSkeleton, WidgetSkeleton} from '../../components/States';
import {useApp} from '../../context/AppContext';
import {useApiQuery} from '../../hooks/useApiQuery';
import {xboxSummary} from '../../screens/digest';
import {nowPlaying, playerState, secondTvLine, tvLine, xboxLine} from './media';
import {formatDateTime, type MediaPlayer} from '../../api/client';
import type {AppModule} from '../../types/module';
import {KettleCard} from './Kettle';
import {degrees, durationWords, formatBytes, num, withUnit} from '../../utils/format';

const card = 'surface-card ';
const heading = 'section-title text-ink ';
const muted = 'text-mute ';
const field =
  'mt-1 min-h-[44px] w-full rounded-ui border border-rule bg-paper px-3 text-sm text-ink outline-none focus:border-ink ';

const BATTERY: Record<string, string> = {
  CHARGING: 'заряжается',
  DISCHARGING: 'разряжается',
  FULL: 'заряжен полностью',
  NOT_CHARGING: 'не заряжается',
};
const PLUGGED: Record<string, string> = {
  PLUGGED_AC: 'от сети',
  PLUGGED_USB: 'от USB',
  PLUGGED_WIRELESS: 'беспроводная зарядка',
  UNPLUGGED: 'не подключён',
};
const INPUT_STATE: Record<string, string> = {connected: 'подключён', standby: 'ждёт', disconnected: 'не подключён'};

const megabytes = (mb: number) => formatBytes(mb * 1024 * 1024);
/** Сигнал словами; число в дБм — для тех, кто его понимает. Минус настоящий. */
function signal(rssi: number): string {
  const word = rssi >= -60 ? 'сильный' : rssi >= -75 ? 'средний' : 'слабый';
  return `${word}, ${rssi < 0 ? '−' : ''}${withUnit(Math.abs(rssi), 'дБм')}`;
}
const charge = (level: number) => withUnit(Math.round(level), '%');

function tvSummary(tv: TvStatus): string {
  return tvLine(tv).value.toLowerCase();
}


/** Строки о медиаустройстве из Home Assistant: что играет, откуда, с какого времени. */
const playerRows = (player: MediaPlayer): (readonly [string, string] | null)[] => [
  player.power === 'on' ? (['Состояние', playerState(player)] as const) : null,
  nowPlaying(player) ? (['Сейчас', nowPlaying(player) as string] as const) : null,
  player.power === 'on' && player.source && player.source !== nowPlaying(player) ? (['Вход', player.source] as const) : null,
  player.volume && player.power === 'on'
    ? (['Звук', player.volume.muted ? 'выключен' : `${num(player.volume.level)} из ${num(player.volume.max)}`] as const)
    : null,
  player.changedAt ? ([player.power === 'on' ? 'Включён с' : 'Выключен с', formatDateTime(player.changedAt)] as const) : null,
];

function phoneSummary(phone: PhoneStatus): string {
  if (!phone.configured) return 'адрес не задан';
  if (!phone.reachable) return 'не отвечает';
  return phone.battery?.level != null ? charge(phone.battery.level) : 'на связи';
}

const Rows: React.FC<{rows: (readonly [string, string] | null)[]}> = ({rows}) => (
  <dl className="mt-3 divide-y divide-rule text-sm">
    {rows.filter((row) => row !== null).map(([label, value]) => (
      <div key={label} className="flex items-baseline justify-between gap-4 py-2.5">
        <dt className={`shrink-0 ${muted}`}>{label}</dt>
        <dd className="min-w-0 break-words text-right tabular-nums text-ink">{value}</dd>
      </div>
    ))}
  </dl>
);

const DevicesWidget: React.FC = () => {
  const tv = useApiQuery('devices_tv', api.devices.getTv);
  const phone = useApiQuery('devices_phone', api.devices.getPhone);

  if (tv.loading) return <WidgetSkeleton />;
  if (tv.error || !tv.data) {
    return <ErrorState compact message={tv.error ?? 'Нет данных'} onRetry={() => void tv.refetch()} />;
  }
  return (
    <div className="surface-card flex h-full flex-col justify-between gap-3.5">
      <div className="flex items-center gap-2.5">
        <div className="flex items-center text-ink">
          <Tv className="h-[18px] w-[18px]" />
        </div>
        <span className="text-base font-bold text-ink">Устройства</span>
      </div>
      <div>
        <p className="text-2xl font-bold text-ink">Телевизор {tvSummary(tv.data)}</p>
        <p className={`mt-0.5 text-xs ${muted}`}>
          {tvLine(tv.data).note && `${tvLine(tv.data).note} · `}
          Xbox {xboxSummary(tv.data)}
          {phone.data && ` · телефон: ${phoneSummary(phone.data)}`}
        </p>
      </div>
    </div>
  );
};

const AddressForm: React.FC<{settings: DevicesSettings; onSaved: () => void}> = ({settings, onSaved}) => {
  const {showToast} = useApp();
  const [tvUrl, setTvUrl] = useState(settings.tvUrl);
  const [phoneUrl, setPhoneUrl] = useState(settings.phoneUrl);
  const [busy, setBusy] = useState(false);

  return (
    <form
      className={card}
      onSubmit={(event) => {
        event.preventDefault();
        setBusy(true);
        api.devices
          .saveSettings({tvUrl: tvUrl.trim(), phoneUrl: phoneUrl.trim()})
          .then((result) => {
            showToast({title: result.message, variant: 'success'});
            onSaved();
          })
          .catch((err: unknown) =>
            showToast({title: 'Не сохранилось', description: err instanceof Error ? err.message : undefined, variant: 'error'})
          )
          .finally(() => setBusy(false));
      }}
    >
      <h2 className={heading}>Адреса устройств</h2>
      <label className={`mt-3 block text-xs ${muted}`}>
        Телевизор
        <input value={tvUrl} onChange={(event) => setTvUrl(event.target.value)} placeholder={settings.tvFound || 'http://192.168.1.13:8765'} inputMode="url" className={field} />
      </label>
      <p className={`mt-1 text-xs ${muted}`}>
        Пустое поле — сервер сам ищет телевизор в домашней сети
        {settings.tvFound ? `; сейчас найден ${settings.tvFound}.` : '.'}
      </p>
      <label className={`mt-3 block text-xs ${muted}`}>
        Телефон
        <input value={phoneUrl} onChange={(event) => setPhoneUrl(event.target.value)} placeholder="http://192.168.1.20:8091" inputMode="url" className={field} />
      </label>
      <p className={`mt-1 text-xs ${muted}`}>
        Адрес телефона в домашней сети и порт приложения, которое отдаёт его состояние.
      </p>
      <button type="submit" disabled={busy} className="mt-4 min-h-[44px] rounded-ui bg-accent px-4 text-sm font-medium text-on-accent disabled:opacity-50">
        Сохранить
      </button>
    </form>
  );
};

const DevicesScreen: React.FC = () => {
  const tv = useApiQuery('devices_tv', api.devices.getTv);
  const phone = useApiQuery('devices_phone', api.devices.getPhone);
  const [settings, setSettings] = useState<DevicesSettings | null>(null);
  const loadSettings = () => void api.devices.getSettings().then(setSettings).catch(() => {});
  useEffect(loadSettings, []);

  if (tv.loading) return <ScreenSkeleton />;
  if (tv.error || !tv.data) {
    return <ErrorState message={tv.error ?? 'Нет данных'} onRetry={() => void tv.refetch()} />;
  }
  const t = tv.data;
  const media = t.media;
  const p = phone.data;
  const active = t.inputs.filter((input) => input.state !== 'disconnected');

  // Вывод одной фразой — раньше подробностей: «Телевизор выключен, телефон на связи.»
  const summary = [
    `Телевизор ${tvSummary(t)}`,
    xboxLine(t).value !== 'Неизвестно' ? `Xbox ${xboxSummary(t)}` : null,
    p?.configured ? `телефон ${p.reachable ? 'на связи' : 'не отвечает'}` : null,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <div className="grid grid-cols-1 gap-x-10 gap-y-10 lg:grid-cols-3">
      <p className="max-w-2xl text-xl leading-snug font-bold text-ink lg:col-span-3">{summary}.</p>
      <KettleCard />
      <div className={card}>
        <p className={`text-sm ${muted}`}>Телевизор{t.model ? ` · ${t.model}` : ''}</p>
        <p className="mt-1 section-title text-ink">
          {tvLine(t).value}
        </p>
        {t.on && nowPlaying(media?.tv) && <p className="mt-1 text-base text-ink">{nowPlaying(media?.tv)}</p>}
        {!t.reachable ? (
          <>
            {media?.tv && t.source === 'home_assistant' && <Rows rows={playerRows(media.tv)} />}
            <p className={`mt-3 text-sm ${muted}`}>
              {t.source === 'home_assistant'
                ? 'Сам телевизор сейчас не отвечает — состояние известно от Home Assistant. Память, сигнал и входы появятся, когда он выйдет на связь.'
                : `Телевизор не найден в домашней сети${t.address ? ` (последний адрес — ${t.address})` : ''}. Он отвечает, только когда подключён к сети; поиск повторяется раз в минуту.`}
            </p>
          </>
        ) : (
          <>
            <Rows
              rows={[
                t.on ? (['Экран', t.homeScreen ? 'главный экран' : (nowPlaying(media?.tv) ?? 'приложение или вход')] as const) : null,
                t.volume ? (['Звук', t.volume.muted ? 'выключен' : `${num(t.volume.level)} из ${num(t.volume.max)}`] as const) : null,
                t.memory ? (['Память свободна', `${megabytes(t.memory.availableMb)} из ${megabytes(t.memory.totalMb)}`] as const) : null,
                t.storageFreeMb !== null ? (['Накопитель свободен', megabytes(t.storageFreeMb)] as const) : null,
                t.wifiRssi !== null ? (['Сигнал Wi-Fi', signal(t.wifiRssi)] as const) : null,
                t.uptimeSeconds !== null ? (['Работает без перезагрузки', durationWords(t.uptimeSeconds)] as const) : null,
                t.android ? (['Версия Android', t.android] as const) : null,
              ]}
            />
            {active.length > 0 && (
              <p className={`mt-3 text-xs leading-relaxed ${muted}`}>
                Входы: {active.map((input) => `${input.label} — ${INPUT_STATE[input.state] ?? input.state}`).join(', ')}.
              </p>
            )}
          </>
        )}
      </div>

      <div className={card}>
        <p className={`text-sm ${muted}`}>Xbox{media?.xbox ? ` · ${media.xbox.name}` : ''}</p>
        <p className="mt-1 section-title text-ink">{xboxLine(t).value}</p>
        {media?.xbox && media.xbox.power !== 'unknown' ? (
          <>
            {xboxLine(t).note && <p className="mt-1 text-base text-ink">{xboxLine(t).note}</p>}
            <Rows
              rows={[
                ...playerRows(media.xbox).filter((row) => row?.[0] !== 'Сейчас'),
                t.reachable && t.xbox ? (['Телевизор её видит', t.xbox.connected ? 'да, подключён' : t.xbox.present ? 'да, не подключён' : 'нет'] as const) : null,
                media.xboxInfo?.freeGb != null && media.xboxInfo.totalGb != null
                  ? (['Память свободна', `${num(Math.round(media.xboxInfo.freeGb))} из ${withUnit(Math.round(media.xboxInfo.totalGb), 'ГБ')}`] as const)
                  : null,
                media.xboxInfo?.gamerscore != null ? (['Gamerscore', num(media.xboxInfo.gamerscore)] as const) : null,
              ]}
            />
          </>
        ) : (
          <p className={`mt-3 text-sm ${muted}`}>
            {!t.reachable || !t.xbox
              ? 'О приставке сообщает телевизор, а он сейчас не отвечает.'
              : t.xbox.connected
                ? 'Телевизор видит приставку и подключён к ней.'
                : t.xbox.present
                  ? 'Телевизор видит приставку, но сейчас к ней не подключён.'
                  : 'Телевизор приставку не видит: скорее всего, она выключена.'}{' '}
            {media ? 'Home Assistant о ней сейчас ничего не знает.' : 'Home Assistant не подключён — состояние известно только со слов телевизора.'}
          </p>
        )}
      </div>

      {media?.secondTv && (
        <div className={card}>
          <p className={`text-sm ${muted}`}>Второй телевизор · {media.secondTv.name}</p>
          <p className="mt-1 section-title text-ink">{secondTvLine(t)?.value}</p>
          {nowPlaying(media.secondTv) && <p className="mt-1 text-base text-ink">{nowPlaying(media.secondTv)}</p>}
          <Rows rows={playerRows(media.secondTv).filter((row) => row?.[0] !== 'Сейчас')} />
        </div>
      )}

      {media?.error && (
        <p className={`text-sm ${muted} lg:col-span-3`}>
          {media.error === 'unauthorized'
            ? 'Home Assistant не принял токен: что играет на телевизорах и Xbox, сейчас неизвестно.'
            : 'Home Assistant не ответил: что играет на телевизорах и Xbox, сейчас неизвестно.'}
        </p>
      )}

      <div className={card}>
        <p className={`text-sm ${muted}`}>Телефон</p>
        {!p ? (
          <p className={`mt-3 text-sm ${muted}`}>Загружаю…</p>
        ) : !p.configured ? (
          <>
            <p className="mt-1 section-title text-ink">Не настроен</p>
            <p className={`mt-3 text-sm ${muted}`}>Адрес телефона задаёт суперпользователь в форме ниже.</p>
          </>
        ) : !p.reachable ? (
          <>
            <p className="mt-1 section-title text-ink">Не отвечает</p>
            <p className={`mt-3 text-sm ${muted}`}>По адресу {p.address} никто не ответил: телефон вне дома или приложение на нём закрыто.</p>
          </>
        ) : (
          <>
            <p className="mt-1 section-title tabular-nums text-ink">
              {p.battery?.level != null ? `Заряд ${charge(p.battery.level)}` : 'На связи'}
            </p>
            <Rows
              rows={[
                p.battery?.status ? (['Батарея', BATTERY[p.battery.status] ?? p.battery.status] as const) : null,
                p.battery?.plugged ? (['Питание', PLUGGED[p.battery.plugged] ?? p.battery.plugged] as const) : null,
                p.battery?.temperature != null ? (['Температура батареи', degrees(p.battery.temperature, Number.isInteger(p.battery.temperature) ? 0 : 1)] as const) : null,
                p.network?.ssid ? (['Wi-Fi', p.network.ssid] as const) : null,
                p.network?.linkSpeedMbps != null ? (['Скорость соединения', withUnit(p.network.linkSpeedMbps, 'Мбит/с')] as const) : null,
                p.network?.rssi != null ? (['Сигнал Wi-Fi', signal(p.network.rssi)] as const) : null,
              ]}
            />
          </>
        )}
      </div>

      {settings?.canEdit && (
        <AddressForm
          key={`${settings.tvUrl}|${settings.phoneUrl}`}
          settings={settings}
          onSaved={() => {
            loadSettings();
            void tv.refetch();
            void phone.refetch();
          }}
        />
      )}
    </div>
  );
};

export const devicesModule: AppModule = {
  id: 'devices',
  title: 'Устройства',
  icon: Tv,
  Widget: DevicesWidget,
  Screen: DevicesScreen,
};
