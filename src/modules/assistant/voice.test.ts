import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {mergeTranscript, voiceErrorMessage} from './voice.ts';

describe('голосовой ввод', () => {
  it('склеивает набранный текст и распознанную речь без лишних пробелов', () => {
    assert.equal(mergeTranscript('', 'что занимает диск'), 'что занимает диск');
    assert.equal(mergeTranscript('   ', '  привет '), 'привет');
    assert.equal(mergeTranscript('Проверь', 'контейнеры'), 'Проверь контейнеры');
    assert.equal(mergeTranscript('Проверь ', 'контейнеры'), 'Проверь контейнеры');
    assert.equal(mergeTranscript('Уже есть', ''), 'Уже есть');
  });

  it('объясняет ошибки распознавания по-русски и молчит про отмену/тишину', () => {
    assert.equal(voiceErrorMessage('aborted'), null);
    assert.equal(voiceErrorMessage('no-speech'), null);
    assert.match(voiceErrorMessage('not-allowed') ?? '', /микрофон/i);
    assert.match(voiceErrorMessage('audio-capture') ?? '', /не найден/i);
    assert.match(voiceErrorMessage('network') ?? '', /связи/i);
    assert.match(voiceErrorMessage('unknown-code') ?? '', /Не удалось/i);
  });
});
