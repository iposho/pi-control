import {execFile, spawn} from 'node:child_process';
import type {ContainerStatus, DockerContainer, DockerImage} from '../../../src/api/client.ts';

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

/** Сколько последних строк журнала можно запросить на экран. */
export const LOG_LIMITS = [100, 500, 2000] as const;

/** Разбирает параметр `lines`: не задан — 100, чужое значение — null. */
export function parseLogLimit(raw: unknown): number | null {
  if (raw === undefined) return LOG_LIMITS[0];
  const value = typeof raw === 'string' && /^\d{1,5}$/.test(raw) ? Number(raw) : NaN;
  return (LOG_LIMITS as readonly number[]).includes(value) ? value : null;
}

export async function readLogs(run: DockerRunner, id: string, limit: number = LOG_LIMITS[0]): Promise<string[]> {
  const {stdout, stderr} = await run(['logs', '--tail', String(limit), '--timestamps', id]);
  return formatLogs(stdout, stderr, limit);
}

/** Файл журнала: не больше стольких последних строк… */
export const LOG_FILE_LINES = 10_000;
/** …и не больше стольких байт: остаётся самый свежий хвост. */
export const LOG_FILE_BYTES = 5 * 1024 * 1024;
const LOG_FILE_TIMEOUT_MS = 30_000;

/**
 * Читает хвост журнала контейнера для файла. Возвращает сырой вывод двух потоков;
 * каждый уже обрезан с начала до `maxBytes`. Подменяется в тестах.
 */
export type LogDumper = (
  id: string,
  lines: number,
  maxBytes: number
) => Promise<{stdout: string; stderr: string; truncated: boolean}>;

/**
 * Вывод читается потоком и в памяти держится только хвост: журнал любой величины
 * не займёт больше `maxBytes` на поток и не продержит сервер дольше 30 секунд.
 */
export const dumpDockerLogs: LogDumper = (id, lines, maxBytes) =>
  new Promise((resolve, reject) => {
    const child = spawn('docker', ['logs', '--tail', String(lines), '--timestamps', id], {
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: LOG_FILE_TIMEOUT_MS,
    });
    let truncated = false;
    const tail = () => {
      const chunks: Buffer[] = [];
      let size = 0;
      return {
        push(chunk: Buffer) {
          chunks.push(chunk);
          size += chunk.length;
          // Старые куски уходят, пока без них остаётся не меньше `maxBytes`.
          while (chunks.length > 1 && size - chunks[0].length >= maxBytes) {
            size -= chunks.shift()!.length;
            truncated = true;
          }
        },
        text() {
          const all = Buffer.concat(chunks);
          if (all.length <= maxBytes) return all.toString('utf8');
          truncated = true;
          // Первая строка после обрезки неполная — выбрасываем её.
          const cut = all.subarray(all.length - maxBytes);
          return cut.subarray(cut.indexOf(10) + 1).toString('utf8');
        },
      };
    };
    const out = tail();
    const err = tail();
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
    child.on('error', (error) => reject(new DockerError(error.message)));
    child.on('close', (code, signal) => {
      if (code !== 0) {
        reject(new DockerError(signal ? `docker logs остановлен: ${signal}` : `docker logs завершился с кодом ${code}`));
        return;
      }
      const stdout = out.text();
      const stderr = err.text();
      resolve({stdout, stderr, truncated});
    });
  });

/**
 * Собирает текст файла журнала: строки двух потоков по порядку времени, без цветовых кодов,
 * с полными метками времени. Если текст длиннее `maxBytes`, остаётся свежий хвост.
 */
export function buildLogFile(
  stdout: string,
  stderr: string,
  maxBytes: number = LOG_FILE_BYTES
): {text: string; truncated: boolean} {
  const lines = `${stdout}\n${stderr}`
    .split('\n')
    .map((line) => line.replace(ANSI, '').replace(/\r/g, ''))
    .filter((line) => line.trim() !== '')
    .sort((a, b) => a.slice(0, 30).localeCompare(b.slice(0, 30)));
  let size = 0;
  let first = lines.length;
  while (first > 0) {
    const next = Buffer.byteLength(lines[first - 1], 'utf8') + 1;
    if (size + next > maxBytes) break;
    size += next;
    first--;
  }
  return {text: lines.slice(first).join('\n') + (first < lines.length ? '\n' : ''), truncated: first > 0};
}

/** «213MB», «1.2GB», «45.6kB» → байты. Docker считает размеры десятичными единицами. */
export function parseImageSize(raw: string): number | null {
  const match = /^\s*([\d.]+)\s*([kKMGT]?)B\s*$/.exec(raw);
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return null;
  const power = {'': 0, k: 1, K: 1, M: 2, G: 3, T: 4}[match[2]] ?? 0;
  return Math.round(value * 1000 ** power);
}

/** «2026-12-23 21:41:31 +0400 +04» → время в ISO; непонятная строка — null. */
export function parseImageDate(raw: string): string | null {
  const match = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) ([+-]\d{2})(\d{2})/.exec(raw.trim());
  if (!match) return null;
  const date = new Date(`${match[1]}T${match[2]}${match[3]}:${match[4]}`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function buildImages(output: string): DockerImage[] {
  return parseJsonLines(output)
    .map((row): DockerImage => {
      const repository = text(row.Repository);
      const tag = text(row.Tag);
      const containers = Number(text(row.Containers));
      return {
        id: text(row.ID).replace(/^sha256:/, '').slice(0, 12),
        // Слой без имени Docker показывает как «<none>».
        repository: repository === '<none>' ? null : repository,
        tag: tag === '<none>' ? null : tag,
        sizeBytes: parseImageSize(text(row.Size)),
        createdAt: parseImageDate(text(row.CreatedAt)),
        // Старый Docker числа контейнеров не сообщает («N/A»): тогда неизвестно.
        inUse: text(row.Containers).trim() !== '' && Number.isInteger(containers) ? containers > 0 : null,
      };
    })
    .filter((image) => image.id !== '')
    .sort(
      (a, b) =>
        (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0) ||
        `${a.repository ?? ''}:${a.tag ?? ''}`.localeCompare(`${b.repository ?? ''}:${b.tag ?? ''}`)
    );
}

/** Список образов. Только чтение: удаление образов — в очистке диска. */
export async function listImages(run: DockerRunner): Promise<DockerImage[]> {
  const {stdout} = await run(['images', '--format', '{{json .}}']);
  return buildImages(stdout);
}
