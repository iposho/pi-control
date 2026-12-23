import {execFile} from 'node:child_process';
import type {MediaState, MediaTrack} from '../../../src/api/client.ts';

/**
 * Запускает системную команду. `ok` — завершилась ли она успешно:
 * `systemctl is-active` для остановленного сервиса завершается с ошибкой, и это не сбой.
 * Подменяется в тестах.
 */
export type CommandRunner = (
  command: string,
  args: string[]
) => Promise<{stdout: string; ok: boolean}>;

export class MediaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MediaError';
  }
}

export const runCommand: CommandRunner = (command, args) =>
  new Promise((resolve, reject) => {
    execFile(command, args, {timeout: 10_000, maxBuffer: 4 * 1024 * 1024}, (error, stdout) => {
      // Команда не найдена или не запустилась — это сбой; ненулевой код — обычный ответ.
      if (error && typeof (error as {code?: unknown}).code !== 'number') {
        reject(new MediaError(error.message.split('\n')[0]));
        return;
      }
      resolve({stdout, ok: !error});
    });
  });

const SERVICE = 'raspotify';

// Сессия Spotify Connect закрылась: дальше в журнале музыки нет.
const STOP_MARKERS = [
  'device became inactive',
  'spirc shut down unexpectedly',
  'could not initialize spirc',
];

const LOADING = /Loading <(.*)> from <(.*)> with Spotify URI <spotify:track:[A-Za-z0-9]+>/;

/**
 * Разбирает хвост журнала librespot с конца: первая найденная отметка важнее старых.
 * Возвращает трек, если последняя отметка — загрузка трека, иначе null.
 */
export function parsePlayback(logs: string): {isPlaying: boolean; track: MediaTrack | null} {
  const lines = logs.split('\n');
  for (let index = lines.length - 1; index >= 0; index--) {
    const line = lines[index];
    const lower = line.toLowerCase();
    if (STOP_MARKERS.some((marker) => lower.includes(marker))) break;
    const match = LOADING.exec(line);
    if (match) {
      return {
        isPlaying: true,
        // Альбома и обложки в журнале нет.
        track: {title: match[1], artist: match[2] || null, album: null, coverUrl: null},
      };
    }
  }
  return {isPlaying: false, track: null};
}

/** Разбирает вывод `amixer get Master`: «[70%] [on]». */
export function parseMixer(output: string): {volume: number; muted: boolean} | null {
  const match = /\[(\d{1,3})%\].*\[(on|off)\]/.exec(output);
  if (!match) return null;
  return {volume: Math.min(100, Number(match[1])), muted: match[2] === 'off'};
}

async function readMixer(run: CommandRunner): Promise<{volume: number; muted: boolean}> {
  const result = await run('amixer', ['get', 'Master']);
  const mixer = result.ok ? parseMixer(result.stdout) : null;
  if (!mixer) throw new MediaError('Не удалось прочитать громкость');
  return mixer;
}

export async function readMediaState(run: CommandRunner): Promise<MediaState> {
  const [active, mixer] = await Promise.all([
    run('systemctl', ['is-active', SERVICE]),
    readMixer(run),
  ]);
  const isRunning = active.stdout.trim() === 'active';

  let playback: ReturnType<typeof parsePlayback> = {isPlaying: false, track: null};
  if (isRunning) {
    const journal = await run('journalctl', ['-u', SERVICE, '-n', '200', '--no-pager']);
    if (journal.ok) playback = parsePlayback(journal.stdout);
  }
  return {isRunning, ...playback, ...mixer};
}

export async function setVolume(run: CommandRunner, volume: number): Promise<number> {
  const result = await run('amixer', ['-q', 'sset', 'Master', `${volume}%`]);
  if (!result.ok) throw new MediaError('Не удалось изменить громкость');
  return (await readMixer(run)).volume;
}

export async function toggleMute(run: CommandRunner): Promise<boolean> {
  const result = await run('amixer', ['-q', 'sset', 'Master', 'toggle']);
  if (!result.ok) throw new MediaError('Не удалось переключить звук');
  return (await readMixer(run)).muted;
}
