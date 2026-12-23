import {readFile, statfs} from 'node:fs/promises';
import os from 'node:os';
import {setTimeout as sleep} from 'node:timers/promises';
import type {SystemStatus} from '../../../src/api/client.ts';

/** Сырые показания; null — показание получить не удалось. */
export interface RawSystemMetrics {
  hostname: string;
  cpuUsagePercent: number | null;
  cpuTempC: number | null;
  memoryTotalBytes: number | null;
  memoryAvailableBytes: number | null;
  diskTotalBytes: number | null;
  diskUsedBytes: number | null;
  diskAvailableBytes: number | null;
  uptimeSeconds: number | null;
  ipAddress: string | null;
  kernelVersion: string;
  appVersion: string;
  appUptimeSeconds: number;
  now: Date;
}

const GIB = 1024 ** 3;

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function isNumber(value: number | null): value is number {
  return value !== null && Number.isFinite(value);
}

/** Приводит сырые показания к формату `SystemStatus`, который ждёт фронтенд. */
export function buildSystemStatus(raw: RawSystemMetrics): SystemStatus {
  const hasMemory =
    isNumber(raw.memoryTotalBytes) &&
    isNumber(raw.memoryAvailableBytes) &&
    raw.memoryTotalBytes > 0;
  const memoryUsedBytes = hasMemory
    ? (raw.memoryTotalBytes as number) - (raw.memoryAvailableBytes as number)
    : null;

  // Процент диска считается как в `df`: занятое от доступного пользователю объёма.
  const hasDisk =
    isNumber(raw.diskTotalBytes) &&
    isNumber(raw.diskUsedBytes) &&
    isNumber(raw.diskAvailableBytes) &&
    raw.diskUsedBytes + raw.diskAvailableBytes > 0;

  return {
    online: true,
    hostname: raw.hostname,
    cpuLoad: isNumber(raw.cpuUsagePercent)
      ? Math.min(100, Math.max(0, Math.round(raw.cpuUsagePercent)))
      : null,
    cpuTemp: isNumber(raw.cpuTempC) ? round(raw.cpuTempC, 1) : null,
    memoryUsedGb: memoryUsedBytes !== null ? round(memoryUsedBytes / GIB, 2) : null,
    memoryTotalGb: hasMemory ? round((raw.memoryTotalBytes as number) / GIB, 2) : null,
    memoryPercent:
      memoryUsedBytes !== null
        ? Math.round((memoryUsedBytes / (raw.memoryTotalBytes as number)) * 100)
        : null,
    diskUsedGb: hasDisk ? round((raw.diskUsedBytes as number) / GIB, 1) : null,
    diskTotalGb: hasDisk ? round((raw.diskTotalBytes as number) / GIB, 1) : null,
    diskPercent: hasDisk
      ? Math.round(
          ((raw.diskUsedBytes as number) /
            ((raw.diskUsedBytes as number) + (raw.diskAvailableBytes as number))) *
            100
        )
      : null,
    uptimeSeconds: isNumber(raw.uptimeSeconds) ? Math.floor(raw.uptimeSeconds) : null,
    ipAddress: raw.ipAddress ?? '—',
    kernelVersion: raw.kernelVersion,
    appVersion: raw.appVersion,
    appUptimeSeconds: Math.floor(raw.appUptimeSeconds),
    updatedAt: raw.now.toISOString(),
  };
}

interface CpuTimes {
  idle: number;
  total: number;
}

/** Разбирает первую строку /proc/stat. */
export function parseProcStat(content: string): CpuTimes | null {
  const line = content.split('\n').find((item) => item.startsWith('cpu '));
  if (!line) return null;
  const values = line.trim().split(/\s+/).slice(1).map(Number);
  if (values.length < 4 || values.some((value) => !Number.isFinite(value))) return null;
  // idle + iowait считаются простоем.
  const idle = values[3] + (values[4] ?? 0);
  const total = values.slice(0, 8).reduce((sum, value) => sum + value, 0);
  return {idle, total};
}

export function cpuUsageBetween(first: CpuTimes, second: CpuTimes): number | null {
  const total = second.total - first.total;
  if (total <= 0) return null;
  return (1 - (second.idle - first.idle) / total) * 100;
}

/** Разбирает /proc/meminfo, значения в байтах. */
export function parseMeminfo(content: string): {total: number; available: number} | null {
  const read = (key: string): number | null => {
    const match = new RegExp(`^${key}:\\s+(\\d+)\\s+kB`, 'm').exec(content);
    return match ? Number(match[1]) * 1024 : null;
  };
  const total = read('MemTotal');
  const available = read('MemAvailable');
  return total !== null && available !== null ? {total, available} : null;
}

async function tryRead(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
}

async function readCpuUsage(sampleMs: number): Promise<number | null> {
  const first = parseProcStat((await tryRead('/proc/stat')) ?? '');
  if (!first) return null;
  await sleep(sampleMs);
  const second = parseProcStat((await tryRead('/proc/stat')) ?? '');
  return second ? cpuUsageBetween(first, second) : null;
}

async function readCpuTemp(): Promise<number | null> {
  const content = await tryRead('/sys/class/thermal/thermal_zone0/temp');
  const value = content === null ? NaN : Number(content.trim());
  return Number.isFinite(value) ? value / 1000 : null;
}

function findIpAddress(): string | null {
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === 'IPv4' && !address.internal) {
        return address.address;
      }
    }
  }
  return null;
}

/** Собирает показания с машины, на которой запущен сервер. */
export async function readSystemMetrics(appVersion: string): Promise<RawSystemMetrics> {
  const [cpuUsagePercent, cpuTempC, meminfoContent, disk] = await Promise.all([
    readCpuUsage(250),
    readCpuTemp(),
    tryRead('/proc/meminfo'),
    statfs('/').catch(() => null),
  ]);
  const memory = meminfoContent ? parseMeminfo(meminfoContent) : null;

  return {
    hostname: os.hostname(),
    cpuUsagePercent,
    cpuTempC,
    memoryTotalBytes: memory?.total ?? null,
    memoryAvailableBytes: memory?.available ?? null,
    diskTotalBytes: disk ? disk.blocks * disk.bsize : null,
    diskUsedBytes: disk ? (disk.blocks - disk.bfree) * disk.bsize : null,
    diskAvailableBytes: disk ? disk.bavail * disk.bsize : null,
    uptimeSeconds: os.uptime(),
    ipAddress: findIpAddress(),
    kernelVersion: `${os.type()} ${os.release()}`,
    appVersion,
    appUptimeSeconds: process.uptime(),
    now: new Date(),
  };
}
