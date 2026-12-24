/**
 * Разговор для показа: служебные строки («посмотрел то-то», ход рассуждений) собираются в одну,
 * чтобы между вопросом и ответом была одна серая строка, а не столбик из пяти.
 */
import type {AssistantItem} from '../../api/client.ts';

export interface ServiceGroup {
  kind: 'service';
  id: string;
  /** Что помощник посмотрел — в винительном падеже, без повторов. */
  looked: string[];
  /** Куски рассуждений по порядку. */
  thinking: string[];
}

export type Shown = AssistantItem | ServiceGroup;

/**
 * Раньше сервер записывал в разговор описание инструмента, написанное для модели
 * («Все контейнеры Docker с состоянием, образом и временем работы»). Сохранённые разговоры
 * с таким текстом остались, поэтому старые описания переводятся в короткие подписи здесь.
 */
const OLD_LABELS: [RegExp, string][] = [
  [/^Время работы, загрузка/, 'состояние сервера'],
  [/^Все контейнеры Docker/, 'контейнеры Docker'],
  [/^Последние строки журнала контейнера/, 'журнал контейнера'],
  [/^Сколько места занимают образы/, 'место, занятое Docker'],
  [/^Состояние службы systemd/, 'службу'],
  [/^Службы systemd, которые завершились/, 'службы с ошибками'],
  [/^Установлен ли пакет/, 'пакет'],
  [/^Поиск среди установленных пакетов/, 'установленные пакеты'],
  [/^Пакеты apt, для которых есть обновления/, 'пакеты с обновлениями'],
  [/^Размеры вложенных папок/, 'размеры папок'],
  [/^Сетевые интерфейсы/, 'сеть'],
];

export function lookedLabel(text: string): string {
  const clean = text.trim();
  const old = OLD_LABELS.find(([pattern]) => pattern.test(clean));
  if (old) return old[1];
  // Неизвестный текст остаётся как есть; строчной делается только первая буква, «Docker» не страдает.
  return clean.charAt(0).toLowerCase() + clean.slice(1);
}

export function groupItems(items: AssistantItem[]): Shown[] {
  const out: Shown[] = [];
  for (const item of items) {
    if (item.kind !== 'thinking' && item.kind !== 'tool') {
      out.push(item);
      continue;
    }
    let group = out.at(-1);
    if (!group || group.kind !== 'service') {
      group = {kind: 'service', id: `service-${item.id}`, looked: [], thinking: []};
      out.push(group);
    }
    if (item.kind === 'thinking') {
      group.thinking.push(item.text);
    } else {
      const label = lookedLabel(item.text);
      if (!group.looked.includes(label)) group.looked.push(label);
    }
  }
  return out;
}

/** «Посмотрел состояние сервера, контейнеры Docker.» — или null, если помощник ничего не смотрел. */
export const lookedSentence = (looked: string[]): string | null =>
  looked.length > 0 ? `Посмотрел ${looked.join(', ')}.` : null;

/** Причина ошибки от сервера приходит по-русски; английский текст браузера («Failed to fetch») человеку не нужен. */
export const errorHint = (err: unknown): string =>
  err instanceof Error && /[а-яё]/i.test(err.message) ? err.message : 'Проверьте связь с сервером и повторите';
