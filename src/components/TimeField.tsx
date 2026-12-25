import React from 'react';

interface TimeFieldProps {
  value: string;
  onChange: (value: string) => void;
  /** Подпись для чтения с экрана, если рядом нет <label>. */
  label?: string;
}

/** Время прямо в строке текста: пунктир снизу, нажатие открывает выбор времени. */
export const TimeField: React.FC<TimeFieldProps> = ({value, onChange, label}) => (
  <input
    type="time"
    required
    aria-label={label}
    value={value}
    onChange={(event) => event.target.value && onChange(event.target.value)}
    onClick={(event) => {
      try {
        event.currentTarget.showPicker();
      } catch {
        // Браузер не умеет открывать выбор сам — время можно набрать с клавиатуры.
      }
    }}
    className="time-inline"
  />
);
