import {randomUUID} from 'node:crypto';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {Router} from 'express';
import type {JobInfo} from '../src/api/client.ts';
import {sendError} from './errors.ts';
import type {ServerModule} from './modules/types.ts';

export type JobKind = 'reboot' | 'update' | 'clean' | 'benchmark' | 'backup' | 'backupIndex' | 'restore' | 'containerUpdate' | 'firmware';

interface StoredJob extends JobInfo {
  kind: JobKind;
}

/** Работа задачи: сообщает о ходе через `progress` и возвращает итоговое сообщение. */
export type JobTask = (progress: (message: string) => void) => Promise<string>;

export interface JobStore {
  /** Запускает задачу. null — уже выполняется другая: долгие действия идут по одному. */
  start(kind: JobKind, firstMessage: string, task: JobTask): JobInfo | null;
  get(id: string): JobInfo | null;
  /** Задача, которая идёт сейчас, и её вид. */
  active(): (JobInfo & {kind: JobKind}) | null;
}

const KEEP_JOBS = 20;

function toInfo(job: StoredJob): JobInfo {
  return {
    id: job.id,
    status: job.status,
    message: job.message,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
  };
}

/**
 * Хранилище долгих задач. Состояние пишется в файл, чтобы после перезагрузки
 * сервера приложение узнало, чем закончилась задача.
 */
export function createJobStore(filePath: string | null): JobStore {
  const jobs = new Map<string, StoredJob>();

  const save = () => {
    if (!filePath) return;
    try {
      mkdirSync(path.dirname(filePath), {recursive: true});
      writeFileSync(filePath, JSON.stringify([...jobs.values()].slice(-KEEP_JOBS)));
    } catch (error) {
      console.error('[jobs] не удалось сохранить задачи:', error);
    }
  };

  if (filePath) {
    try {
      const stored = JSON.parse(readFileSync(filePath, 'utf8')) as StoredJob[];
      for (const job of stored) {
        if (job.status === 'queued' || job.status === 'running') {
          // Сервер перезапустился, пока задача шла.
          const rebooted = job.kind === 'reboot';
          job.status = rebooted ? 'done' : 'failed';
          job.message = rebooted
            ? 'Сервер перезагружен и снова в сети.'
            : 'Сервер был перезапущен, пока задача выполнялась. Результат неизвестен.';
          job.finishedAt = new Date().toISOString();
        }
        jobs.set(job.id, job);
      }
      save();
    } catch {
      // Файла ещё нет или он повреждён — начинаем с пустого списка.
    }
  }

  return {
    start(kind, firstMessage, task) {
      for (const job of jobs.values()) {
        if (job.status === 'queued' || job.status === 'running') return null;
      }
      const job: StoredJob = {
        id: randomUUID(),
        kind,
        status: 'running',
        message: firstMessage,
        startedAt: new Date().toISOString(),
        finishedAt: null,
      };
      jobs.set(job.id, job);
      save();

      const finish = (status: 'done' | 'failed', message: string) => {
        job.status = status;
        job.message = message;
        job.finishedAt = new Date().toISOString();
        save();
      };

      task((message) => {
        job.message = message;
        save();
      }).then(
        (message) => finish('done', message),
        (error: unknown) => {
          console.error(`[jobs] ${kind}:`, error instanceof Error ? error.message : error);
          // Подробности остаются в журнале сервера: в них могут быть пути и вывод команд.
          finish('failed', 'Команда завершилась с ошибкой. Подробности — в журнале сервера.');
        }
      );
      return toInfo(job);
    },

    get(id) {
      const job = jobs.get(id);
      return job ? toInfo(job) : null;
    },

    active() {
      for (const job of jobs.values()) {
        if (job.status === 'queued' || job.status === 'running') return {...toInfo(job), kind: job.kind};
      }
      return null;
    },
  };
}

/** То, что сервер делает прямо сейчас: задача из приложения или работа по расписанию. */
export interface RunningTask {
  id: string;
  kind: string;
  title: string;
  message: string;
  startedAt: string;
  /** app — запущена из приложения; schedule — запущена по расписанию, мимо приложения. */
  source: 'app' | 'schedule';
}

const JOB_TITLES: Record<JobKind, string> = {
  reboot: 'перезагрузка',
  update: 'обновление системы',
  clean: 'очистка диска',
  benchmark: 'замер скорости',
  backup: 'резервная копия',
  backupIndex: 'чтение оглавления копии',
  restore: 'извлечение из копии',
  containerUpdate: 'обновление контейнера',
  firmware: 'прошивка платы',
};

/**
 * Всё, что идёт сейчас. Задачу по расписанию того же вида, что и задача из приложения,
 * не показываем второй раз: это один и тот же процесс.
 */
export async function listRunning(
  store: JobStore,
  external: (() => Promise<RunningTask[]>) | undefined
): Promise<RunningTask[]> {
  const job = store.active();
  const own: RunningTask[] = job
    ? [{id: job.id, kind: job.kind, title: JOB_TITLES[job.kind], message: job.message, startedAt: job.startedAt, source: 'app'}]
    : [];
  const outside = external ? await external().catch(() => []) : [];
  return [...own, ...outside.filter((task) => task.kind !== job?.kind)];
}

/** GET /api/v1/jobs/:id — ход долгой задачи. */
export function createJobsModule(store: JobStore, external?: () => Promise<RunningTask[]>): ServerModule {
  return {
    id: 'jobs',
    title: 'Задачи',
    internal: true,
    createRouter() {
      const router = Router();
      /** GET /api/v1/jobs/active — идущая задача или null: по ней экран возвращается к задаче. */
      router.get('/active', (_req, res) => {
        res.json(store.active());
      });
      /** GET /api/v1/jobs/running — всё, что сервер делает сейчас, включая работу по расписанию */
      router.get('/running', async (_req, res) => {
        res.json(await listRunning(store, external));
      });
      router.get('/:id', (req, res) => {
        const job = store.get(req.params.id);
        if (!job) {
          sendError(res, 404, 'NOT_FOUND', 'Задача не найдена');
          return;
        }
        res.json(job);
      });
      return router;
    },
  };
}
