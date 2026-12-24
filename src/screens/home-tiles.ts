/** Как человек расставил блоки главной: порядок и что скрыто. Хранится на устройстве. */
export interface HomeTilesSetup {
  order: string[];
  hidden: string[];
}

export const DEFAULT_HOME_TILES: HomeTilesSetup = {order: [], hidden: []};

/** Эти блоки главная показывает отдельно и крупно: скрыть или переставить их нельзя. */
export const FIXED_TILES = ['docker', 'services'];

export function cleanSetup(value: unknown): HomeTilesSetup {
  const list = (raw: unknown) => (Array.isArray(raw) ? [...new Set(raw.filter((id): id is string => typeof id === 'string' && id.length < 40))].slice(0, 60) : []);
  const setup = (value ?? {}) as Partial<HomeTilesSetup>;
  return {order: list(setup.order), hidden: list(setup.hidden)};
}

/** Порядок блоков: сначала расставленные человеком, потом остальные — как их отдаёт приложение. */
export function orderTiles<T extends {id: string}>(tiles: T[], setup: HomeTilesSetup): T[] {
  const place = (id: string) => {
    const index = setup.order.indexOf(id);
    return index === -1 ? Number.MAX_SAFE_INTEGER : index;
  };
  return tiles
    .map((tile, index) => ({tile, index}))
    .sort((a, b) => place(a.tile.id) - place(b.tile.id) || a.index - b.index)
    .map((entry) => entry.tile);
}

/** То, что видно на главной: в выбранном порядке и без скрытых. */
export function arrangeTiles<T extends {id: string}>(tiles: T[], setup: HomeTilesSetup): T[] {
  return orderTiles(tiles, setup).filter((tile) => FIXED_TILES.includes(tile.id) || !setup.hidden.includes(tile.id));
}

/** Сдвигает блок на место выше или ниже; `ids` — блоки в том порядке, как они сейчас стоят. */
export function moveTile(setup: HomeTilesSetup, ids: string[], id: string, shift: -1 | 1 | 'top'): HomeTilesSetup {
  const order = [...ids];
  const from = order.indexOf(id);
  if (from === -1) return setup;
  const to = shift === 'top' ? 0 : from + shift;
  if (to < 0 || to >= order.length || to === from) return setup;
  order.splice(from, 1);
  order.splice(to, 0, id);
  return {...setup, order};
}

export function toggleTile(setup: HomeTilesSetup, id: string): HomeTilesSetup {
  return {...setup, hidden: setup.hidden.includes(id) ? setup.hidden.filter((item) => item !== id) : [...setup.hidden, id]};
}
