import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import {isIPv4} from 'node:net';
import path from 'node:path';
import express, {Router} from 'express';
import type {DeviceId, DevicesSettings, PhoneStatus, TvStatus} from '../../../src/api/client.ts';
import {getUser, requireSuperuser} from '../../auth.ts';
import {sendError} from '../../errors.ts';
import type {ServerModule} from '../types.ts';
import type {MediaReader} from './homeassistant.ts';

const TV_PORT = 8765;

interface Stored {
  /** Адрес телевизора, заданный вручную; пусто — искать в сети. */
  tvUrl: string;
  /** Адрес, найденный поиском в прошлый раз. */
  tvFound: string;
  phoneUrl: string;
  /** Свои названия устройств; нет записи — название по умолчанию. */
  names: Partial<Record<DeviceId, string>>;
  /** Устройства, убранные с экрана. */
  hidden: DeviceId[];
}

const DEVICE_IDS: readonly DeviceId[] = ['tv', 'xbox', 'secondTv', 'phone'];
const NAME_LIMIT = 40;
const isDeviceId = (value: unknown): value is DeviceId => DEVICE_IDS.includes(value as DeviceId);

/** Названия из запроса или файла: только известные устройства, непустые строки не длиннее 40 знаков. */
export function parseNames(value: unknown): Partial<Record<DeviceId, string>> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const names: Partial<Record<DeviceId, string>> = {};
  for (const [id, name] of Object.entries(value)) {
    if (!isDeviceId(id) || typeof name !== 'string') return null;
    const clean = name.trim().replace(/\s+/g, ' ');
    if (clean.length > NAME_LIMIT) return null;
    if (clean) names[id] = clean;
  }
  return names;
}

/** Список убранных устройств: только известные, без повторов. */
export function parseHidden(value: unknown): DeviceId[] | null {
  if (!Array.isArray(value) || !value.every(isDeviceId)) return null;
  return DEVICE_IDS.filter((id) => value.includes(id));
}

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim().slice(0, 80) : null);
const obj = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;

/** Адрес устройства в домашней сети: http://хост[:порт] без пути. Пустая строка допустима. */
export function isDeviceUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value === '') return true;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' && url.pathname === '/' && !url.search && !url.username && value.length <= 100;
  } catch {
    return false;
  }
}

export function toTvStatus(raw: unknown, address: string, now: Date): TvStatus {
  const data = obj(raw) ?? {};
  const tv = obj(data.tv);
  const volume = obj(data.volume);
  const xbox = obj(data.xbox);
  const memory = obj(data.memory);
  const inputs = Array.isArray(data.inputs) ? (data.inputs as unknown[]) : [];
  return {
    reachable: true,
    reason: null,
    address,
    on: tv?.on === true,
    homeScreen: tv?.home_screen_visible === true,
    model: str(tv?.model),
    android: str(tv?.android),
    volume:
      volume && num(volume.level) !== null
        ? {level: num(volume.level) ?? 0, max: num(volume.max) ?? 100, muted: volume.muted === true}
        : null,
    inputs: inputs.flatMap((item) => {
      const input = obj(item);
      const label = str(input?.label);
      return label ? [{label, type: str(input?.type) ?? '', state: str(input?.state) ?? ''}] : [];
    }),
    xbox: xbox ? {present: xbox.present === true, connected: xbox.connected === true} : null,
    memory:
      memory && num(memory.total_mb) !== null && num(memory.available_mb) !== null
        ? {totalMb: num(memory.total_mb) ?? 0, availableMb: num(memory.available_mb) ?? 0}
        : null,
    storageFreeMb: num(data.storage_free_mb),
    wifiRssi: num(obj(data.network)?.rssi),
    uptimeSeconds: num(data.uptime_s),
    checkedAt: now.toISOString(),
    source: 'launcher',
    media: null,
  };
}

/** Дополняет ответ лаунчера данными Home Assistant. */
export function withMedia(status: TvStatus, media: TvStatus['media']): TvStatus {
  if (!media) return status;
  const result: TvStatus = {...status, media};
  const tv = media.tv;
  if (!status.reachable && tv && tv.power !== 'unknown') {
    result.on = tv.power === 'on';
    result.source = 'home_assistant';
    if (tv.volume) result.volume = tv.volume;
  }
  return result;
}

export function toPhoneStatus(raw: unknown, address: string, now: Date): PhoneStatus {
  const data = obj(raw) ?? {};
  const power = obj(data.power);
  const network = obj(data.network);
  return {
    reachable: true,
    configured: true,
    address,
    battery: power
      ? {
          level: num(power.percentage) ?? num(power.level),
          status: str(power.status),
          plugged: str(power.plugged),
          temperature: num(power.temperature),
        }
      : null,
    network: network ? {ssid: str(network.ssid), linkSpeedMbps: num(network.link_speed_mbps), rssi: num(network.rssi)} : null,
    checkedAt: now.toISOString(),
  };
}

const PHONE_PORT = 8091;

/** Адрес телефона по его записи в базе. Годится только адрес домашней сети: запись мог сделать кто угодно с ключом базы. */
export function phoneUrlFromIp(ip: unknown): string | null {
  if (typeof ip !== 'string') return null;
  const value = ip.trim();
  if (!isIPv4(value) || !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(value)) return null;
  return `http://${value}:${PHONE_PORT}`;
}

/** Подсети /24 этого сервера, кроме служебных интерфейсов. */
export function localSubnets(interfaces = os.networkInterfaces()): string[] {
  const subnets = new Set<string>();
  for (const [name, addresses] of Object.entries(interfaces)) {
    if (/^(lo|docker|br-|veth|tailscale|tun|wg)/.test(name)) continue;
    for (const address of addresses ?? []) {
      if (address.family === 'IPv4' && !address.internal && address.netmask === '255.255.255.0') {
        subnets.add(address.address.split('.').slice(0, 3).join('.'));
      }
    }
  }
  return [...subnets];
}

const portOpen = (host: string, port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = net.connect({host, port});
    const done = (open: boolean) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(500, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });

/** Ищет в домашней сети устройство с открытым портом телевизора. */
async function scanForTv(): Promise<string[]> {
  const found: string[] = [];
  for (const subnet of localSubnets()) {
    const hosts = Array.from({length: 254}, (_, index) => `${subnet}.${index + 1}`);
    const open = await Promise.all(hosts.map((host) => portOpen(host, TV_PORT)));
    hosts.forEach((host, index) => open[index] && found.push(`http://${host}:${TV_PORT}`));
  }
  return found;
}

export function createDevicesModule(options: {
  filePath: string | null;
  /** Телевизоры и Xbox из Home Assistant; не задано — Home Assistant не подключён. */
  readMedia?: MediaReader;
  fetchImpl?: typeof fetch;
  scan?: () => Promise<string[]>;
  /** Адрес, который телефон сообщил о себе сам; нужен, когда вручную он не задан. */
  findPhone?: () => Promise<string | null>;
  now?: () => Date;
}): ServerModule {
  const fetchImpl = options.fetchImpl ?? fetch;
  const scan = options.scan ?? scanForTv;
  const now = options.now ?? (() => new Date());
  let stored: Stored = {tvUrl: '', tvFound: '', phoneUrl: '', names: {}, hidden: []};
  if (options.filePath) {
    try {
      const raw = JSON.parse(readFileSync(options.filePath, 'utf8')) as Partial<Stored>;
      stored = {
        tvUrl: isDeviceUrl(raw.tvUrl) ? raw.tvUrl : '',
        tvFound: isDeviceUrl(raw.tvFound) ? raw.tvFound : '',
        phoneUrl: isDeviceUrl(raw.phoneUrl) ? raw.phoneUrl : '',
        names: parseNames(raw.names) ?? {},
        hidden: parseHidden(raw.hidden) ?? [],
      };
    } catch {
      // Файла ещё нет.
    }
  }
  const save = () => {
    if (!options.filePath) return;
    try {
      mkdirSync(path.dirname(options.filePath), {recursive: true});
      writeFileSync(options.filePath, JSON.stringify(stored));
    } catch (error) {
      console.error('[devices] настройки не сохранены:', error);
    }
  };

  const getJson = async (url: string): Promise<unknown> => {
    const response = await fetchImpl(url, {headers: {accept: 'application/json'}, signal: AbortSignal.timeout(3_000)});
    if (!response.ok) throw new Error(`ответ ${response.status}`);
    return response.json();
  };
  const base = (url: string) => url.replace(/\/+$/, '');

  // Поиск опрашивает всю подсеть, поэтому не чаще раза в минуту.
  let lastScan = 0;
  /** Лаунчер телевизора — основной источник; Home Assistant дополняет его и подменяет, когда лаунчер молчит. */
  const readTv = async (): Promise<TvStatus> => {
    const [status, media] = await Promise.all([readLauncher(), options.readMedia?.() ?? null]);
    return withMedia(status, media);
  };

  const readLauncher = async (): Promise<TvStatus> => {
    for (const address of [...new Set([stored.tvUrl, stored.tvFound].filter(Boolean))]) {
      try {
        return toTvStatus(await getJson(`${base(address)}/status`), base(address), now());
      } catch {
        // Пробуем следующий адрес.
      }
    }
    if (!stored.tvUrl && now().getTime() - lastScan > 60_000) {
      lastScan = now().getTime();
      for (const address of await scan()) {
        try {
          const status = toTvStatus(await getJson(`${address}/status`), address, now());
          stored.tvFound = address;
          save();
          return status;
        } catch {
          // На этом порту не телевизор.
        }
      }
    }
    return {
      reachable: false, reason: 'no_answer', address: stored.tvUrl || stored.tvFound || null,
      on: false, homeScreen: false, model: null, android: null, volume: null, inputs: [], xbox: null,
      memory: null, storageFreeMb: null, wifiRssi: null, uptimeSeconds: null, checkedAt: now().toISOString(),
      source: 'none', media: null,
    };
  };

  /** Адрес телефона: заданный вручную, иначе тот, что телефон сообщил сам. */
  const phoneAddress = async (): Promise<string> => {
    if (stored.phoneUrl) return base(stored.phoneUrl);
    return (await options.findPhone?.().catch(() => null)) ?? '';
  };

  const readPhone = async (): Promise<PhoneStatus> => {
    const empty = {battery: null, network: null, checkedAt: now().toISOString()};
    const address = await phoneAddress();
    if (!address) return {reachable: false, configured: false, address: null, ...empty};
    try {
      return toPhoneStatus(await getJson(`${address}/api/status`), address, now());
    } catch {
      return {reachable: false, configured: true, address, ...empty};
    }
  };

  return {
    id: 'devices',
    title: 'Устройства',
    createRouter() {
      const router = Router();
      router.use(express.json({limit: '4kb'}));

      /** GET /api/v1/devices/tv — состояние телевизора */
      router.get('/tv', async (_req, res) => {
        res.json(await readTv());
      });

      /** GET /api/v1/devices/phone — состояние телефона */
      router.get('/phone', async (_req, res) => {
        res.json(await readPhone());
      });

      /** GET /api/v1/devices/phone/raw — ответ самого телефона как есть, для внешнего API */
      router.get('/phone/raw', async (_req, res) => {
        const address = await phoneAddress();
        if (!address) return sendError(res, 503, 'SERVER', 'Адрес телефона не задан в настройках');
        try {
          const raw = obj(await getJson(`${address}/api/status`)) ?? {};
          res.json(obj(raw.data) ?? raw);
        } catch {
          sendError(res, 502, 'SERVER', 'Телефон не ответил');
        }
      });

      router.get('/settings', (_req, res) => {
        const view: DevicesSettings = {
          tvUrl: stored.tvUrl,
          tvFound: stored.tvFound,
          phoneUrl: stored.phoneUrl,
          names: stored.names,
          hidden: stored.hidden,
          canEdit: getUser(res).role === 'superuser',
        };
        res.json(view);
      });

      /** PUT /api/v1/devices/settings {tvUrl?, phoneUrl?, names?, hidden?} — адреса, названия и убранные устройства */
      router.put('/settings', requireSuperuser, (req, res) => {
        const body = (req.body ?? {}) as Record<string, unknown>;
        for (const key of ['tvUrl', 'phoneUrl'] as const) {
          if (body[key] === undefined) continue;
          const value = typeof body[key] === 'string' ? (body[key] as string).trim() : body[key];
          if (!isDeviceUrl(value)) {
            return sendError(res, 400, 'BAD_REQUEST', 'Адрес устройства — вида http://192.168.1.20:8091, без пути');
          }
          stored[key] = value;
        }
        // Названия приходят частями: пустая строка возвращает название по умолчанию.
        if (body.names !== undefined) {
          const names = parseNames(body.names);
          if (!names) {
            return sendError(res, 400, 'BAD_REQUEST', `Название устройства — строка не длиннее ${NAME_LIMIT} знаков`);
          }
          const next = {...stored.names};
          for (const id of Object.keys(body.names as object) as DeviceId[]) {
            if (names[id]) next[id] = names[id];
            else delete next[id];
          }
          stored.names = next;
        }
        if (body.hidden !== undefined) {
          const hidden = parseHidden(body.hidden);
          if (!hidden) return sendError(res, 400, 'BAD_REQUEST', 'Неизвестное устройство в списке убранных');
          stored.hidden = hidden;
        }
        if (body.tvUrl !== undefined) {
          // Новый адрес отменяет найденный ранее и разрешает искать заново.
          stored.tvFound = '';
          lastScan = 0;
        }
        save();
        res.json({ok: true, message: 'Настройки устройств сохранены'});
      });

      return router;
    },
  };
}
