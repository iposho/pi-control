import React, {useEffect, useState} from 'react';
import {Bot} from 'lucide-react';
import {api, type AssistantSettingsView, type AssistantUsage} from '../api/client';
import {useApp} from '../context/AppContext';

const field =
  'mt-1 min-h-[44px] w-full rounded-[12px] border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#0D9488] dark:border-white/[0.1] dark:bg-[#151B26] dark:text-[#EEF2F6]';
const button = 'min-h-[44px] rounded-[12px] px-4 text-sm font-medium transition-colors disabled:opacity-50';
const usd = (value: number) =>
  `${value.toLocaleString('ru-RU', {minimumFractionDigits: 2, maximumFractionDigits: value < 1 ? 3 : 2})} $`;
const tokens = (value: number) => value.toLocaleString('ru-RU');

/** Ключ, модель, пределы и расход ИИ-помощника. */
export const AssistantSettings: React.FC = () => {
  const {showToast} = useApp();
  const [settings, setSettings] = useState<AssistantSettingsView | null>(null);
  const [usage, setUsage] = useState<AssistantUsage | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [limit, setLimit] = useState('');
  const [steps, setSteps] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const value = await api.assistant.getSettings();
    setSettings(value);
    setLimit(String(value.monthlyLimitUsd).replace('.', ','));
    setSteps(String(value.maxSteps));
  };

  useEffect(() => {
    load().catch(() => {});
    api.assistant.getUsage().then(setUsage).catch(() => {});
  }, []);

  if (!settings) return null;

  const run = async (action: () => Promise<{message: string}>) => {
    setBusy(true);
    try {
      const result = await action();
      showToast({title: result.message, variant: 'success'});
      await load();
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

  const model = settings.models.find((item) => item.id === settings.model);

  return (
    <section className="surface-card animate-card-enter rounded-[22px] p-5">
      <div className="flex items-center gap-2">
        <Bot className="h-4 w-4 text-[#0D9488] dark:text-[#2DD4BF]" />
        <h2 className="text-base font-semibold text-slate-900 dark:text-[#EEF2F6]">Помощник</h2>
      </div>
      <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
        {settings.configured
          ? `Подключён, ключ ${settings.keyHint}. Модель: ${model?.title ?? settings.model}.`
          : 'Не подключён: нужен ключ Anthropic.'}
      </p>

      {usage && (
        <dl className="mt-4 grid grid-cols-3 gap-3 text-sm">
          {(
            [
              ['Сегодня', usage.today],
              ['За месяц', usage.month],
              ['Всего', usage.total],
            ] as const
          ).map(([label, day]) => (
            <div key={label}>
              <dt className="text-xs text-slate-500 dark:text-slate-400">{label}</dt>
              <dd className="mt-0.5 text-lg font-semibold tabular-nums text-slate-900 dark:text-[#EEF2F6]">
                {usd(day.costUsd)}
              </dd>
              <dd className="text-xs text-slate-500 tabular-nums dark:text-slate-400">
                {day.requests} обращений
                <br />
                {tokens(day.input + day.cacheRead + day.cacheWrite)} токенов на вход
                <br />
                {tokens(day.output)} на выход
              </dd>
            </div>
          ))}
        </dl>
      )}
      <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
        Стоимость — оценка по опубликованным ценам модели; точный счёт — в консоли Anthropic.
      </p>

      {!settings.canEdit ? (
        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
          Менять настройки помощника может только суперпользователь.
        </p>
      ) : (
        <>
          <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block text-xs text-slate-500 dark:text-slate-400">
              Модель
              <select
                value={settings.model}
                disabled={busy}
                onChange={(event) => void run(() => api.assistant.saveSettings({model: event.target.value}))}
                className={field}
              >
                {settings.models.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title} — {item.input} $ / {item.output} $ за млн токенов
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs text-slate-500 dark:text-slate-400">
              Усердие
              <select
                value={settings.effort}
                disabled={busy}
                onChange={(event) =>
                  void run(() => api.assistant.saveSettings({effort: event.target.value as AssistantSettingsView['effort']}))
                }
                className={field}
              >
                <option value="low">Низкое — быстрее и дешевле</option>
                <option value="medium">Среднее</option>
                <option value="high">Высокое — тщательнее и дороже</option>
              </select>
            </label>
            <label className="block text-xs text-slate-500 dark:text-slate-400">
              Потолок расхода за месяц, $ (0 — без потолка)
              <input inputMode="decimal" value={limit} onChange={(event) => setLimit(event.target.value)} className={field} />
            </label>
            <label className="block text-xs text-slate-500 dark:text-slate-400">
              Шагов на один вопрос (1–30)
              <input inputMode="numeric" value={steps} onChange={(event) => setSteps(event.target.value)} className={field} />
            </label>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(() =>
                  api.assistant.saveSettings({
                    monthlyLimitUsd: Number(limit.replace(',', '.')),
                    maxSteps: Number(steps),
                  })
                )
              }
              className={`${button} bg-slate-100 text-slate-900 dark:bg-white/[0.06] dark:text-[#EEF2F6]`}
            >
              Сохранить пределы
            </button>
            {settings.configured && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void run(api.assistant.testKey)}
                  className={`${button} bg-slate-100 text-slate-900 dark:bg-white/[0.06] dark:text-[#EEF2F6]`}
                >
                  Проверить связь
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void run(() => api.assistant.saveSettings({apiKey: null}))}
                  className={`${button} text-red-600 dark:text-red-400`}
                >
                  Удалить ключ
                </button>
              </>
            )}
          </div>

          <form
            className="mt-5 border-t border-slate-100 pt-4 dark:border-white/[0.06]"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                const result = await api.assistant.saveSettings({apiKey: apiKey.trim()});
                setApiKey('');
                return result;
              });
            }}
          >
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {settings.configured ? 'Заменить ключ' : 'Как получить ключ'}: откройте{' '}
              <a
                href="https://platform.claude.com/settings/keys"
                target="_blank"
                rel="noreferrer"
                className="font-medium text-[#0D9488] underline dark:text-[#2DD4BF]"
              >
                platform.claude.com
              </a>
              , раздел API keys, создайте ключ и вставьте его сюда. Счёт Anthropic пополняется
              отдельно от подписки Claude. Сервер проверит ключ и только потом сохранит.
            </p>
            <label className="mt-3 block text-xs text-slate-500 dark:text-slate-400">
              Ключ Anthropic (sk-ant-…)
              <input
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                autoComplete="off"
                className={`${field} font-mono-data`}
              />
            </label>
            <button
              type="submit"
              disabled={busy || apiKey.trim() === ''}
              className={`${button} mt-3 bg-[#0D9488] text-white dark:bg-[#14B8A6] dark:text-[#071513]`}
            >
              {busy ? 'Проверяю…' : 'Проверить и сохранить'}
            </button>
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              Ключ хранится только на Raspberry Pi и обратно в приложение не передаётся. Вопросы и
              вывод команд отправляются в Anthropic; модель Opus 5.6 требует хранения данных там 30 дней.
            </p>
          </form>
        </>
      )}
    </section>
  );
};
