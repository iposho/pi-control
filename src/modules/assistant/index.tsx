import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Bot, Check, Paperclip, Send, Trash2, X} from 'lucide-react';
import {
  api,
  type AssistantAttachment,
  type AssistantEffort,
  type AssistantModels,
  type AssistantSession,
  type AssistantSessionSummary,
  type AssistantUsage,
} from '../../api/client';
import {WidgetSkeleton} from '../../components/States';
import {useApp} from '../../context/AppContext';
import {num, plural} from '../../utils/format';
import type {AppModule} from '../../types/module';

export const usd = (value: number) =>
  `${value.toLocaleString('ru-RU', {minimumFractionDigits: 2, maximumFractionDigits: value < 1 ? 3 : 2})}\u00a0$`;
const count = (value: number) => value.toLocaleString('ru-RU');

export const EFFORT_LABEL: Record<AssistantEffort, string> = {
  low: 'Быстро',
  medium: 'Обычно',
  high: 'Вдумчиво',
  xhigh: 'Очень вдумчиво',
  max: 'Максимум',
};

/** Глубина рассуждений словами — для строки под заголовком: «Claude Haiku, отвечает быстро». */
const EFFORT_PHRASE: Record<AssistantEffort, string> = {
  low: 'отвечает быстро',
  medium: 'рассуждает как обычно',
  high: 'рассуждает вдумчиво',
  xhigh: 'рассуждает очень вдумчиво',
  max: 'рассуждает по максимуму',
};

/** Примеры для пустого разговора: нажатие подставляет вопрос в поле, но не отправляет. */
const EXAMPLES = [
  'Что занимает диск?',
  'Почему греется процессор?',
  'Какие контейнеры едят больше всего памяти?',
];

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
  if (!usage) return <WidgetSkeleton />;
  const month = usage.month;
  return (
    <div className="surface-card">
      <div className="flex items-center gap-2.5">
        <Bot className="h-[18px] w-[18px]" />
        <span className="text-base font-bold text-ink">Помощник</span>
      </div>
      <p className="mt-3 text-xs text-mute">Потрачено за месяц</p>
      <p className="mt-0.5 text-3xl font-bold tabular-nums text-ink">
        {usd(month.costUsd)}
      </p>
      {usage.remainingUsd !== null && (
        <>
          <div className="mt-3 h-1.5 overflow-hidden bg-wash-2">
            <div
              className="h-full bg-ink"
              style={{width: `${Math.round((usage.remainingUsd / usage.creditUsd) * 100)}%`}}
            />
          </div>
          <p className="mt-1.5 text-xs text-mute tabular-nums">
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
            <dt className="text-mute">{label}</dt>
            <dd className="mt-0.5 text-sm font-medium tabular-nums text-ink">{value}</dd>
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
  // Настройки разговора и справка свёрнуты: до первого слова на экране одна серая строка, а не три списка.
  const [showModel, setShowModel] = useState(false);
  const [showSessions, setShowSessions] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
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
      setShowSessions(false);
    } catch (err) {
      fail(err);
    }
  };

  const startNew = () => {
    setState(null);
    setChoices({});
    setText('');
    setFiles([]);
    setShowSessions(false);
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

  const button = 'min-h-[44px] rounded-ui px-4 text-sm font-medium transition-colors disabled:opacity-50';
  const select =
    'min-h-[44px] w-full min-w-0 rounded-ui border border-rule bg-paper px-3 text-sm text-ink outline-none focus:border-ink disabled:opacity-60 ';
  // Пунктирная ссылка — действие на этом же экране; высота под палец.
  const action = 'link-action inline-flex min-h-[44px] items-center disabled:opacity-50';
  const defaultModel = models?.models[0]?.id ?? '';
  const currentModel = models?.models.find((model) => model.id === (state?.model ?? defaultModel));
  const currentProvider = currentModel?.provider;
  const dot = (
    <span aria-hidden="true" className="text-faint">
      ·
    </span>
  );

  // Кредиты считаются только по Anthropic. Если платили и другим провайдерам,
  // «потрачено X из кредитов» было бы неправдой — тогда остаток пишется отдельно.
  const credit = usage ? `${num(usage.creditUsd, Number.isInteger(usage.creditUsd) ? 0 : 2)}\u00a0$` : '';
  const otherProviders = usage?.providers.some((provider) => provider.id !== 'anthropic' && provider.monthCostUsd > 0) ?? false;
  const usageLine = !usage
    ? null
    : usage.remainingUsd === null
      ? `За месяц ${usd(usage.month.costUsd)}`
      : otherProviders
        ? `За месяц ${usd(usage.month.costUsd)}; кредитов Anthropic осталось ${usd(usage.remainingUsd)} из ${credit}`
        : `За месяц ${usd(usage.month.costUsd)} из ${credit}`;

  const putExample = (question: string) => {
    setText(question);
    textRef.current?.focus();
  };

  return (
    // Высота — почти весь экран, чтобы поле ввода стояло внизу и в пустом разговоре.
    // Отрицательный отступ снизу съедает запас main под нижнее меню: его место занимает само поле.
    <div
      className="mx-auto -mb-14 flex min-h-[calc(100dvh-12rem-env(safe-area-inset-top,0px))] max-w-[46rem] flex-col gap-4 lg:mb-0 lg:min-h-[calc(100dvh-13rem)]"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        void addFiles([...event.dataTransfer.files]);
      }}
    >
      <div className="-mt-3 flex flex-wrap items-center gap-x-2 text-sm text-mute">
        {models && currentModel && (
          <>
            <span>
              {currentModel.title}, {EFFORT_PHRASE[state?.effort ?? 'medium']}
            </span>
            {dot}
            <button type="button" aria-expanded={showModel} onClick={() => setShowModel((value) => !value)} className={action}>
              {showModel ? 'свернуть' : 'изменить'}
            </button>
          </>
        )}
        {list.length > 0 && (
          <>
            {models && currentModel && dot}
            <button type="button" aria-expanded={showSessions} onClick={() => setShowSessions((value) => !value)} className={action}>
              прошлые разговоры
            </button>
          </>
        )}
        {items.length > 0 && (
          <>
            {dot}
            <button type="button" onClick={startNew} className={action}>
              новый разговор
            </button>
          </>
        )}
      </div>

      {showModel && models && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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
          {items.length > 0 && (
            <p className="text-xs text-mute sm:col-span-2">
              Посреди разговора модель меняется только в пределах одного провайдера. Чтобы перейти к другому, начните новый разговор.
            </p>
          )}
        </div>
      )}

      {showSessions && (
        <div className="flex items-center gap-2">
          <select
            aria-label="Разговор"
            value={state?.id ?? ''}
            onChange={(event) => (event.target.value ? void open(event.target.value) : startNew())}
            className={select}
          >
            <option value="">Новый разговор</option>
            {list.map((session) => (
              <option key={session.id} value={session.id}>
                {session.title}
              </option>
            ))}
          </select>
          {state && (
            <button type="button" onClick={() => void remove()} disabled={working} aria-label="Удалить разговор" title="Удалить разговор" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-ui text-danger disabled:opacity-50">
              <Trash2 className="h-5 w-5" />
            </button>
          )}
        </div>
      )}

      {!configured && (
        <div className="surface-card text-sm text-mute">
          У выбранной модели нет ключа провайдера. Суперпользователь задаёт ключи в настройках, в разделе «Помощник»; можно выбрать модель подключённого провайдера.
        </div>
      )}

      {items.length === 0 && (
        <div className="text-base text-ink">
          <p className="text-mute">Спросите, например:</p>
          <ul>
            {EXAMPLES.map((question) => (
              <li key={question}>
                <button type="button" onClick={() => putExample(question)} className={`${action} text-left`}>
                  {question}
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-sm text-mute">
            Опасные действия помощник только предлагает, выполняете вы кнопкой.
          </p>
          <button type="button" aria-expanded={showHelp} onClick={() => setShowHelp((value) => !value)} className={`${action} text-sm`}>
            Что он умеет
          </button>
        </div>
      )}

      {items.length === 0 && showHelp && (
        <div className="surface-card text-sm leading-relaxed text-mute">
          <p>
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
          {usage && (
            <p className="mt-2 tabular-nums">
              Расход: сегодня {usd(usage.today.costUsd)}, за месяц {usd(usage.month.costUsd)},{' '}
              {count(usage.month.requests)}{'\u00a0'}
              {plural(usage.month.requests, 'обращение', 'обращения', 'обращений')}
              {usage.remainingUsd !== null && `, остаток ${usd(usage.remainingUsd)}`}. Подробности — в настройках, в разделе «Помощник».
            </p>
          )}
          {models && (
            <details className="mt-3">
              <summary className="min-h-[44px] cursor-pointer py-3 font-medium text-link">
                Модели и тарифы
              </summary>
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="text-mute">
                  <tr>
                    <th className="py-1.5 font-normal">Модель</th>
                    <th className="py-1.5 text-right font-normal">Вход</th>
                    <th className="py-1.5 text-right font-normal">Выход</th>
                  </tr>
                </thead>
                <tbody>
                  {models.models.map((model) => (
                    <tr key={model.id} className="border-t border-rule">
                      <td className="py-1.5">{model.title}</td>
                      <td className="py-1.5 text-right">{usd(model.input)}</td>
                      <td className="py-1.5 text-right">{usd(model.output)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-xs text-mute">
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
            <div key={item.id} className="ml-auto max-w-[85%] bg-wash px-4 py-2.5 text-sm text-ink">
              {item.attachments && item.attachments.length > 0 && (
                <p className="mb-1 text-xs opacity-80">📎 {item.attachments.join(', ')}</p>
              )}
              <p className="whitespace-pre-wrap break-words">{item.text}</p>
            </div>
          );
        }
        if (item.kind === 'assistant') {
          return (
            <div key={item.id} className="surface-card max-w-[92%] whitespace-pre-wrap break-words py-3 text-sm leading-relaxed text-ink">
              {item.text}
            </div>
          );
        }
        if (item.kind === 'thinking') {
          return (
            <details key={item.id} className="px-1 text-xs text-mute">
              <summary className="cursor-pointer py-1">Ход рассуждений</summary>
              <p className="mt-1 whitespace-pre-wrap border-l-2 border-rule pl-3 leading-relaxed">
                {item.text}
              </p>
            </details>
          );
        }
        if (item.kind === 'tool' || item.kind === 'note') {
          return (
            <p key={item.id} className="px-1 text-xs text-mute">
              {item.kind === 'tool' ? `Посмотрел: ${item.text.toLowerCase()}` : item.text}
            </p>
          );
        }
        const forbidden = item.superuserOnly === true && !isSuperuser;
        const chosen = choices[item.id];
        return (
          <div key={item.id} className="surface-card border border-warn">
            <p className="text-xs font-medium text-warn">
              {item.state === 'pending'
                ? 'Помощник предлагает действие'
                : item.state === 'done'
                  ? 'Выполнено'
                  : item.state === 'rejected'
                    ? 'Отклонено'
                    : 'Завершилось ошибкой'}
            </p>
            <p className="mt-1 text-[15px] font-medium text-ink">{item.text}</p>
            {item.state === 'pending' && (
              <>
                {forbidden && (
                  <p className="mt-2 text-xs text-mute">
                    Выполнить это может только суперпользователь.
                  </p>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy || forbidden}
                    onClick={() => void decide({...choices, [item.id]: true})}
                    className={`${button} inline-flex items-center gap-1.5 ${chosen === true ? 'bg-accent text-on-accent' : 'bg-accent text-on-accent '}`}
                  >
                    <Check className="h-4 w-4" /> Выполнить
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void decide({...choices, [item.id]: false})}
                    className={`${button} inline-flex items-center gap-1.5 bg-wash text-ink ${chosen === false ? 'ring-2 ring-mute' : ''}`}
                  >
                    <X className="h-4 w-4" /> Отклонить
                  </button>
                </div>
                {pending.length > 1 && chosen !== undefined && (
                  <p className="mt-2 text-xs text-mute">
                    Решите по остальным действиям — и помощник продолжит.
                  </p>
                )}
              </>
            )}
          </div>
        );
      })}

      {working && <p className="px-1 text-sm text-mute">Помощник работает…</p>}
      {state?.status === 'error' && state.error && (
        <p className="px-1 text-sm text-danger">{state.error}</p>
      )}

      {/* Поле ввода — главное на экране, оно всегда на виду: на телефоне прилипает над нижним меню
          (56 px, линейка и отступ под жест), на широком экране — к низу окна. */}
      <form
        onSubmit={send}
        className="sticky bottom-[calc(57px+env(safe-area-inset-bottom,0px))] z-30 -mx-4 mt-auto border-t border-rule bg-paper px-4 pt-3 pb-2 lg:bottom-0 lg:mx-0 lg:px-0 lg:pb-4"
      >
        {files.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {files.map((file, index) => (
              <span key={`${file.name}-${index}`} className="surface-card inline-flex max-w-full items-center gap-1 rounded-full py-1 pl-3 pr-1 text-xs text-ink">
                <span className="truncate">{file.name}</span>
                <button type="button" aria-label={`Убрать ${file.name}`} onClick={() => setFiles((prev) => prev.filter((_, i) => i !== index))} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full hover:bg-wash">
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
          <button type="button" aria-label="Приложить файл" title="Приложить файл" disabled={!configured || locked} onClick={() => fileRef.current?.click()} className="surface-card flex h-12 w-12 shrink-0 items-center justify-center rounded-ui text-mute disabled:opacity-50">
            <Paperclip className="h-5 w-5" />
          </button>
          <textarea
            ref={textRef}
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
            aria-label="Сообщение помощнику"
            placeholder={state?.status === 'waiting' ? 'Сначала решите по действиям выше' : 'Сообщение помощнику'}
            disabled={!configured || locked}
            className="surface-card min-h-[48px] min-w-0 flex-1 resize-none rounded-ui py-3 text-base text-ink outline-none focus:ring-2 focus:ring-ink disabled:opacity-60"
          />
          <button
            type="submit"
            aria-label="Отправить"
            disabled={!configured || locked || busy || (text.trim() === '' && files.length === 0)}
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-ui bg-accent text-on-accent disabled:opacity-50"
          >
            <Send className="h-5 w-5" />
          </button>
        </div>
        {usageLine && <p className="mt-2 text-xs text-mute tabular-nums">{usageLine}</p>}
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
