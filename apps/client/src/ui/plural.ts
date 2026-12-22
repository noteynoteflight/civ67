/** Русское склонение: plural(3, 'ход', 'хода', 'ходов') → «3 хода». */
export function plural(n: number, one: string, few: string, many: string): string {
  const tens = n % 100, unit = n % 10;
  const word = tens > 10 && tens < 20 ? many : unit === 1 ? one : unit > 1 && unit < 5 ? few : many;
  return `${n} ${word}`;
}

export const turnsLabel = (n: number) => plural(n, 'ход', 'хода', 'ходов');
