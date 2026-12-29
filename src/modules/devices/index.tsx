import React, {useEffect, useState} from 'react';
import {Tv} from 'lucide-react';
import {api, type DeviceId, type DevicesSettings, type PhoneStatus, type TvStatus} from '../../api/client';
import {ErrorState, ScreenSkeleton, WidgetSkeleton} from '../../components/States';
import {useApp} from '../../context/AppContext';
import {useApiQuery} from '../../hooks/useApiQuery';
import {xboxSummary} from '../../screens/digest';
import {nowPlaying, playerState, secondTvLine, tvLine, xboxLine} from './media';
import {formatDateTime, type MediaPlayer} from '../../api/client';
import type {AppModule} from '../../types/module';
import {KettleCard} from './Kettle';
import {DeviceStatsCard} from './Stats';
import {VoiceStatsCard} from './VoiceStats';
import {degrees, durationWords, formatBytes, num, withUnit} from '../../utils/format';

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

/** Строки «подпись — значение» внутри карточки: на широком экране в две колонки, без линеек. */
const Rows: React.FC<{rows: (readonly [string, string] | null)[]}> = ({rows}) => (
  <dl className="grid grid-cols-1 gap-x-12 text-sm sm:grid-cols-2">
    {rows.filter((row) => row !== null).map(([label, value]) => (
      <div key={label} className="flex items-baseline justify-between gap-4 py-2">
        <dt className={`shrink-0 ${muted}`}>{label}</dt>
        <dd className="min-w-0 break-words text-right tabular-nums text-ink">{value}</dd>
      </div>
    ))}
  </dl>
);

/** Названия по умолчанию: ими устройство зовётся, пока его не переименовали. */
const DEFAULT_NAMES: Record<DeviceId, string> = {
  tv: 'Телевизор',
  xbox: 'Xbox',
  secondTv: 'Второй телевизор',
  phone: 'Телефон',
};

interface AddressField {
  key: 'tvUrl' | 'phoneUrl';
  placeholder: string;
  hint: string;
}

/**
 * Карточка устройства во всю ширину: название, состояние и под ними подробности в две колонки.
 * Суперпользователь здесь же переименовывает устройство, меняет его адрес и убирает с экрана.
 */
const DeviceCard: React.FC<{
  id: DeviceId;
  /** Модель или имя из Home Assistant — уточнение после названия. */
  model?: string | null;
  status: React.ReactNode;
  /** Что сейчас на экране устройства; строка под состоянием. */
  now?: string | null;
  settings: DevicesSettings | null;
  address?: AddressField;
  onChanged: () => void;
  children?: React.ReactNode;
}> = ({id, model, status, now, settings, address, onChanged, children}) => {
  const {showToast} = useApp();
  const title = settings?.names[id] ?? DEFAULT_NAMES[id];
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);

  const open = () => {
    setName(settings?.names[id] ?? '');
    setUrl(address && settings ? settings[address.key] : '');
    setEditing(true);
  };

  const send = (patch: Parameters<typeof api.devices.saveSettings>[0], done: string) => {
    setBusy(true);
    api.devices
      .saveSettings(patch)
      .then(() => {
        showToast({title: done, variant: 'success'});
        setEditing(false);
        onChanged();
      })
      .catch((err: unknown) =>
        showToast({title: 'Не сохранилось', description: err instanceof Error ? err.message : undefined, variant: 'error'})
      )
      .finally(() => setBusy(false));
  };

  return (
    <article className="surface-card device-card">
      <h2 className={`text-sm ${muted}`}>
        {title}
        {model && model !== title ? ` · ${model}` : ''}
      </h2>
      <p className="mt-1 section-title tabular-nums text-ink">{status}</p>
      {now && <p className="mt-1 text-base text-ink">{now}</p>}
      {children && <div className="mt-3 min-w-0">{children}</div>}

      {settings?.canEdit && !editing && (
        <p className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-sm">
          <button type="button" onClick={open} className="link-action min-h-[44px] sm:min-h-0">
            Переименовать{address ? ' или сменить адрес' : ''}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              send(
                {hidden: [...settings.hidden, id]},
                `${title}: убрано с экрана. Вернуть можно внизу страницы`
              )
            }
            className="link-action min-h-[44px] sm:min-h-0"
          >
            Убрать с экрана
          </button>
        </p>
      )}

      {settings?.canEdit && editing && (
        <form
          className="mt-5 grid max-w-3xl grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            send(
              {names: {[id]: name.trim()}, ...(address ? {[address.key]: url.trim()} : {})},
              'Сохранено'
            );
          }}
        >
          <label className={`block text-xs ${muted}`}>
            Название
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={DEFAULT_NAMES[id]}
              maxLength={40}
              autoFocus
              className={field}
            />
          </label>
          {address && (
            <label className={`block text-xs ${muted}`}>
              Адрес
              <input
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder={address.placeholder}
                inputMode="url"
                className={field}
              />
            </label>
          )}
          <p className={`text-xs ${muted} sm:col-span-2`}>
            Пустое название — «{DEFAULT_NAMES[id]}».{address ? ` ${address.hint}` : ''}
          </p>
          <p className="flex flex-wrap items-center gap-x-5 gap-y-2 sm:col-span-2">
            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] rounded-ui bg-accent px-4 text-sm font-medium text-on-accent disabled:opacity-50"
            >
              Сохранить
            </button>
            <button type="button" onClick={() => setEditing(false)} className="link-action min-h-[44px] text-sm">
              Не менять
            </button>
          </p>
        </form>
      )}
    </article>
  );
};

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
  const hidden = new Set<DeviceId>(settings?.hidden ?? []);
  const nameOf = (id: DeviceId) => settings?.names[id] ?? DEFAULT_NAMES[id];
  /** Название внутри фразы: обычное слово со строчной, своё название и Xbox — как написаны. */
  const inPhrase = (id: DeviceId, first: boolean) =>
    settings?.names[id] ?? (first || id === 'xbox' ? DEFAULT_NAMES[id] : DEFAULT_NAMES[id].toLowerCase());
  const changed = () => {
    loadSettings();
    void tv.refetch();
    void phone.refetch();
  };
  const cardProps = {settings, onChanged: changed};

  // Вывод одной фразой — раньше подробностей: «Телевизор выключен, телефон на связи.»
  const parts = [
    !hidden.has('tv') ? `${inPhrase('tv', true)} ${tvSummary(t)}` : null,
    !hidden.has('xbox') && xboxLine(t).value !== 'Неизвестно' ? `${inPhrase('xbox', hidden.has('tv'))} ${xboxSummary(t)}` : null,
    !hidden.has('phone') && p?.configured ? `${inPhrase('phone', false)} ${p.reachable ? 'на связи' : 'не отвечает'}` : null,
  ].filter((part): part is string => part !== null);
  const joined = parts.join(', ');
  const summary = joined ? joined[0].toUpperCase() + joined.slice(1) : '';

  return (
    <div className="grid grid-cols-1 gap-y-6">
      {summary && <p className="max-w-2xl text-xl leading-snug font-bold text-ink">{summary}.</p>}
      <KettleCard />

      {!hidden.has('tv') && (
        <DeviceCard
          id="tv"
          model={t.model}
          status={tvLine(t).value}
          now={t.on ? nowPlaying(media?.tv) : null}
          address={{
            key: 'tvUrl',
            placeholder: settings?.tvFound || 'http://192.168.1.13:8765',
            hint: `Пустой адрес — сервер сам ищет телевизор в домашней сети${settings?.tvFound ? `; сейчас найден ${settings.tvFound}` : ''}.`,
          }}
          {...cardProps}
        >
          {!t.reachable ? (
            <>
              {media?.tv && t.source === 'home_assistant' && <Rows rows={playerRows(media.tv)} />}
              <p className={`text-sm ${muted}`}>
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
                <p className={`mt-2 text-xs leading-relaxed ${muted}`}>
                  Входы: {active.map((input) => `${input.label} — ${INPUT_STATE[input.state] ?? input.state}`).join(', ')}.
                </p>
              )}
            </>
          )}
        </DeviceCard>
      )}

      {!hidden.has('xbox') && (
        <DeviceCard
          id="xbox"
          model={media?.xbox?.name}
          status={xboxLine(t).value}
          now={media?.xbox && media.xbox.power !== 'unknown' ? xboxLine(t).note : null}
          {...cardProps}
        >
          {media?.xbox && media.xbox.power !== 'unknown' ? (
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
          ) : (
            <p className={`max-w-2xl text-sm ${muted}`}>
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
        </DeviceCard>
      )}

      {media?.secondTv && !hidden.has('secondTv') && (
        <DeviceCard
          id="secondTv"
          model={media.secondTv.name}
          status={secondTvLine(t)?.value}
          now={nowPlaying(media.secondTv)}
          {...cardProps}
        >
          <Rows rows={playerRows(media.secondTv).filter((row) => row?.[0] !== 'Сейчас')} />
        </DeviceCard>
      )}

      {media?.error && (
        <p className={`text-sm ${muted}`}>
          {media.error === 'unauthorized'
            ? 'Home Assistant не принял токен: что играет на телевизорах и Xbox, сейчас неизвестно.'
            : 'Home Assistant не ответил: что играет на телевизорах и Xbox, сейчас неизвестно.'}
        </p>
      )}

      {!hidden.has('phone') && (
        <DeviceCard
          id="phone"
          status={
            !p
              ? 'Загружаю…'
              : !p.configured
                ? 'Не настроен'
                : !p.reachable
                  ? 'Не отвечает'
                  : p.battery?.level != null
                    ? `Заряд ${charge(p.battery.level)}`
                    : 'На связи'
          }
          address={{
            key: 'phoneUrl',
            placeholder: 'http://192.168.1.20:8091',
            hint: 'Адрес телефона в домашней сети и порт приложения, которое отдаёт его состояние.',
          }}
          {...cardProps}
        >
          {!p ? null : !p.configured ? (
            <p className={`text-sm ${muted}`}>
              {settings?.canEdit ? 'Задайте адрес телефона: «Переименовать или сменить адрес» ниже.' : 'Адрес телефона задаёт суперпользователь.'}
            </p>
          ) : !p.reachable ? (
            <p className={`text-sm ${muted}`}>По адресу {p.address} никто не ответил: телефон вне дома или приложение на нём закрыто.</p>
          ) : (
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
          )}
        </DeviceCard>
      )}

      <DeviceStatsCard />
      <VoiceStatsCard />

      {/* Убранное не пропадает: суперпользователь возвращает устройство одним нажатием. */}
      {settings?.canEdit && settings.hidden.length > 0 && (
        <p className="text-sm text-ink">
          Убрано с экрана:{' '}
          {settings.hidden.map((id, index) => (
            <React.Fragment key={id}>
              {index > 0 && ', '}
              <button
                type="button"
                className="link-action"
                onClick={() =>
                  void api.devices
                    .saveSettings({hidden: settings.hidden.filter((other) => other !== id)})
                    .then(changed)
                    .catch(() => {})
                }
              >
                вернуть «{nameOf(id)}»
              </button>
            </React.Fragment>
          ))}
          .
        </p>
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
