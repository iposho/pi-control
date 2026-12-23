import {Router} from 'express';
import type {DockerContainer} from '../../../src/api/client.ts';
import {getUser} from '../../auth.ts';
import {sendError} from '../../errors.ts';
import type {ServerModule} from '../types.ts';
import {DockerError, isContainerId, listContainers, readLogs, runDocker} from './containers.ts';
import type {DockerRunner} from './containers.ts';

// Список запрашивается часто и стоит около двух секунд работы Docker,
// поэтому одновременные и частые запросы получают один и тот же результат.
const LIST_TTL_MS = 4_000;

type ContainerAction = 'start' | 'stop' | 'restart';

const ACTION_DONE: Record<ContainerAction, string> = {
  start: 'запущен',
  stop: 'остановлен',
  restart: 'перезапущен',
};

function isContainerAction(value: string): value is ContainerAction {
  return value === 'start' || value === 'stop' || value === 'restart';
}

/** Контейнеры Supabase, через которые приложение проверяет вход. */
export function isLoginCritical(name: string): boolean {
  return ['supabase-kong', 'supabase-auth', 'supabase-db'].includes(name);
}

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

      /** POST /api/v1/docker/containers/:id/start|stop|restart */
      router.post('/containers/:id/:action', async (req, res) => {
        const {id, action} = req.params;
        if (!isContainerId(id) || !isContainerAction(action)) {
          sendError(res, 400, 'BAD_REQUEST', 'Некорректный запрос');
          return;
        }
        try {
          const container = (await getList()).find((item) => item.id === id);
          if (!container) {
            sendError(res, 404, 'NOT_FOUND', 'Контейнер не найден');
            return;
          }
          // От этих контейнеров зависит вход в само приложение.
          if (isLoginCritical(container.name)) {
            if (action === 'stop') {
              sendError(
                res,
                403,
                'FORBIDDEN',
                'Этот контейнер нужен для входа в приложение: остановить его отсюда нельзя'
              );
              return;
            }
            if (action === 'restart' && getUser(res).role !== 'superuser') {
              sendError(res, 403, 'FORBIDDEN', 'Перезапуск доступен только суперпользователю');
              return;
            }
          }
          // Остановка ждёт, пока контейнер завершится сам: это дольше обычных команд.
          await run([action, id], 50_000);
          cached = null;
          res.json({ok: true, message: `${container.name}: ${ACTION_DONE[action]}`});
        } catch (error) {
          if (!(error instanceof DockerError)) throw error;
          cached = null;
          dockerFailed(res, error);
        }
      });

      return router;
    },
  };
}

export const dockerModule = createDockerModule();
