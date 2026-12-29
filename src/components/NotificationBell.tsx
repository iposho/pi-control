import React, {useEffect, useState} from 'react';
import {Bell} from 'lucide-react';
import {AvantIcon} from './AvantIcon';
import {api} from '../api/client';
import {useApp} from '../context/AppContext';
import {useApiQuery} from '../hooks/useApiQuery';
import {unseenReleases} from '../version';

/** Список уведомлений изменился (прочитали, удалили) — все, кто его показывает, перечитывают. */
export const NOTIFICATIONS_CHANGED = 'pi:notifications-changed';
export const notifyNotificationsChanged = () => window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));

export const NOTIFICATIONS_ROUTE = 'log?tab=notifications';

/** Колокольчик в шапке: сколько непрочитанного и переход к списку уведомлений. */
export const NotificationBell: React.FC<{className?: string}> = ({className = ''}) => {
  const {navigateTo} = useApp();
  const history = useApiQuery('notifications_history', api.journal.notifications);
  const [releases, setReleases] = useState(() => unseenReleases().length);

  useEffect(() => {
    const refresh = () => {
      setReleases(unseenReleases().length);
      void history.refetch();
    };
    window.addEventListener(NOTIFICATIONS_CHANGED, refresh);
    return () => window.removeEventListener(NOTIFICATIONS_CHANGED, refresh);
    // refetch меняется на каждом рендере; подписка нужна одна.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Новая версия приложения считается одним непрочитанным уведомлением.
  const unread = (history.data?.filter((item) => !item.read).length ?? 0) + (releases > 0 ? 1 : 0);
  const label = unread > 0 ? `Уведомления, непрочитанных: ${unread}` : 'Уведомления';

  return (
    <button
      type="button"
      onClick={() => navigateTo(NOTIFICATIONS_ROUTE)}
      aria-label={label}
      title={label}
      className={`bell relative flex h-11 w-11 shrink-0 items-center justify-center text-ink ${className}`}
    >
      <Bell className="h-5 w-5" />
      <AvantIcon name="bell" className="h-6 w-6" />
      {unread > 0 && (
        <span className="absolute top-1 right-0.5 min-w-[18px] rounded-full bg-accent px-1 text-center text-[11px] leading-[18px] font-bold text-on-accent tabular-nums">
          {unread > 99 ? '99+' : unread}
        </span>
      )}
    </button>
  );
};
