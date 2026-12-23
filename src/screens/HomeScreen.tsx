import React from 'react';
import {RefreshCw, WifiOff} from 'lucide-react';
import {api, formatTimeShort, formatUptime} from '../api/client';
import {useApp} from '../context/AppContext';
import {useApiQuery} from '../hooks/useApiQuery';
import {modules} from '../modules';

export const HomeScreen: React.FC = () => {
  const {isOnline, lastUpdatedAt, navigateTo, triggerGlobalRefresh} = useApp();
  const statusQuery = useApiQuery('system_status', api.system.getStatus);

  const uptimeLabel = statusQuery.data
    ? formatUptime(statusQuery.data.uptimeSeconds)
    : '—';
  const updatedLabel = formatTimeShort(lastUpdatedAt ?? statusQuery.updatedAt);

  return (
    <div className="space-y-4">
      {/* Строка состояния сервера */}
      <section
        aria-label="Состояние сервера"
        className="surface-card animate-card-enter flex items-center justify-between gap-3 rounded-[20px] px-4 py-3.5 sm:px-5"
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {isOnline ? (
              <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-500" />
            ) : (
              <WifiOff className="h-4 w-4 shrink-0 text-amber-500" />
            )}
            <span
              className={`text-sm font-semibold ${
                isOnline
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {isOnline ? 'В сети' : 'Нет соединения'}
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
              ·
            </span>
            <span className="truncate text-xs text-slate-600 tabular-nums dark:text-slate-300">
              Аптайм {uptimeLabel}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-500 tabular-nums dark:text-slate-400">
            Обновлено {updatedLabel}
          </p>
        </div>

        <button
          type="button"
          onClick={triggerGlobalRefresh}
          aria-label="Обновить данные"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[13px] bg-slate-100 text-slate-700 transition-transform hover:bg-slate-200/80 active:scale-95 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:bg-white/[0.1]"
        >
          <RefreshCw
            className={`h-[18px] w-[18px] ${statusQuery.isRefreshing ? 'animate-spin' : ''}`}
          />
        </button>
      </section>

      {/* Сетка виджетов всех модулей из реестра (1 колонка на мобильном, 3 на >= 1024px) */}
      <section aria-label="Виджеты модулей">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {modules.map((mod) => {
            const Widget = mod.Widget;
            return (
              <div
                key={mod.id}
                role="button"
                tabIndex={0}
                aria-label={`Открыть раздел ${mod.title}`}
                onClick={() => navigateTo(mod.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    navigateTo(mod.id);
                  }
                }}
                className="cursor-pointer rounded-[22px] text-left outline-none focus-visible:ring-2 focus-visible:ring-[#14B8A6]"
              >
                <Widget />
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
