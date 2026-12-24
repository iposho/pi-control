import {execFile} from 'node:child_process';
import type {RunningTask} from '../../jobs.ts';

export type Probe = (command: string, args: string[]) => Promise<string | null>;

const realProbe: Probe = (command, args) =>
  new Promise((resolve) => {
    execFile(command, args, {timeout: 5000}, (error, stdout) => resolve(error ? null : stdout));
  });

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Шаблон для pgrep: сам скрипт копирования, а не backup-verify и не редактор с его именем. */
export const backupProcessPattern = (command: string) => `(^|/| )(ba)?sh ${escape(command)}( |$)`;

/**
 * Идёт ли копирование, запущенное мимо приложения (cron или терминал).
 * Возвращает пустой список, если процесса нет или узнать не удалось.
 */
export async function findScheduledBackup(
  command: string,
  probe: Probe = realProbe,
  now: Date = new Date()
): Promise<RunningTask[]> {
  // -o: самый старый из подходящих — сам скрипт, а не его дочерние оболочки.
  const pid = (await probe('pgrep', ['-o', '-f', backupProcessPattern(command)]))?.trim();
  if (!pid || !/^\d+$/.test(pid)) return [];
  const seconds = Number((await probe('ps', ['-o', 'etimes=', '-p', pid]))?.trim());
  const startedAt = new Date(now.getTime() - (Number.isFinite(seconds) ? seconds : 0) * 1000);
  return [
    {
      id: `backup-${pid}`,
      kind: 'backup',
      title: 'резервная копия',
      message: 'Запущена по расписанию',
      startedAt: startedAt.toISOString(),
      source: 'schedule',
    },
  ];
}
