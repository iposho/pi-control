import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import type {NetworkNeighbor, SpeedResult, SpeedState} from '../../../src/api/client.ts';

function load<T>(filePath: string | null, fallback: T): T {
  if (!filePath) return fallback;
  try {
    return JSON.parse(readFileSync(filePath, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

function save(filePath: string | null, value: unknown): void {
  if (!filePath) return;
  try {
    mkdirSync(path.dirname(filePath), {recursive: true});
    writeFileSync(filePath, JSON.stringify(value), {mode: 0o600});
  } catch (error) {
    console.error('[system] не удалось сохранить файл сети:', error);
  }
}

/* ---------- Знакомые устройства ---------- */

interface KnownDevice {
  firstSeenAt: string;
  lastSeenAt: string;
  address: string;
  label: string | null;
}

/** Сколько устройство считается новым, если ему не дали имя. */
export const NEW_FOR_MS = 3 * 24 * 3600_000;

export type SeenNeighbor = Omit<NetworkNeighbor, 'id' | 'label' | 'firstSeenAt' | 'isNew'> & {mac: string | null};

/** Метка устройства для приложения: по ней его можно переименовать, а аппаратный адрес из неё не восстановить. */
export const deviceId = (mac: string) => createHash('sha256').update(mac).digest('hex').slice(0, 12);
export const isDeviceId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{12}$/.test(value);

export interface DeviceRegistry {
  /** Запоминает увиденные устройства и дополняет их тем, что о них известно. */
  observe(seen: SeenNeighbor[], now?: Date): NetworkNeighbor[];
  /** Даёт устройству имя; пустое — убирает. false — такого устройства не видели. */
  rename(id: string, label: string): boolean;
}

export function createDeviceRegistry(filePath: string | null): DeviceRegistry {
  const stored = load<{startedAt?: string; devices?: Record<string, KnownDevice>}>(filePath, {});
  const devices = stored.devices ?? {};
  let startedAt = stored.startedAt ?? null;
  const persist = () => save(filePath, {startedAt, devices});

  return {
    observe(seen, now = new Date()) {
      const at = now.toISOString();
      // В первый день учёта «новым» было бы всё подряд: считаем новыми только тех, кто пришёл позже.
      const firstRun = startedAt === null;
      if (firstRun) startedAt = at;
      let changed = firstRun;
      const result = seen.map(({mac, ...device}): NetworkNeighbor => {
        if (!mac) return {...device, id: null, label: null, firstSeenAt: null, isNew: false};
        const known = devices[mac];
        if (!known) {
          devices[mac] = {firstSeenAt: firstRun ? (startedAt as string) : at, lastSeenAt: at, address: device.address, label: null};
          changed = true;
        } else if (known.address !== device.address || now.getTime() - Date.parse(known.lastSeenAt) > 10 * 60_000) {
          known.address = device.address;
          known.lastSeenAt = at;
          changed = true;
        }
        const entry = devices[mac];
        const isNew =
          entry.label === null &&
          entry.firstSeenAt !== startedAt &&
          now.getTime() - Date.parse(entry.firstSeenAt) < NEW_FOR_MS;
        return {...device, id: deviceId(mac), label: entry.label, firstSeenAt: entry.firstSeenAt, isNew};
      });
      if (changed) persist();
      return result;
    },
    rename(id, label) {
      const known = Object.entries(devices).find(([mac]) => deviceId(mac) === id)?.[1];
      if (!known) return false;
      known.label = label.trim().slice(0, 40) || null;
      persist();
      return true;
    },
  };
}

/* ---------- Скорость интернета ---------- */

/** Разбирает вывод `speedtest-cli --json`; null — замер не получился. */
export function parseSpeedtest(output: string | null, at: string): SpeedResult | null {
  try {
    const data = JSON.parse(output ?? '') as {download?: unknown; upload?: unknown; ping?: unknown; server?: {sponsor?: unknown; name?: unknown}};
    const mbit = (value: unknown) => (typeof value === 'number' && value > 0 ? Math.round(value / 100_000) / 10 : null);
    const downloadMbit = mbit(data.download);
    if (downloadMbit === null) return null;
    const place = [data.server?.sponsor, data.server?.name].filter((part): part is string => typeof part === 'string' && part !== '');
    return {
      at,
      downloadMbit,
      uploadMbit: mbit(data.upload),
      pingMs: typeof data.ping === 'number' ? Math.round(data.ping) : null,
      server: place.length > 0 ? place.join(', ') : null,
    };
  } catch {
    return null;
  }
}

export type SpeedRunner = () => Promise<string | null>;

const realSpeedtest: SpeedRunner = () =>
  new Promise((resolve) => {
    execFile('speedtest-cli', ['--json', '--secure'], {timeout: 120_000}, (error, out) => resolve(error ? null : out));
  });

/** Замеры по расписанию: раз в столько часов. */
export const SPEED_EVERY_HOURS = 6;
const KEEP_RESULTS = 240;

export interface SpeedMonitor {
  state(): SpeedState;
  /** Запускает замер. false — он уже идёт. */
  run(): boolean;
  setEnabled(enabled: boolean): void;
  stop(): void;
}

export function createSpeedMonitor(options: {
  filePath: string | null;
  runner?: SpeedRunner;
  now?: () => Date;
  /** Занят ли сервер долгой задачей: замер ей помешает, а она — замеру. */
  busy?: () => boolean;
}): SpeedMonitor {
  const runner = options.runner ?? realSpeedtest;
  const now = options.now ?? (() => new Date());
  const stored = load<{enabled?: boolean; results?: SpeedResult[]; lastError?: string | null}>(options.filePath, {});
  // По умолчанию мерим: историю ради этого и заводили. Выключается в приложении.
  let enabled = stored.enabled ?? true;
  let results = Array.isArray(stored.results) ? stored.results : [];
  let lastError: string | null = stored.lastError ?? null;
  let running: Promise<void> | null = null;
  const persist = () => save(options.filePath, {enabled, results, lastError});

  const measure = () => {
    if (running) return false;
    running = runner()
      .then((output) => {
        const result = parseSpeedtest(output, now().toISOString());
        if (result) {
          results = [result, ...results].slice(0, KEEP_RESULTS);
          lastError = null;
        } else {
          lastError = 'Замер не получился: speedtest-cli не ответил или интернета нет.';
        }
      })
      .catch(() => {
        lastError = 'Замер не получился.';
      })
      .finally(() => {
        running = null;
        persist();
      });
    return true;
  };

  /** Пора ли мерить: расписание включено и с прошлого замера прошло достаточно. */
  const due = () => {
    if (!enabled || running || options.busy?.()) return false;
    const last = results[0] ? Date.parse(results[0].at) : 0;
    return now().getTime() - last >= SPEED_EVERY_HOURS * 3600_000;
  };

  // Без файла (тесты) расписание не заводим.
  const timer = options.filePath
    ? setInterval(() => {
        if (due()) measure();
      }, 10 * 60_000)
    : null;
  timer?.unref();

  return {
    state: () => ({enabled, everyHours: SPEED_EVERY_HOURS, running: running !== null, lastError, results: [...results]}),
    run: measure,
    setEnabled(value) {
      enabled = value;
      persist();
    },
    stop() {
      if (timer) clearInterval(timer);
    },
  };
}
