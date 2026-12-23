import React, {useEffect, useState} from 'react';
import {Music} from 'lucide-react';
import {api, type SpotifySettings as SpotifyState} from '../api/client';
import {useApp} from '../context/AppContext';

const inputClass =
  'mt-1 min-h-[44px] w-full rounded-[12px] border border-slate-200 bg-white px-3 font-mono-data text-[13px] text-slate-900 outline-none focus:border-[#0D9488] dark:border-white/[0.1] dark:bg-white/[0.04] dark:text-[#EEF2F6]';
const buttonClass =
  'min-h-[44px] rounded-[12px] px-4 text-sm font-medium transition-colors disabled:opacity-50';

/** Ключ Spotify: нужен, чтобы в «Медиа» показывались альбом и обложка трека. */
export const SpotifySettings: React.FC = () => {
  const {showToast} = useApp();
  const [state, setState] = useState<SpotifyState | null>(null);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    let alive = true;
    api.media
      .getSpotify()
      .then((value) => alive && setState(value))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  if (!state) return null;

  const run = async (action: () => Promise<{message: string}>, after?: () => void) => {
    setBusy(true);
    try {
      const result = await action();
      showToast({title: result.message, variant: 'success'});
      setState(await api.media.getSpotify());
      after?.();
    } catch (err) {
      showToast({
        title: 'Не получилось',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const showForm = state.canEdit && (!state.configured || editing);

  return (
    <section className="surface-card animate-card-enter rounded-[22px] p-5">
      <div className="flex items-center gap-2">
        <Music className="h-4 w-4 text-[#0D9488] dark:text-[#2DD4BF]" />
        <h2 className="text-base font-semibold text-slate-900 dark:text-[#EEF2F6]">Ключ Spotify</h2>
      </div>
      <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
        {state.configured
          ? `Подключён (Client ID ${state.clientIdHint}). В «Медиа» видны альбом и обложка трека.`
          : 'Не задан. Без него «Медиа» показывает название, исполнителя и обложку, но не альбом.'}
      </p>

      {!state.canEdit && (
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
          Менять ключ может только суперпользователь.
        </p>
      )}

      {state.canEdit && state.configured && !editing && (
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(api.media.testSpotify)}
            className={`${buttonClass} bg-[#0D9488] text-white dark:bg-[#14B8A6] dark:text-[#071513]`}
          >
            Проверить связь
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setEditing(true)}
            className={`${buttonClass} bg-slate-100 text-slate-800 dark:bg-white/[0.06] dark:text-slate-100`}
          >
            Заменить ключ
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(api.media.clearSpotify)}
            className={`${buttonClass} text-red-600 dark:text-red-400`}
          >
            Удалить
          </button>
        </div>
      )}

      {showForm && (
        <>
          <ol className="mt-4 list-decimal space-y-1.5 pl-5 text-sm text-slate-600 dark:text-slate-300">
            <li>
              Откройте{' '}
              <a
                href="https://developer.spotify.com/dashboard"
                target="_blank"
                rel="noreferrer"
                className="font-medium text-[#0D9488] underline dark:text-[#2DD4BF]"
              >
                developer.spotify.com/dashboard
              </a>{' '}
              и войдите своей учётной записью Spotify.
            </li>
            <li>
              Нажмите Create app. Название и описание — любые; в Redirect URIs впишите{' '}
              <code className="font-mono-data text-[12px]">http://127.0.0.1:8888/callback</code> — он
              не используется, но поле обязательное. В списке API отметьте Web API.
            </li>
            <li>
              В созданном приложении откройте Settings, скопируйте Client ID, затем нажмите View
              client secret и скопируйте Client secret.
            </li>
            <li>Вставьте оба значения ниже. Сервер сначала проверит их в Spotify и только потом сохранит.</li>
          </ol>

          <form
            className="mt-4 space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void run(
                () => api.media.saveSpotify(clientId.trim(), clientSecret.trim()),
                () => {
                  setClientId('');
                  setClientSecret('');
                  setEditing(false);
                }
              );
            }}
          >
            <label className="block text-xs text-slate-500 dark:text-slate-400">
              Client ID
              <input
                value={clientId}
                onChange={(event) => setClientId(event.target.value)}
                autoComplete="off"
                spellCheck={false}
                className={inputClass}
              />
            </label>
            <label className="block text-xs text-slate-500 dark:text-slate-400">
              Client secret
              <input
                type="password"
                value={clientSecret}
                onChange={(event) => setClientSecret(event.target.value)}
                autoComplete="off"
                className={inputClass}
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={busy || clientId.trim() === '' || clientSecret.trim() === ''}
                className={`${buttonClass} bg-[#0D9488] text-white dark:bg-[#14B8A6] dark:text-[#071513]`}
              >
                {busy ? 'Проверяю…' : 'Проверить и сохранить'}
              </button>
              {editing && (
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className={`${buttonClass} bg-slate-100 text-slate-800 dark:bg-white/[0.06] dark:text-slate-100`}
                >
                  Отмена
                </button>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Ключ хранится только на Raspberry Pi и в приложение обратно не передаётся.
            </p>
          </form>
        </>
      )}
    </section>
  );
};
