import {randomBytes} from 'node:crypto';

/** Ссылка на снимок живёт час. */
export const SHARE_TTL_MS = 60 * 60_000;
/** Больше стольких ссылок одновременно не бывает: самые старые гаснут. */
export const MAX_SHARES = 20;

export interface Share {
  token: string;
  /** Имя файла снимка. */
  name: string;
  expiresAt: number;
}

export interface ShareStore {
  create(name: string): Share;
  /** Имя снимка по ключу из ссылки; null — ссылки нет или её срок вышел. */
  resolve(token: string): string | null;
  active(): Share[];
  /** Гасит все ссылки сразу; возвращает, сколько их было. */
  revokeAll(): number;
}

export const isShareToken = (token: string) => /^[A-Za-z0-9_-]{32}$/.test(token);

/**
 * Ссылки хранятся только в памяти: перезапуск сервера гасит их все.
 * Ключ случайный и длинный, поэтому подобрать его нельзя; сам снимок по ссылке виден без входа.
 */
export function createShareStore(now: () => number = Date.now, ttlMs: number = SHARE_TTL_MS): ShareStore {
  let shares: Share[] = [];
  const alive = () => (shares = shares.filter((share) => share.expiresAt > now()));
  return {
    create(name) {
      const share = {token: randomBytes(24).toString('base64url'), name, expiresAt: now() + ttlMs};
      shares = [...alive(), share].slice(-MAX_SHARES);
      return share;
    },
    resolve(token) {
      if (!isShareToken(token)) return null;
      return alive().find((share) => share.token === token)?.name ?? null;
    },
    active: () => [...alive()],
    revokeAll() {
      const count = alive().length;
      shares = [];
      return count;
    },
  };
}
