import React, {useEffect, useState} from 'react';
import {Bot} from 'lucide-react';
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

/** Ключ одного провайдера: состояние, проверка связи, замена и удаление. */
const ProviderKey: React.FC<{
  provider: AssistantProviderView;
  busy: boolean;
  run: (action: () => Promise<{message: string}>) => Promise<void>;
}> = ({provider, busy, run}) => {
  const [value, setValue] = useState('');
  const host = new URL(provider.keyUrl).host;
  return (
    <form
      className="mt-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          const result = await api.assistant.saveSettings({apiKey: value.trim(), provider: provider.id});
          setValue('');
          return result;
        });
      }}
    >
      <p className="text-sm font-medium text-ink">
        {provider.title}
        <span className="ml-2 text-xs font-normal text-mute">
          {provider.configured ? `подключён, ключ ${provider.keyHint}` : 'не подключён'}
        </span>
      </p>
      <label className="mt-1 block text-xs text-mute">
        {provider.configured ? 'Новый ключ' : 'Ключ'} ({provider.keyExample}) — создаётся на{' '}
        <a href={provider.keyUrl} target="_blank" rel="noreferrer" className="font-medium text-link underline">
          {host}
        </a>
        <input
          type="password"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          autoComplete="off"
          className={`${field} font-mono-data`}
        />
      </label>
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={busy || value.trim() === ''}
          className={`${button} bg-accent text-on-accent `}
        >
          Проверить и сохранить
        </button>
        {provider.configured && (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => void run(() => api.assistant.testKey(provider.id))}
              className={`${button} bg-wash text-ink `}
            >
              Проверить связь
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void run(() => api.assistant.saveSettings({apiKey: null, provider: provider.id}))}
              className={`${button} text-danger `}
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
        <div className="mt-4 space-y-4">
          <div>
            <h3 className="text-sm font-bold text-ink">Остаток</h3>
            {usage.remainingUsd === null ? (
              <p className="mt-1 text-sm text-mute">Кредиты на месяц не заданы.</p>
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
          {(
            [
              ['Расходы', (day: AssistantUsage['today']) => usd(day.costUsd)],
              ['Использование', (day: AssistantUsage['today']) => `${day.requests} обращений`],
            ] as const
          ).map(([title, main]) => (
            <div key={title}>
              <h3 className="text-sm font-bold text-ink">{title}</h3>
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
        </div>
      )}
      <p className="mt-3 text-xs text-mute">
{usage?.providers.some((provider) => provider.id !== 'anthropic' && provider.monthCostUsd > 0) &&
          `За месяц по провайдерам: ${usage.providers.filter((provider) => provider.monthCostUsd > 0).map((provider) => `${provider.title} — ${usd(provider.monthCostUsd)}`).join(', ')}. Остаток кредитов считается только по Anthropic. `}
                Расходы и остаток — расчёт по обращениям из этого приложения и опубликованным ценам. Если тем же
        счётом пользуется что-то ещё, настоящий остаток меньше; точные цифры — в консоли Anthropic.
      </p>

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
                className={field}
              >
                {settings.providers.map((provider) => (
                  <optgroup key={provider.id} label={provider.configured ? provider.title : `${provider.title} — нет ключа`}>
                    {(models?.models ?? [])
                      .filter((item) => item.provider === provider.id)
                      .map((item) => (
                        <option key={item.id} value={item.id} disabled={!provider.configured}>
                          {item.title} — {item.input} $ / {item.output} $ за млн токенов
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
            </label>
            <label className="block text-xs text-mute">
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

          {models && (
            <div className="mt-5 border-t border-rule pt-4">
              <h3 className="text-base font-bold text-ink">Тарифы</h3>
              <table className="mt-2 w-full text-left text-xs tabular-nums text-ink">
                <thead className="text-mute">
                  <tr>
                    <th className="py-1.5 font-normal">Модель</th>
                    <th className="py-1.5 text-right font-normal">Вход</th>
                    <th className="py-1.5 text-right font-normal">Выход</th>
                    <th className="py-1.5 text-right font-normal">Из кэша</th>
                  </tr>
                </thead>
                <tbody>
                  {models.models.map((item) => (
                    <tr key={item.id} className="border-t border-rule">
                      <td className="py-1.5">
                        {item.title}
                        <span className="ml-1.5 text-mute">{providerTitle(item.provider)}</span>
                      </td>
                      <td className="py-1.5 text-right">{rate(item.input)}</td>
                      <td className="py-1.5 text-right">{rate(item.output)}</td>
                      <td className="py-1.5 text-right">{rate(item.cacheRead)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-xs text-mute">
                Доллары за миллион токенов.{' '}
                {models.updatedAt
                  ? `Обновлены ${new Date(models.updatedAt).toLocaleString('ru-RU')} из открытого справочника цен; обновляются раз в сутки.`
                  : 'Справочник пока недоступен, показаны встроенные цены.'}
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => void run(api.assistant.refreshPrices)}
                className={`${button} mt-2 bg-wash text-ink `}
              >
                Обновить тарифы сейчас
              </button>
            </div>
          )}

          <div className="mt-5 border-t border-rule pt-4">
            <h3 className="text-base font-bold text-ink">Провайдеры и ключи</h3>
            <p className="mt-1 text-xs leading-relaxed text-mute">
              Ключ создаётся на сайте провайдера и вставляется сюда; сервер проверит его и только потом
              сохранит. Ключи хранятся только на Raspberry Pi и обратно в приложение не передаются.
              Вопросы и вывод команд отправляются тому провайдеру, чья модель выбрана в разговоре. Счёт
              у каждого провайдера свой; у Anthropic он пополняется отдельно от подписки Claude.
            </p>
            {settings.providers.map((provider) => (
              <ProviderKey key={provider.id} provider={provider} busy={busy} run={run} />
            ))}
          </div>
        </>
      )}
    </section>
  );
};
