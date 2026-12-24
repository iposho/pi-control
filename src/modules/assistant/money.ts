/**
 * Деньги помощника. Правило одно на весь экран: расход показываем до цента.
 * Доли цента — шум («0,001 $» ничего не говорит), поэтому про них пишем «меньше 0,01 $».
 */
export const usd = (value: number): string => {
  // Ноль — это «0 $», а не «0,00 $»: копейки у нуля ничего не уточняют.
  if (value <= 0) return '0\u00a0$';
  if (value < 0.005) return 'меньше 0,01\u00a0$';
  return `${value.toLocaleString('ru-RU', {minimumFractionDigits: 2, maximumFractionDigits: 2})}\u00a0$`;
};

/**
 * Тариф — справочная цена за миллион токенов, а не расход: у дешёвых моделей она бывает 0,075 $,
 * и округление до цента соврало бы на несколько процентов. Поэтому до трёх знаков.
 */
export const rate = (value: number): string =>
  `${value.toLocaleString('ru-RU', {minimumFractionDigits: 2, maximumFractionDigits: 3})}\u00a0$`;

/** Круглая сумма кредитов пишется без копеек: «из 100 $», а не «из 100,00 $». */
const whole = (value: number): string =>
  Number.isInteger(value) ? `${value.toLocaleString('ru-RU')}\u00a0$` : usd(value);

/**
 * Строка под полем ввода. «Месяц» на сервере — календарный, поэтому «в этом месяце».
 * Кредиты считаются только по Anthropic: если платили и другим провайдерам,
 * «потрачено X из кредита» было бы неправдой — тогда остаток называется отдельно.
 */
export function usageSentence(usage: {
  monthCostUsd: number;
  remainingUsd: number | null;
  creditUsd: number;
  otherProviders: boolean;
}): string {
  const spent = `В этом месяце потрачено ${usd(usage.monthCostUsd)}`;
  if (usage.remainingUsd === null) return spent;
  if (usage.otherProviders) {
    return `${spent}; кредита Anthropic осталось ${whole(usage.remainingUsd)} из ${whole(usage.creditUsd)}`;
  }
  return `${spent} из ${whole(usage.creditUsd)} кредита Anthropic`;
}
