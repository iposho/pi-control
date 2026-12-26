import type {Board} from '../../api/client.ts';
import {formatWhen, plural} from '../../utils/format.ts';

/** Словами о сигнале Wi-Fi: цифра в дБм мало кому что-то говорит. */
export function signalLabel(dbm: number): string {
  if (dbm >= -60) return 'отличный';
  if (dbm >= -70) return 'хороший';
  if (dbm >= -80) return 'средний';
  return 'слабый';
}

/** Итог одной строкой: «на связи все 5», «на связи 3 из 5, молчат: Спальня, Фламинго». */
export function boardsSummary(boards: Board[]): {text: string; level: 'warn' | 'danger' | null} {
  const silent = boards.filter((board) => !board.online);
  const troubled = boards.filter((board) => board.online && board.problems.length > 0);
  if (boards.length === 0) return {text: 'устройств нет', level: null};
  if (silent.length === 0 && troubled.length === 0) return {text: `на связи все ${boards.length}`, level: null};
  const parts = [`на связи ${boards.length - silent.length} из ${boards.length}`];
  if (silent.length > 0) parts.push(`${plural(silent.length, 'молчит', 'молчат', 'молчат')}: ${silent.map((board) => board.name).join(', ')}`);
  if (troubled.length > 0) parts.push(`сбои: ${troubled.map((board) => board.name).join(', ')}`);
  // Половина и больше молчит — это уже не один прилёгший датчик.
  return {text: parts.join(', '), level: silent.length * 2 >= boards.length ? 'danger' : 'warn'};
}

/** С какого числа обрывов за сутки связь считается неустойчивой: пара обрывов бывает у всех. */
export const FLAKY_DROPS = 20;

const isDrops = (problem: string) => problem.startsWith('связь рвалась');

const listNames = (boards: Board[]) => {
  const names = boards.map((board) => board.name);
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} и ${names[names.length - 1]}`;
};

/** Сначала молчащие, потом со сбоями; внутри — у кого связь рвётся чаще. */
export function byTrouble(a: Board, b: Board): number {
  const weight = (board: Board) => (!board.online ? 0 : board.problems.length > 0 ? 1 : 2);
  return weight(a) - weight(b) || b.dropsDay - a.dropsDay || a.name.localeCompare(b.name, 'ru');
}

/** Вывод для заголовка экрана: «Спальня молчит, Фламинго теряет связь». `worse` — ответ gettingWorse(). */
export function boardsHeadline(boards: Board[], worse = false): string {
  if (boards.length === 0) return 'Устройств нет';
  const silent = boards.filter((board) => !board.online);
  const flaky = boards.filter((board) => board.online && board.problems.some(isDrops)).sort((a, b) => b.dropsDay - a.dropsDay);
  const other = boards.filter((board) => board.online && board.problems.some((problem) => !isDrops(problem)));
  // «Чаще всех» — только если это правда: рекордсмен мог сейчас и замолчать.
  const worst = flaky.length > 0 && boards.every((board) => board.dropsDay <= flaky[0].dropsDay);
  const parts: string[] = [];
  if (silent.length > 0) parts.push(`${listNames(silent)} ${silent.length === 1 ? 'молчит' : 'молчат'}`);
  if (flaky.length === 1) parts.push(`${flaky[0].name} теряет связь`);
  if (flaky.length > 1 && worse) parts.push(`${parts.length > 0 ? 'связь' : 'Связь'} рвётся чаще, чем раньше`);
  else if (flaky.length > 1 && worst) parts.push(`${parts.length > 0 ? 'чаще всех' : 'Чаще всех'} связь теряет ${flaky[0].name}`);
  if (parts.length > 0) return parts.join(', ');
  return other.length > 0 ? `Все на связи, но есть сбои: ${listNames(other)}` : `Все ${boards.length} на связи`;
}

/** Вторая строка у платы: сбой, а если его нет — сигнал. Обрывы сюда не входят, они стоят числом справа. */
export function boardNote(board: Board): string {
  if (!board.online) return board.lastSeenAt ? `с ${formatWhen(board.lastSeenAt)}` : 'сообщений ещё не было';
  const faults = board.problems.filter((problem) => !isDrops(problem));
  if (faults.length > 0) return faults.join(', ');
  return board.signalDbm !== null ? `сигнал ${signalLabel(board.signalDbm)}` : 'на связи';
}

/** Коды запуска ESP32: одни прошивки присылают слово, другие — номер из esp_reset_reason(). */
const BOOT_REASONS: Record<string, string> = {
  power_on: 'включили питание',
  '1': 'включили питание',
  external: 'нажали кнопку сброса',
  '2': 'нажали кнопку сброса',
  software: 'перезапустилась сама, по команде программы',
  '3': 'перезапустилась сама, по команде программы',
  panic: 'сбой программы',
  '4': 'сбой программы',
  int_wdt: 'программа зависла',
  '5': 'программа зависла',
  task_wdt: 'программа зависла',
  '6': 'программа зависла',
  wdt: 'программа зависла',
  '7': 'программа зависла',
  deep_sleep: 'проснулась',
  '8': 'проснулась',
  brownout: 'просело питание',
  '9': 'просело питание',
};

/** Причина последнего запуска словами; незнакомый код показывается как есть. */
export function bootReason(code: string): string {
  return BOOT_REASONS[code.toLowerCase()] ?? code;
}

const MONTHS: Record<string, string> = {
  Jan: 'января', Feb: 'февраля', Mar: 'марта', Apr: 'апреля', May: 'мая', Jun: 'июня',
  Jul: 'июля', Aug: 'августа', Sep: 'сентября', Oct: 'октября', Nov: 'ноября', Dec: 'декабря',
};

/** Дата сборки от компилятора, «Dec 23 2026 02:41:07», по-русски. */
export function buildDate(raw: string): string {
  const match = /^([A-Z][a-z]{2})\s+(\d{1,2}) (\d{4}) (\d\d:\d\d)/.exec(raw);
  const month = match ? MONTHS[match[1]] : undefined;
  return match && month ? `${Number(match[2])} ${month} ${match[3]}, ${match[4]}` : raw;
}

export interface HistoryDay {
  day: string;
  drops: number;
  signalDbm: number | null;
  messages: number;
}

const DAY_MS = 86_400_000;

/** Последние дни по календарю, одинаковые для всех плат: иначе столбики соседних строк были бы о разных днях. */
export function lastDays(history: Record<string, HistoryDay[]>, count = 8): string[] {
  const latest = Object.values(history).flatMap((days) => days.map((day) => day.day)).sort().at(-1);
  if (!latest) return [];
  const end = Date.parse(`${latest}T00:00:00Z`);
  return Array.from({length: count}, (_, index) => new Date(end - (count - 1 - index) * DAY_MS).toISOString().slice(0, 10));
}

/** Стало ли со связью хуже у всех плат вместе: последние три дня против дней до них. */
export function gettingWorse(history: Record<string, HistoryDay[]>): boolean {
  const days = lastDays(history);
  if (days.length === 0) return false;
  const total = (day: string) => Object.values(history).reduce((sum, list) => sum + (list.find((item) => item.day === day)?.drops ?? 0), 0);
  const perDay = (list: string[]) => list.reduce((sum, day) => sum + total(day), 0) / list.length;
  const [before, recent] = [perDay(days.slice(0, -3)), perDay(days.slice(-3))];
  return recent >= before * 2 && recent - before >= FLAKY_DROPS;
}

const times = (count: number) => {
  const tail = count % 100 > 10 && count % 100 < 20 ? 'раз' : count % 10 >= 2 && count % 10 <= 4 ? 'раза' : 'раз';
  return `${count} ${tail}`;
};

/**
 * Что стало со связью платы: сравнивает последние три дня с предыдущими.
 * Сегодняшний день неполный, поэтому сравниваются обрывы в среднем за день.
 */
export function historyLine(days: HistoryDay[]): string {
  if (days.length === 0) return 'За две недели от платы не было ни одного сообщения.';
  const total = days.reduce((sum, day) => sum + day.drops, 0);
  if (total === 0) return `За ${days.length === 1 ? 'день' : `${days.length} дн.`} связь не обрывалась ни разу.`;
  const head = `За ${days.length} дн. связь обрывалась ${times(total)}`;
  if (days.length < 6) return `${head}.`;
  const perDay = (list: HistoryDay[]) => list.reduce((sum, day) => sum + day.drops, 0) / list.length;
  const [before, recent] = [perDay(days.slice(0, -3)), perDay(days.slice(-3))];
  const round = (value: number) => (value >= 10 ? Math.round(value) : Math.round(value * 10) / 10).toLocaleString('ru-RU');
  if (recent <= before * 0.5) return `${head}; в последние три дня стало лучше: ${round(recent)} в день против ${round(before)}.`;
  if (recent >= before * 2 && recent - before >= 1) return `${head}; в последние три дня стало хуже: ${round(recent)} в день против ${round(before)}.`;
  return `${head}, в среднем ${round(total / days.length)} в день — без заметных перемен.`;
}
