import React from 'react';
import {ChevronRight, ClipboardList, Settings} from 'lucide-react';
import {useApp} from '../context/AppContext';
import type {AppModule} from '../types/module';

export const MoreScreen: React.FC<{overflowModules: AppModule[]}> = ({
  overflowModules,
}) => {
  const {navigateTo, actionLog} = useApp();

  return (
    <div className="space-y-4">
      {overflowModules.length > 0 && (
        <section className="surface-card animate-card-enter divide-y divide-slate-100 rounded-[22px] px-4 dark:divide-white/[0.06]">
          {overflowModules.map((mod) => {
            const Icon = mod.icon;
            return (
              <button
                key={mod.id}
                type="button"
                onClick={() => navigateTo(mod.id)}
                className="flex min-h-[62px] w-full items-center justify-between gap-3 py-3 text-left transition-opacity active:opacity-75"
              >
                <span className="flex items-center gap-3.5">
                  <span className="flex h-10 w-10 items-center justify-center rounded-[13px] bg-[#0D9488]/10 text-[#0D9488] dark:bg-[#14B8A6]/12 dark:text-[#2DD4BF]">
                    <Icon className="h-5 w-5" />
                  </span>
                  <span className="text-[15px] font-medium text-slate-900 dark:text-[#EEF2F6]">
                    {mod.title}
                  </span>
                </span>
                <ChevronRight className="h-5 w-5 text-slate-400" />
              </button>
            );
          })}
        </section>
      )}

      <section className="surface-card animate-card-enter divide-y divide-slate-100 rounded-[22px] px-4 dark:divide-white/[0.06]">
        <button
          type="button"
          onClick={() => navigateTo('log')}
          className="flex min-h-[62px] w-full items-center justify-between gap-3 py-3 text-left transition-opacity active:opacity-75"
        >
          <span className="flex items-center gap-3.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-[13px] bg-slate-100 text-slate-700 dark:bg-white/[0.06] dark:text-slate-200">
              <ClipboardList className="h-5 w-5" />
            </span>
            <span>
              <span className="block text-[15px] font-medium text-slate-900 dark:text-[#EEF2F6]">
                Журнал действий
              </span>
              <span className="block text-xs text-slate-500 tabular-nums dark:text-slate-400">
                Записей: {actionLog.length}
              </span>
            </span>
          </span>
          <ChevronRight className="h-5 w-5 text-slate-400" />
        </button>

        <button
          type="button"
          onClick={() => navigateTo('settings')}
          className="flex min-h-[62px] w-full items-center justify-between gap-3 py-3 text-left transition-opacity active:opacity-75"
        >
          <span className="flex items-center gap-3.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-[13px] bg-slate-100 text-slate-700 dark:bg-white/[0.06] dark:text-slate-200">
              <Settings className="h-5 w-5" />
            </span>
            <span>
              <span className="block text-[15px] font-medium text-slate-900 dark:text-[#EEF2F6]">
                Настройки
              </span>
              <span className="block text-xs text-slate-500 dark:text-slate-400">
                Тема, обновление, уведомления
              </span>
            </span>
          </span>
          <ChevronRight className="h-5 w-5 text-slate-400" />
        </button>
      </section>
    </div>
  );
};
