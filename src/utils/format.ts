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

/** Число по-русски: запятая в дробях, узкий пробел между разрядами. */
export function num(value: number, digits = 0): string {
  return value
    .toLocaleString('ru-RU', {minimumFractionDigits: digits, maximumFractionDigits: digits})
    .replace(/\u00a0/g, '\u202f');
}

/** Число с единицей через неразрывный пробел: 79 %, 4,5 ГБ. */
export function withUnit(value: number, unit: string, digits = 0): string {
  return `${num(value, digits)}${NBSP}${unit}`;
}

/** Градусы с настоящим минусом: −4°, 25,1°. */
export function degrees(value: number, digits = 0): string {
  return `${value < 0 && Number(value.toFixed(digits)) !== 0 ? '−' : ''}${num(Math.abs(value), digits)}°`;
}

/** Слово по числу: plural(3, 'день', 'дня', 'дней') → «дня». */
export function plural(count: number, one: string, few: string, many: string): string {
  const n = Math.abs(Math.trunc(count)) % 100;
  const last = n % 10;
  if (n > 10 && n < 20) return many;
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
}

/** Сколько прошло, словами: «8 дней 9 часов», «19 минут». Для таблиц и предложений. */
export function durationWords(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return '—';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.max(1, Math.floor((seconds % 3600) / 60));
  const d = `${days}${NBSP}${plural(days, 'день', 'дня', 'дней')}`;
  const h = `${hours}${NBSP}${plural(hours, 'час', 'часа', 'часов')}`;
  const m = `${mins}${NBSP}${plural(mins, 'минута', 'минуты', 'минут')}`;
  if (days > 0) return hours > 0 ? `${d} ${h}` : d;
  if (hours > 0) return h;
  return m;
}
