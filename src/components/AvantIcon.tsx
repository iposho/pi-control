import React from 'react';

/**
 * Значки вида «Авангард»: каждый собран из круга, полосы и квадрата, одной заливкой, без обводки.
 * Сетка 24×24. Знак изображает вещь и читается в одну краску размером 16 px.
 */
const GLYPHS: Record<string, React.ReactNode> = {
  // Дом: полоса-крыша и квадрат с дверью.
  home: (
    <>
      <rect x="1" y="4" width="22" height="4" />
      <path fillRule="evenodd" d="M4 10h16v11H4zM10 14v7h4v-7z" />
    </>
  ),
  // Процессор: квадрат и восемь ножек.
  system: (
    <>
      <rect x="7" y="7" width="10" height="10" />
      <path d="M8 2h3v3H8zM13 2h3v3h-3zM8 19h3v3H8zM13 19h3v3h-3zM2 8h3v3H2zM2 13h3v3H2zM19 8h3v3h-3zM19 13h3v3h-3z" />
    </>
  ),
  // Градусник: полоса и круг.
  climate: (
    <>
      <rect x="10" y="2" width="4" height="13" />
      <circle cx="12" cy="17" r="5" />
      <rect x="17" y="3" width="5" height="2.5" />
      <rect x="17" y="8" width="3.5" height="2.5" />
    </>
  ),
  // Контейнеры: три квадрата штабелем.
  docker: <path d="M8 2h8v8H8zM2 13h8v8H2zM14 13h8v8h-8z" />,
  // Камера: прямоугольник с круглым объективом.
  camera: (
    <>
      <rect x="6" y="3" width="6" height="3" />
      <path fillRule="evenodd" d="M2 7h20v14H2zM12 9.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z" />
    </>
  ),
  // Сервисы: три столбца разной высоты.
  services: <path d="M2 12h5v10H2zM9.5 2h5v20h-5zM17 8h5v14h-5z" />,
  // Нота: круг, стойка и флажок.
  media: (
    <>
      <circle cx="8" cy="17.5" r="4.5" />
      <rect x="9.5" y="2" width="3" height="15" />
      <rect x="9.5" y="2" width="10" height="4" />
    </>
  ),
  // Птица: круг, клюв и хвост-полоса.
  birdfeeder: (
    <>
      <path fillRule="evenodd" d="M12 5a7 7 0 1 1 0 14 7 7 0 0 1 0-14zM14 8.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z" />
      <path d="M18 10l5 2-5 2zM1 15h6v3H1z" />
    </>
  ),
  // Молния.
  energy: <path d="M14 1 4 14h6l-2 9 12-14h-7z" />,
  // Сводка дня: круг-солнце и полоса-облако.
  daily: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <rect x="6" y="15" width="17" height="6" />
    </>
  ),
  // Экран на ножке.
  devices: (
    <>
      <rect x="1" y="3" width="22" height="14" />
      <rect x="7" y="19" width="10" height="3" />
    </>
  ),
  // Плата: квадрат с круглым и квадратным вырезом.
  boards: (
    <path fillRule="evenodd" d="M2 2h20v20H2zM8.5 6a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM13 13v5h5v-5z" />
  ),
  // Загрузка: стрела в полосу.
  downloads: (
    <>
      <path d="M10 1h4v9h5l-7 8-7-8h5z" />
      <rect x="2" y="19.5" width="20" height="3" />
    </>
  ),
  // Помощник: квадратная голова, круглые глаза, антенна.
  assistant: (
    <>
      <rect x="10.5" y="1" width="3" height="4" />
      <path fillRule="evenodd" d="M3 6h18v15H3zM8.5 10.5a2.25 2.25 0 1 0 0 4.5 2.25 2.25 0 0 0 0-4.5zM15.5 10.5a2.25 2.25 0 1 0 0 4.5 2.25 2.25 0 0 0 0-4.5z" />
    </>
  ),
  // Ещё: три круга.
  more: (
    <>
      <circle cx="4" cy="12" r="3" />
      <circle cx="12" cy="12" r="3" />
      <circle cx="20" cy="12" r="3" />
    </>
  ),
  // Журнал: три строки.
  log: <path d="M2 4h20v3.5H2zM2 10.25h13v3.5H2zM2 16.5h17V20H2z" />,
  // Настройки: два ползунка — полоса и круг.
  settings: (
    <>
      <rect x="1" y="6" width="22" height="3" />
      <circle cx="16" cy="7.5" r="4" />
      <rect x="1" y="15" width="22" height="3" />
      <circle cx="8" cy="16.5" r="4" />
    </>
  ),
  // Справка: круг со знаком «i».
  help: (
    <path fillRule="evenodd" d="M12 1a11 11 0 1 1 0 22 11 11 0 0 1 0-22zM10.5 5.5v3h3v-3zM10.5 10.5v8h3v-8z" />
  ),
  // Поиск: кольцо и полоса.
  search: (
    <>
      <path fillRule="evenodd" d="M10 1a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM10 5a5 5 0 1 0 0 10 5 5 0 0 0 0-10z" />
      <path d="M15.2 17.7l2.5-2.5 5.3 5.3-2.5 2.5z" />
    </>
  ),
  // Колокол: полукруг, полоса и круг.
  bell: (
    <>
      <path d="M4 15v-4a8 8 0 0 1 16 0v4z" />
      <rect x="1" y="15" width="22" height="3" />
      <circle cx="12" cy="21" r="2.5" />
    </>
  ),
  // Назад: стрела влево.
  back: <path d="M11 3 2 12l9 9v-6.5h11v-5H11z" />,
};

export const hasAvantIcon = (name: string): boolean => name in GLYPHS;

export const AvantIcon: React.FC<{name: string; className?: string}> = ({name, className}) => (
  <svg
    viewBox="0 0 24 24"
    fill="currentColor"
    aria-hidden="true"
    className={`avant-icon ${className ?? ''}`}
  >
    {GLYPHS[name] ?? GLYPHS.more}
  </svg>
);
