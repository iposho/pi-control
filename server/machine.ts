import {randomBytes, timingSafeEqual} from 'node:crypto';
import {chmodSync, existsSync, readFileSync, writeFileSync} from 'node:fs';
import type {NextFunction, Request, Response} from 'express';
import {sendError} from './errors.ts';

/**
 * Ключ для программ на этом же сервере (cron-скрипты): им незачем входить как человеку.
 * Сервер создаёт ключ сам при первом запуске; прочитать файл может только владелец.
 */
export function loadMachineKey(file: string): string {
  if (existsSync(file)) {
    const saved = readFileSync(file, 'utf8').trim();
    if (saved.length >= 32) return saved;
  }
  const key = randomBytes(32).toString('hex');
  writeFileSync(file, `${key}\n`, {mode: 0o600});
  chmodSync(file, 0o600);
  return key;
}

export const MACHINE_KEY_HEADER = 'x-machine-key';

/** Запрос пришёл через туннель или иной прокси, а не с самого сервера. */
function cameFromOutside(req: Request): boolean {
  return ['cf-connecting-ip', 'cf-ray', 'x-forwarded-for', 'x-real-ip', 'forwarded'].some(
    (name) => req.headers[name] !== undefined
  );
}

/** Пускает только запросы с самого сервера и только с верным ключом. */
export function createMachineGuard(key: string | null) {
  return (req: Request, res: Response, next: NextFunction): void => {
    // Снаружи эти адреса выглядят так, будто их нет.
    if (key === null || cameFromOutside(req)) {
      sendError(res, 404, 'NOT_FOUND', 'Такого адреса в API нет');
      return;
    }
    const given = req.headers[MACHINE_KEY_HEADER];
    const a = Buffer.from(typeof given === 'string' ? given : '');
    const b = Buffer.from(key);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      sendError(res, 401, 'UNAUTHORIZED', 'Неверный ключ');
      return;
    }
    next();
  };
}
