/**
 * Слой данных Pi Control.
 * Сигнатуры и структуры данных приведены к реальному ответу сервера `/api/v1/<module>/...`.
 * В текущей версии внутри используются подставные данные с имитацией сетевой задержки и дрейфа.
 */

export type ApiErrorCode =
  | 'OFFLINE'
  | 'NETWORK'
  | 'SERVER'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN';

export class ApiError extends Error {
  code: ApiErrorCode;
  constructor(message: string, code: ApiErrorCode = 'NETWORK') {
    super(message);
    this.name = 'ApiError';
    this.code = code;
  }
}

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
  botVersion: string;
  botUptimeSeconds: number;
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
  pressure: number | null; // гПа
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

const CAMERA_SNAPSHOTS = [
  '/src/assets/images/camera_snapshot_home_1798049657857.jpg',
  '/src/assets/images/camera_snapshot_evening_1798049658528.jpg',
];

const SAMPLE_TRACK: MediaTrack = {
  title: 'Тихий фьорд',
  artist: 'Северный Свет',
  album: 'Полярная станция',
  coverUrl: '/src/assets/images/media_cover_ambient_1798049657473.jpg',
};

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

  if (debugConfig.forcedError) {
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
  botVersion: '1.4.2',
  botUptimeSeconds: 4 * 86400 + 11 * 3600 + 18 * 60,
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

  camera: {
    snapshotIndex: 0,
    hasSnapshot: true,
    capturedAt: new Date(Date.now() - 1000 * 60 * 4).toISOString() as string | null,
    isStreaming: false,
    snapshotIntervalSec: 300, // каждые 5 мин
  },

  containers: [
    {
      id: 'cnt-supabase-db',
      name: 'supabase-db',
      image: 'supabase/postgres:15.6',
      status: 'running' as ContainerStatus,
      statusText: 'Up 14 days',
      cpuPercent: 6.4 as number | null,
      memoryMb: 612 as number | null,
      ports: '5432/tcp',
    },
    {
      id: 'cnt-n8n',
      name: 'n8n',
      image: 'n8nio/n8n:1.68.0',
      status: 'running' as ContainerStatus,
      statusText: 'Up 14 days',
      cpuPercent: 3.2 as number | null,
      memoryMb: 384 as number | null,
      ports: '5678/tcp',
    },
    {
      id: 'cnt-uptime-kuma',
      name: 'uptime-kuma',
      image: 'louislam/uptime-kuma:1.23',
      status: 'running' as ContainerStatus,
      statusText: 'Up 14 days',
      cpuPercent: 1.4 as number | null,
      memoryMb: 142 as number | null,
      ports: '3001/tcp',
    },
    {
      id: 'cnt-portainer',
      name: 'portainer',
      image: 'portainer/portainer-ce:2.21',
      status: 'running' as ContainerStatus,
      statusText: 'Up 14 days',
      cpuPercent: 0.7 as number | null,
      memoryMb: 78 as number | null,
      ports: '9443/tcp',
    },
    {
      id: 'cnt-esp32-admin',
      name: 'esp32-admin',
      image: 'local/esp32-admin:latest',
      status: 'running' as ContainerStatus,
      statusText: 'Up 6 days',
      cpuPercent: 1.9 as number | null,
      memoryMb: 118 as number | null,
      ports: '8084/tcp',
    },
    {
      id: 'cnt-mosquitto',
      name: 'mosquitto',
      image: 'eclipse-mosquitto:2.0',
      status: 'running' as ContainerStatus,
      statusText: 'Up 14 days',
      cpuPercent: 0.5 as number | null,
      memoryMb: 34 as number | null,
      ports: '1883/tcp',
    },
    {
      id: 'cnt-node-red',
      name: 'node-red',
      image: 'nodered/node-red:4.0',
      status: 'paused' as ContainerStatus,
      statusText: 'Up 9 days (Paused)',
      cpuPercent: 0.1 as number | null,
      memoryMb: 218 as number | null,
      ports: '1880/tcp',
    },
    {
      id: 'cnt-homeassistant',
      name: 'homeassistant',
      image: 'ghcr.io/home-assistant/home-assistant:stable',
      status: 'running' as ContainerStatus,
      statusText: 'Up 11 days',
      cpuPercent: 7.8 as number | null,
      memoryMb: 745 as number | null,
      ports: '8123/tcp',
    },
    {
      id: 'cnt-wireguard',
      name: 'wireguard',
      image: 'lscr.io/linuxserver/wireguard:latest',
      status: 'exited' as ContainerStatus,
      statusText: 'Exited (0) 2 hours ago',
      cpuPercent: null as number | null,
      memoryMb: null as number | null,
      ports: '51820/udp',
    },
  ],

  media: {
    isRunning: true,
    isPlaying: true,
    volume: 62,
    muted: false,
    track: SAMPLE_TRACK as MediaTrack | null,
  },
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
      serverState.botUptimeSeconds = 6;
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
    serverState.botUptimeSeconds += elapsedSec;
    serverState.lastTickMs = now;
  }
}

const LOG_TEMPLATES: Record<string, string[]> = {
  'supabase-db': [
    'LOG:  checkpoint starting: time',
    'LOG:  checkpoint complete: wrote 42 buffers (0.3%); 0 WAL file(s) added',
    'LOG:  autovacuum launcher started — connections active: 9/100',
    'INFO: healthcheck passed (12ms)',
  ],
  n8n: [
    'INFO: Workflow "Утренний отчёт климата" completed in 420ms',
    'INFO: Webhook listener ready on port 5678',
    'INFO: Execution #1482 pruned from history',
    'INFO: MQTT trigger received payload from sensors/apartment',
  ],
  'uptime-kuma': [
    'INFO: [Monitor] pi-gateway — UP (4ms)',
    'INFO: [Monitor] homeassistant — UP (19ms)',
    'INFO: [Monitor] router-lan — UP (2ms)',
    'INFO: Heartbeat batch committed to SQLite',
  ],
  portainer: [
    'INFO: Docker socket ping OK (v26.1.4)',
    'INFO: Environment "local-pi4" snapshot refreshed',
    'INFO: TLS certificate valid for 82 days',
  ],
  'esp32-admin': [
    'INFO: Node esp32-balcony telemetry synced (RSSI -61 dBm)',
    'INFO: Node esp32-bedroom telemetry synced (RSSI -54 dBm)',
    'INFO: OTA firmware index verified — all nodes up to date',
  ],
  mosquitto: [
    'INFO: New client connected from 192.168.1.108 as esp32-climate-02',
    'INFO: Topic home/climate/apartment QoS 0 published',
    'INFO: Keepalive check passed for 14 active clients',
  ],
  'node-red': [
    'INFO: [mqtt-in] Message routed to ventilation-rule',
    'WARN: Container paused via Docker API',
  ],
  homeassistant: [
    'INFO: [homeassistant.components.mqtt] Discovery payload synced',
    'INFO: [recorder] Database size 1.14 GB — purge scheduled at 04:12',
    'INFO: [automation] "Вечерний свет" armed for sunset',
  ],
  wireguard: [
    'INFO: Interface wg0 gracefully shut down by administrator',
    'INFO: Last peer handshake was 2h ago (10.13.13.2)',
  ],
};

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
      return simulateRequest('/api/v1/system/status', () => {
        advanceServerClock();
        serverState.cpuLoad = drift(serverState.cpuLoad, 6, 9, 82, 0);
        const targetTemp = 45 + serverState.cpuLoad * 0.28;
        serverState.cpuTemp = drift((serverState.cpuTemp * 2 + targetTemp) / 3, 1.1, 41, 78, 1);
        serverState.memoryUsedGb = drift(serverState.memoryUsedGb, 0.12, 2.2, 6.8, 2);

        return {
          online: true,
          hostname: 'pi4-home.local',
          cpuLoad: serverState.cpuLoad,
          cpuTemp: debugConfig.nullCpuTemp ? null : serverState.cpuTemp,
          memoryUsedGb: serverState.memoryUsedGb,
          memoryTotalGb: serverState.memoryTotalGb,
          memoryPercent: Math.round(
            (serverState.memoryUsedGb / serverState.memoryTotalGb) * 100
          ),
          diskUsedGb: serverState.diskUsedGb,
          diskTotalGb: serverState.diskTotalGb,
          diskPercent: Math.round(
            (serverState.diskUsedGb / serverState.diskTotalGb) * 100
          ),
          uptimeSeconds: serverState.uptimeSeconds,
          ipAddress: '192.168.1.42',
          kernelVersion: 'Linux 6.6.51-v8+',
          botVersion: serverState.botVersion,
          botUptimeSeconds: serverState.botUptimeSeconds,
          updatedAt: new Date().toISOString(),
        };
      });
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
      return simulateRequest('/api/v1/climate/sensors', () => {
        const nowIso = new Date().toISOString();
        return serverState.sensors.map((s) => {
          if (s.temperature !== null) {
            s.temperature = drift(s.temperature, 0.2, s.id === 'balcony' ? -5 : 18, 30, 1);
          }
          if (s.humidity !== null) {
            s.humidity = Math.round(drift(s.humidity, 1.5, 24, 86, 0));
          }
          if (s.pressure !== null) {
            s.pressure = Math.round(drift(s.pressure, 0.8, 980, 1045, 0));
          }
          if (s.co2 !== null) {
            s.co2 = Math.round(drift(s.co2, 22, 400, 1380, 0));
          }
          if (s.pm25 !== null) {
            s.pm25 = drift(s.pm25, 1.1, 2, 46, 1);
          }
          if (s.pm10 !== null) {
            s.pm10 = drift(s.pm10, 1.6, 4, 85, 1);
          }

          const quality = evaluateAirQuality(s.co2, s.pm25);
          return {
            id: s.id,
            name: s.name,
            temperature: s.temperature,
            humidity: s.humidity,
            pressure: s.pressure,
            co2: s.co2,
            pm25: s.pm25,
            pm10: s.pm10,
            airQuality: quality?.level ?? null,
            airQualityLabel: quality?.label ?? null,
            updatedAt: nowIso,
          };
        });
      });
    },

    /** GET /api/v1/climate/sensors/:id/history */
    async getHistory(sensorId: ClimateSensor['id']): Promise<ClimateHistoryPoint[]> {
      return simulateRequest(`/api/v1/climate/sensors/${sensorId}/history`, () =>
        buildClimateHistory(sensorId)
      );
    },
  },

  camera: {
    /** GET /api/v1/camera/state */
    async getState(): Promise<CameraState> {
      return simulateRequest('/api/v1/camera/state', () => {
        const empty = debugConfig.emptyCameraSnapshot || !serverState.camera.hasSnapshot;
        return {
          cameraName: 'Pi Camera Module 3',
          snapshotUrl: empty ? null : CAMERA_SNAPSHOTS[serverState.camera.snapshotIndex],
          capturedAt: empty ? null : serverState.camera.capturedAt,
          resolution: '1920 × 1080',
          isStreaming: serverState.camera.isStreaming,
          snapshotIntervalSec: serverState.camera.snapshotIntervalSec,
        };
      });
    },

    /** POST /api/v1/camera/snapshot */
    async takeSnapshot(): Promise<ActionResult> {
      return simulateRequest(
        '/api/v1/camera/snapshot',
        () => {
          debugConfig.emptyCameraSnapshot = false;
          serverState.camera.hasSnapshot = true;
          serverState.camera.snapshotIndex =
            (serverState.camera.snapshotIndex + 1) % CAMERA_SNAPSHOTS.length;
          serverState.camera.capturedAt = new Date().toISOString();
          return {
            ok: true,
            message: `Снимок 1920 × 1080 сохранён (${formatTimeShort(serverState.camera.capturedAt)})`,
          };
        },
        {minDelay: 420, maxDelay: 740}
      );
    },

    /** POST /api/v1/camera/stream */
    async setStream(enabled: boolean): Promise<ActionResult> {
      return simulateRequest('/api/v1/camera/stream', () => {
        serverState.camera.isStreaming = enabled;
        return {
          ok: true,
          message: enabled
            ? 'Трансляция включена'
            : 'Трансляция остановлена',
        };
      });
    },
  },

  docker: {
    /** GET /api/v1/docker/containers */
    async list(): Promise<DockerContainer[]> {
      return simulateRequest('/api/v1/docker/containers', () =>
        serverState.containers.map((c) => {
          if (c.status === 'running') {
            c.cpuPercent = drift(c.cpuPercent ?? 1.5, 0.9, 0.2, 24, 1);
            c.memoryMb = Math.round(drift(c.memoryMb ?? 96, 8, 24, 1024, 0));
          }
          return {...c};
        })
      );
    },

    /** POST /api/v1/docker/containers/:id/start */
    async start(id: string): Promise<ActionResult> {
      return simulateRequest(`/api/v1/docker/containers/${id}/start`, () => {
        const container = serverState.containers.find((c) => c.id === id);
        if (!container) throw new ApiError('Контейнер не найден', 'SERVER');
        container.status = 'running';
        container.statusText = 'Up Less than a minute';
        container.cpuPercent = Math.round((0.8 + Math.random() * 2.5) * 10) / 10;
        container.memoryMb = Math.round(48 + Math.random() * 140);
        return {
          ok: true,
          message: `Контейнер ${container.name} запущен`,
        };
      });
    },

    /** POST /api/v1/docker/containers/:id/stop */
    async stop(id: string): Promise<ActionResult> {
      return simulateRequest(`/api/v1/docker/containers/${id}/stop`, () => {
        const container = serverState.containers.find((c) => c.id === id);
        if (!container) throw new ApiError('Контейнер не найден', 'SERVER');
        container.status = 'exited';
        container.statusText = 'Exited (0) Just now';
        container.cpuPercent = null;
        container.memoryMb = null;
        return {
          ok: true,
          message: `Контейнер ${container.name} остановлен`,
        };
      });
    },

    /** POST /api/v1/docker/containers/:id/restart */
    async restart(id: string): Promise<ActionResult> {
      return simulateRequest(
        `/api/v1/docker/containers/${id}/restart`,
        () => {
          const container = serverState.containers.find((c) => c.id === id);
          if (!container) throw new ApiError('Контейнер не найден', 'SERVER');
          container.status = 'running';
          container.statusText = 'Up Less than a minute';
          container.cpuPercent = Math.round((1.2 + Math.random() * 3.1) * 10) / 10;
          container.memoryMb = Math.max(container.memoryMb ?? 64, 64);
          return {
            ok: true,
            message: `Контейнер ${container.name} перезапущен`,
          };
        },
        {minDelay: 480, maxDelay: 760}
      );
    },

    /** GET /api/v1/docker/containers/:id/logs */
    async logs(id: string): Promise<string[]> {
      return simulateRequest(`/api/v1/docker/containers/${id}/logs`, () => {
        const container = serverState.containers.find((c) => c.id === id);
        if (!container) throw new ApiError('Контейнер не найден', 'SERVER');
        const baseLines = LOG_TEMPLATES[container.name] ?? [
          'INFO: Service healthy',
          'INFO: Listening on configured port',
        ];
        const now = Date.now();
        return baseLines.map((line, idx) => {
          const ts = new Date(now - (baseLines.length - idx) * 19000);
          const timeStr = ts.toLocaleTimeString('ru-RU', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          });
          return `[${timeStr}] ${line}`;
        });
      });
    },
  },

  media: {
    /** GET /api/v1/media/state */
    async getState(): Promise<MediaState> {
      return simulateRequest('/api/v1/media/state', () => ({
        isRunning: serverState.media.isRunning,
        isPlaying: serverState.media.isRunning && serverState.media.isPlaying,
        volume: serverState.media.volume,
        muted: serverState.media.muted,
        track:
          !serverState.media.isRunning || debugConfig.nullMediaTrack
            ? null
            : serverState.media.track,
      }));
    },

    /** POST /api/v1/media/volume */
    async setVolume(volume: number): Promise<ActionResult> {
      return simulateRequest(
        '/api/v1/media/volume',
        () => {
          const clamped = clamp(Math.round(volume), 0, 100);
          serverState.media.volume = clamped;
          if (clamped > 0 && serverState.media.muted) {
            serverState.media.muted = false;
          }
          return {
            ok: true,
            message: `Громкость установлена на ${clamped}%`,
          };
        },
        {minDelay: 300, maxDelay: 440}
      );
    },

    /** POST /api/v1/media/mute */
    async toggleMute(): Promise<ActionResult> {
      return simulateRequest(
        '/api/v1/media/mute',
        () => {
          serverState.media.muted = !serverState.media.muted;
          return {
            ok: true,
            message: serverState.media.muted ? 'Звук выключен' : 'Звук включён',
          };
        },
        {minDelay: 300, maxDelay: 440}
      );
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
