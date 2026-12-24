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
