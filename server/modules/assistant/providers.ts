import Anthropic from '@anthropic-ai/sdk';
import type {ProviderId} from './prices.ts';
import type {TokenUsage} from './usage.ts';

export type Params = Anthropic.Beta.MessageCreateParamsNonStreaming;
type MessageParam = Anthropic.Beta.BetaMessageParam;

export interface ModelReply {
  content: Anthropic.Beta.BetaContentBlock[];
  stop_reason: string | null;
  usage: TokenUsage;
}

/**
 * Обращение к модели у одного провайдера. Разговор хранится в формате Anthropic;
 * клиент другого провайдера переводит запрос и ответ в свой формат и обратно.
 * В тестах подменяется.
 */
export interface ModelClient {
  send(apiKey: string, params: Params): Promise<ModelReply>;
  /** Проверка ключа запросом, который ничего не стоит. */
  check(apiKey: string, model: string): Promise<void>;
}

export interface ProviderInfo {
  id: ProviderId;
  title: string;
  /** Как выглядит ключ: по этому образцу он проверяется до обращения к провайдеру. */
  keyPattern: RegExp;
  keyExample: string;
  /** Где создать ключ. */
  keyUrl: string;
}

export const PROVIDERS: ProviderInfo[] = [
  {id: 'anthropic', title: 'Anthropic', keyPattern: /^sk-ant-[\w-]{20,300}$/, keyExample: 'sk-ant-…', keyUrl: 'https://platform.claude.com/settings/keys'},
  {id: 'deepseek', title: 'DeepSeek', keyPattern: /^sk-[\w-]{20,300}$/, keyExample: 'sk-…', keyUrl: 'https://platform.deepseek.com/api_keys'},
  {id: 'groq', title: 'Groq', keyPattern: /^gsk_[\w-]{20,300}$/, keyExample: 'gsk_…', keyUrl: 'https://console.groq.com/keys'},
];

export const isProvider = (value: unknown): value is ProviderId => PROVIDERS.some((provider) => provider.id === value);
export const providerInfo = (id: ProviderId): ProviderInfo => PROVIDERS.find((provider) => provider.id === id) ?? PROVIDERS[0];

export const anthropicClient: ModelClient = {
  async send(apiKey, params) {
    return new Anthropic({apiKey}).beta.messages.create(params);
  },
  async check(apiKey, model) {
    await new Anthropic({apiKey, maxRetries: 0}).models.retrieve(model);
  },
};

/** Ошибка провайдера с API в стиле OpenAI. status null — до провайдера не достучались. */
export class ProviderError extends Error {
  provider: string;
  status: number | null;
  constructor(provider: string, status: number | null, detail: string) {
    super(`${provider}: ${status ?? 'нет связи'} ${detail}`.trim());
    this.name = 'ProviderError';
    this.provider = provider;
    this.status = status;
  }
}

type Block = Record<string, unknown>;
type ChatMessage = Record<string, unknown>;

/**
 * Разговор в формате Anthropic → сообщения Chat Completions.
 * `vision` — принимает ли модель картинки; `reasoningField` — в каком поле провайдер
 * ждёт обратно рассуждения прошлых ходов (null — не ждёт).
 */
export function toChatMessages(
  system: string,
  messages: MessageParam[],
  options: {vision: boolean; reasoningField: string | null}
): ChatMessage[] {
  const out: ChatMessage[] = [{role: 'system', content: system}];
  for (const message of messages) {
    const blocks: Block[] =
      typeof message.content === 'string' ? [{type: 'text', text: message.content}] : (message.content as unknown as Block[]);
    if (message.role === 'assistant') {
      const text = blocks.filter((block) => block.type === 'text').map((block) => String(block.text)).join('\n');
      const reasoning = blocks.filter((block) => block.type === 'thinking').map((block) => String(block.thinking ?? '')).join('\n');
      const calls = blocks
        .filter((block) => block.type === 'tool_use')
        .map((block) => ({
          id: block.id,
          type: 'function',
          function: {name: block.name, arguments: JSON.stringify(block.input ?? {})},
        }));
      out.push({
        role: 'assistant',
        content: text || (calls.length > 0 ? null : ''),
        ...(options.reasoningField ? {[options.reasoningField]: reasoning} : {}),
        ...(calls.length > 0 ? {tool_calls: calls} : {}),
      });
      continue;
    }
    const parts: Block[] = [];
    for (const block of blocks) {
      if (block.type === 'tool_result') {
        // Результаты инструментов идут отдельными сообщениями сразу за ходом модели.
        const content = typeof block.content === 'string' ? block.content : JSON.stringify(block.content ?? '');
        out.push({role: 'tool', tool_call_id: block.tool_use_id, content});
      } else if (block.type === 'text') {
        parts.push({type: 'text', text: block.text});
      } else if (block.type === 'image') {
        const source = block.source as {media_type?: string; data?: string} | undefined;
        parts.push(
          options.vision && source?.data
            ? {type: 'image_url', image_url: {url: `data:${source.media_type};base64,${source.data}`}}
            : {type: 'text', text: '[Картинка не передана: выбранная модель не принимает изображения.]'}
        );
      } else if (block.type === 'document') {
        parts.push({type: 'text', text: '[PDF не передан: этот провайдер не принимает документы.]'});
      }
    }
    if (parts.length === 0) continue;
    const onlyText = parts.every((part) => part.type === 'text');
    out.push({role: 'user', content: onlyText ? parts.map((part) => String(part.text)).join('\n\n') : parts});
  }
  return out;
}

/** Ответ Chat Completions → ответ в формате Anthropic, в котором хранится разговор. */
export function fromChatCompletion(json: unknown): ModelReply {
  const data = (json ?? {}) as {choices?: {message?: Record<string, unknown>; finish_reason?: string}[]; usage?: Record<string, unknown>};
  const choice = data.choices?.[0];
  const message = choice?.message ?? {};
  const content: Block[] = [];
  const reasoning = message.reasoning_content ?? message.reasoning;
  if (typeof reasoning === 'string' && reasoning.trim()) {
    // Подписи у чужих рассуждений нет: в Anthropic такой блок не отправляется.
    content.push({type: 'thinking', thinking: reasoning, signature: ''});
  }
  if (typeof message.content === 'string' && message.content.trim()) content.push({type: 'text', text: message.content});
  const calls = Array.isArray(message.tool_calls) ? (message.tool_calls as Record<string, unknown>[]) : [];
  for (const call of calls) {
    const fn = (call.function ?? {}) as {name?: unknown; arguments?: unknown};
    let input: unknown = {};
    try {
      input = typeof fn.arguments === 'string' && fn.arguments ? JSON.parse(fn.arguments) : {};
    } catch {
      // Модель прислала неразборчивые аргументы: инструмент получит пустые и откажет.
    }
    content.push({type: 'tool_use', id: String(call.id ?? ''), name: String(fn.name ?? ''), input: input && typeof input === 'object' ? input : {}});
  }
  const usage = data.usage ?? {};
  const count = (value: unknown) => (typeof value === 'number' && value > 0 ? value : 0);
  const cached = count(usage.prompt_cache_hit_tokens) || count((usage.prompt_tokens_details as Record<string, unknown> | undefined)?.cached_tokens);
  const finish = choice?.finish_reason;
  return {
    content: content as unknown as ModelReply['content'],
    stop_reason: calls.length > 0 || finish === 'tool_calls' ? 'tool_use' : finish === 'length' ? 'max_tokens' : 'end_turn',
    usage: {
      input_tokens: Math.max(0, count(usage.prompt_tokens) - cached),
      output_tokens: count(usage.completion_tokens),
      cache_read_input_tokens: cached,
      cache_creation_input_tokens: 0,
    },
  };
}

export interface OpenAiStyleOptions {
  title: string;
  baseUrl: string;
  /** Как называется предел длины ответа и чему он равен. */
  maxTokens: {field: 'max_tokens' | 'max_completion_tokens'; value: number};
  reasoningField: string | null;
  vision: (model: string) => boolean;
  /** Параметры провайдера сверх общих: глубина и показ рассуждений. */
  extra?: (model: string, effort: string, showThinking: boolean) => Record<string, unknown>;
  fetchImpl?: typeof fetch;
}

/** Клиент провайдера с API в стиле OpenAI Chat Completions. */
export function createOpenAiStyleClient(options: OpenAiStyleOptions): ModelClient {
  const doFetch = options.fetchImpl ?? fetch;
  const call = async (apiKey: string, method: string, pathName: string, body?: unknown): Promise<unknown> => {
    let response: Response;
    try {
      response = await doFetch(`${options.baseUrl}${pathName}`, {
        method,
        headers: {authorization: `Bearer ${apiKey}`, 'content-type': 'application/json'},
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(180_000),
      });
    } catch (error) {
      throw new ProviderError(options.title, null, error instanceof Error ? error.message : '');
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new ProviderError(options.title, response.status, detail.slice(0, 300));
    }
    return response.json();
  };
  return {
    async send(apiKey, params) {
      const effort = String(params.output_config?.effort ?? 'medium');
      const thinking = params.thinking as {display?: string} | undefined;
      const tools = (params.tools ?? []) as {name: string; description?: string; input_schema: unknown}[];
      const json = await call(apiKey, 'POST', '/chat/completions', {
        model: params.model,
        messages: toChatMessages(typeof params.system === 'string' ? params.system : '', params.messages, {
          vision: options.vision(params.model),
          reasoningField: options.reasoningField,
        }),
        tools: tools.map((tool) => ({
          type: 'function',
          function: {name: tool.name, description: tool.description, parameters: tool.input_schema},
        })),
        tool_choice: 'auto',
        [options.maxTokens.field]: options.maxTokens.value,
        ...(options.extra?.(params.model, effort, thinking?.display !== 'omitted') ?? {}),
      });
      return fromChatCompletion(json);
    },
    async check(apiKey) {
      await call(apiKey, 'GET', '/models');
    },
  };
}

// Groq принимает три ступени глубины рассуждений; старшие ступени сводятся к высшей.
const groqEffort = (effort: string) => (effort === 'low' || effort === 'medium' ? effort : 'high');

export function createProviderClients(vision: (model: string) => boolean, fetchImpl?: typeof fetch): Record<ProviderId, ModelClient> {
  return {
    anthropic: anthropicClient,
    deepseek: createOpenAiStyleClient({
      title: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com',
      maxTokens: {field: 'max_tokens', value: 16000},
      // DeepSeek требует возвращать рассуждения прошлых ходов, когда в запросе есть инструменты.
      reasoningField: 'reasoning_content',
      vision,
      fetchImpl,
    }),
    groq: createOpenAiStyleClient({
      title: 'Groq',
      baseUrl: 'https://api.groq.com/openai/v1',
      maxTokens: {field: 'max_completion_tokens', value: 8192},
      reasoningField: null,
      vision,
      extra: (_model, effort, showThinking) => ({reasoning_effort: groqEffort(effort), include_reasoning: showThinking}),
      fetchImpl,
    }),
  };
}

/** Ошибку API — в слова, которые можно показать человеку. Самих данных запроса в тексте нет. */
export function explain(error: unknown): string {
  if (error instanceof ProviderError) {
    const who = error.provider;
    if (error.status === null) return `Нет связи с ${who}. Проверьте интернет на сервере.`;
    if (error.status === 401 || error.status === 403) return `${who} не принял ключ. Проверьте его в настройках помощника.`;
    if (error.status === 402) return `На счёте ${who} закончились средства.`;
    if (error.status === 404) return `Выбранная модель недоступна у ${who}.`;
    if (error.status === 429) return `${who} просит подождать: превышен лимит запросов.`;
    return `${who} ответил ошибкой ${error.status}.`;
  }
  if (error instanceof Anthropic.AuthenticationError) return 'Anthropic не принял ключ. Проверьте его в настройках помощника.';
  if (error instanceof Anthropic.PermissionDeniedError) return 'У ключа нет доступа к выбранной модели.';
  if (error instanceof Anthropic.NotFoundError) return 'Выбранная модель недоступна для этого ключа.';
  if (error instanceof Anthropic.RateLimitError) return 'Anthropic просит подождать: превышен лимит запросов.';
  if (error instanceof Anthropic.APIConnectionError) return 'Нет связи с Anthropic. Проверьте интернет на сервере.';
  if (error instanceof Anthropic.APIError) {
    return /credit balance/i.test(error.message)
      ? 'На счёте Anthropic закончились средства.'
      : `Anthropic ответил ошибкой ${error.status ?? ''}.`.replace(' .', '.');
  }
  return 'Помощник не смог ответить. Подробности — в журнале сервера.';
}
