import assert from 'node:assert/strict';
import {describe, test} from 'node:test';
import {mergeSameName} from './processes.ts';

const row = (name: string, cpuPercent: number, memoryMb: number, container: string | null = null) => ({
  name,
  container,
  cpuPercent,
  memoryMb,
  count: 1,
});

describe('одноимённые процессы', () => {
  test('складываются в одну строку и заново ранжируются', () => {
    const rows = [row('nginx', 9, 50), row('browser', 6, 200), row('browser', 5, 300), row('browser', 4, 100)];
    const merged = mergeSameName(rows, 'cpuPercent');
    assert.deepEqual(
      merged.map((item) => [item.name, item.cpuPercent, item.memoryMb, item.count]),
      [
        ['browser', 15, 600, 3],
        ['nginx', 9, 50, 1],
      ]
    );
  });

  test('один и тот же процесс в разных контейнерах не смешивается', () => {
    const merged = mergeSameName([row('postgres', 3, 10, 'db-a'), row('postgres', 2, 10, 'db-b')], 'cpuPercent');
    assert.equal(merged.length, 2);
  });

  test('после склейки остаётся не больше пяти строк, доля не превышает 100 %', () => {
    const many = Array.from({length: 8}, (_, index) => row(`p${index}`, index + 1, 1));
    assert.equal(mergeSameName(many, 'cpuPercent').length, 5);
    assert.equal(mergeSameName([row('a', 70, 1), row('a', 60, 1)], 'cpuPercent')[0].cpuPercent, 100);
  });
});
