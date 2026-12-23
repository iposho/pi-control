const NBSP = '\u00a0';

/** Размер файла по-русски: 2,3 ГБ, 512 МБ. */
export function formatBytes(bytes: number): string {
  const units = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const digits = unit >= 3 && value < 100 ? 1 : 0;
  return `${value.toLocaleString('ru-RU', {minimumFractionDigits: digits, maximumFractionDigits: digits})}${NBSP}${units[unit]}`;
}

/** Дата и время коротко: 23 декабря, 08:15. */
export function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString('ru-RU', {day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit'});
}
