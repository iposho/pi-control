import type {NotificationSettings} from '../../../src/context/AppContext.tsx';

export type EventKind = keyof NotificationSettings;

export interface PushEvent {
  kind: EventKind;
  title: string;
  body: string;
  /** Уведомления с одной меткой заменяют друг друга на устройстве. */
  tag: string;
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
}

export const INITIAL_STATE: RuleState = {
  hotCpu: false,
  highCo2: [],
  running: null,
  suspects: [],
  updatesNotified: 0,
  digestDay: null,
};

// Порог срабатывания выше порога отбоя: у границы уведомления не мигают.
export const CPU_ALERT = 75;
export const CPU_CLEAR = 70;
export const CO2_ALERT = 1000;
export const CO2_CLEAR = 900;
/** Час вечерней сводки климата по часам сервера: в 23:00, как у бота. */
export const DIGEST_HOUR = 23;

/** День по часам сервера: ГГГГ-ММ-ДД. */
export function localDay(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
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
export function evaluate(prev: RuleState, snap: Snapshot): {state: RuleState; events: PushEvent[]} {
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
    });
  }

  return {state, events};
}

/** Разбирает итоговую строку `apt-get -s upgrade`. */
export function parseUpgradable(output: string): number | null {
  const match = /^(\d+) upgraded,/m.exec(output);
  return match ? Number(match[1]) : null;
}
