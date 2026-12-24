import type {ContainerUpdate} from '../../api/client.ts';
import {plural} from '../../utils/format.ts';

/** Итог проверки одной строкой. */
export function updatesSummary(items: ContainerUpdate[]): string {
  const available = items.filter((item) => item.state === 'available');
  const unknown = items.filter((item) => item.state === 'unknown').length;
  const checked = items.filter((item) => item.state === 'current' || item.state === 'available').length;
  const tail = unknown > 0 ? ` Про ${unknown} реестр не ответил.` : '';
  if (available.length === 0) return checked === 0 ? `Проверить не удалось.${tail}` : `Все ${checked} из реестров — свежие.${tail}`;
  return `${plural(available.length, 'Вышла новая версия', 'Вышли новые версии', 'Вышли новые версии')} для ${available.length} из ${checked}: ${available.map((item) => item.container).join(', ')}.${tail}`;
}

/** «2.0.1 от 1 декабря → 2.1.0 от 20 декабря»: версия, если образ её называет, и день сборки. */
export function versionLine(version: string | null, created: string | null): string {
  const day = created ? new Date(created).toLocaleDateString('ru-RU', {day: 'numeric', month: 'long', year: 'numeric'}).replace(' г.', '') : null;
  if (version && day) return `${version} от ${day}`;
  return version ?? (day ? `сборка от ${day}` : 'неизвестно');
}

/** Несколько контейнеров из одного образа — одна строка: «supabase-db и ещё 2». */
export function groupByImage(items: ContainerUpdate[]): {image: string; first: ContainerUpdate; containers: string[]}[] {
  const groups = new Map<string, {image: string; first: ContainerUpdate; containers: string[]}>();
  for (const item of items) {
    const group = groups.get(item.image) ?? {image: item.image, first: item, containers: []};
    group.containers.push(item.container);
    groups.set(item.image, group);
  }
  return [...groups.values()];
}
