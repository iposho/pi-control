import React from 'react';
import {useApp} from '../context/AppContext';

/**
 * Переключатель темы под рукой: одно нажатие вместо похода в настройки.
 * Действие на этом же экране и без последствий — поэтому пунктирная ссылка, а не кнопка.
 * Называет то, что получится, а не то, что сейчас: «Тёмная тема» на светлом фоне.
 * Выбор «как в системе» живёт в настройках; нажатие здесь заменяет его явной темой.
 */
export const ThemeToggle: React.FC<{className?: string}> = ({className = ''}) => {
  const {resolvedTheme, updateSettings} = useApp();
  const next = resolvedTheme === 'dark' ? 'light' : 'dark';

  return (
    <button
      type="button"
      onClick={() => updateSettings({theme: next})}
      className={`link-action inline-flex min-h-11 items-center text-sm text-mute ${className}`}
    >
      {next === 'dark' ? 'Тёмная тема' : 'Светлая тема'}
    </button>
  );
};
