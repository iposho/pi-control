/**
 * Делит показание на число и единицу: «642 ppm» → ['642', ' ppm'], «−2°» → ['−2°', ''].
 * Знак градуса приклеен к числу и остаётся с ним; единица после пробела — отдельно.
 */
export function splitReading(text: string): [value: string, unit: string] {
  const match = /^(.*\d°?)([\s\u00a0\u202f]+\D*)$/su.exec(text);
  return match ? [match[1], match[2]] : [text, ''];
}
