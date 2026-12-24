import type {
  AssistantUsage,
  BirdfeederState,
  CameraState,
  ClimateSensor,
  DownloadItem,
  DockerContainer,
  EnergySummary,
  ExchangeRates,
  MediaState,
  PhoneStatus,
  ServicesState,
  SystemStatus,
  TvStatus,
  Weather,
} from '../api/client';

type Level = 'danger' | 'warn' | null;

/** Крупный показатель наверху главной. */
export interface Metric {
  id: string;
  label: string;
  value: string;
  level: Level;
  route: string;
}

/** Мелкий блок главной: тема, главное слово и пояснение. */
export interface Tile {
  id: string;
  label: string;
  value: string;
  /** Несколько значений столбиком — вместо одного `value`. */
  lines?: string[];
  note?: string;
  level?: Level;
  route: string;
}

const NBSP = '\u00a0';
const num = (value: number, digits = 0) =>
  value
    .toLocaleString('ru-RU', {minimumFractionDigits: digits, maximumFractionDigits: digits})
    .replace(/\u00a0/g, '\u202f');
// Минус — настоящий знак, а не дефис.
const degrees = (value: number, digits = 0) =>
  `${value < 0 && Number(value.toFixed(digits)) !== 0 ? '−' : ''}${num(Math.abs(value), digits)}°`;
const rate = (value: number) => num(value, value < 20 ? 2 : 0);

export function xboxSummary(tv: TvStatus | null): string {
  if (!tv || !tv.reachable || !tv.xbox) return 'неизвестно';
  if (tv.xbox.connected) return 'подключён';
  return tv.xbox.present ? 'виден, не подключён' : 'не виден';
}

const level = (value: number, warn: number, danger: number): Level =>
  value >= danger ? 'danger' : value >= warn ? 'warn' : null;

/** Главные числа: климат дома и нагрузка сервера. Пороги те же, что у «Требует внимания». */
export function buildMetrics(data: {status: SystemStatus | null; sensors: ClimateSensor[] | null}): Metric[] {
  const metrics: Metric[] = [];
  const {status, sensors} = data;
  for (const sensor of sensors ?? []) {
    if (sensor.temperature === null) continue;
    metrics.push({
      id: `t-${sensor.id}`,
      label: sensor.name,
      value: degrees(sensor.temperature, 1),
      level: null,
      route: 'climate',
    });
  }
  const air = (sensors ?? []).find((sensor) => sensor.co2 !== null);
  if (air && air.co2 !== null) {
    metrics.push({id: 'co2', label: 'CO₂', value: num(air.co2), level: level(air.co2, 800, 1200), route: 'climate'});
  }
  if (status) {
    const add = (id: string, label: string, value: number | null, unit: string, warn: number, danger: number) => {
      if (value === null) return;
      metrics.push({id, label, value: `${num(value)}${unit}`, level: level(value, warn, danger), route: 'system'});
    };
    add('cpu', 'Процессор', status.cpuLoad, `${NBSP}%`, 85, 95);
    add('temp', 'Нагрев', status.cpuTemp, '°', 65, 75);
    add('memory', 'Память', status.memoryPercent, `${NBSP}%`, 75, 90);
    add('disk', 'Диск', status.diskPercent, `${NBSP}%`, 80, 92);
  }
  return metrics;
}

export interface TilesData {
  containers: DockerContainer[] | null;
  services: ServicesState | null;
  rates: ExchangeRates | null;
  tv: TvStatus | null;
  phone: PhoneStatus | null;
  energy: EnergySummary | null;
  media: MediaState | null;
  birdfeeder: BirdfeederState | null;
  camera: CameraState | null;
  downloads: DownloadItem[] | null;
  assistant: AssistantUsage | null;
}

/** Всё остальное — мелкими блоками. Блок есть всегда, чтобы в раздел можно было попасть и без данных. */
export function buildTiles(data: TilesData): Tile[] {
  const {containers, services, rates, tv, phone, energy, media, birdfeeder, camera, downloads, assistant} = data;
  const tiles: Tile[] = [];

  if (rates && rates.currencies.length > 0) {
    tiles.push({
      id: 'rates',
      label: 'Курсы, ֏',
      value: '',
      lines: rates.currencies.map((currency) => `${currency.code} ${rate(currency.buy)} / ${rate(currency.sell)}`),
      note: 'покупка / продажа',
      route: 'daily',
    });
  } else {
    tiles.push({id: 'rates', label: 'Курсы', value: '—', route: 'daily'});
  }

  if (containers && containers.length > 0) {
    const running = containers.filter((container) => container.status === 'running').length;
    tiles.push({
      id: 'docker',
      label: 'Docker',
      value: `${running} из ${containers.length}`,
      note: running === containers.length ? 'работают все' : `не работают: ${containers.length - running}`,
      level: running === containers.length ? null : 'danger',
      route: 'docker',
    });
  } else {
    tiles.push({id: 'docker', label: 'Docker', value: '—', route: 'docker'});
  }

  if (services?.configured) {
    const watched = services.monitors.filter((monitor) => monitor.status !== 'paused');
    const down = watched.filter((monitor) => monitor.status === 'down');
    tiles.push({
      id: 'services',
      label: 'Сервисы',
      value: `${watched.length - down.length} из ${watched.length}`,
      note: down.length === 0 ? 'отвечают все' : `не отвечает ${down.map((monitor) => monitor.name).join(', ')}`,
      level: down.length === 0 ? null : 'danger',
      route: 'services',
    });
  }

  tiles.push({
    id: 'tv',
    label: 'Телевизор',
    value: !tv ? '—' : !tv.reachable ? 'Не отвечает' : tv.on ? 'Включён' : 'Выключен',
    note: tv?.reachable && tv.on && tv.volume ? (tv.volume.muted ? 'без звука' : `звук ${tv.volume.level} из ${tv.volume.max}`) : undefined,
    route: 'devices',
  });
  const xbox = xboxSummary(tv);
  tiles.push({
    id: 'xbox',
    label: 'Xbox',
    value: xbox.charAt(0).toUpperCase() + xbox.slice(1),
    note: 'со слов телевизора',
    route: 'devices',
  });
  if (phone?.configured) {
    tiles.push({
      id: 'phone',
      label: 'Телефон',
      value: !phone.reachable
        ? 'Не отвечает'
        : phone.battery?.level != null
          ? `${Math.round(phone.battery.level)}${NBSP}%`
          : 'На связи',
      note: phone.reachable ? (phone.network?.ssid ?? undefined) : undefined,
      route: 'devices',
    });
  }

  const track = media?.track ?? media?.lastTrack ?? null;
  tiles.push({
    id: 'media',
    label: media?.track && media.isPlaying ? 'Играет' : track ? 'Играло последним' : 'Медиа',
    value: track ? track.title : !media ? '—' : media.isRunning ? 'Тишина' : 'Плеер не запущен',
    note: track?.artist ?? (media ? `громкость ${media.volume}${NBSP}%` : undefined),
    route: 'media',
  });

  tiles.push({
    id: 'energy',
    label: 'Энергия',
    value: energy && energy.nowWatts !== null ? `${num(energy.nowWatts, 1)}${NBSP}Вт` : '—',
    note: energy
      ? `за месяц ${num(energy.month.cost, energy.month.cost < 10 ? 1 : 0)}${NBSP}${energy.tariff.currency}`
      : undefined,
    route: 'energy',
  });

  tiles.push({
    id: 'birdfeeder',
    label: 'Кормушка',
    value: !birdfeeder ? '—' : !birdfeeder.online ? 'Не на связи' : `${birdfeeder.visitsToday} сегодня`,
    note: birdfeeder?.lastSpecies ? `последней была ${birdfeeder.lastSpecies.toLowerCase()}` : birdfeeder ? 'птиц за день' : undefined,
    route: 'birdfeeder',
  });

  tiles.push({
    id: 'camera',
    label: 'Камера',
    value: !camera ? '—' : camera.isStreaming ? 'Трансляция' : 'Ждёт',
    note: camera?.cameraName,
    route: 'camera',
  });

  const active = downloads?.find((item) => item.status === 'running' || item.status === 'queued');
  const ready = downloads?.filter((item) => item.status === 'done').length ?? 0;
  tiles.push({
    id: 'downloads',
    label: 'Загрузки',
    value: !downloads
      ? '—'
      : active
        ? active.progress !== null
          ? `${Math.round(active.progress)}${NBSP}%`
          : 'Скачиваю…'
        : `${ready} готово`,
    note: active ? (active.title ?? undefined) : undefined,
    route: 'downloads',
  });

  tiles.push({
    id: 'assistant',
    label: 'Помощник',
    value: assistant ? `${num(assistant.month.costUsd, 2)}${NBSP}$` : 'Спросить',
    note: assistant
      ? assistant.remainingUsd !== null
        ? `осталось ${num(assistant.remainingUsd, 2)}${NBSP}$`
        : 'потрачено за месяц'
      : undefined,
    route: 'assistant',
  });

  return tiles;
}

/** Погода одной строкой под крупной температурой. */
export function weatherLine(weather: Weather): string {
  const today = weather.days[0];
  return [
    weather.current.text.toLowerCase(),
    weather.current.feelsLike !== null ? `ощущается как ${degrees(weather.current.feelsLike)}` : null,
    today ? `днём до ${degrees(today.max)}` : null,
  ]
    .filter(Boolean)
    .join(', ');
}

export {degrees};
