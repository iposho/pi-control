import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import type {Price} from './prices.ts';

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
  /** Расход по провайдерам. В старых записях его нет: тогда весь расход — Anthropic. */
  costBy?: Record<string, number>;
  /** Обращения по провайдерам. В старых записях их нет: тогда все обращения — Anthropic. */
  requestsBy?: Record<string, number>;
}

const byProvider = (day: UsageDay): Record<string, number> => day.costBy ?? (day.costUsd > 0 ? {anthropic: day.costUsd} : {});
const requestsByProvider = (day: UsageDay): Record<string, number> =>
  day.requestsBy ?? (day.requests > 0 ? {anthropic: day.requests} : {});
const addBy = (a: Record<string, number>, b: Record<string, number>): Record<string, number> => {
  const out = {...a};
  for (const [provider, cost] of Object.entries(b)) out[provider] = (out[provider] ?? 0) + cost;
  return out;
};

const EMPTY: UsageDay = {requests: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0};

/** Оценка стоимости одного ответа по цене модели за миллион токенов. */
export function costOf(price: Price, usage: TokenUsage): number {
  return (
    ((usage.input_tokens ?? 0) * price.input +
      (usage.output_tokens ?? 0) * price.output +
      (usage.cache_read_input_tokens ?? 0) * price.cacheRead +
      (usage.cache_creation_input_tokens ?? 0) * price.cacheWrite) /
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
      costBy: addBy(total.costBy ?? {}, byProvider(day)),
      requestsBy: addBy(total.requestsBy ?? {}, requestsByProvider(day)),
    }),
    {...EMPTY, costBy: {}, requestsBy: {}}
  );
}

export interface UsageSummary {
  today: UsageDay;
  month: UsageDay;
  total: UsageDay;
  days: ({date: string} & UsageDay)[];
}

export interface UsageMeter {
  record(price: Price, usage: TokenUsage, provider?: string): void;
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
    record(price, usage, provider = 'anthropic') {
      const key = dayKey(now());
      const day = days[key] ?? {...EMPTY};
      const cost = costOf(price, usage);
      days[key] = {
        requests: day.requests + 1,
        input: day.input + (usage.input_tokens ?? 0),
        output: day.output + (usage.output_tokens ?? 0),
        cacheRead: day.cacheRead + (usage.cache_read_input_tokens ?? 0),
        cacheWrite: day.cacheWrite + (usage.cache_creation_input_tokens ?? 0),
        costUsd: day.costUsd + cost,
        costBy: addBy(byProvider(day), {[provider]: cost}),
        requestsBy: addBy(requestsByProvider(day), {[provider]: 1}),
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
