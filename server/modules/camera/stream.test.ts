import assert from 'node:assert/strict';
import {PassThrough} from 'node:stream';
import {describe, test} from 'node:test';
import {createCameraStream, createFrameParser} from './stream.ts';

const part = (body: string) =>
  Buffer.from(`--ffmpeg\r\nContent-type: image/jpeg\r\nContent-length: ${body.length}\r\n\r\n${body}\r\n`);

describe('трансляция камеры', () => {
  test('кадры собираются из кусков любой длины', () => {
    const parse = createFrameParser();
    const all = Buffer.concat([part('AAAA'), part('BB'), part('CCCCCC')]);
    const frames: string[] = [];
    for (let i = 0; i < all.length; i += 7) {
      for (const frame of parse(all.subarray(i, i + 7))) frames.push(frame.toString());
    }
    assert.deepEqual(frames, ['AAAA', 'BB', 'CCCCCC']);
  });

  const setup = (gap = 0) => {
    const clock = {now: 1000};
    const procs: {stdout: PassThrough; killed: boolean; exit: () => void}[] = [];
    const stream = createCameraStream({
      minFrameGapMs: gap,
      maxMs: 60_000,
      now: () => clock.now,
      spawn: () => {
        const proc = {stdout: new PassThrough(), killed: false, exit: () => {}};
        procs.push(proc);
        return {
          stdout: proc.stdout,
          kill: () => void (proc.killed = true),
          onExit: (listener) => void (proc.exit = listener),
        };
      },
    });
    const viewer = () => {
      const got = {text: '', ended: false};
      return {got, write: (chunk: Buffer | string) => void (got.text += chunk.toString()), end: () => void (got.ended = true)};
    };
    return {stream, procs, viewer, clock};
  };
  const flush = () => new Promise((resolve) => setImmediate(resolve));

  test('один процесс на всех зрителей, камера освобождается с уходом последнего', async () => {
    const {stream, procs, viewer} = setup();
    stream.setOn(true);
    const a = viewer();
    const b = viewer();
    const leaveA = stream.attach(a);
    const leaveB = stream.attach(b);
    assert.equal(procs.length, 1);
    procs[0].stdout.write(part('JPEG1'));
    await flush();
    assert.match(a.got.text, /^--frame\r\nContent-Type: image\/jpeg\r\nContent-Length: 5\r\n\r\nJPEG1\r\n$/);
    assert.equal(b.got.text, a.got.text);
    leaveA();
    assert.equal(procs[0].killed, false);
    leaveB();
    assert.equal(procs[0].killed, true);
    assert.equal(stream.isOn(), true);
  });

  test('лишние кадры пропускаются', async () => {
    const {stream, procs, viewer, clock} = setup(200);
    stream.setOn(true);
    const a = viewer();
    stream.attach(a);
    procs[0].stdout.write(Buffer.concat([part('F1'), part('F2')]));
    await flush();
    clock.now += 250;
    procs[0].stdout.write(part('F3'));
    await flush();
    assert.ok(a.got.text.includes('F1') && !a.got.text.includes('F2') && a.got.text.includes('F3'));
  });

  test('выключение и сбой ffmpeg отключают зрителей', () => {
    const {stream, procs, viewer} = setup();
    stream.setOn(true);
    const a = viewer();
    stream.attach(a);
    stream.setOn(false);
    assert.ok(a.got.ended && procs[0].killed);

    stream.setOn(true);
    const b = viewer();
    stream.attach(b);
    procs[1].exit(); // камера занята или отключена
    assert.equal(stream.isOn(), false);
    assert.ok(b.got.ended);
  });
});
