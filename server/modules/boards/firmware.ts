import {execFile} from 'node:child_process';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {Board} from '../../../src/api/client.ts';
import type {JobTask} from '../../jobs.ts';
import {readEnvValue} from '../notifications/telegram.ts';

/** Куда кладётся прошивка и как плате велят её забрать. */
export interface FirmwareDeps {
  /** Кладёт файл туда, откуда платы его скачивают; возвращает адрес для платы. */
  publish(fileName: string, data: Buffer): Promise<string>;
  /** Проверяет, что файл по адресу отдаётся целиком: плата без размера обновляться отказывается. */
  sizeAt(url: string): Promise<number | null>;
  /** Отправляет плате команду. */
  command(deviceId: string, payload: unknown): Promise<void>;
  boards(): Promise<Board[]>;
  sleep?: (ms: number) => Promise<unknown>;
  /** Сколько ждать, пока плата перезапустится с новой прошивкой. */
  waitMs?: number;
  stepMs?: number;
}

/** Образ прошивки ESP32 начинается с этого байта. */
const ESP_IMAGE_MAGIC = 0xe9;
export const MAX_FIRMWARE_BYTES = 4 * 1024 * 1024;
const MIN_FIRMWARE_BYTES = 64 * 1024;

/** Почему файл не годится в прошивку; null — годится. */
export function firmwareProblem(data: Buffer): string | null {
  if (data.length < MIN_FIRMWARE_BYTES) return 'Файл слишком мал для прошивки ESP32';
  if (data.length > MAX_FIRMWARE_BYTES) return 'Файл больше 4 МБ: в раздел прошивки не поместится';
  if (data[0] !== ESP_IMAGE_MAGIC) return 'Это не образ прошивки ESP32: нужен файл .bin приложения, не загрузчик и не архив';
  return null;
}

export const isDeviceId = (id: string) => /^[a-z0-9][a-z0-9_-]{2,40}$/.test(id);

/**
 * Задача «прошить плату по сети»: выложить файл, велеть плате его забрать и дождаться,
 * что она перезапустилась. Плата сама проверяет образ и при неудаче остаётся на прежней прошивке.
 */
export function flashTask(deps: FirmwareDeps, board: Board, data: Buffer, now: () => number = Date.now): JobTask {
  const pause = deps.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const waitMs = deps.waitMs ?? 240_000;
  const stepMs = deps.stepMs ?? 10_000;
  return async (progress) => {
    progress(`${board.name}: выкладываю прошивку...`);
    const url = await deps.publish(`${board.id}_${now()}.bin`, data);
    const size = await deps.sizeAt(url);
    if (size !== data.length) throw new Error(`${board.name}: файл прошивки не отдаётся платам целиком — команду не отправлял`);
    progress(`${board.name}: отправляю плате команду обновиться...`);
    await deps.command(board.id, {action: 'ota', url});
    progress(`${board.name}: плата скачивает и записывает прошивку — это до четырёх минут...`);
    for (let waited = 0; waited < waitMs; waited += stepMs) {
      await pause(stepMs);
      const fresh = (await deps.boards().catch(() => [])).find((item) => item.id === board.id);
      if (!fresh?.online || fresh.uptimeSeconds === null) continue;
      // Перезапуск виден по счётчику работы: он начался заново.
      const restarted = board.uptimeSeconds === null || fresh.uptimeSeconds < board.uptimeSeconds;
      if (!restarted) continue;
      const before = [board.firmware, board.firmwareBuild].filter(Boolean).join(', ') || 'неизвестно';
      const after = [fresh.firmware, fresh.firmwareBuild].filter(Boolean).join(', ') || 'неизвестно';
      if (after === before) {
        throw new Error(`${board.name}: плата перезапустилась с прежней прошивкой (${before}). Она отвергла файл или в нём та же сборка`);
      }
      return `${board.name}: прошивка обновлена — было ${before}, стало ${after}`;
    }
    throw new Error(`${board.name}: за четыре минуты плата не перезапустилась. Она осталась на прежней прошивке; причину ищите в её журнале`);
  };
}

const run = (file: string, args: string[], options: {env?: NodeJS.ProcessEnv; timeout?: number} = {}) =>
  new Promise<string>((resolve, reject) => {
    execFile(file, args, {timeout: options.timeout ?? 30_000, env: options.env ?? process.env}, (error, stdout, stderr) => {
      if (error) reject(new Error((stderr || error.message).trim().split('\n').pop() ?? 'команда не выполнена'));
      else resolve(stdout);
    });
  });

/** Первый адрес сервера в домашней сети: по нему платы скачивают прошивку. */
export function lanAddress(interfaces = os.networkInterfaces()): string | null {
  for (const [name, list] of Object.entries(interfaces)) {
    if (/^(lo|docker|br-|veth)/.test(name)) continue;
    const found = list?.find((item) => item.family === 'IPv4' && !item.internal);
    if (found) return found.address;
  }
  return null;
}

export interface GatewayOptions {
  /** Файл настроек шлюза ESP32: из него берётся вход в брокер MQTT. */
  envFile: string;
  /** Адрес шлюза, видимый платам: http://<адрес сервера>:3000. */
  baseUrl: string;
  adminContainer?: string;
  brokerContainer?: string;
}

/**
 * Работа через шлюз ESP32, который стоит на этом же сервере: прошивка кладётся в его папку раздачи,
 * команда уходит через его брокер. Пароль брокера передаётся в контейнер переменной, а не в строке команды.
 */
export function gatewayDeps(options: GatewayOptions, boards: () => Promise<Board[]>, readFile: (file: string) => Promise<string>): FirmwareDeps {
  const admin = options.adminContainer ?? 'esp32-admin';
  const broker = options.brokerContainer ?? 'esp32-mosquitto';
  return {
    boards,
    async publish(fileName, data) {
      const dir = await mkdtemp(path.join(os.tmpdir(), 'pi-control-fw-'));
      const file = path.join(dir, fileName);
      try {
        await writeFile(file, data, {mode: 0o644});
        await run('docker', ['cp', file, `${admin}:/app/public/firmware/${fileName}`]);
      } finally {
        await rm(dir, {recursive: true, force: true});
      }
      return `${options.baseUrl.replace(/\/$/, '')}/api/firmware/${fileName}`;
    },
    async sizeAt(url) {
      const response = await fetch(url, {method: 'HEAD', signal: AbortSignal.timeout(8_000)}).catch(() => null);
      const length = response?.ok ? Number(response.headers.get('content-length')) : NaN;
      return Number.isFinite(length) ? length : null;
    },
    async command(deviceId, payload) {
      const text = await readFile(options.envFile);
      const user = readEnvValue(text, 'MQTT_USERNAME');
      const password = readEnvValue(text, 'MQTT_PASSWORD');
      if (!user || !password) throw new Error('в настройках шлюза нет входа в брокер MQTT');
      await run(
        'docker',
        ['exec', '-e', 'MQTT_U', '-e', 'MQTT_P', broker, 'sh', '-c', 'mosquitto_pub -h localhost -u "$MQTT_U" -P "$MQTT_P" -q 1 -t "$1" -m "$2"', 'sh', `devices/${deviceId}/command`, JSON.stringify(payload)],
        {env: {...process.env, MQTT_U: user, MQTT_P: password}, timeout: 15_000}
      );
    },
  };
}
