import React, {useCallback, useEffect, useState} from 'react';
import {Download, Trash2} from 'lucide-react';
import {api, type DownloadItem, type DownloadTool} from '../../api/client';
import {useApp} from '../../context/AppContext';
import type {AppModule} from '../../types/module';
import {formatBytes, formatWhen, num, plural, withUnit} from '../../utils/format';

const card = 'surface-card ';
const muted = 'text-mute ';
const field =
  'min-h-[44px] min-w-0 rounded-ui border border-rule bg-paper px-3 text-sm text-ink outline-none focus:border-ink ';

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
    <div className="surface-card flex h-full flex-col justify-between gap-3.5">
      <div className="flex items-center gap-2.5">
        <div className="flex items-center text-ink">
          <Download className="h-[18px] w-[18px]" />
        </div>
        <span className="text-base font-bold text-ink">Загрузки</span>
      </div>
      <div>
        <p className="text-2xl font-bold tabular-nums text-ink">
          {running ? (running.progress !== null ? withUnit(Math.round(running.progress), '%') : 'Скачиваю…') : `${ready} готово`}
        </p>
        <p className={`mt-0.5 truncate text-xs ${muted}`}>
          {running ? (running.title ?? running.url) : 'Видео и звук по ссылке'}
        </p>
      </div>
    </div>
  );
};

/** Итог списка одной фразой: «Скачивается одна, готово 2 файла.» */
function downloadsSummary(items: DownloadItem[]): string {
  const active = items.filter(isActive).length;
  const ready = items.filter((item) => item.status === 'done').length;
  const failed = items.filter((item) => item.status === 'error').length;
  const parts = [
    active > 0 ? `${plural(active, 'скачивается', 'скачиваются', 'скачиваются')} ${num(active)}` : null,
    ready > 0 ? `${plural(ready, 'готов', 'готово', 'готово')} ${num(ready)} ${plural(ready, 'файл', 'файла', 'файлов')}` : null,
    failed > 0 ? `не ${plural(failed, 'скачалась', 'скачались', 'скачались')} ${num(failed)}` : null,
  ].filter(Boolean);
  const text = parts.join(', ');
  return text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}.` : '';
}

const DownloadsScreen: React.FC = () => {
  const {showToast, logAction} = useApp();
  const {items, error, reload} = useDownloads();
  const [tool, setTool] = useState<DownloadTool | null>(null);
  const [updating, setUpdating] = useState(false);

  useEffect(() => {
    // Версия — справка: не пришла, значит строки просто нет.
    api.downloads.tool().then(setTool).catch(() => {});
  }, []);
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

  const updateTool = () => {
    setUpdating(true);
    api.downloads
      .updateTool()
      .then((res) => {
        logAction({action: 'Обновление yt-dlp', module: 'Загрузки', status: 'success', result: res.message});
        showToast({title: res.message, variant: res.from === res.to ? 'info' : 'success'});
        setTool((prev) => (prev ? {...prev, version: res.to} : prev));
      })
      .catch((err: unknown) => {
        logAction({
          action: 'Обновление yt-dlp',
          module: 'Загрузки',
          status: 'error',
          result: err instanceof Error ? err.message : 'Не получилось',
        });
        fail(err);
      })
      .finally(() => setUpdating(false));
  };

  const remove = (item: DownloadItem) => {
    if (!window.confirm(isActive(item) ? 'Отменить загрузку?' : 'Удалить файл с сервера?')) return;
    api.downloads.remove(item.id).then(reload).catch(fail);
  };

  return (
    <div className="mx-auto flex max-w-[46rem] flex-col gap-4">
      <form onSubmit={add} className={card}>
        <h2 className="section-title text-ink">Скачать по ссылке</h2>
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
          <button type="submit" disabled={busy} className="min-h-[44px] shrink-0 rounded-ui bg-accent px-4 text-sm font-medium text-on-accent disabled:opacity-50">
            Скачать
          </button>
        </div>
        <p className={`mt-2 text-xs leading-relaxed ${muted}`}>
          YouTube, TikTok, Instagram и другие сайты, которые понимает yt-dlp. Сервер скачивает ролик
          к себе, отсюда вы забираете готовый файл. Файлы до 2 ГБ, хранятся три дня, качаются по одному.
        </p>
        {tool && (
          <div className={`mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs ${muted}`}>
            <span className="tabular-nums">
              {tool.version ? `Версия yt-dlp — ${tool.version}.` : 'Программа yt-dlp не отвечает: загрузки не пойдут.'}
              {tool.canUpdate && ' Если ролики перестали скачиваться, обновите её.'}
            </span>
            {tool.canUpdate && (
              <button
                type="button"
                disabled={updating || (items?.some(isActive) ?? false)}
                title={items?.some(isActive) ? 'Сначала дождитесь загрузки' : undefined}
                onClick={updateTool}
                className="min-h-[44px] bg-wash px-4 text-sm text-ink disabled:opacity-50"
              >
                {updating ? 'Обновляю…' : 'Обновить yt-dlp'}
              </button>
            )}
          </div>
        )}
      </form>

      {error && <p className="text-sm text-danger">{error}</p>}
      {items && items.length === 0 && (
        <p className={`text-sm ${muted}`}>Загрузок пока не было. Вставьте ссылку выше — готовый файл появится здесь.</p>
      )}
      {items && items.length > 0 && <p className="text-base text-ink">{downloadsSummary(items)}</p>}

      {items?.map((item) => (
        <div key={item.id} className={card}>
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-medium text-ink">{item.title ?? item.url}</p>
              <p className={`mt-0.5 text-xs tabular-nums ${muted}`}>
                {item.format === 'audio' ? 'звук, MP3' : `видео ${item.quality}p`}
                {item.sizeBytes !== null && ` · ${formatBytes(item.sizeBytes)}`} · {formatWhen(item.createdAt)}
              </p>
            </div>
            {(item.mine || item.status !== 'running') && (
              <button type="button" onClick={() => remove(item)} aria-label={isActive(item) ? 'Отменить' : 'Удалить'} title={isActive(item) ? 'Отменить' : 'Удалить'} className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-ui ${muted} hover:text-danger`}>
                <Trash2 className="h-5 w-5" />
              </button>
            )}
          </div>
          {isActive(item) && (
            <>
              <div className="mt-3 h-1.5 overflow-hidden bg-wash-2">
                <div className="h-full bg-ink transition-[width]" style={{width: `${item.progress ?? 0}%`}} />
              </div>
              <p className={`mt-1.5 text-xs tabular-nums ${muted}`}>
                {item.message}
                {item.progress !== null && ` ${withUnit(Math.round(item.progress), '%')}`}
              </p>
            </>
          )}
          {item.status === 'error' && <p className="mt-2 text-sm text-danger">{item.message}</p>}
          {item.status === 'done' && (
            <a href={api.downloads.fileUrl(item.id)} download={item.fileName ?? true} className="mt-3 inline-flex min-h-[44px] items-center gap-2 rounded-ui bg-wash px-4 text-sm font-medium text-ink">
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
