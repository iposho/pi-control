/**
 * Слой данных Pi Control.
 * Сигнатуры и структуры данных приведены к реальному ответу сервера `/api/v1/<module>/...`.
 * `system.getStatus()`, разделы `docker` (чтение), `climate`, `camera` и `media` ходят на настоящий сервер;
 * история нагрузки и действия раздела «Система» пока отдают
 * подставные данные с имитацией сетевой задержки и дрейфа.
 */

import {ApiError} from './errors';
import type {ApiErrorCode} from './errors';
import {request} from './http';

export {ApiError} from './errors';
export type {ApiErrorCode} from './errors';

export interface SystemStatus {
  online: boolean;
  hostname: string;
  cpuLoad: number | null; // %
  cpuTemp: number | null; // °C
  memoryUsedGb: number | null;
  memoryTotalGb: number | null;
  memoryPercent: number | null;
  diskUsedGb: number | null;
  diskTotalGb: number | null;
  diskPercent: number | null;
  uptimeSeconds: number | null;
  ipAddress: string;
  kernelVersion: string;
  appVersion: string;
  appUptimeSeconds: number;
  updatedAt: string;
}

export interface SystemHistoryPoint {
  time: string;
  cpu: number | null;
  temp: number | null;
}

export type AirQualityLevel = 'good' | 'moderate' | 'poor';

export interface ClimateSensor {
  id: 'apartment' | 'bedroom' | 'balcony';
  name: string;
  temperature: number | null; // °C
  humidity: number | null; // %
  pressure: number | null; // мм рт. ст.
  co2: number | null; // ppm
  pm25: number | null; // мкг/м³
  pm10: number | null; // мкг/м³
  airQuality: AirQualityLevel | null;
  airQualityLabel: string | null;
  updatedAt: string;
}

export interface ClimateHistoryPoint {
  time: string;
  temperature: number | null;
  humidity: number | null;
  pressure: number | null;
  co2: number | null;
  pm25: number | null;
  pm10: number | null;
}

export interface CameraState {
  cameraName: string;
  snapshotUrl: string | null;
  capturedAt: string | null;
  resolution: string;
  isStreaming: boolean;
  snapshotIntervalSec: number;
}

export type ContainerStatus =
  | 'running'
  | 'exited'
  | 'paused'
  | 'restarting'
  | 'created'
  | 'dead';

export interface DockerContainer {
  id: string;
  name: string;
  image: string;
  status: ContainerStatus;
  statusText: string;
  cpuPercent: number | null;
  memoryMb: number | null;
  ports: string;
}

export interface MediaTrack {
  title: string;
  artist: string | null;
  album: string | null;
  coverUrl: string | null;
}

export interface MediaState {
  isRunning: boolean;
  isPlaying: boolean;
  volume: number; // 0..100
  muted: boolean;
  track: MediaTrack | null;
}

export interface ActionResult {
  ok: boolean;
  message: string;
}

export type JobStatus = 'queued' | 'running' | 'done' | 'failed';

export interface JobInfo {
  id: string;
  status: JobStatus;
  message: string;
  startedAt: string;
  finishedAt: string | null;
}

export interface DebugConfig {
  forcedError: Exclude<ApiErrorCode, 'OFFLINE'> | null;
  nullCpuTemp: boolean;
  emptySystemHistory: boolean;
  emptyCameraSnapshot: boolean;
  nullMediaTrack: boolean;
}

// --- Внутреннее состояние имитации сервера ---

const debugConfig: DebugConfig = {
  forcedError: null,
  nullCpuTemp: true, // намеренно null по умолчанию, чтобы было видно состояние отсутствующего датчика
  emptySystemHistory: false,
  emptyCameraSnapshot: false,
  nullMediaTrack: false,
};

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function drift(val: number, delta: number, min: number, max: number, decimals = 1): number {
  const next = clamp(val + (Math.random() * 2 - 1) * delta, min, max);
  const factor = Math.pow(10, decimals);
  return Math.round(next * factor) / factor;
}

function formatHHMM(date: Date): string {
  return date.toLocaleTimeString('ru-RU', {hour: '2-digit', minute: '2-digit'});
}

function evaluateAirQuality(
  co2: number | null,
  pm25: number | null
): {level: AirQualityLevel; label: string} | null {
  if (co2 === null && pm25 === null) {
    return null;
  }
  const co2Poor = co2 !== null && co2 >= 1100;
  const pmPoor = pm25 !== null && pm25 >= 35;
  if (co2Poor || pmPoor) {
    return {level: 'poor', label: 'Плохое'};
  }
  const co2Mod = co2 !== null && co2 >= 800;
  const pmMod = pm25 !== null && pm25 >= 15;
  if (co2Mod || pmMod) {
    return {level: 'moderate', label: 'Умеренное'};
  }
  return {level: 'good', label: 'Отличное'};
}

/** Отладочная ошибка из раздела «Отладка» в настройках. */
function throwForcedDebugError(): void {
  switch (debugConfig.forcedError) {
    case 'UNAUTHORIZED':
      throw new ApiError('Требуется повторная авторизация', 'UNAUTHORIZED');
    case 'FORBIDDEN':
      throw new ApiError('У текущего токена нет прав на эту операцию', 'FORBIDDEN');
    case 'SERVER':
      throw new ApiError('Внутренняя ошибка сервера (500)', 'SERVER');
    case 'NETWORK':
      throw new ApiError('Сервер не ответил вовремя', 'NETWORK');
  }
}

// Имитация сетевого запроса (300–780 мс) + проверка офлайна и отладочных ошибок
async function simulateRequest<T>(
  _endpoint: string,
  handler: () => T,
  options?: {minDelay?: number; maxDelay?: number}
): Promise<T> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new ApiError(
      'Нет подключения к сети. Показаны последние сохранённые данные.',
      'OFFLINE'
    );
  }
  const minDelay = options?.minDelay ?? 300;
  const maxDelay = options?.maxDelay ?? 760;
  const delay = Math.floor(minDelay + Math.random() * (maxDelay - minDelay));
  await new Promise((resolve) => setTimeout(resolve, delay));

  throwForcedDebugError();

  return handler();
}

// --- Подставное состояние сервера ---

const serverState = {
  cpuLoad: 28,
  cpuTemp: 51.4,
  memoryUsedGb: 3.1,
  memoryTotalGb: 8.0,
  diskUsedGb: 46.8,
  diskTotalGb: 128.0,
  uptimeSeconds: 14 * 86400 + 7 * 3600 + 23 * 60,
  appVersion: '1.4.2',
  appUptimeSeconds: 4 * 86400 + 11 * 3600 + 18 * 60,
  lastTickMs: Date.now(),

  sensors: [
    {
      id: 'apartment' as const,
      name: 'Квартира',
      temperature: 22.8 as number | null,
      humidity: 46 as number | null,
      pressure: 1014 as number | null,
      co2: 640 as number | null,
      pm25: null as number | null,
      pm10: null as number | null,
    },
    {
      id: 'balcony' as const,
      name: 'Балкон',
      temperature: 9.4 as number | null,
      humidity: 68 as number | null,
      pressure: 1013 as number | null,
      co2: null as number | null,
      pm25: 16.5 as number | null,
      pm10: 28.4 as number | null,
    },
    {
      id: 'bedroom' as const,
      name: 'Спальня',
      temperature: 21.3 as number | null,
      humidity: 49 as number | null,
      pressure: null as number | null,
      co2: null as number | null,
      pm25: null as number | null,
      pm10: null as number | null,
    },
  ],

};

// --- Хранилище долгих задач (jobs) ---

interface InternalJob {
  id: string;
  kind: 'reboot' | 'update' | 'clean';
  startedMs: number;
  startedAt: string;
  applied: boolean;
  finalMessage: string;
  finishedAt: string | null;
}

const activeJobs = new Map<string, InternalJob>();

function createJob(kind: InternalJob['kind']): {jobId: string} {
  const id = `job-${kind}-${Date.now().toString(36)}`;
  activeJobs.set(id, {
    id,
    kind,
    startedMs: Date.now(),
    startedAt: new Date().toISOString(),
    applied: false,
    finalMessage: '',
    finishedAt: null,
  });
  return {jobId: id};
}

function resolveJob(job: InternalJob): JobInfo {
  const elapsed = Date.now() - job.startedMs;

  if (elapsed < 1800) {
    const queuedMessages: Record<InternalJob['kind'], string> = {
      reboot: 'Команда поставлена в очередь...',
      update: 'Подготовка списка пакетов (apt update)...',
      clean: 'Подготовка к анализу диска...',
    };
    return {
      id: job.id,
      status: 'queued',
      message: queuedMessages[job.kind],
      startedAt: job.startedAt,
      finishedAt: null,
    };
  }

  if (elapsed < 5200) {
    const runningMessages: Record<InternalJob['kind'], string> = {
      reboot: 'Остановка сервисов и перезапуск Raspberry Pi...',
      update: 'Установка обновлений пакетов системы...',
      clean: 'Очистка кэша apt, логов и неиспользуемых слоёв...',
    };
    return {
      id: job.id,
      status: 'running',
      message: runningMessages[job.kind],
      startedAt: job.startedAt,
      finishedAt: null,
    };
  }

  if (!job.applied) {
    job.applied = true;
    job.finishedAt = new Date().toISOString();
    if (job.kind === 'reboot') {
      serverState.uptimeSeconds = 14;
      serverState.appUptimeSeconds = 6;
      serverState.lastTickMs = Date.now();
      serverState.cpuLoad = 19;
      job.finalMessage = 'Сервер успешно перезагружен и снова в сети.';
    } else if (job.kind === 'update') {
      job.finalMessage = 'Пакеты Raspberry Pi OS обновлены до актуальной версии.';
    } else {
      const freed = Math.round((1.2 + Math.random() * 2.2) * 10) / 10;
      serverState.diskUsedGb = Math.max(
        24,
        Math.round((serverState.diskUsedGb - freed) * 10) / 10
      );
      job.finalMessage = `Очистка завершена. Освобождено ${freed} ГБ.`;
    }
  }

  return {
    id: job.id,
    status: 'done',
    message: job.finalMessage,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
  };
}

// --- История метрик ---

function buildSystemHistory(): SystemHistoryPoint[] {
  if (debugConfig.emptySystemHistory) {
    return [];
  }
  const now = Date.now();
  const points: SystemHistoryPoint[] = [];
  let cpu = 24;
  let temp = 49.5;
  for (let i = 11; i >= 0; i--) {
    const t = new Date(now - i * 5 * 60 * 1000);
    if (i === 0) {
      cpu = serverState.cpuLoad;
      temp = serverState.cpuTemp;
    } else {
      cpu = drift(cpu, 8, 12, 74, 0);
      temp = drift(temp, 2.2, 44, 67, 1);
    }
    points.push({
      time: formatHHMM(t),
      cpu,
      temp: debugConfig.nullCpuTemp ? null : temp,
    });
  }
  return points;
}

const climateHistoryCache = new Map<string, ClimateHistoryPoint[]>();

function buildClimateHistory(sensorId: ClimateSensor['id']): ClimateHistoryPoint[] {
  const sensor =
    serverState.sensors.find((s) => s.id === sensorId) ?? serverState.sensors[0];
  let cached = climateHistoryCache.get(sensorId);
  if (!cached) {
    const now = Date.now();
    cached = [];
    for (let i = 23; i >= 0; i--) {
      const t = new Date(now - i * 60 * 60 * 1000);
      const hour = t.getHours();
      const wave = Math.sin(((hour - 6) / 24) * Math.PI * 2);

      cached.push({
        time: `${String(hour).padStart(2, '0')}:00`,
        temperature:
          sensor.temperature !== null
            ? Math.round(
                (sensor.temperature +
                  (sensorId === 'balcony' ? wave * 3.8 : wave * 1.1) +
                  (Math.random() - 0.5) * 0.5) *
                  10
              ) / 10
            : null,
        humidity:
          sensor.humidity !== null
            ? Math.round(
                clamp(sensor.humidity - wave * 5 + (Math.random() - 0.5) * 3, 25, 88)
              )
            : null,
        pressure:
          sensor.pressure !== null
            ? Math.round(
                clamp(sensor.pressure + Math.cos(hour / 5) * 3 + (Math.random() - 0.5) * 1.5, 980, 1045)
              )
            : null,
        co2:
          sensor.co2 !== null
            ? Math.round(
                clamp(sensor.co2 + wave * 120 + (Math.random() - 0.5) * 45, 390, 1450)
              )
            : null,
        pm25:
          sensor.pm25 !== null
            ? Math.round(
                clamp(sensor.pm25 + Math.cos(hour / 4) * 3.5 + (Math.random() - 0.5) * 2, 2, 48) *
                  10
              ) / 10
            : null,
        pm10:
          sensor.pm10 !== null
            ? Math.round(
                clamp(sensor.pm10 + Math.cos(hour / 4) * 5.2 + (Math.random() - 0.5) * 3, 4, 85) *
                  10
              ) / 10
            : null,
      });
    }
    climateHistoryCache.set(sensorId, cached);
  }

  const updated = [...cached];
  updated[updated.length - 1] = {
    time: formatHHMM(new Date()),
    temperature: sensor.temperature,
    humidity: sensor.humidity,
    pressure: sensor.pressure,
    co2: sensor.co2,
    pm25: sensor.pm25,
    pm10: sensor.pm10,
  };
  return updated;
}

function advanceServerClock() {
  const now = Date.now();
  const elapsedSec = Math.floor((now - serverState.lastTickMs) / 1000);
  if (elapsedSec > 0) {
    serverState.uptimeSeconds += elapsedSec;
    serverState.appUptimeSeconds += elapsedSec;
    serverState.lastTickMs = now;
  }
}

// --- Публичный API-клиент ---

export const api = {
  debug: {
    getConfig(): DebugConfig {
      return {...debugConfig};
    },
    setConfig(patch: Partial<DebugConfig>) {
      Object.assign(debugConfig, patch);
    },
  },

  jobs: {
    /** GET /api/v1/jobs/:id */
    async get(jobId: string): Promise<JobInfo> {
      return simulateRequest(
        `/api/v1/jobs/${jobId}`,
        () => {
          const job = activeJobs.get(jobId);
          if (!job) {
            throw new ApiError('Задача не найдена', 'SERVER');
          }
          return resolveJob(job);
        },
        {minDelay: 250, maxDelay: 450}
      );
    },
  },

  system: {
    /** GET /api/v1/system/status */
    async getStatus(): Promise<SystemStatus> {
      throwForcedDebugError();
      const status = await request<SystemStatus>('GET', '/system/status');
      return debugConfig.nullCpuTemp ? {...status, cpuTemp: null} : status;
    },

    /** GET /api/v1/system/history */
    async getHistory(): Promise<SystemHistoryPoint[]> {
      return simulateRequest('/api/v1/system/history', () => buildSystemHistory());
    },

    /** POST /api/v1/system/reboot */
    async reboot(): Promise<{jobId: string}> {
      return simulateRequest('/api/v1/system/reboot', () => createJob('reboot'), {
        minDelay: 350,
        maxDelay: 550,
      });
    },

    /** POST /api/v1/system/update */
    async update(): Promise<{jobId: string}> {
      return simulateRequest('/api/v1/system/update', () => createJob('update'), {
        minDelay: 350,
        maxDelay: 550,
      });
    },

    /** POST /api/v1/system/clean-disk */
    async cleanDisk(): Promise<{jobId: string}> {
      return simulateRequest('/api/v1/system/clean-disk', () => createJob('clean'), {
        minDelay: 350,
        maxDelay: 550,
      });
    },
  },

  climate: {
    /** GET /api/v1/climate/sensors */
    async getSensors(): Promise<ClimateSensor[]> {
      throwForcedDebugError();
      return request<ClimateSensor[]>('GET', '/climate/sensors');
    },

    /** GET /api/v1/climate/sensors/:id/history */
    async getHistory(sensorId: ClimateSensor['id']): Promise<ClimateHistoryPoint[]> {
      throwForcedDebugError();
      return request<ClimateHistoryPoint[]>('GET', `/climate/sensors/${sensorId}/history`);
    },
  },

  camera: {
    /** GET /api/v1/camera/state */
    async getState(): Promise<CameraState> {
      throwForcedDebugError();
      const state = await request<CameraState>('GET', '/camera/state');
      return debugConfig.emptyCameraSnapshot
        ? {...state, snapshotUrl: null, capturedAt: null}
        : state;
    },

    /** POST /api/v1/camera/snapshot — камера отвечает до полутора минут */
    async takeSnapshot(): Promise<ActionResult> {
      throwForcedDebugError();
      const result = await request<ActionResult>('POST', '/camera/snapshot', undefined, {
        timeoutMs: 100_000,
      });
      debugConfig.emptyCameraSnapshot = false;
      return result;
    },

    /**
     * Трансляция на сервере ещё не сделана.
     * Пока значение false, экран не показывает переключатель.
     */
    canStream: false,

    /** POST /api/v1/camera/stream */
    async setStream(_enabled: boolean): Promise<ActionResult> {
      throw new ApiError('Трансляция пока не подключена', 'SERVER');
    },
  },

  docker: {
    /** GET /api/v1/docker/containers */
    async list(): Promise<DockerContainer[]> {
      throwForcedDebugError();
      return request<DockerContainer[]>('GET', '/docker/containers');
    },

    /**
     * Запуск, остановка и перезапуск на сервере ещё не сделаны.
     * Пока значение false, экран не показывает кнопки управления.
     */
    canControl: false,

    /** POST /api/v1/docker/containers/:id/start */
    async start(_id: string): Promise<ActionResult> {
      throw new ApiError('Управление контейнерами пока не подключено', 'SERVER');
    },

    /** POST /api/v1/docker/containers/:id/stop */
    async stop(_id: string): Promise<ActionResult> {
      throw new ApiError('Управление контейнерами пока не подключено', 'SERVER');
    },

    /** POST /api/v1/docker/containers/:id/restart */
    async restart(_id: string): Promise<ActionResult> {
      throw new ApiError('Управление контейнерами пока не подключено', 'SERVER');
    },

    /** GET /api/v1/docker/containers/:id/logs */
    async logs(id: string): Promise<string[]> {
      throwForcedDebugError();
      return request<string[]>('GET', `/docker/containers/${encodeURIComponent(id)}/logs`);
    },
  },

  media: {
    /** GET /api/v1/media/state */
    async getState(): Promise<MediaState> {
      throwForcedDebugError();
      const state = await request<MediaState>('GET', '/media/state');
      return debugConfig.nullMediaTrack ? {...state, track: null} : state;
    },

    /** POST /api/v1/media/volume */
    async setVolume(volume: number): Promise<ActionResult> {
      throwForcedDebugError();
      return request<ActionResult>('POST', '/media/volume', {
        volume: clamp(Math.round(volume), 0, 100),
      });
    },

    /** POST /api/v1/media/mute */
    async toggleMute(): Promise<ActionResult> {
      throwForcedDebugError();
      return request<ActionResult>('POST', '/media/mute');
    },
  },
};

export function formatUptime(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return '—';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days} д ${hours} ч`;
  if (hours > 0) return `${hours} ч ${mins} мин`;
  return `${Math.max(1, mins)} мин`;
}

export function formatTimeShort(isoOrMs: string | number | null): string {
  if (!isoOrMs) return '—';
  const date = typeof isoOrMs === 'number' ? new Date(isoOrMs) : new Date(isoOrMs);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const today = new Date();
  const isToday =
    date.getDate() === today.getDate() &&
    date.getMonth() === today.getMonth() &&
    date.getFullYear() === today.getFullYear();
  const time = date.toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  if (isToday) return `Сегодня, ${time}`;
  return `${date.toLocaleDateString('ru-RU', {day: 'numeric', month: 'short'})}, ${time}`;
}
