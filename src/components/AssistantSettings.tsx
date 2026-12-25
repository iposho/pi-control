import React, {useEffect, useState} from 'react';
import {X} from 'lucide-react';
import {
  api,
  type AssistantEffort,
  type AssistantModels,
  type AssistantProviderView,
  type AssistantSettingsView,
  type AssistantUsage,
} from '../api/client';
import {EFFORT_LABEL} from '../modules/assistant';
// Деньги пишутся одинаково здесь и на экране помощника: расход до цента, тарифы — точнее.
import {rate, usd} from '../modules/assistant/money';
import {useApp} from '../context/AppContext';

const field =
  'mt-1 min-h-[44px] w-full rounded-ui border border-rule bg-paper px-3 text-sm text-ink outline-none focus:border-ink ';
const button = 'min-h-[44px] rounded-ui px-4 text-sm font-medium transition-colors disabled:opacity-50';
const tokens = (value: number) => value.toLocaleString('ru-RU');

const MASKED_KEY = '••••••••••••••••';

/** Ключ одного провайдера: состояние, проверка связи, замена, удаление и открытие тарифов. */
const ProviderKey: React.FC<{
  provider: AssistantProviderView;
  busy: boolean;
  run: (action: () => Promise<{message: string}>) => Promise<void>;
  onShowRates: () => void;
}> = ({provider, busy, run, onShowRates}) => {
  const [value, setValue] = useState('');
  const [editing, setEditing] = useState(false);
  const host = new URL(provider.keyUrl).host;
  const showingMask = provider.configured && !editing && value === '';
  const hasNewValue = value.trim() !== '';

  return (
    <form
      className="rounded-ui border border-rule bg-paper p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!hasNewValue) return;
        void run(async () => {
          const result = await api.assistant.saveSettings({apiKey: value.trim(), provider: provider.id});
          setValue('');
          setEditing(false);
          return result;
        });
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="text-sm font-bold text-ink">{provider.title}</span>
          {provider.configured ? (
            <span className="inline-flex items-center gap-1.5 text-xs text-mute">
              <span className="h-2 w-2 rounded-full bg-ok" aria-hidden="true" />
              Подключён
              {provider.keyHint && <span className="font-mono-data text-faint">({provider.keyHint})</span>}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs text-mute">
              <span className="h-2 w-2 rounded-full bg-wash-2" aria-hidden="true" />
              Не подключён
            </span>
          )}
        </div>
        <a
          href={provider.keyUrl}
          target="_blank"
          rel="noreferrer"
          className="link text-xs text-mute hover:text-ink"
        >
          Создать на {host}
        </a>
      </div>

      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <input
          type="password"
          aria-label={`API-ключ ${provider.title}`}
          value={showingMask ? MASKED_KEY : value}
          onFocus={() => {
            if (provider.configured && value === '') setEditing(true);
          }}
          onBlur={() => {
            if (value === '') setEditing(false);
          }}
          onChange={(event) => setValue(event.target.value)}
          placeholder={provider.keyExample}
          autoComplete="off"
          className="min-h-[42px] w-full min-w-0 flex-1 rounded-ui border border-rule bg-paper px-3 font-mono-data text-sm text-ink shadow-none! outline-none focus:border-ink"
        />
        <button
          type="submit"
          disabled={busy || !hasNewValue}
          className={`${button} min-h-[42px] shrink-0 whitespace-nowrap bg-accent text-on-accent disabled:bg-wash disabled:text-faint disabled:shadow-none`}
        >
          {provider.configured ? 'Сохранить новый' : 'Проверить и сохранить'}
        </button>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <button
          type="button"
          onClick={onShowRates}
          className="link-action py-1 text-mute hover:text-ink"
        >
          Тарифы
        </button>
        {provider.configured && (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => void run(() => api.assistant.testKey(provider.id))}
              className="link-action py-1 text-mute hover:text-ink disabled:opacity-50"
            >
              Проверить связь
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void run(() => api.assistant.saveSettings({apiKey: null, provider: provider.id}))}
              className="link-action py-1 text-danger disabled:opacity-50"
            >
              Удалить ключ
            </button>
          </>
        )}
      </div>
    </form>
  );
};

/** Ключи, модель, пределы и расход ИИ-помощника. */
export const AssistantSettings: React.FC = () => {
  const {showToast} = useApp();
  const [settings, setSettings] = useState<AssistantSettingsView | null>(null);
  const [usage, setUsage] = useState<AssistantUsage | null>(null);
  const [limit, setLimit] = useState('');
  const [steps, setSteps] = useState('');
  const [credit, setCredit] = useState('');
  const [busy, setBusy] = useState(false);
  const [models, setModels] = useState<AssistantModels | null>(null);
  const [ratesProvider, setRatesProvider] = useState<AssistantProviderView | null>(null);
  const [showUsage, setShowUsage] = useState(false);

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
  const connected = settings.providers.filter((provider) => provider.configured);
  const providerTitle = (id: string) => settings.providers.find((provider) => provider.id === id)?.title ?? id;

  return (
    <section className="surface-card">
      <div className="flex items-center gap-2">
        <h2 className="section-title text-ink">Помощник</h2>
      </div>
      <p className="mt-2 text-sm text-mute">
        {connected.length > 0
          ? `Подключены: ${connected.map((provider) => provider.title).join(', ')}. Модель для новых разговоров: ${model?.title ?? settings.model}.`
          : 'Не подключён: нужен ключ хотя бы одного провайдера.'}
      </p>

      {usage && (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-mute">
          <span className="tabular-nums">
            За месяц: <strong className="font-medium text-ink">{usd(usage.month.costUsd)}</strong>
            {' · '}
            {usage.month.requests} обращ.
            {usage.creditApplies && model?.provider === 'anthropic' && usage.remainingUsd !== null && (
              <>
                {' · '}остаток {usd(usage.remainingUsd)}
              </>
            )}
          </span>
          <button
            type="button"
            onClick={() => setShowUsage(true)}
            className="link-action text-ink"
          >
            Расходы и использование
          </button>
        </div>
      )}

      {showUsage && usage && (
        <div
          className="animate-backdrop fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
          onClick={() => setShowUsage(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Расходы и использование"
            className="sheet animate-sheet-up flex max-h-[85dvh] w-full max-w-lg flex-col rounded-t-ui sm:rounded-ui"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between gap-2 pb-2">
              <h3 className="text-base font-bold text-ink">Расходы и использование</h3>
              <button
                type="button"
                aria-label="Закрыть"
                onClick={() => setShowUsage(false)}
                className="flex h-8 w-8 items-center justify-center rounded-ui text-mute hover:bg-wash hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto py-2">
              {usage.creditApplies && model?.provider === 'anthropic' && (
                <div>
                  <h4 className="text-sm font-bold text-ink">Остаток кредита Anthropic</h4>
                  {usage.remainingUsd === null ? (
                    <p className="mt-1 text-sm text-mute">Кредит Anthropic на месяц не задан.</p>
                  ) : (
                    <>
                      <p className="mt-1 text-2xl font-bold tabular-nums text-ink">
                        {usd(usage.remainingUsd)}
                        <span className="ml-2 text-sm font-normal text-mute">
                          из {usd(usage.creditUsd)} на этот месяц
                        </span>
                      </p>
                      <div className="mt-2 h-1.5 overflow-hidden bg-wash-2">
                        <div
                          className="h-full bg-ink"
                          style={{width: `${Math.round((usage.remainingUsd / usage.creditUsd) * 100)}%`}}
                        />
                      </div>
                    </>
                  )}
                </div>
              )}

              {(
                [
                  ['Расходы', (day: AssistantUsage['today']) => usd(day.costUsd)],
                  ['Использование', (day: AssistantUsage['today']) => `${day.requests} обращений`],
                ] as const
              ).map(([title, main]) => (
                <div key={title}>
                  <h4 className="text-sm font-bold text-ink">{title}</h4>
                  <dl className="mt-1 grid grid-cols-3 gap-3 text-sm">
                    {(
                      [
                        ['Сегодня', usage.today],
                        ['За месяц', usage.month],
                        ['Всего', usage.total],
                      ] as const
                    ).map(([label, day]) => (
                      <div key={label}>
                        <dt className="text-xs text-mute">{label}</dt>
                        <dd className="mt-0.5 font-bold tabular-nums text-ink">{main(day)}</dd>
                        {title === 'Использование' && (
                          <dd className="text-xs text-mute tabular-nums">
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

              {usage.providers.some((provider) => provider.totalCostUsd > 0) && (
                <div>
                  <h4 className="text-sm font-bold text-ink">Расход по провайдерам</h4>
                  <table className="mt-1 w-full text-sm">
                    <thead>
                      <tr className="border-b border-ink text-left text-xs text-mute">
                        <th className="py-1.5 pr-2 font-normal">Провайдер</th>
                        <th className="py-1.5 pr-2 text-right font-normal">Сегодня</th>
                        <th className="py-1.5 pr-2 text-right font-normal">За месяц</th>
                        <th className="py-1.5 text-right font-normal">Всего</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-rule">
                      {usage.providers
                        .filter((provider) => provider.totalCostUsd > 0)
                        .map((provider) => (
                          <tr key={provider.id}>
                            <td className="py-2 pr-2 text-ink">
                              {provider.title}
                              {provider.monthRequests > 0 && (
                                <span className="block text-xs text-mute">обращений за месяц: {provider.monthRequests}</span>
                              )}
                            </td>
                            <td className="py-2 pr-2 text-right align-top tabular-nums text-ink">{usd(provider.todayCostUsd)}</td>
                            <td className="py-2 pr-2 text-right align-top tabular-nums text-ink">{usd(provider.monthCostUsd)}</td>
                            <td className="py-2 text-right align-top tabular-nums text-ink">{usd(provider.totalCostUsd)}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              )}

              <p className="text-xs text-mute">
                {usage.creditApplies && model?.provider === 'anthropic'
                  ? 'Кредит тратит только Anthropic: расход у остальных провайдеров считается отдельно и из остатка не вычитается. '
                  : ''}
                Все суммы — расчёт по обращениям из этого приложения и опубликованным ценам.
              </p>
            </div>

            <div className="shrink-0 pt-3">
              <button
                type="button"
                onClick={() => setShowUsage(false)}
                className={`${button} bg-wash text-ink`}
              >
                Закрыть
              </button>
            </div>
          </div>
        </div>
      )}

      {!settings.canEdit ? (
        <p className="mt-3 text-xs text-mute">
          Менять настройки помощника может только суперпользователь.
        </p>
      ) : (
        <>
          <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block text-xs text-mute">
              Модель для новых разговоров
              <select
                value={settings.model}
                disabled={busy}
                onChange={(event) => void run(() => api.assistant.saveSettings({model: event.target.value}))}
                className={`${field} appearance-none`}
              >
                {settings.providers.map((provider) => (
                  <optgroup key={provider.id} label={provider.configured ? provider.title : `${provider.title} — нет ключа`}>
                    {(models?.models ?? [])
                      .filter((item) => item.provider === provider.id)
                      .map((item) => (
                        <option key={item.id} value={item.id} disabled={!provider.configured}>
                          {item.title} — {item.input} $ / {item.output} $
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
              <span className="mt-1 block">Цена за миллион токенов: вход и ответ.</span>
            </label>
            <label className="block text-xs text-mute">
              Глубина рассуждений для новых разговоров
              <select
                value={settings.effort}
                disabled={busy}
                onChange={(event) =>
                  void run(() => api.assistant.saveSettings({effort: event.target.value as AssistantEffort}))
                }
                className={`${field} appearance-none`}
              >
                {(models?.efforts ?? []).map((effort) => (
                  <option key={effort} value={effort}>
                    {EFFORT_LABEL[effort]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex min-h-[44px] items-center gap-3 text-sm text-ink sm:col-span-2">
              <input
                type="checkbox"
                checked={settings.showThinking}
                disabled={busy}
                onChange={(event) => void run(() => api.assistant.saveSettings({showThinking: event.target.checked}))}
                className="h-5 w-5 accent-ink"
              />
              Показывать краткий ход рассуждений модели
            </label>
            <label className="block text-xs text-mute">
              Потолок расхода за месяц, $ (0 — без потолка)
              <input inputMode="decimal" value={limit} onChange={(event) => setLimit(event.target.value)} className={field} />
            </label>
            <label className="block text-xs text-mute">
              Кредиты на API в месяц, $ (0 — не считать остаток)
              <input inputMode="decimal" value={credit} onChange={(event) => setCredit(event.target.value)} className={field} />
            </label>
            <label className="block text-xs text-mute">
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
              className={`${button} bg-wash text-ink `}
            >
              Сохранить пределы
            </button>
          </div>

          <div className="mt-5 border-t border-rule pt-4">
            <h3 className="text-base font-bold text-ink">Провайдеры и ключи</h3>
            <p className="mt-1 text-xs leading-relaxed text-mute">
              Ключ создаётся на сайте провайдера и вставляется сюда; сервер проверит его и только потом
              сохранит. Ключи хранятся только на Raspberry Pi и обратно в приложение не передаются.
              Вопросы и вывод команд отправляются тому провайдеру, чья модель выбрана в разговоре. Счёт
              у каждого провайдера свой; у Anthropic он пополняется отдельно от подписки Claude.
            </p>
            <div className="mt-4 space-y-3">
              {settings.providers.map((provider) => (
                <ProviderKey
                  key={provider.id}
                  provider={provider}
                  busy={busy}
                  run={run}
                  onShowRates={() => setRatesProvider(provider)}
                />
              ))}
            </div>
          </div>

          {ratesProvider && models && (
            <div
              className="animate-backdrop fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
              onClick={() => setRatesProvider(null)}
            >
              <div
                role="dialog"
                aria-modal="true"
                aria-label={`Тарифы ${ratesProvider.title}`}
                className="sheet animate-sheet-up w-full max-w-lg rounded-t-ui sm:rounded-ui"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-base font-bold text-ink">Тарифы {ratesProvider.title}</h3>
                  <button
                    type="button"
                    aria-label="Закрыть"
                    onClick={() => setRatesProvider(null)}
                    className="flex h-8 w-8 items-center justify-center rounded-ui text-mute hover:bg-wash hover:text-ink"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <table className="mt-3 w-full text-left text-xs tabular-nums text-ink">
                  <thead className="text-mute">
                    <tr>
                      <th className="py-1.5 font-normal">Модель</th>
                      <th className="py-1.5 text-right font-normal">Вход</th>
                      <th className="py-1.5 text-right font-normal">Выход</th>
                      <th className="py-1.5 text-right font-normal">Из кэша</th>
                    </tr>
                  </thead>
                  <tbody>
                    {models.models
                      .filter((item) => item.provider === ratesProvider.id)
                      .map((item) => (
                        <tr key={item.id} className="border-t border-rule">
                          <td className="py-2">{item.title}</td>
                          <td className="py-2 text-right">{rate(item.input)}</td>
                          <td className="py-2 text-right">{rate(item.output)}</td>
                          <td className="py-2 text-right">{rate(item.cacheRead)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>

                <p className="mt-3 text-xs text-mute">
                  Доллары за миллион токенов.{' '}
                  {models.updatedAt
                    ? `Обновлены ${new Date(models.updatedAt).toLocaleString('ru-RU')} из открытого справочника цен; обновляются раз в сутки.`
                    : 'Справочник пока недоступен, показаны встроенные цены.'}
                </p>

                <div className="mt-4 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void run(api.assistant.refreshPrices)}
                    className={`${button} bg-accent text-on-accent`}
                  >
                    Обновить тарифы сейчас
                  </button>
                  <button
                    type="button"
                    onClick={() => setRatesProvider(null)}
                    className={`${button} bg-wash text-ink`}
                  >
                    Закрыть
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
};
