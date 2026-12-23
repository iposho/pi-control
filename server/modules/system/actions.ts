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

/**
 * Очистка диска: кэш пакетов, старые системные журналы, неиспользуемые слои Docker.
 * Личные файлы, временные папки и образы с именами не трогаются.
 */
export function cleanDiskTask(deps: ActionDeps): JobTask {
  const freeBytes = deps.freeBytes ?? rootFreeBytes;
  return async (progress) => {
    const before = await freeBytes();
    progress('Очистка кэша пакетов...');
    await deps.run(...sudo('apt-get', 'clean'), 5 * MINUTE);
    progress('Очистка системных журналов старше 14 дней...');
    await deps.run(...sudo('journalctl', '--vacuum-time=14d'), 5 * MINUTE);
    progress('Удаление неиспользуемых слоёв Docker...');
    await deps.run('docker', ['image', 'prune', '--force'], 10 * MINUTE);
    await deps.run('docker', ['builder', 'prune', '--force'], 10 * MINUTE);
    const after = await freeBytes();
    return `Очистка завершена. Освобождено ${formatFreed(after - before)}.`;
  };
}
