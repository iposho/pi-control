import {spawn} from 'node:child_process';
import type {Readable} from 'node:stream';

/** Разбирает поток ffmpeg (`-f mpjpeg`) на отдельные JPEG-кадры. */
export function createFrameParser(): (chunk: Buffer) => Buffer[] {
  let buffer: Buffer = Buffer.alloc(0);
  return (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    const frames: Buffer[] = [];
    for (;;) {
      const headerEnd = buffer.indexOf('\r\n\r\n');
      if (headerEnd < 0) break;
      const length = /content-length:\s*(\d+)/i.exec(buffer.subarray(0, headerEnd).toString('latin1'));
      if (!length) {
        // Заголовок без длины — пропускаем его и ищем следующий кадр.
        buffer = buffer.subarray(headerEnd + 4);
        continue;
      }
      const start = headerEnd + 4;
      const end = start + Number(length[1]);
      if (buffer.length < end) break;
      frames.push(Buffer.from(buffer.subarray(start, end)));
      buffer = buffer.subarray(end);
    }
    // Мусор без заголовков не копится бесконечно.
    if (buffer.length > 8 * 1024 * 1024) buffer = Buffer.alloc(0);
    return frames;
  };
}

export interface StreamProcess {
  stdout: Readable;
  kill(): void;
  onExit(listener: () => void): void;
}

export type StreamSpawner = (device: string) => StreamProcess;

/** Камера отдаёт готовый MJPEG: ffmpeg только перекладывает кадры, процессор не нагружается. */
export const spawnFfmpeg: StreamSpawner = (device) => {
  const child = spawn(
    'ffmpeg',
    ['-hide_banner', '-loglevel', 'error', '-f', 'v4l2', '-input_format', 'mjpeg',
      '-video_size', '1280x720', '-i', device, '-c:v', 'copy', '-f', 'mpjpeg', 'pipe:1'],
    {stdio: ['ignore', 'pipe', 'ignore']}
  );
  return {
    stdout: child.stdout,
    kill: () => void child.kill('SIGTERM'),
    onExit: (listener) => {
      child.once('exit', listener);
      child.once('error', listener);
    },
  };
};

export interface Viewer {
  write(chunk: Buffer | string): unknown;
  end(): unknown;
}

export interface CameraStream {
  isOn(): boolean;
  setOn(on: boolean): void;
  /** Подключает зрителя; возвращает функцию отключения. */
  attach(viewer: Viewer): () => void;
}

export const STREAM_BOUNDARY = 'frame';

export function createCameraStream(options: {
  device?: string;
  spawn?: StreamSpawner;
  /** Трансляция выключается сама: забытая вкладка не занимает камеру навсегда. */
  maxMs?: number;
  /** Не чаще одного кадра за это время: канал наружу не забивается. */
  minFrameGapMs?: number;
  now?: () => number;
}): CameraStream {
  const device = options.device ?? '/dev/video0';
  const start = options.spawn ?? spawnFfmpeg;
  const maxMs = options.maxMs ?? 5 * 60_000;
  const gap = options.minFrameGapMs ?? 200;
  const now = options.now ?? Date.now;

  const viewers = new Set<Viewer>();
  let on = false;
  let offTimer: ReturnType<typeof setTimeout> | null = null;
  let proc: StreamProcess | null = null;
  let lastFrameAt = 0;

  const stopProcess = () => {
    proc?.kill();
    proc = null;
  };

  const startProcess = () => {
    if (proc) return;
    const current = start(device);
    proc = current;
    const parse = createFrameParser();
    current.stdout.on('data', (chunk: Buffer) => {
      for (const frame of parse(chunk)) {
        if (now() - lastFrameAt < gap) continue;
        lastFrameAt = now();
        const head = `--${STREAM_BOUNDARY}\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.length}\r\n\r\n`;
        for (const viewer of viewers) {
          viewer.write(head);
          viewer.write(frame);
          viewer.write('\r\n');
        }
      }
    });
    current.onExit(() => {
      if (proc !== current) return;
      // ffmpeg завершился сам (камера занята или отключена): трансляция гаснет.
      proc = null;
      setOn(false);
    });
  };

  const setOn = (next: boolean) => {
    if (offTimer) clearTimeout(offTimer);
    offTimer = null;
    on = next;
    if (next) {
      offTimer = setTimeout(() => setOn(false), maxMs);
      offTimer.unref();
      return;
    }
    stopProcess();
    for (const viewer of viewers) viewer.end();
    viewers.clear();
  };

  return {
    isOn: () => on,
    setOn,
    attach(viewer) {
      viewers.add(viewer);
      startProcess();
      return () => {
        if (!viewers.delete(viewer)) return;
        // Последний зритель ушёл — камера освобождается, трансляция остаётся включённой.
        if (viewers.size === 0) stopProcess();
      };
    },
  };
}
