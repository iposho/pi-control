import type {ClimateSensor, DockerContainer, ServiceMonitor, SystemStatus} from '../api/client';

/** То, что на сервере или дома сейчас не в порядке. */
export interface AttentionItem {
  id: string;
  /** Раздел, где это можно рассмотреть и исправить. */
  route: string;
  level: 'danger' | 'warn';
  text: string;
}

const NBSP = '\u00a0';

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
  text: (value: number) => string
): AttentionItem[] {
  if (value === null || value < warn) return [];
  return [{id, route: 'system', level: value >= danger ? 'danger' : 'warn', text: text(value)}];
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
      items.push({id: `service-${monitor.id}`, route: 'services', level: 'danger', text: `Сервис ${monitor.name} не отвечает`});
    }
  }

  if (status) {
    items.push(
      ...metric('cpu-temp', status.cpuTemp, 65, 75, (v) => `Процессор нагрелся до ${v.toFixed(1)}${NBSP}°C`),
      ...metric('cpu-load', status.cpuLoad, 85, 95, (v) => `Процессор загружен на ${v}${NBSP}%`),
      ...metric('memory', status.memoryPercent, 75, 90, (v) => `Память занята на ${v}${NBSP}%`),
      ...metric('disk', status.diskPercent, 80, 92, (v) => `Диск заполнен на ${v}${NBSP}%`)
    );
  }

  for (const container of containers ?? []) {
    const trouble = CONTAINER_TROUBLE[container.status];
    if (trouble) {
      items.push({
        id: `container-${container.id}`,
        route: 'docker',
        level: trouble.level,
        text: `Контейнер ${container.name} ${trouble.text}`,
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
      });
    }
  }

  return items.sort((a, b) => Number(b.level === 'danger') - Number(a.level === 'danger'));
}
