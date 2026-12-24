import React, {useState} from 'react';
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
    <div className="space-y-10">
      <ul className="border-t border-ink">
        {actionLog.map((entry) => {
          const isRunning = entry.status === 'running';
          const isFailed = !isRunning && entry.status !== 'success';

          return (
            <li key={entry.id} className="border-b border-rule py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <p className="text-base font-bold text-ink">{entry.action}</p>
                <span className="text-xs text-mute tabular-nums">
                  {formatDateTime(entry.timestamp)}
                </span>
              </div>
              <p className={`mt-0.5 text-sm ${isFailed ? 'text-danger' : 'text-ink'}`}>
                {isFailed && <b>Не получилось. </b>}
                {isRunning && <span className="bg-accent px-1 text-black">Выполняется</span>}{' '}
                {entry.result}
              </p>
              <p className="mt-0.5 text-xs text-mute">{entry.module}</p>
            </li>
          );
        })}
      </ul>

      <p className="text-sm text-mute">
        Журнал хранится только на этом устройстве.{' '}
        <button type="button" onClick={() => setConfirmClear(true)} className="link-action min-h-[44px]">
          Очистить журнал
        </button>
      </p>

      <ConfirmAction
        open={confirmClear}
        title="Очистить журнал?"
        description="Записи о командах сотрутся с этого устройства. Вернуть их не получится."
        confirmLabel="Очистить журнал"
        danger
        onConfirm={handleClear}
        onClose={() => setConfirmClear(false)}
      />
    </div>
  );
};
