import React from 'react';

/**
 * Подписи шкалы стоят у левого края, а не прижаты к графику:
 * так график занимает ту же ширину, что текст и переключатели над ним.
 */
export const AxisTick: React.FC<{y?: number; payload?: {value: number}; fill: string; format?: (value: number) => string}> = ({y, payload, fill, format}) => (
  <text x={0} y={y} dy="0.35em" textAnchor="start" fill={fill} fontSize={12}>
    {payload ? (format ? format(payload.value) : payload.value) : ''}
  </text>
);

/** Ширина шкалы под самую длинную подпись, с зазором до графика. */
export const axisWidth = (labels: string[]): number => Math.max(...labels.map((label) => label.length), 1) * 7 + 10;
