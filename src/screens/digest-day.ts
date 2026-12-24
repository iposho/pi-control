/** День по часам устройства: 2026-12-24. */
export function dayOf(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** Соседний день: shiftDay('2026-12-24', -1) → '2026-12-23'. */
export function shiftDay(day: string, by: number): string {
  const [year, month, date] = day.split('-').map(Number);
  return dayOf(new Date(year, month - 1, date + by));
}

/** День из адреса «#/digest?day=2026-12-24»; нет или неверный — fallback. */
export function dayFromHash(hash: string, fallback: string): string {
  const match = /[?&]day=(\d{4}-\d{2}-\d{2})(?:&|$)/.exec(hash);
  if (!match) return fallback;
  return shiftDay(match[1], 0) === match[1] ? match[1] : fallback;
}

export const digestRoute = (day: string) => `digest?day=${day}`;

const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const WEEKDAYS = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];

/** «24 декабря, четверг». */
export function dayTitle(day: string): string {
  const [year, month, date] = day.split('-').map(Number);
  const parsed = new Date(year, month - 1, date);
  return `${date}\u00a0${MONTHS[month - 1]}, ${WEEKDAYS[parsed.getDay()]}`;
}
