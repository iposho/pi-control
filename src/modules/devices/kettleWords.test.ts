import assert from 'node:assert/strict';
import {describe, test} from 'node:test';
import {kettleHeadline, scaleMarks, scalePosition} from './kettleWords.ts';

const state = {online: true, lifted: false, status: 'Режим ожидания', temperature: 66.4};

describe('чайник словами', () => {
  test('фраза по состоянию', () => {
    assert.equal(kettleHeadline(state), 'Вода в\u00a0чайнике, 66\u00a0°C');
    assert.equal(kettleHeadline({...state, status: 'Нагрев'}), 'Чайник греется, 66\u00a0°C');
    assert.equal(kettleHeadline({...state, lifted: true}), 'Чайник снят с базы');
    assert.equal(kettleHeadline({...state, online: false}), 'Чайник не на связи');
  });

  test('шкала: края и близкие отметки', () => {
    assert.equal(scalePosition(10), 0);
    assert.equal(scalePosition(60), 50);
    assert.equal(scalePosition(120), 100);
    assert.equal(scaleMarks(80, 99).length, 2);
    assert.equal(scaleMarks(90, 99).length, 1);
  });
});
