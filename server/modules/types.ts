import type {Router} from 'express';

/**
 * Серверный модуль. Маршруты модуля подключаются по адресу `/api/v1/<id>/...`
 * и всегда закрыты проверкой входа.
 */
export interface ServerModule {
  id: string;
  title: string;
  createRouter: () => Router;
}
