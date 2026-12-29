import {cleanSetup, DEFAULT_HOME_TILES, type HomeTilesSetup} from '../screens/home-tiles';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {api, ApiError} from '../api/client';

export type ThemeMode = 'dark' | 'light' | 'system';

/**
 * Вид экранов. Меняет подачу, а не данные:
 * tables — выводы и таблицы; text — экран как записка словами, отмена вместо вопроса;
 * charts — у каждой цифры график за сутки и полоса нормы;
 * tj — серый холст, белые скруглённые листы и синий акцент;
 * minimal — чистый монохром, нулевые скругления, тонкие линии без теней.
 */
export type LayoutMode = 'tables' | 'text' | 'charts' | 'tj' | 'minimal' | 'dashboard' | 'avant';
export const LAYOUT_MODES: LayoutMode[] = ['tables', 'text', 'charts', 'tj', 'minimal', 'dashboard', 'avant'];
/** Цвет системной полосы над приложением: [светлая тема, тёмная]. Тот же список — в index.html. */
export const LAYOUT_THEME_COLOR: Record<LayoutMode, [string, string]> = {
  tables: ['#ffffff', '#141414'],
  text: ['#ffffff', '#000000'],
  charts: ['#ffffff', '#111111'],
  tj: ['#f0f0f0', '#121212'],
  minimal: ['#c0c0c0', '#2b2b2b'],
  dashboard: ['#f6f7f9', '#0b0d12'],
  avant: ['#ffd800', '#000000'],
};

export interface NotificationSettings {
  highCpuTemp: boolean;
  highCo2: boolean;
  containerStopped: boolean;
  systemUpdates: boolean;
  serverLifecycle: boolean;
  /** Вечерняя сводка климата. Выключена по умолчанию: такую же шлёт в Telegram бот. */
  climateDigest: boolean;
  /** Отчёты системных скриптов: резервная копия, проверка здоровья и другие. */
  scripts: boolean;
  /** Отчёт за неделю, по воскресеньям утром. */
  weeklyReport: boolean;
  /** Чайник сообщил, что вода готова. */
  kettleReady: boolean;
  /** Расход холодильника заметно отличается от обычного. */
  fridgeAnomaly: boolean;
}

export interface AppSettings {
  theme: ThemeMode;
  layout: LayoutMode;
  refreshIntervalMs: number; // 0 = выключено
  notifications: NotificationSettings;
  /** Тихие часы на этом устройстве: несрочные уведомления ждут их конца. */
  quietHours: {enabled: boolean; from: string; to: string};
  /** Порядок блоков главной и что из них скрыто — на этом устройстве. */
  homeTiles: HomeTilesSetup;
}

export type ActionLogStatus = 'running' | 'success' | 'error';

export interface ActionLogEntry {
  id: string;
  action: string;
  module: string;
  timestamp: string;
  status: ActionLogStatus;
  result: string;
}

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  variant: 'success' | 'error' | 'info';
}

const SETTINGS_KEY = 'pi_control_settings_v1';
const LOG_KEY = 'pi_control_action_log_v1';

/** Экран из адреса: `#/system` → `system`, пустой адрес → главная. */
function readRouteFromHash(): string {
  if (typeof window === 'undefined') return 'home';
  const route = window.location.hash.replace(/^#\/?/, '').split(/[/?]/)[0];
  return route || 'home';
}

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  layout: 'tables',
  refreshIntervalMs: 15000,
  notifications: {
    highCpuTemp: true,
    highCo2: true,
    containerStopped: true,
    systemUpdates: false,
    serverLifecycle: true,
    climateDigest: false,
    scripts: true,
    weeklyReport: true,
    kettleReady: true,
    fridgeAnomaly: true,
  },
  quietHours: {enabled: false, from: '23:00', to: '08:00'},
  homeTiles: DEFAULT_HOME_TILES,
};

// Выдуманных записей в журнале нет: пока ничего не делали, он пуст.
const INITIAL_LOGS: ActionLogEntry[] = [];

/** Отправляет запись в общий журнал на сервере. Нет связи — запись останется только на устройстве. */
function sendToJournal(entry: ActionLogEntry): void {
  api.journal
    .put({id: entry.id, action: entry.action, module: entry.module, status: entry.status, result: entry.result})
    .catch(() => {});
}

function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return cleanSettings(JSON.parse(raw));
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** Приводит настройки из хранилища или из файла к известному виду: незнакомое отбрасывается. */
export function cleanSettings(raw: unknown): AppSettings {
  {
    const parsed = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<AppSettings>;
    return {
      theme: parsed.theme ?? DEFAULT_SETTINGS.theme,
      layout: LAYOUT_MODES.includes(parsed.layout as LayoutMode) ? (parsed.layout as LayoutMode) : DEFAULT_SETTINGS.layout,
      refreshIntervalMs:
        typeof parsed.refreshIntervalMs === 'number'
          ? parsed.refreshIntervalMs
          : DEFAULT_SETTINGS.refreshIntervalMs,
      notifications: {
        ...DEFAULT_SETTINGS.notifications,
        ...(parsed.notifications ?? {}),
      },
      quietHours: {...DEFAULT_SETTINGS.quietHours, ...(parsed.quietHours ?? {})},
      homeTiles: cleanSetup(parsed.homeTiles),
    };
  }
}

function loadLogs(): ActionLogEntry[] {
  try {
    const raw = localStorage.getItem(LOG_KEY);
    if (!raw) return INITIAL_LOGS;
    const parsed = JSON.parse(raw);
    // Раньше журнал начинался с выдуманных записей-примеров; на устройствах они могли остаться.
    return Array.isArray(parsed)
      ? (parsed as ActionLogEntry[]).filter((entry) => !String(entry?.id).startsWith('seed-'))
      : INITIAL_LOGS;
  } catch {
    return INITIAL_LOGS;
  }
}

interface AppContextValue {
  settings: AppSettings;
  resolvedTheme: 'dark' | 'light';
  updateSettings: (patch: Partial<AppSettings>) => void;
  updateNotification: (key: keyof NotificationSettings, value: boolean) => void;
  actionLog: ActionLogEntry[];
  logAction: (entry: Omit<ActionLogEntry, 'id' | 'timestamp'>) => string;
  updateActionLog: (
    id: string,
    patch: Partial<Pick<ActionLogEntry, 'status' | 'result'>>
  ) => void;
  clearActionLog: () => void;
  toasts: ToastItem[];
  showToast: (toast: Omit<ToastItem, 'id'>) => void;
  dismissToast: (id: string) => void;
  isOnline: boolean;
  sessionExpired: boolean;
  clearSessionExpired: () => void;
  handleApiError: (err: unknown, options?: {silentForbidden?: boolean}) => string;
  lastUpdatedAt: number | null;
  markUpdated: () => void;
  refreshTick: number;
  triggerGlobalRefresh: () => void;
  navigateTo: (route: string) => void;
  currentRoute: string;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{children: React.ReactNode}> = ({children}) => {
  const [settings, setSettings] = useState<AppSettings>(loadSettings);
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : true
  );
  const [actionLog, setActionLog] = useState<ActionLogEntry[]>(loadLogs);
  const actionLogRef = useRef(actionLog);
  actionLogRef.current = actionLog;
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [sessionExpired, setSessionExpired] = useState<boolean>(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [refreshTick, setRefreshTick] = useState<number>(0);
  const [currentRoute, setCurrentRoute] = useState<string>(readRouteFromHash);

  const lastForbiddenToastRef = useRef<number>(0);

  const resolvedTheme: 'dark' | 'light' =
    settings.theme === 'system' ? (systemPrefersDark ? 'dark' : 'light') : settings.theme;

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  useEffect(() => {
    const isDark = resolvedTheme === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
    document.documentElement.dataset.layout = settings.layout;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      const themeColor = LAYOUT_THEME_COLOR[settings.layout][isDark ? 1 : 0];
      meta.setAttribute('content', themeColor);
    }
  }, [resolvedTheme, settings.layout]);

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // ignore quota errors
    }
  }, [settings]);

  useEffect(() => {
    try {
      localStorage.setItem(LOG_KEY, JSON.stringify(actionLog));
    } catch {
      // ignore quota errors
    }
  }, [actionLog]);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => ({...prev, ...patch}));
  }, []);

  const updateNotification = useCallback((key: keyof NotificationSettings, value: boolean) => {
    setSettings((prev) => ({
      ...prev,
      notifications: {...prev.notifications, [key]: value},
    }));
  }, []);

  const logAction = useCallback((entry: Omit<ActionLogEntry, 'id' | 'timestamp'>) => {
    const id = `act-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const next: ActionLogEntry = {
      ...entry,
      id,
      timestamp: new Date().toISOString(),
    };
    setActionLog((prev) => [next, ...prev].slice(0, 100));
    sendToJournal(next);
    return id;
  }, []);

  const updateActionLog = useCallback(
    (id: string, patch: Partial<Pick<ActionLogEntry, 'status' | 'result'>>) => {
      const current = actionLogRef.current.find((item) => item.id === id);
      if (current) sendToJournal({...current, ...patch});
      setActionLog((prev) =>
        prev.map((item) => (item.id === id ? {...item, ...patch} : item))
      );
    },
    []
  );

  const clearActionLog = useCallback(() => {
    setActionLog([]);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback((toast: Omit<ToastItem, 'id'>) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-2), {...toast, id}]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const handleApiError = useCallback(
    (err: unknown, options?: {silentForbidden?: boolean}): string => {
      if (err instanceof ApiError) {
        if (err.code === 'UNAUTHORIZED') {
          setSessionExpired(true);
          return err.message;
        }
        if (err.code === 'FORBIDDEN') {
          const now = Date.now();
          if (!options?.silentForbidden && now - lastForbiddenToastRef.current > 2500) {
            lastForbiddenToastRef.current = now;
            showToast({
              title: 'Недостаточно прав',
              description: err.message,
              variant: 'error',
            });
          }
          return 'Недостаточно прав';
        }
        return err.message;
      }
      return err instanceof Error ? err.message : 'Не удалось выполнить запрос';
    },
    [showToast]
  );

  const clearSessionExpired = useCallback(() => setSessionExpired(false), []);

  const markUpdated = useCallback(() => {
    setLastUpdatedAt(Date.now());
  }, []);

  const triggerGlobalRefresh = useCallback(() => {
    setRefreshTick((t) => t + 1);
  }, []);

  // У каждого экрана свой адрес: системная кнопка «Назад» возвращает на прошлый экран,
  // а не закрывает приложение.
  useEffect(() => {
    const onHashChange = () => {
      setCurrentRoute(readRouteFromHash());
      window.scrollTo({top: 0});
    };
    window.addEventListener('hashchange', onHashChange);
    // У новой записи истории запоминаем, откуда пришли: это нужно стрелке в шапке.
    const rememberFrom = (event: HashChangeEvent) => {
      if (window.history.state === null) window.history.replaceState({from: new URL(event.oldURL).hash}, '');
    };
    window.addEventListener('hashchange', rememberFrom);
    // Нажатие на push при открытом приложении: service worker просит перейти по адресу уведомления.
    const onWorkerMessage = (event: MessageEvent) => {
      const message = event.data as {type?: string; url?: string} | null;
      if (message?.type !== 'open-url' || typeof message.url !== 'string') return;
      const target = new URL(message.url, window.location.origin);
      if (target.origin === window.location.origin && target.hash) window.location.hash = target.hash;
    };
    navigator.serviceWorker?.addEventListener('message', onWorkerMessage);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
      window.removeEventListener('hashchange', rememberFrom);
      navigator.serviceWorker?.removeEventListener('message', onWorkerMessage);
    };
  }, []);

  const navigateTo = useCallback((route: string) => {
    const hash = route === 'home' ? '#/' : `#/${route}`;
    if (window.location.hash === hash) {
      window.scrollTo({top: 0});
      return;
    }
    window.location.hash = hash;
  }, []);

  const value = useMemo<AppContextValue>(
    () => ({
      settings,
      resolvedTheme,
      updateSettings,
      updateNotification,
      actionLog,
      logAction,
      updateActionLog,
      clearActionLog,
      toasts,
      showToast,
      dismissToast,
      isOnline,
      sessionExpired,
      clearSessionExpired,
      handleApiError,
      lastUpdatedAt,
      markUpdated,
      refreshTick,
      triggerGlobalRefresh,
      navigateTo,
      currentRoute,
    }),
    [
      settings,
      resolvedTheme,
      updateSettings,
      updateNotification,
      actionLog,
      logAction,
      updateActionLog,
      clearActionLog,
      toasts,
      showToast,
      dismissToast,
      isOnline,
      sessionExpired,
      clearSessionExpired,
      handleApiError,
      lastUpdatedAt,
      markUpdated,
      refreshTick,
      triggerGlobalRefresh,
      navigateTo,
      currentRoute,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp должен использоваться внутри AppProvider');
  }
  return ctx;
}
