import assert from 'node:assert/strict';
import {test} from 'node:test';
import {notificationsLine} from './journal.ts';

test('строка над уведомлениями — фраза, а не счётчик', () => {
  assert.equal(notificationsLine(1, 2), '2 уведомления, одно новое');
  assert.equal(notificationsLine(3, 12), '12 уведомлений, 3 новых');
  assert.equal(notificationsLine(21, 40), '40 уведомлений, 21 новое');
  assert.equal(notificationsLine(0, 5), '5 уведомлений, все прочитаны');
  assert.equal(notificationsLine(0, 1), 'Одно уведомление, уже прочитано');
  assert.equal(notificationsLine(4, 4), '4 уведомления, все новые');
  assert.equal(notificationsLine(1, 1), 'Одно новое уведомление');
  assert.equal(notificationsLine(1, 21), '21 уведомление, одно новое');
});
