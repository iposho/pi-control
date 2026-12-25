import React from 'react';

interface SegmentedProps<T extends string | number> {
  /** Что выбирают — для чтения с экрана. */
  label: string;
  options: readonly {value: T; label: string; ariaLabel?: string}[];
  value: T;
  onChange: (value: T) => void;
  /** Главный переключатель экрана: на телефоне занимает всю ширину. */
  wide?: boolean;
  disabled?: boolean;
}

/**
 * Выбор одного из нескольких: все положения лежат в общей плашке, выбранное приподнято.
 * Пунктир остаётся только у действий, чтобы переключатель с ними не путали.
 */
export function Segmented<T extends string | number>({label, options, value, onChange, wide, disabled}: SegmentedProps<T>) {
  return (
    <div className={`segmented ${wide ? 'segmented-wide' : ''}`} role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          aria-label={option.ariaLabel}
          disabled={disabled}
          onClick={() => onChange(option.value)}
        >
          {/* Жирная копия держит ширину: при выборе соседние подписи не прыгают. */}
          <span data-label={option.label}>{option.label}</span>
        </button>
      ))}
    </div>
  );
}
