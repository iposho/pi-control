import type {ServerConfig} from '../config.ts';
import {createClimateModule} from './climate/index.ts';
import {createSupabaseRowReader} from './climate/sensors.ts';
import {dockerModule} from './docker/index.ts';
import {systemModule} from './system/index.ts';
import type {ServerModule} from './types.ts';

/**
 * Единственный реестр серверных модулей.
 * Чтобы добавить раздел, создайте папку server/modules/<id>/ и добавьте одну строку ниже.
 */
export function createServerModules(
  config: Pick<ServerConfig, 'supabaseUrl' | 'supabaseAnonKey'>
): ServerModule[] {
  return [
    systemModule,
    dockerModule,
    createClimateModule(
      createSupabaseRowReader({supabaseUrl: config.supabaseUrl, anonKey: config.supabaseAnonKey})
    ),
  ];
}
