import type {AppModule} from '../types/module';
import {systemModule} from './system';
import {climateModule} from './climate';
import {cameraModule} from './camera';
import {dockerModule} from './docker';
import {mediaModule} from './media';
import {birdfeederModule} from './birdfeeder';
import {energyModule} from './energy';
import {assistantModule} from './assistant';

/**
 * Единственный реестр модулей приложения.
 * Главный экран и навигация строятся автоматически на основе этого массива.
 * Чтобы добавить новый раздел, создайте папку src/modules/<id>/ и добавьте одну строку ниже.
 */
export const modules: AppModule[] = [
  systemModule,
  climateModule,
  cameraModule,
  dockerModule,
  mediaModule,
  birdfeederModule,
  energyModule,
  assistantModule,
];
