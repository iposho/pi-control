import type {RequestHandler, Router} from 'express';

/** Что доступно адресам для внешних программ. */
export interface PublicContext {
  /**
   * Отдаёт ответ адреса другого модуля (`/api/v1/<moduleId><path>`). По умолчанию только на чтение;
   * изменяющий метод разрешается явно, для одного адреса.
   */
  forward: (moduleId: string, path: string, method?: 'GET' | 'POST') => RequestHandler;
}

/**
 * Серверный модуль. Маршруты модуля подключаются по адресу `/api/v1/<id>/...`
 * и всегда закрыты проверкой входа.
 */
export interface ServerModule {
  id: string;
  title: string;
  /** Служебный модуль: в списке `/api/v1/modules` не показывается. */
  internal?: boolean;
  createRouter: () => Router;
  /**
   * Адреса для программ на этом же сервере: `/api/v1/hooks/<id>/…`.
   * Вход не нужен, нужен машинный ключ; снаружи они недоступны.
   */
  createMachineRouter?: () => Router;
  /**
   * Адреса для внешних программ (сайт, виджеты). Подключаются в корень сайта, до проверки входа:
   * модуль сам проверяет свой ключ.
   */
  createPublicRouter?: (context: PublicContext) => Router;
  /** Вызывается перед остановкой сервера; на работу есть около секунды. */
  onShutdown?: () => Promise<void>;
}
