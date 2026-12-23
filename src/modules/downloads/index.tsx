import React, {useCallback, useEffect, useState} from 'react';
import {Download, Trash2} from 'lucide-react';
import {api, type DownloadItem} from '../../api/client';
import {useApp} from '../../context/AppContext';
import type {AppModule} from '../../types/module';
import {formatBytes, formatWhen} from '../../utils/format';

const card = 'surface-card animate-card-enter rounded-[22px] p-5 sm:p-6';
const muted = 'text-slate-500 dark:text-slate-400';
const field =
  'min-h-[44px] min-w-0 rounded-[12px] border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#0D9488] dark:border-white/[0.1] dark:bg-[#151B26] dark:text-[#EEF2F6]';

const isActive = (item: DownloadItem) => item.status === 'queued' || item.status === 'running';

/** Список загрузок; пока что-то качается, обновляется сам. */
function useDownloads() {
  const [items, setItems] = useState<DownloadItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(
    () =>
      api.downloads
        .list()
        .then((list) => {
          setItems(list);
          setError(null);
        })
        .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Список загрузок недоступен')),
    []
  );
  useEffect(() => {
    void reload();
  }, [reload]);
  const active = items?.some(isActive) ?? false;
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => void reload(), 2000);
    return () => window.clearInterval(timer);
  }, [active, reload]);
  return {items, error, reload, setItems};
}

const DownloadsWidget: React.FC = () => {
  const {items} = useDownloads();
  const running = items?.find(isActive);
  const ready = items?.filter((item) => item.status === 'done').length ?? 0;
  return (
    <div className="surface-card animate-card-enter flex h-full flex-col justify-between gap-3.5 rounded-[22px] p-5 transition-transform active:scale-[0.99]">
      <div className="flex items-center gap-2.5">
        <div className="flex h-9 w-9 items-center justify-center rounded-[12px] bg-[#0D9488]/10 text-[#0D9488] dark:bg-[#14B8A6]/12 dark:text-[#2DD4BF]">
          <Download className="h-[18px] w-[18px]" />
        </div>
        <span className="text-sm font-semibold text-slate-900 dark:text-[#EEF2F6]">Загрузки</span>
      </div>
      <div>
        <p className="text-2xl font-semibold tabular-nums text-slate-900 dark:text-[#EEF2F6]">
          {running ? (running.progress !== null ? `${Math.round(running.progress)} %` : 'Скачиваю…') : `${ready} готово`}
        </p>
        <p className={`mt-0.5 truncate text-xs ${muted}`}>
          {running ? (running.title ?? running.url) : 'Видео и звук по ссылке'}
        </p>
      </div>
    </div>
  );
};

const DownloadsScreen: React.FC = () => {
  const {showToast} = useApp();
  const {items, error, reload} = useDownloads();
  const [url, setUrl] = useState('');
  const [mode, setMode] = useState('video-720');
  const [busy, setBusy] = useState(false);

  const fail = (err: unknown) =>
    showToast({title: 'Не получилось', description: err instanceof Error ? err.message : undefined, variant: 'error'});

  const add = (event: React.FormEvent) => {
    event.preventDefault();
    const [format, quality = '720'] = mode.split('-');
    setBusy(true);
    api.downloads
      .add(url.trim(), format as DownloadItem['format'], quality)
      .then(() => {
        setUrl('');
        return reload();
      })
      .catch(fail)
      .finally(() => setBusy(false));
  };

  const remove = (item: DownloadItem) => {
    if (!window.confirm(isActive(item) ? 'Отменить загрузку?' : 'Удалить файл с сервера?')) return;
    api.downloads.remove(item.id).then(reload).catch(fail);
  };

  return (
    <div className="mx-auto flex max-w-[46rem] flex-col gap-4">
      <form onSubmit={add} className={card}>
        <h2 className="text-base font-semibold text-slate-900 dark:text-[#EEF2F6]">Скачать по ссылке</h2>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            type="url"
            required
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="Ссылка на ролик"
            aria-label="Ссылка на ролик"
            className={`${field} flex-1`}
          />
          <select value={mode} onChange={(event) => setMode(event.target.value)} aria-label="Что скачать" className={field}>
            <option value="video-480">Видео 480p</option>
            <option value="video-720">Видео 720p</option>
            <option value="video-1080">Видео 1080p</option>
            <option value="audio">Только звук, MP3</option>
          </select>
          <button type="submit" disabled={busy} className="min-h-[44px] shrink-0 rounded-[12px] bg-[#0D9488] px-4 text-sm font-medium text-white disabled:opacity-50 dark:bg-[#14B8A6] dark:text-[#071513]">
            Скачать
          </button>
        </div>
        <p className={`mt-2 text-xs leading-relaxed ${muted}`}>
          YouTube, TikTok, Instagram и другие сайты, которые понимает yt-dlp. Сервер скачивает ролик
          к себе, отсюда вы забираете готовый файл. Файлы до 2 ГБ, хранятся три дня, качаются по одному.
        </p>
      </form>

      {error && <p className="px-1 text-sm text-red-600 dark:text-red-400">{error}</p>}
      {items && items.length === 0 && <p className={`px-1 text-sm ${muted}`}>Загрузок пока не было.</p>}

      {items?.map((item) => (
        <div key={item.id} className={card}>
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-medium text-slate-900 dark:text-[#EEF2F6]">{item.title ?? item.url}</p>
              <p className={`mt-0.5 text-xs tabular-nums ${muted}`}>
                {item.format === 'audio' ? 'звук, MP3' : `видео ${item.quality}p`}
                {item.sizeBytes !== null && ` · ${formatBytes(item.sizeBytes)}`} · {formatWhen(item.createdAt)}
              </p>
            </div>
            {(item.mine || item.status !== 'running') && (
              <button type="button" onClick={() => remove(item)} aria-label={isActive(item) ? 'Отменить' : 'Удалить'} title={isActive(item) ? 'Отменить' : 'Удалить'} className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] ${muted} hover:text-red-600`}>
                <Trash2 className="h-5 w-5" />
              </button>
            )}
          </div>
          {isActive(item) && (
            <>
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-white/[0.08]">
                <div className="h-full rounded-full bg-[#0D9488] transition-[width] dark:bg-[#14B8A6]" style={{width: `${item.progress ?? 0}%`}} />
              </div>
              <p className={`mt-1.5 text-xs tabular-nums ${muted}`}>
                {item.message}
                {item.progress !== null && ` ${Math.round(item.progress)} %`}
              </p>
            </>
          )}
          {item.status === 'error' && <p className="mt-2 text-sm text-red-600 dark:text-red-400">{item.message}</p>}
          {item.status === 'done' && (
            <a href={api.downloads.fileUrl(item.id)} download={item.fileName ?? true} className="mt-3 inline-flex min-h-[44px] items-center gap-2 rounded-[12px] bg-slate-100 px-4 text-sm font-medium text-slate-900 dark:bg-white/[0.06] dark:text-[#EEF2F6]">
              <Download className="h-4 w-4" /> Забрать файл
            </a>
          )}
        </div>
      ))}
    </div>
  );
};

export const downloadsModule: AppModule = {
  id: 'downloads',
  title: 'Загрузки',
  icon: Download,
  Widget: DownloadsWidget,
  Screen: DownloadsScreen,
};
