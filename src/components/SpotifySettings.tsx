import React, {useEffect, useState} from 'react';
import {X} from 'lucide-react';
import {api, type SpotifySettings as SpotifyState} from '../api/client';
import {useApp} from '../context/AppContext';

const inputClass =
  'mt-1 min-h-[44px] w-full rounded-ui border border-rule bg-paper px-3 font-mono-data text-[13px] text-ink outline-none focus:border-ink ';
const buttonClass =
  'min-h-[44px] rounded-ui px-4 text-sm font-medium transition-colors disabled:opacity-50';

/** Ключ Spotify: нужен, чтобы в «Медиа» показывались альбом и обложка трека. */
export const SpotifySettings: React.FC = () => {
  const {showToast} = useApp();
  const [state, setState] = useState<SpotifyState | null>(null);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [showGuide, setShowGuide] = useState(false);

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
    <section className="surface-card">
      <div className="flex items-center gap-2">
        <h2 className="section-title text-ink">Ключ Spotify</h2>
      </div>
      <p className="mt-2 text-sm text-mute">
        {state.configured
          ? `Подключён (Client ID ${state.clientIdHint}). В «Медиа» видны альбом и обложка трека.`
          : 'Не задан. Без него «Медиа» показывает название, исполнителя и обложку, но не альбом.'}{' '}
        {state.canEdit && (
          <button
            type="button"
            onClick={() => setShowGuide(true)}
            className="link-action text-ink"
          >
            Инструкция
          </button>
        )}
      </p>

      {!state.canEdit && (
        <p className="mt-2 text-xs text-mute">
          Менять ключ может только суперпользователь.
        </p>
      )}

      {state.canEdit && state.configured && !editing && (
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(api.media.testSpotify)}
            className={`${buttonClass} bg-accent text-on-accent `}
          >
            Проверить связь
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setEditing(true)}
            className={`${buttonClass} bg-wash text-ink `}
          >
            Заменить ключ
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(api.media.clearSpotify)}
            className={`${buttonClass} text-danger `}
          >
            Удалить
          </button>
        </div>
      )}

      {showForm && (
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
          <label className="block text-xs text-mute">
            Client ID
            <input
              value={clientId}
              onChange={(event) => setClientId(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              className={inputClass}
            />
          </label>
          <label className="block text-xs text-mute">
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
              className={`${buttonClass} bg-accent text-on-accent disabled:bg-wash disabled:text-faint disabled:shadow-none`}
            >
              {busy ? 'Проверяю…' : 'Проверить и сохранить'}
            </button>
            {editing && (
              <button
                type="button"
                onClick={() => setEditing(false)}
                className={`${buttonClass} bg-wash text-ink `}
              >
                Отмена
              </button>
            )}
          </div>
          <p className="text-xs text-mute">
            Ключ хранится только на Raspberry Pi и в приложение обратно не передаётся.
          </p>
        </form>
      )}

      {showGuide && (
        <div
          className="animate-backdrop fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Как получить ключ Spotify"
            className="sheet animate-sheet-up w-full max-w-lg rounded-t-ui sm:rounded-ui"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-ink">Как получить ключ Spotify</h3>
              <button
                type="button"
                aria-label="Закрыть"
                onClick={() => setShowGuide(false)}
                className="flex h-8 w-8 items-center justify-center rounded-ui text-mute hover:bg-wash hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-mute">
              <li>
                Откройте{' '}
                <a
                  href="https://developer.spotify.com/dashboard"
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-link underline"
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
              <li>Вставьте оба значения в форму. Сервер сначала проверит их в Spotify и только потом сохранит.</li>
            </ol>
            <div className="mt-4">
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className={`${buttonClass} bg-wash text-ink`}
              >
                Закрыть
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
