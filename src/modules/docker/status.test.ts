import assert from 'node:assert/strict';
import {describe, test} from 'node:test';
import {durationFromDocker, imageLabel, statusWords} from './status.ts';

/** Неразрывные пробелы в ожиданиях писать неудобно — сравниваем с обычными. */
const plain = (text: string | null) => text?.replace(/\u00a0/g, ' ') ?? null;

describe('imageLabel', () => {
  test('обычное имя образа остаётся', () => {
    assert.equal(imageLabel('n8nio/n8n:latest'), 'n8nio/n8n:latest');
    assert.equal(imageLabel('postgres:16'), 'postgres:16');
  });

  test('голый хеш не показываем', () => {
    assert.equal(imageLabel('77b9eb371a1a'), null);
    assert.equal(imageLabel('sha256:77b9eb371a1a0f0e9d6c0f6f2a1b3c4d'), null);
    assert.equal(imageLabel(''), null);
  });

  test('хеш после имени отрезаем, имя оставляем', () => {
    assert.equal(imageLabel('redis@sha256:77b9eb371a1a0f0e'), 'redis');
  });

  test('короткое слово из шестнадцатеричных букв — это имя, а не хеш', () => {
    assert.equal(imageLabel('cafe'), 'cafe');
  });
});

describe('durationFromDocker', () => {
  test('число и единица склоняются', () => {
    assert.equal(plain(durationFromDocker('Up 19 minutes')), '19 минут');
    assert.equal(plain(durationFromDocker('Up 21 minutes')), '21 минуту');
    assert.equal(plain(durationFromDocker('Up 8 days (healthy)')), '8 дней');
    assert.equal(plain(durationFromDocker('Up 2 weeks')), '2 недели');
    assert.equal(plain(durationFromDocker('Up 5 years')), '5 лет');
  });

  test('приблизительные сроки', () => {
    assert.equal(durationFromDocker('Up About an hour'), 'около часа');
    assert.equal(durationFromDocker('Up About a minute'), 'около минуты');
    assert.equal(durationFromDocker('Up Less than a second'), 'меньше секунды');
  });

  test('срока нет — null', () => {
    assert.equal(durationFromDocker('Created'), null);
    assert.equal(durationFromDocker(''), null);
  });
});

describe('statusWords', () => {
  test('работающий: норму не упоминаем', () => {
    assert.equal(plain(statusWords('running', 'Up 19 minutes')), 'работает 19 минут');
    assert.equal(plain(statusWords('running', 'Up 8 days (healthy)')), 'работает 8 дней');
    assert.equal(statusWords('running', 'Up About an hour'), 'работает около часа');
    assert.equal(statusWords('running', ''), 'работает');
  });

  test('проверка здоровья, которая не проходит, названа', () => {
    assert.equal(plain(statusWords('running', 'Up 3 minutes (unhealthy)')), 'работает 3 минуты, проверка не проходит');
    assert.equal(plain(statusWords('running', 'Up 5 seconds (health: starting)')), 'работает 5 секунд, проверка ещё идёт');
  });

  test('остановленный: когда и с каким кодом', () => {
    assert.equal(plain(statusWords('exited', 'Exited (0) 2 hours ago')), 'остановлен 2 часа назад');
    assert.equal(plain(statusWords('exited', 'Exited (137) 3 days ago')), 'остановлен 3 дня назад, с ошибкой (код 137)');
    assert.equal(statusWords('exited', 'Exited (0) About an hour ago'), 'остановлен около часа назад');
    assert.equal(statusWords('exited', ''), 'остановлен');
  });

  test('остальные состояния', () => {
    assert.equal(plain(statusWords('paused', 'Up 2 hours (Paused)')), 'на паузе, запущен 2 часа назад');
    assert.equal(plain(statusWords('restarting', 'Restarting (1) 5 seconds ago')), 'перезапускается, последняя попытка 5 секунд назад');
    assert.equal(statusWords('created', 'Created'), 'создан, но не запускался');
  });
});
