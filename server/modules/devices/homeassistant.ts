import {readFileSync} from 'node:fs';
import type {MediaDevices, MediaPlayer} from '../../../src/api/client.ts';
import {readEnvValue} from '../notifications/telegram.ts';

export interface HomeAssistantConfig {
  url: string;
  token: string;
  entities: {tv: string; xbox: string; secondTv: string};
}

/**
 * Настройки Home Assistant: из .env приложения (HA_URL, HA_TOKEN, HA_TV_ENTITY, HA_XBOX_ENTITY,
 * HA_SECOND_TV_ENTITY) либо из файла настроек бота (HA_ENV_FILE). null — не настроен.
 */
export function readHomeAssistantConfig(
  env: Record<string, string | undefined>,
  readFile: (file: string) => string = (file) => readFileSync(file, 'utf8')
): HomeAssistantConfig | null {
  let fileText = '';
  const file = env.HA_ENV_FILE?.trim();
  if (file) {
    try {
      fileText = readFile(file);
    } catch {
      console.error('[devices] файл настроек Home Assistant не прочитан:', file);
    }
  }
  const pick = (key: string) => env[key]?.trim() || readEnvValue(fileText, key);
  const token = pick('HA_TOKEN');
  const entities = {tv: pick('HA_TV_ENTITY'), xbox: pick('HA_XBOX_ENTITY'), secondTv: pick('HA_SECOND_TV_ENTITY')};
  const valid = (id: string) => id === '' || /^[a-z_]+\.[a-z0-9_]+$/.test(id);
  if (!token || !Object.values(entities).some(Boolean) || !Object.values(entities).every(valid)) return null;
  let url: URL;
  try {
    url = new URL(pick('HA_URL') || 'http://127.0.0.1:8123');
  } catch {
    return null;
  }
  return {url: url.origin, token, entities};
}

type Raw = {entity_id?: unknown; state?: unknown; last_changed?: unknown; attributes?: Record<string, unknown>};

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.replace(/\u00a0/g, ' ').trim().slice(0, 120) : null;
const OFF = new Set(['off', 'standby']);
const UNKNOWN = new Set(['unavailable', 'unknown', '']);

/** Состояние media_player из Home Assistant в коротком виде. */
export function toMediaPlayer(raw: Raw): MediaPlayer {
  const attributes = raw.attributes ?? {};
  const state = typeof raw.state === 'string' ? raw.state : '';
  const level = attributes.volume_level;
  return {
    name: text(attributes.friendly_name) ?? String(raw.entity_id ?? ''),
    power: UNKNOWN.has(state) ? 'unknown' : OFF.has(state) ? 'off' : 'on',
    state: state || 'unknown',
    title: text(attributes.media_title),
    app: text(attributes.app_name),
    artist: text(attributes.media_artist) ?? text(attributes.media_series_title),
    source: text(attributes.source),
    changedAt: text(raw.last_changed),
    volume:
      typeof level === 'number'
        ? {level: Math.round(level * 100), max: 100, muted: attributes.is_volume_muted === true}
        : null,
  };
}

const number = (raw: Raw | undefined): number | null => {
  const value = Number(raw?.state);
  return raw && typeof raw.state === 'string' && raw.state.trim() !== '' && Number.isFinite(value) ? value : null;
};

/** Собирает телевизоры и Xbox из полного списка состояний Home Assistant. */
export function toMediaDevices(states: Raw[], entities: HomeAssistantConfig['entities']): MediaDevices {
  const byId = new Map(states.map((item) => [String(item.entity_id), item]));
  const player = (id: string) => {
    if (!id) return null;
    const raw = byId.get(id);
    return raw ? toMediaPlayer(raw) : {...toMediaPlayer({entity_id: id}), state: 'not_found'};
  };
  // Датчики самой приставки названы по её имени: sensor.<xbox>_free_space_…
  const xboxName = entities.xbox.split('.')[1] ?? '';
  const sensor = (pattern: RegExp) => states.find((item) => pattern.test(String(item.entity_id)));
  const nowPlaying = sensor(/^sensor\..*_now_playing$/);
  const playing = text(nowPlaying?.state);
  const free = xboxName ? number(sensor(new RegExp(`^sensor\\.${xboxName}_free_space`))) : null;
  const total = xboxName ? number(sensor(new RegExp(`^sensor\\.${xboxName}_total_space`))) : null;
  return {
    error: null,
    tv: player(entities.tv),
    secondTv: player(entities.secondTv),
    xbox: player(entities.xbox),
    xboxInfo: entities.xbox
      ? {
          nowPlaying: playing && !UNKNOWN.has(playing) ? playing : null,
          gamerscore: number(sensor(/^sensor\..*_gamerscore$/)),
          freeGb: free,
          totalGb: total,
        }
      : null,
  };
}

export type MediaReader = () => Promise<MediaDevices | null>;

/** Читает Home Assistant; ответ держится 15 секунд, сбой не бросается, а возвращается полем error. */
export function createMediaReader(
  config: HomeAssistantConfig | null,
  fetchImpl: typeof fetch = fetch,
  now: () => number = Date.now
): MediaReader {
  let cache: {at: number; value: MediaDevices} | null = null;
  return async () => {
    if (!config) return null;
    if (cache && now() - cache.at < 15_000) return cache.value;
    let value: MediaDevices;
    try {
      const response = await fetchImpl(`${config.url}/api/states`, {
        headers: {authorization: `Bearer ${config.token}`, accept: 'application/json'},
        signal: AbortSignal.timeout(4_000),
      });
      if (!response.ok) throw new Error(response.status === 401 ? 'unauthorized' : 'no_answer');
      const body: unknown = await response.json();
      value = toMediaDevices(Array.isArray(body) ? (body as Raw[]) : [], config.entities);
    } catch (error) {
      const unauthorized = error instanceof Error && error.message === 'unauthorized';
      value = {error: unauthorized ? 'unauthorized' : 'no_answer', tv: null, secondTv: null, xbox: null, xboxInfo: null};
    }
    cache = {at: now(), value};
    return value;
  };
}
