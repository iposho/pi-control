import {AvantIcon} from '../components/AvantIcon';
import {ThemeToggle} from '../components/ThemeToggle';
import React from 'react';
import {api} from '../api/client';
import {useApp} from '../context/AppContext';
import {useApiQuery} from '../hooks/useApiQuery';
import type {AppModule} from '../types/module';
import {degrees, num, withUnit} from '../utils/format';
import {buildTiles, type Tile, type TilesData} from './digest';
import {SearchBox} from './SearchScreen';

/** Строка под названием раздела: что там сейчас. `bad` — красным, только когда что-то сломано. */
interface Note {
  text: string;
  bad?: boolean;
}

/** Строка раздела — настоящая ссылка с адресом: открывается в новой вкладке, копируется. */
const Row: React.FC<{title: string; note?: string; bad?: boolean; route: string}> = ({title, note, bad, route}) => (
  <li>
    <a href={`#/${route}`} className="more-row flex min-h-[52px] w-full flex-col justify-center py-1.5 text-left">
      <span className="link text-xl leading-tight font-bold">
        <AvantIcon name={route} className="h-7 w-7 shrink-0" />
        {title}
      </span>
      {note && <span className={`mt-0.5 text-sm ${bad ? 'text-danger' : 'text-mute'}`}>{note}</span>}
    </a>
  </li>
);

/** Чем занят раздел. Показывается, пока данные не пришли или их нет: состояние раздела говорит больше. */
const MODULE_NOTES: Record<string, string> = {
  shopping: 'Что купить: добавить и отметить купленное',
  docker: 'Контейнеры: запустить, остановить, посмотреть журнал',
  boards: 'Платы ESP32: на связи ли, сигнал, прошивка',
  services: 'Что из домашних служб отвечает — по данным Uptime Kuma',
  media: 'Что играет и громкость',
  birdfeeder: 'Кто прилетал и когда',
  energy: 'Сколько сервер тратит электричества и денег',
  daily: 'Погода и курсы валют',
  devices: 'Телевизор и телефон: включены ли и что с ними',
  downloads: 'Видео и звук по ссылке',
  assistant: 'Спросить о сервере или поручить задачу',
  camera: 'Снимок и трансляция с камеры',
};

const EMPTY: TilesData = {
  containers: null,
  services: null,
  rates: null,
  tv: null,
  phone: null,
  energy: null,
  media: null,
  birdfeeder: null,
  camera: null,
  downloads: null,
  assistant: null,
};

/** Блок главной по тем же правилам, что и там: пороги и слова не расходятся между экранами. */
const tileOf = (id: string, data: Partial<TilesData>): Tile | undefined =>
  buildTiles({...EMPTY, ...data}).find((tile) => tile.id === id);

const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

// Состояние каждого раздела — отдельной функцией: запрос уходит, только если раздел есть в списке.
// Ключи запросов те же, что на главной, поэтому данные берутся из общей памяти.
const LIVE_NOTES: Record<string, () => Note | null> = {
  docker: () => {
    const {data} = useApiQuery('docker_list', api.docker.list);
    const tile = tileOf('docker', {containers: data});
    if (!data || !tile || tile.value === '—') return null;
    return tile.level ? {text: `работают ${tile.value}`, bad: true} : {text: `работают все ${num(data.length)}`};
  },
  services: () => {
    const {data} = useApiQuery('services', api.services.get);
    const tile = tileOf('services', {services: data});
    if (!tile?.note) return null;
    return {text: tile.note, bad: tile.level === 'danger'};
  },
  media: () => {
    const {data} = useApiQuery('media_state', api.media.getState);
    if (!data) return null;
    if (data.track && data.isPlaying) {
      return {text: `играет: ${[data.track.title, data.track.artist].filter(Boolean).join(' — ')}`};
    }
    return {text: data.isRunning ? 'тишина' : 'плеер не запущен'};
  },
  birdfeeder: () => {
    const {data} = useApiQuery('birdfeeder_state', api.birdfeeder.getState);
    const tile = tileOf('birdfeeder', {birdfeeder: data});
    if (!data || !tile) return null;
    const last = data.lastSpecies ? `, последней была ${data.lastSpecies.toLowerCase()}` : '';
    if (!data.online) return {text: `не на связи${last}`};
    return {text: `${data.visitsToday === 0 ? 'сегодня никого' : lower(tile.value)}${last}`};
  },
  energy: () => {
    const {data} = useApiQuery('energy_summary', api.energy.getSummary);
    const tile = tileOf('energy', {energy: data});
    if (!data || !tile) return null;
    return {text: [tile.value === '—' ? null : tile.value, tile.note].filter(Boolean).join(', ')};
  },
  daily: () => {
    const {data} = useApiQuery('daily_weather', api.daily.getWeather);
    if (!data) return null;
    return {text: [degrees(data.current.temperature), data.current.text.toLowerCase()].filter(Boolean).join(', ')};
  },
  devices: () => {
    const tv = useApiQuery('devices_tv', api.devices.getTv);
    const phone = useApiQuery('devices_phone', api.devices.getPhone);
    const tile = tileOf('tv', {tv: tv.data});
    if (!tv.data || !tile) return null;
    const parts = [`телевизор ${lower(tile.value)}`];
    if (phone.data?.configured) {
      parts.push(
        !phone.data.reachable
          ? 'телефон не отвечает'
          : phone.data.battery?.level != null
            ? `телефон заряжен на ${withUnit(Math.round(phone.data.battery.level), '%')}`
            : 'телефон на связи'
      );
    }
    return {text: parts.join(', ')};
  },
  downloads: () => {
    const {data} = useApiQuery('downloads_list', api.downloads.list);
    const tile = tileOf('downloads', {downloads: data});
    if (!data || !tile) return null;
    if (data.some((item) => item.status === 'running' || item.status === 'queued')) {
      return {text: tile.value.endsWith('%') ? `скачиваю ${tile.value}` : 'скачиваю…'};
    }
    const ready = data.filter((item) => item.status === 'done').length;
    return {text: ready > 0 ? tile.value : 'готовых файлов нет'};
  },
  assistant: () => {
    const {data} = useApiQuery('assistant_usage', api.assistant.getUsage);
    const tile = tileOf('assistant', {assistant: data});
    if (!data || !tile) return null;
    return {text: `за месяц ${tile.value}`};
  },
  camera: () => {
    const {data} = useApiQuery('camera_state', api.camera.getState);
    if (!data) return null;
    return {text: data.isStreaming ? 'идёт трансляция' : 'ждёт'};
  },
};

const noNote = (): Note | null => null;

/** Раздел со своим состоянием. Набор запросов у строки не меняется: она привязана к разделу ключом. */
const ModuleRow: React.FC<{mod: AppModule}> = ({mod}) => {
  const useNote = LIVE_NOTES[mod.id] ?? noNote;
  const live = useNote();
  return <Row title={mod.title} note={live?.text ?? MODULE_NOTES[mod.id]} bad={live?.bad} route={mod.id} />;
};

export const MoreScreen: React.FC<{overflowModules: AppModule[]}> = ({overflowModules}) => {
  return (
    <div className="space-y-8">
      <SearchBox />
      {overflowModules.length > 0 && (
        <ul className="surface-card">
          {overflowModules.map((mod) => (
            <ModuleRow key={mod.id} mod={mod} />
          ))}
        </ul>
      )}

      <ul className="surface-card">
        <Row
          title="Журнал"
          note="Что делали с сервером и о чём он сообщал"
          route="log"
        />
        <Row
          title="Настройки"
          note="Тема, обновление данных, уведомления"
          route="settings"
        />
        <Row
          title="Справка"
          note="Что умеет каждый раздел и где что настраивается"
          route="help"
        />
      </ul>

      {/* На телефоне бокового меню нет — переключатель темы живёт здесь. */}
      <ThemeToggle className="lg:hidden" />
    </div>
  );
};
