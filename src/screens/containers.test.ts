import assert from 'node:assert/strict';
import {describe, test} from 'node:test';
import type {DockerContainer, MediaPlayer, TvStatus} from '../api/client.ts';
import {nowPlaying, secondTvLine, tvLine, xboxLine} from '../modules/devices/media.ts';
import {collectAttention} from './attention.ts';
import {containerVerdict, exitCode, summarizeContainers} from './containers.ts';

const c = (status: DockerContainer['status'], statusText = '', name = 'x'): DockerContainer =>
  ({id: name, name, status, statusText}) as DockerContainer;
const many = (n: number) => Array.from({length: n}, (_, i) => c('running', 'Up 2 days', `r${i}`));

describe('оценка контейнеров', () => {
  test('код выхода читается из строки Docker', () => {
    assert.equal(exitCode('Exited (0) 3 hours ago'), 0);
    assert.equal(exitCode('Exited (137) 2 minutes ago'), 137);
    assert.equal(exitCode('Up 2 days'), null);
    assert.equal(containerVerdict(c('exited', 'Exited (0) 3 hours ago')), 'finished');
    assert.equal(containerVerdict(c('exited', 'Exited (1) 3 hours ago')), 'failed');
    assert.equal(containerVerdict(c('exited')), 'failed');
    assert.equal(containerVerdict(c('dead')), 'broken');
    assert.equal(containerVerdict(c('restarting')), 'waiting');
  });

  test('разовая задача, отработавшая без ошибки, — не тревога', () => {
    const list = [...many(25), c('exited', 'Exited (0) 3 hours ago', 'fix-permissions')];
    const summary = summarizeContainers(list);
    assert.equal(summary.level, null);
    assert.equal(summary.text, 'работают 25, 1 завершил работу');
    assert.deepEqual(collectAttention({status: null, containers: list, sensors: null}), []);
  });

  test('один упал из многих — предупреждение, заметная часть или сломанный — авария', () => {
    const one = [...many(25), c('exited', 'Exited (1) 1 hour ago', 'n8n')];
    assert.equal(summarizeContainers(one).level, 'warn');
    assert.equal(summarizeContainers(one).text, 'работают 25 из 26, остановлен 1');
    assert.equal(collectAttention({status: null, containers: one, sensors: null})[0].level, 'warn');

    const three = [...many(23), ...[1, 2, 3].map((i) => c('exited', 'Exited (1) now', `f${i}`))];
    assert.equal(summarizeContainers(three).level, 'danger');
    assert.equal(summarizeContainers([...many(3), c('exited', 'Exited (2) now')]).level, 'danger', 'четверть упала');
    assert.equal(summarizeContainers([...many(25), c('dead')]).level, 'danger');
    assert.equal(summarizeContainers([...many(25), c('paused')]).level, 'warn');
    assert.equal(summarizeContainers(many(4)).text, 'работают все 4');
  });
});

describe('телевизор и Xbox', () => {
  const player = (patch: Partial<MediaPlayer>): MediaPlayer => ({
    name: 'Android TV', power: 'on', state: 'playing', title: null, app: null, artist: null, source: null,
    changedAt: null, volume: null, ...patch,
  });
  const tv = (patch: Partial<TvStatus>): TvStatus =>
    ({reachable: true, on: true, volume: null, xbox: null, source: 'launcher', media: null, ...patch}) as TvStatus;
  const media = (patch: Partial<NonNullable<TvStatus['media']>>) => ({error: null, tv: null, secondTv: null, xbox: null, xboxInfo: null, ...patch});

  test('что играет: название с исполнителем и приложением, иначе приложение или вход', () => {
    assert.equal(nowPlaying(player({title: 'Dune', app: 'Netflix'})), 'Dune · Netflix');
    assert.equal(nowPlaying(player({title: 'Song', artist: 'Band'})), 'Song — Band');
    assert.equal(nowPlaying(player({app: 'YouTube'})), 'YouTube');
    assert.equal(nowPlaying(player({source: 'HDMI 1'})), 'HDMI 1');
    assert.equal(nowPlaying(player({power: 'off', title: 'Dune'})), null);
  });

  test('телевизор: лаунчер молчит — отвечает Home Assistant', () => {
    assert.deepEqual(tvLine(tv({reachable: false, on: false, source: 'none'})), {value: 'Не отвечает'});
    assert.deepEqual(tvLine(tv({reachable: false, on: false, source: 'home_assistant'})), {value: 'Выключен'});
    assert.deepEqual(
      tvLine(tv({media: media({tv: player({title: 'Dune', app: 'Netflix'})})})),
      {value: 'Включён', note: 'Dune · Netflix'}
    );
    assert.deepEqual(tvLine(tv({volume: {level: 12, max: 100, muted: false}})), {value: 'Включён', note: 'звук 12 из 100'});
  });

  test('Xbox: игра из Home Assistant, без него — со слов телевизора', () => {
    assert.deepEqual(
      xboxLine(tv({media: media({xbox: player({state: 'on'}), xboxInfo: {nowPlaying: 'Forza Horizon 5', gamerscore: 1, freeGb: 1, totalGb: 2}})})),
      {value: 'Включён', note: 'Forza Horizon 5'}
    );
    assert.deepEqual(xboxLine(tv({media: media({xbox: player({power: 'off', state: 'off'})})})), {value: 'Выключен'});
    assert.deepEqual(xboxLine(tv({xbox: {present: true, connected: false}})), {value: 'Виден, не подключён', note: 'со слов телевизора'});
    assert.equal(secondTvLine(tv({})), null);
    assert.deepEqual(secondTvLine(tv({media: media({secondTv: player({power: 'off', state: 'off'})})})), {value: 'Выключен'});
  });
});
