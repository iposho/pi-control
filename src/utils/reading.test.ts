import assert from 'node:assert/strict';
import {test} from 'node:test';
import {splitReading} from './reading.ts';

test('показание делится на число и единицу; градус остаётся с числом', () => {
  assert.deepEqual(splitReading('642\u00a0ppm'), ['642', '\u00a0ppm']);
  assert.deepEqual(splitReading('1\u00a0234\u00a0ppm'), ['1\u00a0234', '\u00a0ppm']);
  assert.deepEqual(splitReading('24\u00a0%'), ['24', '\u00a0%']);
  assert.deepEqual(splitReading('55\u00a0мкг/м³'), ['55', '\u00a0мкг/м³']);
  assert.deepEqual(splitReading('−2°'), ['−2°', '']);
  assert.deepEqual(splitReading('25,1\u00a0°C'), ['25,1', '\u00a0°C']);
  assert.deepEqual(splitReading('нет данных'), ['нет данных', '']);
});
