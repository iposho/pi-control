import express, {Router} from 'express';
import type {Response} from 'express';
import type {ShoppingItem} from '../../../src/api/client.ts';
import {sendError} from '../../errors.ts';
import type {HomeAssistantConfig} from '../devices/homeassistant.ts';
import type {ServerModule} from '../types.ts';

const ENTITY = 'todo.shopping_list';

export function createShoppingModule(config: HomeAssistantConfig | null, fetchImpl: typeof fetch = fetch): ServerModule {
  const call = async (service: string, data: Record<string, unknown>, query = '') => {
    const response = await fetchImpl(`${config!.url}/api/services/todo/${service}${query}`, {
      method: 'POST',
      headers: {authorization: `Bearer ${config!.token}`, 'content-type': 'application/json'},
      body: JSON.stringify({entity_id: ENTITY, ...data}),
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) throw new Error(`Home Assistant ответил ${response.status}`);
    return response.json();
  };

  const list = async (): Promise<ShoppingItem[]> => {
    const body = (await call('get_items', {status: 'needs_action'}, '?return_response')) as {
      service_response?: Record<string, {items?: {uid: string; summary: string}[]}>;
    };
    return (body.service_response?.[ENTITY]?.items ?? []).map(({uid, summary}) => ({id: uid, title: summary}));
  };

  const run = async (res: Response, action: () => Promise<unknown>) => {
    if (!config) {
      sendError(res, 404, 'NOT_FOUND', 'Home Assistant не подключён');
      return;
    }
    try {
      res.json(await action());
    } catch (error) {
      console.error('[shopping]', error);
      sendError(res, 500, 'SERVER', 'Список покупок не отвечает');
    }
  };

  return {
    id: 'shopping',
    title: 'Покупки',
    createRouter() {
      const router = Router();
      router.use(express.json({limit: '2kb'}));

      /** GET /api/v1/shopping — что осталось купить */
      router.get('/', (_req, res) => run(res, async () => ({items: await list()})));

      /** POST /api/v1/shopping — добавить {title} */
      router.post('/', (req, res) => {
        const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 120) : '';
        if (!title) {
          sendError(res, 400, 'BAD_REQUEST', 'Напишите, что купить');
          return;
        }
        return run(res, async () => {
          await call('add_item', {item: title});
          return {items: await list()};
        });
      });

      /** POST /api/v1/shopping/done — отметить купленным {id} */
      router.post('/done', (req, res) => {
        const id = typeof req.body?.id === 'string' ? req.body.id : '';
        if (!id) {
          sendError(res, 400, 'BAD_REQUEST', 'Не указано, что куплено');
          return;
        }
        return run(res, async () => {
          await call('update_item', {item: id, status: 'completed'});
          return {items: await list()};
        });
      });

      /** POST /api/v1/shopping/undo — вернуть в список купленное по ошибке {id} */
      router.post('/undo', (req, res) => {
        const id = typeof req.body?.id === 'string' ? req.body.id : '';
        if (!id) {
          sendError(res, 400, 'BAD_REQUEST', 'Не указано, что вернуть');
          return;
        }
        return run(res, async () => {
          await call('update_item', {item: id, status: 'needs_action'});
          return {items: await list()};
        });
      });

      return router;
    },
  };
}
