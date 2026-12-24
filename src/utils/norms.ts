/**
 * Границы нормы для показателей. Одни и те же числа рисуют серую полосу на графиках,
 * красят значения и решают, о чём сказать на главной.
 * Пороги сервера совпадают с «Требует внимания» (src/screens/attention.ts).
 */
export interface Norm {
  /** Нижняя граница нормы; null — снизу границы нет. */
  lo: number | null;
  /** Верхняя граница нормы; null — сверху границы нет. */
  hi: number | null;
}

export const NORMS = {
  /** Комнатная температура, °C. */
  roomTemperature: {lo: 20, hi: 24},
  /** Влажность в комнате, %. Ниже 30 — сухо: одно число и для главной, и для «Климата», и для полосы на графиках. */
  humidity: {lo: 30, hi: 60},
  /** CO₂, ppm. */
  co2: {lo: null, hi: 800},
  /** Мелкая пыль PM2.5, мкг/м³. */
  pm25: {lo: null, hi: 15},
  /** Пыль PM10, мкг/м³. */
  pm10: {lo: null, hi: 45},
  /** Загрузка процессора, %. */
  cpuLoad: {lo: null, hi: 85},
  /** Температура процессора, °C. */
  cpuTemp: {lo: null, hi: 65},
  /** Память, %. */
  memory: {lo: null, hi: 75},
  /** Диск, %. */
  disk: {lo: null, hi: 80},
} satisfies Record<string, Norm>;

export function outOfNorm(value: number | null, norm: Norm): boolean {
  if (value === null) return false;
  return (norm.lo !== null && value < norm.lo) || (norm.hi !== null && value > norm.hi);
}
