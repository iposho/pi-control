import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Bot, Paperclip, Send, Trash2, X} from 'lucide-react';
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

/** Одна серая строка под вопросом: что помощник посмотрел и, по нажатию, как рассуждал. */
const ServiceLine: React.FC<{group: ServiceGroup}> = ({group}) => {
  const [open, setOpen] = useState(false);
  const looked = lookedSentence(group.looked);
  return (
    <div className="mt-2 text-xs text-mute">
      <p className="[overflow-wrap:anywhere]">
        {looked}
        {looked && group.thinking.length > 0 && ' '}
        {group.thinking.length > 0 && (
          // Область нажатия в 44 px даёт невидимая накладка: строка при этом остаётся в свой рост
          // и не раздвигает вопрос и ответ.
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
            className="link-action relative text-mute after:absolute after:-inset-x-2 after:-inset-y-3.5 after:content-['']"
          >
            Ход рассуждений
          </button>
        )}
      </p>
      {open && (
        <p className="mt-2 whitespace-pre-wrap border-l border-rule pl-3 text-sm leading-relaxed [overflow-wrap:anywhere]">
          {group.thinking.join('\n\n')}
        </p>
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
  const endRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Заголовок уведомления называет, что именно не вышло; описание — что делать.
  const fail = useCallback(
    (title: string, err: unknown) => showToast({title, description: errorHint(err), variant: 'error'}),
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
    endRef.current?.scrollIntoView({block: 'end'});
  }, [itemCount, state?.status, sessionId]);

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
  const usageLine = usage
    ? usageSentence({
        monthCostUsd: usage.month.costUsd,
        remainingUsd: usage.remainingUsd,
        creditUsd: usage.creditUsd,
        otherProviders: usage.providers.some((provider) => provider.id !== 'anthropic' && provider.monthCostUsd > 0),
      })
    : null;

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
    // Высота — почти весь экран, чтобы поле ввода стояло внизу и в пустом разговоре.
    // Отрицательный отступ снизу съедает запас main под нижнее меню: его место занимает само поле.
    // Одна колонка на всё: строка настроек, разговор, линейка и поле ввода одной ширины — 40rem,
    // это 65–70 знаков основного текста. Колонка стоит под заголовком экрана, а не по центру окна.
    <div
      className="-mb-14 flex min-h-[calc(100dvh-12rem-env(safe-area-inset-top,0px))] w-full max-w-[40rem] flex-col gap-4 lg:mb-0 lg:min-h-[calc(100dvh-13rem)]"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        void addFiles([...event.dataTransfer.files]);
      }}
    >
      {/* Строка настроек: название модели само и есть действие «изменить» — пунктир стоит на том,
          что меняется. Разделителей нет, три действия помещаются в строку колонки, а на телефоне
          переносятся целыми словами. */}
      <div className="-mt-3 flex flex-wrap items-center gap-x-5 text-sm">
        {models && currentModel && (
          <button type="button" aria-expanded={showModel} aria-label={`Модель: ${currentModel.title}${EFFORT_PHRASE[state?.effort ?? 'medium']}. Изменить`} onClick={() => setShowModel((value) => !value)} className={`${action} text-left`}>
            {currentModel.title}
            {EFFORT_PHRASE[state?.effort ?? 'medium']}
          </button>
        )}
        {list.length > 0 && (
          <button type="button" aria-expanded={showSessions} onClick={() => setShowSessions((value) => !value)} className={`${action} whitespace-nowrap`}>
            прошлые разговоры
          </button>
        )}
        {items.length > 0 && (
          <button type="button" onClick={startNew} className={`${action} whitespace-nowrap`}>
            новый разговор
          </button>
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
            <button type="button" onClick={() => setConfirmDelete(true)} disabled={working} aria-label="Удалить разговор" title="Удалить разговор" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-ui text-danger disabled:opacity-50">
              <Trash2 className="h-5 w-5" />
            </button>
          )}
        </div>
      )}

      {/* Без ключа помощник не ответит вовсе, поэтому это не серая сноска, а текст в полный цвет
          и с действиями: куда пойти и что нажать. */}
      {!configured && (
        <p className="text-sm text-ink">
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
        </p>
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
            Помощник ничего не меняет сам: опасное действие он предлагает, а выполняете его вы.
          </p>
          <button type="button" aria-expanded={showHelp} onClick={() => setShowHelp((value) => !value)} className={`${action} text-sm`}>
            что он умеет
          </button>
        </div>
      )}

      {/* Справка — текст для чтения, поэтому чёрным и без линейки сверху; серой остаётся только строка расхода. */}
      {items.length === 0 && showHelp && (
        <div className="text-sm leading-relaxed text-ink">
          <p>
            Сам смотрит состояние сервера, контейнеры, службы, пакеты и журналы. Установку, удаление,
            перезапуск, очистку, обновление и перезагрузку только предлагает: действие выполнится,
            когда вы нажмёте «Выполнить».
          </p>
          <p className="mt-2">
            К сообщению можно приложить снимок экрана, PDF или текстовый файл: кнопкой со скрепкой,
            вставкой из буфера или перетаскиванием.
          </p>
          <p className="mt-2">Модель меняется посреди разговора только в пределах одного провайдера.</p>
          {usage && (
            <p className="mt-2 tabular-nums text-mute">
              Расход: сегодня {usd(usage.today.costUsd)}, в этом месяце {usd(usage.month.costUsd)},{' '}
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

      {/* Разговор. Отступы задают сами реплики, а не общий gap: вопрос и ответ стоят близко,
          как одно целое, а между обменами — воздух и тонкая линейка. */}
      {shown.length > 0 && (
        <div className="flex min-w-0 flex-col">
          {shown.map((item, index) => {
            if (item.kind === 'service') return <ServiceLine key={item.id} group={item} />;
            if (item.kind === 'user') {
              // Вопрос — жирная строка на ступень крупнее текста (20 px против 17): так его не спутать
              // с подзаголовком внутри ответа. Над вопросом 32 + 24 px с линейкой, под ним 8 px.
              return (
                <div key={item.id} className="mt-8 border-t border-rule pt-6 first:mt-0 first:border-t-0 first:pt-0">
                  <p className="whitespace-pre-wrap text-xl font-bold leading-snug text-ink [overflow-wrap:anywhere]">{item.text}</p>
                  {item.attachments && item.attachments.length > 0 && (
                    <p className="mt-1 text-xs text-mute [overflow-wrap:anywhere]">
                      {plural(item.attachments.length, 'Вложение', 'Вложения', 'Вложения')}: {item.attachments.join(', ')}
                    </p>
                  )}
                </div>
              );
            }
            if (item.kind === 'assistant') {
              return (
                <div key={item.id} className={`min-w-0 ${shown[index - 1]?.kind === 'assistant' ? 'mt-3' : 'mt-2'}`}>
                  <Answer text={item.text} />
                </div>
              );
            }
            if (item.kind === 'note') {
              return (
                <p key={item.id} className="mt-2 text-xs text-mute [overflow-wrap:anywhere]">
                  {item.text}
                </p>
              );
            }
            // Предложение опасного действия. Рамки нет — только линейка цвета «требует внимания» сверху;
            // настоящие кнопки на экране разговора встречаются лишь здесь.
            const forbidden = item.superuserOnly === true && !isSuperuser;
            const chosen = choices[item.id];
            const isPending = item.state === 'pending';
            return (
              <div key={item.id} className={`mt-4 border-t pt-3 ${isPending ? 'border-warn' : 'border-rule'}`}>
                <p className={`text-xs ${isPending ? 'font-medium text-warn' : item.state === 'failed' ? 'text-danger' : 'text-mute'}`}>
                  {isPending
                    ? 'Ждёт вашего решения'
                    : item.state === 'done'
                      ? 'Выполнено'
                      : item.state === 'rejected'
                        ? 'Отклонено'
                        : item.reason
                          ? `Не выполнено: ${item.reason}. Помощник предложит другой путь.`.replace(/([.!?…])\.(?= Помощник)/, '$1')
                          : 'Не выполнено. Помощник предложит другой путь.'}
                </p>
                <p className={`mt-1 text-[15px] font-medium [overflow-wrap:anywhere] ${isPending ? 'text-ink' : 'text-mute'}`}>{item.text}</p>
                {isPending && (
                  <>
                    {forbidden && (
                      <p className="mt-2 text-sm text-ink">
                        Это может выполнить только суперпользователь. Отклоните или позовите его.
                      </p>
                    )}
                    <div className="mt-3 flex flex-wrap gap-2">
                      {/* Кому нельзя выполнять, тому кнопку и не показываем: серая кнопка только дразнит. */}
                      {!forbidden && (
                        <button
                          type="button"
                          disabled={busy}
                          aria-pressed={pending.length > 1 ? chosen === true : undefined}
                          onClick={() => void decide({...choices, [item.id]: true})}
                          className={`btn ${button} bg-accent text-on-accent ${chosen === true ? 'ring-2 ring-ink ring-offset-2 ring-offset-paper' : chosen === false ? 'opacity-40' : ''}`}
                        >
                          Выполнить
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        aria-pressed={pending.length > 1 ? chosen === false : undefined}
                        onClick={() => void decide({...choices, [item.id]: false})}
                        className={`btn ${button} bg-wash text-ink ${chosen === false ? 'ring-2 ring-ink' : chosen === true ? 'opacity-40' : ''}`}
                      >
                        Не надо
                      </button>
                    </div>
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
        </div>
      )}

      {working && <p className="text-sm text-mute">Помощник работает…</p>}
      {state?.status === 'error' && state.error && (
        <p className="text-sm text-danger">{state.error}</p>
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
              <span key={`${file.name}-${index}`} className="inline-flex max-w-full items-center border border-rule pl-3 text-xs text-ink">
                <span className="truncate">{file.name}</span>
                <button type="button" aria-label={`Убрать ${file.name}`} onClick={() => setFiles((prev) => prev.filter((_, i) => i !== index))} className="flex h-11 w-11 shrink-0 items-center justify-center text-mute hover:text-ink">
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
          {/* Приложить файл — действие без последствий, поэтому значок без подложки, а не кнопка. */}
          <button type="button" aria-label="Приложить файл" title="Приложить файл" disabled={!configured || locked} onClick={() => fileRef.current?.click()} className="flex h-12 w-11 shrink-0 items-center justify-center text-mute hover:text-ink disabled:text-faint">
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
            placeholder={!configured ? 'Сначала нужен ключ или другая модель' : waiting ? 'Сначала ответьте на предложение выше' : 'Спросите о сервере'}
            disabled={!configured || locked}
            className="min-h-[48px] min-w-0 flex-1 resize-none rounded-[3px] px-3 py-3 text-base text-ink disabled:bg-wash"
          />
          {/* Выключенная отправка не должна выглядеть нажимаемой: без выворотки, края и тени. */}
          <button
            type="submit"
            aria-label="Отправить"
            disabled={!configured || locked || busy || (text.trim() === '' && files.length === 0)}
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[3px] bg-accent text-on-accent disabled:bg-wash disabled:text-faint disabled:shadow-none"
          >
            <Send className="h-5 w-5" />
          </button>
        </div>
        {/* Расход на виду всегда, и при нуле тоже: владелец хочет видеть его без похода в настройки. */}
        {usageLine && <p className="mt-2 text-xs text-mute tabular-nums">{usageLine}</p>}
      </form>
      <div ref={endRef} />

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
