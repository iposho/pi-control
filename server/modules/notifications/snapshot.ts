import {execFile} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {readClimateDigest} from '../climate/digest.ts';
import {readSensors} from '../climate/sensors.ts';
import type {RowReader} from '../climate/sensors.ts';
import {buildContainers, runDocker} from '../docker/containers.ts';
import {DIGEST_HOUR, localDay, parseUpgradable} from './rules.ts';
import type {Snapshot} from './rules.ts';

async function quiet<T>(read: () => T | Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch {
    return null;
  }
}

async function readCpuTemp(): Promise<number | null> {
  const raw = Number((await readFile('/sys/class/thermal/thermal_zone0/temp', 'utf8')).trim());
  return Number.isFinite(raw) ? raw / 1000 : null;
}

function countUpgradable(): Promise<number | null> {
  return new Promise((resolve) => {
    // Имитация обновления: ничего не устанавливает и не требует прав.
    execFile('apt-get', ['-s', 'upgrade'], {timeout: 60_000, env: {...process.env, LC_ALL: 'C'}}, (error, stdout) =>
      resolve(error ? null : parseUpgradable(stdout))
    );
  });
}

const UPDATES_EVERY_MS = 6 * 60 * 60 * 1000;
/** rclone отвечает секунды, а место на диске меняется раз в сутки — спрашиваем раз в час. */
export const DRIVE_EVERY_MS = 60 * 60 * 1000;

/**
 * Свободное место на Google Drive для среза: настоящий запрос — не чаще раза в час,
 * в остальные проверки null, и правило их пропускает. Сбой чтения — тоже null, а не тревога.
 */
export function createDriveFreeReader(
  read: () => Promise<number | null>,
  now: () => number = Date.now
): () => Promise<number | null> {
  let checkedAt: number | null = null;
  return async () => {
    const time = now();
    if (checkedAt !== null && time - checkedAt < DRIVE_EVERY_MS) return null;
    checkedAt = time;
    return read();
  };
}

/**
 * Вечерняя сводка климата для среза. Собирается один раз за вечер, с 23:00 до полуночи:
 * если сервер в 23:00 не работал, она уйдёт, когда он поднимется, а наутро уже не нужна.
 * База не ответила — ошибка уходит наверх, и через минуту будет новая попытка.
 */
export function createDigestReader(
  readRows: RowReader,
  now: () => Date = () => new Date()
): () => Promise<Snapshot['climateDigest']> {
  let digest: {day: string; text: string} | null = null;
  return async () => {
    const time = now();
    if (time.getHours() !== DIGEST_HOUR) return null;
    const day = localDay(time);
    if (digest?.day !== day) {
      const text = await readClimateDigest(readRows, time);
      if (text === null) return null;
      digest = {day, text};
    }
    return digest;
  };
}

/** Собирает срез состояния сервера для правил уведомлений. */
export function createSnapshotReader(
  readRows: RowReader,
  options: {
    /** Свободно на Google Drive, байт. Не задано — место не проверяется (тесты, копии не настроены). */
    readDriveFree?: () => Promise<number | null>;
    /** Недельный отчёт: возвращает его, когда пришло время и он собран. */
    readWeekly?: () => Promise<Snapshot['weeklyReport']>;
    /** Когда чайник сообщил о готовой воде. Не задано — Home Assistant не подключён. */
    readKettle?: () => Promise<string | null>;
    /** Заметное отклонение суточного расхода холодильника; null — всё обычно. */
    readFridgeAnomaly?: () => Snapshot['fridgeAnomaly'];
  } = {}
): () => Promise<Snapshot> {
  let updatesCheckedAt = 0;
  const readDigest = createDigestReader(readRows);
  const readDriveFree = options.readDriveFree ? createDriveFreeReader(options.readDriveFree) : null;
  return async () => {
    const checkUpdates = Date.now() - updatesCheckedAt >= UPDATES_EVERY_MS;
    if (checkUpdates) updatesCheckedAt = Date.now();
    const [cpuTemp, sensors, containers, updates, climateDigest, driveFreeBytes, weeklyReport, kettleReadyAt, fridgeAnomaly] = await Promise.all([
      quiet(readCpuTemp),
      quiet(() => readSensors(readRows)),
      quiet(async () =>
        buildContainers((await runDocker(['ps', '--all', '--format', '{{json .}}'])).stdout, null)
      ),
      checkUpdates ? countUpgradable() : Promise.resolve(null),
      quiet(readDigest),
      readDriveFree ? quiet(readDriveFree) : Promise.resolve(null),
      options.readWeekly ? quiet(options.readWeekly) : Promise.resolve(null),
      options.readKettle ? quiet(options.readKettle) : Promise.resolve(null),
      options.readFridgeAnomaly ? quiet(options.readFridgeAnomaly) : Promise.resolve(null),
    ]);
    return {
      cpuTemp,
      sensors: sensors?.map((sensor) => ({name: sensor.name, co2: sensor.co2})) ?? null,
      containers: containers?.map((c) => ({name: c.name, status: c.status})) ?? null,
      updates,
      climateDigest,
      driveFreeBytes,
      weeklyReport,
      kettleReadyAt,
      fridgeAnomaly,
    };
  };
}
