import type {ContainerStatus} from '../../api/client';
// Расширение указано явно: файл запускается ещё и в node:test, а он без расширения модуль не найдёт.
import {plural} from '../../utils/format.ts';

const NBSP = '\u00a0';

/** Состояние неработающего контейнера одним словом — стоит в таблице на месте цифр. */
export const STATE_WORDS: Record<ContainerStatus, string> = {
  running: 'работает',
  exited: 'остановлен',
  paused: 'на паузе',
  restarting: 'перезапускается',
  created: 'не запускался',
  dead: 'сломан',
};

/**
 * Имя образа, которое стоит показывать. Docker подставляет хеш, когда у образа нет имени
 * (`77b9eb371a1a`, `sha256:…`) — человеку он ничего не говорит, поэтому вместо него null.
 */
export function imageLabel(image: string): string | null {
  const name = image.trim().replace(/@sha256:[0-9a-f]+$/i, '');
  if (!name || /^(sha256:)?[0-9a-f]{12,}$/i.test(name)) return null;
  return name;
}

// Формы в винительном падеже: «работает 1 минуту», «остановлен 2 недели назад».
const UNITS: Record<string, {forms: [string, string, string]; genitive: string}> = {
  second: {forms: ['секунду', 'секунды', 'секунд'], genitive: 'секунды'},
  minute: {forms: ['минуту', 'минуты', 'минут'], genitive: 'минуты'},
  hour: {forms: ['час', 'часа', 'часов'], genitive: 'часа'},
  day: {forms: ['день', 'дня', 'дней'], genitive: 'дня'},
  week: {forms: ['неделю', 'недели', 'недель'], genitive: 'недели'},
  month: {forms: ['месяц', 'месяца', 'месяцев'], genitive: 'месяца'},
  year: {forms: ['год', 'года', 'лет'], genitive: 'года'},
};

/**
 * Срок из строки Docker по-русски: «19 minutes» → «19 минут», «About an hour» → «около часа»,
 * «Less than a second» → «меньше секунды». Если срока в строке нет — null.
 */
export function durationFromDocker(text: string): string | null {
  const match = /(less than|about)?\s*\b(\d+|an?)\s+(second|minute|hour|day|week|month|year)s?\b/i.exec(text);
  if (!match) return null;
  const unit = UNITS[match[3].toLowerCase()];
  const approx = match[1]?.toLowerCase();
  if (approx === 'less than') return `меньше ${unit.genitive}`;
  if (approx === 'about') return `около ${unit.genitive}`;
  const count = /^\d+$/.test(match[2]) ? Number(match[2]) : 1;
  return `${count}${NBSP}${plural(count, ...unit.forms)}`;
}

/**
 * Строка состояния Docker словами: «Up 8 days (healthy)» → «работает 8 дней»,
 * «Exited (1) 2 hours ago» → «остановлен 2 часа назад, с ошибкой (код 1)».
 * Норму («healthy», код 0) не упоминаем — пишем только то, что отличается от неё.
 */
export function statusWords(status: ContainerStatus, statusText: string): string {
  const text = statusText.trim();
  const span = durationFromDocker(text);

  if (status === 'running' || status === 'paused') {
    const parts = [status === 'paused' ? 'на паузе' : span ? `работает ${span}` : 'работает'];
    if (status === 'paused' && span) parts.push(`запущен ${span} назад`);
    if (/\(unhealthy\)/i.test(text)) parts.push('проверка не проходит');
    else if (/health: starting/i.test(text)) parts.push('проверка ещё идёт');
    return parts.join(', ');
  }

  const ago = span ? ` ${span} назад` : '';
  if (status === 'restarting') return span ? `перезапускается, последняя попытка${ago}` : 'перезапускается';
  if (status === 'created') return 'создан, но не запускался';
  if (status === 'dead') return 'сломан, Docker не может его ни запустить, ни удалить';

  const code = /^exited\s*\((\d+)\)/i.exec(text);
  const failed = code && code[1] !== '0' ? `, с ошибкой (код${NBSP}${code[1]})` : '';
  return `остановлен${ago}${failed}`;
}
