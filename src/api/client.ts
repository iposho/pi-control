/**
 * Слой данных Pi Control: все методы ходят на сервер `/api/v1/<module>/...`.
 * Отладочные переключатели из настроек подменяют ответы только для проверки экранов.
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
      return request<JobInfo>('GET', `/jobs/${encodeURIComponent(jobId)}`);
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
      throwForcedDebugError();
      if (debugConfig.emptySystemHistory) return [];
      const points = await request<SystemHistoryPoint[]>('GET', '/system/history');
      return debugConfig.nullCpuTemp ? points.map((point) => ({...point, temp: null})) : points;
    },

    /** POST /api/v1/system/reboot — только суперпользователь */
    async reboot(): Promise<{jobId: string}> {
      throwForcedDebugError();
      return request<{jobId: string}>('POST', '/system/reboot');
    },

    /** POST /api/v1/system/update — только суперпользователь */
    async update(): Promise<{jobId: string}> {
      throwForcedDebugError();
      return request<{jobId: string}>('POST', '/system/update');
    },

    /** POST /api/v1/system/clean-disk — только суперпользователь */
    async cleanDisk(): Promise<{jobId: string}> {
      throwForcedDebugError();
      return request<{jobId: string}>('POST', '/system/clean-disk');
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
