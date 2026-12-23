import React, {useEffect, useState} from 'react';
import {Tv} from 'lucide-react';
import {api, type DevicesSettings, type PhoneStatus, type TvStatus} from '../../api/client';
import {ErrorState, ScreenSkeleton, WidgetSkeleton} from '../../components/States';
import {useApp} from '../../context/AppContext';
import {useApiQuery} from '../../hooks/useApiQuery';
import type {AppModule} from '../../types/module';

const NBSP = '\u00a0';
const card = 'surface-card animate-card-enter rounded-[22px] p-5 sm:p-6';
const heading = 'text-base font-semibold text-slate-900 dark:text-[#EEF2F6]';
const muted = 'text-slate-500 dark:text-slate-400';
const field =
  'mt-1 min-h-[44px] w-full rounded-[12px] border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#0D9488] dark:border-white/[0.1] dark:bg-[#151B26] dark:text-[#EEF2F6]';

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

function uptime(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  return days > 0 ? `${days}${NBSP}д ${hours}${NBSP}ч` : `${hours}${NBSP}ч ${Math.floor((seconds % 3600) / 60)}${NBSP}мин`;
}

function tvSummary(tv: TvStatus): string {
  if (!tv.reachable) return 'не отвечает';
  return tv.on ? 'включён' : 'выключен';
}

function phoneSummary(phone: PhoneStatus): string {
  if (!phone.configured) return 'адрес не задан';
  if (!phone.reachable) return 'не отвечает';
  return phone.battery?.level != null ? `${Math.round(phone.battery.level)}${NBSP}%` : 'на связи';
}

const Rows: React.FC<{rows: (readonly [string, string] | null)[]}> = ({rows}) => (
  <dl className="mt-3 divide-y divide-slate-100 text-sm dark:divide-white/[0.06]">
    {rows.filter((row) => row !== null).map(([label, value]) => (
      <div key={label} className="flex items-baseline justify-between gap-4 py-2.5">
        <dt className={muted}>{label}</dt>
        <dd className="text-right font-medium tabular-nums text-slate-900 dark:text-[#EEF2F6]">{value}</dd>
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
    <div className="surface-card animate-card-enter flex h-full flex-col justify-between gap-3.5 rounded-[22px] p-5 transition-transform active:scale-[0.99]">
      <div className="flex items-center gap-2.5">
        <div className="flex h-9 w-9 items-center justify-center rounded-[12px] bg-[#0D9488]/10 text-[#0D9488] dark:bg-[#14B8A6]/12 dark:text-[#2DD4BF]">
          <Tv className="h-[18px] w-[18px]" />
        </div>
        <span className="text-sm font-semibold text-slate-900 dark:text-[#EEF2F6]">Устройства</span>
      </div>
      <div>
        <p className="text-2xl font-semibold text-slate-900 dark:text-[#EEF2F6]">Телевизор {tvSummary(tv.data)}</p>
        {phone.data && <p className={`mt-0.5 text-xs ${muted}`}>телефон: {phoneSummary(phone.data)}</p>}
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
      <button type="submit" disabled={busy} className="mt-4 min-h-[44px] rounded-[12px] bg-[#0D9488] px-4 text-sm font-medium text-white disabled:opacity-50 dark:bg-[#14B8A6] dark:text-[#071513]">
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
  const p = phone.data;
  const active = t.inputs.filter((input) => input.state !== 'disconnected');

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className={card}>
        <p className={`text-xs tracking-wide uppercase ${muted}`}>Телевизор{t.model ? ` · ${t.model}` : ''}</p>
        <p className="mt-1 text-[40px] leading-none font-semibold tracking-tight text-slate-900 dark:text-[#EEF2F6]">
          {t.reachable ? (t.on ? 'Включён' : 'Выключен') : 'Не отвечает'}
        </p>
        {!t.reachable ? (
          <p className={`mt-3 text-sm ${muted}`}>
            Телевизор не найден в домашней сети{t.address ? ` (последний адрес — ${t.address})` : ''}. Он
            отвечает, только когда подключён к сети; поиск повторяется раз в минуту.
          </p>
        ) : (
          <>
            <Rows
              rows={[
                t.on ? (['Экран', t.homeScreen ? 'главный экран' : 'приложение или вход'] as const) : null,
                t.volume ? (['Звук', t.volume.muted ? 'выключен' : `${t.volume.level} из ${t.volume.max}`] as const) : null,
                t.xbox ? (['Xbox', t.xbox.connected ? 'подключён' : t.xbox.present ? 'виден, не подключён' : 'не виден'] as const) : null,
                t.memory ? (['Память свободна', `${t.memory.availableMb} из ${t.memory.totalMb}${NBSP}МБ`] as const) : null,
                t.storageFreeMb !== null ? (['Накопитель свободен', `${t.storageFreeMb}${NBSP}МБ`] as const) : null,
                t.wifiRssi !== null ? (['Сигнал Wi-Fi', `${t.wifiRssi}${NBSP}дБм`] as const) : null,
                t.uptimeSeconds !== null ? (['Работает без перезагрузки', uptime(t.uptimeSeconds)] as const) : null,
                t.android ? (['Android', t.android] as const) : null,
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
        <p className={`text-xs tracking-wide uppercase ${muted}`}>Телефон</p>
        {!p ? (
          <p className={`mt-3 text-sm ${muted}`}>Загружаю…</p>
        ) : !p.configured ? (
          <>
            <p className="mt-1 text-[40px] leading-none font-semibold tracking-tight text-slate-900 dark:text-[#EEF2F6]">Не настроен</p>
            <p className={`mt-3 text-sm ${muted}`}>Адрес телефона задаёт суперпользователь в форме ниже.</p>
          </>
        ) : !p.reachable ? (
          <>
            <p className="mt-1 text-[40px] leading-none font-semibold tracking-tight text-slate-900 dark:text-[#EEF2F6]">Не отвечает</p>
            <p className={`mt-3 text-sm ${muted}`}>По адресу {p.address} никто не ответил: телефон вне дома или приложение на нём закрыто.</p>
          </>
        ) : (
          <>
            <p className="mt-1 text-[40px] leading-none font-semibold tracking-tight tabular-nums text-slate-900 dark:text-[#EEF2F6]">
              {p.battery?.level != null ? `${Math.round(p.battery.level)}${NBSP}%` : 'На связи'}
            </p>
            <Rows
              rows={[
                p.battery?.status ? (['Батарея', BATTERY[p.battery.status] ?? p.battery.status] as const) : null,
                p.battery?.plugged ? (['Питание', PLUGGED[p.battery.plugged] ?? p.battery.plugged] as const) : null,
                p.battery?.temperature != null ? (['Температура батареи', `${p.battery.temperature}${NBSP}°C`] as const) : null,
                p.network?.ssid ? (['Wi-Fi', p.network.ssid] as const) : null,
                p.network?.linkSpeedMbps != null ? (['Скорость соединения', `${p.network.linkSpeedMbps}${NBSP}Мбит/с`] as const) : null,
                p.network?.rssi != null ? (['Сигнал Wi-Fi', `${p.network.rssi}${NBSP}дБм`] as const) : null,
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
