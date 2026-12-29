import os from 'node:os';
import path from 'node:path';
import type {ServerConfig} from '../config.ts';
import {createJobsModule, createJobStore} from '../jobs.ts';
import {findScheduledBackup} from './backups/running.ts';
import {createBackupsModule, readDriveFree} from './backups/index.ts';
import {realCrontab} from './backups/schedule.ts';
import {createBirdfeederModule} from './birdfeeder/index.ts';
import {readFile} from 'node:fs/promises';
import {createBoardsModule} from './boards/index.ts';
import {gatewayDeps, lanAddress} from './boards/firmware.ts';
import {createCameraModule} from './camera/index.ts';
import {createClimateModule} from './climate/index.ts';
import {createSupabaseRowReader} from './climate/sensors.ts';
import {bedroomEntities, createHaRoomReader, withHaBedroom} from './climate/ha-room.ts';
import {createDailyModule} from './daily/index.ts';
import {createMediaReader} from './devices/homeassistant.ts';
import {createDevicesModule, phoneUrlFromIp} from './devices/index.ts';
import {createExternalModule} from './external/index.ts';
import {createExternalStore} from './external/settings.ts';
import {createDownloadsModule} from './downloads/index.ts';
import {createEnergyModule} from './energy/index.ts';
import {createSocketsReader} from './energy/sockets.ts';
import {createDockerModule} from './docker/index.ts';
import {createHomeTools} from './assistant/home.ts';
import {createAssistantModule} from './assistant/index.ts';
import {createRealMediaModule} from './media/index.ts';
import {createWeekly, createWeeklyModule, readRootDisk} from './weekly/index.ts';
import {readTrends} from './climate/trends.ts';
import {readWeekDrops} from './boards/index.ts';
import type {EnergySummary} from '../../src/api/client.ts';
import {createTransferModule} from './transfer/index.ts';
import {createKettle} from './kettle/device.ts';
import {createKettleModule} from './kettle/index.ts';
import {createJournalModule, createJournalStore, createNoteStore} from './journal/index.ts';
import {createNotificationsModule} from './notifications/index.ts';
import {createWebPushSender, generateVapidKeys} from './notifications/push.ts';
import {createSnapshotReader} from './notifications/snapshot.ts';
import {createPushStore} from './notifications/store.ts';
import {createTelegramSender} from './notifications/telegram.ts';
import {createKumaReader, createKumaWeekReader, createServicesModule} from './services/index.ts';
import {createSystemModule} from './system/index.ts';
import type {ServerModule} from './types.ts';

/**
 * Единственный реестр серверных модулей.
 * Чтобы добавить раздел, создайте папку server/modules/<id>/ и добавьте одну строку ниже.
 */
export function createServerModules(
  config: Pick<ServerConfig, 'supabaseUrl' | 'supabaseAnonKey' | 'camera' | 'publicUrl' | 'birdfeeder' | 'energy'> &
    Partial<Pick<ServerConfig, 'backups' | 'homeAssistant' | 'telegram' | 'ytDlpCommand' | 'uptimeKumaDb' | 'esp32Gateway'>> & {
    /** null — задачи не сохраняются на диск (тесты). */
    dataDir: string | null;
  }
): ServerModule[] {
  const jobs = createJobStore(config.dataDir ? path.join(config.dataDir, 'jobs.json') : null);
  // Спальня читается из Home Assistant; остальные датчики — из базы показаний.
  const readRows = withHaBedroom(
    createSupabaseRowReader({supabaseUrl: config.supabaseUrl, anonKey: config.supabaseAnonKey}),
    config.homeAssistant ? createHaRoomReader(config.homeAssistant, bedroomEntities()) : null
  );

  let energySummary: (() => EnergySummary) | null = null;
  const weekly = createWeekly({
    dataDir: config.dataDir,
    sources: {
      trends: () => readTrends(readRows),
      energy: () => energySummary?.() ?? null,
      services: config.uptimeKumaDb ? createKumaWeekReader(config.uptimeKumaDb) : null,
      boards: readWeekDrops,
      disk: readRootDisk,
    },
  });

  // Push включается, только когда известен адрес сайта и есть где хранить ключи.
  const pushStore = createPushStore(config.dataDir ? path.join(config.dataDir, 'push.json') : null);
  const vapid = config.dataDir && config.publicUrl ? pushStore.vapid(generateVapidKeys) : null;

  // Платы скачивают прошивку по домашней сети, поэтому адрес шлюза — внутренний.
  const lan = lanAddress();
  const gatewayUrl = config.esp32Gateway ? (config.esp32Gateway.baseUrl ?? (lan ? `http://${lan}:3000` : null)) : null;

  const kettle = config.homeAssistant ? createKettle(config.homeAssistant) : null;

  return [
    createKettleModule({kettle, filePath: config.dataDir ? path.join(config.dataDir, 'kettle.json') : null}),
    createSystemModule({
      jobs,
      historyFile: config.dataDir ? path.join(config.dataDir, 'system-history.json') : null,
      dataDir: config.dataDir,
    }),
    createDockerModule(undefined, undefined, {jobs, dataDir: config.dataDir}),
    createServicesModule(config.uptimeKumaDb ? createKumaReader(config.uptimeKumaDb) : null),
    createClimateModule(readRows),
    createBoardsModule({
      jobs,
      ...(gatewayUrl && config.esp32Gateway
        ? {firmware: (boards) => gatewayDeps({envFile: config.esp32Gateway!.envFile, baseUrl: gatewayUrl}, boards, (file) => readFile(file, 'utf8'))}
        : {}),
    }),
    // Видео пишется только когда есть куда: без папки данных раздел «Видео» честно скажет, что записывать некуда.
    createCameraModule({
      ...config.camera,
      ...(config.dataDir ? {clipsDir: path.join(config.dataDir, 'camera-clips')} : {}),
    }),
    createAssistantModule({
      ...(config.homeAssistant ? {homeTools: createHomeTools({config: config.homeAssistant, kettle})} : {}),
      settingsFile: config.dataDir ? path.join(config.dataDir, 'assistant.json') : null,
      usageFile: config.dataDir ? path.join(config.dataDir, 'assistant-usage.json') : null,
      sessionsDir: config.dataDir ? path.join(config.dataDir, 'assistant-sessions') : null,
      pricesFile: config.dataDir ? path.join(config.dataDir, 'assistant-prices.json') : null,
    }),
    createRealMediaModule(
      config.dataDir ? path.join(config.dataDir, 'spotify.json') : null,
      config.dataDir ? path.join(config.dataDir, 'media-last-track.json') : null
    ),
    createEnergyModule({
      ...config.energy,
      filePath: config.dataDir ? path.join(config.dataDir, 'energy.json') : null,
      expose: (summary) => (energySummary = summary),
      ...(config.homeAssistant ? {readSockets: createSocketsReader(config.homeAssistant)} : {}),
      socketsFile: config.dataDir ? path.join(config.dataDir, 'energy-sockets.json') : null,
      settingsFile: config.dataDir ? path.join(config.dataDir, 'energy-settings.json') : null,
    }),
    ...(config.birdfeeder ? [createBirdfeederModule(config.birdfeeder)] : []),
    createDailyModule({readRows, filePath: config.dataDir ? path.join(config.dataDir, 'daily.json') : null}),
    createDevicesModule({
      filePath: config.dataDir ? path.join(config.dataDir, 'devices.json') : null,
      ...(config.homeAssistant ? {readMedia: createMediaReader(config.homeAssistant)} : {}),
      findPhone: async () => {
        const rows = await readRows('device_status', {select: 'local_ip', device_id: 'eq.phone', limit: '1'});
        return phoneUrlFromIp(rows[0]?.local_ip);
      },
    }),
    createExternalModule({
      store: createExternalStore(config.dataDir ? path.join(config.dataDir, 'external-api.json') : null),
      readRows,
      publicUrl: config.publicUrl ?? null,
    }),
    // Скачанные файлы лежат на диске, поэтому без папки данных раздела нет.
    ...(config.dataDir
      ? [createDownloadsModule({dir: path.join(config.dataDir, 'downloads'), command: config.ytDlpCommand})]
      : []),
    ...(config.backups
      ? [
          createBackupsModule({
            ...config.backups,
            jobs,
            // Расписание (crontab) трогаем только на настоящем сервере: без папки данных некуда сохранить прежнее.
            ...(config.dataDir
              ? {
                  crontab: realCrontab,
                  crontabBackupFile: path.join(config.dataDir, 'crontab.before-pi-control'),
                  indexDir: path.join(config.dataDir, 'backup-index'),
                  restoreDir: path.join(os.homedir(), 'restored'),
                }
              : {}),
          }),
        ]
      : []),
    // Копию по расписанию запускает cron: приложение о ней не знает, поэтому ищем сам процесс.
    createJobsModule(jobs, config.backups ? () => findScheduledBackup(config.backups!.command) : undefined),
    createWeeklyModule(weekly),
    createTransferModule(config.dataDir),
    createJournalModule({
      store: createJournalStore(config.dataDir ? path.join(config.dataDir, 'journal.json') : null),
      notes: createNoteStore(config.dataDir ? path.join(config.dataDir, 'journal-notes.json') : null),
    }),
    createNotificationsModule({
      store: pushStore,
      publicKey: vapid?.publicKey ?? null,
      send:
        vapid && config.publicUrl
          ? createWebPushSender(vapid, config.publicUrl)
          : async () => {
              throw new Error('уведомления не настроены');
            },
      readSnapshot: createSnapshotReader(readRows, {
        ...(kettle ? {readKettle: () => kettle.readyAt()} : {}),
        // Без папки данных (тесты) отчёт не собирается и не рассылается.
        ...(config.dataDir
          ? {
              readWeekly: async () => {
                const report = await weekly.tick();
                return report ? {day: report.day, text: report.headline} : null;
              },
            }
          : {}),
        // Место на Google Drive спрашивает rclone: без папки данных (тесты) и без настроенных копий его не зовём.
        ...(config.dataDir && config.backups?.quotaRemote
          ? {readDriveFree: () => readDriveFree(config.backups?.quotaRemote ?? '')}
          : {}),
      }),
      // В тестах (без папки данных) о запуске и остановке не сообщаем.
      ...(config.dataDir
        ? {
            lifecycle: {
              uptimeSeconds: () => os.uptime(),
              ...(config.telegram ? {telegram: createTelegramSender(config.telegram)} : {}),
            },
          }
        : {}),
    }),
  ];
}
