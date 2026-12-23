import React, {useState} from 'react';
import {AlertCircle, CheckCircle2, Clock, Trash2} from 'lucide-react';
import {formatDateTime} from '../api/client';
import {ConfirmAction} from '../components/ConfirmAction';
import {EmptyState} from '../components/States';
import {useApp} from '../context/AppContext';

export const LogScreen: React.FC = () => {
  const {actionLog, clearActionLog, showToast} = useApp();
  const [confirmClear, setConfirmClear] = useState(false);

  const handleClear = () => {
    clearActionLog();
    setConfirmClear(false);
    showToast({
      title: 'Журнал очищен',
      variant: 'info',
    });
  };

  if (actionLog.length === 0) {
    return (
      <EmptyState
        title="Журнал пока пуст"
        description="Здесь будут отображаться все выполненные команды управления сервером, контейнерами, камерой и медиа."
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-slate-500 tabular-nums dark:text-slate-400">
          Записей в журнале: {actionLog.length}
        </p>
        <button
          type="button"
          onClick={() => setConfirmClear(true)}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] px-3 text-xs font-medium text-slate-500 transition-colors hover:bg-slate-200/60 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/[0.06] dark:hover:text-white"
        >
          <Trash2 className="h-4 w-4" />
          Очистить
        </button>
      </div>

      <div className="surface-card animate-card-enter divide-y divide-slate-100 rounded-[22px] px-4 dark:divide-white/[0.06] sm:px-5">
        {actionLog.map((entry) => {
          const isOk = entry.status === 'success';
          const isRunning = entry.status === 'running';

          const badgeClass = isRunning
            ? 'bg-[#0D9488]/12 text-[#0D9488] dark:bg-[#14B8A6]/15 dark:text-[#2DD4BF]'
            : isOk
              ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
              : 'bg-red-500/12 text-red-600 dark:text-red-400';

          const statusTextClass = isRunning
            ? 'text-[#0D9488] dark:text-[#2DD4BF]'
            : isOk
              ? 'text-emerald-600 dark:text-emerald-400'
              : 'text-red-600 dark:text-red-400';

          const statusLabel = isRunning
            ? 'Выполняется'
            : isOk
              ? 'Выполнено'
              : 'Ошибка';

          return (
            <div key={entry.id} className="flex items-start gap-3.5 py-4">
              <div
                className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] ${badgeClass}`}
              >
                {isRunning ? (
                  <Clock className="h-[18px] w-[18px]" />
                ) : isOk ? (
                  <CheckCircle2 className="h-[18px] w-[18px]" />
                ) : (
                  <AlertCircle className="h-[18px] w-[18px]" />
                )}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                  <p className="text-sm font-semibold text-slate-900 dark:text-[#EEF2F6]">
                    {entry.action}
                  </p>
                  <span className="text-xs text-slate-400 tabular-nums dark:text-slate-500">
                    {formatDateTime(entry.timestamp)}
                  </span>
                </div>

                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  {entry.result}
                </p>

                <p className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
                  {entry.module} ·{' '}
                  <span className={statusTextClass}>{statusLabel}</span>
                </p>
              </div>
            </div>
          );
        })}
      </div>

      <ConfirmAction
        open={confirmClear}
        title="Очистить журнал действий?"
        description="История выполненных команд на этом устройстве будет удалена без возможности восстановления."
        confirmLabel="Очистить журнал"
        danger
        onConfirm={handleClear}
        onClose={() => setConfirmClear(false)}
      />
    </div>
  );
};
