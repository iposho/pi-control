import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createShareStore, isShareToken, MAX_SHARES} from './share.ts';

test('ссылка на снимок: живёт час, чужой ключ не подходит, отзыв гасит все', () => {
  let now = 1_000_000;
  const store = createShareStore(() => now);
  const share = store.create('snapshot_1.jpg');
  assert.equal(isShareToken(share.token), true);
  assert.equal(store.resolve(share.token), 'snapshot_1.jpg');
  assert.equal(store.resolve('x'.repeat(32)), null);
  assert.equal(store.resolve('../../etc/passwd'), null);
  now += 59 * 60_000;
  assert.equal(store.resolve(share.token), 'snapshot_1.jpg');
  now += 60_000;
  assert.equal(store.resolve(share.token), null);
  assert.equal(store.active().length, 0);

  const tokens = Array.from({length: MAX_SHARES + 3}, (_, index) => store.create(`s${index}.jpg`).token);
  assert.equal(new Set(tokens).size, tokens.length);
  assert.equal(store.active().length, MAX_SHARES);
  assert.equal(store.resolve(tokens[0]), null);
  assert.equal(store.revokeAll(), MAX_SHARES);
  assert.equal(store.resolve(tokens.at(-1)!), null);
});
