import assert from 'node:assert/strict';
import {describe, test} from 'node:test';
import {failureReason} from './index.ts';

describe('причина отказа действия', () => {
  test('берётся последняя содержательная строка вывода', () => {
    assert.equal(
      failureReason('Команда завершилась с ошибкой.\nReading package lists...\nE: Unable to locate package foo\n\n'),
      'E: Unable to locate package foo'
    );
  });

  test('пустой вывод и слишком длинная строка', () => {
    assert.equal(failureReason('Команда завершилась с ошибкой.\n'), 'команда ничего не сообщила');
    assert.equal(failureReason(`Команда завершилась с ошибкой.\n${'x'.repeat(300)}`).length, 201);
  });
});
