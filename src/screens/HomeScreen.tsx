import React, {useEffect, useState} from 'react';
import {RefreshCw} from 'lucide-react';
import {api, formatTimeShort, formatUptime} from '../api/client';
import {useApp} from '../context/AppContext';
import {useApiQuery} from '../hooks/useApiQuery';
import {markReleasesSeen, unseenReleases, type Release} from '../version';
import {collectAttention} from './attention';
import {buildMetrics, buildTiles, degrees, weatherLine} from './digest';

/** Строка «что нового»: появляется один раз после обновления приложения. */
const WhatsNew: React.FC = () => {
  const {navigateTo} = useApp();
  const [release, setRelease] = useState<Release | null>(() => unseenReleases()[0] ?? null);
  if (!release) return null;

  const dismiss = () => {
    markReleasesSeen();
    setRelease(null);
  };

  return (
    <p className="max-w-2xl bg-accent px-3.5 py-3 text-sm text-on-accent">
      <b>Приложение обновилось до версии {release.version}.</b> {release.summary}{' '}
      <button
        type="button"
        onClick={() => {
          dismiss();
          navigateTo('settings');
        }}
        className="min-h-[32px] underline decoration-current/40 underline-offset-4"
      >
        Что изменилось
      </button>
      {' · '}
      <button
        type="button"
        onClick={dismiss}
        className="min-h-[32px] underline decoration-current/40 decoration-dashed underline-offset-4"
      >
        Скрыть
      </button>
    </p>
  );
};

/** Часы: идут сами, пока главная открыта. */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 5_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

const LEVEL_CLASS = {danger: 'text-danger', warn: 'text-warn'} as const;

export const HomeScreen: React.FC = () => {
  const {isOnline, lastUpdatedAt, navigateTo, triggerGlobalRefresh} = useApp();
  const now = useNow();
  // Те же запросы, что у разделов: данные берутся из общей памяти, лишней нагрузки нет.
  const statusQuery = useApiQuery('system_status', api.system.getStatus);
  const dockerQuery = useApiQuery('docker_list', api.docker.list);
  const sensorsQuery = useApiQuery('climate_sensors', api.climate.getSensors);
  const servicesQuery = useApiQuery('services', api.services.get);
  const weatherQuery = useApiQuery('daily_weather', api.daily.getWeather);
  const ratesQuery = useApiQuery('daily_rates', api.daily.getRates);
  const tvQuery = useApiQuery('devices_tv', api.devices.getTv);
  const phoneQuery = useApiQuery('devices_phone', api.devices.getPhone);
  const energyQuery = useApiQuery('energy_summary', api.energy.getSummary);
  const mediaQuery = useApiQuery('media_state', api.media.getState);
  const birdfeederQuery = useApiQuery('birdfeeder_state', api.birdfeeder.getState);
  const cameraQuery = useApiQuery('camera_state', api.camera.getState);
  const downloadsQuery = useApiQuery('downloads_list', api.downloads.list);
  const assistantQuery = useApiQuery('assistant_usage', api.assistant.getUsage);

  const metrics = buildMetrics({status: statusQuery.data, sensors: sensorsQuery.data});
  const tiles = buildTiles({
    containers: dockerQuery.data,
    services: servicesQuery.data,
    rates: ratesQuery.data,
    tv: tvQuery.data,
    phone: phoneQuery.data,
    energy: energyQuery.data,
    media: mediaQuery.data,
    birdfeeder: birdfeederQuery.data,
    camera: cameraQuery.data,
    downloads: downloadsQuery.data,
    assistant: assistantQuery.data,
  });
  const attention = collectAttention({
    status: statusQuery.data,
    containers: dockerQuery.data,
    sensors: sensorsQuery.data,
    services: servicesQuery.data?.monitors,
  });
  const weather = weatherQuery.data;
  const updatedLabel = formatTimeShort(lastUpdatedAt ?? statusQuery.updatedAt);

  return (
    <div className="space-y-8">
      <WhatsNew />

      {/* Главное крупно: который час и что на улице. */}
      <section aria-label="Сейчас" className="grid max-w-3xl grid-cols-2 gap-x-6">
        <div>
          <p className="text-sm text-mute">
            {now.toLocaleDateString('ru-RU', {weekday: 'long', day: 'numeric', month: 'long'})}
          </p>
          <p className="figure mt-1 text-[4rem] text-ink">
            {now.toLocaleTimeString('ru-RU', {hour: '2-digit', minute: '2-digit'})}
          </p>
        </div>
        <button type="button" onClick={() => navigateTo('daily')} className="text-left">
          <p className="text-sm text-mute">{weather ? weather.place.name : 'Погода'}</p>
          <p className="figure mt-1 text-[4rem] text-ink">
            {weather ? degrees(weather.current.temperature) : '—'}
          </p>
        </button>
        {weather && <p className="col-span-2 mt-3 text-base text-ink">На улице {weatherLine(weather)}.</p>}
      </section>

      {/* Главные числа дома и сервера. */}
      {metrics.length > 0 && (
        <section aria-label="Показатели" className="grid max-w-3xl grid-cols-4 gap-x-3 gap-y-5 border-t border-ink pt-3">
          {metrics.map((metric) => (
            <button key={metric.id} type="button" onClick={() => navigateTo(metric.route)} className="min-w-0 text-left">
              <span className="block truncate text-xs text-mute">{metric.label}</span>
              <span
                className={`mt-0.5 block text-[1.55rem] leading-tight font-bold tracking-tight whitespace-nowrap tabular-nums ${metric.level ? LEVEL_CLASS[metric.level] : 'text-ink'}`}
              >
                {metric.value}
              </span>
            </button>
          ))}
        </section>
      )}

      {/* Что не в порядке — только когда есть что сказать. */}
      {!isOnline ? (
        <p className="max-w-3xl text-base">
          <b className="bg-accent px-1 text-on-accent">Нет соединения.</b> Показываю то, что успело загрузиться.
        </p>
      ) : (
        attention.length > 0 && (
          <section aria-label="Требует внимания" className="max-w-3xl">
            <ul className="border-t border-ink">
              {attention.map((item) => (
                <li key={item.id} className="border-b border-rule">
                  <button
                    type="button"
                    onClick={() => navigateTo(item.route)}
                    className="flex min-h-[44px] w-full items-baseline gap-2.5 py-2 text-left text-base"
                  >
                    <span
                      aria-hidden="true"
                      className={`w-3 shrink-0 font-bold ${item.level === 'danger' ? 'text-danger' : 'text-warn'}`}
                    >
                      {item.level === 'danger' ? '!' : '·'}
                    </span>
                    <span className={item.level === 'danger' ? 'font-bold text-danger' : 'text-ink'}>
                      {item.text}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )
      )}

      {/* Остальное — мелкими блоками. */}
      <section aria-label="Разделы" className="grid max-w-3xl grid-cols-2 items-start gap-x-6 gap-y-5 md:grid-cols-3 lg:grid-cols-4">
        {tiles.map((tile) => (
          <button
            key={tile.id}
            type="button"
            onClick={() => navigateTo(tile.route)}
            className="home-tile min-w-0 border-t border-rule pt-2 text-left"
          >
            <span className="block text-xs text-mute">{tile.label}</span>
            {tile.lines ? (
              tile.lines.map((line) => (
                <span key={line} className="block text-sm font-bold whitespace-nowrap tabular-nums text-ink">
                  {line}
                </span>
              ))
            ) : (
              <span
                className={`block truncate text-base font-bold tabular-nums ${tile.level ? LEVEL_CLASS[tile.level] : 'text-ink'}`}
              >
                {tile.value}
              </span>
            )}
            {tile.note && <span className="block truncate text-xs text-mute">{tile.note}</span>}
          </button>
        ))}
      </section>

      <p className="text-sm text-mute">
        {statusQuery.data && <>Сервер работает {formatUptime(statusQuery.data.uptimeSeconds)}. </>}
        Данные на&nbsp;{updatedLabel}.{' '}
        <button
          type="button"
          onClick={triggerGlobalRefresh}
          className="link-action inline-flex min-h-[32px] items-center gap-1.5 whitespace-nowrap"
        >
          <RefreshCw className={`h-4 w-4 ${statusQuery.isRefreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
          Обновить
        </button>
      </p>
    </div>
  );
};
