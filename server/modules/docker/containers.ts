import {execFile} from 'node:child_process';
import type {ContainerStatus, DockerContainer} from '../../../src/api/client.ts';

/** Запускает `docker` с аргументами и возвращает вывод. Подменяется в тестах. */
export type DockerRunner = (
  args: string[],
  timeoutMs?: number
) => Promise<{stdout: string; stderr: string}>;

export class DockerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DockerError';
  }
}

export const runDocker: DockerRunner = (args, timeoutMs = 15_000) =>
  new Promise((resolve, reject) => {
    // execFile без оболочки: аргументы не интерпретируются как команды.
    execFile(
      'docker',
      args,
      {timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024},
      (error, stdout, stderr) => {
        if (error) {
          reject(new DockerError(stderr.trim().split('\n')[0] || error.message));
          return;
        }
        resolve({stdout, stderr});
      }
    );
  });

const STATUSES: ContainerStatus[] = ['running', 'exited', 'paused', 'restarting', 'created', 'dead'];

function parseJsonLines(output: string): Array<Record<string, unknown>> {
  const rows: Array<Record<string, unknown>> = [];
  for (const line of output.split('\n')) {
    if (!line.trim()) continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (parsed && typeof parsed === 'object') rows.push(parsed as Record<string, unknown>);
    } catch {
      // Строка не в формате JSON — пропускаем.
    }
  }
  return rows;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** «0.0.0.0:3000->3000/tcp, [::]:3000->3000/tcp» → «3000→3000». */
export function formatPorts(raw: string): string {
  const seen = new Set<string>();
  for (const part of raw.split(',')) {
    const item = part.trim();
    if (!item) continue;
    const match = /(?:.*:)?(\d+(?:-\d+)?)->(\d+(?:-\d+)?)\/(\w+)/.exec(item);
    if (match) {
      seen.add(`${match[1]}→${match[2]}${match[3] === 'tcp' ? '' : `/${match[3]}`}`);
    }
    // Порты без публикации наружу не показываем: снаружи они недоступны.
  }
  return [...seen].join(', ');
}

/** «85.98MiB / 7.637GiB» → 86 (МБ). */
export function parseMemoryMb(raw: string): number | null {
  const match = /^\s*([\d.]+)\s*([KMGT]?i?B)/i.exec(raw);
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return null;
  const unit = match[2].toLowerCase();
  const factor =
    unit === 'b' ? 1 / 1024 ** 2
    : unit.startsWith('k') ? 1 / 1024
    : unit.startsWith('m') ? 1
    : unit.startsWith('g') ? 1024
    : 1024 ** 2;
  return Math.round(value * factor);
}

export function parsePercent(raw: string): number | null {
  const value = Number(raw.replace('%', '').trim());
  return raw.trim() !== '' && Number.isFinite(value) ? Math.round(value * 10) / 10 : null;
}

export function buildContainers(psOutput: string, statsOutput: string | null): DockerContainer[] {
  const stats = new Map<string, Record<string, unknown>>();
  for (const row of parseJsonLines(statsOutput ?? '')) {
    stats.set(text(row.ID), row);
  }

  return parseJsonLines(psOutput)
    .map((row): DockerContainer => {
      const id = text(row.ID);
      const state = text(row.State) as ContainerStatus;
      const status = STATUSES.includes(state) ? state : 'dead';
      const stat = status === 'running' ? stats.get(id) : undefined;
      return {
        id,
        name: text(row.Names),
        image: text(row.Image),
        status,
        statusText: text(row.Status),
        cpuPercent: stat ? parsePercent(text(stat.CPUPerc)) : null,
        memoryMb: stat ? parseMemoryMb(text(stat.MemUsage)) : null,
        ports: formatPorts(text(row.Ports)),
      };
    })
    .filter((container) => container.id !== '')
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function listContainers(run: DockerRunner): Promise<DockerContainer[]> {
  const [ps, stats] = await Promise.all([
    run(['ps', '--all', '--format', '{{json .}}']),
    // Статистика необязательна: без неё список всё равно отдаётся, нагрузка — прочерками.
    run(['stats', '--no-stream', '--format', '{{json .}}']).catch(() => null),
  ]);
  return buildContainers(ps.stdout, stats?.stdout ?? null);
}

/** Идентификатор контейнера: только шестнадцатеричные символы, как их отдаёт `docker ps`. */
export function isContainerId(value: string): boolean {
  return /^[a-f0-9]{12,64}$/.test(value);
}

// Управляющие последовательности терминала (цвета и т. п.).
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const MAX_LINE = 500;

/** Сводит вывод `docker logs --timestamps` в строки «[ЧЧ:ММ:СС] текст» по порядку времени. */
export function formatLogs(stdout: string, stderr: string, limit: number): string[] {
  const lines = `${stdout}\n${stderr}`
    .split('\n')
    .map((line) => line.replace(ANSI, '').replace(/\r/g, ''))
    .filter((line) => line.trim() !== '')
    // Метка времени в начале строки сортируется как текст.
    .sort((a, b) => a.slice(0, 30).localeCompare(b.slice(0, 30)))
    .slice(-limit);

  return lines.map((line) => {
    const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})\S*\s?(.*)$/.exec(line);
    const body = match ? match[2] : line;
    const clipped = body.length > MAX_LINE ? `${body.slice(0, MAX_LINE)}…` : body;
    if (!match) return clipped;
    const time = new Date(`${match[1]}Z`).toLocaleTimeString('ru-RU', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    return `[${time}] ${clipped}`;
  });
}

export async function readLogs(run: DockerRunner, id: string, limit = 100): Promise<string[]> {
  const {stdout, stderr} = await run(['logs', '--tail', String(limit), '--timestamps', id]);
  return formatLogs(stdout, stderr, limit);
}
