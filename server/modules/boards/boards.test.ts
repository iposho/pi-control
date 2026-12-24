import assert from 'node:assert/strict';
import {test} from 'node:test';
import {boardsSummary, signalLabel} from '../../../src/modules/boards/words.ts';
import {findProblems, readBoards, SILENT_AFTER_MS, toBoard} from './index.ts';

const NOW = Date.parse('2026-12-24T12:00:00Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();

test('жалобы платы: неготовые датчики, невозможные значения и ненулевые счётчики', () => {
  assert.deepEqual(findProblems({bme_ready: true, bme_bad: 0, rssi: -60}), []);
  assert.deepEqual(findProblems({bme_ready: false, bme_valid: false, supabase_errors: 3, frame_errors: 0}), [
    'датчик климата не отвечает',
    'датчик климата присылает невозможные значения',
    '3 ошибок записи в базу',
  ]);
});

test('плата на связи, пока пишет; три минуты тишины или «offline» новее телеметрии — молчит', () => {
  const telemetry = (at: string) => ({created_at: at, payload: {ip: '192.0.2.5', rssi: -71, uptime: 3600, heap: 120000, fw_version: '1.0.15', bme_bad: 2}});
  const fresh = toBoard('esp32-flat', telemetry(ago(20_000)), null, NOW);
  assert.deepEqual(
    [fresh.name, fresh.online, fresh.signalDbm, fresh.uptimeSeconds, fresh.firmware, fresh.problems],
    ['Квартира', true, -71, 3600, '1.0.15', ['2 сбойных чтений датчика климата']]
  );
  const silent = toBoard('esp32-flat', telemetry(ago(SILENT_AFTER_MS + 1000)), null, NOW);
  // У замолчавшей платы старые счётчики не показываются.
  assert.deepEqual([silent.online, silent.problems], [false, []]);
  const dropped = toBoard('esp32-flamingo', telemetry(ago(60_000)), {created_at: ago(40_000), payload: {status: 'offline'}}, NOW);
  assert.equal(dropped.online, false);
  // Обрыв десять секунд назад — плата ещё может вернуться.
  assert.equal(toBoard('esp32-flamingo', telemetry(ago(30_000)), {created_at: ago(10_000), payload: {status: 'offline'}}, NOW).online, true);
  const back = toBoard('esp32-flamingo', telemetry(ago(5_000)), {created_at: ago(10_000), payload: {status: 'offline'}}, NOW);
  assert.equal(back.online, true);
  const flaky = toBoard('esp32-flamingo', telemetry(ago(5_000)), null, NOW, 40);
  assert.deepEqual([flaky.dropsDay, flaky.problems[0]], [40, 'связь рвалась 40 раз за сутки']);
  assert.equal(toBoard('esp32-flat', telemetry(ago(5_000)), null, NOW, 3).problems.length, 1);
  const never = toBoard('esp32-new', null, null, NOW);
  assert.deepEqual([never.name, never.online, never.lastSeenAt], ['esp32-new', false, null]);
});

test('список плат: известные есть всегда, незнакомая находится по свежим строкам, молчащие первыми', async () => {
  const row = (device_id: string) => ({device_id, telemetry_at: ago(5000), telemetry: {rssi: -50}, status_at: null, status: null});
  const boards = await readBoards(
    async () => [row('esp32-garage'), row('esp32-flat'), row('bad id; drop'), {device_id: 'esp32-balcony', telemetry_at: null, telemetry: null, status_at: null, status: null}],
    new Date(NOW)
  );
  assert.equal(boards.length, 6);
  assert.deepEqual(boards.filter((board) => board.online).map((board) => board.id).sort(), ['esp32-flat', 'esp32-garage']);
  assert.equal(boards[0].online, false);
  assert.equal(boards.at(-1)?.online, true);

  assert.deepEqual(boardsSummary(boards), {text: 'на связи 2 из 6, молчат: Балкон, Камера кормушки, Спальня, Фламинго', level: 'danger'});
  assert.deepEqual(boardsSummary(boards.filter((board) => board.online)), {text: 'на связи все 2', level: null});
  assert.equal(boardsSummary([...boards.filter((board) => board.online), boards[0]]).level, 'warn');
  assert.deepEqual([signalLabel(-55), signalLabel(-65), signalLabel(-75), signalLabel(-88)], ['отличный', 'хороший', 'средний', 'слабый']);
});
