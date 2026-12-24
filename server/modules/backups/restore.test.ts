import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {entryName, parentDir} from '../../../src/modules/system/restore-words.ts';
import {indexFile, indexInfo, indexTask, memberName, restoreTask, searchIndex} from './restore.ts';

/** Маленький архив, собранный так же, как настоящая копия: tar с gzip и путями от корня. */
function makeArchive(): {archive: string; work: string} {
  const work = mkdtempSync(path.join(os.tmpdir(), 'restore-'));
  const source = path.join(work, 'source');
  mkdirSync(path.join(source, 'home/posho/bin'), {recursive: true});
  mkdirSync(path.join(source, 'home/posho/Projects/app'), {recursive: true});
  mkdirSync(path.join(source, 'etc'), {recursive: true});
  writeFileSync(path.join(source, 'home/posho/bin/backup'), '#!/bin/sh\n');
  writeFileSync(path.join(source, 'home/posho/Projects/app/.env'), 'A=1\n');
  writeFileSync(path.join(source, 'home/posho/Projects/app/Docker-Compose.yml'), 'services: {}\n');
  writeFileSync(path.join(source, 'etc/hosts'), '127.0.0.1 localhost\n');
  const archive = path.join(work, 'posho_backup_2026-12-24.tar.gz');
  execFileSync('tar', ['-czf', archive, '-C', source, 'home', 'etc']);
  return {archive, work};
}

test('копия: оглавление, просмотр по папкам, поиск и извлечение в отдельную папку', async () => {
  const {archive, work} = makeArchive();
  const index = indexFile(path.join(work, 'index'), path.basename(archive));
  assert.deepEqual(await indexInfo(index), {indexed: false, at: null});

  const messages: string[] = [];
  assert.match(await indexTask(archive, index)((message) => messages.push(message)), /^Оглавление готово: \d+ файлов$/);
  assert.equal((await indexInfo(index)).indexed, true);
  assert.equal(existsSync(`${index}.part`), false);

  // Корень и папка — по одному уровню, папки первыми.
  assert.deepEqual((await searchIndex(index, {})).entries, [{path: 'etc/', isDir: true}, {path: 'home/', isDir: true}]);
  assert.deepEqual((await searchIndex(index, {dir: 'home/posho'})).entries, [
    {path: 'home/posho/bin/', isDir: true},
    {path: 'home/posho/Projects/', isDir: true},
  ].sort((a, b) => a.path.localeCompare(b.path)));
  // Поиск — по всему пути, без учёта регистра.
  assert.deepEqual((await searchIndex(index, {query: 'docker-compose'})).entries, [{path: 'home/posho/Projects/app/Docker-Compose.yml', isDir: false}]);
  assert.deepEqual(await searchIndex(index, {query: 'нет такого'}), {entries: [], more: false});
  const limited = await searchIndex(index, {query: 'home', limit: 2});
  assert.deepEqual([limited.entries.length, limited.more], [2, true]);

  // Достать можно только то, что есть в оглавлении.
  assert.equal(await memberName(index, 'home/posho/secret'), null);
  assert.equal(await memberName(index, '--checkpoint-action=exec=sh'), null);
  const member = await memberName(index, 'home/posho/Projects/app/.env');
  assert.equal(member, 'home/posho/Projects/app/.env');

  const destination = path.join(work, 'restored');
  const result = await restoreTask(archive, member as string, destination)(() => {});
  assert.equal(readFileSync(path.join(destination, 'home/posho/Projects/app/.env'), 'utf8'), 'A=1\n');
  assert.match(result, /restored\/home\/posho\/Projects\/app\/\.env$/);
  // Соседние файлы не распаковывались.
  assert.equal(existsSync(path.join(destination, 'etc')), false);

  // Папка достаётся целиком.
  await restoreTask(archive, (await memberName(index, 'home/posho/bin/')) as string, destination)(() => {});
  assert.equal(existsSync(path.join(destination, 'home/posho/bin/backup')), true);

  await assert.rejects(restoreTask(path.join(work, 'missing.tar.gz'), 'etc/hosts', destination)(() => {}), /Достать не удалось/);
  await assert.rejects(indexTask(path.join(work, 'missing.tar.gz'), `${index}2`)(() => {}), /Копию не удалось прочитать/);
  assert.equal(existsSync(`${index}2`), false);
});

test('имена и папки уровнем выше', () => {
  assert.deepEqual([entryName('home/posho/bin/'), entryName('home/posho/.env'), entryName('etc/')], ['bin/', '.env', 'etc/']);
  assert.deepEqual([parentDir('home/posho/bin/'), parentDir('home/'), parentDir('')], ['home/posho/', '', '']);
});
