import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';

/** Цена за миллион токенов, доллары США. */
export interface Price {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export type ProviderId = 'anthropic' | 'deepseek' | 'groq';

export interface ModelInfo extends Price {
  id: string;
  title: string;
  provider: ProviderId;
  /** Принимает ли модель картинки. */
  vision: boolean;
  /** Под каким именем модель записана в справочнике цен, если оно отличается от id. */
  priceKey?: string;
}

/** Модели, с которыми помощник умеет работать, и цены на случай, если справочник недоступен. */
export const BUILTIN: ModelInfo[] = [
  {id: 'claude-haiku-5-5', title: 'Claude Haiku 5.5', provider: 'anthropic', vision: true, input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125},
  {id: 'claude-sonnet-5-6', title: 'Claude Sonnet 5.6', provider: 'anthropic', vision: true, input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5},
  {id: 'claude-sonnet-5-5', title: 'Claude Sonnet 5.5', provider: 'anthropic', vision: true, input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5},
  {id: 'claude-opus-5-6', title: 'Claude Opus 5.6', provider: 'anthropic', vision: true, input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5},
  {id: 'claude-opus-5-5', title: 'Claude Opus 5.5', provider: 'anthropic', vision: true, input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5},
  {id: 'claude-fable-5-2', title: 'Claude Fable 5.2', provider: 'anthropic', vision: true, input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10},
  {id: 'deepseek-flash', title: 'DeepSeek Flash', provider: 'deepseek', vision: true, priceKey: 'deepseek/deepseek-flash', input: 0.3, output: 1.2, cacheRead: 0.006, cacheWrite: 0.3},
  {id: 'deepseek-v4-pro', title: 'DeepSeek V4 Pro', provider: 'deepseek', vision: false, priceKey: 'deepseek/deepseek-v4-pro', input: 1.32, output: 3.96, cacheRead: 0.044, cacheWrite: 1.32},
  {id: 'openai/gpt-oss-20b', title: 'GPT-OSS 20B', provider: 'groq', vision: false, priceKey: 'groq/openai/gpt-oss-20b', input: 0.17, output: 0.36, cacheRead: 0.09, cacheWrite: 0.17},
  {id: 'openai/gpt-oss-120b', title: 'GPT-OSS 120B', provider: 'groq', vision: false, priceKey: 'groq/openai/gpt-oss-120b', input: 0.33, output: 0.71, cacheRead: 0.165, cacheWrite: 0.33},
  {id: 'qwen/qwen3.8-27b', title: 'Qwen 3.8 27B', provider: 'groq', vision: true, priceKey: 'groq/qwen/qwen3.8-27b', input: 0.8, output: 4, cacheRead: 0.8, cacheWrite: 0.8},
];

export const CHEAPEST = 'claude-haiku-5-5';
export const isModel = (value: unknown): value is string => BUILTIN.some((model) => model.id === value);

/** Открытый справочник цен моделей разных провайдеров. */
export const PRICES_URL =
  'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';

/** Цены известных моделей из справочника. Модель без полного набора цен пропускается. */
export function parsePrices(json: unknown): Record<string, Price> {
  const found: Record<string, Price> = {};
  if (!json || typeof json !== 'object') return found;
  for (const {id, priceKey, provider} of BUILTIN) {
    const entry = (json as Record<string, Record<string, unknown> | undefined>)[priceKey ?? id];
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
      // Наценка за запись в кэш есть только у Anthropic; у остальных кэш либо дешевле, либо по цене входа.
      cacheRead: per('cache_read_input_token_cost') ?? (provider === 'anthropic' ? input * 0.1 : input),
      cacheWrite: per('cache_creation_input_token_cost') ?? (provider === 'anthropic' ? input * 1.25 : input),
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
