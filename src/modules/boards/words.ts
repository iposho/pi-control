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
