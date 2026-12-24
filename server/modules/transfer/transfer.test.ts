import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {buildBundle, unpackBundle} from './index.ts';

test('выгрузка настроек: ключи только по просьбе, раскладка не пишет лишнего и не затирает имеющееся', () => {
  const from = mkdtempSync(path.join(os.tmpdir(), 'pc-from-'));
  writeFileSync(path.join(from, 'devices.json'), '{"tv":"Телевизор"}');
  writeFileSync(path.join(from, 'assistant.json'), '{"key":"secret"}');
  writeFileSync(path.join(from, 'jobs.json'), '[]');
  mkdirSync(path.join(from, 'weekly'));
  writeFileSync(path.join(from, 'weekly', '2026-12-20.json'), '{}');

  const plain = buildBundle(from, false, new Date('2026-12-25T10:00:00Z'));
  assert.deepEqual(Object.keys(plain.files).sort(), ['devices.json', 'weekly/2026-12-20.json']);
  assert.deepEqual(plain.skipped, ['assistant.json']);
  assert.equal(JSON.stringify(plain).includes('secret'), false);
  const full = buildBundle(from, true);
  assert.equal(full.files['assistant.json'], '{"key":"secret"}');
  // Служебное (очередь задач) не уезжает ни в каком виде.
  assert.equal('jobs.json' in full.files, false);

  const to = mkdtempSync(path.join(os.tmpdir(), 'pc-to-'));
  writeFileSync(path.join(to, 'devices.json'), '{"old":1}');
  const first = unpackBundle({...full, files: {...full.files, '../evil.json': '{}', 'weekly/../../x.json': '{}', 'jobs.json': '[]'}}, to);
  assert.deepEqual(first.written.sort(), ['assistant.json', 'weekly/2026-12-20.json']);
  assert.deepEqual(first.kept, ['devices.json']);
  assert.deepEqual(first.refused.sort(), ['../evil.json', 'jobs.json', 'weekly/../../x.json']);
  assert.equal(readFileSync(path.join(to, 'devices.json'), 'utf8'), '{"old":1}');
  assert.equal(statSync(path.join(to, 'assistant.json')).mode & 0o777, 0o600);
  assert.deepEqual(unpackBundle(full, to, true).written.includes('devices.json'), true);
  assert.equal(readFileSync(path.join(to, 'devices.json'), 'utf8'), '{"tv":"Телевизор"}');
  assert.throws(() => unpackBundle({app: 'other'}, to), /не файл настроек/);
});
