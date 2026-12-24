import {chmod, mkdir, readFile, rename, writeFile} from 'node:fs/promises';
import path from 'node:path';
import type {BackupSettings} from '../../../src/api/client.ts';

/**
 * Настройки копирования: файл строк `КЛЮЧ=значение`, который читает скрипт копирования.
 * В файле нет кавычек и синтаксиса оболочки: скрипт разбирает его сам, без eval,
 * а сервер всё равно не пропускает ничего, кроме чисел, true/false и простых путей.
 */

const GIB = 1024 ** 3;

export const SETTINGS_HEADER = '# Создано Pi Control. Меняйте в приложении.';

export const DEFAULT_SETTINGS: BackupSettings = {
  keepDays: 3,
  maxArchiveBytes: 10 * GIB,
  minDriveFreeBytes: 2 * GIB,
  dockerVolumes: true,
  portainerVolume: false,
  supabaseData: true,
  supabaseVolumes: false,
  stopN8n: true,
  exclude: [],
};

export const LIMITS = {
  keepDays: [1, 30],
  maxArchiveBytes: [GIB, 100 * GIB],
  minDriveFreeBytes: [0, 50 * GIB],
  excludeLength: 200,
  excludeCount: 30,
} as const;

const NUMBERS = {
  KEEP_DAYS: 'keepDays',
  MAX_ARCHIVE_SIZE: 'maxArchiveBytes',
  MIN_DRIVE_FREE_SPACE: 'minDriveFreeBytes',
} as const;

const FLAGS = {
  BACKUP_DOCKER_VOLUMES: 'dockerVolumes',
  BACKUP_PORTAINER_VOLUME: 'portainerVolume',
  BACKUP_SUPABASE_DATA: 'supabaseData',
  BACKUP_SUPABASE_VOLUMES: 'supabaseVolumes',
  N8N_CONTAINER_STOP: 'stopN8n',
} as const;

const NUMBER_NAMES: Record<(typeof NUMBERS)[keyof typeof NUMBERS], string> = {
  keepDays: 'Срок хранения',
  maxArchiveBytes: 'Наибольший размер архива',
  minDriveFreeBytes: 'Запас места в облаке',
};

// Буквы любого алфавита, цифры, пробел и . _ - / @ +. Всё остальное оболочка могла бы понять по-своему.
const EXCLUDE_PATH = /^\/[\p{L}\p{N} ._\-/@+]*$/u;

/** Почему папку нельзя исключить; null — можно. */
export function excludeProblem(value: unknown): string | null {
  if (typeof value !== 'string') return 'Папка должна быть строкой';
  if (value.length === 0 || value.length > LIMITS.excludeLength) return `Путь к папке — от 1 до ${LIMITS.excludeLength} знаков`;
  if (!value.startsWith('/')) return 'Путь к папке должен быть полным и начинаться с «/»';
  if (!EXCLUDE_PATH.test(value)) return 'В пути к папке допустимы только буквы, цифры, пробел и знаки . _ - / @ +';
  if (value !== value.trim()) return 'Путь к папке не должен заканчиваться пробелом';
  if (value.split('/').includes('..')) return 'В пути к папке не должно быть «..»';
  return null;
}

const inRange = (value: unknown, [min, max]: readonly [number, number]): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;

export type Validated = {ok: true; settings: BackupSettings} | {ok: false; message: string};

/** Проверяет настройки, пришедшие из приложения. Лишние поля не принимаются молча — их просто нет в результате. */
export function validateSettings(input: unknown): Validated {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return {ok: false, message: 'Настройки не разобрать'};
  const body = input as Record<string, unknown>;
  const settings = {...DEFAULT_SETTINGS, exclude: [] as string[]};

  for (const field of Object.values(NUMBERS)) {
    const [min, max] = LIMITS[field];
    if (!inRange(body[field], LIMITS[field])) {
      const range = field === 'keepDays' ? `от ${min} до ${max} дней` : `от ${min / GIB} до ${max / GIB} ГБ`;
      return {ok: false, message: `${NUMBER_NAMES[field]}: ${range}`};
    }
    settings[field] = body[field] as number;
  }
  for (const field of Object.values(FLAGS)) {
    if (typeof body[field] !== 'boolean') return {ok: false, message: 'Выключатель должен быть включён или выключен'};
    settings[field] = body[field] as boolean;
  }
  if (!Array.isArray(body.exclude)) return {ok: false, message: 'Список исключённых папок не разобрать'};
  if (body.exclude.length > LIMITS.excludeCount) return {ok: false, message: `Исключить можно не больше ${LIMITS.excludeCount} папок`};
  for (const item of body.exclude) {
    const problem = excludeProblem(item);
    if (problem) return {ok: false, message: problem};
    if (!settings.exclude.includes(item as string)) settings.exclude.push(item as string);
  }
  return {ok: true, settings};
}

/** Настройки → текст файла. Непроверенные настройки не записываются: функция бросит ошибку. */
export function serializeSettings(input: BackupSettings): string {
  const checked = validateSettings(input);
  if (!checked.ok) throw new Error(checked.message);
  const {settings} = checked;
  const lines = [SETTINGS_HEADER];
  for (const [key, field] of Object.entries(NUMBERS)) lines.push(`${key}=${settings[field]}`);
  for (const [key, field] of Object.entries(FLAGS)) lines.push(`${key}=${settings[field]}`);
  for (const folder of settings.exclude) lines.push(`EXCLUDE=${folder}`);
  return `${lines.join('\n')}\n`;
}

/**
 * Текст файла → настройки. Читает снисходительно: непонятная строка или значение вне границ
 * не ломают экран, вместо них остаётся значение по умолчанию.
 */
export function parseSettings(text: string): BackupSettings {
  const settings = {...DEFAULT_SETTINGS, exclude: [] as string[]};
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    const at = line.indexOf('=');
    if (at <= 0) continue;
    const key = line.slice(0, at);
    const value = line.slice(at + 1);
    if (key in NUMBERS) {
      const field = NUMBERS[key as keyof typeof NUMBERS];
      const number = /^\d{1,15}$/.test(value) ? Number(value) : NaN;
      if (inRange(number, LIMITS[field])) settings[field] = number;
    } else if (key in FLAGS) {
      if (value === 'true' || value === 'false') settings[FLAGS[key as keyof typeof FLAGS]] = value === 'true';
    } else if (key === 'EXCLUDE') {
      if (excludeProblem(value) === null && settings.exclude.length < LIMITS.excludeCount && !settings.exclude.includes(value)) {
        settings.exclude.push(value);
      }
    }
  }
  return settings;
}

/** Настройки из файла; файла нет — значения по умолчанию. */
export async function readSettings(filePath: string): Promise<BackupSettings> {
  try {
    return parseSettings(await readFile(filePath, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {...DEFAULT_SETTINGS, exclude: []};
    throw error;
  }
}

/** Пишет файл целиком: сначала рядом, потом переименованием — скрипт никогда не увидит половину файла. */
export async function writeSettings(filePath: string, settings: BackupSettings): Promise<void> {
  const text = serializeSettings(settings);
  await mkdir(path.dirname(filePath), {recursive: true});
  const temporary = `${filePath}.${process.pid}.tmp`;
  await writeFile(temporary, text, {mode: 0o600});
  // Права из writeFile урезает umask и не меняет у уже существующего файла.
  await chmod(temporary, 0o600);
  await rename(temporary, filePath);
}
