import {createHash} from 'node:crypto';
import type {NextFunction, Request, RequestHandler, Response} from 'express';
import type {Role} from './config.ts';
import {sendError} from './errors.ts';
import {ACCESS_COOKIE, readCookie} from './session.ts';

export interface VerifiedUser {
  id: string;
  email: string;
}

export interface AuthUser extends VerifiedUser {
  role: Role;
}

/** Возвращает пользователя по токену или null, если токен недействителен или просрочен. */
export type TokenVerifier = (token: string) => Promise<VerifiedUser | null>;

/** Сервис входа недоступен или ответил неожиданно. */
export class AuthServiceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthServiceError';
  }
}

interface SupabaseVerifierOptions {
  supabaseUrl: string;
  anonKey: string;
  fetchImpl?: typeof fetch;
  /** Сколько миллисекунд помнить результат проверки токена. */
  cacheTtlMs?: number;
  timeoutMs?: number;
  now?: () => number;
}

/**
 * Проверяет токен через Supabase Auth (`GET /auth/v1/user`).
 * Подпись и срок действия проверяет сам Supabase, секрет подписи серверу не нужен.
 */
export function createSupabaseVerifier(options: SupabaseVerifierOptions): TokenVerifier {
  const fetchImpl = options.fetchImpl ?? fetch;
  const cacheTtlMs = options.cacheTtlMs ?? 30_000;
  const timeoutMs = options.timeoutMs ?? 5_000;
  const now = options.now ?? Date.now;
  const cache = new Map<string, {user: VerifiedUser; expiresAt: number}>();

  return async (token) => {
    const key = createHash('sha256').update(token).digest('hex');
    const cached = cache.get(key);
    if (cached && cached.expiresAt > now()) {
      return cached.user;
    }
    cache.delete(key);

    let response: globalThis.Response;
    try {
      response = await fetchImpl(`${options.supabaseUrl}/auth/v1/user`, {
        headers: {apikey: options.anonKey, authorization: `Bearer ${token}`},
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new AuthServiceError(
        `Supabase Auth недоступен: ${error instanceof Error ? error.message : String(error)}`
      );
    }

    if (response.status === 401 || response.status === 403) {
      return null;
    }
    if (!response.ok) {
      throw new AuthServiceError(`Supabase Auth ответил ${response.status}`);
    }

    const body = (await response.json()) as {id?: unknown; email?: unknown};
    if (typeof body.id !== 'string' || typeof body.email !== 'string' || !body.email) {
      return null;
    }

    const user: VerifiedUser = {id: body.id, email: body.email.toLowerCase()};
    // Кэш не растёт бесконечно: при переполнении сбрасывается целиком.
    if (cache.size >= 500) {
      cache.clear();
    }
    cache.set(key, {user, expiresAt: now() + cacheTtlMs});
    return user;
  };
}

/** Заголовок, обязательный для изменяющих запросов при входе по cookie. */
export const CSRF_HEADER = 'x-pi-control';

function readBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match ? match[1] : null;
}

export function getUser(res: Response): AuthUser {
  const user = res.locals.user as AuthUser | undefined;
  if (!user) {
    throw new Error('getUser вызван до проверки входа');
  }
  return user;
}

/** Пропускает только запросы с действительным токеном пользователя из списка доступа. */
export function createAuthMiddleware(
  verifier: TokenVerifier,
  roles: ReadonlyMap<string, Role>
): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    const bearer = readBearerToken(req);
    const token = bearer ?? readCookie(req, ACCESS_COOKIE);
    if (!token) {
      sendError(res, 401, 'UNAUTHORIZED', 'Требуется вход');
      return;
    }

    // Защита от подделки запросов с чужих сайтов: изменяющий запрос по cookie
    // должен нести заголовок, который чужая страница без разрешения поставить не может.
    const safeMethod = req.method === 'GET' || req.method === 'HEAD';
    if (!bearer && !safeMethod && req.headers[CSRF_HEADER] !== '1') {
      sendError(res, 403, 'FORBIDDEN', 'Запрос отклонён');
      return;
    }

    let verified: VerifiedUser | null;
    try {
      verified = await verifier(token);
    } catch (error) {
      console.error('[auth]', error instanceof Error ? error.message : error);
      sendError(res, 502, 'SERVER', 'Сервис входа недоступен');
      return;
    }

    if (!verified) {
      sendError(res, 401, 'UNAUTHORIZED', 'Сессия истекла или токен недействителен');
      return;
    }

    const role = roles.get(verified.email.toLowerCase());
    if (!role) {
      sendError(res, 403, 'FORBIDDEN', 'У этой учётной записи нет доступа');
      return;
    }

    res.locals.user = {...verified, role} satisfies AuthUser;
    next();
  };
}

/** Для действий, доступных только суперпользователю. */
export function requireSuperuser(_req: Request, res: Response, next: NextFunction): void {
  if (getUser(res).role !== 'superuser') {
    sendError(res, 403, 'FORBIDDEN', 'Действие доступно только суперпользователю');
    return;
  }
  next();
}
