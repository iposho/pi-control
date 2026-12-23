import React, {useEffect, useState} from 'react';
import {useAuth} from '../context/AuthContext';
import {
  Bell,
  Bug,
  ChevronDown,
  ChevronUp,
  Clock,
  LogOut,
  Monitor,
  Moon,
  Smartphone,
  Sun,
} from 'lucide-react';
import {api, type ApiErrorCode, type DebugConfig} from '../api/client';
import {
  disablePush,
  enablePush,
  getPushState,
  sendTestPush,
  syncPushPrefs,
  type PushState,
} from '../api/push';
import {AssistantSettings} from '../components/AssistantSettings';
import {SpotifySettings} from '../components/SpotifySettings';
import {PWAInstallButton} from '../components/PWAInstallButton';
import {
  useApp,
  type NotificationSettings,
  type ThemeMode,
} from '../context/AppContext';
import {clearQueryCache} from '../hooks/useApiQuery';

const THEME_OPTIONS: {
  value: ThemeMode;
  label: string;
  icon: React.FC<{className?: string}>;
}[] = [
  {value: 'dark', label: 'Тёмная', icon: Moon},
  {value: 'light', label: 'Светлая', icon: Sun},
  {value: 'system', label: 'Как в системе', icon: Monitor},
];

const INTERVAL_OPTIONS: {value: number; label: string}[] = [
  {value: 5000, label: '5 с'},
  {value: 15000, label: '15 с'},
  {value: 30000, label: '30 с'},
  {value: 60000, label: '60 с'},
  {value: 0, label: 'Выкл.'},
];

const NOTIFICATION_ITEMS: {
  key: keyof NotificationSettings;
  title: string;
  description: string;
}[] = [
  {
    key: 'highCpuTemp',
    title: 'Нагрев процессора',
    description: 'Предупреждать, если температура CPU выше 75 °C',
  },
  {
    key: 'highCo2',
    title: 'Качество воздуха (CO₂)',
    description: 'Уведомлять при превышении 1000 ppm на любом датчике',
  },
  {
    key: 'containerStopped',
    title: 'События Docker',
    description: 'Сообщать, если работавший контейнер остановился',
  },
  {
    key: 'systemUpdates',
    title: 'Обновления системы',
    description: 'Сообщать, когда появляются обновления пакетов',
  },
  {
    key: 'serverLifecycle',
    title: 'Запуск и остановка сервера',
    description: 'Сообщать, когда сервер останавливается, запускается или перезагружается',
  },
];

const DEBUG_ERRORS: {
  code: Exclude<ApiErrorCode, 'OFFLINE'>;
  title: string;
  description: string;
}[] = [
  {
    code: 'UNAUTHORIZED',
    title: 'UNAUTHORIZED (401)',
    description: 'Полноэкранное состояние «Сессия истекла»',
  },
  {
    code: 'FORBIDDEN',
    title: 'FORBIDDEN (403)',
    description: 'Тост «Недостаточно прав» при обращении к API',
  },
  {
    code: 'NETWORK',
    title: 'NETWORK',
    description: 'Сетевая ошибка с кнопкой «Повторить»',
  },
  {
    code: 'SERVER',
    title: 'SERVER (500)',
    description: 'Внутренняя ошибка сервера',
  },
];

const ToggleSwitch: React.FC<{
  checked: boolean;
  label: string;
  onChange: () => void;
}> = ({checked, label, onChange}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    onClick={onChange}
    className="flex h-11 w-14 shrink-0 items-center justify-end"
  >
    <span
      className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors ${
        checked ? 'bg-[#0D9488] dark:bg-[#14B8A6]' : 'bg-slate-300 dark:bg-slate-700'
      }`}
    >
      <span
        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-6' : 'translate-x-1'
        }`}
      />
    </span>
  </button>
);

export const SettingsScreen: React.FC = () => {
  const {
    settings,
    updateSettings,
    updateNotification,
    showToast,
    triggerGlobalRefresh,
  } = useApp();

  const {state: authState, signOut} = useAuth();
  const [signingOut, setSigningOut] = useState(false);
  const [pushState, setPushState] = useState<PushState | null>(null);
  const [pushBusy, setPushBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void getPushState().then((state) => {
      if (alive) setPushState(state);
    });
    return () => {
      alive = false;
    };
  }, []);

  const togglePush = async () => {
    if (pushBusy || pushState === null) return;
    setPushBusy(true);
    try {
      if (pushState === 'on') {
        await disablePush();
        setPushState('off');
        showToast({title: 'Уведомления на этом устройстве выключены', variant: 'info'});
      } else {
        const next = await enablePush(settings.notifications);
        setPushState(next);
        if (next === 'on') {
          showToast({title: 'Уведомления включены', variant: 'success'});
        } else if (next === 'denied') {
          showToast({
            title: 'Уведомления запрещены',
            description: 'Разрешите их для этого сайта в настройках браузера.',
            variant: 'error',
          });
        }
      }
    } catch (err) {
      showToast({
        title: 'Не удалось изменить уведомления',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    } finally {
      setPushBusy(false);
    }
  };

  const testPush = async () => {
    setPushBusy(true);
    try {
      await sendTestPush();
      showToast({title: 'Проверочное уведомление отправлено', variant: 'success'});
    } catch (err) {
      showToast({
        title: 'Не удалось отправить',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    } finally {
      setPushBusy(false);
    }
  };

  const changeNotification = (key: keyof NotificationSettings, value: boolean) => {
    updateNotification(key, value);
    void syncPushPrefs({...settings.notifications, [key]: value}).catch(() => {
      showToast({
        title: 'Выбор не сохранён на сервере',
        description: 'Проверьте связь и переключите ещё раз.',
        variant: 'error',
      });
    });
  };

  const pushHint =
    pushState === 'on'
      ? 'Приходят, даже когда приложение закрыто'
      : pushState === 'denied'
        ? 'Запрещены в настройках браузера для этого сайта'
        : pushState === 'unsupported'
          ? 'Недоступны в этом браузере. На iPhone сначала установите приложение на экран «Домой»'
          : 'Выключены на этом устройстве';
  const [debugOpen, setDebugOpen] = useState(false);
  const [debugState, setDebugState] = useState<DebugConfig>(() => api.debug.getConfig());

  const applyDebugPatch = (patch: Partial<DebugConfig>) => {
    api.debug.setConfig(patch);
    const next = api.debug.getConfig();
    setDebugState(next);
    clearQueryCache();
    triggerGlobalRefresh();
  };

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      {/* Тема оформления */}
      <section className="surface-card animate-card-enter rounded-[22px] p-5">
        <h2 className="text-base font-semibold text-slate-900 dark:text-[#EEF2F6]">
          Оформление
        </h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Выбор темы сохраняется между запусками приложения
        </p>

        <div className="mt-4 grid grid-cols-3 gap-2">
          {THEME_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = settings.theme === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => updateSettings({theme: opt.value})}
                className={`flex min-h-[68px] flex-col items-center justify-center gap-1.5 rounded-[14px] px-2 py-3 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-[#0D9488] text-white dark:bg-[#14B8A6] dark:text-[#071513]'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80 dark:bg-white/[0.06] dark:text-slate-300 dark:hover:bg-white/[0.1]'
                }`}
              >
                <Icon className="h-[18px] w-[18px]" />
                <span className="truncate whitespace-nowrap">{opt.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Интервал автообновления */}
      <section className="surface-card animate-card-enter rounded-[22px] p-5">
        <div className="flex items-center gap-2">
          <Clock className="h-4 w-4 text-[#0D9488] dark:text-[#2DD4BF]" />
          <h2 className="text-base font-semibold text-slate-900 dark:text-[#EEF2F6]">
            Интервал автообновления
          </h2>
        </div>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Как часто опрашивать показатели Raspberry Pi в фоне
        </p>

        <div className="mt-4 grid grid-cols-5 gap-1.5">
          {INTERVAL_OPTIONS.map((opt) => {
            const active = settings.refreshIntervalMs === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  updateSettings({refreshIntervalMs: opt.value});
                  showToast({
                    title:
                      opt.value === 0
                        ? 'Автообновление отключено'
                        : `Интервал обновления: ${opt.label}`,
                    variant: 'info',
                  });
                }}
                className={`min-h-[44px] rounded-[12px] text-xs font-medium tabular-nums transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#0D9488] text-white dark:bg-[#14B8A6] dark:text-[#071513]'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80 dark:bg-white/[0.06] dark:text-slate-300 dark:hover:bg-white/[0.1]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Уведомления */}
      <section className="surface-card animate-card-enter rounded-[22px] p-5">
        <div className="flex items-center gap-2">
          <Bell className="h-4 w-4 text-[#0D9488] dark:text-[#2DD4BF]" />
          <h2 className="text-base font-semibold text-slate-900 dark:text-[#EEF2F6]">
            Уведомления по событиям
          </h2>
        </div>

        <div className="mt-3 flex min-h-[64px] items-center justify-between gap-4 border-b border-slate-100 py-3 dark:border-white/[0.06]">
          <div className="min-w-0">
            <p className="text-sm font-medium text-slate-900 dark:text-[#EEF2F6]">
              Уведомления на этом устройстве
            </p>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{pushHint}</p>
            {pushState === 'on' && (
              <button
                type="button"
                onClick={() => void testPush()}
                disabled={pushBusy}
                className="mt-1 min-h-[32px] text-xs font-medium text-[#0D9488] disabled:opacity-50 dark:text-[#2DD4BF]"
              >
                Отправить проверочное
              </button>
            )}
          </div>
          {(pushState === 'on' || pushState === 'off') && (
            <ToggleSwitch
              checked={pushState === 'on'}
              label="Уведомления на этом устройстве"
              onChange={() => void togglePush()}
            />
          )}
        </div>

        <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
          {NOTIFICATION_ITEMS.map((item) => {
            const checked = settings.notifications[item.key];
            return (
              <div
                key={item.key}
                className="flex min-h-[64px] items-center justify-between gap-4 py-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 dark:text-[#EEF2F6]">
                    {item.title}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {item.description}
                  </p>
                </div>

                <ToggleSwitch
                  checked={checked}
                  label={item.title}
                  onChange={() => changeNotification(item.key, !checked)}
                />
              </div>
            );
          })}
        </div>
      </section>

      {/* Установка PWA на устройство */}
      <section className="surface-card animate-card-enter rounded-[22px] p-5">
        <div className="flex items-center gap-2">
          <Smartphone className="h-4 w-4 text-[#0D9488] dark:text-[#2DD4BF]" />
          <h2 className="text-base font-semibold text-slate-900 dark:text-[#EEF2F6]">
            Приложение на устройстве
          </h2>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          Установите Pi Control на главный экран, чтобы открывать пульт без адресной строки и
          просматривать последние данные без сети.
        </p>
        <div className="mt-4">
          <PWAInstallButton />
        </div>
      </section>

      <AssistantSettings />

      <SpotifySettings />

      {/* Учётная запись */}
      {authState.status === 'signedIn' && (
        <section className="surface-card animate-card-enter rounded-[22px] p-5">
          <h2 className="text-base font-semibold text-slate-900 dark:text-[#EEF2F6]">
            Учётная запись
          </h2>
          <p className="mt-1 truncate text-sm text-slate-600 dark:text-slate-300">
            {authState.user.email}
          </p>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {authState.user.role === 'superuser' ? 'Суперпользователь' : 'Администратор'}
          </p>
          <button
            type="button"
            disabled={signingOut}
            onClick={() => {
              setSigningOut(true);
              void signOut();
            }}
            className="mt-4 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-[14px] bg-slate-100 px-4 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-200/80 disabled:opacity-50 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:bg-white/[0.1]"
          >
            <LogOut className="h-4 w-4" />
            Выйти
          </button>
        </section>
      )}

      {/* Скрытый раздел «Отладка» для проверки ошибок и пустых состояний API */}
      <section className="pt-2">
        <button
          type="button"
          onClick={() => setDebugOpen((v) => !v)}
          aria-expanded={debugOpen}
          className="flex min-h-[44px] w-full items-center justify-between rounded-[14px] px-3 text-xs text-slate-400 transition-colors hover:text-slate-600 dark:text-slate-500 dark:hover:text-slate-300"
        >
          <span className="inline-flex items-center gap-2">
            <Bug className="h-3.5 w-3.5" />
            Отладка
          </span>
          {debugOpen ? (
            <ChevronUp className="h-4 w-4" />
          ) : (
            <ChevronDown className="h-4 w-4" />
          )}
        </button>

        {debugOpen && (
          <div className="surface-card animate-card-enter mt-2 space-y-5 rounded-[22px] p-5">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-[#EEF2F6]">
                Имитация ошибок API
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Включите переключатель, чтобы следующий запрос к API вернул выбранную ошибку.
              </p>

              <div className="mt-3 divide-y divide-slate-100 dark:divide-white/[0.06]">
                {DEBUG_ERRORS.map((item) => {
                  const active = debugState.forcedError === item.code;
                  return (
                    <div
                      key={item.code}
                      className="flex min-h-[58px] items-center justify-between gap-4 py-2.5"
                    >
                      <div className="min-w-0">
                        <p className="font-mono-data text-xs font-semibold text-slate-900 dark:text-[#EEF2F6]">
                          {item.title}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                          {item.description}
                        </p>
                      </div>
                      <ToggleSwitch
                        checked={active}
                        label={item.title}
                        onChange={() =>
                          applyDebugPatch({
                            forcedError: active ? null : item.code,
                          })
                        }
                      />
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="border-t border-slate-100 pt-4 dark:border-white/[0.06]">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-[#EEF2F6]">
                Отсутствующие данные сервера
              </h3>
              <div className="mt-2 divide-y divide-slate-100 dark:divide-white/[0.06]">
                {(
                  [
                    {
                      key: 'nullCpuTemp',
                      title: 'Температура CPU = null',
                      desc: 'Скрывает шкалу, статус и линию температуры',
                    },
                    {
                      key: 'emptySystemHistory',
                      title: 'Пустая история системы',
                      desc: 'Возвращает [] из api.system.getHistory()',
                    },
                    {
                      key: 'emptyCameraSnapshot',
                      title: 'Нет снимка камеры',
                      desc: 'snapshotUrl и capturedAt равны null',
                    },
                    {
                      key: 'nullMediaTrack',
                      title: 'Нет данных о треке',
                      desc: 'track равен null при запущенном плеере',
                    },
                  ] as const
                ).map((item) => (
                  <div
                    key={item.key}
                    className="flex min-h-[58px] items-center justify-between gap-4 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-900 dark:text-[#EEF2F6]">
                        {item.title}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {item.desc}
                      </p>
                    </div>
                    <ToggleSwitch
                      checked={debugState[item.key]}
                      label={item.title}
                      onChange={() =>
                        applyDebugPatch({[item.key]: !debugState[item.key]})
                      }
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
