import assert from 'node:assert/strict';
import {test} from 'node:test';
import {arrangeTiles, cleanSetup, DEFAULT_HOME_TILES, moveTile, orderTiles, toggleTile} from './home-tiles.ts';

const tiles = ['rates', 'docker', 'tv', 'media', 'energy'].map((id) => ({id}));
const ids = (list: {id: string}[]) => list.map((tile) => tile.id);

test('блоки главной: свой порядок, скрытые, новые блоки — в конце, закреплённые разделы не скрыть', () => {
  assert.deepEqual(ids(arrangeTiles(tiles, DEFAULT_HOME_TILES)), ['rates', 'docker', 'tv', 'media', 'energy']);
  const setup = {order: ['energy', 'tv'], hidden: ['rates', 'docker', 'ghost']};
  // Блоки, которых в порядке нет (появились позже), идут следом, как их отдаёт приложение.
  assert.deepEqual(ids(orderTiles(tiles, setup)), ['energy', 'tv', 'rates', 'docker', 'media']);
  assert.deepEqual(ids(arrangeTiles(tiles, setup)), ['energy', 'tv', 'docker', 'media']);
});

test('перестановка: выше, ниже, наверх; за край блок не уходит', () => {
  const current = ['rates', 'tv', 'media'];
  assert.deepEqual(moveTile(DEFAULT_HOME_TILES, current, 'media', -1).order, ['rates', 'media', 'tv']);
  assert.deepEqual(moveTile(DEFAULT_HOME_TILES, current, 'rates', 1).order, ['tv', 'rates', 'media']);
  assert.deepEqual(moveTile(DEFAULT_HOME_TILES, current, 'media', 'top').order, ['media', 'rates', 'tv']);
  assert.equal(moveTile(DEFAULT_HOME_TILES, current, 'rates', -1), DEFAULT_HOME_TILES);
  assert.equal(moveTile(DEFAULT_HOME_TILES, current, 'media', 1), DEFAULT_HOME_TILES);
  assert.deepEqual(toggleTile(toggleTile(DEFAULT_HOME_TILES, 'tv'), 'tv').hidden, []);
  assert.deepEqual(toggleTile(DEFAULT_HOME_TILES, 'tv').hidden, ['tv']);
});

test('настройка из хранилища: мусор отбрасывается', () => {
  assert.deepEqual(cleanSetup(null), {order: [], hidden: []});
  assert.deepEqual(cleanSetup({order: ['tv', 'tv', 5, 'media'], hidden: 'x'}), {order: ['tv', 'media'], hidden: []});
});
