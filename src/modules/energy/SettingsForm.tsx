import React, {useEffect, useState} from 'react';
import {api, type EnergySettings} from '../../api/client';
import {useApp} from '../../context/AppContext';

const FIELDS = [
  ['idleWatts', 'В простое, Вт'],
  ['fullWatts', 'Под полной нагрузкой, Вт'],
  ['extraWatts', 'Добавка на USB-устройства, Вт'],
  ['day', 'Дневной тариф за кВт·ч'],
  ['night', 'Ночной тариф за кВт·ч'],
  ['dayStartsAt', 'День начинается, час'],
  ['nightStartsAt', 'Ночь начинается, час'],
] as const;

type Key = (typeof FIELDS)[number][0];
const MODEL_KEYS: Key[] = ['idleWatts', 'fullWatts', 'extraWatts'];

/** Мощность и тариф, по которым считается оценка. Меняет только суперпользователь. */
export const EnergySettingsForm: React.FC<{onSaved: () => void}> = ({onSaved}) => {
  const {showToast} = useApp();
  const [settings, setSettings] = useState<EnergySettings | null>(null);
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Record<Key, string>>({} as Record<Key, string>);
  const [currency, setCurrency] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    api.energy
      .getSettings()
      .then((value) => {
        if (!alive) return;
        setSettings(value);
        setValues(
          Object.fromEntries(
            FIELDS.map(([key]) => [key, String({...value.model, ...value.tariff}[key]).replace('.', ',')])
          ) as Record<Key, string>
        );
        setCurrency(value.tariff.currency);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  if (!settings?.canEdit) return null;

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const num = (key: Key) => Number(values[key].replace(',', '.').trim());
    setBusy(true);
    try {
      const result = await api.energy.saveSettings({
        model: {idleWatts: num('idleWatts'), fullWatts: num('fullWatts'), extraWatts: num('extraWatts')},
        tariff: {
          day: num('day'),
          night: num('night'),
          dayStartsAt: num('dayStartsAt'),
          nightStartsAt: num('nightStartsAt'),
          currency: currency.trim(),
        },
      });
      showToast({title: result.message, variant: 'success'});
      setOpen(false);
      onSaved();
    } catch (err) {
      showToast({
        title: 'Не сохранено',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const input =
    'mt-1 min-h-[44px] w-full rounded-ui border border-rule bg-paper px-3 text-sm tabular-nums text-ink outline-none focus:border-ink ';

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-5 min-h-[44px] rounded-ui bg-wash px-4 text-sm font-medium text-ink"
      >
        Настроить мощность и тариф
      </button>
    );
  }

  return (
    <form onSubmit={save} className="mt-6 max-w-[38rem] border-t border-rule pt-5">
      <h2 className="section-title text-ink">Мощность и тариф</h2>
      <p className="mt-1 text-xs text-mute">
        Новая мощность действует на замеры с этой минуты; тариф пересчитывает и прошлые дни.
      </p>
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        {FIELDS.map(([key, label]) => (
          <label key={key} className="block text-xs text-mute">
            {label}
            <input
              inputMode={MODEL_KEYS.includes(key) || key === 'day' || key === 'night' ? 'decimal' : 'numeric'}
              value={values[key] ?? ''}
              onChange={(event) => setValues((prev) => ({...prev, [key]: event.target.value}))}
              className={input}
            />
          </label>
        ))}
        <label className="block text-xs text-mute">
          Знак валюты
          <input value={currency} onChange={(event) => setCurrency(event.target.value)} className={input} />
        </label>
      </div>
      <div className="mt-4 flex gap-2">
        <button
          type="submit"
          disabled={busy}
          className="min-h-[44px] rounded-ui bg-accent px-4 text-sm font-medium text-on-accent disabled:opacity-50"
        >
          Сохранить
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="min-h-[44px] rounded-ui bg-wash px-4 text-sm font-medium text-ink"
        >
          Отмена
        </button>
      </div>
    </form>
  );
};
