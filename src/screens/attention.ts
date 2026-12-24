import type {ClimateSensor, DockerContainer, ServiceMonitor, SystemStatus} from '../api/client';
import {NORMS} from '../utils/norms.ts';
import {containerVerdict, summarizeContainers} from './containers.ts';

/** То, что на сервере или дома сейчас не в порядке. */
export interface AttentionItem {
  id: string;
  /** Раздел, где это можно рассмотреть и исправить. */
  route: string;
  level: 'danger' | 'warn';
  text: string;
  /** То же в двух-трёх словах, со строчной буквы — для заголовка-новости: «на балконе пыль». */
  short: string;
}

const NBSP = '\u00a0';

/** Где это: «в квартире», «на балконе». */
export const ROOM_WHERE: Record<ClimateSensor['id'], string> = {
  apartment: 'в квартире',
  bedroom: 'в спальне',
  balcony: 'на балконе',
};

/** Ниже этой влажности в комнате сухо. Число одно на всё приложение — из src/utils/norms.ts. */
export const DRY_HUMIDITY = NORMS.humidity.lo;

const CONTAINER_TROUBLE: Record<string, {level: AttentionItem['level']; text: string}> = {
  dead: {level: 'danger', text: 'сломался'},
  exited: {level: 'danger', text: 'остановлен'},
  restarting: {level: 'warn', text: 'перезапускается'},
  paused: {level: 'warn', text: 'на паузе'},
  created: {level: 'warn', text: 'создан, но не запущен'},
};

function metric(
  id: string,
  value: number | null,
  warn: number,
  danger: number,
  text: (value: number) => string,
  short: string
): AttentionItem[] {
  if (value === null || value < warn) return [];
  return [{id, route: 'system', level: value >= danger ? 'danger' : 'warn', text: text(value), short}];
}

function airReason(sensor: ClimateSensor): string {
  const reasons: string[] = [];
  if (sensor.co2 !== null && sensor.co2 >= 800) reasons.push(`CO₂ ${sensor.co2}${NBSP}ppm`);
  if (sensor.pm25 !== null && sensor.pm25 >= 15) reasons.push(`PM2.5 ${sensor.pm25}${NBSP}мкг/м³`);
  if (sensor.pm10 !== null && sensor.pm10 >= 45) reasons.push(`PM10 ${sensor.pm10}${NBSP}мкг/м³`);
  return reasons.length > 0 ? ` — ${reasons.join(', ')}` : '';
}

/**
 * Собирает список отклонений из уже загруженных данных.
 * Пороги памяти, диска и температуры те же, что у шкал в разделе «Система».
 * У загрузки процессора порог выше: короткие всплески до 70–80 % — обычное дело.
 * Опасное идёт первым.
 */
export function collectAttention(data: {
  status: SystemStatus | null;
  containers: DockerContainer[] | null;
  sensors: ClimateSensor[] | null;
  services?: ServiceMonitor[] | null;
}): AttentionItem[] {
  const items: AttentionItem[] = [];
  const {status, containers, sensors} = data;

  for (const monitor of data.services ?? []) {
    if (monitor.status === 'down') {
      items.push({id: `service-${monitor.id}`, route: 'services', level: 'danger', text: `Сервис ${monitor.name} не отвечает`, short: `сервис ${monitor.name} не отвечает`});
    }
  }

  if (status) {
    items.push(
      ...metric('cpu-temp', status.cpuTemp, 65, 75, (v) => `Процессор нагрелся до ${v.toFixed(1).replace('.', ',')}${NBSP}°C`, 'процессор перегрет'),
      ...metric('cpu-load', status.cpuLoad, 85, 95, (v) => `Процессор загружен на ${v}${NBSP}%`, 'процессор перегружен'),
      ...metric('memory', status.memoryPercent, 75, 90, (v) => `Память занята на ${v}${NBSP}%`, 'память кончается'),
      ...metric('disk', status.diskPercent, 80, 92, (v) => `Диск заполнен на ${v}${NBSP}%`, 'диск заполняется')
    );
  }

  // Один прилёгший контейнер из многих — предупреждение; авария — когда упала заметная часть или Docker назвал его сломанным.
  const overall = summarizeContainers(containers ?? []).level;
  for (const container of containers ?? []) {
    const verdict = containerVerdict(container);
    // Разовая задача, которая отработала без ошибки, внимания не требует.
    if (verdict === 'finished') continue;
    const trouble = CONTAINER_TROUBLE[container.status];
    if (trouble) {
      items.push({
        id: `container-${container.id}`,
        route: 'docker',
        level: verdict === 'broken' ? 'danger' : verdict === 'failed' ? (overall ?? 'warn') : trouble.level,
        text: `Контейнер ${container.name} ${trouble.text}`,
        short: `контейнер ${container.name} ${trouble.text}`,
      });
    }
  }

  for (const sensor of sensors ?? []) {
    if (sensor.airQuality === 'poor' || sensor.airQuality === 'moderate') {
      items.push({
        id: `air-${sensor.id}`,
        route: 'climate',
        level: sensor.airQuality === 'poor' ? 'danger' : 'warn',
        text: `${sensor.name}: ${sensor.airQuality === 'poor' ? 'плохой воздух' : 'воздух так себе'}${airReason(sensor)}`,
        short: `${ROOM_WHERE[sensor.id] ?? sensor.name} ${
          sensor.co2 !== null && sensor.co2 >= 800 ? 'душно' : sensor.pm25 !== null || sensor.pm10 !== null ? 'пыль' : 'плохой воздух'
        }`,
      });
    }
    // Оценка воздуха с сервера влажность не учитывает, а сухой воздух в комнате — тоже повод что-то сделать.
    if (sensor.id !== 'balcony' && sensor.humidity != null && sensor.humidity < DRY_HUMIDITY) {
      items.push({
        id: `dry-${sensor.id}`,
        route: 'climate',
        level: 'warn',
        text: `${sensor.name}: сухо — влажность ${sensor.humidity}${NBSP}%`,
        short: `${ROOM_WHERE[sensor.id] ?? sensor.name} сухо`,
      });
    }
  }

  return items.sort((a, b) => Number(b.level === 'danger') - Number(a.level === 'danger'));
}
