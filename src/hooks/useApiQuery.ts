import {useCallback, useEffect, useRef, useState} from 'react';
import {ApiError} from '../api/client';
import {useApp} from '../context/AppContext';

interface CachedPayload<T> {
  data: T;
  updatedAt: number;
}

const CACHE_PREFIX = 'pi_control_cache_v2_';
const memoryCache = new Map<string, CachedPayload<unknown>>();
// Один и тот же запрос от нескольких блоков экрана уходит на сервер один раз.
const inFlight = new Map<string, Promise<unknown>>();

function readPersistentCache<T>(key: string): CachedPayload<T> | null {
  const inMem = memoryCache.get(key) as CachedPayload<T> | undefined;
  if (inMem) return inMem;
  try {
    const raw = localStorage.getItem(`${CACHE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedPayload<T>;
    if (parsed && typeof parsed.updatedAt === 'number' && parsed.data !== undefined) {
      memoryCache.set(key, parsed);
      return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writePersistentCache<T>(key: string, payload: CachedPayload<T>) {
  memoryCache.set(key, payload);
  try {
    localStorage.setItem(`${CACHE_PREFIX}${key}`, JSON.stringify(payload));
  } catch {
    // ignore storage errors
  }
}

export function clearQueryCache() {
  memoryCache.clear();
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.startsWith(CACHE_PREFIX)) {
        localStorage.removeItem(k);
      }
    }
  } catch {
    // ignore
  }
}

export interface ApiQueryState<T> {
  data: T | null;
  loading: boolean;
  isRefreshing: boolean;
  error: string | null;
  updatedAt: number | null;
  isStale: boolean;
  refetch: () => Promise<void>;
  setData: (next: T) => void;
}

export function useApiQuery<T>(
  cacheKey: string,
  fetcher: () => Promise<T>,
  options?: {autoRefresh?: boolean}
): ApiQueryState<T> {
  const {settings, isOnline, markUpdated, refreshTick, handleApiError, sessionExpired} =
    useApp();
  const autoRefresh = options?.autoRefresh ?? true;

  const initialOfflineCache =
    typeof navigator !== 'undefined' && !navigator.onLine
      ? readPersistentCache<T>(cacheKey)
      : (memoryCache.get(cacheKey) as CachedPayload<T> | undefined) ?? null;

  const [data, setDataState] = useState<T | null>(initialOfflineCache?.data ?? null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(
    initialOfflineCache?.updatedAt ?? null
  );
  const [loading, setLoading] = useState<boolean>(initialOfflineCache === null);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [isStale, setIsStale] = useState<boolean>(
    typeof navigator !== 'undefined' && !navigator.onLine && initialOfflineCache !== null
  );

  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const runFetch = useCallback(
    async (silent = false) => {
      if (sessionExpired) return;
      if (!silent) {
        if (data === null) {
          setLoading(true);
        } else {
          setIsRefreshing(true);
        }
      }

      try {
        let pending = inFlight.get(cacheKey) as Promise<T> | undefined;
        if (!pending) {
          pending = fetcherRef.current().finally(() => inFlight.delete(cacheKey));
          inFlight.set(cacheKey, pending);
        }
        const result = await pending;
        if (!mountedRef.current) return;
        const now = Date.now();
        setDataState(result);
        setUpdatedAt(now);
        setError(null);
        setIsStale(false);
        setLoading(false);
        setIsRefreshing(false);
        writePersistentCache(cacheKey, {data: result, updatedAt: now});
        markUpdated();
      } catch (err) {
        if (!mountedRef.current) return;
        const message = handleApiError(err, {silentForbidden: silent});
        // Сбой сети или сервера не стирает уже показанные данные: они помечаются устаревшими.
        const isTransientError =
          err instanceof ApiError &&
          (err.code === 'OFFLINE' || err.code === 'NETWORK' || err.code === 'SERVER');

        if (isTransientError) {
          const fallback = readPersistentCache<T>(cacheKey);
          if (fallback) {
            setDataState(fallback.data);
            setUpdatedAt(fallback.updatedAt);
            setIsStale(true);
            setError(null);
          } else {
            setError(message);
          }
        } else {
          setDataState(null);
          setIsStale(false);
          setError(message);
        }

        setLoading(false);
        setIsRefreshing(false);
      }
    },
    [cacheKey, data, handleApiError, markUpdated, sessionExpired]
  );

  useEffect(() => {
    void runFetch(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey, refreshTick]);

  useEffect(() => {
    if (isOnline && isStale) {
      void runFetch(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline]);

  useEffect(() => {
    if (!autoRefresh || settings.refreshIntervalMs <= 0 || !isOnline || sessionExpired) {
      return;
    }
    const timer = window.setInterval(() => {
      void runFetch(true);
    }, settings.refreshIntervalMs);
    return () => window.clearInterval(timer);
  }, [autoRefresh, settings.refreshIntervalMs, isOnline, sessionExpired, runFetch]);

  const setData = useCallback(
    (next: T) => {
      const now = Date.now();
      setDataState(next);
      setUpdatedAt(now);
      setIsStale(false);
      writePersistentCache(cacheKey, {data: next, updatedAt: now});
      markUpdated();
    },
    [cacheKey, markUpdated]
  );

  return {
    data,
    loading,
    isRefreshing,
    error,
    updatedAt,
    isStale,
    refetch: () => runFetch(false),
    setData,
  };
}
