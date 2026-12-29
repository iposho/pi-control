import type {AppModule} from '../types/module';
import {systemModule} from './system';
import {climateModule} from './climate';
import {cameraModule} from './camera';
import {dockerModule} from './docker';
import {servicesModule} from './services';
import {mediaModule} from './media';
import {birdfeederModule} from './birdfeeder';
import {energyModule} from './energy';
import {assistantModule} from './assistant';
import {dailyModule} from './daily';
import {devicesModule} from './devices';
import {downloadsModule} from './downloads';
import {boardsModule} from './boards';
import {shoppingModule} from './shopping';

/**
 * Единственный реестр модулей приложения.
 * Главный экран и навигация строятся автоматически на основе этого массива.
 * Чтобы добавить новый раздел, создайте папку src/modules/<id>/ и добавьте одну строку ниже.
 */
export const modules: AppModule[] = [
  systemModule,
  climateModule,
  // Docker открывают каждый день — он в нижнем меню; камера — в «Ещё».
  dockerModule,
  cameraModule,
  servicesModule,
  mediaModule,
  birdfeederModule,
  energyModule,
  dailyModule,
  devicesModule,
  boardsModule,
  downloadsModule,
  shoppingModule,
  assistantModule,
];
