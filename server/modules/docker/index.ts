import {Router} from 'express';
import type {DockerContainer} from '../../../src/api/client.ts';
import {sendError} from '../../errors.ts';
import type {ServerModule} from '../types.ts';
import {DockerError, isContainerId, listContainers, readLogs, runDocker} from './containers.ts';
import type {DockerRunner} from './containers.ts';

// Список запрашивается часто и стоит около двух секунд работы Docker,
// поэтому одновременные и частые запросы получают один и тот же результат.
const LIST_TTL_MS = 4_000;

export function createDockerModule(run: DockerRunner = runDocker): ServerModule {
  return {
    id: 'docker',
    title: 'Docker',
    createRouter() {
      const router = Router();
      let cached: {at: number; value: Promise<DockerContainer[]>} | null = null;

      const getList = (): Promise<DockerContainer[]> => {
        if (!cached || Date.now() - cached.at > LIST_TTL_MS) {
          const value = listContainers(run);
          cached = {at: Date.now(), value};
          // Ошибку не запоминаем: следующий запрос попробует снова.
          value.catch(() => {
            if (cached?.value === value) cached = null;
          });
        }
        return cached.value;
      };

      const dockerFailed = (res: Parameters<typeof sendError>[0], error: unknown) => {
        console.error('[docker]', error instanceof Error ? error.message : error);
        sendError(res, 502, 'SERVER', 'Docker не ответил');
      };

      /** GET /api/v1/docker/containers */
      router.get('/containers', async (_req, res) => {
        try {
          res.json(await getList());
        } catch (error) {
          if (!(error instanceof DockerError)) throw error;
          dockerFailed(res, error);
        }
      });

      /** GET /api/v1/docker/containers/:id/logs — последние 100 строк */
      router.get('/containers/:id/logs', async (req, res) => {
        const id = req.params.id;
        if (!isContainerId(id)) {
          sendError(res, 400, 'BAD_REQUEST', 'Некорректный идентификатор контейнера');
          return;
        }
        try {
          // Логи отдаются только для контейнеров из списка, а не для произвольной строки.
          const known = (await getList()).some((container) => container.id === id);
          if (!known) {
            sendError(res, 404, 'NOT_FOUND', 'Контейнер не найден');
            return;
          }
          res.json(await readLogs(run, id));
        } catch (error) {
          if (!(error instanceof DockerError)) throw error;
          dockerFailed(res, error);
        }
      });

      return router;
    },
  };
}

export const dockerModule = createDockerModule();
