import {readFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import path from 'node:path';
import express from 'express';
import type {Express, NextFunction, Request, Response} from 'express';
import {createAuthMiddleware, getUser} from './auth.ts';
import type {TokenVerifier} from './auth.ts';
import type {Role} from './config.ts';
import {createMachineGuard} from './machine.ts';
import {sendError} from './errors.ts';
import type {ServerModule} from './modules/types.ts';
import {createSessionRouter} from './session.ts';
import type {AuthGateway} from './session.ts';

export interface AppOptions {
  verifier: TokenVerifier;
  gateway: AuthGateway;
  roles: ReadonlyMap<string, Role>;
  modules: ServerModule[];
  /** Папка с собранным фронтендом; null — только API. */
  staticDir: string | null;
  /** Личная шпаргалка по фразам: лежит вне git, по умолчанию data/voice.md. */
  voiceGuidePath?: string | URL;
  /** Ключ для программ на этом же сервере; не задан — адресов для них нет. */
  machineKey?: string | null;
}

export function createApp(options: AppOptions): Express {
  const app = express();
  app.disable('x-powered-by');
  // За туннелем Cloudflare адрес клиента приходит в заголовке от локального прокси.
  app.set('trust proxy', 'loopback');

  const api = express.Router();

  // Проверка живости без входа: не раскрывает ничего, кроме факта работы сервера.
  api.get('/health', (_req, res) => {
    res.json({ok: true});
  });

  // Вход, обновление сессии и выход доступны без входа.
  api.use('/auth', createSessionRouter({gateway: options.gateway, roles: options.roles}));

  // Адреса для cron-скриптов: без входа, по машинному ключу и только с самого сервера.
  const machine = express.Router();
  machine.use(createMachineGuard(options.machineKey ?? null));
  for (const module of options.modules) {
    if (module.createMachineRouter) machine.use(`/${module.id}`, module.createMachineRouter());
  }
  machine.use((_req, res) => {
    sendError(res, 404, 'NOT_FOUND', 'Такого адреса в API нет');
  });
  api.use('/hooks', machine);

  api.use(createAuthMiddleware(options.verifier, options.roles));

  /** GET /api/v1/me — кто вошёл и с какой ролью. */
  api.get('/me', (_req, res) => {
    const user = getUser(res);
    res.json({id: user.id, email: user.email, role: user.role});
  });

  /** GET /api/v1/voice-guide — шпаргалка по голосовым фразам; только после входа. */
  api.get('/voice-guide', (_req, res, next) => {
    readFile(options.voiceGuidePath ?? new URL('../data/voice.md', import.meta.url), 'utf8').then(
      (text) => res.json({text}),
      (error: NodeJS.ErrnoException) =>
        error.code === 'ENOENT' ? sendError(res, 404, 'NOT_FOUND', 'Шпаргалки на сервере нет') : next(error),
    );
  });

  /** GET /api/v1/modules — модули, доступные на сервере. */
  api.get('/modules', (_req, res) => {
    res.json(
      options.modules
        .filter((module) => !module.internal)
        .map((module) => ({id: module.id, title: module.title}))
    );
  });

  const routers = new Map<string, express.Router>();
  for (const module of options.modules) {
    const router = module.createRouter();
    routers.set(module.id, router);
    api.use(`/${module.id}`, router);
  }

  api.use((_req, res) => {
    sendError(res, 404, 'NOT_FOUND', 'Такого адреса в API нет');
  });

  app.use('/api/v1', api);

  // Адреса для внешних программ: вход не нужен, модуль сам проверяет свой ключ.
  // Запрос передаётся в адрес другого модуля от имени читателя без права что-либо менять.
  const forward = (moduleId: string, target: string, method = 'GET'): express.RequestHandler => (req, res, next) => {
    const router = routers.get(moduleId);
    if (!router || req.method !== method) {
      sendError(res, 404, 'NOT_FOUND', 'Такого адреса в API нет');
      return;
    }
    res.locals.user = {id: 'external-api', email: '', role: 'admin'};
    req.url = target;
    router(req, res, next);
  };
  for (const module of options.modules) {
    if (module.createPublicRouter) app.use(module.createPublicRouter({forward}));
  }
  app.use('/api', (_req, res) => {
    sendError(res, 404, 'NOT_FOUND', 'Такого адреса в API нет');
  });

  const staticDir = options.staticDir ? path.resolve(options.staticDir) : null;
  if (staticDir && existsSync(path.join(staticDir, 'index.html'))) {
    app.use(
      express.static(staticDir, {
        setHeaders(res, filePath) {
          if (filePath.endsWith('.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json');
          }
          // Service worker и страница не кэшируются нигде, включая Cloudflare:
          // иначе старый service worker часами отдаёт прежнюю версию приложения.
          if (filePath.endsWith('sw.js') || filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-store');
            res.setHeader('CDN-Cache-Control', 'no-store');
          }
        },
      })
    );
    // Любой другой адрес страницы отдаёт приложение: маршруты разбирает фронтенд.
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      // Запрос файла, которого нет (например, скрипт прошлой сборки), — это 404,
      // а не страница приложения под видом скрипта.
      if (path.extname(req.path) !== '') {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('CDN-Cache-Control', 'no-store');
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  }

  app.use((_req, res) => {
    sendError(res, 404, 'NOT_FOUND', 'Не найдено');
  });

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[server]', error);
    if (res.headersSent) return;
    sendError(res, 500, 'SERVER', 'Внутренняя ошибка сервера');
  });

  return app;
}
