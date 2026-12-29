import {Segmented} from '../components/Segmented';
import React, {useEffect, useState} from 'react';
import {api, formatDateTime, type JournalEntry} from '../api/client';
import {ConfirmAction} from '../components/ConfirmAction';
import {ErrorState, ScreenSkeleton} from '../components/States';
import {useApp} from '../context/AppContext';
import {useAuth} from '../context/AuthContext';
import {useApiQuery} from '../hooks/useApiQuery';
import {num, plural} from '../utils/format';
import {mergeJournal, notificationsLine} from './journal';
import {dayOf, digestRoute} from './digest-day';
import {notifyNotificationsChanged} from '../components/NotificationBell';
import {CHANGELOG_ROUTE, markReleasesSeen, unseenReleases, type Release} from '../version';

type Tab = 'actions' | 'notifications';

/** Запись журнала, которая сама — заметка человека, а не команда серверу. */
const NOTE_MODULE = 'Заметка';

type Notes = ReturnType<typeof useNotes>;

/** Заметки к записям и уведомлениям: общие для всех, кто входит в приложение. */
function useNotes() {
  const {showToast} = useApp();
  const query = useApiQuery('journal_notes', api.journal.notes);
  const save = async (key: string, text: string) => {
    try {
      await api.journal.setNote(key, text);
      await query.refetch();
    } catch (err) {
      showToast({title: 'Заметка не сохранена', description: err instanceof Error ? err.message : undefined, variant: 'error'});
    }
  };
  return {all: query.data ?? {}, save};
}

/** Заметка под записью: текст и правка на месте. */
const NoteLine: React.FC<{noteKey: string; notes: Notes}> = ({noteKey, notes}) => {
  const note = notes.all[noteKey];
  const [draft, setDraft] = useState<string | null>(null);
  if (draft !== null) {
    return (
      <form
        className="mt-1.5 flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void notes.save(noteKey, draft).then(() => setDraft(null));
        }}
      >
        <input
          autoFocus
          value={draft}
          maxLength={300}
          onChange={(event) => setDraft(event.target.value)}
          aria-label="Текст заметки"
          placeholder="Например: менял датчик"
          className="min-h-[40px] min-w-0 flex-1 rounded-ui border border-rule bg-paper px-2 text-sm text-ink outline-none focus:border-ink"
        />
        <button type="submit" className="link-action min-h-[40px] text-sm">Сохранить</button>
        <button type="button" onClick={() => setDraft(null)} className="link-action min-h-[40px] text-sm text-mute">Отмена</button>
      </form>
    );
  }
  return note ? (
    <p className="mt-1.5 border-l-2 border-ink pl-2 text-sm text-ink">
      {note.text}{' '}
      <span className="text-xs text-mute">— {note.user.split('@')[0]}</span>{' '}
      <button type="button" onClick={() => setDraft(note.text)} className="link-action min-h-[32px] text-xs">изменить</button>
    </p>
  ) : (
    <button type="button" onClick={() => setDraft('')} className="link-action mt-0.5 min-h-[32px] text-xs">добавить заметку</button>
  );
};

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
  const notes = useNotes();
  const [newNote, setNewNote] = useState('');

  if (journal.loading && actionLog.length === 0) return <ScreenSkeleton />;

  const addNote = async () => {
    const noteText = newNote.trim();
    if (!noteText) return;
    try {
      await api.journal.put({id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, action: noteText, module: NOTE_MODULE, status: 'success', result: ''});
      setNewNote('');
      await journal.refetch();
    } catch (error) {
      showToast({title: 'Заметка не сохранена', description: handleApiError(error), variant: 'error'});
    }
  };

  // Общий журнал с сервера; записи, которые не дошли до него, добавляются с устройства.
  const entries = mergeJournal(journal.data ?? [], actionLog);
  // Заметки — не действия: в счёт «получилось / не получилось» они не идут.
  const actions = entries.filter((entry) => entry.module !== NOTE_MODULE);
  const failed = actions.filter((entry) => entry.status === 'error').length;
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

      <form
        className="flex max-w-xl flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void addNote();
        }}
      >
        <label className="min-w-0 flex-1 text-sm text-mute">
          Заметка в журнал
          <input
            value={newNote}
            maxLength={200}
            onChange={(event) => setNewNote(event.target.value)}
            placeholder="Например: менял датчик в спальне"
            className="mt-1 block min-h-[44px] w-full rounded-ui border border-rule bg-paper px-3 text-base text-ink outline-none focus:border-ink"
          />
        </label>
        <button type="submit" disabled={!newNote.trim()} className="btn min-h-[44px] rounded-ui bg-wash px-4 text-sm font-medium text-ink disabled:opacity-50">
          Записать
        </button>
      </form>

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
              {actions.length === 0
                ? 'В журнале только заметки.'
                : actions.length === 1
                  ? 'В журнале одно действие, оно получилось.'
                  : `В журнале ${num(actions.length)} ${actionsWord(actions.length)}, все получились.`}
            </span>
          ) : (
            <>
              В журнале {num(actions.length)} {actionsWord(actions.length)},{' '}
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
                {entry.user && entry.module !== NOTE_MODULE && <NoteLine noteKey={`j:${entry.id}`} notes={notes} />}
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

/** Куда ведёт уведомление: в раздел, о котором оно сообщает. */
const KIND_ROUTES: Record<string, [route: string, label: string]> = {
  highCpuTemp: ['system', 'Система'],
  systemUpdates: ['system', 'Система'],
  serverLifecycle: ['system', 'Система'],
  scripts: ['system', 'Система'],
  highCo2: ['climate', 'Климат'],
  climateDigest: ['digest', 'Итоги дня'],
  weeklyReport: ['weekly', 'Итоги недели'],
  containerStopped: ['docker', 'Docker'],
  kettleReady: ['devices', 'Устройства'],
  fridgeAnomaly: ['energy', 'Энергия'],
};

const Notifications: React.FC = () => {
  const {navigateTo, showToast} = useApp();
  const history = useApiQuery('notifications_history', api.journal.notifications);
  const [release, setRelease] = useState<Release | null>(() => unseenReleases()[0] ?? null);
  const [busy, setBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const notes = useNotes();

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
      await history.refetch();
      notifyNotificationsChanged();
    } catch (err) {
      showToast({title: 'Не получилось', description: err instanceof Error ? err.message : undefined, variant: 'error'});
    } finally {
      setBusy(false);
    }
  };

  if (history.loading) return <ScreenSkeleton />;
  if (history.error || !history.data) {
    return <ErrorState message={history.error ?? 'История не загрузилась'} onRetry={() => void history.refetch()} />;
  }

  const items = history.data;
  // Новая версия приложения — тоже уведомление: считаем её вместе с остальными, как колокольчик в шапке.
  const total = items.length + (release ? 1 : 0);
  const unread = items.filter((item) => !item.read).length + (release ? 1 : 0);

  const dismissRelease = () => {
    if (!release) return;
    markReleasesSeen();
    setRelease(null);
  };

  const openRelease = () => {
    markReleasesSeen();
    setRelease(null);
    notifyNotificationsChanged();
    navigateTo(CHANGELOG_ROUTE);
  };

  if (items.length === 0 && !release) {
    return (
      <p className="max-w-xl text-base text-mute">
        Уведомлений нет. Сюда попадает всё, о чём сообщает сервер: перегрев, духота, остановка контейнера,
        отчёты скриптов, новая версия приложения.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      {total > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5">
          <p className="text-base text-ink tabular-nums" aria-label={notificationsLine(unread, total)} title={notificationsLine(unread, total)}>
            {unread > 0 ? (
              <>
                <span className="unread-dot mr-2 inline-block h-2 w-2 rounded-full bg-accent align-middle" aria-hidden />
                <b className="font-bold">{unread}</b>
                <span aria-hidden className="text-mute"> / {total}</span>
              </>
            ) : (
              <span aria-hidden>{total}</span>
            )}
          </p>
          {!confirmClear ? (
            <div className="ml-auto flex items-center gap-x-4">
              {unread > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    dismissRelease();
                    void run(() => api.journal.markNotificationsRead());
                  }}
                  className="link-action min-h-[44px] whitespace-nowrap text-sm disabled:opacity-50"
                >
                  Прочитать все
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmClear(true)}
                className="link-action min-h-[44px] whitespace-nowrap text-sm text-danger disabled:opacity-50"
              >
                Очистить
              </button>
            </div>
          ) : (
            <span className="ml-auto flex flex-wrap items-center justify-end gap-x-4 text-sm">
              <span className="text-ink">Удалить все {total}?</span>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  dismissRelease();
                  void run(() => api.journal.deleteNotifications()).then(() => setConfirmClear(false));
                }}
                className="link-action min-h-[44px] whitespace-nowrap font-bold text-danger disabled:opacity-50"
              >
                Удалить
              </button>
              <button type="button" onClick={() => setConfirmClear(false)} className="link-action min-h-[44px] whitespace-nowrap">
                Оставить
              </button>
            </span>
          )}
        </div>
      )}

      <ul className="border-t border-ink">
        {release && (
          <li className="border-b border-rule py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <p className="text-base font-bold text-ink">
                <span aria-hidden className="unread-dot mr-2 inline-block h-2 w-2 rounded-full bg-accent align-middle" />
                Приложение обновилось до версии {release.version}
              </p>
              <span className="text-xs text-mute tabular-nums">{release.date}</span>
            </div>
            <p className="mt-0.5 text-sm text-ink">{release.summary}</p>
            <div className="mt-1 flex flex-wrap gap-x-5 text-sm">
              <button type="button" onClick={openRelease} className="link min-h-[44px]">
                Что изменилось
              </button>
              <button
                type="button"
                onClick={() => {
                  markReleasesSeen();
                  setRelease(null);
                  notifyNotificationsChanged();
                }}
                className="ml-auto link-action min-h-[44px]"
              >
                Прочитано
              </button>
            </div>
          </li>
        )}
        {items.map((item) => {
          const target = KIND_ROUTES[item.kind];
          return (
            <li key={item.id} className="border-b border-rule py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <p className={`text-base text-ink ${item.read ? '' : 'font-bold'}`}>
                  {!item.read && <span aria-label="Не прочитано" className="unread-dot mr-2 inline-block h-2 w-2 rounded-full bg-accent align-middle" />}
                  {item.title}
                </p>
                <span className="text-xs text-mute tabular-nums">{formatDateTime(item.at)}</span>
              </div>
              <p className={`mt-0.5 text-sm ${item.read ? 'text-mute' : 'text-ink'}`}>{item.body}</p>
              {item.sent === 0 && <p className="mt-0.5 text-xs text-mute">На телефон не отправлено: подписанных устройств не было.</p>}
              <NoteLine noteKey={`n:${item.id}`} notes={notes} />
              <div className="mt-1 flex flex-wrap gap-x-3.5 text-sm sm:gap-x-5">
                {target && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!item.read) void api.journal.markNotificationsRead([item.id]).then(notifyNotificationsChanged, () => {});
                      // Сводка ведёт на отчёт за тот день, когда она пришла.
                      navigateTo(
                        item.kind === 'climateDigest'
                          ? digestRoute(dayOf(new Date(item.at)))
                          : item.kind === 'weeklyReport'
                            ? `weekly?day=${dayOf(new Date(item.at))}`
                            : target[0]
                      );
                    }}
                    className="link min-h-[44px] whitespace-nowrap"
                  >
                    Открыть «{target[1]}»
                  </button>
                )}
                {/* Что сделать с самим уведомлением — отдельной группой у правого края. */}
                <span className="ml-auto flex gap-x-3.5 sm:gap-x-5">
                  {!item.read && (
                    <button type="button" disabled={busy} onClick={() => void run(() => api.journal.markNotificationsRead([item.id]))} className="link-action min-h-[44px] whitespace-nowrap disabled:opacity-50">
                      Прочитано
                    </button>
                  )}
                  <button type="button" disabled={busy} onClick={() => void run(() => api.journal.deleteNotifications([item.id]))} className="link-action min-h-[44px] whitespace-nowrap text-danger disabled:opacity-50">
                    Удалить
                  </button>
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="text-sm text-mute">
        Здесь всё, что случалось, даже если уведомление на телефон не пришло. Хранятся последние 200 событий;
        отметки «прочитано» общие для всех, кто входит в приложение.
      </p>
    </div>
  );
};

/** Вкладка из адреса: `#/log?tab=notifications`. */
const tabFromHash = (): Tab => (/[?&]tab=notifications\b/.test(window.location.hash) ? 'notifications' : 'actions');

export const LogScreen: React.FC = () => {
  const [tab, setTab] = useState<Tab>(tabFromHash);
  useEffect(() => {
    const sync = () => setTab(tabFromHash());
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  return (
    <div className="space-y-6">
      <Segmented wide label="Что показать" options={TABS.map(([value, label]) => ({value, label}))} value={tab} onChange={setTab} />
      {tab === 'actions' ? <Actions /> : <Notifications />}
    </div>
  );
};
