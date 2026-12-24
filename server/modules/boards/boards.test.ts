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

test('история платы: строки базы раскладываются по платам, слова говорят, стало ли лучше', async () => {
  const {buildHistory, historySql} = await import('./index.ts');
  const {historyLine} = await import('../../../src/modules/boards/words.ts');
  const history = buildHistory([
    {device_id: 'a', day: '2026-12-01', drops: '3', rssi: '-61', messages: '8000'},
    {device_id: 'a', day: '2026-12-02', drops: 0, rssi: null, messages: 0},
    {device_id: 'b', day: '2026-12-01', drops: 1, rssi: -70, messages: 5},
  ]);
  assert.deepEqual(history.a, [
    {day: '2026-12-01', drops: 3, signalDbm: -61, messages: 8000},
    {day: '2026-12-02', drops: 0, signalDbm: null, messages: 0},
  ]);
  assert.equal(history.b.length, 1);
  // Имя пояса попадает в запрос: лишние знаки из него убираются.
  assert.match(historySql("Asia/Yerevan'; drop"), /time zone 'Asia\/Yerevandrop'/);

  const days = (drops: number[]) => drops.map((count, index) => ({day: `2026-12-${String(index + 1).padStart(2, '0')}`, drops: count, signalDbm: -60, messages: 1}));
  assert.match(historyLine([]), /ни одного сообщения/);
  assert.match(historyLine(days([0, 0, 0])), /не обрывалась ни разу/);
  assert.match(historyLine(days([400, 420, 380, 410, 20, 10, 12])), /стало лучше: 14 в день против 403/);
  assert.match(historyLine(days([2, 1, 2, 1, 30, 40, 35])), /стало хуже: 35 в день против 1,5/);
  assert.match(historyLine(days([5, 6, 5, 6, 5, 6, 5])), /без заметных перемен/);
});

test('прошивка по сети: файл проверяется, плата получает команду и должна перезапуститься с новой сборкой', async () => {
  const {firmwareProblem, flashTask, isDeviceId, lanAddress} = await import('./firmware.ts');
  const image = Buffer.alloc(200_000, 1);
  image[0] = 0xe9;
  assert.equal(firmwareProblem(image), null);
  assert.match(firmwareProblem(Buffer.alloc(200_000, 1)) ?? '', /не образ прошивки/);
  assert.match(firmwareProblem(Buffer.alloc(10)) ?? '', /слишком мал/);
  assert.match(firmwareProblem(Buffer.alloc(5 * 1024 * 1024, 0xe9)) ?? '', /больше 4 МБ/);
  assert.deepEqual([isDeviceId('esp32-flat'), isDeviceId('../x'), isDeviceId('a/#')], [true, false, false]);
  assert.equal(lanAddress({lo: [{family: 'IPv4', internal: true, address: '127.0.0.1'}], docker0: [{family: 'IPv4', internal: false, address: '172.17.0.1'}], eth0: [{family: 'IPv4', internal: false, address: '10.0.0.5'}]} as never), '10.0.0.5');

  const board = {id: 'esp32-flat', name: 'Квартира', online: true, uptimeSeconds: 5000, firmware: '1.0.1', firmwareBuild: 'Dec 1'} as never;
  const make = (after: object[], size: number | null = image.length) => {
    const sent: string[] = [];
    let step = 0;
    const deps = {
      publish: async (name: string) => (sent.push(`file ${name}`), `http://lan/api/firmware/${name}`),
      sizeAt: async () => size,
      command: async (id: string, payload: unknown) => void sent.push(`${id} ${JSON.stringify(payload)}`),
      boards: async () => [{id: 'esp32-flat', name: 'Квартира', online: true, ...after[Math.min(step++, after.length - 1)]}] as never,
      sleep: async () => {},
      waitMs: 50_000,
    };
    return {sent, run: flashTask(deps, board, image, () => 42)(() => {})};
  };

  const good = make([{uptimeSeconds: 5010, firmware: '1.0.1', firmwareBuild: 'Dec 1'}, {uptimeSeconds: 12, firmware: '1.0.2', firmwareBuild: 'Dec 25'}]);
  assert.match((await good.run) ?? '', /было 1\.0\.1, Dec 1, стало 1\.0\.2, Dec 25/);
  assert.deepEqual(good.sent, ['file esp32-flat_42.bin', 'esp32-flat {"action":"ota","url":"http://lan/api/firmware/esp32-flat_42.bin"}']);

  await assert.rejects(make([{uptimeSeconds: 9, firmware: '1.0.1', firmwareBuild: 'Dec 1'}]).run, /с прежней прошивкой/);
  await assert.rejects(make([{uptimeSeconds: 6000, firmware: '1.0.1', firmwareBuild: 'Dec 1'}]).run, /не перезапустилась/);
  // Файл не отдаётся целиком — плате ничего не отправляется.
  const broken = make([{uptimeSeconds: 1}], null);
  await assert.rejects(broken.run, /команду не отправлял/);
  assert.equal(broken.sent.length, 1);
});
