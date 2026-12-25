import {existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {Router} from 'express';
import {requireSuperuser} from '../../auth.ts';
import {sendError} from '../../errors.ts';
import type {ServerModule} from '../types.ts';

/** Что из папки данных уезжает на другой сервер. */
export const PLAIN_FILES = [
  'devices.json',
  'lan-devices.json',
  'energy-settings.json',
  'energy-sockets.json',
  'energy.json',
  'kettle.json',
  'journal.json',
  'journal-notes.json',
  'daily.json',
  'disk-history.json',
  'assistant-prices.json',
  'assistant-usage.json',
  'backup-settings.env',
] as const;

/** Файлы с ключами и паролями: попадают в выгрузку только по явной просьбе. */
export const SECRET_FILES = ['assistant.json', 'spotify.json', 'external-api.json', 'push.json', 'machine-key'] as const;

/** Папки, которые уезжают целиком (только файлы .json внутри). */
export const PLAIN_DIRS = ['weekly'] as const;

export interface SettingsBundle {
  app: 'pi-control';
  format: 1;
  createdAt: string;
  withSecrets: boolean;
  /** Имя файла в папке данных → его содержимое текстом. */
  files: Record<string, string>;
  /** Файлы с ключами, которые в выгрузку не попали. */
  skipped: string[];
}

/** Собирает выгрузку из папки данных; отсутствующие файлы просто пропускаются. */
export function buildBundle(dataDir: string, withSecrets: boolean, now: Date = new Date()): SettingsBundle {
  const files: Record<string, string> = {};
  const take = (name: string) => {
    try {
      files[name] = readFileSync(path.join(dataDir, name), 'utf8');
    } catch {
      // Файла нет — раздел ещё не настраивали.
    }
  };
  PLAIN_FILES.forEach(take);
  for (const dir of PLAIN_DIRS) {
    try {
      readdirSync(path.join(dataDir, dir))
        .filter((name) => /^[\w.-]+\.json$/.test(name))
        .sort()
        .forEach((name) => take(`${dir}/${name}`));
    } catch {
      // Папки нет.
    }
  }
  const skipped: string[] = [];
  for (const name of SECRET_FILES) {
    if (withSecrets) take(name);
    else if (existsSync(path.join(dataDir, name))) skipped.push(name);
  }
  return {app: 'pi-control', format: 1, createdAt: now.toISOString(), withSecrets, files, skipped};
}

const ALLOWED = new Set<string>([...PLAIN_FILES, ...SECRET_FILES]);
const isAllowed = (name: string) => ALLOWED.has(name) || PLAIN_DIRS.some((dir) => new RegExp(`^${dir}/[\\w.-]+\\.json$`).test(name));

/**
 * Раскладывает выгрузку в папку данных нового сервера. Незнакомые имена не пишутся вовсе,
 * существующие файлы без force не трогаются. Возвращает, что записано и что пропущено.
 */
export function unpackBundle(raw: unknown, dataDir: string, force = false): {written: string[]; kept: string[]; refused: string[]} {
  const bundle = raw as Partial<SettingsBundle> | null;
  if (!bundle || bundle.app !== 'pi-control' || bundle.format !== 1 || typeof bundle.files !== 'object' || bundle.files === null) {
    throw new Error('Это не файл настроек Pi Control');
  }
  const result = {written: [] as string[], kept: [] as string[], refused: [] as string[]};
  for (const [name, text] of Object.entries(bundle.files)) {
    if (!isAllowed(name) || typeof text !== 'string') {
      result.refused.push(name);
      continue;
    }
    const target = path.join(dataDir, name);
    if (existsSync(target) && !force) {
      result.kept.push(name);
      continue;
    }
    mkdirSync(path.dirname(target), {recursive: true});
    // Ключи и пароли читает только владелец.
    writeFileSync(target, text, {mode: (SECRET_FILES as readonly string[]).includes(name) ? 0o600 : 0o644});
    result.written.push(name);
  }
  return result;
}

export function createTransferModule(dataDir: string | null): ServerModule {
  return {
    id: 'transfer',
    title: 'Перенос настроек',
    internal: true,
    createRouter() {
      const router = Router();
      /** GET /api/v1/transfer/export[?secrets=1] — настройки и накопленные данные одним файлом; только главный администратор */
      router.get('/export', requireSuperuser, (req, res) => {
        if (!dataDir) {
          sendError(res, 503, 'SERVER', 'У сервера нет папки данных — выгружать нечего');
          return;
        }
        res.setHeader('Cache-Control', 'no-store');
        res.json(buildBundle(dataDir, req.query.secrets === '1'));
      });
      return router;
    },
  };
}
