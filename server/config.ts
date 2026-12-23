/**
 * Конфигурация сервера Pi Control.
 * Значений по умолчанию для секретов и списков доступа нет: без них сервер не запускается.
 */

import os from 'node:os';
import path from 'node:path';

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
  /** Папка для служебных данных сервера (состояние задач). */
  dataDir: string;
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
    dataDir: env.DATA_DIR?.trim() || 'data',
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
