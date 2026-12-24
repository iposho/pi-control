/**
 * Цвета графиков. В атрибутах SVG переменные CSS не работают,
 * поэтому здесь повторены значения из src/index.css.
 */
export function chartColors(isDark: boolean) {
  return isDark
    ? {ink: '#ededed', second: '#6f6f6f', axis: '#9c9c9c', grid: 'rgba(255,255,255,0.16)'}
    : {ink: '#000000', second: '#9a9a9a', axis: '#6b6b6b', grid: 'rgba(0,0,0,0.14)'};
}
