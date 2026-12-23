import {chmodSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';

/** Цены за миллион токенов, доллары США. Нужны только для оценки расхода. */
export const MODELS = [
  {id: 'claude-opus-5-6', title: 'Claude Opus 5.6', input: 4, output: 20, cacheRead: 0.2},
  {id: 'claude-sonnet-5-6', title: 'Claude Sonnet 5.6', input: 2, output: 10, cacheRead: 0.1},
  {id: 'claude-haiku-5-5', title: 'Claude Haiku 5.5', input: 0.1, output: 0.5, cacheRead: 0.01},
] as const;

export type ModelId = (typeof MODELS)[number]['id'];
export type Effort = 'low' | 'medium' | 'high';

export interface AssistantSettings {
  apiKey: string | null;
  model: ModelId;
  effort: Effort;
  /** Потолок расхода за календарный месяц, доллары. 0 — без потолка. */
  monthlyLimitUsd: number;
  /** Сколько кредитов на API приходит в месяц (например, по подписке). 0 — остаток не считается. */
  monthlyCreditUsd: number;
  /** Сколько обращений к модели помощник может сделать на один вопрос. */
  maxSteps: number;
}

export const DEFAULTS: AssistantSettings = {
  apiKey: null,
  model: 'claude-opus-5-6',
  effort: 'medium',
  monthlyLimitUsd: 10,
  monthlyCreditUsd: 100,
  maxSteps: 12,
};

export const isModel = (value: unknown): value is ModelId =>
  MODELS.some((model) => model.id === value);
export const isEffort = (value: unknown): value is Effort =>
  value === 'low' || value === 'medium' || value === 'high';

export interface SettingsStore {
  get(): AssistantSettings;
  update(patch: Partial<AssistantSettings>): AssistantSettings;
}

/** Настройки вместе с ключом лежат в файле, закрытом для других пользователей системы. */
export function createSettingsStore(filePath: string | null): SettingsStore {
  let settings: AssistantSettings = {...DEFAULTS};
  if (filePath) {
    try {
      const stored = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<AssistantSettings>;
      settings = {
        apiKey: typeof stored.apiKey === 'string' && stored.apiKey ? stored.apiKey : null,
        model: isModel(stored.model) ? stored.model : DEFAULTS.model,
        effort: isEffort(stored.effort) ? stored.effort : DEFAULTS.effort,
        monthlyLimitUsd: validLimit(stored.monthlyLimitUsd) ? stored.monthlyLimitUsd : DEFAULTS.monthlyLimitUsd,
        monthlyCreditUsd: validLimit(stored.monthlyCreditUsd) ? stored.monthlyCreditUsd : DEFAULTS.monthlyCreditUsd,
        maxSteps: validSteps(stored.maxSteps) ? stored.maxSteps : DEFAULTS.maxSteps,
      };
    } catch {
      // Настроек ещё нет.
    }
  }
  return {
    get: () => settings,
    update(patch) {
      settings = {...settings, ...patch};
      if (filePath) {
        mkdirSync(path.dirname(filePath), {recursive: true});
        writeFileSync(filePath, JSON.stringify(settings), {mode: 0o600});
        chmodSync(filePath, 0o600);
      }
      return settings;
    },
  };
}

export const validLimit = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1000;
export const validSteps = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 30;
