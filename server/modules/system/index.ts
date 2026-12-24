import {readFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express, {Router} from 'express';
import type {Response} from 'express';
import {requireSuperuser} from '../../auth.ts';
import {sendError} from '../../errors.ts';
import type {JobKind, JobStore, JobTask} from '../../jobs.ts';
import type {ServerModule} from '../types.ts';
import {cleanDiskTask, isCleanMode, rebootTask, runAction, updateTask} from './actions.ts';
import type {ActionDeps} from './actions.ts';
import {benchmarkTask, createBenchmarkStore} from './benchmark.ts';
import {createHistorySampler, isHistoryRange} from './history.ts';
import {readNeighbors, readPorts} from './lan.ts';
import {createProcessReader, nameOfPid} from './processes.ts';
import type {ProcessReader} from './processes.ts';
import {createNetworkReader, readDisks} from './resources.ts';
import type {HistorySampler} from './history.ts';
import {readInventory, runInfo} from './inventory.ts';
import type {InfoRunner} from './inventory.ts';
import {buildSystemStatus, readSystemMetrics} from './status.ts';
import {createDeviceRegistry, createSpeedMonitor, isDeviceId} from './network.ts';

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
  info?: InfoRunner;
  /** Кто нагружает сервер; в тестах подменяется, чтобы не читать настоящий /proc. */
  processes?: ProcessReader;
  /** Имя процесса по номеру — для таблицы портов. */
  processName?: (pid: number) => Promise<string | null>;
  /** Файл, где история нагрузки переживает перезапуск сервера. */
  historyFile?: string | null;
  /** Папка для результатов замеров и временного файла теста диска. */
  dataDir?: string | null;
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
          filePath: options.historyFile ?? null,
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

      /** GET /api/v1/system/history?range=hour|day|week — нагрузка и температура; без диапазона — за час */
      router.get('/history', (req, res) => {
        const range = req.query.range;
        res.json(sampler.points(isHistoryRange(range) ? range : 'hour'));
      });

      // Оборудование и версии меняются редко: ответ держится пять минут.
      let inventory: {at: number; value: ReturnType<typeof readInventory>} | null = null;
      /** GET /api/v1/system/inventory — оборудование и программы */
      router.get('/inventory', async (_req, res) => {
        if (!inventory || Date.now() - inventory.at > 5 * 60_000) {
          inventory = {at: Date.now(), value: readInventory(options.info ?? runInfo, appVersion)};
        }
        res.json(await inventory.value);
      });

      const info = options.info ?? runInfo;

      /** GET /api/v1/system/disks — разделы и место, занятое Docker */
      router.get('/disks', async (_req, res) => {
        res.json(await readDisks(info));
      });

      const readNetwork = createNetworkReader(info);
      /** GET /api/v1/system/network — интерфейсы, скорость, задержка */
      router.get('/network', async (_req, res) => {
        res.json(await readNetwork());
      });

      const readProcesses = options.processes ?? createProcessReader(info);
      /** GET /api/v1/system/processes — кто больше всех нагружает процессор и память; только имена, без аргументов */
      router.get('/processes', async (_req, res) => {
        try {
          res.json(await readProcesses());
        } catch {
          sendError(res, 500, 'SERVER', 'Не удалось прочитать список процессов. Попробуйте ещё раз.');
        }
      });

      // Порты и соседи меняются редко, а команды не бесплатны: ответ держится недолго.
      const cachedFor = <T>(ms: number, read: () => Promise<T>) => {
        let cached: {at: number; value: Promise<T>} | null = null;
        return () => {
          if (!cached || Date.now() - cached.at > ms) cached = {at: Date.now(), value: read()};
          return cached.value;
        };
      };
      const ports = cachedFor(5000, () => readPorts(info, options.processName ?? nameOfPid));
      const registry = createDeviceRegistry(options.dataDir ? path.join(options.dataDir, 'lan-devices.json') : null);
      const neighbors = cachedFor(30_000, async () => registry.observe(await readNeighbors(info)));
      // Новое устройство должно попасть в учёт, даже если экран никто не открывал.
      const neighborTimer = options.dataDir ? setInterval(() => void neighbors().catch(() => {}), 10 * 60_000) : null;
      neighborTimer?.unref();
      const speed = createSpeedMonitor({
        filePath: options.dataDir ? path.join(options.dataDir, 'speed.json') : null,
        busy: () => options.jobs.active() !== null,
      });

      // Оба списка — чтение: администратор и так видит контейнеры, журнал и адреса сервера.
      /** GET /api/v1/system/ports — на каких портах сервер ждёт подключений */
      router.get('/ports', async (_req, res) => {
        res.json(await ports());
      });

      /** GET /api/v1/system/neighbors — устройства, которые сервер видел в домашней сети */
      router.get('/neighbors', async (_req, res) => {
        res.json(await neighbors());
      });

      /** PUT /api/v1/system/neighbors/:id — имя устройства; с именем оно перестаёт считаться новым */
      router.put('/neighbors/:id', requireSuperuser, express.json({limit: '1kb'}), (req, res) => {
        const id = String(req.params.id);
        const label = (req.body as {label?: unknown} | undefined)?.label;
        if (!isDeviceId(id) || typeof label !== 'string') {
          sendError(res, 400, 'BAD_REQUEST', 'Нужны метка устройства и имя');
          return;
        }
        if (!registry.rename(id, label)) {
          sendError(res, 404, 'NOT_FOUND', 'Такого устройства сервер не видел');
          return;
        }
        res.json({ok: true});
      });

      /** GET /api/v1/system/speed — замеры скорости интернета и расписание */
      router.get('/speed', (_req, res) => {
        res.json(speed.state());
      });

      /** POST /api/v1/system/speed — измерить сейчас */
      router.post('/speed', (_req, res) => {
        if (options.jobs.active() !== null) {
          sendError(res, 409, 'BAD_REQUEST', 'Сервер занят другой задачей: замер получится неточным. Дождитесь её завершения.');
          return;
        }
        speed.run();
        res.status(202).json(speed.state());
      });

      /** PUT /api/v1/system/speed — расписание замеров */
      router.put('/speed', requireSuperuser, express.json({limit: '1kb'}), (req, res) => {
        const enabled = (req.body as {enabled?: unknown} | undefined)?.enabled;
        if (typeof enabled !== 'boolean') {
          sendError(res, 400, 'BAD_REQUEST', 'Нужно enabled: true или false');
          return;
        }
        speed.setEnabled(enabled);
        res.json(speed.state());
      });

      const benchmarks = createBenchmarkStore(
        options.dataDir ? path.join(options.dataDir, 'benchmarks.json') : null
      );
      /** GET /api/v1/system/benchmarks — прошлые замеры, новые первыми */
      router.get('/benchmarks', (_req, res) => {
        res.json(benchmarks.list());
      });

      /** POST /api/v1/system/benchmark — запустить замер (около минуты) */
      router.post('/benchmark', (_req, res) => {
        startJob(
          res,
          'benchmark',
          'Подготовка к замеру...',
          benchmarkTask(benchmarks, options.dataDir ?? os.tmpdir())
        );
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

      /** POST /api/v1/system/clean-disk {mode: quick | docker | deep} */
      router.post('/clean-disk', requireSuperuser, express.json({limit: '1kb'}), (req, res) => {
        const mode = (req.body as {mode?: unknown} | undefined)?.mode ?? 'quick';
        if (!isCleanMode(mode)) {
          sendError(res, 400, 'BAD_REQUEST', 'Неизвестный вариант очистки');
          return;
        }
        startJob(res, 'clean', 'Подготовка к очистке диска...', cleanDiskTask(actions, mode));
      });

      return router;
    },
  };
}
