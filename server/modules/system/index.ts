import {readFileSync} from 'node:fs';
import {Router} from 'express';
import type {ServerModule} from '../types.ts';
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

export const systemModule: ServerModule = {
  id: 'system',
  title: 'Система',
  createRouter() {
    const router = Router();
    const appVersion = readAppVersion();

    /** GET /api/v1/system/status */
    router.get('/status', async (_req, res) => {
      res.json(buildSystemStatus(await readSystemMetrics(appVersion)));
    });

    return router;
  },
};
