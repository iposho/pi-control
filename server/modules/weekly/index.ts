import {mkdirSync, readdirSync, readFileSync, statfsSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {Router} from 'express';
import type {ClimateTrends, DeviceStats, EnergySummary, SocketsSummary, VoiceStats, WeeklyReport} from '../../../src/api/client.ts';
import {sendError} from '../../errors.ts';
import type {ServerModule} from '../types.ts';
import {buildWeekly, isReportTime, localDay} from './report.ts';
import type {DiskSample, WeeklyInput} from './report.ts';

export interface WeeklySources {
  trends: () => Promise<ClimateTrends>;
  energy: () => EnergySummary | null;
  services: (() => Promise<NonNullable<WeeklyInput['services']>>) | null;
  boards: () => Promise<NonNullable<WeeklyInput['boards']>>;
  /** Занято и всего на главном разделе, байт. */
  disk: () => {usedBytes: number; totalBytes: number} | null;
  devices?: () => DeviceStats | null;
  voice?: () => VoiceStats | null;
  sockets?: () => SocketsSummary | null;
}

export const readRootDisk: WeeklySources['disk'] = () => {
  try {
    const stat = statfsSync('/');
    return {usedBytes: (stat.blocks - stat.bfree) * stat.bsize, totalBytes: stat.blocks * stat.bsize};
  } catch {
    return null;
  }
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Сколько дней замеров диска и сколько отчётов хранить. */
const KEEP_DISK_DAYS = 120;
const KEEP_REPORTS = 26;

export interface Weekly {
  /** Записывает сегодняшний замер диска (последний за день заменяет прежние). */
  sampleDisk(now?: Date): void;
  /** Отчёт за семь дней, кончающихся сейчас. Источник не ответил — его раздел пуст, отчёт всё равно есть. */
  build(now?: Date): Promise<WeeklyReport>;
  /** В воскресенье после десяти собирает и сохраняет отчёт, если его ещё нет. Возвращает новый отчёт или null. */
  tick(now?: Date): Promise<WeeklyReport | null>;
  days(): string[];
  saved(day: string): WeeklyReport | null;
}

export function createWeekly(options: {dataDir: string | null; sources: WeeklySources}): Weekly {
  const dir = options.dataDir ? path.join(options.dataDir, 'weekly') : null;
  const diskFile = options.dataDir ? path.join(options.dataDir, 'disk-history.json') : null;
  let disk: DiskSample[] = [];
  const memory = new Map<string, WeeklyReport>();
  if (diskFile) {
    try {
      const stored = JSON.parse(readFileSync(diskFile, 'utf8')) as DiskSample[];
      if (Array.isArray(stored)) disk = stored.filter((item) => DAY.test(item?.day) && Number.isFinite(item.usedBytes));
    } catch {
      // Замеров ещё не было.
    }
  }
  const write = (file: string, value: unknown) => {
    try {
      mkdirSync(path.dirname(file), {recursive: true});
      writeFileSync(file, JSON.stringify(value));
    } catch (error) {
      console.error('[weekly] не удалось сохранить:', error instanceof Error ? error.message : error);
    }
  };
  const quiet = async <T>(read: () => Promise<T> | T): Promise<T | null> => {
    try {
      return await read();
    } catch (error) {
      console.error('[weekly] источник не ответил:', error instanceof Error ? error.message : error);
      return null;
    }
  };

  const weekly: Weekly = {
    sampleDisk(now = new Date()) {
      const sample = options.sources.disk();
      if (!sample) return;
      const day = localDay(now);
      disk = [...disk.filter((item) => item.day !== day), {day, ...sample}].slice(-KEEP_DISK_DAYS);
      if (diskFile) write(diskFile, disk);
    },
    async build(now = new Date()) {
      weekly.sampleDisk(now);
      const [trends, services, boards, devices, voice, sockets] = await Promise.all([
        quiet(options.sources.trends),
        options.sources.services ? quiet(options.sources.services) : Promise.resolve(null),
        quiet(options.sources.boards),
        options.sources.devices ? quiet(options.sources.devices) : Promise.resolve(null),
        options.sources.voice ? quiet(options.sources.voice) : Promise.resolve(null),
        options.sources.sockets ? quiet(options.sources.sockets) : Promise.resolve(null),
      ]);
      return buildWeekly({day: localDay(now), now, trends, energy: options.sources.energy(), services, boards, devices, voice, sockets, disk});
    },
    async tick(now = new Date()) {
      weekly.sampleDisk(now);
      const day = localDay(now);
      if (!isReportTime(now) || weekly.saved(day)) return null;
      const report = await weekly.build(now);
      memory.set(day, report);
      if (dir) write(path.join(dir, `${day}.json`), report);
      return report;
    },
    days() {
      const found = new Set(memory.keys());
      if (dir) {
        try {
          for (const name of readdirSync(dir)) if (DAY.test(name.replace(/\.json$/, '')) && name.endsWith('.json')) found.add(name.replace(/\.json$/, ''));
        } catch {
          // Отчётов ещё не было.
        }
      }
      return [...found].sort().reverse().slice(0, KEEP_REPORTS);
    },
    saved(day) {
      if (!DAY.test(day)) return null;
      const cached = memory.get(day);
      if (cached || !dir) return cached ?? null;
      try {
        return JSON.parse(readFileSync(path.join(dir, `${day}.json`), 'utf8')) as WeeklyReport;
      } catch {
        return null;
      }
    },
  };
  return weekly;
}

/** Раздел «Неделя»: отчёт по воскресеньям и такой же — на сейчас, по запросу. */
export function createWeeklyModule(weekly: Weekly): ServerModule {
  let live: {at: number; value: Promise<WeeklyReport>} | null = null;
  return {
    id: 'weekly',
    title: 'Неделя',
    internal: true,
    createRouter() {
      const router = Router();
      /** GET /api/v1/weekly — за какие воскресенья есть сохранённые отчёты */
      router.get('/', (_req, res) => {
        res.json({days: weekly.days()});
      });
      /** GET /api/v1/weekly/report?day=2026-12-27 — сохранённый отчёт; без day — за последние семь дней, на сейчас */
      router.get('/report', async (req, res) => {
        const day = req.query.day;
        if (typeof day === 'string') {
          const report = weekly.saved(day);
          if (!report) sendError(res, 404, 'NOT_FOUND', 'Отчёта за эту неделю нет');
          else res.json(report);
          return;
        }
        // Отчёт на сейчас собирается десятки секунд: держим его десять минут.
        if (!live || Date.now() - live.at > 10 * 60_000) {
          const value = weekly.build();
          live = {at: Date.now(), value};
          value.catch(() => {
            if (live?.value === value) live = null;
          });
        }
        res.json(await live.value);
      });
      return router;
    },
  };
}
