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

const LOADING = /Loading <(.*)> from <(.*)> with Spotify URI <spotify:track:([A-Za-z0-9]+)>/;

/**
 * Разбирает хвост журнала librespot с конца: первая найденная отметка важнее старых.
 * Возвращает трек, если последняя отметка — загрузка трека, иначе null.
 */
export function parsePlayback(logs: string): {
  isPlaying: boolean;
  track: MediaTrack | null;
  trackId?: string;
} {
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
        trackId: match[3],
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

/** Ищет обложку трека по его номеру в Spotify; null — не нашлась. */
export type CoverFinder = (trackId: string) => Promise<string | null>;

/**
 * Обложка через открытый адрес Spotify (oEmbed): ключ не нужен, наружу уходит
 * только номер трека. Ответы запоминаются, чтобы не спрашивать на каждый опрос.
 */
export function createSpotifyCoverFinder(doFetch: typeof fetch = fetch): CoverFinder {
  const known = new Map<string, string | null>();
  return async (trackId) => {
    if (known.has(trackId)) return known.get(trackId) ?? null;
    let cover: string | null = null;
    try {
      const response = await doFetch(
        `https://open.spotify.com/oembed?url=spotify:track:${encodeURIComponent(trackId)}`,
        {signal: AbortSignal.timeout(5_000)}
      );
      if (response.ok) {
        const url = ((await response.json()) as {thumbnail_url?: unknown}).thumbnail_url;
        // В приложение попадает только картинка с серверов Spotify.
        if (typeof url === 'string' && /^https:\/\/[a-z0-9.-]+\.(scdn\.co|spotifycdn\.com)\//.test(url)) {
          cover = url;
        }
      }
    } catch {
      return null; // Сеть подвела — в следующий раз спросим снова.
    }
    if (known.size > 200) known.clear();
    known.set(trackId, cover);
    return cover;
  };
}

export async function readMediaState(
  run: CommandRunner,
  findCover?: CoverFinder,
  findTrack?: (trackId: string) => Promise<{album: string | null; coverUrl: string | null} | null>
): Promise<MediaState> {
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
  const {trackId, ...rest} = playback;
  if (rest.track && trackId) {
    // С ключом Spotify известны и альбом, и обложка; без него — только обложка.
    const info = (await findTrack?.(trackId)) ?? null;
    rest.track = {
      ...rest.track,
      album: info?.album ?? null,
      coverUrl: info?.coverUrl ?? (findCover ? await findCover(trackId) : null),
    };
  }
  return {isRunning, ...rest, ...mixer};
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
