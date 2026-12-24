import type {Board} from '../../api/client.ts';
import {plural} from '../../utils/format.ts';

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

export interface HistoryDay {
  day: string;
  drops: number;
  signalDbm: number | null;
  messages: number;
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
