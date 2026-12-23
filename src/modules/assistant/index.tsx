import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Bot, Check, Send, X} from 'lucide-react';
import {api, type AssistantConversation, type AssistantUsage} from '../../api/client';
import {useApp} from '../../context/AppContext';
import type {AppModule} from '../../types/module';

const usd = (value: number) =>
  `${value.toLocaleString('ru-RU', {minimumFractionDigits: 2, maximumFractionDigits: value < 1 ? 3 : 2})} $`;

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
  return (
    <div>
      <p className="text-sm text-slate-600 dark:text-slate-300">
        Спросите о сервере или попросите что-то сделать.
      </p>
      {usage && (
        <p className="mt-2 text-xs text-slate-500 tabular-nums dark:text-slate-400">
          За месяц: {usd(usage.month.costUsd)} · {usage.month.requests} обращений
          {usage.remainingUsd !== null && ` · остаток ${usd(usage.remainingUsd)}`}
        </p>
      )}
    </div>
  );
};

const AssistantScreen: React.FC = () => {
  const {showToast} = useApp();
  const [state, setState] = useState<AssistantConversation | null>(null);
  const [usage, setUsage] = useState<AssistantUsage | null>(null);
  const [isSuperuser, setIsSuperuser] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [choices, setChoices] = useState<Record<string, boolean>>({});
  const endRef = useRef<HTMLDivElement>(null);

  const fail = useCallback(
    (err: unknown) =>
      showToast({
        title: 'Не получилось',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      }),
    [showToast]
  );

  useEffect(() => {
    let alive = true;
    api.assistant.getConversation().then((value) => alive && setState(value)).catch(() => {});
    api.assistant.getUsage().then((value) => alive && setUsage(value)).catch(() => {});
    api.assistant.getSettings().then((value) => alive && setIsSuperuser(value.canEdit)).catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // Ответ готовится на сервере и не зависит от страницы: пока он идёт, экран его опрашивает.
  const working = state?.status === 'working';
  useEffect(() => {
    if (!working) return;
    const timer = window.setInterval(() => {
      api.assistant
        .getConversation()
        .then((value) => {
          setState(value);
          if (value.status !== 'working') api.assistant.getUsage().then(setUsage).catch(() => {});
        })
        .catch(() => {});
    }, 1500);
    return () => window.clearInterval(timer);
  }, [working]);

  const count = state?.items.length ?? 0;
  useEffect(() => {
    endRef.current?.scrollIntoView({block: 'end'});
  }, [count, state?.status]);

  if (!state) return null;

  const pending = state.items.filter((item) => item.kind === 'action' && item.state === 'pending');

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    const message = text.trim();
    if (!message || busy) return;
    setBusy(true);
    try {
      setState(await api.assistant.send(message));
      setText('');
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const decide = async (next: Record<string, boolean>) => {
    setChoices(next);
    // Решения уходят на сервер, когда они есть по каждому предложенному действию.
    if (pending.some((item) => next[item.id] === undefined)) return;
    setBusy(true);
    try {
      setState(await api.assistant.decide(pending.map((item) => ({id: item.id, approve: next[item.id]}))));
      setChoices({});
    } catch (err) {
      fail(err);
      setChoices({});
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    try {
      setState(await api.assistant.reset());
    } catch (err) {
      fail(err);
    }
  };

  const button = 'min-h-[44px] rounded-[12px] px-4 text-sm font-medium transition-colors disabled:opacity-50';

  return (
    <div className="mx-auto flex max-w-[46rem] flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 tabular-nums dark:text-slate-400">
        <span>
          {usage
            ? `Сегодня ${usd(usage.today.costUsd)} · за месяц ${usd(usage.month.costUsd)} · ${usage.month.requests} обращений${usage.remainingUsd === null ? '' : ` · остаток ${usd(usage.remainingUsd)}`}`
            : ' '}
        </span>
        {state.items.length > 0 && (
          <button type="button" onClick={() => void reset()} disabled={working} className="min-h-[44px] px-2 font-medium text-[#0D9488] disabled:opacity-50 dark:text-[#2DD4BF]">
            Новый разговор
          </button>
        )}
      </div>

      {!state.configured && (
        <div className="surface-card rounded-[22px] p-5 text-sm text-slate-600 dark:text-slate-300">
          Помощник ещё не подключён. Суперпользователь задаёт ключ Anthropic в настройках, в разделе «Помощник».
        </div>
      )}

      {state.configured && state.items.length === 0 && (
        <div className="surface-card rounded-[22px] p-5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          <p className="font-medium text-slate-900 dark:text-[#EEF2F6]">Что умеет помощник</p>
          <p className="mt-2">
            Сам смотрит состояние сервера, контейнеры, службы, пакеты и журналы. Установку, удаление,
            перезапуск, очистку, обновление и перезагрузку только предлагает — каждое такое действие
            выполняется после вашей кнопки «Выполнить».
          </p>
          <p className="mt-2 text-slate-500 dark:text-slate-400">
            Например: «что занимает место на диске?», «почему перезапускается n8n?», «поставь htop».
          </p>
        </div>
      )}

      {state.items.map((item) => {
        if (item.kind === 'user') {
          return (
            <div key={item.id} className="ml-auto max-w-[85%] whitespace-pre-wrap rounded-[18px] bg-[#0D9488] px-4 py-2.5 text-sm text-white dark:bg-[#14B8A6] dark:text-[#071513]">
              {item.text}
            </div>
          );
        }
        if (item.kind === 'assistant') {
          return (
            <div key={item.id} className="surface-card max-w-[92%] whitespace-pre-wrap rounded-[18px] px-4 py-3 text-sm leading-relaxed text-slate-800 dark:text-slate-100">
              {item.text}
            </div>
          );
        }
        if (item.kind === 'tool' || item.kind === 'note') {
          return (
            <p key={item.id} className="px-1 text-xs text-slate-500 dark:text-slate-400">
              {item.kind === 'tool' ? `Посмотрел: ${item.text.toLowerCase()}` : item.text}
            </p>
          );
        }
        const locked = item.superuserOnly === true && !isSuperuser;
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
                {locked && (
                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                    Выполнить это может только суперпользователь.
                  </p>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy || locked}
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
      {state.status === 'error' && state.error && (
        <p className="px-1 text-sm text-red-600 dark:text-red-400">{state.error}</p>
      )}

      <form onSubmit={send} className="sticky bottom-2 flex items-end gap-2 pb-2">
        <textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) void send(event);
          }}
          rows={1}
          maxLength={4000}
          placeholder={state.status === 'waiting' ? 'Сначала решите по действиям выше' : 'Сообщение помощнику'}
          disabled={!state.configured || working || state.status === 'waiting'}
          className="surface-card min-h-[48px] flex-1 resize-none rounded-[16px] px-4 py-3 text-sm text-slate-900 outline-none focus:ring-2 focus:ring-[#0D9488] disabled:opacity-60 dark:text-[#EEF2F6]"
        />
        <button
          type="submit"
          aria-label="Отправить"
          disabled={!state.configured || working || busy || state.status === 'waiting' || text.trim() === ''}
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[16px] bg-[#0D9488] text-white disabled:opacity-50 dark:bg-[#14B8A6] dark:text-[#071513]"
        >
          <Send className="h-5 w-5" />
        </button>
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
