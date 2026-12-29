import {readFile} from 'node:fs/promises';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import express, {Router} from 'express';
import type {EnergySummary, SocketsSummary} from '../../../src/api/client.ts';
import {getUser, requireSuperuser} from '../../auth.ts';
import {sendError} from '../../errors.ts';
import {cpuUsageBetween, parseProcStat} from '../system/status.ts';
import type {ServerModule} from '../types.ts';
import {createEnergyMeter} from './meter.ts';
import type {EnergyMeter, PowerModel, Tariff} from './meter.ts';
import {createSocketsMeter} from './sockets.ts';
import type {SocketsReader} from './sockets.ts';

/** Средняя загрузка процессора между вызовами — по счётчикам ядра, без замеров «на глаз». */
export function createCpuReader(
  readStat: () => Promise<string> = () => readFile('/proc/stat', 'utf8')
): () => Promise<number | null> {
  let previous: ReturnType<typeof parseProcStat> = null;
  return async () => {
    const current = parseProcStat(await readStat());
    const usage = previous && current ? cpuUsageBetween(previous, current) : null;
    previous = current;
    return usage;
  };
}

type Settings = {model: PowerModel; tariff: Tariff};

const inRange = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

/** Проверяет настройки целиком; возвращает текст ошибки или null. */
export function validateEnergySettings(value: unknown): string | null {
  const {model, tariff} = (value ?? {}) as Partial<Settings>;
  if (!model || !tariff) return 'Нужны и мощность, и тариф';
  if (!inRange(model.idleWatts, 0.1, 100) || !inRange(model.fullWatts, 0.1, 100) || !inRange(model.extraWatts, 0, 100)) {
    return 'Мощность — от 0,1 до 100 Вт, добавка — от 0 до 100 Вт';
  }
  if (model.fullWatts < model.idleWatts) return 'Мощность под нагрузкой не может быть меньше, чем в простое';
  if (!inRange(tariff.day, 0, 100000) || !inRange(tariff.night, 0, 100000)) return 'Цена — неотрицательное число';
  if (
    !Number.isInteger(tariff.dayStartsAt) || !inRange(tariff.dayStartsAt, 0, 23) ||
    !Number.isInteger(tariff.nightStartsAt) || !inRange(tariff.nightStartsAt, 0, 23) ||
    tariff.dayStartsAt === tariff.nightStartsAt
  ) {
    return 'Начало дня и ночи — разные целые часы от 0 до 23';
  }
  if (typeof tariff.currency !== 'string' || !/^[^\s<>]{1,6}$/.test(tariff.currency)) return 'Знак валюты — до 6 символов без пробелов';
  return null;
}

const pick = (value: Settings): Settings => ({
  model: {idleWatts: value.model.idleWatts, fullWatts: value.model.fullWatts, extraWatts: value.model.extraWatts},
  tariff: {
    day: value.tariff.day,
    night: value.tariff.night,
    dayStartsAt: value.tariff.dayStartsAt,
    nightStartsAt: value.tariff.nightStartsAt,
    currency: value.tariff.currency,
  },
});

export function createEnergyModule(options: {
  model: PowerModel;
  tariff: Tariff;
  filePath: string | null;
  /** Настройки, заданные в приложении; перекрывают значения из .env. */
  settingsFile?: string | null;
  meter?: EnergyMeter;
  /** Умные розетки из Home Assistant; не задано — Home Assistant не подключён. */
  readSockets?: SocketsReader;
  socketsFile?: string | null;
  /** Получает способ прочитать сводку: она нужна недельному отчёту. */
  expose?: (summary: () => EnergySummary) => void;
  /** Получает способ прочитать сводку по розеткам: она нужна общей сводке дома. */
  exposeSockets?: (summary: () => SocketsSummary) => void;
}): ServerModule {
  // Счётчик читает эти объекты при каждом замере, поэтому правка действует сразу.
  const {model, tariff} = pick(options);
  if (options.settingsFile) {
    try {
      const stored: unknown = JSON.parse(readFileSync(options.settingsFile, 'utf8'));
      if (validateEnergySettings(stored) === null) {
        Object.assign(model, pick(stored as Settings).model);
        Object.assign(tariff, pick(stored as Settings).tariff);
      }
    } catch {
      // В приложении ничего не меняли.
    }
  }
  return {
    id: 'energy',
    title: 'Энергия',
    createRouter() {
      const router = Router();
      const meter =
        options.meter ??
        createEnergyMeter({
          readCpu: createCpuReader(),
          model,
          tariff,
          filePath: options.filePath,
        });
      meter.start();
      options.expose?.(() => meter.summary());

      /** GET /api/v1/energy/summary */
      router.get('/summary', (_req, res) => {
        res.json(meter.summary());
      });

      const sockets = options.readSockets
        ? createSocketsMeter({read: options.readSockets, tariff, filePath: options.socketsFile ?? null})
        : null;
      if (sockets) options.exposeSockets?.(() => sockets.summary());
      sockets?.start();

      /** GET /api/v1/energy/sockets */
      router.get('/sockets', (_req, res) => {
        res.json(sockets?.summary() ?? {available: false, currency: tariff.currency, sockets: []});
      });

      router.use(express.json({limit: '2kb'}));

      /** GET /api/v1/energy/settings */
      router.get('/settings', (_req, res) => {
        res.json({model, tariff, canEdit: getUser(res).role === 'superuser'});
      });

      /** PUT /api/v1/energy/settings {model, tariff} — только суперпользователь */
      router.put('/settings', requireSuperuser, (req, res) => {
        const problem = validateEnergySettings(req.body);
        if (problem) {
          sendError(res, 400, 'BAD_REQUEST', problem);
          return;
        }
        const next = pick(req.body as Settings);
        Object.assign(model, next.model);
        Object.assign(tariff, next.tariff);
        if (options.settingsFile) {
          try {
            mkdirSync(path.dirname(options.settingsFile), {recursive: true});
            writeFileSync(options.settingsFile, JSON.stringify({model, tariff}));
          } catch (error) {
            console.error('[energy] не удалось сохранить настройки:', error);
            sendError(res, 500, 'SERVER', 'Настройки применены, но не сохранены на диск');
            return;
          }
        }
        res.json({ok: true, message: 'Настройки энергии сохранены'});
      });

      return router;
    },
  };
}
