import React, {useState} from 'react';
import {api, formatDateTime, type JournalEntry} from '../api/client';
import {ConfirmAction} from '../components/ConfirmAction';
import {ErrorState, ScreenSkeleton} from '../components/States';
import {useApp} from '../context/AppContext';
import {useAuth} from '../context/AuthContext';
import {useApiQuery} from '../hooks/useApiQuery';
import {num, plural} from '../utils/format';
import {mergeJournal} from './journal';

type Tab = 'actions' | 'notifications';

const TABS: [Tab, string][] = [
  ['actions', 'Действия'],
  ['notifications', 'Уведомления'],
];

/** Кто сделал: имя из почты, а для своих записей — «вы». */
function who(entry: JournalEntry, ownEmail: string | null): string {
  if (!entry.user) return 'только на этом устройстве';
  return entry.user === ownEmail ? 'вы' : entry.user.split('@')[0];
}

const Actions: React.FC = () => {
  const {actionLog, clearActionLog, showToast, handleApiError} = useApp();
  const {state} = useAuth();
  const user = state.status === 'signedIn' ? state.user : null;
  const journal = useApiQuery('journal', api.journal.list);
  const [confirmClear, setConfirmClear] = useState(false);

  if (journal.loading && actionLog.length === 0) return <ScreenSkeleton />;

  // Общий журнал с сервера; записи, которые не дошли до него, добавляются с устройства.
  const entries = mergeJournal(journal.data ?? [], actionLog);
  const failed = entries.filter((entry) => entry.status === 'error').length;
  const actionsWord = (count: number) => plural(count, 'действие', 'действия', 'действий');

  const handleClear = async () => {
    setConfirmClear(false);
    try {
      await api.journal.clear();
      clearActionLog();
      await journal.refetch();
      showToast({title: 'Журнал очищен', variant: 'info'});
    } catch (error) {
      showToast({title: 'Журнал не очищен', description: handleApiError(error), variant: 'error'});
    }
  };

  return (
    <div className="space-y-8">
      {journal.error && !journal.data && (
        <p className="text-sm text-mute">
          Общий журнал не загрузился: {journal.error} Показаны записи с этого устройства.
        </p>
      )}

      {entries.length === 0 ? (
        <p className="max-w-xl text-base text-mute">
          Пока ничего не делали. Здесь появятся команды серверу, контейнерам, камере и звуку — с любого
          устройства и от любого человека.
        </p>
      ) : (
        <>
        {/* Вывод словами — раньше списка: всё ли получилось. */}
        <p className="text-base text-ink">
          {failed === 0 ? (
            <span className="text-mute">
              {entries.length === 1
                ? 'В журнале одно действие, оно получилось.'
                : `В журнале ${num(entries.length)} ${actionsWord(entries.length)}, все получились.`}
            </span>
          ) : (
            <>
              В журнале {num(entries.length)} {actionsWord(entries.length)},{' '}
              <b className="text-danger">
                не {plural(failed, 'получилось', 'получились', 'получились')} {num(failed)}
              </b>
              .
            </>
          )}
        </p>
        <ul className="border-t border-ink">
          {entries.map((entry) => {
            const isRunning = entry.status === 'running';
            const isFailed = entry.status === 'error';
            return (
              <li key={entry.id} className="border-b border-rule py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <p className="text-base font-bold text-ink">{entry.action}</p>
                  <span className="text-xs text-mute tabular-nums">{formatDateTime(entry.timestamp)}</span>
                </div>
                <p className={`mt-0.5 text-sm ${isFailed ? 'text-danger' : 'text-ink'}`}>
                  {isFailed && <b>Не получилось. </b>}
                  {/* Выворотка — для главного действия и выбранного; идущая команда просто подписана серым. */}
                  {isRunning && <span className="text-mute">Выполняется. </span>}
                  {entry.result}
                </p>
                <p className="mt-0.5 text-xs text-mute">
                  {entry.module} · {who(entry, user?.email ?? null)}
                </p>
              </li>
            );
          })}
        </ul>
        </>
      )}

      <p className="text-sm text-mute">
        Журнал хранится на сервере и одинаков на всех устройствах; в нём последние 500 записей.{' '}
        {user?.role === 'superuser' && entries.length > 0 && (
          <button type="button" onClick={() => setConfirmClear(true)} className="link-action min-h-[44px]">
            Очистить журнал
          </button>
        )}
      </p>

      <ConfirmAction
        open={confirmClear}
        title="Очистить журнал?"
        description="Записи о командах сотрутся на сервере — для всех устройств и людей. Вернуть их не получится."
        confirmLabel="Очистить журнал"
        danger
        onConfirm={() => void handleClear()}
        onClose={() => setConfirmClear(false)}
      />
    </div>
  );
};

const Notifications: React.FC = () => {
  const history = useApiQuery('notifications_history', api.journal.notifications);

  if (history.loading) return <ScreenSkeleton />;
  if (history.error || !history.data) {
    return <ErrorState message={history.error ?? 'История не загрузилась'} onRetry={() => void history.refetch()} />;
  }
  if (history.data.length === 0) {
    return (
      <p className="max-w-xl text-base text-mute">
        Сервер пока ни о чём не сообщал. Сюда попадает всё, о чём он шлёт уведомления: перегрев, духота,
        остановка контейнера, перезапуск.
      </p>
    );
  }

  return (
    <div className="space-y-8">
      <ul className="border-t border-ink">
        {history.data.map((item, index) => (
          <li key={`${item.at}-${index}`} className="border-b border-rule py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <p className="text-base font-bold text-ink">{item.title}</p>
              <span className="text-xs text-mute tabular-nums">{formatDateTime(item.at)}</span>
            </div>
            <p className="mt-0.5 text-sm text-ink">{item.body}</p>
            {item.sent === 0 && <p className="mt-0.5 text-xs text-mute">Никому не отправлено: подписанных устройств не было.</p>}
          </li>
        ))}
      </ul>
      <p className="text-sm text-mute">
        Здесь всё, что случалось, даже если уведомление на телефон не пришло. Хранятся последние 200 событий.
      </p>
    </div>
  );
};

export const LogScreen: React.FC = () => {
  const [tab, setTab] = useState<Tab>('actions');
  return (
    <div className="space-y-6">
      <div className="flex gap-1" role="group" aria-label="Что показать">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={tab === id}
            onClick={() => setTab(id)}
            className={`min-h-[44px] px-3 text-base ${tab === id ? 'bg-accent font-bold text-on-accent' : 'link-action'}`}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'actions' ? <Actions /> : <Notifications />}
    </div>
  );
};
