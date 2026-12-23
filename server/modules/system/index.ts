import {readFileSync} from 'node:fs';
import {Router} from 'express';
import type {Response} from 'express';
import {requireSuperuser} from '../../auth.ts';
import {sendError} from '../../errors.ts';
import type {JobKind, JobStore, JobTask} from '../../jobs.ts';
import type {ServerModule} from '../types.ts';
import {cleanDiskTask, rebootTask, runAction, updateTask} from './actions.ts';
import type {ActionDeps} from './actions.ts';
import {createHistorySampler} from './history.ts';
import type {HistorySampler} from './history.ts';
import {buildSystemStatus, readSystemMetrics} from './status.ts';

function readAppVersion(): string {
  try {
    const raw = readFileSync(new URL('../../../package.json', import.meta.url), 'utf8');
    const version = (JSON.parse(raw) as {version?: unknown}).version;
    return typeof version === 'string' ? version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export interface SystemModuleOptions {
  jobs: JobStore;
  actions?: ActionDeps;
  sampler?: HistorySampler;
}

export function createSystemModule(options: SystemModuleOptions): ServerModule {
  return {
    id: 'system',
    title: 'Система',
    createRouter() {
      const router = Router();
      const appVersion = readAppVersion();
      const actions = options.actions ?? {run: runAction};
      const sampler =
        options.sampler ??
        createHistorySampler({
          read: async () => {
            const status = buildSystemStatus(await readSystemMetrics(appVersion));
            return {cpu: status.cpuLoad, temp: status.cpuTemp};
          },
        });
      sampler.start();

      /** GET /api/v1/system/status */
      router.get('/status', async (_req, res) => {
        res.json(buildSystemStatus(await readSystemMetrics(appVersion)));
      });

      /** GET /api/v1/system/history — нагрузка и температура за последний час */
      router.get('/history', (_req, res) => {
        res.json(sampler.points());
      });

      const startJob = (res: Response, kind: JobKind, firstMessage: string, task: JobTask) => {
        const job = options.jobs.start(kind, firstMessage, task);
        if (!job) {
          sendError(res, 409, 'BAD_REQUEST', 'Уже выполняется другая задача. Дождитесь её завершения.');
          return;
        }
        res.status(202).json({jobId: job.id});
      };

      // Действия, меняющие систему, доступны только суперпользователю.
      /** POST /api/v1/system/reboot */
      router.post('/reboot', requireSuperuser, (_req, res) => {
        startJob(res, 'reboot', 'Команда поставлена в очередь...', rebootTask(actions));
      });

      /** POST /api/v1/system/update */
      router.post('/update', requireSuperuser, (_req, res) => {
        startJob(res, 'update', 'Подготовка к обновлению...', updateTask(actions));
      });

      /** POST /api/v1/system/clean-disk */
      router.post('/clean-disk', requireSuperuser, (_req, res) => {
        startJob(res, 'clean', 'Подготовка к очистке диска...', cleanDiskTask(actions));
      });

      return router;
    },
  };
}
