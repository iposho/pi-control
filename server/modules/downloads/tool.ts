import {execFile} from 'node:child_process';
import {accessSync, constants, openSync, readSync, closeSync} from 'node:fs';
import path from 'node:path';

/** Запускает программу и возвращает её вывод; ненулевой код — `ok: false`, а не исключение. Подменяется в тестах. */
export type ToolRunner = (
  command: string,
  args: string[],
  timeoutMs: number
) => Promise<{ok: boolean; stdout: string; stderr: string}>;

export const runTool: ToolRunner = (command, args, timeoutMs) =>
  new Promise((resolve) => {
    // execFile без оболочки: аргументы не интерпретируются как команды.
    execFile(command, args, {timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024}, (error, stdout, stderr) => {
      resolve({ok: !error, stdout, stderr: stderr || (error ? error.message : '')});
    });
  });

/** Что нужно знать о файлах программы. Подменяется в тестах. */
export interface ToolFiles {
  /** Полный путь к программе, как его нашла бы оболочка; null — не найдена. */
  resolve(command: string): string | null;
  /** Может ли сервер переписать этот файл сам, без sudo. */
  writable(file: string): boolean;
  /** Первая строка файла, если это скрипт («#!/usr/bin/python3»); иначе null. */
  shebang(file: string): string | null;
}

export const realToolFiles: ToolFiles = {
  resolve(command) {
    const candidates = command.includes('/')
      ? [path.resolve(command)]
      : (process.env.PATH ?? '').split(':').filter(Boolean).map((dir) => path.join(dir, command));
    for (const candidate of candidates) {
      try {
        accessSync(candidate, constants.X_OK);
        return candidate;
      } catch {
        // Ищем дальше.
      }
    }
    return null;
  },
  writable(file) {
    try {
      // Обновление заменяет файл целиком: нужна запись и в него, и в его папку.
      accessSync(file, constants.W_OK);
      accessSync(path.dirname(file), constants.W_OK);
      return true;
    } catch {
      return false;
    }
  },
  shebang(file) {
    try {
      const fd = openSync(file, 'r');
      try {
        const buffer = Buffer.alloc(256);
        const read = readSync(fd, buffer, 0, buffer.length, 0);
        const first = buffer.subarray(0, read).toString('utf8').split('\n')[0];
        return first.startsWith('#!') ? first.slice(2).trim() : null;
      } finally {
        closeSync(fd);
      }
    } catch {
      return null;
    }
  },
};

/** «2026.12.12» из вывода `yt-dlp --version`. */
export function parseVersion(output: string): string | null {
  return /^\s*(\d{4}\.\d{1,2}\.\d{1,2}(?:\.\d+)?)\s*$/m.exec(output)?.[1] ?? null;
}

/**
 * Способ установки из вывода `yt-dlp -v`:
 * «[debug] yt-dlp version stable@2026.12.12 from yt-dlp/yt-dlp (linux_aarch64_exe)» → «linux_aarch64_exe»,
 * «… [a98e7f9f5] (pip)» → «pip».
 */
export function parseVariant(output: string): string | null {
  return /^\[debug\] yt-dlp version \S+(?: from \S+)?(?: \[[0-9a-f]+\])? \(([\w.-]+)\)/m.exec(output)?.[1] ?? null;
}

export type UpdatePlan = {command: string; args: string[]} | {refuse: string};

const MINUTE = 60_000;
const PYTHON = /^\/\S*python[\d.]*$/;

/**
 * Выбирает команду обновления под способ установки:
 * - готовая программа (`*_exe`, `zip`) обновляет себя сама: `yt-dlp --update-to stable`;
 *   если файл принадлежит root — то же через `sudo -n`, пароль не спрашивается никогда;
 * - установка через pip — `python -m pip install --upgrade yt-dlp` тем самым Python, которым она запускается;
 * - пакет системы отсюда не обновляется: это дело `apt`.
 */
export async function planUpdate(command: string, run: ToolRunner, files: ToolFiles): Promise<UpdatePlan> {
  const file = files.resolve(command);
  if (!file) return {refuse: 'Программа yt-dlp не найдена. Проверьте YTDLP_PATH в настройках сервера'};
  const info = await run(command, ['--ignore-config', '-v'], MINUTE);
  const variant = parseVariant(`${info.stdout}\n${info.stderr}`);

  if (variant && (variant.endsWith('_exe') || variant === 'zip')) {
    const args = ['--update-to', 'stable'];
    return files.writable(file) ? {command: file, args} : {command: 'sudo', args: ['-n', file, ...args]};
  }

  if (variant === 'pip') {
    let script = file;
    if (/\/shims\/[^/]+$/.test(file)) {
      // pyenv подставляет вместо программы свою обёртку; настоящий файл знает он сам.
      const real = await run('pyenv', ['which', path.basename(file)], MINUTE);
      const found = real.stdout.trim().split('\n').pop() ?? '';
      if (!real.ok || !found.startsWith('/')) {
        return {refuse: 'Не удалось найти, каким Python установлен yt-dlp. Обновите его в терминале: pip install -U yt-dlp'};
      }
      script = found;
    }
    const python = files.shebang(script);
    if (!python || !PYTHON.test(python)) {
      return {refuse: 'Не удалось найти, каким Python установлен yt-dlp. Обновите его в терминале: pip install -U yt-dlp'};
    }
    return {
      command: python,
      args: ['-m', 'pip', 'install', '--upgrade', '--disable-pip-version-check', '--no-input', 'yt-dlp'],
    };
  }

  return {
    refuse:
      'Этот yt-dlp установлен пакетом системы и обновляется вместе с ней. Свежую версию даёт отдельная программа — см. «Эксплуатация», раздел про yt-dlp',
  };
}

export class ToolError extends Error {
  /** Отказ — действие сейчас невозможно (409); иначе обновление запускалось и не удалось (502). */
  refused: boolean;
  constructor(message: string, refused = false) {
    super(message);
    this.name = 'ToolError';
    this.refused = refused;
  }
}

export async function readVersion(command: string, run: ToolRunner): Promise<string | null> {
  const result = await run(command, ['--version'], MINUTE);
  return result.ok ? parseVersion(result.stdout) : null;
}

/** Обновляет yt-dlp и возвращает версии до и после. */
export async function updateTool(
  command: string,
  run: ToolRunner,
  files: ToolFiles
): Promise<{from: string | null; to: string}> {
  const from = await readVersion(command, run);
  const plan = await planUpdate(command, run, files);
  if ('refuse' in plan) throw new ToolError(plan.refuse, true);
  const result = await run(plan.command, plan.args, 5 * MINUTE);
  if (!result.ok) {
    const detail = `${result.stdout}\n${result.stderr}`.trim().split('\n').pop()?.trim().slice(0, 200) ?? '';
    throw new ToolError(detail);
  }
  const to = await readVersion(command, run);
  if (!to) throw new ToolError('после обновления yt-dlp не отвечает');
  return {from, to};
}
