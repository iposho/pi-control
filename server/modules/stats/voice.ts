import {execFile} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import type {VoiceEvent, VoiceStats, VoiceStatsDay} from '../../../src/api/client.ts';
import {dateKey} from '../energy/meter.ts';

export type VoiceLogReader = (since: string | null) => Promise<string>;

export interface VoiceStatsCollector {
  start(): void;
  sample(): Promise<void>;
  summary(days?: number): VoiceStats;
}

interface PhraseRecord {
  count: number;
  failed: number;
}

interface VoiceDayRecord {
  attempts: number;
  commands: number;
  successful: number;
  failed: number;
  noText: number;
  phrases: Record<string, PhraseRecord>;
  responses: Record<string, number>;
}

interface Stored {
  days: Record<string, VoiceDayRecord>;
  recent: VoiceEvent[];
  cursor: string | null;
  pending: {at: string; text: string | null; response: string | null; error: string | null} | null;
}

const KEEP_DAYS = 90;
const RECENT_LIMIT = 100;
const MAX_LOG_GAP_MS = 10 * 60_000;
const UNRECOGNIZED = ['обращение не распознано', 'не распознано', 'unknown intent'];
const NO_TEXT_ERROR = 'stt-no-text-recognized';

const emptyDay = (): VoiceDayRecord => ({
  attempts: 0,
  commands: 0,
  successful: 0,
  failed: 0,
  noText: 0,
  phrases: {},
  responses: {},
});

const clampDays = (days: number | undefined) =>
  typeof days === 'number' && Number.isFinite(days) ? Math.min(KEEP_DAYS, Math.max(1, Math.round(days))) : 7;

function dayKeys(now: Date, days: number): string[] {
  const keys: string[] = [];
  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  for (let index = days - 1; index >= 0; index -= 1) {
    const date = new Date(cursor);
    date.setDate(cursor.getDate() - index);
    keys.push(dateKey(date));
  }
  return keys;
}

/** Достаёт строковое поле из Python-словаря в строке лога: {'text': 'включи свет'}. */
export function pyString(data: string, key: string): string | null {
  const match = new RegExp(`'${key}':\\s*'`).exec(data);
  if (!match) return null;
  let index = match.index + match[0].length;
  let out = '';
  while (index < data.length) {
    const char = data[index++];
    if (char === '\\') {
      const next = data[index++];
      if (next === 'n') out += '\n';
      else if (next === 't') out += '\t';
      else if (next !== undefined) out += next;
    } else if (char === "'") {
      break;
    } else {
      out += char;
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

interface ParsedLine {
  at: string;
  event: string;
  data: string;
}

const LINE_RE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)\s+.*Voice event: type=([A-Z_]+), data=(\{.*\})\s*$/;

export function parseVoiceLog(text: string): ParsedLine[] {
  const out: ParsedLine[] = [];
  for (const raw of text.split('\n')) {
    const match = LINE_RE.exec(raw.trim());
    if (!match) continue;
    out.push({at: match[1], event: match[2], data: match[3]});
  }
  return out;
}

/** Команда docker logs с --timestamps; stdout и stderr складываются: спутник пишет поток в stdout. */
export function createDockerVoiceReader(container: string, sinceDefaultMs = 24 * 60 * 60 * 1000): VoiceLogReader {
  return (since) =>
    new Promise((resolve, reject) => {
      const args = ['logs', '--timestamps', '--since', since ?? new Date(Date.now() - sinceDefaultMs).toISOString(), container];
      execFile('docker', args, {timeout: 15_000, maxBuffer: 16 * 1024 * 1024}, (error, stdout, stderr) => {
        const output = `${stdout ?? ''}${stderr ?? ''}`;
        if (error && output.trim() === '') reject(error);
        else resolve(output);
      });
    });
}

function isUnrecognized(response: string | null): boolean {
  if (!response) return false;
  const lower = response.toLowerCase();
  return UNRECOGNIZED.some((word) => lower.includes(word));
}

export function createVoiceStats(options: {
  filePath: string | null;
  readLogs?: VoiceLogReader | null;
  intervalMs?: number;
  now?: () => Date;
}): VoiceStatsCollector {
  const now = options.now ?? (() => new Date());
  let stored: Stored = {days: {}, recent: [], cursor: null, pending: null};
  let available = false;
  let failed = false;
  let started = false;
  let lastEventAt: string | null = null;

  if (options.filePath) {
    try {
      const raw = JSON.parse(readFileSync(options.filePath, 'utf8')) as Partial<Stored>;
      if (raw && typeof raw === 'object' && raw.days && typeof raw.days === 'object') {
        stored = {
          days: raw.days,
          recent: Array.isArray(raw.recent) ? raw.recent.slice(0, RECENT_LIMIT) : [],
          cursor: typeof raw.cursor === 'string' ? raw.cursor : null,
          pending: raw.pending ?? null,
        };
        lastEventAt = stored.recent[0]?.at ?? null;
        available = stored.cursor !== null;
      }
    } catch {
      // Журнала ещё нет.
    }
  }

  const save = () => {
    if (!options.filePath) return;
    try {
      mkdirSync(path.dirname(options.filePath), {recursive: true});
      writeFileSync(options.filePath, JSON.stringify(stored));
    } catch (error) {
      console.error('[stats] не удалось сохранить статистику голоса:', error);
    }
  };

  const finalize = (run: NonNullable<Stored['pending']>, at: string) => {
    const event: VoiceEvent = {
      at,
      text: run.text,
      response: run.response,
      error: run.error,
      ok: !run.error && !isUnrecognized(run.response),
    };
    // Команда без распознанного текста — не команда, а осечка STT.
    const noText = run.text === null && (run.error === NO_TEXT_ERROR || run.error !== null);
    const day = (stored.days[dateKey(new Date(at))] ??= emptyDay());
    day.attempts += 1;
    if (noText) day.noText += 1;
    if (run.text !== null) {
      day.commands += 1;
      const phrase = (day.phrases[run.text] ??= {count: 0, failed: 0});
      phrase.count += 1;
      if (!event.ok) phrase.failed += 1;
    }
    if (event.ok) day.successful += 1;
    else day.failed += 1;
    if (run.response) day.responses[run.response] = (day.responses[run.response] ?? 0) + 1;
    stored.recent = [event, ...stored.recent].slice(0, RECENT_LIMIT);
    lastEventAt = event.at;
  };

  const sample = async () => {
    if (!options.readLogs) return;
    let output: string;
    try {
      output = await options.readLogs(stored.cursor);
      failed = false;
      available = true;
    } catch (error) {
      if (!failed) console.error('[stats] голосовые логи не прочитаны:', error);
      failed = true;
      return;
    }
    const lines = parseVoiceLog(output);
    if (lines.length === 0) return;
    const cursorMs = stored.cursor ? Date.parse(stored.cursor) : -Infinity;
    let lastTs: string | null = null;
    for (const line of lines) {
      const ts = Date.parse(line.at);
      if (!Number.isFinite(ts) || ts <= cursorMs) continue;
      lastTs = line.at;
      if (line.event === 'VOICE_ASSISTANT_RUN_START') {
        stored.pending = {at: line.at, text: null, response: null, error: null};
      } else if (line.event === 'VOICE_ASSISTANT_STT_END') {
        if (stored.pending) stored.pending.text = pyString(line.data, 'text');
      } else if (line.event === 'VOICE_ASSISTANT_INTENT_END') {
        if (stored.pending) stored.pending.response = pyString(line.data, 'speech');
      } else if (line.event === 'VOICE_ASSISTANT_ERROR') {
        if (stored.pending) {
          const code = pyString(line.data, 'code');
          const message = pyString(line.data, 'message');
          stored.pending.error = code ?? message ?? 'error';
          if (code === NO_TEXT_ERROR) stored.pending.text = null;
        }
      } else if (line.event === 'VOICE_ASSISTANT_RUN_END') {
        if (stored.pending) {
          // Не завершённая прошлая попытка могла потеряться при перезапуске контейнера.
          if (stored.pending.at && Date.parse(line.at) - Date.parse(stored.pending.at) <= MAX_LOG_GAP_MS) {
            finalize(stored.pending, line.at);
          }
          stored.pending = null;
        }
      }
    }
    if (lastTs) stored.cursor = lastTs;
    for (const key of Object.keys(stored.days).sort().slice(0, -KEEP_DAYS)) delete stored.days[key];
    save();
  };

  const summary = (days?: number): VoiceStats => {
    const period = clampDays(days);
    const keys = dayKeys(now(), period);
    const daily: VoiceStatsDay[] = keys.map((date) => {
      const day = stored.days[date];
      return {
        date,
        commands: day?.commands ?? 0,
        successful: day?.successful ?? 0,
        failed: day?.failed ?? 0,
        noText: day?.noText ?? 0,
      };
    });
    const phrases = new Map<string, PhraseRecord>();
    const responses = new Map<string, number>();
    let attempts = 0;
    let commands = 0;
    let successful = 0;
    let failedCount = 0;
    let noText = 0;
    for (const key of keys) {
      const day = stored.days[key];
      if (!day) continue;
      attempts += day.attempts;
      commands += day.commands;
      successful += day.successful;
      failedCount += day.failed;
      noText += day.noText;
      for (const [text, record] of Object.entries(day.phrases)) {
        const total = phrases.get(text) ?? {count: 0, failed: 0};
        total.count += record.count;
        total.failed += record.failed;
        phrases.set(text, total);
      }
      for (const [text, count] of Object.entries(day.responses)) {
        responses.set(text, (responses.get(text) ?? 0) + count);
      }
    }
    const cutoff = keys[0];
    const recent = stored.recent.filter((event) => dateKey(new Date(event.at)) >= cutoff);
    const timeKeys = Object.keys(stored.days).sort();
    return {
      available: available && !failed,
      days: period,
      generatedAt: now().toISOString(),
      lastEventAt,
      since: timeKeys[0] ?? null,
      totals: {
        attempts,
        commands,
        successful,
        failed: failedCount,
        noText,
        uniquePhrases: phrases.size,
      },
      daily,
      topPhrases: [...phrases.entries()]
        .map(([text, record]) => ({text, count: record.count, failed: record.failed}))
        .sort((a, b) => b.count - a.count || a.text.localeCompare(b.text, 'ru'))
        .slice(0, 20),
      topResponses: [...responses.entries()]
        .map(([text, count]) => ({text, count}))
        .sort((a, b) => b.count - a.count || a.text.localeCompare(b.text, 'ru'))
        .slice(0, 20),
      recentFailed: recent.filter((event) => !event.ok).slice(0, 20),
      recent: recent.slice(0, 30),
    };
  };

  return {
    start() {
      if (started || !options.readLogs) return;
      started = true;
      void sample();
      setInterval(() => void sample(), options.intervalMs ?? 60_000).unref();
    },
    sample,
    summary,
  };
}
