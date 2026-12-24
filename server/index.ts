import {createApp} from './app.ts';
import {createSupabaseVerifier} from './auth.ts';
import {ConfigError, loadConfig} from './config.ts';
import {createServerModules} from './modules/index.ts';
import {loadMachineKey} from './machine.ts';
import {createSupabaseGateway} from './session.ts';
import path from 'node:path';

function main(): void {
  let config;
  try {
    config = loadConfig(process.env);
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(`[config] ${error.message}`);
      process.exit(1);
    }
    throw error;
  }

  const serverModules = createServerModules(config);
  const app = createApp({
    verifier: createSupabaseVerifier({
      supabaseUrl: config.supabaseUrl,
      anonKey: config.supabaseAnonKey,
    }),
    gateway: createSupabaseGateway({
      supabaseUrl: config.supabaseUrl,
      anonKey: config.supabaseAnonKey,
    }),
    roles: config.roles,
    modules: serverModules,
    staticDir: config.staticDir,
    machineKey: config.dataDir ? loadMachineKey(path.join(config.dataDir, 'machine-key')) : null,
  });

  const server = app.listen(config.port, config.host, () => {
    console.log(
      `[server] Pi Control слушает http://${config.host}:${config.port}, ` +
        `модули: ${serverModules.map((module) => module.id).join(', ')}, ` +
        `пользователей в списке доступа: ${config.roles.size}`
    );
  });

  const shutdown = (signal: string) => {
    console.log(`[server] получен ${signal}, завершаю работу`);
    // Модули успевают попрощаться (сообщение об остановке); ждём их не дольше секунды.
    const farewell = Promise.allSettled(serverModules.map((module) => module.onShutdown?.()));
    const limit = new Promise((resolve) => setTimeout(resolve, 1000));
    void Promise.race([farewell, limit]).then(() => server.close(() => process.exit(0)));
    // Если соединения не закрылись сами, выходим принудительно.
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main();
