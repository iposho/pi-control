import type {DockerContainer} from '../api/client';
import {plural} from '../utils/format.ts';

/**
 * Что значит состояние контейнера для человека:
 * - finished — отработал и вышел без ошибки (разовая задача, например правка прав перед запуском): это не поломка;
 * - waiting — перезапускается, на паузе, создан и не запущен: стоит глянуть;
 * - failed — остановился с ошибкой или неизвестно почему;
 * - broken — Docker сам считает его сломанным.
 */
export type ContainerVerdict = 'ok' | 'finished' | 'waiting' | 'failed' | 'broken';

/** Код выхода из строки Docker «Exited (137) 2 hours ago»; null — в строке его нет. */
export function exitCode(statusText: string | null | undefined): number | null {
  const match = /\((\d+)\)/.exec(statusText ?? '');
  return match ? Number(match[1]) : null;
}

export function containerVerdict(container: Pick<DockerContainer, 'status' | 'statusText'>): ContainerVerdict {
  switch (container.status) {
    case 'running':
      return 'ok';
    case 'dead':
      return 'broken';
    case 'exited':
      return exitCode(container.statusText) === 0 ? 'finished' : 'failed';
    default:
      return 'waiting';
  }
}

/** С какой доли упавших контейнеров это уже авария, а не «один прилёг». */
export const FAILED_SHARE_DANGER = 0.2;
export const FAILED_COUNT_DANGER = 3;

export interface ContainersSummary {
  total: number;
  running: number;
  finished: number;
  waiting: number;
  failed: number;
  broken: number;
  /** null — всё в порядке; warn — стоит глянуть; danger — авария. */
  level: 'warn' | 'danger' | null;
  /** «работают все 26», «работают 25, один завершил работу», «работают 20 из 26, упали 6». */
  text: string;
}

export function summarizeContainers(containers: Pick<DockerContainer, 'status' | 'statusText'>[]): ContainersSummary {
  const count = {ok: 0, finished: 0, waiting: 0, failed: 0, broken: 0};
  for (const container of containers) count[containerVerdict(container)]++;
  const total = containers.length;
  const down = count.failed + count.broken;
  // Разовые задачи в долю не входят: они и не должны работать.
  const expected = total - count.finished;
  const level =
    count.broken > 0 || down >= FAILED_COUNT_DANGER || (expected > 0 && down / expected >= FAILED_SHARE_DANGER)
      ? 'danger'
      : down > 0 || count.waiting > 0
        ? 'warn'
        : null;

  const parts: string[] = [];
  if (down > 0) parts.push(`${plural(down, 'остановлен', 'остановлены', 'остановлены')} ${down}`);
  if (count.waiting > 0) parts.push(`${plural(count.waiting, 'ждёт', 'ждут', 'ждут')} ${count.waiting}`);
  if (count.finished > 0) {
    parts.push(`${count.finished} ${plural(count.finished, 'завершил', 'завершили', 'завершили')} работу`);
  }
  const text =
    parts.length === 0
      ? `работают все ${total}`
      : down + count.waiting === 0
        ? `работают ${count.ok}, ${parts.join(', ')}`
        : `работают ${count.ok} из ${expected}, ${parts.join(', ')}`;
  return {total, running: count.ok, ...count, level, text};
}
