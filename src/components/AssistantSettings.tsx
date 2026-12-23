import React, {useEffect, useState} from 'react';
import {Bot} from 'lucide-react';
import {api, type AssistantEffort, type AssistantModels, type AssistantSettingsView, type AssistantUsage} from '../api/client';
import {EFFORT_LABEL} from '../modules/assistant';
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
  const [credit, setCredit] = useState('');
  const [busy, setBusy] = useState(false);
  const [models, setModels] = useState<AssistantModels | null>(null);

  const load = async () => {
    const value = await api.assistant.getSettings();
    setSettings(value);
    setLimit(String(value.monthlyLimitUsd).replace('.', ','));
    setSteps(String(value.maxSteps));
    setCredit(String(value.monthlyCreditUsd).replace('.', ','));
    api.assistant.getUsage().then(setUsage).catch(() => {});
    api.assistant.getModels().then(setModels).catch(() => {});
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

  const model = models?.models.find((item) => item.id === settings.model);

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
        <div className="mt-4 space-y-4">
          <div>
            <h3 className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">Остаток</h3>
            {usage.remainingUsd === null ? (
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Кредиты на месяц не заданы.</p>
            ) : (
              <>
                <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900 dark:text-[#EEF2F6]">
                  {usd(usage.remainingUsd)}
                  <span className="ml-2 text-sm font-normal text-slate-500 dark:text-slate-400">
                    из {usd(usage.creditUsd)} на этот месяц
                  </span>
                </p>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-white/[0.08]">
                  <div
                    className="h-full rounded-full bg-[#0D9488] dark:bg-[#14B8A6]"
                    style={{width: `${Math.round((usage.remainingUsd / usage.creditUsd) * 100)}%`}}
                  />
                </div>
              </>
            )}
          </div>
          {(
            [
              ['Расходы', (day: AssistantUsage['today']) => usd(day.costUsd)],
              ['Использование', (day: AssistantUsage['today']) => `${day.requests} обращений`],
            ] as const
          ).map(([title, main]) => (
            <div key={title}>
              <h3 className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">{title}</h3>
              <dl className="mt-1 grid grid-cols-3 gap-3 text-sm">
                {(
                  [
                    ['Сегодня', usage.today],
                    ['За месяц', usage.month],
                    ['Всего', usage.total],
                  ] as const
                ).map(([label, day]) => (
                  <div key={label}>
                    <dt className="text-xs text-slate-500 dark:text-slate-400">{label}</dt>
                    <dd className="mt-0.5 font-semibold tabular-nums text-slate-900 dark:text-[#EEF2F6]">{main(day)}</dd>
                    {title === 'Использование' && (
                      <dd className="text-xs text-slate-500 tabular-nums dark:text-slate-400">
                        {tokens(day.input + day.cacheRead + day.cacheWrite)} токенов на вход
                        <br />
                        {tokens(day.output)} на выход
                      </dd>
                    )}
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      )}
      <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
        Расходы и остаток — расчёт по обращениям из этого приложения и опубликованным ценам. Если тем же
        счётом пользуется что-то ещё, настоящий остаток меньше; точные цифры — в консоли Anthropic.
      </p>

      {!settings.canEdit ? (
        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
          Менять настройки помощника может только суперпользователь.
        </p>
      ) : (
        <>
          <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block text-xs text-slate-500 dark:text-slate-400">
              Модель для новых разговоров
              <select
                value={settings.model}
                disabled={busy}
                onChange={(event) => void run(() => api.assistant.saveSettings({model: event.target.value}))}
                className={field}
              >
                {(models?.models ?? []).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title} — {item.input} $ / {item.output} $ за млн токенов
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs text-slate-500 dark:text-slate-400">
              Глубина рассуждений для новых разговоров
              <select
                value={settings.effort}
                disabled={busy}
                onChange={(event) =>
                  void run(() => api.assistant.saveSettings({effort: event.target.value as AssistantEffort}))
                }
                className={field}
              >
                {(models?.efforts ?? []).map((effort) => (
                  <option key={effort} value={effort}>
                    {EFFORT_LABEL[effort]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex min-h-[44px] items-center gap-3 text-sm text-slate-700 sm:col-span-2 dark:text-slate-200">
              <input
                type="checkbox"
                checked={settings.showThinking}
                disabled={busy}
                onChange={(event) => void run(() => api.assistant.saveSettings({showThinking: event.target.checked}))}
                className="h-5 w-5 accent-[#0D9488]"
              />
              Показывать краткий ход рассуждений модели
            </label>
            <label className="block text-xs text-slate-500 dark:text-slate-400">
              Потолок расхода за месяц, $ (0 — без потолка)
              <input inputMode="decimal" value={limit} onChange={(event) => setLimit(event.target.value)} className={field} />
            </label>
            <label className="block text-xs text-slate-500 dark:text-slate-400">
              Кредиты на API в месяц, $ (0 — не считать остаток)
              <input inputMode="decimal" value={credit} onChange={(event) => setCredit(event.target.value)} className={field} />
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
                    monthlyCreditUsd: Number(credit.replace(',', '.')),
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

          {models && (
            <div className="mt-5 border-t border-slate-100 pt-4 dark:border-white/[0.06]">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-[#EEF2F6]">Тарифы</h3>
              <table className="mt-2 w-full text-left text-xs tabular-nums text-slate-700 dark:text-slate-200">
                <thead className="text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="py-1.5 font-normal">Модель</th>
                    <th className="py-1.5 text-right font-normal">Вход</th>
                    <th className="py-1.5 text-right font-normal">Выход</th>
                    <th className="py-1.5 text-right font-normal">Из кэша</th>
                  </tr>
                </thead>
                <tbody>
                  {models.models.map((item) => (
                    <tr key={item.id} className="border-t border-slate-100 dark:border-white/[0.06]">
                      <td className="py-1.5">{item.title}</td>
                      <td className="py-1.5 text-right">{usd(item.input)}</td>
                      <td className="py-1.5 text-right">{usd(item.output)}</td>
                      <td className="py-1.5 text-right">{usd(item.cacheRead)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                Доллары за миллион токенов.{' '}
                {models.updatedAt
                  ? `Обновлены ${new Date(models.updatedAt).toLocaleString('ru-RU')} из открытого справочника цен; обновляются раз в сутки.`
                  : 'Справочник пока недоступен, показаны встроенные цены.'}{' '}
                Провайдер сейчас один — Anthropic.
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => void run(api.assistant.refreshPrices)}
                className={`${button} mt-2 bg-slate-100 text-slate-900 dark:bg-white/[0.06] dark:text-[#EEF2F6]`}
              >
                Обновить тарифы сейчас
              </button>
            </div>
          )}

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
              вывод команд отправляются в Anthropic.
            </p>
          </form>
        </>
      )}
    </section>
  );
};
