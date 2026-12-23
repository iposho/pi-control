import {chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import path from 'node:path';

export interface SpotifyKeys {
  clientId: string;
  clientSecret: string;
}

export interface SpotifyKeyStore {
  get(): SpotifyKeys | null;
  set(keys: SpotifyKeys): void;
  clear(): void;
}

/** Ключи хранятся на сервере в файле, закрытом для других пользователей системы. */
export function createSpotifyKeyStore(filePath: string | null): SpotifyKeyStore {
  let keys: SpotifyKeys | null = null;
  if (filePath) {
    try {
      const stored = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<SpotifyKeys>;
      if (isKey(stored.clientId) && isKey(stored.clientSecret)) {
        keys = {clientId: stored.clientId, clientSecret: stored.clientSecret};
      }
    } catch {
      // Ключи ещё не заданы.
    }
  }
  return {
    get: () => keys,
    set(next) {
      keys = next;
      if (!filePath) return;
      mkdirSync(path.dirname(filePath), {recursive: true});
      writeFileSync(filePath, JSON.stringify(next), {mode: 0o600});
      chmodSync(filePath, 0o600);
    },
    clear() {
      keys = null;
      if (filePath) rmSync(filePath, {force: true});
    },
  };
}

/** Client ID и Client Secret у Spotify — 32 шестнадцатеричных символа. */
export function isKey(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{32}$/i.test(value);
}

export interface TrackInfo {
  album: string | null;
  coverUrl: string | null;
}

export class SpotifyError extends Error {}

export interface SpotifyClient {
  /** Проверяет ключи: получает у Spotify токен. Текст ошибки можно показать человеку. */
  check(keys: SpotifyKeys): Promise<void>;
  /** Альбом и обложка трека; null — ключей нет или Spotify не ответил. */
  track(trackId: string): Promise<TrackInfo | null>;
}

export function createSpotifyClient(store: SpotifyKeyStore, doFetch: typeof fetch = fetch): SpotifyClient {
  let token: {value: string; expiresAt: number; clientId: string} | null = null;

  const requestToken = async (keys: SpotifyKeys): Promise<{value: string; expiresIn: number}> => {
    let response: Response;
    try {
      response = await doFetch('https://accounts.spotify.com/api/token', {
        method: 'POST',
        headers: {
          authorization: `Basic ${Buffer.from(`${keys.clientId}:${keys.clientSecret}`).toString('base64')}`,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: 'grant_type=client_credentials',
        signal: AbortSignal.timeout(8_000),
      });
    } catch {
      throw new SpotifyError('Spotify не отвечает. Проверьте интернет на сервере и повторите.');
    }
    if (response.status === 400 || response.status === 401) {
      throw new SpotifyError('Spotify не принял ключи: проверьте Client ID и Client Secret.');
    }
    if (!response.ok) throw new SpotifyError(`Spotify ответил ошибкой ${response.status}.`);
    const body = (await response.json()) as {access_token?: unknown; expires_in?: unknown};
    if (typeof body.access_token !== 'string') throw new SpotifyError('Spotify вернул неожиданный ответ.');
    return {value: body.access_token, expiresIn: Number(body.expires_in) || 3600};
  };

  const known = new Map<string, TrackInfo>();

  return {
    async check(keys) {
      await requestToken(keys);
    },
    async track(trackId) {
      const keys = store.get();
      if (!keys) return null;
      const cached = known.get(`${keys.clientId}:${trackId}`);
      if (cached) return cached;
      try {
        if (!token || token.clientId !== keys.clientId || Date.now() > token.expiresAt) {
          const fresh = await requestToken(keys);
          token = {
            value: fresh.value,
            clientId: keys.clientId,
            expiresAt: Date.now() + (fresh.expiresIn - 60) * 1000,
          };
        }
        const response = await doFetch(
          `https://api.spotify.com/v1/tracks/${encodeURIComponent(trackId)}`,
          {headers: {authorization: `Bearer ${token.value}`}, signal: AbortSignal.timeout(8_000)}
        );
        if (response.status === 401) token = null;
        if (!response.ok) return null;
        const album = ((await response.json()) as {album?: {name?: unknown; images?: {url?: unknown}[]}}).album;
        const cover = album?.images?.[0]?.url;
        const info: TrackInfo = {
          album: typeof album?.name === 'string' ? album.name : null,
          coverUrl: typeof cover === 'string' && cover.startsWith('https://') ? cover : null,
        };
        if (known.size > 200) known.clear();
        known.set(`${keys.clientId}:${trackId}`, info);
        return info;
      } catch (error) {
        console.error('[media] Spotify:', error instanceof Error ? error.message : error);
        return null;
      }
    },
  };
}
