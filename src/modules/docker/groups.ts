import type {DockerContainer} from '../../api/client';

export type ContainerItem =
  | {kind: 'single'; container: DockerContainer}
  | {kind: 'group'; name: string; containers: DockerContainer[]};

/** С какого числа контейнеров с общим началом имени они сворачиваются в одну строку. */
export const GROUP_FROM = 3;

/** Начало имени до первого дефиса или подчёркивания: `supabase-db` → `supabase`. */
function prefix(name: string): string | null {
  const match = /^([a-z0-9]+)[-_]/i.exec(name);
  return match ? match[1].toLowerCase() : null;
}

/**
 * Сворачивает семейства контейнеров (`supabase-*`) в группы, остальные оставляет как есть.
 * Группа стоит там, где был её первый контейнер. `flat` — ничего не сворачивать (идёт поиск).
 */
export function groupContainers(containers: DockerContainer[], flat = false): ContainerItem[] {
  if (flat) return containers.map((container) => ({kind: 'single', container}));
  const families = new Map<string, DockerContainer[]>();
  for (const container of containers) {
    const key = prefix(container.name);
    if (key) families.set(key, [...(families.get(key) ?? []), container]);
  }
  const items: ContainerItem[] = [];
  const placed = new Set<string>();
  for (const container of containers) {
    const key = prefix(container.name);
    const family = key ? (families.get(key) ?? []) : [];
    if (!key || family.length < GROUP_FROM) {
      items.push({kind: 'single', container});
    } else if (!placed.has(key)) {
      placed.add(key);
      items.push({kind: 'group', name: key, containers: family});
    }
  }
  return items;
}
