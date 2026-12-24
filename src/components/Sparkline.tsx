import React from 'react';
import type {Norm} from '../utils/norms';

interface SparklineProps {
  /** Значения по порядку, слева старые. Пропуски (null) пропускаются. */
  values: Array<number | null>;
  /** Границы нормы: рисуются серой полосой, точка «сейчас» краснеет за её пределами. */
  norm?: Norm;
  /** Общая шкала для нескольких графиков рядом. По умолчанию — по данным и норме. */
  min?: number;
  max?: number;
  width?: number;
  height?: number;
  className?: string;
  /** Что на графике — для экранных читалок. Без подписи график считается украшением. */
  label?: string;
}

/**
 * Строчный график: линия за период, серая полоса нормы и точка «сейчас».
 * Цвета берутся из темы, поэтому одинаково работает в светлой и тёмной.
 */
export const Sparkline: React.FC<SparklineProps> = ({values, norm, min, max, width = 120, height = 30, className, label}) => {
  const points = values
    .map((value, index) => ({value, index}))
    .filter((point): point is {value: number; index: number} => point.value !== null && Number.isFinite(point.value));
  if (points.length < 2) {
    return <span className={`block text-xs text-faint ${className ?? ''}`}>мало замеров</span>;
  }

  const data = points.map((point) => point.value);
  const lo = norm?.lo ?? null;
  const hi = norm?.hi ?? null;
  const low = min ?? Math.min(...data, ...(lo !== null ? [lo] : []));
  const high = max ?? Math.max(...data, ...(hi !== null ? [hi] : []));
  const span = high - low || 1;
  const pad = 4;
  const x = (index: number) => pad + (index * (width - pad * 2)) / (values.length - 1);
  const y = (value: number) => height - pad - ((Math.min(high, Math.max(low, value)) - low) / span) * (height - pad * 2);

  const last = points[points.length - 1];
  const bad = (lo !== null && last.value < lo) || (hi !== null && last.value > hi);
  const bandTop = hi !== null ? y(hi) : 0;
  const bandBottom = lo !== null ? y(lo) : height;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className={`block h-auto w-full ${className ?? ''}`}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {norm && (lo !== null || hi !== null) && (
        <rect x={0} y={bandTop} width={width} height={Math.max(2, bandBottom - bandTop)} style={{fill: 'var(--wash-2)'}} />
      )}
      <polyline
        points={points.map((point) => `${x(point.index).toFixed(1)},${y(point.value).toFixed(1)}`).join(' ')}
        fill="none"
        strokeWidth={1.5}
        strokeLinejoin="round"
        style={{stroke: 'var(--ink)'}}
      />
      <circle cx={x(last.index)} cy={y(last.value)} r={3} style={{fill: bad ? 'var(--danger)' : 'var(--ink)'}} />
    </svg>
  );
};
