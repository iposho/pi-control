import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import express, {Router} from 'express';
import type {Response} from 'express';
import type {KettleSettings} from '../../../src/api/client.ts';
import {getUser, requireSuperuser} from '../../auth.ts';
import {sendError} from '../../errors.ts';
import type {ServerModule} from '../types.ts';
import {KettleError} from './device.ts';
import type {Kettle} from './device.ts';

export const DEFAULT_SETTINGS: KettleSettings = {boilTemperature: 99, warmTemperature: 80, warmMinutes: 60};

// Границы — те, что принимает сам чайник.
const LIMITS: Record<keyof KettleSettings, [number, number]> = {
  boilTemperature: [40, 99],
  warmTemperature: [40, 90],
  warmMinutes: [60, 1440],
};

export function parseKettleSettings(raw: unknown): KettleSettings | null {
  const result = {} as KettleSettings;
  for (const [key, [min, max]] of Object.entries(LIMITS) as [keyof KettleSettings, [number, number]][]) {
    const value = (raw as Partial<KettleSettings> | null | undefined)?.[key];
    if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) return null;
    result[key] = value as number;
  }
  return result;
}

export function createKettleModule(options: {kettle: Kettle | null; filePath: string | null}): ServerModule {
  let settings = DEFAULT_SETTINGS;
  if (options.filePath) {
    try {
      settings = parseKettleSettings(JSON.parse(readFileSync(options.filePath, 'utf8'))) ?? settings;
    } catch {
      // В приложении ничего не меняли.
    }
  }

  const run = async (res: Response, action: (kettle: Kettle) => Promise<unknown>) => {
    try {
      if (!options.kettle) throw new KettleError(404, 'Home Assistant не подключён');
      res.json(await action(options.kettle));
    } catch (error) {
      if (!(error instanceof KettleError)) console.error('[kettle]', error);
      const status = error instanceof KettleError ? error.status : 500;
      const code = status === 404 ? 'NOT_FOUND' : status === 409 ? 'BAD_REQUEST' : 'SERVER';
      sendError(res, status, code, error instanceof KettleError ? error.message : 'Чайник не выполнил команду');
    }
  };

  return {
    id: 'kettle',
    title: 'Чайник',
    internal: true,
    createRouter() {
      const router = Router();
      router.use(express.json({limit: '1kb'}));

      /** GET /api/v1/kettle — состояние и настройки */
      router.get('/', (_req, res) =>
        run(res, async (kettle) => ({...(await kettle.state()), settings, canEdit: getUser(res).role === 'superuser'}))
      );

      /** POST /api/v1/kettle/boil — вскипятить */
      router.post('/boil', (_req, res) =>
        run(res, async (kettle) => {
          await kettle.boil(settings);
          return {ok: true, message: `Чайник греется до ${settings.boilTemperature} °C`};
        })
      );

      /** POST /api/v1/kettle/warm — нагреть и держать тепло */
      router.post('/warm', (_req, res) =>
        run(res, async (kettle) => {
          await kettle.keepWarm(settings);
          return {ok: true, message: `Чайник будет держать ${settings.warmTemperature} °C`};
        })
      );

      /** POST /api/v1/kettle/stop — выключить */
      router.post('/stop', (_req, res) =>
        run(res, async (kettle) => {
          await kettle.stop();
          return {ok: true, message: 'Чайник выключен'};
        })
      );

      /** PUT /api/v1/kettle/settings — только суперпользователь */
      router.put('/settings', requireSuperuser, (req, res) => {
        const next = parseKettleSettings(req.body);
        if (!next) {
          sendError(res, 400, 'BAD_REQUEST', 'Кипячение 40–99 °C, тепло 40–90 °C, держать 60–1440 минут — целыми числами');
          return;
        }
        if (options.filePath) {
          try {
            mkdirSync(path.dirname(options.filePath), {recursive: true});
            writeFileSync(options.filePath, JSON.stringify(next));
          } catch (error) {
            console.error('[kettle] настройки не сохранены:', error);
            sendError(res, 500, 'SERVER', 'Настройки не сохранены на диск');
            return;
          }
        }
        settings = next;
        res.json({ok: true, message: 'Настройки чайника сохранены'});
      });

      return router;
    },
  };
}
