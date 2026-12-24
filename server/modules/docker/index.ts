import {Router} from 'express';
import type {DockerContainer} from '../../../src/api/client.ts';
import path from 'node:path';
import type {ContainerUpdates} from '../../../src/api/client.ts';
import {getUser, requireSuperuser} from '../../auth.ts';
import type {JobStore} from '../../jobs.ts';
import {checkUpdates, createUpdatesCache, keepKnown, readFacts, updateTask} from './updates.ts';
import {sendError} from '../../errors.ts';
import type {ServerModule} from '../types.ts';
import {
  buildLogFile,
  DockerError,
  dumpDockerLogs,
  isContainerId,
  listContainers,
  listImages,
  LOG_FILE_BYTES,
  LOG_FILE_LINES,
  parseLogLimit,
  readLogs,
  runDocker,
} from './containers.ts';
import type {DockerRunner, LogDumper} from './containers.ts';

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

export interface DockerModuleOptions {
  /** Долгие задачи; без них обновление контейнеров недоступно. */
  jobs?: JobStore;
  dataDir?: string | null;
}

/** Реестры спрашиваются сами раз в сутки: чаще незачем, а у них есть лимиты на запросы. */
const AUTO_CHECK_MS = 24 * 3600_000;

export function createDockerModule(
  run: DockerRunner = runDocker,
  dumpLogs: LogDumper = dumpDockerLogs,
  options: DockerModuleOptions = {}
): ServerModule {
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

      const updates = createUpdatesCache(options.dataDir ? path.join(options.dataDir, 'container-updates.json') : null);
      let checking: Promise<unknown> | null = null;
      const startCheck = () => {
        checking ??= checkUpdates(run)
          .then((next) => updates.set(keepKnown(next, updates.get())), (error) => console.error('[docker] проверка обновлений:', error instanceof Error ? error.message : error))
          .finally(() => (checking = null));
      };
      const updatesState = (): ContainerUpdates => ({...(updates.get() ?? {checkedAt: null, items: []}), checking: checking !== null});
      // Сама проверка — только на настоящем сервере: в тестах данных на диске нет.
      if (options.dataDir) {
        const timer = setInterval(() => {
          const last = updates.get()?.checkedAt;
          if (!last || Date.now() - Date.parse(last) > AUTO_CHECK_MS) startCheck();
        }, 30 * 60_000);
        timer.unref();
      }

      /** GET /api/v1/docker/updates — у каких контейнеров вышла новая версия образа */
      router.get('/updates', (_req, res) => {
        res.json(updatesState());
      });

      /** POST /api/v1/docker/updates/check — спросить реестры сейчас */
      router.post('/updates/check', (_req, res) => {
        startCheck();
        res.status(202).json(updatesState());
      });

      /** POST /api/v1/docker/updates/:container — обновить контейнер; не поднялся — вернуть прежний образ */
      router.post('/updates/:container', requireSuperuser, async (req, res) => {
        const name = String(req.params.container);
        const known = updates.get()?.items.find((item) => item.container === name);
        if (!options.jobs || !known) {
          sendError(res, 404, 'NOT_FOUND', 'Такого контейнера в последней проверке нет. Проверьте обновления ещё раз.');
          return;
        }
        if (!known.canUpdate) {
          sendError(res, 400, 'BAD_REQUEST', known.note);
          return;
        }
        try {
          // Сведения берём свежие: с проверки контейнер могли пересоздать руками.
          const facts = (await readFacts(run)).find((item) => item.name === name);
          if (!facts?.compose) {
            sendError(res, 404, 'NOT_FOUND', 'Контейнер не найден или запущен не через compose');
            return;
          }
          const task = updateTask(run, facts);
          const job = options.jobs.start('containerUpdate', `${name}: готовлюсь к обновлению...`, async (progress) => {
            try {
              return await task(progress);
            } finally {
              cached = null;
              startCheck();
            }
          });
          if (!job) {
            sendError(res, 409, 'BAD_REQUEST', 'Уже выполняется другая задача. Дождитесь её завершения.');
            return;
          }
          res.status(202).json({jobId: job.id});
        } catch (error) {
          if (!(error instanceof DockerError)) throw error;
          dockerFailed(res, error);
        }
      });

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

      /** GET /api/v1/docker/images — образы: имя, размер, когда создан, занят ли контейнером. Только чтение. */
      router.get('/images', async (_req, res) => {
        try {
          res.json(await listImages(run));
        } catch (error) {
          if (!(error instanceof DockerError)) throw error;
          dockerFailed(res, error);
        }
      });

      /**
       * GET /api/v1/docker/containers/:id/logs/file — журнал текстовым файлом.
       * Не больше 10 000 последних строк и 5 МБ: если журнал длиннее, остаётся свежий хвост.
       */
      let dumping = false;
      router.get('/containers/:id/logs/file', async (req, res) => {
        const id = req.params.id;
        if (!isContainerId(id)) {
          sendError(res, 400, 'BAD_REQUEST', 'Некорректный идентификатор контейнера');
          return;
        }
        // Файлы собираются по одному: несколько больших журналов сразу Raspberry Pi ни к чему.
        if (dumping) {
          sendError(res, 409, 'BAD_REQUEST', 'Другой журнал ещё собирается, повторите через несколько секунд');
          return;
        }
        dumping = true;
        try {
          const container = (await getList()).find((item) => item.id === id);
          if (!container) {
            sendError(res, 404, 'NOT_FOUND', 'Контейнер не найден');
            return;
          }
          const raw = await dumpLogs(id, LOG_FILE_LINES, LOG_FILE_BYTES);
          const file = buildLogFile(raw.stdout, raw.stderr, LOG_FILE_BYTES);
          const safeName = container.name.replace(/[^A-Za-z0-9._-]+/g, '_') || 'container';
          res.attachment(`${safeName}-${new Date().toISOString().slice(0, 10)}.log.txt`);
          res.type('text/plain; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          // Начало не поместилось — об этом сказано в первой строке файла.
          const note =
            raw.truncated || file.truncated ? '# Журнал длиннее 5 МБ: в файле только его свежий хвост.\n' : '';
          res.send(note + file.text);
        } catch (error) {
          if (!(error instanceof DockerError)) throw error;
          dockerFailed(res, error);
        } finally {
          dumping = false;
        }
      });

      /** GET /api/v1/docker/containers/:id/logs?lines=100|500|2000 — последние строки, по умолчанию 100 */
      router.get('/containers/:id/logs', async (req, res) => {
        const id = req.params.id;
        if (!isContainerId(id)) {
          sendError(res, 400, 'BAD_REQUEST', 'Некорректный идентификатор контейнера');
          return;
        }
        const limit = parseLogLimit(req.query.lines);
        if (limit === null) {
          sendError(res, 400, 'BAD_REQUEST', 'Число строк — 100, 500 или 2000');
          return;
        }
        try {
          // Логи отдаются только для контейнеров из списка, а не для произвольной строки.
          const known = (await getList()).some((container) => container.id === id);
          if (!known) {
            sendError(res, 404, 'NOT_FOUND', 'Контейнер не найден');
            return;
          }
          res.json(await readLogs(run, id, limit));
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
