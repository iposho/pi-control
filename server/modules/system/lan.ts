import type {NetworkNeighbor, OpenPort} from '../../../src/api/client.ts';
import type {InfoRunner} from './inventory.ts';
import {isPhysical} from './resources.ts';

/** Строка `ss -H -tulnp`: кто и на каком адресе ждёт подключений. */
export interface ListeningSocket {
  protocol: 'tcp' | 'udp';
  address: string;
  port: number;
  /** Имя и номер процесса видны только для своих процессов: чужие ss без прав root не показывает. */
  process: string | null;
  pid: number | null;
}

const SS_LINE = /^(tcp|udp)\s+\S+\s+\d+\s+\d+\s+(\S+)\s+\S+(?:\s+users:\(\("([^"]*)",pid=(\d+))?/;

export function parseSs(output: string | null): ListeningSocket[] {
  const sockets: ListeningSocket[] = [];
  for (const line of (output ?? '').split('\n')) {
    const match = SS_LINE.exec(line.trim());
    if (!match) continue;
    const split = match[2].lastIndexOf(':');
    const port = Number(match[2].slice(split + 1));
    if (split < 0 || !Number.isInteger(port) || port <= 0) continue;
    sockets.push({
      protocol: match[1] as 'tcp' | 'udp',
      // «[::1]», «127.0.0.53%lo» → без скобок и без имени интерфейса.
      address: match[2].slice(0, split).replace(/%.*$/, '').replace(/^\[|\]$/g, ''),
      port,
      // В имени процесса ss отдаёт обрезанный заголовок, иногда с куском пути: берём первое слово.
      process: match[3]?.split(/\s+/)[0] || null,
      pid: match[4] ? Number(match[4]) : null,
    });
  }
  return sockets;
}

const isLoopback = (address: string) => address === '::1' || address.startsWith('127.');

/**
 * Порты, проброшенные из контейнеров, из `docker ps --format '{{.Names}}\t{{.Ports}}'`.
 * Ключ — «tcp:8443». Диапазон «8001-8004->8001-8004/tcp» раскрывается по одному порту.
 */
export function parseDockerPorts(output: string | null): Map<string, string> {
  const published = new Map<string, string>();
  for (const line of (output ?? '').split('\n')) {
    const [name, ports] = line.split('\t');
    if (!name || !ports) continue;
    for (const match of ports.matchAll(/:(\d+)(?:-(\d+))?->\d+(?:-\d+)?\/(tcp|udp)/g)) {
      const from = Number(match[1]);
      const to = Math.min(Number(match[2] ?? match[1]), from + 100);
      for (let port = from; port <= to; port++) published.set(`${match[3]}:${port}`, name.trim());
    }
  }
  return published;
}

/**
 * Один порт — одна строка: IPv4 и IPv6 одного и того же сервиса склеиваются.
 * Если порт слушают хоть на одном внешнем адресе, он считается открытым для сети.
 * Сначала открытые для сети, внутри — TCP раньше UDP и по возрастанию номера.
 */
export function buildPorts(
  sockets: ListeningSocket[],
  docker: Map<string, string>,
  names: Map<number, string> = new Map()
): OpenPort[] {
  const ports = new Map<string, OpenPort>();
  for (const socket of sockets) {
    const key = `${socket.protocol}:${socket.port}`;
    const scope = isLoopback(socket.address) ? 'local' : 'network';
    const process = (socket.pid !== null ? names.get(socket.pid) : undefined) ?? socket.process;
    const known = ports.get(key);
    if (known) {
      if (scope === 'network') known.scope = 'network';
      known.process ??= process;
    } else {
      ports.set(key, {protocol: socket.protocol, port: socket.port, scope, process, container: docker.get(key) ?? null});
    }
  }
  return [...ports.values()].sort(
    (a, b) =>
      Number(a.scope === 'local') - Number(b.scope === 'local') ||
      a.protocol.localeCompare(b.protocol) ||
      a.port - b.port
  );
}

export async function readPorts(
  run: InfoRunner,
  nameOf: (pid: number) => Promise<string | null>
): Promise<OpenPort[]> {
  const [ss, docker] = await Promise.all([
    run('ss', ['-H', '-tulnp'], 5000),
    run('docker', ['ps', '--format', '{{.Names}}\t{{.Ports}}'], 5000),
  ]);
  const sockets = parseSs(ss);
  const pids = [...new Set(sockets.flatMap((socket) => (socket.pid === null ? [] : [socket.pid])))];
  const names = new Map<number, string>();
  await Promise.all(
    pids.map(async (pid) => {
      const name = await nameOf(pid).catch(() => null);
      if (name) names.set(pid, name);
    })
  );
  return buildPorts(sockets, parseDockerPorts(docker), names);
}

/** Соседи из `ip -4 neigh show`: только настоящая сеть и только те, кто хоть раз ответил. */
export function parseNeighbors(output: string | null): {address: string; state: NetworkNeighbor['state']; mac: string | null}[] {
  const seen = new Map<string, NetworkNeighbor['state']>();
  const macs = new Map<string, string>();
  for (const line of (output ?? '').split('\n')) {
    const cols = line.trim().split(/\s+/);
    const dev = cols[cols.indexOf('dev') + 1];
    // Без lladdr (FAILED, INCOMPLETE) — это адрес, до которого сервер не достучался, а не устройство.
    if (cols.length < 4 || !/^\d{1,3}(\.\d{1,3}){3}$/.test(cols[0]) || cols[1] !== 'dev' || !dev || !isPhysical(dev) || !cols.includes('lladdr')) continue;
    const kernelState = cols[cols.length - 1];
    const state = kernelState === 'REACHABLE' || kernelState === 'PERMANENT' ? 'reachable' : 'recent';
    if (seen.get(cols[0]) !== 'reachable') seen.set(cols[0], state);
    const mac = cols[cols.indexOf('lladdr') + 1]?.toLowerCase();
    if (mac && /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(mac)) macs.set(cols[0], mac);
  }
  return [...seen].map(([address, state]) => ({address, state, mac: macs.get(address) ?? null}));
}

const addressOrder = (address: string) =>
  address.split('.').reduce((sum, part) => sum * 256 + (Number(part) || 0), 0);

/** Сколько устройств показываем и сколько имён спрашиваем: таблица соседей в домашней сети невелика. */
const MAX_NEIGHBORS = 64;

/**
 * Устройства, которые ядро уже видело в сети. Сеть не сканируется: бот для этого запускает
 * arp-scan и nmap на 10–15 секунд, а экран должен отвечать сразу. Имена спрашиваются
 * у системы (`getent hosts`) одновременно и не дольше двух секунд каждое.
 */
export async function readNeighbors(run: InfoRunner): Promise<(Omit<NetworkNeighbor, 'id' | 'label' | 'firstSeenAt' | 'isNew'> & {mac: string | null})[]> {
  const [neigh, route] = await Promise.all([
    run('ip', ['-4', 'neigh', 'show'], 5000),
    run('ip', ['route', 'show', 'default'], 5000),
  ]);
  const gateway = /default via (\S+)/.exec(route ?? '')?.[1] ?? null;
  const devices = parseNeighbors(neigh)
    .sort(
      (a, b) =>
        Number(a.state !== 'reachable') - Number(b.state !== 'reachable') ||
        addressOrder(a.address) - addressOrder(b.address)
    )
    .slice(0, MAX_NEIGHBORS);
  return Promise.all(
    devices.map(async (device) => {
      const hosts = await run('getent', ['hosts', device.address], 2000);
      const name = hosts?.trim().split(/\s+/)[1] ?? null;
      return {...device, name: name && name !== device.address ? name : null, isGateway: device.address === gateway};
    })
  );
}
