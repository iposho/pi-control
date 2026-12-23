import {execFile} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {readSensors} from '../climate/sensors.ts';
import type {RowReader} from '../climate/sensors.ts';
import {buildContainers, runDocker} from '../docker/containers.ts';
import {parseUpgradable} from './rules.ts';
import type {Snapshot} from './rules.ts';

async function quiet<T>(read: () => Promise<T>): Promise<T | null> {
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

/** Собирает срез состояния сервера для правил уведомлений. */
export function createSnapshotReader(readRows: RowReader): () => Promise<Snapshot> {
  let updatesCheckedAt = 0;
  return async () => {
    const checkUpdates = Date.now() - updatesCheckedAt >= UPDATES_EVERY_MS;
    if (checkUpdates) updatesCheckedAt = Date.now();
    const [cpuTemp, sensors, containers, updates] = await Promise.all([
      quiet(readCpuTemp),
      quiet(() => readSensors(readRows)),
      quiet(async () =>
        buildContainers((await runDocker(['ps', '--all', '--format', '{{json .}}'])).stdout, null)
      ),
      checkUpdates ? countUpgradable() : Promise.resolve(null),
    ]);
    return {
      cpuTemp,
      sensors: sensors?.map((sensor) => ({name: sensor.name, co2: sensor.co2})) ?? null,
      containers: containers?.map((c) => ({name: c.name, status: c.status})) ?? null,
      updates,
    };
  };
}
