import {chmodSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {CHEAPEST, isModel} from './prices.ts';
import type {ProviderId} from './prices.ts';

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORTS)[number];

export interface AssistantSettings {
  /** Ключи провайдеров; null — провайдер не подключён. */
  keys: Record<ProviderId, string | null>;
  /** Модель и глубина рассуждений для новых разговоров. */
  model: string;
  effort: Effort;
  /** Показывать ли краткий ход рассуждений модели. */
  showThinking: boolean;
  /** Потолок расхода за календарный месяц, доллары. 0 — без потолка. */
  monthlyLimitUsd: number;
  /** Сколько кредитов на API приходит в месяц (например, по подписке). 0 — остаток не считается. */
  monthlyCreditUsd: number;
  /** Сколько обращений к модели помощник может сделать на один вопрос. */
  maxSteps: number;
}

export const DEFAULTS: AssistantSettings = {
  keys: {anthropic: null, deepseek: null, groq: null},
  model: CHEAPEST,
  effort: 'medium',
  showThinking: true,
  monthlyLimitUsd: 10,
  monthlyCreditUsd: 100,
  maxSteps: 12,
};

export const isEffort = (value: unknown): value is Effort => EFFORTS.includes(value as Effort);

export interface SettingsStore {
  get(): AssistantSettings;
  update(patch: Partial<AssistantSettings>): AssistantSettings;
}

/** Настройки вместе с ключом лежат в файле, закрытом для других пользователей системы. */
export function createSettingsStore(filePath: string | null): SettingsStore {
  let settings: AssistantSettings = {...DEFAULTS};
  if (filePath) {
    try {
      const stored = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<AssistantSettings> & {apiKey?: unknown};
      const key = (value: unknown) => (typeof value === 'string' && value ? value : null);
      settings = {
        keys: {
          // До появления других провайдеров ключ Anthropic хранился в поле apiKey.
          anthropic: key(stored.keys?.anthropic) ?? key(stored.apiKey),
          deepseek: key(stored.keys?.deepseek),
          groq: key(stored.keys?.groq),
        },
        model: isModel(stored.model) ? stored.model : DEFAULTS.model,
        effort: isEffort(stored.effort) ? stored.effort : DEFAULTS.effort,
        showThinking: typeof stored.showThinking === 'boolean' ? stored.showThinking : DEFAULTS.showThinking,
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
