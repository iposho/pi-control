import React from 'react';
import {
  ChevronLeft,
  ClipboardList,
  LayoutGrid,
  MoreHorizontal,
  Settings,
  WifiOff,
} from 'lucide-react';
import {api, formatTimeShort} from './api/client';
import {ToastContainer} from './components/States';
import {AppProvider, useApp} from './context/AppContext';
import {AuthProvider, useAuth} from './context/AuthContext';
import {clearQueryCache} from './hooks/useApiQuery';
import {modules} from './modules';
import {HomeScreen} from './screens/HomeScreen';
import {LoginScreen} from './screens/LoginScreen';
import {LogScreen} from './screens/LogScreen';
import {MoreScreen} from './screens/MoreScreen';
import {SettingsScreen} from './screens/SettingsScreen';

const AppShell: React.FC = () => {
  const {currentRoute, navigateTo, isOnline, lastUpdatedAt, actionLog} = useApp();
  const {state: authState} = useAuth();

  // Динамическое распределение модулей из реестра для нижней мобильной панели
  const maxDirectMobileModules = modules.length > 4 ? 3 : modules.length;
  const directMobileModules = modules.slice(0, maxDirectMobileModules);
  const overflowModules = modules.slice(maxDirectMobileModules);
  const overflowIds = new Set(overflowModules.map((m) => m.id));

  const activeModule = modules.find((m) => m.id === currentRoute);

  const screenTitle =
    currentRoute === 'home'
      ? 'Pi Control'
      : currentRoute === 'log'
        ? 'Журнал действий'
        : currentRoute === 'settings'
          ? 'Настройки'
          : currentRoute === 'more'
            ? 'Ещё'
            : activeModule?.title ?? 'Pi Control';

  const isMoreActive =
    currentRoute === 'more' ||
    currentRoute === 'log' ||
    currentRoute === 'settings' ||
    overflowIds.has(currentRoute);

  const showMobileBack =
    currentRoute === 'log' ||
    currentRoute === 'settings' ||
    overflowIds.has(currentRoute);

  const renderContent = () => {
    if (currentRoute === 'home') return <HomeScreen />;
    if (currentRoute === 'log') return <LogScreen />;
    if (currentRoute === 'settings') return <SettingsScreen />;
    if (currentRoute === 'more') {
      return <MoreScreen overflowModules={overflowModules} />;
    }
    if (activeModule) {
      const ModuleScreen = activeModule.Screen;
      return <ModuleScreen />;
    }
    return <HomeScreen />;
  };

  return (
    <div className="min-h-dvh bg-[#F2F5F8] text-[#0F172A] dark:bg-[#0B0F14] dark:text-[#EEF2F6]">
      <ToastContainer />

      {/* Полоса «Нет соединения» вверху экрана */}
      {!isOnline && (
        <div
          role="status"
          className="sticky top-0 z-50 flex items-center justify-center gap-2 bg-amber-500 px-4 py-2 text-xs font-medium text-slate-950 pt-safe"
        >
          <WifiOff className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate tabular-nums">
            Нет соединения · Последние данные{' '}
            {lastUpdatedAt ? `от ${formatTimeShort(lastUpdatedAt)}` : 'из кэша'}
          </span>
        </div>
      )}

      <div className="flex min-h-dvh">
        {/* Боковая навигация на экранах от 1024px (lg) */}
        <aside className="hidden w-64 shrink-0 flex-col justify-between bg-white px-4 py-6 shadow-[1px_0_0_0_rgba(15,23,42,0.06)] dark:bg-[#10161F] dark:shadow-[1px_0_0_0_rgba(255,255,255,0.04)] lg:sticky lg:top-0 lg:flex lg:h-dvh">
          <div className="space-y-6">
            <button
              type="button"
              onClick={() => navigateTo('home')}
              className="flex items-center gap-3 px-2 text-left"
            >
              <img
                src="/icon.svg"
                alt="Pi Control"
                className="h-9 w-9 rounded-[11px]"
              />
              <div>
                <span className="block text-base font-bold tracking-tight text-slate-900 dark:text-[#EEF2F6]">
                  Pi Control
                </span>
                <span className="block text-xs text-slate-500 dark:text-slate-400">
                  Raspberry Pi 4
                </span>
              </div>
            </button>

            <nav aria-label="Основная навигация" className="space-y-1">
              <button
                type="button"
                onClick={() => navigateTo('home')}
                className={`flex min-h-[44px] w-full items-center gap-3 rounded-[13px] px-3 text-sm font-medium transition-colors whitespace-nowrap ${
                  currentRoute === 'home'
                    ? 'bg-[#0D9488]/12 text-[#0D9488] dark:bg-[#14B8A6]/15 dark:text-[#2DD4BF]'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/[0.05] dark:hover:text-white'
                }`}
              >
                <LayoutGrid className="h-[18px] w-[18px] shrink-0" />
                Главная
              </button>

              {modules.map((mod) => {
                const Icon = mod.icon;
                const active = currentRoute === mod.id;
                return (
                  <button
                    key={mod.id}
                    type="button"
                    onClick={() => navigateTo(mod.id)}
                    className={`flex min-h-[44px] w-full items-center gap-3 rounded-[13px] px-3 text-sm font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#0D9488]/12 text-[#0D9488] dark:bg-[#14B8A6]/15 dark:text-[#2DD4BF]'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/[0.05] dark:hover:text-white'
                    }`}
                  >
                    <Icon className="h-[18px] w-[18px] shrink-0" />
                    {mod.title}
                  </button>
                );
              })}

              <div className="my-3 h-px bg-slate-100 dark:bg-white/[0.06]" />

              <button
                type="button"
                onClick={() => navigateTo('log')}
                className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[13px] px-3 text-sm font-medium transition-colors whitespace-nowrap ${
                  currentRoute === 'log'
                    ? 'bg-[#0D9488]/12 text-[#0D9488] dark:bg-[#14B8A6]/15 dark:text-[#2DD4BF]'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/[0.05] dark:hover:text-white'
                }`}
              >
                <span className="flex items-center gap-3">
                  <ClipboardList className="h-[18px] w-[18px] shrink-0" />
                  Журнал действий
                </span>
                <span className="text-xs text-slate-400 tabular-nums">
                  {actionLog.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => navigateTo('settings')}
                className={`flex min-h-[44px] w-full items-center gap-3 rounded-[13px] px-3 text-sm font-medium transition-colors whitespace-nowrap ${
                  currentRoute === 'settings'
                    ? 'bg-[#0D9488]/12 text-[#0D9488] dark:bg-[#14B8A6]/15 dark:text-[#2DD4BF]'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/[0.05] dark:hover:text-white'
                }`}
              >
                <Settings className="h-[18px] w-[18px] shrink-0" />
                Настройки
              </button>
            </nav>
          </div>

          <div className="truncate px-3 text-xs text-slate-400 dark:text-slate-500">
            {authState.status === 'signedIn' ? authState.user.email : ''}
          </div>
        </aside>

        {/* Основная область контента */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Мобильный верхний заголовок (< 1024px) */}
          <header className="sticky top-0 z-30 flex min-h-[54px] items-center justify-between gap-3 bg-[#F2F5F8]/88 px-4 backdrop-blur-md pt-safe dark:bg-[#0B0F14]/88 lg:hidden">
            <div className="flex min-w-0 items-center gap-2">
              {showMobileBack ? (
                <button
                  type="button"
                  onClick={() => navigateTo('more')}
                  aria-label="Назад"
                  className="-ml-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] text-slate-700 dark:text-slate-200"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
              ) : currentRoute === 'home' ? (
                <img
                  src="/icon.svg"
                  alt=""
                  aria-hidden="true"
                  className="h-7 w-7 shrink-0 rounded-[8px]"
                />
              ) : null}
              <h1 className="truncate text-lg font-bold tracking-tight text-slate-900 dark:text-[#EEF2F6]">
                {screenTitle}
              </h1>
            </div>

            {currentRoute === 'home' && modules.length <= 4 && (
              <button
                type="button"
                onClick={() => navigateTo('more')}
                aria-label="Журнал и настройки"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] text-slate-600 dark:text-slate-300"
              >
                <Settings className="h-5 w-5" />
              </button>
            )}
          </header>

          {/* Десктопный заголовок (>= 1024px) */}
          <div className="hidden px-8 pt-8 pb-2 lg:block">
            <div className="mx-auto max-w-6xl">
              <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-[#EEF2F6]">
                {currentRoute === 'home' ? 'Главная' : screenTitle}
              </h1>
            </div>
          </div>

          {/* Содержимое текущего экрана */}
          <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-3 pb-24 lg:px-8 lg:pt-4 lg:pb-10">
            {renderContent()}
          </main>
        </div>
      </div>

      {/* Нижняя панель вкладок на мобильном (< 1024px) */}
      <nav
        aria-label="Мобильная навигация"
        className="fixed inset-x-0 bottom-0 z-40 bg-white/92 backdrop-blur-md pb-safe shadow-[0_-1px_0_0_rgba(15,23,42,0.06)] dark:bg-[#10161F]/92 dark:shadow-[0_-1px_0_0_rgba(255,255,255,0.05)] lg:hidden"
      >
        <div
          className="mx-auto grid max-w-lg items-center px-1"
          style={{
            gridTemplateColumns: `repeat(${
              1 + directMobileModules.length + (modules.length > 4 ? 1 : 0)
            }, minmax(0, 1fr))`,
          }}
        >
          <button
            type="button"
            onClick={() => navigateTo('home')}
            className={`flex min-h-[58px] flex-col items-center justify-center gap-1 px-1 transition-colors ${
              currentRoute === 'home'
                ? 'text-[#0D9488] dark:text-[#2DD4BF]'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <LayoutGrid className="h-[21px] w-[21px]" />
            <span className="truncate text-[10px] font-medium leading-none">
              Главная
            </span>
          </button>

          {directMobileModules.map((mod) => {
            const Icon = mod.icon;
            const active = currentRoute === mod.id;
            return (
              <button
                key={mod.id}
                type="button"
                onClick={() => navigateTo(mod.id)}
                className={`flex min-h-[58px] flex-col items-center justify-center gap-1 px-1 transition-colors ${
                  active
                    ? 'text-[#0D9488] dark:text-[#2DD4BF]'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Icon className="h-[21px] w-[21px]" />
                <span className="max-w-full truncate text-[10px] font-medium leading-none">
                  {mod.title}
                </span>
              </button>
            );
          })}

          {modules.length > 4 && (
            <button
              type="button"
              onClick={() => navigateTo('more')}
              className={`flex min-h-[58px] flex-col items-center justify-center gap-1 px-1 transition-colors ${
                isMoreActive
                  ? 'text-[#0D9488] dark:text-[#2DD4BF]'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <MoreHorizontal className="h-[21px] w-[21px]" />
              <span className="truncate text-[10px] font-medium leading-none">
                Ещё
              </span>
            </button>
          )}
        </div>
      </nav>
    </div>
  );
};

const Splash: React.FC = () => (
  <div
    role="status"
    aria-label="Загрузка"
    className="flex min-h-dvh items-center justify-center bg-[#F2F5F8] dark:bg-[#0B0F14]"
  >
    <img src="/icon.svg" alt="" className="h-14 w-14 animate-pulse rounded-[16px]" />
  </div>
);

/** Показывает приложение только вошедшему пользователю. */
const AuthGate: React.FC = () => {
  const {state, expire} = useAuth();
  const {sessionExpired, clearSessionExpired} = useApp();

  // Сервер ответил 401 и обновить сессию не удалось — возвращаемся на экран входа.
  React.useEffect(() => {
    if (sessionExpired && state.status === 'signedIn') {
      expire();
    }
    if (sessionExpired && state.status !== 'signedIn') {
      clearSessionExpired();
    }
  }, [sessionExpired, state.status, expire, clearSessionExpired]);

  if (state.status === 'loading') return <Splash />;
  if (state.status === 'signedOut' || sessionExpired) return <LoginScreen />;
  return <AppShell />;
};

/** При выходе стираются сохранённые данные и отладочные ошибки. */
function forgetSessionData(): void {
  clearQueryCache();
  api.debug.setConfig({forcedError: null});
}

export default function App() {
  return (
    <AppProvider>
      <AuthProvider onSignedOut={forgetSessionData}>
        <AuthGate />
      </AuthProvider>
    </AppProvider>
  );
}
