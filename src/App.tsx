import React from 'react';
import {AvantIcon} from './components/AvantIcon';
import {Logo} from './components/Logo';
import {HelpScreen} from './screens/HelpScreen';
import {DigestScreen} from './screens/DigestScreen';
import {WeeklyScreen} from './screens/WeeklyScreen';
import {TrendsScreen} from './screens/TrendsScreen';
import {SearchScreen} from './screens/SearchScreen';
import {NotificationBell} from './components/NotificationBell';
import {RunningTasks} from './components/RunningTasks';
import {ThemeToggle} from './components/ThemeToggle';
import {ArrowLeft, LayoutGrid, MoreHorizontal, Settings, WifiOff} from 'lucide-react';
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
        ? 'Журнал'
        : currentRoute === 'help'
          ? 'Справка'
        : currentRoute === 'digest'
          ? 'Итоги дня'
        : currentRoute === 'trends'
          ? 'Тенденции'
        : currentRoute === 'weekly'
          ? 'Итоги недели'
        : currentRoute === 'search'
          ? 'Поиск'
        : currentRoute === 'settings'
          ? 'Настройки'
          : currentRoute === 'more'
            ? 'Ещё'
            : activeModule?.title ?? 'Pi Control';

  const isMoreActive =
    currentRoute === 'more' ||
    currentRoute === 'log' ||
    currentRoute === 'help' ||
    currentRoute === 'settings' ||
    overflowIds.has(currentRoute);

  const showMobileBack =
    currentRoute === 'log' ||
    currentRoute === 'help' ||
    currentRoute === 'digest' ||
    currentRoute === 'trends' ||
    currentRoute === 'weekly' ||
    currentRoute === 'search' ||
    currentRoute === 'settings' ||
    overflowIds.has(currentRoute);

  const renderContent = () => {
    if (currentRoute === 'home') return <HomeScreen />;
    if (currentRoute === 'log') return <LogScreen />;
    if (currentRoute === 'help') return <HelpScreen />;
    if (currentRoute === 'digest') return <DigestScreen />;
    if (currentRoute === 'trends') return <TrendsScreen />;
    if (currentRoute === 'weekly') return <WeeklyScreen />;
    if (currentRoute === 'search') return <SearchScreen />;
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

  const isAssistant = currentRoute === 'assistant';

  // Пункт меню — настоящая ссылка с адресом: её можно открыть в новой вкладке и скопировать.
  // Обычное нажатие ведёт через navigateTo: повторное нажатие на текущий раздел прокручивает наверх.
  const routeLink = (route: string) => ({
    href: route === 'home' ? '#/' : `#/${route}`,
    onClick: (event: React.MouseEvent) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
      event.preventDefault();
      navigateTo(route);
    },
  });

  const sideLink = (route: string, label: string, note?: React.ReactNode) => {
    const active = currentRoute === route;
    return (
      <a
        key={route}
        {...routeLink(route)}
        aria-current={active ? 'page' : undefined}
        className={`-mx-2 flex min-h-[36px] w-[calc(100%+1rem)] items-baseline justify-between gap-2 px-2 text-left text-base whitespace-nowrap ${
          active ? 'bg-accent font-bold text-on-accent' : 'text-ink hover:text-[var(--link-hover)]'
        }`}
      >
        <span className="py-1">
          {/* Свой значок раздела виден только в виде «Авангард». */}
          <AvantIcon name={route} className="h-5 w-5 shrink-0" />
          {label}
        </span>
        {note !== undefined && (
          <span className={`text-xs ${active ? 'text-on-accent/60' : 'text-mute'}`}>{note}</span>
        )}
      </a>
    );
  };

  const tab = (route: string, label: string, Icon: React.ElementType, active: boolean) => (
    <a
      key={route}
      {...routeLink(route)}
      aria-current={active ? 'page' : undefined}
      className={`relative flex min-h-[56px] flex-col items-center justify-center gap-1 px-1 ${
        active ? 'text-ink' : 'text-mute'
      }`}
    >
      {active && <span aria-hidden="true" className="absolute inset-x-3 bottom-0 h-[3px] bg-accent" />}
      <Icon className="h-[22px] w-[22px]" strokeWidth={active ? 2.2 : 1.6} />
      <AvantIcon name={route} className="h-[26px] w-[26px]" />
      <span
        className={`max-w-full truncate text-[11px] leading-none ${active ? 'font-bold' : ''}`}
      >
        {label}
      </span>
    </a>
  );

  return (
    <div
      className={
        isAssistant
          ? 'flex h-dvh flex-col overflow-hidden bg-paper text-ink'
          : 'min-h-dvh bg-paper text-ink'
      }
    >
      <ToastContainer />

      {/* Полоса «Нет соединения» вверху экрана */}
      {!isOnline && (
        <div
          role="status"
          className="sticky top-0 z-50 flex shrink-0 items-center justify-center gap-2 bg-accent px-4 py-2 text-xs text-on-accent pt-safe"
        >
          <WifiOff className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">
            Нет соединения. Данные{' '}
            {lastUpdatedAt ? `от ${formatTimeShort(lastUpdatedAt)}` : 'из памяти'}
          </span>
        </div>
      )}

      <div
        className={
          isAssistant
            ? 'app-shell mx-auto flex min-h-0 w-full max-w-[1180px] flex-1'
            : 'app-shell mx-auto flex min-h-dvh max-w-[1180px]'
        }
      >
        {/* Боковая навигация на экранах от 1024px: простой список разделов */}
        <aside
          className={`app-aside hidden w-56 shrink-0 flex-col justify-between px-8 py-10 lg:flex ${
            isAssistant ? 'lg:h-full' : 'lg:sticky lg:top-0 lg:h-dvh'
          }`}
        >
          <div>
            <button
              type="button"
              onClick={() => navigateTo('home')}
              className="flex items-center gap-2.5 text-left text-xl leading-none font-bold tracking-tight text-ink"
            >
              <Logo className="h-7 w-auto" />
              Pi Control
            </button>

            <nav aria-label="Основная навигация" className="mt-8">
              {sideLink('home', 'Главная')}
              <div className="mt-4">{modules.map((mod) => sideLink(mod.id, mod.title))}</div>
              <div className="mt-4">
                {sideLink('log', 'Журнал', actionLog.length > 0 ? actionLog.length : undefined)}
                {sideLink('settings', 'Настройки')}
                {sideLink('help', 'Справка')}
                {sideLink('search', 'Поиск')}
              </div>
            </nav>
          </div>

          <div>
            <ThemeToggle />
            <div className="truncate text-xs text-mute">
              {authState.status === 'signedIn' ? authState.user.email : ''}
            </div>
          </div>
        </aside>

        {/* Основная область контента */}
        <div className={`flex min-w-0 flex-1 flex-col pt-safe ${isAssistant ? 'min-h-0' : ''}`}>
          <header className="app-header shrink-0 px-4 pt-5 lg:px-10 lg:pt-10">
            <div className="flex items-start justify-between gap-3">
              {/* Стрелка стоит в строке заголовка: высота шапки одна на всех экранах, содержимое не сдвигается. */}
              {showMobileBack && (
                <button
                  type="button"
                  // Из раздела настроек стрелка ведёт к списку разделов, а не в «Ещё».
                  onClick={() => {
                    // Из раздела настроек — к списку разделов, отовсюду ещё — в «Ещё».
                    const up = window.location.hash.startsWith('#/settings/') ? '#/settings' : '#/more';
                    // Стрелка не добавляет переход в историю: иначе кнопка «назад» телефона вернула бы туда, откуда ушли.
                    if (window.history.state?.from === up) window.history.back();
                    else window.location.replace(up);
                  }}
                  aria-label="Назад"
                  className="-mr-3 -ml-3 flex h-11 w-11 shrink-0 touch-manipulation items-center justify-center text-ink outline-none select-none focus-visible:text-[var(--link)] active:opacity-60 lg:hidden"
                >
                  <ArrowLeft className="h-6 w-6" strokeWidth={2.2} />
                </button>
              )}
              <h1
                className={`screen-title mr-auto flex min-w-0 items-center gap-3 text-ink lg:py-0 ${
                  currentRoute === 'home' ? 'py-1' : 'py-[5px]'
                }`}
              >
                {/* На телефоне главную открывает один знак, без названия; на широком экране знак стоит в меню слева. */}
                {currentRoute === 'home' ? (
                  <>
                    <Logo className="h-9 w-auto lg:hidden" />
                    <span className="sr-only lg:not-sr-only">{screenTitle}</span>
                  </>
                ) : (
                  screenTitle
                )}
              </h1>
              <div className="flex shrink-0 items-center lg:mt-[3px]">
                <NotificationBell />
                {currentRoute === 'home' && modules.length <= 4 && (
                  <button
                    type="button"
                    onClick={() => navigateTo('more')}
                    aria-label="Журнал и настройки"
                    className="flex h-11 w-11 shrink-0 items-center justify-center text-ink lg:hidden"
                  >
                    <Settings className="h-5 w-5" />
                  </button>
                )}
              </div>
            </div>
          </header>

          {/* Содержимое текущего экрана */}
          <RunningTasks />
          <main
            className={
              isAssistant
                ? 'app-main flex min-h-0 w-full flex-1 flex-col overflow-hidden px-4 pt-4 pb-2 lg:px-10 lg:pt-6 lg:pb-6'
                : 'app-main w-full flex-1 px-4 pt-6 pb-28 lg:px-10 lg:pt-8 lg:pb-16'
            }
          >
            {renderContent()}
          </main>
        </div>
      </div>

      {/* Нижняя панель вкладок на мобильном (< 1024px) */}
      <nav
        aria-label="Мобильная навигация"
        className={`app-tabbar border-t border-ink bg-paper pb-safe lg:hidden ${
          isAssistant ? 'z-40 shrink-0' : 'fixed inset-x-0 bottom-0 z-40'
        }`}
      >
        <div
          className="mx-auto grid max-w-lg items-center px-1"
          style={{
            gridTemplateColumns: `repeat(${
              1 + directMobileModules.length + (modules.length > 4 ? 1 : 0)
            }, minmax(0, 1fr))`,
          }}
        >
          {tab('home', 'Главная', LayoutGrid, currentRoute === 'home')}
          {directMobileModules.map((mod) =>
            tab(mod.id, mod.title, mod.icon, currentRoute === mod.id)
          )}
          {modules.length > 4 && tab('more', 'Ещё', MoreHorizontal, isMoreActive)}
        </div>
      </nav>
    </div>
  );
};

const Splash: React.FC = () => (
  <div
    role="status"
    aria-label="Загрузка"
    className="flex min-h-dvh items-center justify-center bg-paper"
  >
    <img src="/icon.svg" alt="" className="h-14 w-14 animate-pulse" />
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
