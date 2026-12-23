import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';

/** Цена за миллион токенов, доллары США. */
export interface Price {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface ModelInfo extends Price {
  id: string;
  title: string;
  provider: 'anthropic';
}

/** Модели, с которыми помощник умеет работать, и цены на случай, если справочник недоступен. */
export const BUILTIN: ModelInfo[] = [
  {id: 'claude-haiku-5-5', title: 'Claude Haiku 5.5', provider: 'anthropic', input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125},
  {id: 'claude-sonnet-5-6', title: 'Claude Sonnet 5.6', provider: 'anthropic', input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5},
  {id: 'claude-sonnet-5-5', title: 'Claude Sonnet 5.5', provider: 'anthropic', input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5},
  {id: 'claude-opus-5-6', title: 'Claude Opus 5.6', provider: 'anthropic', input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5},
  {id: 'claude-opus-5-5', title: 'Claude Opus 5.5', provider: 'anthropic', input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5},
  {id: 'claude-fable-5-2', title: 'Claude Fable 5.2', provider: 'anthropic', input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10},
];

export const CHEAPEST = 'claude-haiku-5-5';
export const isModel = (value: unknown): value is string => BUILTIN.some((model) => model.id === value);

/** Открытый справочник цен моделей разных провайдеров; пригодится и для будущих провайдеров. */
export const PRICES_URL =
  'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';

/** Цены известных моделей из справочника. Модель без полного набора цен пропускается. */
export function parsePrices(json: unknown): Record<string, Price> {
  const found: Record<string, Price> = {};
  if (!json || typeof json !== 'object') return found;
  for (const {id} of BUILTIN) {
    const entry = (json as Record<string, Record<string, unknown> | undefined>)[id];
    const per = (key: string) => {
      const value = entry?.[key];
      return typeof value === 'number' && value >= 0 && value < 0.01 ? Number((value * 1e6).toFixed(6)) : null;
    };
    const input = per('input_cost_per_token');
    const output = per('output_cost_per_token');
    if (input === null || output === null) continue;
    found[id] = {
      input,
      output,
      cacheRead: per('cache_read_input_token_cost') ?? input * 0.1,
      cacheWrite: per('cache_creation_input_token_cost') ?? input * 1.25,
    };
  }
  return found;
}

export interface PriceBook {
  list(): ModelInfo[];
  get(id: string): ModelInfo;
  info(): {updatedAt: string | null; source: 'справочник' | 'встроенные'};
  refresh(): Promise<boolean>;
  start(): void;
}

const DAY = 24 * 60 * 60 * 1000;

export function createPriceBook(options: {
  filePath: string | null;
  fetch?: typeof fetch;
  now?: () => number;
}): PriceBook {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  let prices: Record<string, Price> = {};
  let updatedAt: string | null = null;
  if (options.filePath) {
    try {
      const stored = JSON.parse(readFileSync(options.filePath, 'utf8')) as {updatedAt?: string; prices?: Record<string, Price>};
      if (stored.prices && typeof stored.updatedAt === 'string') {
        prices = stored.prices;
        updatedAt = stored.updatedAt;
      }
    } catch {
      // Тарифы ещё не загружались.
    }
  }
  const list = () => BUILTIN.map((model) => ({...model, ...(prices[model.id] ?? {})}));

  const book: PriceBook = {
    list,
    get: (id) => list().find((model) => model.id === id) ?? list()[0],
    info: () => ({updatedAt, source: updatedAt ? 'справочник' : 'встроенные'}),
    async refresh() {
      try {
        const response = await doFetch(PRICES_URL, {signal: AbortSignal.timeout(60_000)});
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const fresh = parsePrices(await response.json());
        if (Object.keys(fresh).length === 0) throw new Error('в справочнике нет известных моделей');
        prices = {...prices, ...fresh};
        updatedAt = new Date(now()).toISOString();
        if (options.filePath) {
          mkdirSync(path.dirname(options.filePath), {recursive: true});
          writeFileSync(options.filePath, JSON.stringify({updatedAt, prices}));
        }
        return true;
      } catch (error) {
        console.error('[assistant] тарифы не обновлены:', error instanceof Error ? error.message : error);
        return false;
      }
    },
    start() {
      const stale = !updatedAt || now() - Date.parse(updatedAt) > DAY;
      if (stale) void book.refresh();
      setInterval(() => void book.refresh(), DAY).unref();
    },
  };
  return book;
}
