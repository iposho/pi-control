/**
 * Слой данных Pi Control: все методы ходят на сервер `/api/v1/<module>/...`.
 * Отладочные переключатели из настроек подменяют ответы только для проверки экранов.
 */

import {ApiError} from './errors';
import type {ApiErrorCode} from './errors';
import {request, upload} from './http';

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

/** Сервис, за которым следит Uptime Kuma. */
export interface ServiceMonitor {
  id: number;
  name: string;
  /** Чем проверяется: http, port, docker, ping… */
  type: string;
  status: 'up' | 'down' | 'pending' | 'maintenance' | 'paused' | 'unknown';
  message: string | null;
  checkedAt: string | null;
  pingMs: number | null;
  /** Доля удачных проверок за сутки, %. */
  uptimeDay: number | null;
}

export interface ShoppingItem {
  id: string;
  title: string;
}

export interface ServicesState {
  /** Uptime Kuma подключён к серверу. */
  configured: boolean;
  monitors: ServiceMonitor[];
}

/** Запись общего журнала: действие, его исход и кто его сделал. */
export interface JournalEntry {
  id: string;
  action: string;
  module: string;
  status: 'running' | 'success' | 'error';
  result: string;
  timestamp: string;
  user: string;
}

/** Заметка человека к записи журнала или уведомлению. */
export interface JournalNote {
  text: string;
  user: string;
  at: string;
}

/** Уведомление, которое сервер рассылал. */
export interface SentNotification {
  id: string;
  read: boolean;
  at: string;
  kind: string;
  title: string;
  body: string;
  /** Скольким устройствам дошло. */
  sent: number;
}

export type SystemHistoryRange = 'hour' | 'day' | 'week';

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

/** За какое время история климата: сутки по часу или неделя по три часа. */
export type ClimateHistoryPeriod = 'day' | 'week';

/** Плата ESP32: датчик, камера или игрушка, которая пишет телеметрию в базу. */
export interface Board {
  id: string;
  name: string;
  online: boolean;
  lastSeenAt: string | null;
  address: string | null;
  /** Уровень сигнала Wi-Fi, дБм: −50 отличный, −80 слабый. */
  signalDbm: number | null;
  uptimeSeconds: number | null;
  firmware: string | null;
  firmwareBuild: string | null;
  freeMemoryBytes: number | null;
  resetReason: string | null;
  /** Сколько раз за сутки обрывалась связь с брокером. */
  dropsDay: number;
  /** Что устройство само сообщает о сбоях; пусто — всё в порядке. */
  problems: string[];
}

/** История платы по дням, от старых к новым; ключ — имя платы. */
export type BoardHistory = Record<string, {day: string; drops: number; signalDbm: number | null; messages: number}[]>;

/** Отчёт за неделю: климат, электричество, простои служб, обрывы плат, место на диске. */
export interface WeeklyReport {
  /** Последний день недели и первый, ГГГГ-ММ-ДД. */
  day: string;
  from: string;
  generatedAt: string;
  /** Главное за неделю одной фразой. */
  headline: string;
  /** null в любом разделе — источник не ответил или не подключён. */
  climate: {name: string; summary: string; stuffyHours: number | null; metrics: ClimateTrendMetric[]}[] | null;
  energy: {kwh: number; cost: number; days: number; beforeKwh: number | null; currency: string} | null;
  /** Устройства дома за неделю: часы ТВ и Xbox, чайник, свет и розетки. */
  devices?: {
    tvSeconds: number;
    secondTvSeconds: number;
    xboxSeconds: number;
    kettleHeatingSeconds: number;
    kettleWarmSeconds: number;
    kettleBoils: number;
    lightSeconds: number;
    switchSeconds: number;
  } | null;
  /** Голосовой ассистент за неделю. */
  voice?: {attempts: number; commands: number; successful: number; failed: number; noText: number} | null;
  /** Заметные отклонения расхода розеток за неделю. */
  anomalies?: {name: string; kind: 'high' | 'low'; date: string; kwh: number; averageKwh: number}[] | null;
  services: {name: string; upPercent: number | null; downMinutes: number}[] | null;
  boards: {name: string; drops: number}[] | null;
  disk: {
    usedBytes: number;
    totalBytes: number;
    freeBytes: number;
    /** Сколько прибавляется в день; null — замеров пока мало. */
    growthPerDayBytes: number | null;
    daysLeft: number | null;
    note: string;
  } | null;
}

/** Файл или папка внутри резервной копии. */
export interface BackupEntry {
  path: string;
  isDir: boolean;
}

export interface ClimateTrendMetric {
  key: 'temperature' | 'humidity' | 'co2' | 'pm25';
  /** Среднее за последние семь дней. */
  now: number;
  /** Среднее за семь дней до них; null — показаний не было. */
  before: number | null;
  change: number | null;
}

export interface ClimateTrends {
  rooms: {
    id: ClimateSensor['id'];
    name: string;
    outdoor: boolean;
    /** «за неделю стало суше на 6 %». */
    summary: string;
    metrics: ClimateTrendMetric[];
    /** Часы выше нормы за эту и прошлую неделю; null — датчик этого не мерит. */
    stuffyHours: {now: number; before: number} | null;
    dustyHours: {now: number; before: number} | null;
    /** Когда обычно душнее всего: «18:00–21:00». */
    stuffyPeak: string | null;
    /** Эта неделя по точке на три часа. */
    points: ClimateHistoryPoint[];
  }[];
}

export interface ClimateDigestMetric {
  key: 'temperature' | 'humidity' | 'co2' | 'pm25';
  min: number;
  max: number;
  avg: number;
  /** Сколько часов показатель был выше нормы; null — верхней нормы у него нет. */
  hoursOver: number | null;
}

export interface ClimateDigestRoom {
  id: ClimateSensor['id'];
  name: string;
  outdoor: boolean;
  /** Одно предложение о комнате — то же, что в вечернем уведомлении. */
  summary: string;
  metrics: ClimateDigestMetric[];
  points: ClimateHistoryPoint[];
}

export interface ClimateDigestReport {
  /** День отчёта, 2026-12-24. */
  day: string;
  /** true — сутки закончились; false — день ещё идёт, в отчёте последние 24 часа. */
  complete: boolean;
  /** Текст сводки целиком; null — показаний не было ни с одного датчика. */
  text: string | null;
  rooms: ClimateDigestRoom[];
}

export interface ClimateHistoryPoint {
  /** Сутки — «09:00», неделя — «пн 09:00». */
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

/** Одна видеозапись с камеры. */
export interface CameraClip {
  name: string;
  sizeBytes: number;
  recordedAt: string;
  seconds: number;
}

export interface CameraVideos {
  /** false — на сервере не задана папка для видео, записывать некуда. */
  available: boolean;
  /** Длительности на выбор, секунды. */
  durations: number[];
  /** Сколько последних записей хранится. */
  keep: number;
  /** Идущая запись: сколько секунд заказано и сколько уже прошло. */
  recording: {seconds: number; elapsedMs: number} | null;
  /** Чем кончилась последняя запись, если не удалась. */
  lastError: string | null;
  clips: CameraClip[];
}

export type ContainerStatus =
  | 'running'
  | 'exited'
  | 'paused'
  | 'restarting'
  | 'created'
  | 'dead';

export interface DockerImage {
  id: string;
  /** null — слой без имени. */
  repository: string | null;
  tag: string | null;
  sizeBytes: number | null;
  createdAt: string | null;
  /** Есть ли контейнер из этого образа; null — Docker этого не сообщил. */
  inUse: boolean | null;
}

/** Сколько последних строк журнала контейнера можно запросить. */
export type DockerLogLines = 100 | 500 | 2000;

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

/** Есть ли у контейнера новая версия образа. */
export interface ContainerUpdate {
  container: string;
  image: string;
  /** available — вышла новая сборка; current — свежий; local — собран на сервере; unknown — реестр не ответил. */
  state: 'available' | 'current' | 'local' | 'unknown';
  note: string;
  currentCreated: string | null;
  currentVersion: string | null;
  newCreated: string | null;
  newVersion: string | null;
  /** Где прочитать, что изменилось: страница релизов проекта. */
  changesUrl: string | null;
  canUpdate: boolean;
}

export interface ContainerUpdates {
  /** Когда реестры спрашивали в последний раз; null — ещё ни разу. */
  checkedAt: string | null;
  checking: boolean;
  items: ContainerUpdate[];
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
  /** Что играло последним; есть, только когда сейчас ничего не играет. */
  lastTrack?: (MediaTrack & {playedAt: string}) | null;
}

export interface ActionResult {
  ok: boolean;
  message: string;
}

export interface DiskInfo {
  volumes: {
    device: string;
    type: string;
    mount: string;
    totalGb: number;
    usedGb: number;
    freeGb: number;
    percent: number;
  }[];
  /** Место, занятое Docker; reclaimable — сколько освободит очистка. */
  docker: {title: string; size: string; reclaimable: string}[];
}

export interface NetworkInfo {
  interfaces: {
    name: string;
    address: string;
    isDefault: boolean;
    receivedGb: number | null;
    sentGb: number | null;
    downKbs: number | null;
    upKbs: number | null;
    wifiSignalDbm: number | null;
  }[];
  gateway: string | null;
  gatewayPingMs: number | null;
  internetPingMs: number | null;
}

/** Процесс в списке «Что нагружает сервер». Только имя: аргументы запуска сервер не отдаёт. */
export interface ProcessLoad {
  name: string;
  /** Контейнер Docker, в котором работает процесс; null — запущен прямо в системе. */
  container: string | null;
  /** Доля всей машины: 100 — заняты все ядра. */
  cpuPercent: number;
  memoryMb: number;
  /** Сколько процессов с этим именем сложено в строку. */
  count: number;
}

export interface ProcessesInfo {
  byCpu: ProcessLoad[];
  byMemory: ProcessLoad[];
}

export interface OpenPort {
  protocol: 'tcp' | 'udp';
  port: number;
  /** local — слушает только сам сервер, network — доступен из сети. */
  scope: 'network' | 'local';
  process: string | null;
  /** Контейнер Docker, который пробросил порт наружу. */
  container: string | null;
}

export interface NetworkNeighbor {
  address: string;
  name: string | null;
  /** reachable — отвечал только что, recent — был виден недавно. */
  state: 'reachable' | 'recent';
  isGateway: boolean;
  /** Метка устройства: не меняется, даже если оно сменило IP. Сам аппаратный адрес наружу не отдаётся. */
  id: string | null;
  /** Имя, которое устройству дали в приложении. */
  label: string | null;
  /** Когда сервер увидел устройство впервые. */
  firstSeenAt: string | null;
  /** Появилось недавно и ещё без имени. */
  isNew: boolean;
}

export interface SpeedResult {
  at: string;
  downloadMbit: number;
  uploadMbit: number | null;
  pingMs: number | null;
  server: string | null;
}

export interface SpeedState {
  /** Мерить ли по расписанию. */
  enabled: boolean;
  everyHours: number;
  running: boolean;
  lastError: string | null;
  /** Замеры, новые первыми. */
  results: SpeedResult[];
}

export interface BenchmarkResult {
  at: string;
  cpuMbs: number;
  memoryMbs: number;
  diskWriteMbs: number | null;
  diskReadMbs: number | null;
  pingMs: number | null;
  downloadMbit: number | null;
}

export interface AssistantItem {
  id: string;
  kind: 'user' | 'assistant' | 'thinking' | 'tool' | 'action' | 'note';
  text: string;
  /** Для действий: ждёт решения, выполнено, отклонено или завершилось ошибкой. */
  state?: 'pending' | 'done' | 'rejected' | 'failed';
  /** Для действия, завершившегося ошибкой: что сказала команда. */
  reason?: string;
  /** Подтвердить может только суперпользователь. */
  superuserOnly?: boolean;
  /** Имена вложений в сообщении пользователя. */
  attachments?: string[];
}

export type AssistantEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface AssistantSession {
  id: string;
  title: string;
  model: string;
  effort: AssistantEffort;
  updatedAt: string;
  status: 'idle' | 'working' | 'waiting' | 'error';
  items: AssistantItem[];
  error: string | null;
  configured: boolean;
}

export type AssistantSessionSummary = Pick<AssistantSession, 'id' | 'title' | 'updatedAt' | 'status' | 'model'>;

export interface AssistantAttachment {
  name: string;
  mediaType: string;
  /** Содержимое файла в base64. */
  data: string;
}

export interface AssistantModels {
  /** Цены — доллары за миллион токенов. */
  models: {id: string; title: string; provider: string; vision: boolean; input: number; output: number; cacheRead: number; cacheWrite: number}[];
  /** Провайдеры и подключён ли каждый (задан ли ключ). */
  providers: {id: string; title: string; configured: boolean}[];
  efforts: AssistantEffort[];
  updatedAt: string | null;
  source: 'справочник' | 'встроенные';
}

export interface AssistantUsageDay {
  requests: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  costUsd: number;
}

export interface AssistantUsage {
  today: AssistantUsageDay;
  month: AssistantUsageDay;
  total: AssistantUsageDay;
  days: ({date: string} & AssistantUsageDay)[];
  /** Кредиты на месяц и расчётный остаток; null — кредиты не заданы. */
  creditUsd: number;
  remainingUsd: number | null;
  /** Выбрана ли для новых разговоров модель Anthropic: только тогда кредит имеет смысл показывать. */
  creditApplies: boolean;
  /** Расход за месяц по провайдерам. Кредиты относятся только к Anthropic. */
  providers: {
    id: string;
    title: string;
    todayCostUsd: number;
    monthCostUsd: number;
    totalCostUsd: number;
    monthRequests: number;
  }[];
}

export interface ExternalApiGroup {
  id: string;
  title: string;
  description: string;
  endpoints: string[];
  enabled: boolean;
}

export interface ExternalApiState {
  /** Адрес сайта приложения; null — не задан. */
  baseUrl: string | null;
  keyHint: string;
  canManage: boolean;
  groups: ExternalApiGroup[];
}

export interface AssistantProviderView {
  id: string;
  title: string;
  /** Как выглядит ключ и где его создать. */
  keyExample: string;
  keyUrl: string;
  configured: boolean;
  keyHint: string | null;
}

export interface AssistantSettingsView {
  providers: AssistantProviderView[];
  /** Модель и глубина рассуждений для новых разговоров. */
  model: string;
  effort: AssistantEffort;
  showThinking: boolean;
  monthlyLimitUsd: number;
  monthlyCreditUsd: number;
  maxSteps: number;
  canEdit: boolean;
}

export interface WeatherPlace {
  name: string;
  /** Регион и страна — чтобы различать одноимённые города. */
  country?: string;
  latitude: number;
  longitude: number;
}

export interface Weather {
  place: WeatherPlace;
  current: {
    temperature: number;
    feelsLike: number | null;
    humidity: number | null;
    /** Ветер, м/с. */
    wind: number | null;
    code: number;
    text: string;
  };
  days: {date: string; min: number; max: number; code: number; text: string; precipitation: number | null}[];
  updatedAt: string;
}

export interface ExchangeRates {
  at: string | null;
  source: string | null;
  /** Покупка и продажа банком, в драмах. */
  currencies: {code: string; buy: number; sell: number}[];
  cross: {pair: string; value: number}[];
}

/** Медиаустройство из Home Assistant: телевизор или приставка. */
export interface MediaPlayer {
  name: string;
  power: 'on' | 'off' | 'unknown';
  /** Состояние как его называет Home Assistant: playing, paused, idle, on, off… */
  state: string;
  /** Что играет: название фильма, трека или игры. */
  title: string | null;
  /** Открытое приложение. */
  app: string | null;
  artist: string | null;
  /** Выбранный вход или источник. */
  source: string | null;
  changedAt: string | null;
  volume: {level: number; max: number; muted: boolean} | null;
}

export interface MediaDevices {
  /** Home Assistant не ответил или не принял токен. */
  error: 'unauthorized' | 'no_answer' | null;
  tv: MediaPlayer | null;
  secondTv: MediaPlayer | null;
  xbox: MediaPlayer | null;
  xboxInfo: {nowPlaying: string | null; gamerscore: number | null; freeGb: number | null; totalGb: number | null} | null;
}

export interface TvStatus {
  reachable: boolean;
  reason: 'no_answer' | null;
  address: string | null;
  on: boolean;
  homeScreen: boolean;
  model: string | null;
  android: string | null;
  volume: {level: number; max: number; muted: boolean} | null;
  inputs: {label: string; type: string; state: string}[];
  xbox: {present: boolean; connected: boolean} | null;
  memory: {totalMb: number; availableMb: number} | null;
  storageFreeMb: number | null;
  wifiRssi: number | null;
  uptimeSeconds: number | null;
  checkedAt: string;
  /** Откуда известно, включён ли телевизор: его лаунчер, Home Assistant или ниоткуда. */
  source: 'launcher' | 'home_assistant' | 'none';
  /** Телевизоры и Xbox по данным Home Assistant; null — Home Assistant не подключён. */
  media: MediaDevices | null;
}

export interface PhoneStatus {
  reachable: boolean;
  /** Адрес телефона задан в настройках. */
  configured: boolean;
  address: string | null;
  battery: {level: number | null; status: string | null; plugged: string | null; temperature: number | null} | null;
  network: {ssid: string | null; linkSpeedMbps: number | null; rssi: number | null} | null;
  checkedAt: string;
}

/** Устройства экрана «Устройства», которые можно переименовать и убрать. */
export type DeviceId = 'tv' | 'xbox' | 'secondTv' | 'phone';

export interface DevicesSettings {
  tvUrl: string;
  /** Адрес телевизора, найденный поиском в сети. */
  tvFound: string;
  phoneUrl: string;
  /** Свои названия устройств; нет записи — название по умолчанию. */
  names: Partial<Record<DeviceId, string>>;
  /** Устройства, убранные с экрана. */
  hidden: DeviceId[];
  canEdit: boolean;
}

export interface BackupFile {
  name: string;
  sizeBytes: number;
  at: string;
}

export interface BackupsInfo {
  local: BackupFile[];
  /** null — облако не настроено или не ответило. */
  remote: BackupFile[] | null;
  quota: {totalBytes: number; usedBytes: number; freeBytes: number} | null;
  canRun: boolean;
  /** Удалять копии, менять настройки и расписание может только суперпользователь. */
  canManage: boolean;
}

/** Настройки скрипта копирования; действуют со следующего запуска. */
export interface BackupSettings {
  /** Сколько дней хранить копии на сервере и в облаке: 1–30. */
  keepDays: number;
  /** Наибольший размер архива в байтах: 1–100 ГБ. */
  maxArchiveBytes: number;
  /** Сколько байт должно остаться свободным в облаке: 0–50 ГБ. */
  minDriveFreeBytes: number;
  dockerVolumes: boolean;
  portainerVolume: boolean;
  supabaseData: boolean;
  supabaseVolumes: boolean;
  /** Останавливать n8n на время копирования. */
  stopN8n: boolean;
  /** Папки, которые не попадают в копию сверх встроенных исключений. */
  exclude: string[];
}

export interface BackupScheduleChange {
  enabled: boolean;
  /** Время сервера, «ЧЧ:ММ». */
  time: string;
  /** Каждый день или номера дней недели: 0 — воскресенье … 6 — суббота. */
  days: 'daily' | number[];
}

export interface BackupSchedule {
  /** false — расписание устроено сложнее, чем умеет менять приложение; почему — в reason. */
  editable: boolean;
  reason: string | null;
  enabled: boolean | null;
  time: string | null;
  days: 'daily' | number[] | null;
}

export interface DownloadTool {
  /** Версия yt-dlp; null — программа не найдена или не ответила. */
  version: string | null;
  /** Обновлять может только суперпользователь. */
  canUpdate: boolean;
}

export interface DownloadToolUpdate extends ActionResult {
  from: string | null;
  to: string;
}

export interface DownloadItem {
  id: string;
  url: string;
  title: string | null;
  format: 'video' | 'audio';
  quality: string;
  status: 'queued' | 'running' | 'done' | 'error';
  /** Проценты; null — ещё неизвестно. */
  progress: number | null;
  message: string;
  fileName: string | null;
  sizeBytes: number | null;
  createdAt: string;
  finishedAt: string | null;
  /** Загрузку поставил этот пользователь. */
  mine: boolean;
}

export interface SpotifySettings {
  configured: boolean;
  clientIdHint: string | null;
  canEdit: boolean;
}

/** Оценка расхода электричества сервером. */
export interface EnergySummary {
  nowWatts: number | null;
  averageWatts: number | null;
  today: {kwh: number; cost: number};
  month: {kwh: number; cost: number};
  monthForecast: {kwh: number; cost: number} | null;
  yearForecast: {kwh: number; cost: number} | null;
  /** Последние 30 дней; null — в этот день замеров не было. */
  days: {date: string; kwh: number | null; cost: number | null}[];
  /** Расход по месяцам, от старых к новым; у текущего месяца — то, что набежало. */
  months: {month: string; kwh: number; cost: number; days: number}[];
  since: string | null;
  tariff: {day: number; night: number; currency: string};
  model: {idleWatts: number; fullWatts: number; extraWatts: number};
}

/** Расход розетки за одни сутки. */
export interface SocketDay {
  date: string;
  kwh: number;
  cost: number;
}

/** Заметное отклонение суточного расхода розетки от обычного. */
export interface SocketAnomaly {
  kind: 'high' | 'low';
  date: string;
  kwh: number;
  averageKwh: number;
  /** Во сколько раз суточный расход отличается от среднего за прошлую неделю. */
  ratio: number;
}

/** Умные розетки из Home Assistant: измеренный расход того, что в них включено. */
export interface SocketsSummary {
  /** false — Home Assistant не подключён или не отвечает. */
  available: boolean;
  currency: string;
  sockets: {
    id: string;
    name: string;
    on: boolean | null;
    watts: number | null;
    volts: number | null;
    amps: number | null;
    today: {kwh: number; cost: number};
    month: {kwh: number; cost: number};
    /** Последние семь дней, включая сегодняшний. */
    week: SocketDay[];
    /** Средний суточный расход за семь полных дней до вчерашнего; null — мало данных. */
    averageKwh: number | null;
    anomaly: SocketAnomaly | null;
    /** С какого дня копится расход. */
    since: string | null;
  }[];
}

export interface KettleSettings {
  /** До скольки градусов греть по кнопке «Вскипятить». */
  boilTemperature: number;
  warmTemperature: number;
  warmMinutes: number;
}

/** Чайник из Home Assistant. */
export interface KettleState {
  online: boolean;
  /** Словами чайника: «Нагрев», «Поддержание тепла»… */
  status: string | null;
  temperature: number | null;
  lifted: boolean;
}

export type KettleView = KettleState & {settings: KettleSettings; canEdit: boolean};

export interface EnergySettings {
  model: {idleWatts: number; fullWatts: number; extraWatts: number};
  tariff: {day: number; night: number; dayStartsAt: number; nightStartsAt: number; currency: string};
  canEdit: boolean;
}

/** Сколько времени устройство было включено и сколько раз включалось. */
export interface DeviceUsage {
  id: string;
  name: string;
  seconds: number;
  activations: number;
}

/** Статистика устройств за одни сутки. */
export interface DeviceStatsDay {
  date: string;
  tv: {seconds: number; activations: number};
  secondTv: {seconds: number; activations: number};
  xbox: {seconds: number; activations: number};
  kettle: {heatingSeconds: number; warmSeconds: number; boils: number};
  lights: DeviceUsage[];
  switches: DeviceUsage[];
}

/** Статистика устройств дома по дням: телевизоры, Xbox, чайник, свет и розетки. */
export interface DeviceStats {
  available: boolean;
  days: number;
  generatedAt: string;
  lastSampleAt: string | null;
  since: string | null;
  totals: {
    tv: DeviceUsage;
    secondTv: DeviceUsage;
    xbox: DeviceUsage;
    kettle: {name: string; heatingSeconds: number; warmSeconds: number; boils: number};
    lights: DeviceUsage[];
    switches: DeviceUsage[];
  };
  daily: DeviceStatsDay[];
}

/** Сводка по дому одним ответом: климат, энергия, розетки и устройства. */
export interface HomeSummary {
  generatedAt: string;
  days: number;
  climate: ClimateSensor[] | null;
  energy: EnergySummary | null;
  sockets: SocketsSummary | null;
  devices: {
    media: MediaDevices | null;
    kettle: KettleState | null;
    stats: DeviceStats | null;
  };
  /** Что не удалось прочитать; остальные разделы при этом заполнены. */
  errors: string[];
}

/** Статья расхода голосового ассистента по дням. */
export interface VoiceStatsDay {
  date: string;
  /** Распознанные команды (был текст от STT). */
  commands: number;
  successful: number;
  failed: number;
  /** Сколько раз STT не расслышал текст. */
  noText: number;
}

/** Одна голосовая попытка: что сказали и что ответил ассистент. */
export interface VoiceEvent {
  at: string;
  text: string | null;
  response: string | null;
  error: string | null;
  ok: boolean;
}

/** Статистика голосового ассистента по логам спутника. */
export interface VoiceStats {
  available: boolean;
  days: number;
  generatedAt: string;
  lastEventAt: string | null;
  since: string | null;
  totals: {
    attempts: number;
    commands: number;
    successful: number;
    failed: number;
    noText: number;
    uniquePhrases: number;
  };
  daily: VoiceStatsDay[];
  topPhrases: {text: string; count: number; failed: number}[];
  topResponses: {text: string; count: number}[];
  recentFailed: VoiceEvent[];
  recent: VoiceEvent[];
}

/** Ссылка на снимок камеры, которую можно открыть без входа. */
export interface SnapshotShare {
  /** Путь на этом сайте: /s/<ключ>. */
  path: string;
  expiresAt: string;
}

export interface BirdfeederState {
  online: boolean;
  daylight: boolean;
  motion: boolean;
  lastVisitAt: string | null;
  lastSpecies: string | null;
  visitsToday: number;
  totalVisits: number;
  updatedAt: string | null;
  frameUrl: string;
  lastShotUrl: string | null;
  shots: {id: number; at: string | null; species: string | null; url: string}[];
  /** Снимки с птицами за сегодня, новые первыми. */
  today: {id: number; at: string | null; species: string | null; url: string}[];
  /** Визиты по дням за две недели, от старых к новым. */
  byDay: {date: string; visits: number}[];
  species: {name: string; latin: string | null; visits: number; lastSeenAt: string | null}[];
}

/** Блок сведений об оборудовании или программах. */
export interface InventorySection {
  title: string;
  items: {label: string; value: string}[];
}

/** Варианты очистки диска: быстрая, только Docker, глубокая. */
export type CleanMode = 'quick' | 'docker' | 'deep';

export type JobStatus = 'queued' | 'running' | 'done' | 'failed';

export interface JobInfo {
  id: string;
  status: JobStatus;
  message: string;
  startedAt: string;
  finishedAt: string | null;
}

/** То, что сервер делает прямо сейчас. */
export interface RunningTask {
  id: string;
  kind: string;
  title: string;
  message: string;
  startedAt: string;
  /** app — запущена из приложения; schedule — по расписанию. */
  source: 'app' | 'schedule';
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
  nullCpuTemp: false,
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
    /** GET /api/v1/jobs/active — задача, которая идёт сейчас, или null */
    async getActive(): Promise<(JobInfo & {kind: 'reboot' | 'update' | 'clean' | 'benchmark' | 'backup' | 'backupIndex' | 'restore' | 'containerUpdate' | 'firmware'}) | null> {
      return request('GET', '/jobs/active');
    },

    /** GET /api/v1/jobs/running — всё, что сервер делает сейчас, включая работу по расписанию */
    async getRunning(): Promise<RunningTask[]> {
      return request<RunningTask[]>('GET', '/jobs/running');
    },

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
    async getHistory(range: SystemHistoryRange = 'hour'): Promise<SystemHistoryPoint[]> {
      throwForcedDebugError();
      if (debugConfig.emptySystemHistory) return [];
      const points = await request<SystemHistoryPoint[]>('GET', `/system/history?range=${range}`);
      return debugConfig.nullCpuTemp ? points.map((point) => ({...point, temp: null})) : points;
    },

    /** GET /api/v1/system/disks */
    async getDisks(): Promise<DiskInfo> {
      return request<DiskInfo>('GET', '/system/disks');
    },

    /** GET /api/v1/system/network */
    async getNetwork(): Promise<NetworkInfo> {
      return request<NetworkInfo>('GET', '/system/network');
    },

    /** GET /api/v1/system/processes */
    async getProcesses(): Promise<ProcessesInfo> {
      return request<ProcessesInfo>('GET', '/system/processes');
    },

    /** GET /api/v1/system/ports */
    async getPorts(): Promise<OpenPort[]> {
      return request<OpenPort[]>('GET', '/system/ports');
    },

    /** GET /api/v1/system/neighbors */
    async getNeighbors(): Promise<NetworkNeighbor[]> {
      return request<NetworkNeighbor[]>('GET', '/system/neighbors');
    },

    /** PUT /api/v1/system/neighbors/:id — дать устройству имя */
    async renameNeighbor(id: string, label: string): Promise<void> {
      await request<unknown>('PUT', `/system/neighbors/${id}`, {label});
    },

    /** GET /api/v1/system/speed */
    async getSpeed(): Promise<SpeedState> {
      return request<SpeedState>('GET', '/system/speed');
    },

    /** POST /api/v1/system/speed — замер идёт до двух минут */
    async runSpeed(): Promise<SpeedState> {
      return request<SpeedState>('POST', '/system/speed');
    },

    /** PUT /api/v1/system/speed — включить или выключить замеры по расписанию */
    async setSpeedSchedule(enabled: boolean): Promise<SpeedState> {
      return request<SpeedState>('PUT', '/system/speed', {enabled});
    },

    /** GET /api/v1/system/benchmarks */
    async getBenchmarks(): Promise<BenchmarkResult[]> {
      return request<BenchmarkResult[]>('GET', '/system/benchmarks');
    },

    /** POST /api/v1/system/benchmark — замер занимает около минуты */
    async runBenchmark(): Promise<{jobId: string}> {
      return request<{jobId: string}>('POST', '/system/benchmark');
    },

    /** GET /api/v1/system/inventory */
    async getInventory(): Promise<InventorySection[]> {
      throwForcedDebugError();
      return request<InventorySection[]>('GET', '/system/inventory');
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
    async cleanDisk(mode: CleanMode = 'quick'): Promise<{jobId: string}> {
      throwForcedDebugError();
      return request<{jobId: string}>('POST', '/system/clean-disk', {mode});
    },
  },

  energy: {
    /** GET /api/v1/energy/sockets */
    getSockets() {
      return request<SocketsSummary>('GET', '/energy/sockets');
    },
    /** GET /api/v1/energy/summary */
    async getSummary(): Promise<EnergySummary> {
      throwForcedDebugError();
      return request<EnergySummary>('GET', '/energy/summary');
    },

    async getSettings(): Promise<EnergySettings> {
      return request<EnergySettings>('GET', '/energy/settings');
    },

    /** PUT /api/v1/energy/settings — только суперпользователь */
    async saveSettings(settings: Pick<EnergySettings, 'model' | 'tariff'>): Promise<ActionResult> {
      return request<ActionResult>('PUT', '/energy/settings', settings);
    },
  },

  birdfeeder: {
    /** GET /api/v1/birdfeeder/state */
    async getState(): Promise<BirdfeederState> {
      throwForcedDebugError();
      return request<BirdfeederState>('GET', '/birdfeeder/state');
    },
  },

  transfer: {
    /** GET /api/v1/transfer/export — настройки сервера одним файлом */
    async export(withSecrets: boolean): Promise<{files: Record<string, string>; skipped: string[]; withSecrets: boolean}> {
      return request('GET', `/transfer/export${withSecrets ? '?secrets=1' : ''}`);
    },
  },

  boards: {
    /** GET /api/v1/boards */
    async list(): Promise<Board[]> {
      throwForcedDebugError();
      return request<Board[]>('GET', '/boards');
    },
    /** GET /api/v1/boards/history */
    async history(): Promise<BoardHistory> {
      return request<BoardHistory>('GET', '/boards/history', undefined, {timeoutMs: 60_000});
    },
    /** GET /api/v1/boards/firmware */
    async firmware(): Promise<{available: boolean; canFlash: boolean}> {
      return request('GET', '/boards/firmware');
    },
    /** POST /api/v1/boards/:id/firmware — тело запроса — файл прошивки */
    async flash(id: string, file: Blob): Promise<{jobId: string}> {
      return upload<{jobId: string}>(`/boards/${encodeURIComponent(id)}/firmware`, file);
    },
  },

  climate: {
    /** GET /api/v1/climate/sensors */
    async getSensors(): Promise<ClimateSensor[]> {
      throwForcedDebugError();
      return request<ClimateSensor[]>('GET', '/climate/sensors');
    },

    /** GET /api/v1/climate/trends */
    async getTrends(): Promise<ClimateTrends> {
      throwForcedDebugError();
      return request<ClimateTrends>('GET', '/climate/trends');
    },

    /** GET /api/v1/climate/digest?day=2026-12-24 */
    async getDigest(day?: string): Promise<ClimateDigestReport> {
      throwForcedDebugError();
      return request<ClimateDigestReport>('GET', `/climate/digest${day ? `?day=${day}` : ''}`);
    },

    /** GET /api/v1/climate/sensors/:id/history?period=day|week */
    async getHistory(
      sensorId: ClimateSensor['id'],
      period: ClimateHistoryPeriod = 'day'
    ): Promise<ClimateHistoryPoint[]> {
      throwForcedDebugError();
      return request<ClimateHistoryPoint[]>('GET', `/climate/sensors/${sensorId}/history?period=${period}`);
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

    /** POST /api/v1/camera/share — ссылка на последний снимок на час */
    async share(): Promise<SnapshotShare & {capturedAt: string}> {
      return request('POST', '/camera/share');
    },
    /** GET /api/v1/camera/shares */
    async shares(): Promise<SnapshotShare[]> {
      return request<SnapshotShare[]>('GET', '/camera/shares');
    },
    /** DELETE /api/v1/camera/shares */
    async revokeShares(): Promise<ActionResult> {
      return request<ActionResult>('DELETE', '/camera/shares');
    },

    /** Переключатель трансляции на экране. */
    canStream: true,

    /** POST /api/v1/camera/stream */
    async setStream(enabled: boolean): Promise<ActionResult> {
      throwForcedDebugError();
      return request<ActionResult>('POST', '/camera/stream', {enabled});
    },

    /** GET /api/v1/camera/videos — записи и ход идущей */
    async getVideos(): Promise<CameraVideos> {
      throwForcedDebugError();
      return request<CameraVideos>('GET', '/camera/videos');
    },

    /** POST /api/v1/camera/video — отвечает сразу; ход читается по getVideos */
    async recordVideo(seconds: number): Promise<ActionResult> {
      throwForcedDebugError();
      return request<ActionResult>('POST', '/camera/video', {seconds});
    },

    /** Адрес файла записи для <video>: вход проверяется по cookie. */
    videoUrl(name: string): string {
      return `/api/v1/camera/videos/${encodeURIComponent(name)}`;
    },

    /** DELETE /api/v1/camera/videos/:name */
    async deleteVideo(name: string): Promise<ActionResult> {
      throwForcedDebugError();
      return request<ActionResult>('DELETE', `/camera/videos/${encodeURIComponent(name)}`);
    },
  },

  docker: {
    /** GET /api/v1/docker/containers */
    async list(): Promise<DockerContainer[]> {
      throwForcedDebugError();
      return request<DockerContainer[]>('GET', '/docker/containers');
    },

    /** Кнопки запуска, остановки и перезапуска на экране. */
    canControl: true,

    /** POST /api/v1/docker/containers/:id/start */
    async start(id: string): Promise<ActionResult> {
      throwForcedDebugError();
      return request<ActionResult>('POST', `/docker/containers/${encodeURIComponent(id)}/start`, undefined, {timeoutMs: 60_000});
    },

    /** POST /api/v1/docker/containers/:id/stop */
    async stop(id: string): Promise<ActionResult> {
      throwForcedDebugError();
      return request<ActionResult>('POST', `/docker/containers/${encodeURIComponent(id)}/stop`, undefined, {timeoutMs: 60_000});
    },

    /** POST /api/v1/docker/containers/:id/restart */
    async restart(id: string): Promise<ActionResult> {
      throwForcedDebugError();
      return request<ActionResult>('POST', `/docker/containers/${encodeURIComponent(id)}/restart`, undefined, {timeoutMs: 60_000});
    },

    /** GET /api/v1/docker/containers/:id/logs?lines=100|500|2000 */
    async logs(id: string, lines: DockerLogLines = 100): Promise<string[]> {
      throwForcedDebugError();
      return request<string[]>('GET', `/docker/containers/${encodeURIComponent(id)}/logs?lines=${lines}`, undefined, {timeoutMs: 30_000});
    },

    /** Журнал файлом (до 10 000 строк и 5 МБ): открывается обычной ссылкой, вход проверяется по cookie. */
    logFileUrl(id: string): string {
      return `/api/v1/docker/containers/${encodeURIComponent(id)}/logs/file`;
    },

    /** GET /api/v1/docker/images */
    /** GET /api/v1/docker/updates — последняя проверка новых версий */
    async updates(): Promise<ContainerUpdates> {
      return request<ContainerUpdates>('GET', '/docker/updates');
    },
    /** POST /api/v1/docker/updates/check — спросить реестры сейчас (около минуты) */
    async checkUpdates(): Promise<ContainerUpdates> {
      return request<ContainerUpdates>('POST', '/docker/updates/check');
    },
    /** POST /api/v1/docker/updates/:container — обновить один контейнер; долгое действие */
    async update(container: string): Promise<{jobId: string}> {
      return request<{jobId: string}>('POST', `/docker/updates/${encodeURIComponent(container)}`);
    },

    async images(): Promise<DockerImage[]> {
      return request<DockerImage[]>('GET', '/docker/images');
    },
  },

  daily: {
    async getWeather(): Promise<Weather> {
      return request<Weather>('GET', '/daily/weather');
    },
    async searchPlaces(query: string): Promise<WeatherPlace[]> {
      return request<WeatherPlace[]>('GET', `/daily/places?query=${encodeURIComponent(query)}`);
    },
    async setPlace(place: WeatherPlace): Promise<ActionResult> {
      return request<ActionResult>('PUT', '/daily/place', place);
    },
    async getRates(): Promise<ExchangeRates> {
      return request<ExchangeRates>('GET', '/daily/rates');
    },
  },

  external: {
    /** GET /api/v1/external */
    async get(): Promise<ExternalApiState> {
      return request<ExternalApiState>('GET', '/external');
    },

    /** PUT /api/v1/external — только суперпользователь */
    async setEnabled(id: string, enabled: boolean): Promise<ExternalApiState> {
      return request<ExternalApiState>('PUT', '/external', {enabled: {[id]: enabled}});
    },

    /** GET /api/v1/external/key — только суперпользователь */
    async getKey(): Promise<{key: string}> {
      return request<{key: string}>('GET', '/external/key');
    },

    /** POST /api/v1/external/key — новый ключ, прежний перестаёт работать */
    async renewKey(): Promise<{key: string; message: string}> {
      return request<{key: string; message: string}>('POST', '/external/key');
    },
  },

  voiceGuide() {
    return request<{text: string}>('GET', '/voice-guide');
  },

  shopping: {
    get() {
      return request<{items: ShoppingItem[]}>('GET', '/shopping');
    },
    add(title: string) {
      return request<{items: ShoppingItem[]}>('POST', '/shopping', {title});
    },
    done(id: string) {
      return request<{items: ShoppingItem[]}>('POST', '/shopping/done', {id});
    },
    undo(id: string) {
      return request<{items: ShoppingItem[]}>('POST', '/shopping/undo', {id});
    },
  },

  kettle: {
    get() {
      return request<KettleView>('GET', '/kettle');
    },
    run(action: 'boil' | 'warm' | 'stop') {
      return request<ActionResult>('POST', `/kettle/${action}`, undefined, {timeoutMs: 30_000});
    },
    saveSettings(settings: KettleSettings) {
      return request<ActionResult>('PUT', '/kettle/settings', settings);
    },
  },

  devices: {
    async getTv(): Promise<TvStatus> {
      return request<TvStatus>('GET', '/devices/tv');
    },
    async getPhone(): Promise<PhoneStatus> {
      return request<PhoneStatus>('GET', '/devices/phone');
    },
    async getSettings(): Promise<DevicesSettings> {
      return request<DevicesSettings>('GET', '/devices/settings');
    },
    async saveSettings(patch: {
      tvUrl?: string;
      phoneUrl?: string;
      names?: Partial<Record<DeviceId, string>>;
      hidden?: DeviceId[];
    }): Promise<ActionResult> {
      return request<ActionResult>('PUT', '/devices/settings', patch);
    },
  },

  stats: {
    /** GET /api/v1/stats/devices?days=7 — часы работы телевизоров, Xbox, чайника, света и розеток */
    getDevices(days = 7): Promise<DeviceStats> {
      return request<DeviceStats>('GET', `/stats/devices?days=${days}`);
    },
    /** GET /api/v1/stats/voice?days=7 — статистика голосовых команд */
    getVoice(days = 7): Promise<VoiceStats> {
      return request<VoiceStats>('GET', `/stats/voice?days=${days}`);
    },
  },

  services: {
    /** GET /api/v1/services — что из домашних служб отвечает */
    async get(): Promise<ServicesState> {
      return request<ServicesState>('GET', '/services');
    },
  },

  weekly: {
    /** GET /api/v1/weekly — за какие воскресенья есть отчёты */
    async days(): Promise<{days: string[]}> {
      return request<{days: string[]}>('GET', '/weekly');
    },
    /** GET /api/v1/weekly/report — без дня: за последние семь дней, на сейчас */
    async report(day?: string): Promise<WeeklyReport> {
      return request<WeeklyReport>('GET', `/weekly/report${day ? `?day=${day}` : ''}`, undefined, {timeoutMs: 120_000});
    },
  },

  journal: {
    /** GET /api/v1/journal — общий журнал действий, новые сверху */
    async list(): Promise<JournalEntry[]> {
      return request<JournalEntry[]>('GET', '/journal');
    },
    async put(entry: Omit<JournalEntry, 'timestamp' | 'user'>): Promise<void> {
      await request('POST', '/journal', entry);
    },
    async clear(): Promise<ActionResult> {
      return request<ActionResult>('DELETE', '/journal');
    },
    /** GET /api/v1/journal/notes — ключ: `j:<id записи>` или `n:<id уведомления>` */
    async notes(): Promise<Record<string, JournalNote>> {
      return request<Record<string, JournalNote>>('GET', '/journal/notes');
    },
    /** PUT /api/v1/journal/notes — пустой текст убирает заметку */
    async setNote(key: string, text: string): Promise<void> {
      await request('PUT', '/journal/notes', {key, text});
    },
    /** GET /api/v1/notifications/history — что сервер сообщал */
    async notifications(): Promise<SentNotification[]> {
      return request<SentNotification[]>('GET', '/notifications/history');
    },
    /** POST /api/v1/notifications/history/read — без ids отмечает все */
    async markNotificationsRead(ids?: string[]): Promise<{changed: number}> {
      return request<{changed: number}>('POST', '/notifications/history/read', ids ? {ids} : {});
    },
    /** POST /api/v1/notifications/history/delete — без ids очищает всё */
    async deleteNotifications(ids?: string[]): Promise<{removed: number}> {
      return request<{removed: number}>('POST', '/notifications/history/delete', ids ? {ids} : {});
    },
  },

  backups: {
    async get(): Promise<BackupsInfo> {
      return request<BackupsInfo>('GET', '/backups');
    },
    async run(): Promise<{jobId: string}> {
      return request<{jobId: string}>('POST', '/backups/run');
    },
    /** DELETE /api/v1/backups/local/:name или /remote/:name — только суперпользователь */
    async remove(place: 'local' | 'remote', name: string): Promise<ActionResult> {
      return request<ActionResult>('DELETE', `/backups/${place}/${encodeURIComponent(name)}`, undefined, {timeoutMs: 60_000});
    },
    /** GET /api/v1/backups/local/:name/index */
    async getIndex(name: string): Promise<{indexed: boolean; at: string | null}> {
      return request('GET', `/backups/local/${encodeURIComponent(name)}/index`);
    },

    /** POST /api/v1/backups/local/:name/index — прочитать оглавление копии */
    async buildIndex(name: string): Promise<{jobId: string}> {
      return request('POST', `/backups/local/${encodeURIComponent(name)}/index`);
    },

    /** GET /api/v1/backups/local/:name/files */
    async listFiles(name: string, options: {q?: string; dir?: string}): Promise<{entries: BackupEntry[]; more: boolean}> {
      const params = new URLSearchParams();
      if (options.q) params.set('q', options.q);
      if (options.dir) params.set('dir', options.dir);
      return request('GET', `/backups/local/${encodeURIComponent(name)}/files?${params}`, undefined, {timeoutMs: 60_000});
    },

    /** POST /api/v1/backups/local/:name/restore — достать файл или папку в отдельную папку */
    async restore(name: string, path: string): Promise<{jobId: string; destination: string}> {
      return request('POST', `/backups/local/${encodeURIComponent(name)}/restore`, {path});
    },

    async getSettings(): Promise<BackupSettings> {
      return request<BackupSettings>('GET', '/backups/settings');
    },
    /** PUT /api/v1/backups/settings — только суперпользователь */
    async saveSettings(settings: BackupSettings): Promise<BackupSettings> {
      return request<BackupSettings>('PUT', '/backups/settings', settings);
    },
    async getSchedule(): Promise<BackupSchedule> {
      return request<BackupSchedule>('GET', '/backups/schedule');
    },
    /** PUT /api/v1/backups/schedule — только суперпользователь */
    async saveSchedule(change: BackupScheduleChange): Promise<BackupSchedule> {
      return request<BackupSchedule>('PUT', '/backups/schedule', change);
    },
  },

  downloads: {
    async list(): Promise<DownloadItem[]> {
      return request<DownloadItem[]>('GET', '/downloads');
    },
    async add(url: string, format: DownloadItem['format'], quality: string): Promise<DownloadItem> {
      return request<DownloadItem>('POST', '/downloads', {url, format, quality});
    },
    async remove(id: string): Promise<ActionResult> {
      return request<ActionResult>('DELETE', `/downloads/${encodeURIComponent(id)}`);
    },
    /** Адрес готового файла: открывается обычной ссылкой, вход проверяется по cookie. */
    fileUrl(id: string): string {
      return `/api/v1/downloads/${encodeURIComponent(id)}/file`;
    },
    /** GET /api/v1/downloads/tool — версия yt-dlp */
    async tool(): Promise<DownloadTool> {
      return request<DownloadTool>('GET', '/downloads/tool');
    },
    /** POST /api/v1/downloads/update-tool — только суперпользователь; обновление идёт до пяти минут */
    async updateTool(): Promise<DownloadToolUpdate> {
      return request<DownloadToolUpdate>('POST', '/downloads/update-tool', undefined, {timeoutMs: 330_000});
    },
  },

  assistant: {
    async listSessions(): Promise<AssistantSessionSummary[]> {
      return request<AssistantSessionSummary[]>('GET', '/assistant/sessions');
    },
    async createSession(): Promise<AssistantSession> {
      return request<AssistantSession>('POST', '/assistant/sessions');
    },
    async getSession(id: string): Promise<AssistantSession> {
      return request<AssistantSession>('GET', `/assistant/sessions/${encodeURIComponent(id)}`);
    },
    async deleteSession(id: string): Promise<ActionResult> {
      return request<ActionResult>('DELETE', `/assistant/sessions/${encodeURIComponent(id)}`);
    },
    async updateSession(
      id: string,
      patch: Partial<Pick<AssistantSession, 'model' | 'effort' | 'title'>>
    ): Promise<AssistantSession> {
      return request<AssistantSession>('PATCH', `/assistant/sessions/${encodeURIComponent(id)}`, patch);
    },
    async send(id: string, text: string, attachments: AssistantAttachment[] = []): Promise<AssistantSession> {
      return request<AssistantSession>('POST', `/assistant/sessions/${encodeURIComponent(id)}/message`, {text, attachments});
    },
    /** Решения по предложенным действиям: выполнить или отклонить каждое. */
    async decide(id: string, decisions: {id: string; approve: boolean}[]): Promise<AssistantSession> {
      return request<AssistantSession>('POST', `/assistant/sessions/${encodeURIComponent(id)}/decide`, {decisions});
    },
    async getModels(): Promise<AssistantModels> {
      return request<AssistantModels>('GET', '/assistant/models');
    },
    async refreshPrices(): Promise<ActionResult> {
      return request<ActionResult>('POST', '/assistant/models/refresh');
    },
    async getUsage(): Promise<AssistantUsage> {
      return request<AssistantUsage>('GET', '/assistant/usage');
    },
    async getSettings(): Promise<AssistantSettingsView> {
      return request<AssistantSettingsView>('GET', '/assistant/settings');
    },
    /** Только суперпользователь. Новый ключ сначала проверяется. */
    async saveSettings(
      patch: Partial<Pick<AssistantSettingsView, 'model' | 'effort' | 'showThinking' | 'monthlyLimitUsd' | 'monthlyCreditUsd' | 'maxSteps'>> & {
        /** Ключ провайдера `provider`; null — удалить. */
        apiKey?: string | null;
        provider?: string;
      }
    ): Promise<ActionResult> {
      return request<ActionResult>('PUT', '/assistant/settings', patch);
    },
    async testKey(provider: string): Promise<ActionResult> {
      return request<ActionResult>('POST', '/assistant/settings/test', {provider});
    },
  },

  media: {
    /** GET /api/v1/media/spotify */
    async getSpotify(): Promise<SpotifySettings> {
      return request<SpotifySettings>('GET', '/media/spotify');
    },

    /** PUT /api/v1/media/spotify — только суперпользователь; ключи сначала проверяются */
    async saveSpotify(clientId: string, clientSecret: string): Promise<ActionResult> {
      return request<ActionResult>('PUT', '/media/spotify', {clientId, clientSecret});
    },

    /** POST /api/v1/media/spotify/test */
    async testSpotify(): Promise<ActionResult> {
      return request<ActionResult>('POST', '/media/spotify/test');
    },

    /** DELETE /api/v1/media/spotify */
    async clearSpotify(): Promise<ActionResult> {
      return request<ActionResult>('DELETE', '/media/spotify');
    },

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

    /** GET /api/v1/media/log — последние строки журнала плеера */
    async getLog(): Promise<{lines: string[]}> {
      throwForcedDebugError();
      return request<{lines: string[]}>('GET', '/media/log');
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
