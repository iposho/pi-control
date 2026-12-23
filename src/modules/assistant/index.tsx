import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Bot, Check, Paperclip, Plus, Send, Trash2, X} from 'lucide-react';
import {
  api,
  type AssistantAttachment,
  type AssistantEffort,
  type AssistantModels,
  type AssistantSession,
  type AssistantSessionSummary,
  type AssistantUsage,
} from '../../api/client';
import {useApp} from '../../context/AppContext';
import type {AppModule} from '../../types/module';

export const usd = (value: number) =>
  `${value.toLocaleString('ru-RU', {minimumFractionDigits: 2, maximumFractionDigits: value < 1 ? 3 : 2})} $`;
const count = (value: number) => value.toLocaleString('ru-RU');

export const EFFORT_LABEL: Record<AssistantEffort, string> = {
  low: 'Быстро',
  medium: 'Обычно',
  high: 'Вдумчиво',
  xhigh: 'Очень вдумчиво',
  max: 'Максимум',
};

const MAX_FILES = 6;
const MAX_BYTES = 5 * 1024 * 1024;

/** Файл → вложение. Содержимое уходит на сервер в base64. */
function readFile(file: File): Promise<AssistantAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Не удалось прочитать «${file.name}»`));
    reader.onload = () =>
      resolve({
        name: file.name || `вставка-${new Date().toLocaleTimeString('ru-RU')}.png`,
        mediaType: file.type,
        data: String(reader.result).split(',')[1] ?? '',
      });
    reader.readAsDataURL(file);
  });
}

/** Блок на главной: сколько потрачено и сколько осталось. */
const AssistantWidget: React.FC = () => {
  const [usage, setUsage] = useState<AssistantUsage | null>(null);
  useEffect(() => {
    let alive = true;
    api.assistant
      .getUsage()
      .then((value) => alive && setUsage(value))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  if (!usage) return <p className="text-sm text-slate-500 dark:text-slate-400">Загружаю расход…</p>;
  const month = usage.month;
  return (
    <div>
      <p className="text-xs text-slate-500 dark:text-slate-400">Потрачено за месяц</p>
      <p className="mt-0.5 text-3xl font-semibold tabular-nums text-slate-900 dark:text-[#EEF2F6]">
        {usd(month.costUsd)}
      </p>
      {usage.remainingUsd !== null && (
        <>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-white/[0.08]">
            <div
              className="h-full rounded-full bg-[#0D9488] dark:bg-[#14B8A6]"
              style={{width: `${Math.round((usage.remainingUsd / usage.creditUsd) * 100)}%`}}
            />
          </div>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums dark:text-slate-400">
            Осталось {usd(usage.remainingUsd)} из {usd(usage.creditUsd)}
          </p>
        </>
      )}
      <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
        {(
          [
            ['Сегодня', usd(usage.today.costUsd)],
            ['Обращений', count(month.requests)],
            ['Токенов', count(month.input + month.cacheRead + month.cacheWrite + month.output)],
          ] as const
        ).map(([label, value]) => (
          <div key={label}>
            <dt className="text-slate-500 dark:text-slate-400">{label}</dt>
            <dd className="mt-0.5 text-sm font-medium tabular-nums text-slate-900 dark:text-[#EEF2F6]">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
};

const AssistantScreen: React.FC = () => {
  const {showToast} = useApp();
  const [list, setList] = useState<AssistantSessionSummary[]>([]);
  const [state, setState] = useState<AssistantSession | null>(null);
  const [ready, setReady] = useState(false);
  const [models, setModels] = useState<AssistantModels | null>(null);
  const [usage, setUsage] = useState<AssistantUsage | null>(null);
  const [isSuperuser, setIsSuperuser] = useState(false);
  const [text, setText] = useState('');
  const [files, setFiles] = useState<AssistantAttachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [choices, setChoices] = useState<Record<string, boolean>>({});
  const endRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const fail = useCallback(
    (err: unknown) =>
      showToast({
        title: 'Не получилось',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      }),
    [showToast]
  );

  const refreshList = useCallback(() => api.assistant.listSessions().then(setList).catch(() => {}), []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const sessions = await api.assistant.listSessions();
        if (!alive) return;
        setList(sessions);
        // Открывается последний разговор; если их нет — он создаётся при первом сообщении.
        if (sessions[0]) setState(await api.assistant.getSession(sessions[0].id));
      } catch (err) {
        fail(err);
      } finally {
        if (alive) setReady(true);
      }
    })();
    api.assistant.getModels().then((value) => alive && setModels(value)).catch(() => {});
    api.assistant.getUsage().then((value) => alive && setUsage(value)).catch(() => {});
    api.assistant.getSettings().then((value) => alive && setIsSuperuser(value.canEdit)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [fail]);

  // Ответ готовится на сервере и не зависит от страницы: пока он идёт, экран его опрашивает.
  const working = state?.status === 'working';
  const sessionId = state?.id;
  useEffect(() => {
    if (!working || !sessionId) return;
    const timer = window.setInterval(() => {
      api.assistant
        .getSession(sessionId)
        .then((value) => {
          setState((prev) => (prev?.id === value.id ? value : prev));
          if (value.status !== 'working') {
            api.assistant.getUsage().then(setUsage).catch(() => {});
            void refreshList();
          }
        })
        .catch(() => {});
    }, 1500);
    return () => window.clearInterval(timer);
  }, [working, sessionId, refreshList]);

  const itemCount = state?.items.length ?? 0;
  useEffect(() => {
    endRef.current?.scrollIntoView({block: 'end'});
  }, [itemCount, state?.status, sessionId]);

  const addFiles = async (incoming: File[]) => {
    const accepted: AssistantAttachment[] = [];
    for (const file of incoming) {
      if (files.length + accepted.length >= MAX_FILES) {
        showToast({title: `Не больше ${MAX_FILES} вложений`, variant: 'error'});
        break;
      }
      if (file.size > MAX_BYTES) {
        showToast({title: `«${file.name}» больше 5 МБ`, variant: 'error'});
        continue;
      }
      try {
        accepted.push(await readFile(file));
      } catch (err) {
        fail(err);
      }
    }
    if (accepted.length > 0) setFiles((prev) => [...prev, ...accepted]);
  };

  if (!ready) return null;

  const configured = state?.configured ?? true;
  const items = state?.items ?? [];
  const pending = items.filter((item) => item.kind === 'action' && item.state === 'pending');
  const locked = working || state?.status === 'waiting';

  const open = async (id: string) => {
    try {
      setState(await api.assistant.getSession(id));
      setChoices({});
    } catch (err) {
      fail(err);
    }
  };

  const startNew = () => {
    setState(null);
    setChoices({});
    setText('');
    setFiles([]);
  };

  const remove = async () => {
    if (!state || !window.confirm(`Удалить разговор «${state.title}»?`)) return;
    try {
      await api.assistant.deleteSession(state.id);
      const sessions = await api.assistant.listSessions();
      setList(sessions);
      setState(sessions[0] ? await api.assistant.getSession(sessions[0].id) : null);
    } catch (err) {
      fail(err);
    }
  };

  const patch = async (change: {model?: string; effort?: AssistantEffort}) => {
    try {
      const session = state ?? (await api.assistant.createSession());
      setState(await api.assistant.updateSession(session.id, change));
      void refreshList();
    } catch (err) {
      fail(err);
    }
  };

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    const message = text.trim();
    if ((!message && files.length === 0) || busy || locked) return;
    setBusy(true);
    try {
      const session = state ?? (await api.assistant.createSession());
      setState(await api.assistant.send(session.id, message, files));
      setText('');
      setFiles([]);
      void refreshList();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const decide = async (next: Record<string, boolean>) => {
    if (!state) return;
    setChoices(next);
    // Решения уходят на сервер, когда они есть по каждому предложенному действию.
    if (pending.some((item) => next[item.id] === undefined)) return;
    setBusy(true);
    try {
      setState(await api.assistant.decide(state.id, pending.map((item) => ({id: item.id, approve: next[item.id]}))));
    } catch (err) {
      fail(err);
    } finally {
      setChoices({});
      setBusy(false);
    }
  };

  const button = 'min-h-[44px] rounded-[12px] px-4 text-sm font-medium transition-colors disabled:opacity-50';
  const select =
    'min-h-[44px] min-w-0 rounded-[12px] border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#0D9488] disabled:opacity-60 dark:border-white/[0.1] dark:bg-[#151B26] dark:text-[#EEF2F6]';
  const defaultModel = models?.models[0]?.id ?? '';
  const currentProvider = models?.models.find((model) => model.id === (state?.model ?? defaultModel))?.provider;

  return (
    <div
      className="mx-auto flex max-w-[46rem] flex-col gap-4"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        void addFiles([...event.dataTransfer.files]);
      }}
    >
      <div className="flex items-center gap-2">
        <select
          aria-label="Разговор"
          value={state?.id ?? ''}
          onChange={(event) => (event.target.value ? void open(event.target.value) : startNew())}
          className={`${select} flex-1`}
        >
          <option value="">Новый разговор</option>
          {list.map((session) => (
            <option key={session.id} value={session.id}>
              {session.title}
            </option>
          ))}
        </select>
        <button type="button" onClick={startNew} aria-label="Новый разговор" title="Новый разговор" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] bg-slate-100 text-slate-800 dark:bg-white/[0.06] dark:text-slate-100">
          <Plus className="h-5 w-5" />
        </button>
        {state && (
          <button type="button" onClick={() => void remove()} disabled={working} aria-label="Удалить разговор" title="Удалить разговор" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] text-red-600 disabled:opacity-50 dark:text-red-400">
            <Trash2 className="h-5 w-5" />
          </button>
        )}
      </div>

      {models && (
        <div className="grid grid-cols-2 gap-2">
          <select aria-label="Модель" disabled={locked} value={state?.model ?? defaultModel} onChange={(event) => void patch({model: event.target.value})} className={select}>
            {models.providers.map((provider) => (
              <optgroup key={provider.id} label={provider.configured ? provider.title : `${provider.title} — нет ключа`}>
                {models.models
                  .filter((model) => model.provider === provider.id)
                  .map((model) => (
                    // Посреди разговора провайдера сменить нельзя: у каждого свой формат рассуждений.
                    <option key={model.id} value={model.id} disabled={!provider.configured || (items.length > 0 && provider.id !== currentProvider)}>
                      {model.title}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
          <select aria-label="Глубина рассуждений" disabled={locked} value={state?.effort ?? 'medium'} onChange={(event) => void patch({effort: event.target.value as AssistantEffort})} className={select}>
            {models.efforts.map((effort) => (
              <option key={effort} value={effort}>
                Рассуждения: {EFFORT_LABEL[effort].toLowerCase()}
              </option>
            ))}
          </select>
        </div>
      )}

      {usage && (
        <p className="text-xs text-slate-500 tabular-nums dark:text-slate-400">
          Сегодня {usd(usage.today.costUsd)} · за месяц {usd(usage.month.costUsd)} · {usage.month.requests} обращений
          {usage.remainingUsd !== null && ` · остаток ${usd(usage.remainingUsd)}`}
        </p>
      )}

      {!configured && (
        <div className="surface-card rounded-[22px] p-5 text-sm text-slate-600 dark:text-slate-300">
          У выбранной модели нет ключа провайдера. Суперпользователь задаёт ключи в настройках, в разделе «Помощник»; можно выбрать модель подключённого провайдера.
        </div>
      )}

      {items.length === 0 && (
        <div className="surface-card rounded-[22px] p-5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          <p className="font-medium text-slate-900 dark:text-[#EEF2F6]">Что умеет помощник</p>
          <p className="mt-2">
            Сам смотрит состояние сервера, контейнеры, службы, пакеты и журналы. Установку, удаление,
            перезапуск, очистку, обновление и перезагрузку только предлагает — каждое такое действие
            выполняется после вашей кнопки «Выполнить».
          </p>
          <p className="mt-2">
            К сообщению можно приложить снимок экрана, PDF или текстовый файл: кнопкой со скрепкой,
            вставкой из буфера или перетаскиванием.
          </p>
          <p className="mt-2">
            Модель можно менять посреди разговора, но только в пределах одного провайдера: чтобы
            перейти к другому, начните новый разговор. PDF принимает только Anthropic; картинки —
            модели Anthropic, DeepSeek Flash и Qwen, остальным вместо картинки уйдёт пометка, что она
            не передана.
          </p>
          {models && (
            <details className="mt-3">
              <summary className="min-h-[44px] cursor-pointer py-3 font-medium text-[#0D9488] dark:text-[#2DD4BF]">
                Модели и тарифы
              </summary>
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="py-1.5 font-normal">Модель</th>
                    <th className="py-1.5 text-right font-normal">Вход</th>
                    <th className="py-1.5 text-right font-normal">Выход</th>
                  </tr>
                </thead>
                <tbody>
                  {models.models.map((model) => (
                    <tr key={model.id} className="border-t border-slate-100 dark:border-white/[0.06]">
                      <td className="py-1.5">{model.title}</td>
                      <td className="py-1.5 text-right">{usd(model.input)}</td>
                      <td className="py-1.5 text-right">{usd(model.output)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                Цены за миллион токенов.{' '}
                {models.updatedAt
                  ? `Обновлены ${new Date(models.updatedAt).toLocaleDateString('ru-RU')}, обновляются раз в сутки.`
                  : 'Справочник пока недоступен, показаны встроенные цены.'}
              </p>
            </details>
          )}
        </div>
      )}

      {items.map((item) => {
        if (item.kind === 'user') {
          return (
            <div key={item.id} className="ml-auto max-w-[85%] rounded-[18px] bg-[#0D9488] px-4 py-2.5 text-sm text-white dark:bg-[#14B8A6] dark:text-[#071513]">
              {item.attachments && item.attachments.length > 0 && (
                <p className="mb-1 text-xs opacity-80">📎 {item.attachments.join(', ')}</p>
              )}
              <p className="whitespace-pre-wrap break-words">{item.text}</p>
            </div>
          );
        }
        if (item.kind === 'assistant') {
          return (
            <div key={item.id} className="surface-card max-w-[92%] whitespace-pre-wrap break-words rounded-[18px] px-4 py-3 text-sm leading-relaxed text-slate-800 dark:text-slate-100">
              {item.text}
            </div>
          );
        }
        if (item.kind === 'thinking') {
          return (
            <details key={item.id} className="px-1 text-xs text-slate-500 dark:text-slate-400">
              <summary className="cursor-pointer py-1">Ход рассуждений</summary>
              <p className="mt-1 whitespace-pre-wrap border-l-2 border-slate-200 pl-3 leading-relaxed dark:border-white/[0.1]">
                {item.text}
              </p>
            </details>
          );
        }
        if (item.kind === 'tool' || item.kind === 'note') {
          return (
            <p key={item.id} className="px-1 text-xs text-slate-500 dark:text-slate-400">
              {item.kind === 'tool' ? `Посмотрел: ${item.text.toLowerCase()}` : item.text}
            </p>
          );
        }
        const forbidden = item.superuserOnly === true && !isSuperuser;
        const chosen = choices[item.id];
        return (
          <div key={item.id} className="surface-card rounded-[18px] border border-amber-500/40 p-4">
            <p className="text-xs font-medium text-amber-600 dark:text-amber-400">
              {item.state === 'pending'
                ? 'Помощник предлагает действие'
                : item.state === 'done'
                  ? 'Выполнено'
                  : item.state === 'rejected'
                    ? 'Отклонено'
                    : 'Завершилось ошибкой'}
            </p>
            <p className="mt-1 text-[15px] font-medium text-slate-900 dark:text-[#EEF2F6]">{item.text}</p>
            {item.state === 'pending' && (
              <>
                {forbidden && (
                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                    Выполнить это может только суперпользователь.
                  </p>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy || forbidden}
                    onClick={() => void decide({...choices, [item.id]: true})}
                    className={`${button} inline-flex items-center gap-1.5 ${chosen === true ? 'bg-[#0B7A70] text-white' : 'bg-[#0D9488] text-white dark:bg-[#14B8A6] dark:text-[#071513]'}`}
                  >
                    <Check className="h-4 w-4" /> Выполнить
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void decide({...choices, [item.id]: false})}
                    className={`${button} inline-flex items-center gap-1.5 bg-slate-100 text-slate-800 dark:bg-white/[0.06] dark:text-slate-100 ${chosen === false ? 'ring-2 ring-slate-400' : ''}`}
                  >
                    <X className="h-4 w-4" /> Отклонить
                  </button>
                </div>
                {pending.length > 1 && chosen !== undefined && (
                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                    Решите по остальным действиям — и помощник продолжит.
                  </p>
                )}
              </>
            )}
          </div>
        );
      })}

      {working && <p className="px-1 text-sm text-slate-500 dark:text-slate-400">Помощник работает…</p>}
      {state?.status === 'error' && state.error && (
        <p className="px-1 text-sm text-red-600 dark:text-red-400">{state.error}</p>
      )}

      <form onSubmit={send} className="sticky bottom-2 pb-2">
        {files.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {files.map((file, index) => (
              <span key={`${file.name}-${index}`} className="surface-card inline-flex max-w-full items-center gap-1 rounded-full py-1 pl-3 pr-1 text-xs text-slate-700 dark:text-slate-200">
                <span className="truncate">{file.name}</span>
                <button type="button" aria-label={`Убрать ${file.name}`} onClick={() => setFiles((prev) => prev.filter((_, i) => i !== index))} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full hover:bg-slate-100 dark:hover:bg-white/10">
                  <X className="h-3.5 w-3.5" />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="flex items-end gap-2">
          <input
            ref={fileRef}
            type="file"
            multiple
            hidden
            accept="image/png,image/jpeg,image/gif,image/webp,application/pdf,text/*,.log,.json,.yml,.yaml,.md,.conf,.ini,.toml,.csv,.sh,.py,.js,.ts,.sql"
            onChange={(event) => {
              void addFiles([...(event.target.files ?? [])]);
              event.target.value = '';
            }}
          />
          <button type="button" aria-label="Приложить файл" title="Приложить файл" disabled={!configured || locked} onClick={() => fileRef.current?.click()} className="surface-card flex h-12 w-12 shrink-0 items-center justify-center rounded-[16px] text-slate-600 disabled:opacity-50 dark:text-slate-300">
            <Paperclip className="h-5 w-5" />
          </button>
          <textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) void send(event);
            }}
            onPaste={(event) => {
              // Снимок экрана или файл из буфера становится вложением.
              const pasted = [...event.clipboardData.files];
              if (pasted.length > 0) {
                event.preventDefault();
                void addFiles(pasted);
              }
            }}
            rows={1}
            maxLength={8000}
            placeholder={state?.status === 'waiting' ? 'Сначала решите по действиям выше' : 'Сообщение помощнику'}
            disabled={!configured || locked}
            className="surface-card min-h-[48px] flex-1 resize-none rounded-[16px] px-4 py-3 text-sm text-slate-900 outline-none focus:ring-2 focus:ring-[#0D9488] disabled:opacity-60 dark:text-[#EEF2F6]"
          />
          <button
            type="submit"
            aria-label="Отправить"
            disabled={!configured || locked || busy || (text.trim() === '' && files.length === 0)}
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[16px] bg-[#0D9488] text-white disabled:opacity-50 dark:bg-[#14B8A6] dark:text-[#071513]"
          >
            <Send className="h-5 w-5" />
          </button>
        </div>
      </form>
      <div ref={endRef} />
    </div>
  );
};

export const assistantModule: AppModule = {
  id: 'assistant',
  title: 'Помощник',
  icon: Bot,
  Widget: AssistantWidget,
  Screen: AssistantScreen,
};
