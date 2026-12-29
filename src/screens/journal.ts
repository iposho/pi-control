import type {JournalEntry} from '../api/client';

type LocalEntry = Omit<JournalEntry, 'user'>;

/**
 * Общий журнал с сервера плюс записи устройства, которые до сервера не дошли (не было связи).
 * У таких записей нет автора. Новые сверху.
 */
export function mergeJournal(server: JournalEntry[], local: LocalEntry[]): JournalEntry[] {
  const known = new Set(server.map((entry) => entry.id));
  const onlyHere = local.filter((entry) => !known.has(entry.id)).map((entry) => ({...entry, user: ''}));
  return [...server, ...onlyHere].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

function wordByCount(count: number, one: string, few: string, many: string): string {
  const n = Math.abs(Math.trunc(count)) % 100;
  const last = n % 10;
  if (n > 10 && n < 20) return many;
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
}

/** Строка над списком уведомлений обычной фразой: «Одно новое из двенадцати» вместо «Непрочитанных: 1 из 12». */
export function notificationsLine(unread: number, total: number): string {
  const all = `${total} ${wordByCount(total, 'уведомление', 'уведомления', 'уведомлений')}`;
  if (total === 0) return 'Уведомлений нет';
  if (unread === 0) return total === 1 ? 'Одно уведомление, уже прочитано' : `${all}, все прочитаны`;
  if (unread === total) return total === 1 ? 'Одно новое уведомление' : `${all}, все новые`;
  const fresh = unread === 1 ? 'одно новое' : `${unread} ${wordByCount(unread, 'новое', 'новых', 'новых')}`;
  return `${all}, ${fresh}`;
}
