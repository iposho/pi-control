import type {ServerModule} from './types.ts';
import {systemModule} from './system/index.ts';

/**
 * Единственный реестр серверных модулей.
 * Чтобы добавить раздел, создайте папку server/modules/<id>/ и добавьте одну строку ниже.
 */
export const serverModules: ServerModule[] = [systemModule];
