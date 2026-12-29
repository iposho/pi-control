/**
 * Конфигурация сервера Pi Control.
 * Значений по умолчанию для секретов и списков доступа нет: без них сервер не запускается.
 */

import os from 'node:os';
import path from 'node:path';
import {readHomeAssistantConfig} from './modules/devices/homeassistant.ts';
import type {HomeAssistantConfig} from './modules/devices/homeassistant.ts';
import {readTelegramTarget} from './modules/notifications/telegram.ts';
import type {TelegramTarget} from './modules/notifications/telegram.ts';

export type Role = 'superuser' | 'admin';

export interface ServerConfig {
  host: string;
  port: number;
  supabaseUrl: string;
  supabaseAnonKey: string;
  /** Почта (в нижнем регистре) → роль. Кого нет в списке, тот не входит. */
  roles: ReadonlyMap<string, Role>;
  /** Папка с собранным фронтендом; null — сервер отдаёт только API. */
  staticDir: string | null;
  /** Оценка расхода электричества: модель мощности и тариф. */
  energy: {
    model: {idleWatts: number; fullWatts: number; extraWatts: number};
    tariff: {day: number; night: number; dayStartsAt: number; nightStartsAt: number; currency: string};
  };
  /** Кормушка: адрес шлюза ESP32 и его токен; null — раздел выключен. */
  birdfeeder: {url: string; token: string} | null;
  /** Шлюз ESP32 на этом же сервере: через него платы получают прошивку. null — кнопки прошивки нет. */
  esp32Gateway: {envFile: string; baseUrl: string | null} | null;
  /** Публичный адрес сайта (https://…); нужен для push-уведомлений. null — они выключены. */
  publicUrl: string | null;
  /** Папка для служебных данных сервера (состояние задач). */
  dataDir: string;
  /** Резервные копии: где лежат, чем делаются и где искать их в облаке. */
  backups: {dir: string; command: string; remote: string; quotaRemote: string; /** Файл настроек, который читает скрипт копирования. */ settingsFile: string};
  /** Программа для скачивания видео. */
  ytDlpCommand: string;
  /** Куда писать администратору в Telegram о запуске и остановке; null — слать пушем. */
  telegram: TelegramTarget | null;
  /** Home Assistant: оттуда берётся состояние телевизоров и Xbox; null — не подключён. */
  homeAssistant: HomeAssistantConfig | null;
  /** Контейнер голосового спутника: из его логов собирается статистика команд; null — не собирать. */
  voiceContainer?: string | null;
  /** Файл базы Uptime Kuma (kuma.db); null — раздел «Сервисы» пуст. */
  uptimeKumaDb: string | null;
  camera: {
    /** Папка с постоянными снимками. */
    snapshotsDir: string;
    /** Скрипт, который делает снимок с камеры. */
    snapshotCommand: string;
    /** Интервал снимков по расписанию в минутах; 0 — выключено. */
    scheduleMinutes: number;
    /** Сколько последних снимков хранить. */
    keepSnapshots: number;
  };
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

function parseEmails(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.length > 0);
}

function requireValue(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key]?.trim();
  if (!value) {
    throw new ConfigError(`Не задана переменная окружения ${key}`);
  }
  return value;
}

function readInt(
  raw: string | undefined,
  name: string,
  fallback: number,
  min: number,
  max: number
): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ConfigError(`${name} должен быть целым числом от ${min} до ${max}`);
  }
  return value;
}

function readNumber(raw: string | undefined, name: string, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw.replace(',', '.'));
  if (!Number.isFinite(value) || value < 0 || value > 100_000) {
    throw new ConfigError(`${name} должен быть неотрицательным числом`);
  }
  return value;
}

function readPublicUrl(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigError('PUBLIC_URL должен быть адресом вида https://example.com');
  }
  if (url.protocol !== 'https:') throw new ConfigError('PUBLIC_URL должен начинаться с https://');
  return url.origin;
}

export function loadConfig(env: NodeJS.ProcessEnv): ServerConfig {
  const supabaseUrl = requireValue(env, 'SUPABASE_URL').replace(/\/+$/, '');
  const supabaseAnonKey = requireValue(env, 'SUPABASE_ANON_KEY');

  const superusers = parseEmails(env.SUPERUSER_EMAILS);
  if (superusers.length === 0) {
    throw new ConfigError('В SUPERUSER_EMAILS должен быть хотя бы один адрес');
  }

  const roles = new Map<string, Role>();
  for (const email of parseEmails(env.ADMIN_EMAILS)) {
    roles.set(email, 'admin');
  }
  // Суперпользователь перекрывает роль администратора, если адрес указан в обоих списках.
  for (const email of superusers) {
    roles.set(email, 'superuser');
  }

  const port = Number(env.PORT ?? 5060);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ConfigError('PORT должен быть числом от 1 до 65535');
  }

  return {
    host: env.HOST?.trim() || '127.0.0.1',
    port,
    supabaseUrl,
    supabaseAnonKey,
    roles,
    staticDir: env.STATIC_DIR?.trim() || 'dist',
    energy: {
      model: {
        idleWatts: readNumber(env.ENERGY_IDLE_WATTS, 'ENERGY_IDLE_WATTS', 2.7),
        fullWatts: readNumber(env.ENERGY_FULL_WATTS, 'ENERGY_FULL_WATTS', 6.4),
        extraWatts: readNumber(env.ENERGY_EXTRA_WATTS, 'ENERGY_EXTRA_WATTS', 1.5),
      },
      tariff: {
        day: readNumber(env.ENERGY_PRICE_DAY, 'ENERGY_PRICE_DAY', 46.48),
        night: readNumber(env.ENERGY_PRICE_NIGHT, 'ENERGY_PRICE_NIGHT', 36.48),
        dayStartsAt: readInt(env.ENERGY_DAY_STARTS_AT, 'ENERGY_DAY_STARTS_AT', 7, 0, 23),
        nightStartsAt: readInt(env.ENERGY_NIGHT_STARTS_AT, 'ENERGY_NIGHT_STARTS_AT', 23, 0, 23),
        currency: env.ENERGY_CURRENCY?.trim() || '֏',
      },
    },
    birdfeeder:
      env.BIRDFEEDER_URL?.trim() && env.BIRDFEEDER_TOKEN?.trim()
        ? {url: env.BIRDFEEDER_URL.trim(), token: env.BIRDFEEDER_TOKEN.trim()}
        : null,
    esp32Gateway: env.ESP32_GATEWAY_ENV_FILE?.trim()
      ? {envFile: env.ESP32_GATEWAY_ENV_FILE.trim(), baseUrl: env.ESP32_GATEWAY_URL?.trim() || null}
      : null,
    publicUrl: readPublicUrl(env.PUBLIC_URL),
    dataDir: env.DATA_DIR?.trim() || 'data',
    backups: {
      dir: env.BACKUP_DIR?.trim() || '/var/backups',
      command: env.BACKUP_COMMAND?.trim() || path.join(os.homedir(), 'bin', 'backup'),
      remote: env.BACKUP_REMOTE?.trim() || '',
      quotaRemote: env.BACKUP_QUOTA_REMOTE?.trim() || '',
      // Скрипт копирования запускается из cron, поэтому путь к его настройкам — полный.
      settingsFile: path.resolve(env.BACKUP_SETTINGS_FILE?.trim() || path.join(env.DATA_DIR?.trim() || 'data', 'backup-settings.env')),
    },
    ytDlpCommand: env.YTDLP_PATH?.trim() || 'yt-dlp',
    telegram: readTelegramTarget(env),
    homeAssistant: readHomeAssistantConfig(env),
    voiceContainer: env.VOICE_LOG_CONTAINER?.trim() || 'linux-voice-assistant-linux-voice-assistant-1',
    uptimeKumaDb: env.UPTIME_KUMA_DB?.trim() || null,
    camera: {
      snapshotsDir:
        env.CAMERA_SNAPSHOTS_DIR?.trim() || path.join(os.homedir(), 'Pictures', 'Snapshots'),
      snapshotCommand:
        env.CAMERA_SNAPSHOT_COMMAND?.trim() || path.join(os.homedir(), 'bin', 'camera-snapshot'),
      scheduleMinutes: readInt(env.CAMERA_SCHEDULE_MINUTES, 'CAMERA_SCHEDULE_MINUTES', 15, 0, 1440),
      keepSnapshots: readInt(env.CAMERA_KEEP_SNAPSHOTS, 'CAMERA_KEEP_SNAPSHOTS', 10, 1, 1000),
    },
  };
}
