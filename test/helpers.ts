/**
 * Würfelquelle mit vorgegebenen Augenzahlen für Tests. Würfe ziehen der Reihe nach aus der Liste;
 * alle anderen Zufallsaufrufe (z. B. Reihenfolge auslosen) liefern das Minimum.
 */
export function scriptedDice(...values: number[]) {
  const queue = [...values];
  const random = (min: number, max: number): number => {
    if (min === 1 && max === 7) {
      const value = queue.shift();
      if (value === undefined) throw new Error('Keine vorgegebenen Würfel mehr übrig');
      return value;
    }
    return min;
  };
  return Object.assign(random, {
    push: (...more: number[]) => queue.push(...more),
    remaining: () => queue.length,
  });
}
