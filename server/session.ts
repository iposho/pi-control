import express from 'express';
import type {Request, Response, Router} from 'express';
import type {Role} from './config.ts';
import {sendError} from './errors.ts';

/**
 * Сессия хранится в cookie, недоступных скриптам страницы (HttpOnly),
 * поэтому токены Supabase не попадают в JavaScript и localStorage.
 */
export const ACCESS_COOKIE = 'pc_at';
export const REFRESH_COOKIE = 'pc_rt';
const REFRESH_PATH = '/api/v1/auth';
const REFRESH_MAX_AGE_S = 30 * 24 * 60 * 60;

export interface SupabaseSession {
  accessToken: string;
  refreshToken: string;
  expiresInS: number;
  user: {id: string; email: string};
}

/** Клиент Supabase Auth: null — учётные данные или токен отвергнуты. */
export interface AuthGateway {
  signIn(email: string, password: string): Promise<SupabaseSession | null>;
  refresh(refreshToken: string): Promise<SupabaseSession | null>;
  signOut(accessToken: string): Promise<void>;
}

export class AuthGatewayError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthGatewayError';
  }
}

interface GatewayOptions {
  supabaseUrl: string;
  anonKey: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function createSupabaseGateway(options: GatewayOptions): AuthGateway {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 8_000;

  const call = async (path: string, init: {body?: unknown; bearer?: string}) => {
    try {
      return await fetchImpl(`${options.supabaseUrl}/auth/v1${path}`, {
        method: 'POST',
        headers: {
          apikey: options.anonKey,
          'content-type': 'application/json',
          ...(init.bearer ? {authorization: `Bearer ${init.bearer}`} : {}),
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new AuthGatewayError(
        `Supabase Auth недоступен: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  };

  const toSession = async (response: globalThis.Response): Promise<SupabaseSession | null> => {
    // 400/401/403/422 — неверные учётные данные или отозванный токен.
    if ([400, 401, 403, 422].includes(response.status)) return null;
    if (!response.ok) {
      throw new AuthGatewayError(`Supabase Auth ответил ${response.status}`);
    }
    const body = (await response.json()) as {
      access_token?: unknown;
      refresh_token?: unknown;
      expires_in?: unknown;
      user?: {id?: unknown; email?: unknown};
    };
    if (
      typeof body.access_token !== 'string' ||
      typeof body.refresh_token !== 'string' ||
      typeof body.user?.id !== 'string' ||
      typeof body.user?.email !== 'string'
    ) {
      throw new AuthGatewayError('Supabase Auth вернул неожиданный ответ');
    }
    return {
      accessToken: body.access_token,
      refreshToken: body.refresh_token,
      expiresInS: typeof body.expires_in === 'number' ? body.expires_in : 3600,
      user: {id: body.user.id, email: body.user.email.toLowerCase()},
    };
  };

  return {
    async signIn(email, password) {
      return toSession(await call('/token?grant_type=password', {body: {email, password}}));
    },
    async refresh(refreshToken) {
      return toSession(
        await call('/token?grant_type=refresh_token', {body: {refresh_token: refreshToken}})
      );
    },
    async signOut(accessToken) {
      await call('/logout', {bearer: accessToken});
    },
  };
}

export function readCookie(req: Request, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) {
      try {
        return decodeURIComponent(part.slice(index + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

function setSessionCookies(req: Request, res: Response, session: SupabaseSession): void {
  // Secure ставится, когда запрос пришёл по HTTPS (через туннель); локально по HTTP — нет.
  const base = {httpOnly: true, secure: req.secure, sameSite: 'strict' as const};
  res.cookie(ACCESS_COOKIE, session.accessToken, {
    ...base,
    path: '/api',
    maxAge: session.expiresInS * 1000,
  });
  res.cookie(REFRESH_COOKIE, session.refreshToken, {
    ...base,
    path: REFRESH_PATH,
    maxAge: REFRESH_MAX_AGE_S * 1000,
  });
}

function clearSessionCookies(req: Request, res: Response): void {
  const base = {httpOnly: true, secure: req.secure, sameSite: 'strict' as const};
  res.clearCookie(ACCESS_COOKIE, {...base, path: '/api'});
  res.clearCookie(REFRESH_COOKIE, {...base, path: REFRESH_PATH});
}

/** Ограничение числа неудачных попыток входа с одного адреса. */
export function createAttemptLimiter(options: {
  maxFailures: number;
  windowMs: number;
  now?: () => number;
}) {
  const now = options.now ?? Date.now;
  const failures = new Map<string, number[]>();
  const recent = (key: string) =>
    (failures.get(key) ?? []).filter((time) => now() - time < options.windowMs);

  return {
    isBlocked(key: string): boolean {
      return recent(key).length >= options.maxFailures;
    },
    recordFailure(key: string): void {
      if (failures.size > 5000) failures.clear();
      failures.set(key, [...recent(key), now()]);
    },
    reset(key: string): void {
      failures.delete(key);
    },
  };
}

export interface SessionRouterOptions {
  gateway: AuthGateway;
  roles: ReadonlyMap<string, Role>;
  limiter?: ReturnType<typeof createAttemptLimiter>;
}

/** Маршруты `/api/v1/auth/*`: вход, обновление сессии, выход. Доступны без входа. */
export function createSessionRouter(options: SessionRouterOptions): Router {
  const router = express.Router();
  const limiter =
    options.limiter ?? createAttemptLimiter({maxFailures: 5, windowMs: 15 * 60 * 1000});

  router.use(express.json({limit: '4kb'}));

  const gatewayFailed = (res: Response, error: unknown) => {
    console.error('[auth]', error instanceof Error ? error.message : error);
    sendError(res, 502, 'SERVER', 'Сервис входа недоступен');
  };

  /** POST /api/v1/auth/login */
  router.post('/login', async (req, res) => {
    const clientKey = req.ip ?? 'unknown';
    if (limiter.isBlocked(clientKey)) {
      sendError(res, 429, 'RATE_LIMITED', 'Слишком много попыток. Повторите через 15 минут');
      return;
    }

    const body = (req.body ?? {}) as {email?: unknown; password?: unknown};
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!email || !password || email.length > 254 || password.length > 1024) {
      sendError(res, 400, 'BAD_REQUEST', 'Укажите почту и пароль');
      return;
    }

    let session: SupabaseSession | null;
    try {
      session = await options.gateway.signIn(email, password);
    } catch (error) {
      gatewayFailed(res, error);
      return;
    }

    const role = session ? options.roles.get(session.user.email) : undefined;
    if (!session || !role) {
      // Один ответ и для неверного пароля, и для учётной записи без доступа:
      // по нему нельзя узнать, существует ли такой пользователь.
      limiter.recordFailure(clientKey);
      if (session) {
        await options.gateway.signOut(session.accessToken).catch(() => {});
      }
      sendError(res, 401, 'UNAUTHORIZED', 'Неверная почта или пароль');
      return;
    }

    limiter.reset(clientKey);
    setSessionCookies(req, res, session);
    res.json({user: {id: session.user.id, email: session.user.email, role}});
  });

  /** POST /api/v1/auth/refresh */
  router.post('/refresh', async (req, res) => {
    const refreshToken = readCookie(req, REFRESH_COOKIE);
    if (!refreshToken) {
      sendError(res, 401, 'UNAUTHORIZED', 'Требуется вход');
      return;
    }

    let session: SupabaseSession | null;
    try {
      session = await options.gateway.refresh(refreshToken);
    } catch (error) {
      gatewayFailed(res, error);
      return;
    }

    const role = session ? options.roles.get(session.user.email) : undefined;
    if (!session || !role) {
      clearSessionCookies(req, res);
      sendError(res, 401, 'UNAUTHORIZED', 'Сессия истекла');
      return;
    }

    setSessionCookies(req, res, session);
    res.json({user: {id: session.user.id, email: session.user.email, role}});
  });

  /** POST /api/v1/auth/logout */
  router.post('/logout', async (req, res) => {
    const accessToken = readCookie(req, ACCESS_COOKIE);
    if (accessToken) {
      // Выход на стороне Supabase — по возможности; cookie снимаются в любом случае.
      await options.gateway.signOut(accessToken).catch(() => {});
    }
    clearSessionCookies(req, res);
    res.json({ok: true});
  });

  return router;
}
