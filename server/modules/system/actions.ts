import {execFile} from 'node:child_process';
import {statfs} from 'node:fs/promises';
import {setTimeout as sleep} from 'node:timers/promises';
import type {JobTask} from '../../jobs.ts';

/** Запускает системную команду; ненулевой код завершения — ошибка. Подменяется в тестах. */
export type ActionRunner = (command: string, args: string[], timeoutMs: number) => Promise<void>;

export const runAction: ActionRunner = (command, args, timeoutMs) =>
  new Promise((resolve, reject) => {
    execFile(command, args, {timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024}, (error, _out, stderr) => {
      if (error) {
        const detail = stderr.trim().split('\n').slice(-3).join(' | ') || error.message;
        reject(new Error(`${command} ${args.join(' ')}: ${detail}`));
        return;
      }
      resolve();
    });
  });

const MINUTE = 60_000;

// `sudo -n` никогда не спрашивает пароль: без настроенного доступа команда сразу падает.
const sudo = (...args: string[]): [string, string[]] => ['sudo', ['-n', ...args]];

export interface ActionDeps {
  run: ActionRunner;
  /** Свободное место на диске в байтах. */
  freeBytes?: () => Promise<number>;
  /** Пауза перед перезагрузкой, чтобы приложение успело получить ответ. */
  rebootDelayMs?: number;
  /** Сколько ждать, что сервер действительно уйдёт в перезагрузку. */
  rebootWaitMs?: number;
}

async function rootFreeBytes(): Promise<number> {
  const disk = await statfs('/');
  return disk.bavail * disk.bsize;
}

/** Перезагрузка Raspberry Pi. Завершённой задачу отмечает сервер после запуска. */
export function rebootTask(deps: ActionDeps): JobTask {
  return async (progress) => {
    await sleep(deps.rebootDelayMs ?? 2_000);
    progress('Остановка сервисов и перезагрузка Raspberry Pi...');
    await deps.run(...sudo('systemctl', 'reboot'), MINUTE);
    // Если сервер всё ещё работает спустя это время, перезагрузка не состоялась.
    await sleep(deps.rebootWaitMs ?? 3 * MINUTE);
    throw new Error('система не ушла в перезагрузку');
  };
}

/** Обновление пакетов: только `upgrade`, без удаления и замены пакетов. */
export function updateTask(deps: ActionDeps): JobTask {
  return async (progress) => {
    progress('Обновление списка пакетов...');
    await deps.run(...sudo('apt-get', 'update'), 10 * MINUTE);
    progress('Установка обновлений пакетов системы...');
    await deps.run(
      ...sudo(
        'env',
        'DEBIAN_FRONTEND=noninteractive',
        'apt-get',
        '-y',
        // При конфликте настроек остаётся текущий файл: обновление не ждёт ответа.
        '-o',
        'Dpkg::Options::=--force-confold',
        'upgrade'
      ),
      45 * MINUTE
    );
    return 'Пакеты системы обновлены.';
  };
}

export function formatFreed(bytes: number): string {
  const freed = Math.max(0, bytes);
  if (freed >= 1024 ** 3) return `${(freed / 1024 ** 3).toFixed(1)} ГБ`;
  return `${Math.round(freed / 1024 ** 2)} МБ`;
}

export type CleanMode = 'quick' | 'docker' | 'deep';

export function isCleanMode(value: unknown): value is CleanMode {
  return value === 'quick' || value === 'docker' || value === 'deep';
}

type Step = {message: string; command: [string, string[]]; timeoutMs: number};

/**
 * Варианты очистки. Личные файлы, тома и работающие контейнеры не трогает ни один.
 * - quick: кэш пакетов и системные журналы старше 14 дней;
 * - docker: слои без имени и кэш сборки;
 * - deep: всё перечисленное, ненужные пакеты, журналы старше 7 дней и все образы,
 *   которыми не пользуется ни один контейнер (их придётся скачать заново).
 */
export function cleanSteps(mode: CleanMode): Step[] {
  const aptClean: Step = {
    message: 'Очистка кэша пакетов...',
    command: sudo('apt-get', 'clean'),
    timeoutMs: 5 * MINUTE,
  };
  const journal = (days: number): Step => ({
    message: `Очистка системных журналов старше ${days} дней...`,
    command: sudo('journalctl', `--vacuum-time=${days}d`),
    timeoutMs: 5 * MINUTE,
  });
  const builder: Step = {
    message: 'Очистка кэша сборки Docker...',
    command: ['docker', ['builder', 'prune', '--force']],
    timeoutMs: 10 * MINUTE,
  };
  const dangling: Step = {
    message: 'Удаление слоёв Docker без имени...',
    command: ['docker', ['image', 'prune', '--force']],
    timeoutMs: 10 * MINUTE,
  };
  if (mode === 'quick') return [aptClean, journal(14)];
  if (mode === 'docker') return [dangling, builder];
  return [
    aptClean,
    {
      message: 'Удаление ненужных пакетов...',
      command: sudo('env', 'DEBIAN_FRONTEND=noninteractive', 'apt-get', '-y', 'autoremove'),
      timeoutMs: 15 * MINUTE,
    },
    journal(7),
    {
      message: 'Удаление образов Docker, которыми не пользуется ни один контейнер...',
      command: ['docker', ['image', 'prune', '--all', '--force']],
      timeoutMs: 15 * MINUTE,
    },
    builder,
  ];
}

export function cleanDiskTask(deps: ActionDeps, mode: CleanMode = 'quick'): JobTask {
  const freeBytes = deps.freeBytes ?? rootFreeBytes;
  return async (progress) => {
    const before = await freeBytes();
    for (const step of cleanSteps(mode)) {
      progress(step.message);
      await deps.run(...step.command, step.timeoutMs);
    }
    const after = await freeBytes();
    return `Очистка завершена. Освобождено ${formatFreed(after - before)}.`;
  };
}
