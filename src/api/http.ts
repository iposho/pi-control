/**
 * Запросы к серверу Pi Control (`/api/v1/...`).
 * Сессия хранится в cookie, недоступных скриптам: токенов в коде страницы нет.
 */
import {ApiError} from './errors';

export type Role = 'superuser' | 'admin';

export interface SessionUser {
  id: string;
  email: string;
  role: Role;
}

const API_BASE = '/api/v1';
const REQUEST_TIMEOUT_MS = 15_000;

function isOffline(): boolean {
  return typeof navigator !== 'undefined' && !navigator.onLine;
}

async function send(
  method: string,
  path: string,
  body?: unknown,
  timeoutMs: number = REQUEST_TIMEOUT_MS
): Promise<Response> {
  if (isOffline()) {
    throw new ApiError(
      'Нет подключения к сети. Показаны последние сохранённые данные.',
      'OFFLINE'
    );
  }
  const headers: Record<string, string> = {accept: 'application/json'};
  if (body !== undefined) headers['content-type'] = 'application/json';
  // Служебный заголовок: сервер требует его для всех изменяющих запросов.
  if (method !== 'GET') headers['x-pi-control'] = '1';

  try {
    return await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new ApiError(
      isOffline() ? 'Нет подключения к сети' : 'Сервер не ответил',
      isOffline() ? 'OFFLINE' : 'NETWORK'
    );
  }
}

async function toApiError(response: Response): Promise<ApiError> {
  let message = '';
  try {
    const body = (await response.json()) as {error?: {message?: unknown}};
    if (typeof body.error?.message === 'string') message = body.error.message;
  } catch {
    // Ответ не в формате JSON — используем сообщение по коду состояния.
  }
  if (response.status === 401) {
    return new ApiError(message || 'Требуется вход', 'UNAUTHORIZED');
  }
  if (response.status === 403) {
    return new ApiError(message || 'Недостаточно прав', 'FORBIDDEN');
  }
  return new ApiError(message || `Ошибка сервера (${response.status})`, 'SERVER');
}

async function parseJson<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiError('Сервер вернул неожиданный ответ', 'SERVER');
  }
}

// Одновременные запросы ждут одно общее обновление сессии.
let refreshInFlight: Promise<boolean> | null = null;

function refreshSession(): Promise<boolean> {
  refreshInFlight ??= send('POST', '/auth/refresh')
    .then((response) => response.ok)
    .finally(() => {
      refreshInFlight = null;
    });
  return refreshInFlight;
}

/** Запрос от имени вошедшего пользователя. При 401 один раз обновляет сессию и повторяет. */
export async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  options?: {timeoutMs?: number}
): Promise<T> {
  let response = await send(method, path, body, options?.timeoutMs);
  if (response.status === 401 && (await refreshSession())) {
    response = await send(method, path, body, options?.timeoutMs);
  }
  if (!response.ok) throw await toApiError(response);
  return parseJson<T>(response);
}

export const sessionApi = {
  /** GET /api/v1/me */
  me(): Promise<SessionUser> {
    return request<SessionUser>('GET', '/me');
  },

  /** POST /api/v1/auth/login */
  async login(email: string, password: string): Promise<SessionUser> {
    const response = await send('POST', '/auth/login', {email, password});
    if (!response.ok) throw await toApiError(response);
    return (await parseJson<{user: SessionUser}>(response)).user;
  },

  /** POST /api/v1/auth/logout */
  async logout(): Promise<void> {
    await send('POST', '/auth/logout');
  },
};

/** Отправляет файл как есть (не JSON): так сервер получает прошивку платы. */
export async function upload<T>(path: string, file: Blob, timeoutMs = 60_000): Promise<T> {
  const once = () =>
    fetch(`${API_BASE}${path}`, {
      method: 'POST',
      headers: {accept: 'application/json', 'content-type': 'application/octet-stream', 'x-pi-control': '1'},
      body: file,
      credentials: 'same-origin',
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    }).catch(() => {
      throw new ApiError('Сервер не ответил', 'NETWORK');
    });
  let response = await once();
  if (response.status === 401 && (await refreshSession())) response = await once();
  if (!response.ok) throw await toApiError(response);
  return parseJson<T>(response);
}
