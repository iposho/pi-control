import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Bot,
  ChevronDown,
  HelpCircle,
  MessageSquare,
  Mic,
  Paperclip,
  Plus,
  SlidersHorizontal,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  api,
  type AssistantAttachment,
  type AssistantEffort,
  type AssistantModels,
  type AssistantSession,
  type AssistantSessionSummary,
  type AssistantUsage,
} from '../../api/client';
import {ConfirmAction} from '../../components/ConfirmAction';
import {WidgetSkeleton} from '../../components/States';
import {useApp} from '../../context/AppContext';
import {plural} from '../../utils/format';
import type {AppModule} from '../../types/module';
import {Answer} from './Answer';
import {errorHint, groupItems, lookedSentence, type ServiceGroup} from './conversation';
import {rate, usageSentence, usd} from './money';
import {useVoiceInput} from './voice';

// Правило округления денег живёт в money.ts; отсюда оно по-прежнему доступно под старым именем.
export {usd};
const count = (value: number) => value.toLocaleString('ru-RU');

export const EFFORT_LABEL: Record<AssistantEffort, string> = {
  low: 'Быстро',
  medium: 'Обычно',
  high: 'Вдумчиво',
  xhigh: 'Очень вдумчиво',
  max: 'Максимум',
};

/**
 * Глубина рассуждений — хвост к названию модели: «Claude Haiku 5.5, думает дольше».
 * Обычную глубину не называем: норма не подписывается.
 */
const EFFORT_PHRASE: Record<AssistantEffort, string> = {
  low: ', отвечает быстро',
  medium: '',
  high: ', думает дольше',
  xhigh: ', думает долго',
  max: ', думает сколько нужно',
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
      {usage.creditApplies && usage.remainingUsd !== null && (
        <>
          <div className="mt-3 h-1.5 overflow-hidden bg-wash-2">
            <div
              className="h-full bg-ink"
              style={{width: `${Math.round((usage.remainingUsd / usage.creditUsd) * 100)}%`}}
            />
          </div>
          <p className="mt-1.5 text-xs text-mute tabular-nums">
            Кредит Anthropic: осталось {usd(usage.remainingUsd)} из {usd(usage.creditUsd)}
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

/** Компактный сворачиваемый блок: что помощник посмотрел и как рассуждал. */
const ServiceLine: React.FC<{group: ServiceGroup}> = ({group}) => {
  const [open, setOpen] = useState(false);
  const looked = lookedSentence(group.looked);
  const hasThinking = group.thinking.length > 0;

  if (!looked && !hasThinking) return null;

  return (
    <div className="my-1">
      {hasThinking ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="inline-flex max-w-full items-center gap-1.5 rounded-ui border border-rule bg-wash/60 px-2.5 py-1 text-left text-xs text-mute hover:bg-wash hover:text-ink"
        >
          <span className="truncate [overflow-wrap:anywhere]">
            {looked ?? 'Ход рассуждений'}
          </span>
          <span className="shrink-0 text-faint">·</span>
          <span className="shrink-0">{open ? 'Скрыть' : 'Рассуждения'}</span>
          <ChevronDown className={`h-3.5 w-3.5 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      ) : (
        <p className="inline-flex max-w-full items-center rounded-ui bg-wash/60 px-2.5 py-1 text-xs text-mute [overflow-wrap:anywhere]">
          {looked}
        </p>
      )}
      {open && hasThinking && (
        <div className="mt-2 space-y-2 rounded-ui border border-rule bg-wash/40 px-3 py-2.5 text-xs leading-relaxed text-mute [overflow-wrap:anywhere]">
          {group.thinking.map((step, index) => (
            <p key={index} className="whitespace-pre-wrap">
              {step}
            </p>
          ))}
        </div>
      )}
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
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const modelMenuRef = useRef<HTMLDivElement>(null);
  const sessionsMenuRef = useRef<HTMLDivElement>(null);

  // Заголовок уведомления называет, что именно не вышло; описание — что делать.
  const fail = useCallback(
    (title: string, err: unknown) => showToast({title, description: errorHint(err), variant: 'error'}),
    [showToast]
  );

  const voice = useVoiceInput({
    onText: setText,
    onError: (description) => showToast({title: 'Голосовой ввод не сработал', description, variant: 'error'}),
  });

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
        fail('Разговоры не загрузились', err);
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
    endRef.current?.scrollIntoView({block: 'end', behavior: 'smooth'});
  }, [itemCount, state?.status, sessionId]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollBottom(distance > 140);
  }, []);

  const scrollToBottom = useCallback(() => {
    endRef.current?.scrollIntoView({block: 'end', behavior: 'smooth'});
  }, []);

  useEffect(() => {
    if (!showModel && !showSessions) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (showModel && modelMenuRef.current && !modelMenuRef.current.contains(target)) {
        setShowModel(false);
      }
      if (showSessions && sessionsMenuRef.current && !sessionsMenuRef.current.contains(target)) {
        setShowSessions(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [showModel, showSessions]);

  // Поле растёт вместе с текстом до шести строк, дальше прокручивается: длинный вопрос виден целиком,
  // а разговор при этом не уезжает за край.
  useEffect(() => {
    const field = textRef.current;
    if (!field) return;
    const style = window.getComputedStyle(field);
    const line = Number.parseFloat(style.lineHeight) || 26;
    const padding = Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom);
    const limit = line * 6 + padding;
    field.style.height = 'auto';
    field.style.height = `${Math.min(field.scrollHeight, limit)}px`;
    field.style.overflowY = field.scrollHeight > limit ? 'auto' : 'hidden';
  }, [text, ready]);

  const shown = useMemo(() => groupItems(state?.items ?? []), [state?.items]);

  const defaultModel = models?.models[0]?.id ?? '';
  const currentModel = models?.models.find((model) => model.id === (state?.model ?? defaultModel));
  const currentProvider = currentModel?.provider;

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
      // Что модель не прочтёт, выясняется сразу, а не после отправки: PDF принимает только Anthropic,
      // картинки — модели с пометкой vision в списке моделей.
      if (currentModel && file.type === 'application/pdf' && currentModel.provider !== 'anthropic') {
        showToast({
          title: `${currentModel.title} не читает PDF`,
          description: 'Выберите модель Anthropic или приложите текстовый файл.',
          variant: 'error',
        });
        continue;
      }
      if (currentModel && file.type.startsWith('image/') && !currentModel.vision) {
        showToast({
          title: `${currentModel.title} не читает картинки`,
          description: 'Выберите другую модель или опишите словами, что на снимке.',
          variant: 'error',
        });
        continue;
      }
      try {
        accepted.push(await readFile(file));
      } catch (err) {
        fail('Файл не приложен', err);
      }
    }
    if (accepted.length > 0) setFiles((prev) => [...prev, ...accepted]);
  };

  if (!ready) return null;

  const configured = state?.configured ?? true;
  const items = state?.items ?? [];
  const pending = items.filter((item) => item.kind === 'action' && item.state === 'pending');
  const waiting = state?.status === 'waiting';
  const locked = working || waiting;

  const open = async (id: string) => {
    try {
      setState(await api.assistant.getSession(id));
      setChoices({});
      setShowSessions(false);
    } catch (err) {
      fail('Разговор не открылся', err);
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
    if (!state) return;
    setDeleting(true);
    try {
      await api.assistant.deleteSession(state.id);
      const sessions = await api.assistant.listSessions();
      setList(sessions);
      setState(sessions[0] ? await api.assistant.getSession(sessions[0].id) : null);
    } catch (err) {
      fail('Разговор не удалён', err);
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  const patch = async (change: {model?: string; effort?: AssistantEffort}) => {
    try {
      const session = state ?? (await api.assistant.createSession());
      setState(await api.assistant.updateSession(session.id, change));
      void refreshList();
    } catch (err) {
      fail('Модель не изменилась', err);
    }
  };

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    if (voice.listening) voice.stop();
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
      fail('Сообщение не отправлено', err);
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
      fail('Решение не отправлено', err);
    } finally {
      setChoices({});
      setBusy(false);
    }
  };

  const button = 'min-h-[44px] rounded-ui px-4 text-sm font-medium disabled:opacity-50';
  const select =
    'min-h-[44px] w-full min-w-0 rounded-ui border border-rule bg-paper px-3 text-sm text-ink outline-none focus:border-ink disabled:opacity-60 ';
  // Пунктирная ссылка — действие на этом же экране; высота под палец.
  const action = 'link-action inline-flex min-h-[44px] items-center disabled:opacity-50';
  const providerTitle = models?.providers.find((provider) => provider.id === currentProvider)?.title;
  const anyProvider = models?.providers.some((provider) => provider.configured) ?? false;
  const modelName = currentModel?.title ?? 'выбранной модели';
  const currentSpend = usage?.providers.find((provider) => provider.id === currentProvider);
  // Кредит — только про Anthropic: при модели другого провайдера показываем его собственный расход.
  const usageLine = !usage
    ? null
    : currentProvider && currentProvider !== 'anthropic' && currentSpend
      ? `В этом месяце у ${currentSpend.title} потрачено ${usd(currentSpend.monthCostUsd)}`
      : usageSentence({
        anthropicCostUsd: usage.providers.find((provider) => provider.id === 'anthropic')?.monthCostUsd ?? 0,
        remainingUsd: usage.remainingUsd,
        creditUsd: usage.creditUsd,
        others: usage.providers.filter((provider) => provider.id !== 'anthropic' && provider.monthCostUsd > 0),
      });

  const putExample = (question: string) => {
    setText(question);
    textRef.current?.focus();
  };

  const chooseModel = (
    <button type="button" onClick={() => setShowModel(true)} className="link-action">
      выберите другую модель
    </button>
  );

  return (
    <div
      className="-mt-2 -mb-24 flex h-[calc(100dvh-9.25rem-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px))] w-full flex-col lg:mt-0 lg:mb-0 lg:h-[calc(100dvh-10rem)]"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        void addFiles([...event.dataTransfer.files]);
      }}
    >
      {/* Верхняя панель чата: выбор разговора, новый чат, справка */}
      <div className="relative z-20 flex shrink-0 items-center justify-between gap-2 border-b border-rule pb-1.5">
        <div className="relative min-w-0 flex-1" ref={sessionsMenuRef}>
          {list.length > 0 ? (
            <button
              type="button"
              aria-expanded={showSessions}
              onClick={() => {
                setShowSessions((value) => !value);
                setShowModel(false);
              }}
              className="inline-flex max-w-full items-center gap-1.5 rounded-ui px-2 py-1.5 text-sm font-medium text-ink hover:bg-wash"
            >
              <MessageSquare className="h-4 w-4 shrink-0 text-mute" />
              <span className="truncate">{state?.title || 'Новый разговор'}</span>
              <ChevronDown className={`h-4 w-4 shrink-0 text-mute transition-transform ${showSessions ? 'rotate-180' : ''}`} />
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-1 py-1.5 text-sm font-medium text-mute">
              <MessageSquare className="h-4 w-4 shrink-0" />
              Новый разговор
            </span>
          )}

          {showSessions && list.length > 0 && (
            <div className="absolute left-0 top-full z-30 mt-1.5 w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-ui border border-rule bg-paper shadow-lg">
              <div className="max-h-64 overflow-y-auto py-1">
                <button
                  type="button"
                  onClick={startNew}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-ink hover:bg-wash"
                >
                  <Plus className="h-4 w-4 shrink-0 text-mute" />
                  <span>Новый разговор</span>
                </button>
                <div className="my-1 border-t border-rule" />
                {list.map((session) => {
                  const active = session.id === state?.id;
                  return (
                    <button
                      key={session.id}
                      type="button"
                      onClick={() => void open(session.id)}
                      className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm ${
                        active ? 'bg-accent font-medium text-on-accent' : 'text-ink hover:bg-wash'
                      }`}
                    >
                      <span className="truncate">{session.title}</span>
                    </button>
                  );
                })}
              </div>
              {state && (
                <div className="border-t border-rule p-1">
                  <button
                    type="button"
                    disabled={working}
                    onClick={() => {
                      setShowSessions(false);
                      setConfirmDelete(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-ui px-2.5 py-2 text-left text-sm text-danger hover:bg-wash disabled:opacity-50"
                  >
                    <Trash2 className="h-4 w-4 shrink-0" />
                    <span>Удалить этот разговор</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {items.length > 0 && (
            <button
              type="button"
              onClick={startNew}
              title="Новый разговор"
              aria-label="Новый разговор"
              className="inline-flex h-9 items-center gap-1.5 rounded-ui px-2.5 text-sm text-ink hover:bg-wash"
            >
              <Plus className="h-4 w-4 shrink-0" />
              <span className="hidden sm:inline">Новый</span>
            </button>
          )}
          <button
            type="button"
            aria-expanded={showHelp}
            aria-label="Что умеет помощник"
            title="Что умеет помощник"
            onClick={() => setShowHelp((value) => !value)}
            className={`inline-flex h-9 w-9 items-center justify-center rounded-ui ${
              showHelp ? 'bg-wash text-ink' : 'text-mute hover:bg-wash hover:text-ink'
            }`}
          >
            <HelpCircle className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Предупреждение о ключе */}
      {!configured && (
        <div className="mt-3 shrink-0 rounded-ui border border-warn/40 bg-wash px-3.5 py-2.5 text-sm text-ink">
          {isSuperuser ? (
            <>
              Помощник не ответит: для {modelName} не задан ключ{providerTitle ? ` ${providerTitle}` : ''}. Задайте ключ{' '}
              <a href="#/settings" className="link">
                в настройках
              </a>
              {anyProvider ? <> или {chooseModel}.</> : '.'}
            </>
          ) : (
            <>
              Помощник не ответит: для {modelName} не задан ключ. Попросите суперпользователя задать его
              {anyProvider ? <> или {chooseModel}.</> : '.'}
            </>
          )}
        </div>
      )}

      {/* Справка (свёрнутая по умолчанию) */}
      {showHelp && (
        <div className="mt-3 max-h-60 shrink-0 overflow-y-auto rounded-ui border border-rule bg-wash/60 p-3.5 text-sm leading-relaxed text-ink">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="font-bold">Что умеет помощник</span>
            <button
              type="button"
              aria-label="Закрыть справку"
              onClick={() => setShowHelp(false)}
              className="flex h-7 w-7 items-center justify-center rounded-ui text-mute hover:bg-wash hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <p>
            Сам смотрит состояние сервера, контейнеры, службы, пакеты и журналы. Установку, удаление,
            перезапуск, очистку, обновление и перезагрузку только предлагает: действие выполнится,
            когда вы нажмёте «Выполнить».
          </p>
          <p className="mt-2">
            К сообщению можно приложить снимок экрана, PDF или текстовый файл: кнопкой со скрепкой,
            вставкой из буфера или перетаскиванием.
          </p>
          <p className="mt-2 text-mute">Модель меняется посреди разговора только в пределах одного провайдера.</p>
          {usage && (
            <p className="mt-2 tabular-nums text-mute">
              Расход: сегодня {usd(usage.today.costUsd)}, в этом месяце {usd(usage.month.costUsd)},{' '}
              {count(usage.month.requests)}{'\u00a0'}
              {plural(usage.month.requests, 'обращение', 'обращения', 'обращений')}
              {usage.creditApplies && usage.remainingUsd !== null && `, остаток кредита Anthropic ${usd(usage.remainingUsd)}`}. Подробности — в настройках, в разделе «Помощник».
            </p>
          )}
          {models && (
            <details className="mt-2">
              <summary className="cursor-pointer py-1 font-medium text-link">
                Модели и тарифы
              </summary>
              <table className="mt-1 w-full text-left text-xs tabular-nums">
                <thead className="text-mute">
                  <tr>
                    <th className="py-1.5 font-normal">Модель</th>
                    <th className="py-1.5 text-right font-normal">За вопрос</th>
                    <th className="py-1.5 text-right font-normal">За ответ</th>
                  </tr>
                </thead>
                <tbody>
                  {models.models.map((model) => (
                    <tr key={model.id} className="border-t border-rule">
                      <td className="py-1.5">{model.title}</td>
                      <td className="py-1.5 text-right">{rate(model.input)}</td>
                      <td className="py-1.5 text-right">{rate(model.output)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-xs text-mute">
                Цены в долларах за миллион токенов.{' '}
                {models.updatedAt
                  ? `Обновлены ${new Date(models.updatedAt).toLocaleDateString('ru-RU')}, обновляются раз в сутки.`
                  : 'Справочник пока недоступен, показаны встроенные цены.'}
              </p>
            </details>
          )}
        </div>
      )}

      {/* Прокручиваемая область сообщений */}
      <div className="relative min-h-0 flex-1">
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          className="h-full overflow-y-auto overscroll-contain px-0.5 py-2 pr-1 sm:py-3"
        >
          {items.length === 0 ? (
            <div className="flex min-h-full flex-col items-center justify-center py-6 text-center">
              <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-wash text-ink">
                <Bot className="h-5 w-5" />
              </div>
              <h2 className="text-lg font-bold text-ink">Спросите о сервере</h2>
              <p className="mt-1 max-w-md text-sm text-mute">
                Помощник сам посмотрит состояние системы, контейнеры и журналы. Опасное действие он предложит, а выполните его вы.
              </p>
              <div className="mt-5 flex w-full max-w-lg flex-wrap justify-center gap-2">
                {EXAMPLES.map((question) => (
                  <button
                    key={question}
                    type="button"
                    onClick={() => putExample(question)}
                    className="rounded-ui border border-rule bg-paper px-3 py-2 text-left text-sm text-ink hover:border-ink hover:bg-wash"
                  >
                    {question}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex min-w-0 flex-col gap-2.5 pb-1 sm:gap-3">
              {shown.map((item, index) => {
                if (item.kind === 'service') {
                  return (
                    <div key={item.id} className="sm:pl-9">
                      <ServiceLine group={item} />
                    </div>
                  );
                }
                if (item.kind === 'user') {
                  return (
                    <div key={item.id} className={`flex justify-end ${index === 0 ? '' : 'mt-1'}`}>
                      <div className="max-w-[88%] rounded-2xl rounded-br-sm bg-wash px-3.5 py-2 text-[15px] leading-snug text-ink sm:max-w-[85%] sm:px-4 sm:py-2.5 sm:text-base sm:leading-relaxed">
                        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{item.text}</p>
                        {item.attachments && item.attachments.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {item.attachments.map((name, i) => (
                              <span
                                key={`${name}-${i}`}
                                className="inline-flex max-w-full items-center rounded-ui border border-rule bg-paper px-2 py-0.5 text-xs text-mute"
                              >
                                <Paperclip className="mr-1 h-3 w-3 shrink-0" />
                                <span className="truncate">{name}</span>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                }
                if (item.kind === 'assistant') {
                  const continues = shown[index - 1]?.kind === 'assistant';
                  return (
                    <div key={item.id} className="flex items-start gap-2.5">
                      <div className={`mt-0.5 hidden h-7 w-7 shrink-0 items-center justify-center rounded-full bg-wash text-ink sm:flex ${continues ? 'invisible' : ''}`}>
                        <Bot className="h-4 w-4" />
                      </div>
                      <div className="min-w-0 flex-1 sm:pt-0.5">
                        <Answer text={item.text} />
                      </div>
                    </div>
                  );
                }
                if (item.kind === 'note') {
                  return (
                    <p key={item.id} className="text-xs text-mute [overflow-wrap:anywhere] sm:pl-9">
                      {item.text}
                    </p>
                  );
                }
                // Предложение опасного действия
                const forbidden = item.superuserOnly === true && !isSuperuser;
                const chosen = choices[item.id];
                const isPending = item.state === 'pending';
                return (
                  <div
                    key={item.id}
                    className={`rounded-ui border p-3 sm:ml-9 ${
                      isPending ? 'border-warn/60 bg-wash' : 'border-rule bg-paper'
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      {isPending && !working && <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warn" />}
                      <p className={`text-xs ${isPending ? (working ? 'font-medium text-mute' : 'font-medium text-warn') : item.state === 'failed' ? 'text-danger' : 'text-mute'}`}>
                        {isPending
                          ? working
                            ? 'Выполняется…'
                            : 'Ждёт вашего решения'
                          : item.state === 'done'
                            ? 'Выполнено'
                            : item.state === 'rejected'
                              ? 'Отклонено'
                              : item.reason
                                ? `Не выполнено: ${item.reason}. Помощник предложит другой путь.`.replace(/([.!?…])\.(?= Помощник)/, '$1')
                                : 'Не выполнено. Помощник предложит другой путь.'}
                      </p>
                    </div>
                    <p className={`mt-1.5 text-[15px] font-medium [overflow-wrap:anywhere] ${isPending ? 'text-ink' : 'text-mute'}`}>
                      {item.text}
                    </p>
                    {isPending && !working && (
                      <>
                        {forbidden && (
                          <p className="mt-2 text-sm text-ink">
                            Это может выполнить только суперпользователь. Отклоните или позовите его.
                          </p>
                        )}
                        <div className="mt-3 flex flex-wrap gap-2">
                          {!forbidden && (
                            <button
                              type="button"
                              disabled={busy || working}
                              aria-pressed={pending.length > 1 ? chosen === true : undefined}
                              onClick={() => void decide({...choices, [item.id]: true})}
                              className={`btn ${button} bg-accent text-on-accent ${chosen === true ? 'ring-2 ring-ink ring-offset-2 ring-offset-paper' : chosen === false ? 'opacity-40' : ''}`}
                            >
                              Выполнить
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busy || working}
                            aria-pressed={pending.length > 1 ? chosen === false : undefined}
                            onClick={() => void decide({...choices, [item.id]: false})}
                            className={`btn ${button} bg-wash text-ink ${chosen === false ? 'ring-2 ring-ink' : chosen === true ? 'opacity-40' : ''}`}
                          >
                            Не надо
                          </button>
                        </div>
                        {working && (
                          <p className="mt-2 text-xs text-mute">
                            Дождитесь, пока помощник закончит ответ, и выберите решение.
                          </p>
                        )}
                        {pending.length > 1 && chosen !== undefined && (
                          <p className="mt-2 text-xs text-mute">
                            Осталось решить по остальным — тогда помощник продолжит.
                          </p>
                        )}
                      </>
                    )}
                  </div>
                );
              })}

              {working && (
                <div className="flex items-center gap-2.5 text-sm text-mute">
                  <div className="hidden h-7 w-7 shrink-0 items-center justify-center rounded-full bg-wash text-ink sm:flex">
                    <Bot className="h-4 w-4 animate-pulse" />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span>Помощник думает</span>
                    <span className="inline-flex gap-0.5">
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-mute [animation-delay:-0.2s]" />
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-mute [animation-delay:-0.1s]" />
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-mute" />
                    </span>
                  </div>
                </div>
              )}

              {state?.status === 'error' && state.error && (
                <p className="rounded-ui border border-danger/40 bg-wash px-3 py-2 text-sm text-danger sm:ml-9">
                  {state.error}
                </p>
              )}
            </div>
          )}
          <div ref={endRef} />
        </div>

        {/* Кнопка прокрутки вниз */}
        {showScrollBottom && items.length > 0 && (
          <button
            type="button"
            onClick={scrollToBottom}
            aria-label="К последнему сообщению"
            title="К последнему сообщению"
            className="absolute bottom-3 left-1/2 flex h-8 w-8 -translate-x-1/2 items-center justify-center rounded-full border border-rule bg-paper text-ink shadow-md hover:bg-wash"
          >
            <ArrowDown className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Единая форма ввода (composer) в стиле современных чат-помощников */}
      <form
        onSubmit={send}
        className="relative shrink-0 pt-1.5 pb-0.5"
      >
        {/* Поповер выбора модели и глубины рассуждений */}
        {showModel && models && (
          <div
            ref={modelMenuRef}
            className="absolute bottom-full left-0 z-30 mb-2 w-full max-w-sm rounded-ui border border-rule bg-paper p-3.5 shadow-lg"
          >
            <div className="mb-2.5 flex items-center justify-between">
              <span className="text-sm font-bold text-ink">Модель и рассуждения</span>
              <button
                type="button"
                aria-label="Закрыть"
                onClick={() => setShowModel(false)}
                className="flex h-7 w-7 items-center justify-center rounded-ui text-mute hover:bg-wash hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-2.5">
              <div>
                <label className="mb-1 block text-xs text-mute">Модель</label>
                <select
                  aria-label="Модель"
                  disabled={locked}
                  value={state?.model ?? defaultModel}
                  onChange={(event) => void patch({model: event.target.value})}
                  className={select}
                >
                  {models.providers.map((provider) => (
                    <optgroup key={provider.id} label={provider.configured ? provider.title : `${provider.title} — нет ключа`}>
                      {models.models
                        .filter((model) => model.provider === provider.id)
                        .map((model) => (
                          <option
                            key={model.id}
                            value={model.id}
                            disabled={!provider.configured || (items.length > 0 && provider.id !== currentProvider)}
                          >
                            {model.title}
                          </option>
                        ))}
                    </optgroup>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs text-mute">Глубина рассуждений</label>
                <select
                  aria-label="Глубина рассуждений"
                  disabled={locked}
                  value={state?.effort ?? 'medium'}
                  onChange={(event) => void patch({effort: event.target.value as AssistantEffort})}
                  className={select}
                >
                  {models.efforts.map((effort) => (
                    <option key={effort} value={effort}>
                      {EFFORT_LABEL[effort]}
                    </option>
                  ))}
                </select>
              </div>
              {items.length > 0 && (
                <p className="text-xs text-mute">
                  Посреди разговора модель меняется только в пределах одного провайдера. Для другого начните новый разговор.
                </p>
              )}
            </div>
          </div>
        )}

        <div className="rounded-2xl border border-rule bg-paper px-2.5 pt-1.5 pb-1.5 transition-colors focus-within:border-ink">
          {files.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {files.map((file, index) => (
                <span
                  key={`${file.name}-${index}`}
                  className="inline-flex max-w-full items-center gap-1 rounded-ui border border-rule bg-wash py-0.5 pl-2.5 pr-1 text-xs text-ink"
                >
                  <span className="truncate">{file.name}</span>
                  <button
                    type="button"
                    aria-label={`Убрать ${file.name}`}
                    onClick={() => setFiles((prev) => prev.filter((_, i) => i !== index))}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-ui text-mute hover:bg-wash-2 hover:text-ink"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <textarea
            ref={textRef}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) void send(event);
            }}
            onPaste={(event) => {
              const pasted = [...event.clipboardData.files];
              if (pasted.length > 0) {
                event.preventDefault();
                void addFiles(pasted);
              }
            }}
            rows={1}
            maxLength={8000}
            aria-label="Сообщение помощнику"
            placeholder={
              !configured
                ? 'Сначала нужен ключ или другая модель'
                : waiting
                  ? 'Сначала ответьте на предложение выше'
                  : voice.listening
                    ? 'Слушаю…'
                    : 'Спросите о сервере…'
            }
            disabled={!configured || locked}
            className="w-full resize-none bg-transparent! px-1 py-1 text-[15px] leading-snug text-ink shadow-none! outline-none disabled:opacity-60 sm:text-base sm:leading-relaxed"
          />

          <div className="mt-1 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1">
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
              <button
                type="button"
                aria-label="Приложить файл"
                title="Приложить файл"
                disabled={!configured || locked}
                onClick={() => fileRef.current?.click()}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-ui text-mute hover:bg-wash hover:text-ink disabled:text-faint disabled:hover:bg-transparent"
              >
                <Paperclip className="h-4 w-4" />
              </button>

              {models && currentModel && (
                <button
                  type="button"
                  aria-expanded={showModel}
                  aria-label={`Модель: ${currentModel.title}${EFFORT_PHRASE[state?.effort ?? 'medium']}. Изменить`}
                  onClick={() => {
                    setShowModel((value) => !value);
                    setShowSessions(false);
                  }}
                  className={`inline-flex h-8 max-w-[14rem] items-center gap-1.5 rounded-ui px-2 text-xs font-medium sm:max-w-[20rem] ${
                    showModel ? 'bg-wash text-ink' : 'text-mute hover:bg-wash hover:text-ink'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">
                    {currentModel.title}
                    {state?.effort && state.effort !== 'medium' ? ` · ${EFFORT_LABEL[state.effort]}` : ''}
                  </span>
                </button>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {voice.supported && (
                <button
                  type="button"
                  aria-label={voice.listening ? 'Остановить голосовой ввод' : 'Голосовой ввод'}
                  aria-pressed={voice.listening}
                  title={voice.listening ? 'Остановить голосовой ввод' : 'Голосовой ввод'}
                  disabled={!configured || locked || busy}
                  onClick={() => (voice.listening ? voice.stop() : voice.start(text))}
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors disabled:opacity-40 ${
                    voice.listening
                      ? 'animate-pulse bg-accent text-on-accent'
                      : 'text-mute hover:bg-wash hover:text-ink'
                  }`}
                >
                  {voice.listening ? (
                    <Square className="h-3.5 w-3.5 fill-current" />
                  ) : (
                    <Mic className="h-4 w-4" />
                  )}
                </button>
              )}

              <button
                type="submit"
                aria-label="Отправить"
                disabled={!configured || locked || busy || (text.trim() === '' && files.length === 0)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent text-on-accent transition-opacity disabled:bg-wash disabled:text-faint"
              >
                <ArrowUp className="h-4 w-4" strokeWidth={2.5} />
              </button>
            </div>
          </div>
        </div>

        {usageLine && (
          <p className="mt-1 px-1 text-[11px] text-mute tabular-nums sm:text-xs">{usageLine}</p>
        )}
      </form>

      <ConfirmAction
        open={confirmDelete}
        title="Удалить разговор?"
        description={state ? `Разговор «${state.title}» сотрётся с сервера. Вернуть его не получится.` : ''}
        confirmLabel="Удалить разговор"
        danger
        loading={deleting}
        onConfirm={() => void remove()}
        onClose={() => setConfirmDelete(false)}
      />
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
