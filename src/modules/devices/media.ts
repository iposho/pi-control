import type {MediaPlayer, TvStatus} from '../../api/client';

const STATE_WORDS: Record<string, string> = {
  playing: 'играет',
  paused: 'на паузе',
  idle: 'включён, ничего не играет',
  buffering: 'загружается',
  on: 'включён',
  off: 'выключен',
  standby: 'спит',
};

/** Состояние устройства одним словом; незнакомое состояние Home Assistant показываем как есть. */
export function playerState(player: MediaPlayer): string {
  if (player.power === 'unknown') return player.state === 'not_found' ? 'не найден в Home Assistant' : 'неизвестно';
  return STATE_WORDS[player.state] ?? player.state;
}

/** Что сейчас на экране: «Название — исполнитель», приложение или вход. null — ничего не известно. */
export function nowPlaying(player: MediaPlayer | null | undefined): string | null {
  if (!player || player.power !== 'on') return null;
  if (player.title) {
    const title = player.artist && player.artist !== player.title ? `${player.title} — ${player.artist}` : player.title;
    return player.app && player.app !== player.title ? `${title} · ${player.app}` : title;
  }
  return player.app ?? player.source;
}

export interface DeviceLine {
  /** Короткое состояние с заглавной буквы: «Включён». */
  value: string;
  /** Подробность: что играет, звук, откуда известно. */
  note?: string;
}

const volumeNote = (volume: TvStatus['volume']) =>
  volume ? (volume.muted ? 'без звука' : `звук ${volume.level} из ${volume.max}`) : undefined;

/** Телевизор: включён ли и что на нём. Лаунчер молчит — отвечает Home Assistant. */
export function tvLine(tv: TvStatus | null): DeviceLine {
  if (!tv) return {value: '—'};
  if (!tv.reachable && tv.source !== 'home_assistant') return {value: 'Не отвечает'};
  if (!tv.on) return {value: 'Выключен'};
  return {value: 'Включён', note: nowPlaying(tv.media?.tv) ?? volumeNote(tv.volume)};
}

/** Xbox: включён ли и во что играют. Без Home Assistant — только со слов телевизора. */
export function xboxLine(tv: TvStatus | null): DeviceLine {
  const xbox = tv?.media?.xbox;
  if (xbox && xbox.power !== 'unknown') {
    if (xbox.power === 'off') return {value: 'Выключен'};
    const game = tv?.media?.xboxInfo?.nowPlaying ?? nowPlaying(xbox);
    return {value: 'Включён', note: game ?? undefined};
  }
  if (!tv || !tv.reachable || !tv.xbox) return {value: 'Неизвестно', note: 'со слов телевизора'};
  const value = tv.xbox.connected ? 'Подключён' : tv.xbox.present ? 'Виден, не подключён' : 'Не виден';
  return {value, note: 'со слов телевизора'};
}

/** Второй телевизор, если он заведён в Home Assistant. */
export function secondTvLine(tv: TvStatus | null): DeviceLine | null {
  const second = tv?.media?.secondTv;
  if (!second) return null;
  if (second.power === 'unknown') return {value: 'Неизвестно'};
  if (second.power === 'off') return {value: 'Выключен'};
  return {value: 'Включён', note: nowPlaying(second) ?? volumeNote(second.volume)};
}
