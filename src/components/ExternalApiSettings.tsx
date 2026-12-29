import React, {useEffect, useState} from 'react';
import {api, type ExternalApiState} from '../api/client';
import {useApp} from '../context/AppContext';

const buttonClass =
  'min-h-[44px] rounded-ui px-4 text-sm font-medium transition-colors disabled:opacity-50';

/** Внешний API: адреса, которые читает сайт и другие программы. Каждую группу можно выключить. */
export const ExternalApiSettings: React.FC = () => {
  const {showToast} = useApp();
  const [state, setState] = useState<ExternalApiState | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmRenew, setConfirmRenew] = useState(false);

  useEffect(() => {
    let alive = true;
    api.external
      .get()
      .then((value) => alive && setState(value))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  if (!state) return null;

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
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

  const toggle = (id: string, title: string, enabled: boolean) =>
    run(async () => {
      setState(await api.external.setEnabled(id, enabled));
      showToast({title: `${title}: ${enabled ? 'включено' : 'выключено'}`, variant: 'success'});
    });

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      showToast({title: 'Ключ скопирован', variant: 'success'});
    } catch {
      showToast({title: 'Не удалось скопировать — выделите ключ вручную', variant: 'error'});
    }
  };

  const base = state.baseUrl ?? window.location.origin;

  return (
    <section className="surface-card">
      <h2 className="section-title text-ink">Внешний API</h2>
      <p className="mt-2 text-sm text-mute">
        Адреса для сайта и других программ: только чтение и команда «сделать снимок», по отдельному ключу. Выключенная группа
        отвечает так, будто адреса нет.
      </p>

      <ul className="mt-3 divide-y divide-rule">
        {state.groups.map((group) => (
          <li key={group.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 py-3">
            <div className="min-w-0">
              <p className="text-sm font-bold text-ink">{group.title}</p>
              <p className="mt-0.5 text-xs text-mute">{group.description}</p>
            </div>
            {state.canManage ? (
              <button
                type="button"
                role="switch"
                aria-checked={group.enabled}
                aria-label={group.title}
                disabled={busy}
                onClick={() => void toggle(group.id, group.title, !group.enabled)}
                className="flex h-11 w-14 shrink-0 items-center justify-end disabled:opacity-50"
              >
                <span
                  className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors ${
                    group.enabled ? 'bg-ink' : 'bg-faint'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-paper shadow ${
                      group.enabled ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </span>
              </button>
            ) : (
              <span className="shrink-0 pt-0.5 text-xs text-mute">
                {group.enabled ? 'включено' : 'выключено'}
              </span>
            )}
            {/* Адреса — списком, по одному в строке: метод отдельной колонкой, путь переносится целиком. */}
            <ul className="api-endpoints col-span-2 mt-1.5 space-y-1">
              {group.endpoints.map((endpoint) => {
                const [method, ...rest] = endpoint.split(' ');
                return (
                  <li key={endpoint} className="flex items-baseline gap-2 text-xs">
                    <span className="w-11 shrink-0 text-mute">{rest.length > 0 ? method : ''}</span>
                    <code className="api-path min-w-0 break-all text-ink">{rest.length > 0 ? rest.join(' ') : method}</code>
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>

      <h3 className="mt-3 text-sm font-bold text-ink">Как подключить</h3>
      <p className="mt-1 text-sm text-mute">
        Адрес: <span className="break-all font-mono-data text-[13px] text-ink">{base}</span>. Ключ
        передаётся паролем Basic-авторизации (логин любой) или заголовком{' '}
        <span className="font-mono-data text-[13px] text-ink">X-Api-Key</span>. Сейчас действует ключ{' '}
        <span className="font-mono-data text-[13px] text-ink">{state.keyHint}</span>.
      </p>

      {key && (
        <p className="mt-3 select-all break-all rounded-ui border border-rule bg-wash px-3 py-2 font-mono-data text-[13px] text-ink">
          {key}
        </p>
      )}

      {!state.canManage && (
        <p className="mt-2 text-xs text-mute">
          Включать адреса и видеть ключ может только суперпользователь.
        </p>
      )}

      {state.canManage && !confirmRenew && (
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const value = key ?? (await api.external.getKey()).key;
                setKey(value);
                await copy(value);
              })
            }
            className={`${buttonClass} bg-accent text-on-accent`}
          >
            Показать и скопировать ключ
          </button>
          {key && (
            <button type="button" onClick={() => setKey(null)} className={`${buttonClass} bg-wash text-ink`}>
              Скрыть
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => setConfirmRenew(true)}
            className={`${buttonClass} text-danger`}
          >
            Выпустить новый ключ
          </button>
        </div>
      )}

      {state.canManage && confirmRenew && (
        <div className="mt-4">
          <p className="text-sm text-ink">
            Прежний ключ сразу перестанет работать: сайт не получит данные, пока в его настройках не
            появится новый.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const result = await api.external.renewKey();
                  setKey(result.key);
                  setConfirmRenew(false);
                  setState(await api.external.get());
                  showToast({title: result.message, variant: 'success'});
                })
              }
              className={`${buttonClass} bg-danger text-on-accent`}
            >
              Выпустить новый
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmRenew(false)}
              className={`${buttonClass} bg-wash text-ink`}
            >
              Оставить прежний
            </button>
          </div>
        </div>
      )}
    </section>
  );
};
