import type {WeeklyReport} from '../api/client.ts';
import {formatBytes, num, plural} from '../utils/format.ts';

const date = (day: string, withYear = false) =>
  new Date(`${day}T12:00:00`).toLocaleDateString('ru-RU', {day: 'numeric', month: 'long', ...(withYear ? {year: 'numeric'} : {})}).replace(' г.', '');

/** «Неделя с 21 по 27 декабря 2026». */
export function weekTitle(from: string, day: string): string {
  const sameMonth = from.slice(0, 7) === day.slice(0, 7);
  return `Неделя с ${sameMonth ? Number(from.slice(8)) : date(from)} по ${date(day, true)}`;
}

/** «2 ч 15 мин». */
export function downtime(minutes: number): string {
  if (minutes < 60) return `${minutes} мин`;
  const rest = minutes % 60;
  return rest === 0 ? `${Math.floor(minutes / 60)} ч` : `${Math.floor(minutes / 60)} ч ${rest} мин`;
}

export function energySentence(energy: NonNullable<WeeklyReport['energy']>): string {
  const head = `За ${energy.days} ${plural(energy.days, 'день', 'дня', 'дней')} — ${num(energy.kwh, 2)} кВт·ч, это ${num(energy.cost)} ${energy.currency}.`;
  if (energy.beforeKwh === null || energy.beforeKwh === 0) return `${head} Сравнить не с чем: за прошлую неделю данных меньше семи дней.`;
  const change = Math.round(((energy.kwh - energy.beforeKwh) / energy.beforeKwh) * 100);
  if (Math.abs(change) < 3) return `${head} Столько же, сколько неделей раньше.`;
  return `${head} Это на ${Math.abs(change)} % ${change > 0 ? 'больше' : 'меньше'}, чем неделей раньше (${num(energy.beforeKwh, 2)} кВт·ч).`;
}

export function servicesSentence(services: NonNullable<WeeklyReport['services']>): string {
  const down = services.filter((item) => item.downMinutes > 0);
  if (services.length === 0) return 'Uptime Kuma за неделю ничего не проверял.';
  if (down.length === 0) return `Все ${services.length} ${plural(services.length, 'служба отвечала', 'службы отвечали', 'служб отвечали')} всю неделю.`;
  const total = down.reduce((sum, item) => sum + item.downMinutes, 0);
  return `${down.length} из ${services.length} ${plural(down.length, 'не отвечала', 'не отвечали', 'не отвечали')}, в сумме ${downtime(total)}.`;
}

export function boardsSentence(boards: NonNullable<WeeklyReport['boards']>): string {
  const total = boards.reduce((sum, item) => sum + item.drops, 0);
  if (total === 0) return 'Ни одна плата связь не теряла.';
  const worst = boards[0];
  return `${num(total)} ${plural(total, 'обрыв', 'обрыва', 'обрывов')} связи за неделю, больше всего у «${worst.name}» — ${num(worst.drops)}.`;
}

export function diskSentence(disk: NonNullable<WeeklyReport['disk']>): string {
  const percent = Math.round((disk.usedBytes / disk.totalBytes) * 100);
  const growth = disk.growthPerDayBytes !== null && disk.growthPerDayBytes > 0 ? ` Прибавляется около ${formatBytes(disk.growthPerDayBytes)} в день.` : '';
  return `Свободно ${formatBytes(disk.freeBytes)} из ${formatBytes(disk.totalBytes)}, занято ${percent} %.${growth} ${disk.note}`;
}

/** «2 ч 15 мин», «40 мин» из секунд. */
const durationSeconds = (seconds: number): string => {
  const totalMinutes = Math.round(seconds / 60);
  if (totalMinutes < 60) return `${totalMinutes} мин`;
  const hours = Math.floor(totalMinutes / 60);
  const rest = totalMinutes % 60;
  return rest === 0 ? `${hours} ч` : `${hours} ч ${rest} мин`;
};

export function devicesSentence(devices: NonNullable<WeeklyReport['devices']>): string {
  const parts = [
    devices.tvSeconds > 0 ? `телевизор в гостиной — ${durationSeconds(devices.tvSeconds)}` : null,
    devices.secondTvSeconds > 0 ? `телевизор в спальне — ${durationSeconds(devices.secondTvSeconds)}` : null,
    devices.xboxSeconds > 0 ? `Xbox — ${durationSeconds(devices.xboxSeconds)}` : null,
    devices.kettleBoils > 0 ? `чайник кипятили ${devices.kettleBoils} ${plural(devices.kettleBoils, 'раз', 'раза', 'раз')}` : null,
    devices.lightSeconds > 0 ? `свет горел ${durationSeconds(devices.lightSeconds)}` : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') + '.' : 'Устройствами за неделю не пользовались.';
}

export function voiceSentence(voice: NonNullable<WeeklyReport['voice']>): string {
  if (voice.attempts === 0) return 'Голосовых команд за неделю не было.';
  const failed = voice.failed - voice.noText;
  const parts = [`${voice.attempts} ${plural(voice.attempts, 'обращение', 'обращения', 'обращений')}`, `${voice.successful} ${plural(voice.successful, 'удачное', 'удачных', 'удачных')}`];
  if (failed > 0) parts.push(`${failed} не ${plural(failed, 'распознано', 'распознано', 'распознано')}`);
  if (voice.noText > 0) parts.push(`${voice.noText} ${plural(voice.noText, 'осечка', 'осечки', 'осечек')} распознавания речи`);
  return parts.join(', ') + '.';
}
