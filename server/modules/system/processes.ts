import {readdir, readFile} from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import type {ProcessLoad, ProcessesInfo} from '../../../src/api/client.ts';
import type {InfoRunner} from './inventory.ts';

/** Один процесс из /proc/<pid>/stat: сколько тиков процессора потратил и сколько страниц памяти держит. */
export interface ProcSample {
  pid: number;
  comm: string;
  ticks: number;
  rssPages: number;
}

/** Разбор /proc/<pid>/stat. Имя стоит в скобках и само может содержать скобки и пробелы, поэтому ищем последнюю «)». */
export function parseProcStat(content: string | null): ProcSample | null {
  if (!content) return null;
  const open = content.indexOf('(');
  const close = content.lastIndexOf(')');
  if (open < 0 || close < open) return null;
  const pid = Number(content.slice(0, open).trim());
  // После скобки идут поля с третьего: состояние, родитель… utime — 14-е, stime — 15-е, rss — 24-е.
  const rest = content.slice(close + 1).trim().split(/\s+/);
  const ticks = Number(rest[11]) + Number(rest[12]);
  const rssPages = Number(rest[21]);
  if (!Number.isInteger(pid) || !Number.isFinite(ticks) || !Number.isFinite(rssPages)) return null;
  return {pid, comm: content.slice(open + 1, close), ticks, rssPages};
}

/** Сумма тиков всех ядер из первой строки /proc/stat: и занятых, и простоя. */
export function parseCpuTotal(content: string | null): number | null {
  const line = (content ?? '').split('\n').find((item) => item.startsWith('cpu '));
  if (!line) return null;
  // Гостевое время уже учтено в user и nice, поэтому берём первые восемь полей.
  const fields = line.trim().split(/\s+/).slice(1, 9).map(Number);
  return fields.length > 0 && fields.every(Number.isFinite) ? fields.reduce((sum, value) => sum + value, 0) : null;
}

const INTERPRETERS = /^(node|nodejs|bun|deno|python\d*(\.\d+)?|ruby|perl|php|bash|sh|dash)$/;
// Имена, по которым не понять, что запущено: вместо них показываем папку проекта.
const GENERIC_SCRIPTS = /^(index|main|app|server|start|run|bot|cli|__main__)$/;
const GENERIC_DIRS = /^(src|dist|build|bin|lib|server|app|out)$/;
const SAFE_NAME = /^[\w@.+-]{1,60}$/;

function scriptTitle(script: string): string | null {
  const parts = script.split('/').filter(Boolean);
  const file = parts.pop();
  if (!file) return null;
  if (GENERIC_SCRIPTS.test(file.replace(/\.[a-z]+$/i, ''))) {
    while (parts.length > 0 && GENERIC_DIRS.test(parts[parts.length - 1])) parts.pop();
    const dir = parts.pop();
    if (dir && SAFE_NAME.test(dir)) return dir;
  }
  return SAFE_NAME.test(file) ? file : null;
}

/**
 * Имя процесса для человека. Из командной строки берётся только название программы или скрипта:
 * остальные аргументы наружу не уходят, в них бывают пароли и токены.
 */
export function processName(comm: string, cmdline: string | null): string {
  let args = (cmdline ?? '').split('\0').filter((arg) => arg !== '');
  // pm2, nginx, sshd переписывают заголовок процесса одной строкой с пробелами.
  if (args.length === 1 && args[0].includes(' ')) args = args[0].split(/\s+/).filter(Boolean);
  if (args.length === 0) return comm;

  const program = path.basename(args[0].replace(/^-/, '').replace(/:$/, ''));
  if (!SAFE_NAME.test(program)) return comm;
  if (!INTERPRETERS.test(program)) return program;

  for (let i = 1; i < args.length; i++) {
    const arg = args[i];
    // Дальше идёт код, а не имя файла.
    if (/^(-c|-e|-p|--eval|--print)$/.test(arg)) return program;
    if (arg === '-m' && args[i + 1] && SAFE_NAME.test(args[i + 1])) return args[i + 1];
    if (arg.startsWith('-')) continue;
    return scriptTitle(arg) ?? program;
  }
  return program;
}

/** Идентификатор контейнера Docker из /proc/<pid>/cgroup; у обычных процессов его нет. */
export function parseContainerId(cgroup: string | null): string | null {
  return /docker[-/]([0-9a-f]{64})/.exec(cgroup ?? '')?.[1] ?? null;
}

/** Соответствие «идентификатор → имя» из `docker ps --no-trunc --format '{{.ID}}\t{{.Names}}'`. */
export function parseContainerNames(output: string | null): Map<string, string> {
  const names = new Map<string, string>();
  for (const line of (output ?? '').split('\n')) {
    const [id, name] = line.trim().split('\t');
    if (id && name) names.set(id, name);
  }
  return names;
}

export interface RankedProcess {
  pid: number;
  comm: string;
  cpuPercent: number;
  memoryMb: number;
}

/**
 * Два замера → кто больше всех нагружает процессор и кто держит больше всех памяти.
 * Проценты считаются от всей машины: 100 % — заняты все ядра.
 */
export function rankProcesses(
  before: Map<number, number>,
  after: ProcSample[],
  totalDelta: number,
  pageSize: number,
  limit = 5
): {byCpu: RankedProcess[]; byMemory: RankedProcess[]} {
  const rows = after.map((sample) => {
    const earlier = before.get(sample.pid);
    // Процесс, появившийся между замерами, сравнить не с чем.
    const delta = earlier === undefined ? 0 : Math.max(0, sample.ticks - earlier);
    const share = totalDelta > 0 ? (delta / totalDelta) * 100 : 0;
    return {
      pid: sample.pid,
      comm: sample.comm,
      cpuPercent: Number(Math.min(100, share).toFixed(1)),
      memoryMb: Math.round((sample.rssPages * pageSize) / 1024 ** 2),
    };
  });
  return {
    byCpu: [...rows].filter((row) => row.cpuPercent > 0).sort((a, b) => b.cpuPercent - a.cpuPercent).slice(0, limit),
    byMemory: [...rows].filter((row) => row.memoryMb > 0).sort((a, b) => b.memoryMb - a.memoryMb).slice(0, limit),
  };
}

const MERGE_POOL = 20;

/**
 * Браузер или база — это десяток процессов с одним именем. Пять строк «chromium» ничего не говорят,
 * одна строка с суммой — говорит. Складываем по имени и контейнеру и заново выбираем первых.
 */
export function mergeSameName(rows: ProcessLoad[], by: 'cpuPercent' | 'memoryMb', limit = 5): ProcessLoad[] {
  const merged = new Map<string, ProcessLoad>();
  for (const row of rows) {
    const key = `${row.name}\u0000${row.container ?? ''}`;
    const seen = merged.get(key);
    if (!seen) {
      merged.set(key, {...row});
      continue;
    }
    seen.cpuPercent = Number(Math.min(100, seen.cpuPercent + row.cpuPercent).toFixed(1));
    seen.memoryMb += row.memoryMb;
    seen.count += row.count;
  }
  return [...merged.values()].sort((a, b) => b[by] - a[by]).slice(0, limit);
}

const readOrNull = (file: string) => readFile(file, 'utf8').catch(() => null);

/** Имя процесса по номеру; null, если процесс уже завершился. */
export async function nameOfPid(pid: number, procDir = '/proc'): Promise<string | null> {
  const [comm, cmdline] = await Promise.all([
    readOrNull(`${procDir}/${pid}/comm`),
    readOrNull(`${procDir}/${pid}/cmdline`),
  ]);
  return comm === null ? null : processName(comm.trim(), cmdline);
}

async function sample(procDir: string): Promise<{total: number | null; processes: ProcSample[]}> {
  const [stat, entries] = await Promise.all([readOrNull(`${procDir}/stat`), readdir(procDir).catch(() => [])]);
  const pids = entries.filter((entry) => /^\d+$/.test(entry));
  const stats = await Promise.all(pids.map((pid) => readOrNull(`${procDir}/${pid}/stat`)));
  return {
    total: parseCpuTotal(stat),
    processes: stats.map(parseProcStat).filter((item): item is ProcSample => item !== null),
  };
}

export type ProcessReader = () => Promise<ProcessesInfo>;

/**
 * Читает /proc дважды с короткой паузой: нагрузка «прямо сейчас» — это разница счётчиков,
 * а `ps` показывает среднее за всю жизнь процесса. Ответ держится три секунды,
 * чтобы несколько открытых экранов не заставляли сервер мерить себя без остановки.
 */
export function createProcessReader(
  run: InfoRunner,
  options: {procDir?: string; sampleMs?: number; cacheMs?: number} = {}
): ProcessReader {
  const procDir = options.procDir ?? '/proc';
  const sampleMs = options.sampleMs ?? 500;
  const cacheMs = options.cacheMs ?? 3000;
  let pageSize: number | null = null;
  let cached: {at: number; value: Promise<ProcessesInfo>} | null = null;

  const read = async (): Promise<ProcessesInfo> => {
    if (pageSize === null) {
      // На Raspberry Pi 5 страницы бывают по 16 КБ, поэтому размер спрашиваем у системы.
      const size = Number((await run('getconf', ['PAGESIZE'], 2000))?.trim());
      pageSize = Number.isInteger(size) && size > 0 ? size : 4096;
    }
    const first = await sample(procDir);
    await sleep(sampleMs);
    const second = await sample(procDir);
    const totalDelta = first.total !== null && second.total !== null ? second.total - first.total : 0;
    const ranked = rankProcesses(
      new Map(first.processes.map((item) => [item.pid, item.ticks])),
      second.processes,
      totalDelta,
      pageSize,
      // С запасом: одноимённые процессы потом складываются в одну строку.
      MERGE_POOL
    );

    // Подробности нужны только десятку победителей, а не всем процессам.
    const pids = [...new Set([...ranked.byCpu, ...ranked.byMemory].map((row) => row.pid))];
    const details = new Map(
      await Promise.all(
        pids.map(async (pid) => {
          const [cmdline, cgroup] = await Promise.all([
            readOrNull(`${procDir}/${pid}/cmdline`),
            readOrNull(`${procDir}/${pid}/cgroup`),
          ]);
          return [pid, {cmdline, containerId: parseContainerId(cgroup)}] as const;
        })
      )
    );
    const inDocker = [...details.values()].some((item) => item.containerId !== null);
    const containers = inDocker
      ? parseContainerNames(await run('docker', ['ps', '--no-trunc', '--format', '{{.ID}}\t{{.Names}}'], 5000))
      : new Map<string, string>();

    const describe = (row: RankedProcess): ProcessLoad => {
      const detail = details.get(row.pid);
      return {
        name: processName(row.comm, detail?.cmdline ?? null),
        container: detail?.containerId ? containers.get(detail.containerId) ?? null : null,
        cpuPercent: row.cpuPercent,
        memoryMb: row.memoryMb,
        count: 1,
      };
    };
    return {
      byCpu: mergeSameName(ranked.byCpu.map(describe), 'cpuPercent'),
      byMemory: mergeSameName(ranked.byMemory.map(describe), 'memoryMb'),
    };
  };

  return () => {
    if (!cached || Date.now() - cached.at > cacheMs) {
      const value = read();
      cached = {at: Date.now(), value};
      // Неудачный замер не запоминается.
      value.catch(() => {
        if (cached?.value === value) cached = null;
      });
    }
    return cached.value;
  };
}
