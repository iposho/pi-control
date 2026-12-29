import assert from 'node:assert/strict';
import {test} from 'node:test';
import {buildSearchIndex, search} from './search.ts';

const index = buildSearchIndex({
  modules: [{id: 'system', title: 'Система'}, {id: 'docker', title: 'Docker'}, {id: 'boards', title: 'Датчики'}],
  containers: [{name: 'n8n', statusText: 'Up 3 days'}, {name: 'supabase-db', statusText: 'Up 3 days'}],
});

test('поиск: разделы, настройки, контейнеры и справка; название важнее описания', () => {
  assert.deepEqual(search(index, ''), []);
  assert.deepEqual(search(index, 'ъъъ'), []);
  const backup = search(index, 'бэкап');
  assert.deepEqual([backup[0].title, backup[0].route], ['Резервные копии', 'system']);
  assert.deepEqual(search(index, 'n8n').map((item) => [item.group, item.route]), [['Контейнеры', 'docker']]);
  // «ё» и «е» — одно и то же; порядок групп: разделы, настройки, справка.
  const dark = search(index, 'темная');
  assert.equal(dark[0].title, 'Оформление и тема');
  const minimal = search(index, 'минимализм');
  assert.deepEqual([minimal[0].title, minimal[0].route], ['Оформление и тема', 'settings']);
  const sensors = search(index, 'датчики');
  assert.deepEqual([sensors[0].group, sensors[0].route], ['Разделы', 'boards']);
  assert.ok(sensors.some((item) => item.group === 'Справка'));
  // Все слова запроса должны найтись.
  assert.deepEqual(search(index, 'скорость интернета').map((item) => item.title).slice(0, 1), ['Скорость интернета']);
  assert.deepEqual(search(index, 'скорость ъъъ'), []);
  // Статья справки открывается сразу с запросом.
  const help = search(index, 'достать файл').find((item) => item.group === 'Справка');
  assert.match(help?.route ?? '', /^help\?q=/);
});
