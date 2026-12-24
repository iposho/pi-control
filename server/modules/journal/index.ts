import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import express, {Router} from 'express';
import type {JournalEntry} from '../../../src/api/client.ts';
import {getUser, requireSuperuser} from '../../auth.ts';
import {sendError} from '../../errors.ts';
import type {ServerModule} from '../types.ts';

/** Сколько записей хранить: журнал — про последние дни, а не архив. */
export const JOURNAL_SIZE = 500;

const ID = /^[A-Za-z0-9_-]{6,60}$/;
const STATUSES = new Set(['running', 'success', 'error']);
const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max ? value.trim() : null;

export interface JournalStore {
  list(): JournalEntry[];
  /** Новая запись или новое состояние прежней: править запись может только её автор. */
  put(entry: JournalEntry): boolean;
  clear(): void;
}

/** Журнал в файле; filePath = null — только в памяти (тесты). */
export function createJournalStore(filePath: string | null): JournalStore {
  let entries: JournalEntry[] = [];
  if (filePath) {
    try {
      const stored = JSON.parse(readFileSync(filePath, 'utf8')) as JournalEntry[];
      if (Array.isArray(stored)) entries = stored.filter((entry) => typeof entry?.id === 'string');
    } catch {
      // Журнала ещё нет.
    }
  }
  const save = () => {
    if (!filePath) return;
    try {
      mkdirSync(path.dirname(filePath), {recursive: true});
      writeFileSync(filePath, JSON.stringify(entries));
    } catch (error) {
      console.error('[journal] не удалось сохранить:', error instanceof Error ? error.message : error);
    }
  };
  return {
    list: () => [...entries],
    put(entry) {
      const index = entries.findIndex((item) => item.id === entry.id);
      if (index >= 0) {
        if (entries[index].user !== entry.user) return false;
        // Время записи — когда действие началось, а не когда закончилось.
        entries[index] = {...entry, timestamp: entries[index].timestamp};
      } else {
        entries = [entry, ...entries].slice(0, JOURNAL_SIZE);
      }
      save();
      return true;
    },
    clear() {
      entries = [];
      save();
    },
  };
}

/** Общий журнал действий: что и кто делал с сервером, с любого устройства. */
export function createJournalModule(options: {store: JournalStore; now?: () => Date}): ServerModule {
  const now = options.now ?? (() => new Date());
  return {
    id: 'journal',
    title: 'Журнал',
    internal: true,
    createRouter() {
      const router = Router();
      router.use(express.json({limit: '4kb'}));

      /** GET /api/v1/journal — записи, новые сверху */
      router.get('/', (_req, res) => {
        res.json(options.store.list());
      });

      /** POST /api/v1/journal {id, action, module, status, result} — записать действие или его исход */
      router.post('/', (req, res) => {
        const body = (req.body ?? {}) as Record<string, unknown>;
        const action = text(body.action, 200);
        const module = text(body.module, 60);
        const result = typeof body.result === 'string' ? body.result.slice(0, 500) : '';
        if (typeof body.id !== 'string' || !ID.test(body.id) || !action || !module || !STATUSES.has(body.status as string)) {
          sendError(res, 400, 'BAD_REQUEST', 'Некорректная запись журнала');
          return;
        }
        const saved = options.store.put({
          id: body.id,
          action,
          module,
          status: body.status as JournalEntry['status'],
          result,
          timestamp: now().toISOString(),
          // Кто сделал, определяет сервер по входу, а не приложение.
          user: getUser(res).email,
        });
        if (!saved) {
          sendError(res, 403, 'FORBIDDEN', 'Это запись другого человека');
          return;
        }
        res.json({ok: true});
      });

      /** DELETE /api/v1/journal — очистить журнал */
      router.delete('/', requireSuperuser, (_req, res) => {
        options.store.clear();
        res.json({ok: true, message: 'Журнал очищен'});
      });

      return router;
    },
  };
}
