import React, {useEffect, useRef, useState} from 'react';
import {api, type BackupEntry, type BackupFile, type JobInfo} from '../../api/client';
import {useApp} from '../../context/AppContext';
import {formatBytes, formatWhen} from '../../utils/format';

import {entryName, parentDir} from './restore-words';

const BUTTON =
  'min-h-[44px] rounded-ui bg-wash px-4 text-sm font-medium text-ink transition-colors hover:bg-wash-2 disabled:opacity-50';

/**
 * «Достать из копии»: выбрать копию, найти в ней файл или папку и распаковать
 * в отдельную папку на сервере. Рабочие файлы при этом не трогаются.
 */
export const RestoreSection: React.FC<{files: BackupFile[]}> = ({files}) => {
  const {showToast} = useApp();
  const [archive, setArchive] = useState(files[0]?.name ?? '');
  const [indexed, setIndexed] = useState<boolean | null>(null);
  const [dir, setDir] = useState('');
  const [query, setQuery] = useState('');
  const [entries, setEntries] = useState<{entries: BackupEntry[]; more: boolean} | null>(null);
  const [job, setJob] = useState<JobInfo | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<BackupEntry | null>(null);
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);

  const fail = (error: unknown, title: string) =>
    showToast({title, description: error instanceof Error ? error.message : undefined, variant: 'error'});

  // Смена копии: узнаём, прочитано ли её оглавление.
  useEffect(() => {
    if (!archive) return;
    setIndexed(null);
    setEntries(null);
    setDir('');
    setQuery('');
    setDone(null);
    api.backups.getIndex(archive).then(
      (info) => alive.current && setIndexed(info.indexed),
      (error) => fail(error, 'Не удалось открыть копию')
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [archive]);

  // Содержимое папки или результаты поиска; поиск ждёт паузы в наборе.
  useEffect(() => {
    if (!archive || !indexed) return;
    const timer = window.setTimeout(
      () =>
        api.backups.listFiles(archive, {q: query.trim(), dir}).then(
          (found) => alive.current && setEntries(found),
          (error) => fail(error, 'Не удалось прочитать оглавление')
        ),
      query ? 350 : 0
    );
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [archive, indexed, dir, query]);

  /** Следит за задачей до конца и возвращает её итог. */
  const follow = async (jobId: string): Promise<JobInfo> => {
    for (;;) {
      const info = await api.jobs.get(jobId);
      if (!alive.current) return info;
      setJob(info);
      if (info.status === 'done' || info.status === 'failed') return info;
      await new Promise((resolve) => window.setTimeout(resolve, 2000));
    }
  };

  const run = async (start: () => Promise<{jobId: string}>, onDone: (info: JobInfo) => void) => {
    setDone(null);
    try {
      const {jobId} = await start();
      const info = await follow(jobId);
      if (!alive.current) return;
      setJob(null);
      if (info.status === 'done') onDone(info);
      else showToast({title: 'Не получилось', description: info.message, variant: 'error'});
    } catch (error) {
      setJob(null);
      fail(error, 'Не удалось запустить');
    }
  };

  if (files.length === 0) return null;
  const busy = job !== null;

  return (
    <div className="surface-card min-w-0">
      <h2 className="section-title text-ink">Достать из копии</h2>
      <p className="mt-2 text-sm text-mute">
        Файл или папка распаковываются в отдельную папку <span className="font-mono-data text-[13px]">~/restored</span>. Рабочие файлы не
        заменяются: вернуть на место вы решаете сами.
      </p>

      <label className="mt-3 block text-sm text-mute">
        Копия
        <select
          value={archive}
          disabled={busy}
          onChange={(event) => setArchive(event.target.value)}
          className="mt-1 block min-h-[44px] w-full rounded-ui border border-rule bg-paper px-2 text-sm text-ink"
        >
          {files.map((file) => (
            <option key={file.name} value={file.name}>
              {formatWhen(file.at)}, {formatBytes(file.sizeBytes)}
            </option>
          ))}
        </select>
      </label>

      {job && (
        <p role="status" className="mt-3 text-sm text-ink">
          {job.message}
        </p>
      )}
      {done && (
        <p role="status" className="mt-3 text-sm font-bold text-ink">
          {done}
        </p>
      )}

      {indexed === false && !busy && (
        <>
          <p className="mt-3 text-sm text-ink">
            Чтобы показать, что внутри, копию надо один раз прочитать целиком. Это минута-две, после этого поиск работает сразу.
          </p>
          <button type="button" onClick={() => void run(() => api.backups.buildIndex(archive), () => setIndexed(true))} className={`${BUTTON} mt-3`}>
            Прочитать оглавление
          </button>
        </>
      )}

      {indexed && (
        <>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Найти по имени: .env, docker-compose, фото…"
            aria-label="Поиск по копии"
            className="mt-3 block min-h-[44px] w-full rounded-ui border border-rule bg-paper px-3 text-sm text-ink outline-none focus:border-ink"
          />
          {!query && (
            <p className="mt-2 text-sm break-all text-mute">
              <span className="font-mono-data text-[13px]">/{dir}</span>
              {dir && (
                <button type="button" onClick={() => setDir(parentDir(dir))} className="link-action ml-3 min-h-[32px]">
                  на уровень выше
                </button>
              )}
            </p>
          )}
          {!entries ? (
            <p className="mt-2 text-sm text-mute">Читаю…</p>
          ) : entries.entries.length === 0 ? (
            <p className="mt-2 text-sm text-mute">{query ? 'Ничего не нашлось.' : 'Папка пуста.'}</p>
          ) : (
            <ul className="mt-1 divide-y divide-rule border-t border-rule text-sm">
              {entries.entries.map((entry) => (
                <li key={entry.path} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2">
                  {entry.isDir ? (
                    <button
                      type="button"
                      onClick={() => {
                        setQuery('');
                        setDir(entry.path);
                      }}
                      className="link min-h-[32px] min-w-0 text-left break-all"
                    >
                      {query ? entry.path : entryName(entry.path)}
                    </button>
                  ) : (
                    <span className="min-w-0 break-all text-ink">{query ? entry.path : entryName(entry.path)}</span>
                  )}
                  <button type="button" disabled={busy} onClick={() => setConfirming(entry)} className="link-action min-h-[32px] disabled:opacity-50">
                    достать
                  </button>
                </li>
              ))}
            </ul>
          )}
          {entries?.more && <p className="mt-2 text-xs text-mute">Показаны первые сто. Уточните поиск.</p>}
        </>
      )}

      {confirming && (
        <div role="dialog" aria-label="Достать из копии" className="mt-4 border-t border-ink pt-3">
          <p className="text-sm break-all text-ink">
            Достать {confirming.isDir ? 'папку' : 'файл'} <span className="font-mono-data text-[13px]">/{confirming.path}</span>?
          </p>
          <p className="mt-1 text-sm text-mute">Архив читается целиком — минута-две. Большая папка займёт столько же места на диске.</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <button
              type="button"
              className={BUTTON}
              onClick={() => {
                const target = confirming;
                setConfirming(null);
                void run(
                  () => api.backups.restore(archive, target.path),
                  (info) => setDone(info.message)
                );
              }}
            >
              Достать
            </button>
            <button type="button" onClick={() => setConfirming(null)} className="link-action min-h-[44px]">
              Отмена
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
