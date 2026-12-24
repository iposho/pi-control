import {execFile, spawn} from 'node:child_process';
import {chmod, mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import type {BackupSchedule, BackupScheduleChange} from '../../../src/api/client.ts';

/**
 * Расписание копирования живёт в crontab пользователя. Приложение меняет в нём одну строку —
 * ту, что запускает скрипт копирования, — и в этой строке только пять полей времени
 * и свою метку «выключено». Всё остальное остаётся байт в байт.
 */

/** Метка, которой приложение выключает строку. Обычный комментарий «# …» приложение своим не считает. */
export const OFF_PREFIX = '#pi-control-off# ';

/** Чтение и запись crontab. В тестах подменяется: настоящий crontab они не трогают. */
export interface CrontabRunner {
  /** Текст crontab; бросает ошибку, если прочитать не удалось. */
  read(): Promise<string>;
  /** Заменяет crontab целиком. */
  write(text: string): Promise<void>;
}

export const realCrontab: CrontabRunner = {
  read: () =>
    new Promise((resolve, reject) => {
      execFile('crontab', ['-l'], {timeout: 10_000, maxBuffer: 1024 * 1024}, (error, stdout) => (error ? reject(error) : resolve(stdout)));
    }),
  write: (text) =>
    new Promise((resolve, reject) => {
      const child = spawn('crontab', ['-'], {stdio: ['pipe', 'ignore', 'pipe']});
      let stderr = '';
      const timer = setTimeout(() => child.kill('SIGTERM'), 10_000);
      child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));
      child.on('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error(stderr.trim().slice(0, 200) || `crontab завершился с кодом ${code}`));
      });
      child.stdin.on('error', () => {});
      child.stdin.end(text);
    }),
};

/** Строка crontab, запускающая копирование, разобранная на части. Части склеиваются обратно без потерь. */
export interface BackupLine {
  /** Номер строки в тексте, с нуля. */
  index: number;
  enabled: boolean;
  /** Отступ перед первым полем. */
  indent: string;
  /** Пять полей времени; null — расписание задано словом (@daily, @reboot). */
  fields: [string, string, string, string, string] | null;
  /** Пробелы после каждого из пяти полей. */
  gaps: string[];
  /** Всё после полей времени: команда с перенаправлениями, как есть. */
  command: string;
}

const TIMED = /^(\s*)(\S+)(\s+)(\S+)(\s+)(\S+)(\s+)(\S+)(\s+)(\S+)(\s+)(.*)$/;
const NAMED = /^(\s*)(@\S+)(\s+)(.*)$/;
const ENV_LINE = /^\s*[A-Za-z_][A-Za-z0-9_]*\s*=/;

const runs = (commandPart: string, command: string) =>
  commandPart === command || commandPart.startsWith(`${command} `) || commandPart.startsWith(`${command}\t`);

/**
 * Строки, которые запускают именно скрипт копирования: команда начинается с его пути,
 * а за путём пробел или конец строки. Строка, где путь лишь упомянут, не подходит.
 */
export function findBackupLines(text: string, command: string): BackupLine[] {
  const found: BackupLine[] = [];
  text.split('\n').forEach((line, index) => {
    const enabled = !line.startsWith(OFF_PREFIX);
    const body = enabled ? line : line.slice(OFF_PREFIX.length);
    if (body.trimStart().startsWith('#') || ENV_LINE.test(body)) return;
    const named = NAMED.exec(body);
    if (named) {
      if (runs(named[4], command)) found.push({index, enabled, indent: named[1], fields: null, gaps: [], command: named[4]});
      return;
    }
    const timed = TIMED.exec(body);
    if (!timed || !runs(timed[12], command)) return;
    found.push({
      index,
      enabled,
      indent: timed[1],
      fields: [timed[2], timed[4], timed[6], timed[8], timed[10]],
      gaps: [timed[3], timed[5], timed[7], timed[9], timed[11]],
      command: timed[12],
    });
  });
  return found;
}

/** Поле дня недели → 'daily' или номера дней (0 — воскресенье); null — запись сложнее, чем умеет приложение. */
export function parseDays(field: string): 'daily' | number[] | null {
  if (field === '*') return 'daily';
  const days = new Set<number>();
  for (const part of field.split(',')) {
    const match = /^([0-7])(?:-([0-7]))?$/.exec(part);
    if (!match) return null;
    const from = Number(match[1]);
    const to = match[2] === undefined ? from : Number(match[2]);
    if (to < from) return null;
    for (let day = from; day <= to; day++) days.add(day % 7);
  }
  return days.size === 7 ? 'daily' : [...days].sort((a, b) => a - b);
}

const unavailable = (reason: string): BackupSchedule => ({editable: false, reason, enabled: null, time: null, days: null});

/** Что приложение может сказать о расписании и можно ли его менять. */
export function describeSchedule(text: string, command: string): {schedule: BackupSchedule; line: BackupLine | null} {
  const lines = findBackupLines(text, command);
  if (lines.length === 0) {
    return {schedule: unavailable('В расписании сервера (crontab) нет строки, которая запускает копирование. Добавьте её на сервере.'), line: null};
  }
  if (lines.length > 1) {
    return {schedule: unavailable('В расписании сервера несколько строк запускают копирование. Приложение меняет только одну — оставьте одну на сервере.'), line: null};
  }
  const [line] = lines;
  const manual = (why: string): {schedule: BackupSchedule; line: null} => ({
    schedule: {...unavailable(`${why} Такое расписание меняется только на сервере, командой crontab -e.`), enabled: line.enabled},
    line: null,
  });
  if (!line.fields) return manual('Время копирования задано словом, а не часами и минутами.');
  const [minute, hour, dayOfMonth, month, dayOfWeek] = line.fields;
  if (!/^\d{1,2}$/.test(minute) || Number(minute) > 59 || !/^\d{1,2}$/.test(hour) || Number(hour) > 23) {
    return manual('Время копирования задано не одним числом часов и минут.');
  }
  if (dayOfMonth !== '*' || month !== '*') return manual('Копирование привязано к числам месяца.');
  const days = parseDays(dayOfWeek);
  if (days === null) return manual('Дни недели записаны так, как приложение не умеет читать.');
  return {
    schedule: {
      editable: true,
      reason: null,
      enabled: line.enabled,
      time: `${hour.padStart(2, '0')}:${minute.padStart(2, '0')}`,
      days,
    },
    line,
  };
}

/** Проверяет запрос из приложения; null — запрос некорректен. */
export function cleanChange(input: unknown): BackupScheduleChange | null {
  if (typeof input !== 'object' || input === null) return null;
  const {enabled, time, days} = input as Record<string, unknown>;
  if (typeof enabled !== 'boolean') return null;
  if (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  if (days === 'daily') return {enabled, time, days};
  if (!Array.isArray(days) || days.length === 0 || days.length > 7) return null;
  if (!days.every((day) => Number.isInteger(day) && day >= 0 && day <= 6) || new Set(days).size !== days.length) return null;
  const sorted = [...(days as number[])].sort((a, b) => a - b);
  return {enabled, time, days: sorted.length === 7 ? 'daily' : sorted};
}

const sameDays = (a: 'daily' | number[] | null, b: 'daily' | number[]) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Новый текст crontab. Меняется одна строка, в ней — только поля времени и метка «выключено»;
 * поле, значение которого не изменилось, остаётся записанным как было.
 */
export function rewriteSchedule(text: string, line: BackupLine, change: BackupScheduleChange): string {
  if (!line.fields) throw new Error('Строку без полей времени приложение не меняет');
  const [hour, minute] = change.time.split(':').map(Number);
  const fields = [...line.fields];
  if (Number(fields[0]) !== minute) fields[0] = String(minute);
  if (Number(fields[1]) !== hour) fields[1] = String(hour);
  if (!sameDays(parseDays(fields[4]), change.days)) fields[4] = change.days === 'daily' ? '*' : change.days.join(',');
  const body = line.indent + fields.map((field, i) => field + line.gaps[i]).join('') + line.command;
  const lines = text.split('\n');
  lines[line.index] = (change.enabled ? '' : OFF_PREFIX) + body;
  return lines.join('\n');
}

/** Последняя проверка перед записью: отличается одна строка, и её команда прежняя. */
export function onlyScheduleChanged(before: string, after: string, command: string): boolean {
  const was = before.split('\n');
  const now = after.split('\n');
  if (was.length !== now.length) return false;
  const changed = was.flatMap((line, index) => (line === now[index] ? [] : [index]));
  if (changed.length > 1) return false;
  const [oldLine, ...oldRest] = findBackupLines(before, command);
  const [newLine, ...newRest] = findBackupLines(after, command);
  if (!oldLine || !newLine || oldRest.length > 0 || newRest.length > 0) return false;
  if (changed.length === 1 && changed[0] !== oldLine.index) return false;
  return oldLine.index === newLine.index && oldLine.command === newLine.command && oldLine.indent === newLine.indent;
}

export class ScheduleError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function readSchedule(crontab: CrontabRunner, command: string): Promise<BackupSchedule> {
  let text: string;
  try {
    text = await crontab.read();
  } catch {
    return unavailable('Расписание сервера (crontab) не читается. Проверьте на сервере команду crontab -l.');
  }
  return describeSchedule(text, command).schedule;
}

/**
 * Меняет расписание: прежний crontab сохраняется в файл, новый записывается и перечитывается.
 * Если перечитанное не совпало с записанным, возвращается прежний текст.
 */
export async function applySchedule(options: {
  crontab: CrontabRunner;
  command: string;
  /** Куда сохранить crontab перед изменением; без этого файла ничего не меняем. */
  backupFile: string;
  change: BackupScheduleChange;
}): Promise<BackupSchedule> {
  const {crontab, command, backupFile, change} = options;
  let before: string;
  try {
    before = await crontab.read();
  } catch {
    throw new ScheduleError(500, 'Расписание сервера (crontab) не читается. Ничего не изменено.');
  }
  const {schedule, line} = describeSchedule(before, command);
  if (!line) throw new ScheduleError(409, schedule.reason ?? 'Расписание нельзя изменить из приложения.');

  const after = rewriteSchedule(before, line, change);
  if (after === before) return schedule;
  if (!onlyScheduleChanged(before, after, command)) {
    throw new ScheduleError(500, 'Новое расписание затронуло бы лишние строки. Ничего не изменено.');
  }

  try {
    await mkdir(path.dirname(backupFile), {recursive: true});
    await writeFile(backupFile, before, {mode: 0o600});
    await chmod(backupFile, 0o600);
  } catch {
    throw new ScheduleError(500, 'Не удалось сохранить прежнее расписание перед изменением. Ничего не изменено.');
  }

  try {
    await crontab.write(after);
  } catch (error) {
    // Запись могла пройти наполовину: убеждаемся, что на месте прежний текст.
    const current = await crontab.read().catch(() => null);
    if (current !== before) await crontab.write(before).catch(() => {});
    throw new ScheduleError(500, `Сервер не принял новое расписание: ${error instanceof Error ? error.message : 'ошибка crontab'}. Оставлено прежнее.`);
  }

  const written = await crontab.read().catch(() => null);
  if (written !== after) {
    const restored = await crontab.write(before).then(() => true, () => false);
    throw new ScheduleError(
      500,
      restored
        ? 'После записи расписание не совпало с ожидаемым. Возвращено прежнее.'
        : `После записи расписание не совпало с ожидаемым, и вернуть прежнее не удалось. Прежний текст сохранён на сервере в файле ${backupFile}.`
    );
  }
  return describeSchedule(after, command).schedule;
}
