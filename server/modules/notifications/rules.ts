import type {NotificationSettings} from '../../../src/context/AppContext.tsx';

export type EventKind = keyof NotificationSettings;

export interface PushEvent {
  kind: EventKind;
  title: string;
  body: string;
  /** Уведомления с одной меткой заменяют друг друга на устройстве. */
  tag: string;
  /** Куда ведёт нажатие; не задано — в список уведомлений. */
  url?: string;
}

/** Срез состояния сервера. null — источник не ответил, правило пропускает этот раз. */
export interface Snapshot {
  cpuTemp: number | null;
  sensors: {name: string; co2: number | null}[] | null;
  containers: {name: string; status: string}[] | null;
  /** Сколько пакетов ждёт обновления. */
  updates: number | null;
  /** Вечерняя сводка климата: есть только в час сводки, в остальное время её нет. */
  climateDigest?: {day: string; text: string} | null;
  /** Отчёт за неделю: есть только в срезе сразу после того, как он собран (воскресенье, утро). */
  weeklyReport?: {day: string; text: string} | null;
  /** Свободно на Google Drive, байт. Читается раз в час: в остальные проверки и при сбое — null. */
  driveFreeBytes?: number | null;
  /** Когда чайник в последний раз сообщил, что вода готова. */
  kettleReadyAt?: string | null;
  /** Заметное отклонение суточного расхода холодильника; null — всё обычно. */
  fridgeAnomaly?: {day: string; kind: 'high' | 'low'; kwh: number; averageKwh: number; ratio: number} | null;
}

/** Что уже известно и о чём уже сообщено — чтобы не повторяться. */
export interface RuleState {
  hotCpu: boolean;
  highCo2: string[];
  /** Контейнеры, работавшие при прошлой проверке; null — ещё не смотрели. */
  running: string[] | null;
  /** Остановленные, замеченные один раз: сообщаем, если не поднялись к следующей проверке. */
  suspects: string[];
  updatesNotified: number;
  /** День (ГГГГ-ММ-ДД по часам сервера), за который вечерняя сводка уже отправлена. */
  digestDay: string | null;
  /** Воскресенье, отчёт за неделю до которого уже отправлен. */
  weeklyDay?: string | null;
  /** О нехватке места на Google Drive уже сообщено. */
  lowDrive: boolean;
  /** Последняя готовность воды, о которой известно. */
  kettleReadyAt?: string | null;
  /** День и вид отклонения по холодильнику, о котором уже сообщено. */
  fridgeAlertKey?: string | null;
}

export const INITIAL_STATE: RuleState = {
  hotCpu: false,
  highCo2: [],
  running: null,
  suspects: [],
  updatesNotified: 0,
  digestDay: null,
  lowDrive: false,
};

// Порог срабатывания выше порога отбоя: у границы уведомления не мигают.
export const CPU_ALERT = 75;
export const CPU_CLEAR = 70;
export const CO2_ALERT = 1000;
export const CO2_CLEAR = 900;
const GIB = 1024 ** 3;
/** Порог тот же, что в скрипте резервного копирования: 2 ГБ свободного. Отбой — чуть выше. */
export const DRIVE_ALERT_BYTES = 2 * GIB;
export const DRIVE_CLEAR_BYTES = 2.5 * GIB;
/** Час вечерней сводки климата по часам сервера: в 23:00, как у бота. */
export const DIGEST_HOUR = 23;
/** О воде, готовой раньше этого, сообщать поздно. */
const KETTLE_FRESH_MS = 10 * 60_000;
/** «Вскипел» и «начал держать тепло» друг за другом — одна и та же вода. */
const KETTLE_SAME_MS = 2 * 60_000;

/** День по часам сервера: ГГГГ-ММ-ДД. */
export function localDay(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Объём в гигабайтах для текста уведомления: «1,4 ГБ». */
function gigabytes(bytes: number): string {
  // Вниз, чтобы 1,99 ГБ не превратились в «2,0 ГБ — меньше 2 ГБ».
  const value = Math.floor((bytes / GIB) * 10) / 10;
  return `${value.toFixed(1).replace('.', ',')}\u00a0ГБ`;
}

const STOPPED = new Set(['exited', 'dead']);

function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

/** Сравнивает срез с прошлым состоянием и возвращает новые события. */
export function evaluate(prev: RuleState, snap: Snapshot, now: number = Date.now()): {state: RuleState; events: PushEvent[]} {
  const state: RuleState = {...prev, highCo2: [...prev.highCo2], suspects: [...prev.suspects]};
  const events: PushEvent[] = [];

  if (snap.cpuTemp !== null) {
    if (!prev.hotCpu && snap.cpuTemp > CPU_ALERT) {
      state.hotCpu = true;
      events.push({
        kind: 'highCpuTemp',
        title: 'Процессор перегревается',
        body: `Температура ${snap.cpuTemp.toFixed(1)} °C — выше ${CPU_ALERT} °C.`,
        tag: 'cpu-temp',
      });
    } else if (prev.hotCpu && snap.cpuTemp < CPU_CLEAR) {
      state.hotCpu = false;
    }
  }

  if (snap.sensors) {
    for (const sensor of snap.sensors) {
      if (sensor.co2 === null) continue;
      const wasHigh = state.highCo2.includes(sensor.name);
      if (!wasHigh && sensor.co2 > CO2_ALERT) {
        state.highCo2.push(sensor.name);
        events.push({
          kind: 'highCo2',
          title: `Душно: ${sensor.name}`,
          body: `CO₂ ${Math.round(sensor.co2)} ppm — пора проветрить.`,
          tag: `co2-${sensor.name}`,
        });
      } else if (wasHigh && sensor.co2 < CO2_CLEAR) {
        state.highCo2 = state.highCo2.filter((name) => name !== sensor.name);
      }
    }
  }

  if (snap.containers) {
    const stoppedNow = new Set(
      snap.containers.filter((c) => STOPPED.has(c.status)).map((c) => c.name)
    );
    const wasRunning = new Set(prev.running ?? []);
    const confirmed = prev.suspects.filter((name) => stoppedNow.has(name));
    for (const name of confirmed) {
      events.push({
        kind: 'containerStopped',
        title: 'Контейнер остановился',
        body: `${name} больше не работает.`,
        tag: `container-${name}`,
      });
    }
    // Новые подозреваемые: работали в прошлый раз, сейчас остановлены.
    state.suspects = [...stoppedNow].filter((name) => wasRunning.has(name));
    state.running = snap.containers.filter((c) => c.status === 'running').map((c) => c.name);
  }

  if (snap.updates !== null) {
    if (snap.updates === 0) {
      state.updatesNotified = 0;
    } else if (snap.updates !== prev.updatesNotified) {
      state.updatesNotified = snap.updates;
      events.push({
        kind: 'systemUpdates',
        title: 'Есть обновления системы',
        body: `${snap.updates} ${plural(snap.updates, 'пакет ждёт', 'пакета ждут', 'пакетов ждут')} обновления.`,
        tag: 'system-updates',
      });
    }
  }

  // День запоминается в состоянии, а оно лежит в файле: после перезапуска сводка не уйдёт второй раз.
  if (snap.climateDigest && snap.climateDigest.day !== prev.digestDay) {
    state.digestDay = snap.climateDigest.day;
    events.push({
      kind: 'climateDigest',
      title: 'Климат за день',
      body: snap.climateDigest.text,
      tag: 'climate-digest',
      url: `/#/digest?day=${snap.climateDigest.day}`,
    });
  }

  if (snap.weeklyReport && snap.weeklyReport.day !== prev.weeklyDay) {
    state.weeklyDay = snap.weeklyReport.day;
    events.push({
      kind: 'weeklyReport',
      title: 'Итоги недели',
      body: snap.weeklyReport.text,
      tag: 'weekly-report',
      url: `/#/weekly?day=${snap.weeklyReport.day}`,
    });
  }

  const driveFree = snap.driveFreeBytes ?? null;
  if (driveFree !== null) {
    if (!prev.lowDrive && driveFree < DRIVE_ALERT_BYTES) {
      state.lowDrive = true;
      events.push({
        // Отдельного выключателя нет: о месте раньше сообщал скрипт копирования, это тот же вид.
        kind: 'scripts',
        title: 'На Google Drive мало места',
        body: `Свободно ${gigabytes(driveFree)} — меньше ${DRIVE_ALERT_BYTES / GIB}\u00a0ГБ. Резервная копия может не выгрузиться.`,
        tag: 'drive-space',
      });
    } else if (prev.lowDrive && driveFree > DRIVE_CLEAR_BYTES) {
      state.lowDrive = false;
    }
  }

  if (snap.kettleReadyAt && snap.kettleReadyAt !== prev.kettleReadyAt) {
    state.kettleReadyAt = snap.kettleReadyAt;
    const at = Date.parse(snap.kettleReadyAt);
    const repeat = prev.kettleReadyAt ? at - Date.parse(prev.kettleReadyAt) < KETTLE_SAME_MS : false;
    if (!repeat && now - at < KETTLE_FRESH_MS) {
      events.push({kind: 'kettleReady', title: 'Вода готова', body: 'Чайник нагрелся.', tag: 'kettle-ready', url: '/#/devices'});
    }
  }

  if (snap.fridgeAnomaly) {
    const anomaly = snap.fridgeAnomaly;
    const key = `${anomaly.day}:${anomaly.kind}`;
    if (prev.fridgeAlertKey !== key) {
      state.fridgeAlertKey = key;
      const more = anomaly.kind === 'high';
      events.push({
        kind: 'fridgeAnomaly',
        title: more ? 'Холодильник: вырос расход' : 'Холодильник: упал расход',
        body: `${anomaly.day}: ${anomaly.kwh.toFixed(2).replace('.', ',')} кВт·ч против обычных ${anomaly.averageKwh.toFixed(2).replace('.', ',')} кВт·ч в сутки (${more ? 'больше' : 'меньше'} в ${anomaly.ratio.toFixed(1).replace('.', ',')} раза). Проверьте холодильник.`,
        tag: 'fridge-anomaly',
        url: '/#/energy',
      });
    }
  }

  return {state, events};
}

/** Разбирает итоговую строку `apt-get -s upgrade`. */
export function parseUpgradable(output: string): number | null {
  const match = /^(\d+) upgraded,/m.exec(output);
  return match ? Number(match[1]) : null;
}
