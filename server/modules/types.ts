import type {Router} from 'express';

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
  /** Вызывается перед остановкой сервера; на работу есть около секунды. */
  onShutdown?: () => Promise<void>;
}
