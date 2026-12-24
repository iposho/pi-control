import {readFile} from 'node:fs/promises';
import os from 'node:os';
import type {DiskInfo, NetworkInfo} from '../../../src/api/client.ts';
import type {InfoRunner} from './inventory.ts';

const GB = 1024 ** 3;
const gb = (bytes: number) => Number((bytes / GB).toFixed(bytes < GB ? 2 : 1));

/** Разделы из `df -B1 --output=source,fstype,size,used,avail,target`. */
export function parseDf(output: string | null): DiskInfo['volumes'] {
  return (output ?? '')
    .split('\n')
    .slice(1)
    .map((line) => line.trim().split(/\s+/))
    .filter((cols) => cols.length >= 6 && Number(cols[2]) > 0)
    .map(([device, type, size, used, avail, ...mount]) => ({
      device,
      type,
      mount: mount.join(' '),
      totalGb: gb(Number(size)),
      usedGb: gb(Number(used)),
      freeGb: gb(Number(avail)),
      percent: Math.round((Number(used) / (Number(used) + Number(avail))) * 100),
    }));
}

const DOCKER_TITLES: Record<string, string> = {
  Images: 'Образы',
  Containers: 'Контейнеры',
  'Local Volumes': 'Тома',
  'Build Cache': 'Кэш сборки',
};

/** Строки `docker system df --format '{{json .}}'`. */
export function parseDockerDf(output: string | null): DiskInfo['docker'] {
  const rows: DiskInfo['docker'] = [];
  for (const line of (output ?? '').split('\n')) {
    try {
      const row = JSON.parse(line) as Record<string, string>;
      if (!DOCKER_TITLES[row.Type]) continue;
      rows.push({
        title: DOCKER_TITLES[row.Type],
        size: row.Size,
        // «1.481GB (73%)» → «1.481GB»: сколько можно освободить очисткой.
        reclaimable: (row.Reclaimable ?? '').split(' ')[0] || '0B',
      });
    } catch {
      // Пустые и нечитаемые строки пропускаются.
    }
  }
  return rows;
}

export async function readDisks(run: InfoRunner): Promise<DiskInfo> {
  const [df, docker] = await Promise.all([
    run('df', ['-B1', '--output=source,fstype,size,used,avail,target', '-x', 'tmpfs', '-x', 'devtmpfs', '-x', 'overlay', '-x', 'squashfs', '-x', 'efivarfs']),
    run('docker', ['system', 'df', '--format', '{{json .}}']),
  ]);
  return {volumes: parseDf(df), docker: parseDockerDf(docker)};
}

/** Время одного ответа из вывода `ping -c 1`, мс. */
export function parsePing(output: string | null): number | null {
  const match = /time=([\d.]+) ms/.exec(output ?? '');
  return match ? Number(Number(match[1]).toFixed(1)) : null;
}

/** Уровень сигнала Wi-Fi из /proc/net/wireless, дБм. */
export function parseWifiSignal(content: string | null, name: string): number | null {
  const line = (content ?? '').split('\n').find((item) => item.trim().startsWith(`${name}:`));
  const level = line?.trim().split(/\s+/)[3];
  const value = level ? Number(level.replace('.', '')) : NaN;
  return Number.isFinite(value) && value < 0 ? value : null;
}

// Мосты Docker и виртуальные пары контейнеров человеку не интересны.
export const isPhysical = (name: string) => !/^(lo|veth|br-|docker)/.test(name);

async function counter(name: string, kind: 'rx_bytes' | 'tx_bytes'): Promise<number | null> {
  try {
    return Number((await readFile(`/sys/class/net/${name}/statistics/${kind}`, 'utf8')).trim());
  } catch {
    return null;
  }
}

export function createNetworkReader(run: InfoRunner, now: () => number = Date.now) {
  // Скорость — разница счётчиков между двумя запросами.
  const previous = new Map<string, {at: number; rx: number; tx: number}>();

  return async (): Promise<NetworkInfo> => {
    const [route, wireless, internet] = await Promise.all([
      run('ip', ['route', 'show', 'default']),
      readFile('/proc/net/wireless', 'utf8').catch(() => null),
      run('ping', ['-c', '1', '-W', '2', '1.1.1.1']),
    ]);
    const gateway = /default via (\S+) dev (\S+)/.exec(route ?? '');
    const gatewayPing = gateway ? await run('ping', ['-c', '1', '-W', '2', gateway[1]]) : null;

    const interfaces: NetworkInfo['interfaces'] = [];
    for (const [name, addresses] of Object.entries(os.networkInterfaces())) {
      if (!isPhysical(name)) continue;
      const ipv4 = addresses?.find((address) => address.family === 'IPv4')?.address ?? null;
      if (!ipv4) continue;
      const [rx, tx] = await Promise.all([counter(name, 'rx_bytes'), counter(name, 'tx_bytes')]);
      const last = previous.get(name);
      const seconds = last ? (now() - last.at) / 1000 : 0;
      const speed = (current: number | null, before: number | undefined) =>
        current !== null && before !== undefined && seconds >= 1 && current >= before
          ? Math.round((current - before) / seconds / 1024)
          : null;
      interfaces.push({
        name,
        address: ipv4,
        isDefault: gateway?.[2] === name,
        receivedGb: rx === null ? null : gb(rx),
        sentGb: tx === null ? null : gb(tx),
        downKbs: speed(rx, last?.rx),
        upKbs: speed(tx, last?.tx),
        wifiSignalDbm: parseWifiSignal(wireless, name),
      });
      if (rx !== null && tx !== null) previous.set(name, {at: now(), rx, tx});
    }

    return {
      interfaces,
      gateway: gateway?.[1] ?? null,
      gatewayPingMs: parsePing(gatewayPing),
      internetPingMs: parsePing(internet),
    };
  };
}
