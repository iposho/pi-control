import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {MODELS} from './settings.ts';
import type {ModelId} from './settings.ts';

export interface TokenUsage {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

export interface UsageDay {
  requests: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  costUsd: number;
}

const EMPTY: UsageDay = {requests: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0};

/** Оценка стоимости одного ответа по опубликованным ценам модели. */
export function costOf(model: ModelId, usage: TokenUsage): number {
  const price = MODELS.find((item) => item.id === model) ?? MODELS[0];
  return (
    ((usage.input_tokens ?? 0) * price.input +
      (usage.output_tokens ?? 0) * price.output +
      (usage.cache_read_input_tokens ?? 0) * price.cacheRead +
      // Запись в кэш стоит на четверть дороже обычного входа.
      (usage.cache_creation_input_tokens ?? 0) * price.input * 1.25) /
    1e6
  );
}

const dayKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

function sum(days: UsageDay[]): UsageDay {
  return days.reduce<UsageDay>(
    (total, day) => ({
      requests: total.requests + day.requests,
      input: total.input + day.input,
      output: total.output + day.output,
      cacheRead: total.cacheRead + day.cacheRead,
      cacheWrite: total.cacheWrite + day.cacheWrite,
      costUsd: total.costUsd + day.costUsd,
    }),
    {...EMPTY}
  );
}

export interface UsageSummary {
  today: UsageDay;
  month: UsageDay;
  total: UsageDay;
  days: ({date: string} & UsageDay)[];
}

export interface UsageMeter {
  record(model: ModelId, usage: TokenUsage): void;
  monthCostUsd(): number;
  summary(): UsageSummary;
}

export function createUsageMeter(filePath: string | null, now: () => Date = () => new Date()): UsageMeter {
  let days: Record<string, UsageDay> = {};
  if (filePath) {
    try {
      const stored = JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, UsageDay>;
      if (stored && typeof stored === 'object') days = stored;
    } catch {
      // Учёт ещё не начат.
    }
  }
  const ofMonth = () => {
    const prefix = dayKey(now()).slice(0, 7);
    return Object.entries(days)
      .filter(([date]) => date.startsWith(prefix))
      .map(([, day]) => day);
  };
  return {
    record(model, usage) {
      const key = dayKey(now());
      const day = days[key] ?? {...EMPTY};
      days[key] = {
        requests: day.requests + 1,
        input: day.input + (usage.input_tokens ?? 0),
        output: day.output + (usage.output_tokens ?? 0),
        cacheRead: day.cacheRead + (usage.cache_read_input_tokens ?? 0),
        cacheWrite: day.cacheWrite + (usage.cache_creation_input_tokens ?? 0),
        costUsd: day.costUsd + costOf(model, usage),
      };
      if (!filePath) return;
      try {
        mkdirSync(path.dirname(filePath), {recursive: true});
        writeFileSync(filePath, JSON.stringify(days));
      } catch (error) {
        console.error('[assistant] не удалось сохранить учёт расхода:', error);
      }
    },
    monthCostUsd: () => sum(ofMonth()).costUsd,
    summary() {
      return {
        today: days[dayKey(now())] ?? {...EMPTY},
        month: sum(ofMonth()),
        total: sum(Object.values(days)),
        days: Object.entries(days)
          .sort(([a], [b]) => (a < b ? 1 : -1))
          .slice(0, 30)
          .map(([date, day]) => ({date, ...day})),
      };
    },
  };
}
