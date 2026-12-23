import path from 'node:path';
import type {ServerConfig} from '../config.ts';
import {createJobsModule, createJobStore} from '../jobs.ts';
import {createCameraModule} from './camera/index.ts';
import {createClimateModule} from './climate/index.ts';
import {createSupabaseRowReader} from './climate/sensors.ts';
import {dockerModule} from './docker/index.ts';
import {mediaModule} from './media/index.ts';
import {createSystemModule} from './system/index.ts';
import type {ServerModule} from './types.ts';

/**
 * Единственный реестр серверных модулей.
 * Чтобы добавить раздел, создайте папку server/modules/<id>/ и добавьте одну строку ниже.
 */
export function createServerModules(
  config: Pick<ServerConfig, 'supabaseUrl' | 'supabaseAnonKey' | 'camera'> & {
    /** null — задачи не сохраняются на диск (тесты). */
    dataDir: string | null;
  }
): ServerModule[] {
  const jobs = createJobStore(config.dataDir ? path.join(config.dataDir, 'jobs.json') : null);
  return [
    createSystemModule({jobs}),
    dockerModule,
    createClimateModule(
      createSupabaseRowReader({supabaseUrl: config.supabaseUrl, anonKey: config.supabaseAnonKey})
    ),
    createCameraModule(config.camera),
    mediaModule,
    createJobsModule(jobs),
  ];
}
