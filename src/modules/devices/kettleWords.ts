import type {KettleState} from '../../api/client';

/** Шкала температуры: от комнатной воды до кипятка. */
export const SCALE_MIN = 20;
export const SCALE_MAX = 100;
/** Подписи ближе этого на телефоне налезают друг на друга. */
const LABEL_GAP = 14;

export const scalePosition = (temperature: number): number =>
  Math.min(100, Math.max(0, ((temperature - SCALE_MIN) / (SCALE_MAX - SCALE_MIN)) * 100));

/** Фраза-ответ: что с чайником сейчас. */
export function kettleHeadline(state: KettleState): string {
  if (!state.online) return 'Чайник не на связи';
  if (state.lifted) return 'Чайник снят с базы';
  const water = state.temperature === null ? '' : `, ${Math.round(state.temperature)}\u00a0°C`;
  switch (state.status) {
    case 'Нагрев':
      return `Чайник греется${water}`;
    case 'Кипячение':
      return `Чайник кипит${water}`;
    case 'Поддержание тепла':
      return `Чайник держит тепло${water}`;
    case 'Охлаждение':
      return `Вода остывает${water}`;
    default:
      return state.temperature === null ? 'Чайник ждёт' : `Вода в\u00a0чайнике${water}`;
  }
}

/** Отметки шкалы; у близких подпись остаётся только у кипятка. */
export function scaleMarks(warm: number, boil: number) {
  const close = Math.abs(boil - warm) < LABEL_GAP;
  return [
    ...(close ? [] : [{temperature: warm, label: 'тепло'}]),
    {temperature: boil, label: boil >= 95 ? 'кипяток' : 'нагрев'},
  ];
}
