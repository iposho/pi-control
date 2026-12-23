import path from 'node:path';
import type {ServerConfig} from '../config.ts';
import {createJobsModule, createJobStore} from '../jobs.ts';
import {createBirdfeederModule} from './birdfeeder/index.ts';
import {createCameraModule} from './camera/index.ts';
import {createClimateModule} from './climate/index.ts';
import {createSupabaseRowReader} from './climate/sensors.ts';
import {createEnergyModule} from './energy/index.ts';
import {dockerModule} from './docker/index.ts';
import {createAssistantModule} from './assistant/index.ts';
import {createRealMediaModule} from './media/index.ts';
import {createNotificationsModule} from './notifications/index.ts';
import {createWebPushSender, generateVapidKeys} from './notifications/push.ts';
import {createSnapshotReader} from './notifications/snapshot.ts';
import {createPushStore} from './notifications/store.ts';
import {createSystemModule} from './system/index.ts';
import type {ServerModule} from './types.ts';

/**
 * Единственный реестр серверных модулей.
 * Чтобы добавить раздел, создайте папку server/modules/<id>/ и добавьте одну строку ниже.
 */
export function createServerModules(
  config: Pick<ServerConfig, 'supabaseUrl' | 'supabaseAnonKey' | 'camera' | 'publicUrl' | 'birdfeeder' | 'energy'> & {
    /** null — задачи не сохраняются на диск (тесты). */
    dataDir: string | null;
  }
): ServerModule[] {
  const jobs = createJobStore(config.dataDir ? path.join(config.dataDir, 'jobs.json') : null);
  const readRows = createSupabaseRowReader({
    supabaseUrl: config.supabaseUrl,
    anonKey: config.supabaseAnonKey,
  });

  // Push включается, только когда известен адрес сайта и есть где хранить ключи.
  const pushStore = createPushStore(config.dataDir ? path.join(config.dataDir, 'push.json') : null);
  const vapid = config.dataDir && config.publicUrl ? pushStore.vapid(generateVapidKeys) : null;

  return [
    createSystemModule({
      jobs,
      historyFile: config.dataDir ? path.join(config.dataDir, 'system-history.json') : null,
      dataDir: config.dataDir,
    }),
    dockerModule,
    createClimateModule(readRows),
    createCameraModule(config.camera),
    createAssistantModule({
      settingsFile: config.dataDir ? path.join(config.dataDir, 'assistant.json') : null,
      usageFile: config.dataDir ? path.join(config.dataDir, 'assistant-usage.json') : null,
      sessionsDir: config.dataDir ? path.join(config.dataDir, 'assistant-sessions') : null,
      pricesFile: config.dataDir ? path.join(config.dataDir, 'assistant-prices.json') : null,
    }),
    createRealMediaModule(config.dataDir ? path.join(config.dataDir, 'spotify.json') : null),
    createEnergyModule({
      ...config.energy,
      filePath: config.dataDir ? path.join(config.dataDir, 'energy.json') : null,
      settingsFile: config.dataDir ? path.join(config.dataDir, 'energy-settings.json') : null,
    }),
    ...(config.birdfeeder ? [createBirdfeederModule(config.birdfeeder)] : []),
    createJobsModule(jobs),
    createNotificationsModule({
      store: pushStore,
      publicKey: vapid?.publicKey ?? null,
      send:
        vapid && config.publicUrl
          ? createWebPushSender(vapid, config.publicUrl)
          : async () => {
              throw new Error('уведомления не настроены');
            },
      readSnapshot: createSnapshotReader(readRows),
    }),
  ];
}
