import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import express, {Router} from 'express';
import type {JournalEntry, JournalNote} from '../../../src/api/client.ts';
import {getUser, requireSuperuser} from '../../auth.ts';
import {sendError} from '../../errors.ts';
import type {ServerModule} from '../types.ts';

/** Сколько записей хранить: журнал — про последние дни, а не архив. */
export const JOURNAL_SIZE = 500;

const ID = /^[A-Za-z0-9_-]{6,60}$/;
const STATUSES = new Set(['running', 'success', 'error']);
const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max ? value.trim() : null;

/** Сколько заметок хранить; старые уходят первыми. */
export const NOTES_SIZE = 500;
/** Заметка привязана к записи журнала (j:) или к уведомлению (n:). */
const NOTE_KEY = /^[jn]:[A-Za-z0-9_-]{1,60}$/;

export interface NoteStore {
  all(): Record<string, JournalNote>;
  /** Пустой текст убирает заметку. */
  set(key: string, note: JournalNote | null): void;
  /** Убирает заметки к записям журнала: журнал очищен, привязывать их не к чему. */
  dropJournalNotes(): void;
}

export function createNoteStore(filePath: string | null): NoteStore {
  let notes: Record<string, JournalNote> = {};
  if (filePath) {
    try {
      const stored = JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, JournalNote>;
      if (stored && typeof stored === 'object' && !Array.isArray(stored)) notes = stored;
    } catch {
      // Заметок ещё нет.
    }
  }
  const save = () => {
    if (!filePath) return;
    try {
      mkdirSync(path.dirname(filePath), {recursive: true});
      writeFileSync(filePath, JSON.stringify(notes));
    } catch (error) {
      console.error('[journal] не удалось сохранить заметки:', error instanceof Error ? error.message : error);
    }
  };
  return {
    all: () => ({...notes}),
    set(key, note) {
      delete notes[key];
      if (note) {
        notes[key] = note;
        const keys = Object.keys(notes);
        for (const old of keys.slice(0, Math.max(0, keys.length - NOTES_SIZE))) delete notes[old];
      }
      save();
    },
    dropJournalNotes() {
      for (const key of Object.keys(notes)) if (key.startsWith('j:')) delete notes[key];
      save();
    },
  };
}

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
export function createJournalModule(options: {store: JournalStore; notes?: NoteStore; now?: () => Date}): ServerModule {
  const now = options.now ?? (() => new Date());
  const notes = options.notes ?? createNoteStore(null);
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

      /** GET /api/v1/journal/notes — заметки к записям журнала и уведомлениям */
      router.get('/notes', (_req, res) => {
        res.json(notes.all());
      });

      /** PUT /api/v1/journal/notes {key, text} — оставить заметку; пустой текст её убирает */
      router.put('/notes', (req, res) => {
        const body = (req.body ?? {}) as Record<string, unknown>;
        if (typeof body.key !== 'string' || !NOTE_KEY.test(body.key) || typeof body.text !== 'string' || body.text.length > 300) {
          sendError(res, 400, 'BAD_REQUEST', 'Некорректная заметка');
          return;
        }
        const noteText = body.text.trim();
        notes.set(body.key, noteText ? {text: noteText, user: getUser(res).email, at: now().toISOString()} : null);
        res.json({ok: true});
      });

      /** DELETE /api/v1/journal — очистить журнал */
      router.delete('/', requireSuperuser, (_req, res) => {
        options.store.clear();
        notes.dropJournalNotes();
        res.json({ok: true, message: 'Журнал очищен'});
      });

      return router;
    },
  };
}
