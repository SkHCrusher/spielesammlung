// Wertung für „Würfelglück“: fünf Würfel, drei Würfe pro Zug, 13 Felder.
// Reine Funktionen ohne Zustand, damit sie leicht zu testen sind.

export const UPPER = ['einser', 'zweier', 'dreier', 'vierer', 'fuenfer', 'sechser'] as const;
export const LOWER = [
  'dreierpasch',
  'viererpasch',
  'fullHouse',
  'kleineStrasse',
  'grosseStrasse',
  'fuenferpasch',
  'chance',
] as const;

export type UpperCategory = (typeof UPPER)[number];
export type LowerCategory = (typeof LOWER)[number];
export type Category = UpperCategory | LowerCategory;
export const CATEGORIES: readonly Category[] = [...UPPER, ...LOWER];

export const BONUS_THRESHOLD = 63;
export const BONUS_POINTS = 35;
export const FULL_HOUSE_POINTS = 25;
export const SMALL_STRAIGHT_POINTS = 30;
export const LARGE_STRAIGHT_POINTS = 40;
export const FIVE_OF_A_KIND_POINTS = 50;
/** Jeder weitere Fünferpasch bringt diese Punkte extra – wenn im Fünferpasch-Feld schon 50 stehen. */
export const EXTRA_FIVE_OF_A_KIND_POINTS = 100;

export type Sheet = Partial<Record<Category, number>>;
export type Dice = readonly number[];

export function isCategory(value: unknown): value is Category {
  return typeof value === 'string' && (CATEGORIES as readonly string[]).includes(value);
}

/** Augenzahl eines oberen Feldes (einser → 1 … sechser → 6). */
export function faceOf(category: UpperCategory): number {
  return UPPER.indexOf(category) + 1;
}

function counts(dice: Dice): number[] {
  const result = [0, 0, 0, 0, 0, 0, 0];
  for (const d of dice) result[d]++;
  return result;
}

function sum(dice: Dice): number {
  return dice.reduce((a, b) => a + b, 0);
}

function hasRun(c: number[], from: number, length: number): boolean {
  for (let face = from; face < from + length; face++) if (c[face] === 0) return false;
  return true;
}

export function isFiveOfAKind(dice: Dice): boolean {
  return dice.length === 5 && dice.every((d) => d === dice[0]);
}

/** Punkte, die der Wurf in einem Feld nach den normalen Regeln bringt. */
export function rawScore(category: Category, dice: Dice): number {
  const c = counts(dice);
  const max = Math.max(...c);
  switch (category) {
    case 'einser':
    case 'zweier':
    case 'dreier':
    case 'vierer':
    case 'fuenfer':
    case 'sechser': {
      const face = faceOf(category);
      return face * c[face];
    }
    case 'dreierpasch':
      return max >= 3 ? sum(dice) : 0;
    case 'viererpasch':
      return max >= 4 ? sum(dice) : 0;
    case 'fullHouse':
      return c.includes(3) && c.includes(2) ? FULL_HOUSE_POINTS : 0;
    case 'kleineStrasse':
      return hasRun(c, 1, 4) || hasRun(c, 2, 4) || hasRun(c, 3, 4) ? SMALL_STRAIGHT_POINTS : 0;
    case 'grosseStrasse':
      return hasRun(c, 1, 5) || hasRun(c, 2, 5) ? LARGE_STRAIGHT_POINTS : 0;
    case 'fuenferpasch':
      return max === 5 ? FIVE_OF_A_KIND_POINTS : 0;
    case 'chance':
      return sum(dice);
  }
}

export interface ScoreOptions {
  /** Felder, in die eingetragen werden darf, mit den Punkten dafür. */
  options: Partial<Record<Category, number>>;
  /** Weiterer Fünferpasch, obwohl das Fünferpasch-Feld schon belegt ist. */
  joker: boolean;
}

/** Bringt dieser Wurf den 100er-Bonus? Ein weiterer Fünferpasch, wenn im Feld schon die 50 stehen (nicht gestrichen). */
export function earnsExtra(sheet: Sheet, dice: Dice): boolean {
  return isFiveOfAKind(dice) && sheet.fuenferpasch === FIVE_OF_A_KIND_POINTS;
}

/**
 * Welche Felder darf man mit diesem Wurf belegen?
 *
 * Joker-Regel: Ist das Fünferpasch-Feld schon belegt (mit 50 oder gestrichen) und man wirft
 * erneut fünf Gleiche, muss man das passende obere Feld nehmen, falls es frei ist. Sonst darf
 * man ein beliebiges freies unteres Feld wählen – Full House und Straßen zählen dann voll.
 * Ist auch unten alles voll, wird ein freies oberes Feld gestrichen.
 */
export function scoreOptions(sheet: Sheet, dice: Dice): ScoreOptions {
  const free = CATEGORIES.filter((cat) => sheet[cat] === undefined);
  const options: Partial<Record<Category, number>> = {};

  const joker = isFiveOfAKind(dice) && sheet.fuenferpasch !== undefined;
  if (!joker) {
    for (const cat of free) options[cat] = rawScore(cat, dice);
    return { options, joker };
  }

  const matchingUpper = UPPER[dice[0] - 1];
  if (sheet[matchingUpper] === undefined) {
    options[matchingUpper] = rawScore(matchingUpper, dice);
    return { options, joker };
  }

  const freeLower = LOWER.filter((cat) => sheet[cat] === undefined);
  if (freeLower.length > 0) {
    for (const cat of freeLower) {
      if (cat === 'fullHouse') options[cat] = FULL_HOUSE_POINTS;
      else if (cat === 'kleineStrasse') options[cat] = SMALL_STRAIGHT_POINTS;
      else if (cat === 'grosseStrasse') options[cat] = LARGE_STRAIGHT_POINTS;
      else options[cat] = rawScore(cat, dice);
    }
    return { options, joker };
  }

  for (const cat of UPPER) if (sheet[cat] === undefined) options[cat] = 0;
  return { options, joker };
}

export interface Totals {
  upper: number;
  bonus: number;
  upperTotal: number;
  /** Bonus für weitere Fünferpasche (je 100) – zählt zum unteren Teil. */
  extra: number;
  lower: number;
  total: number;
  /** Wie viele Punkte oben noch bis zum Bonus fehlen (0, wenn erreicht). */
  bonusMissing: number;
  /** Ist der Bonus mit den freien oberen Feldern überhaupt noch erreichbar? */
  bonusReachable: boolean;
  /**
   * Abstand zum „Soll“: Wer in jedem oberen Feld drei Gleiche einträgt, landet genau bei 63.
   * Positiv = man liegt vor dem Plan, negativ = man muss später aufholen.
   */
  bonusPace: number;
  filled: number;
}

/** Summen eines Bogens; `extraPasche` = weitere Fünferpasche, für die es den 100er-Bonus gab. */
export function totals(sheet: Sheet, extraPasche = 0): Totals {
  let upper = 0;
  let pace = 0;
  let maxStillPossible = 0;
  for (const cat of UPPER) {
    const value = sheet[cat];
    if (value === undefined) {
      maxStillPossible += faceOf(cat) * 5;
    } else {
      upper += value;
      pace += value - faceOf(cat) * 3;
    }
  }
  const bonus = upper >= BONUS_THRESHOLD ? BONUS_POINTS : 0;
  const extra = extraPasche * EXTRA_FIVE_OF_A_KIND_POINTS;
  const lower = LOWER.reduce((acc, cat) => acc + (sheet[cat] ?? 0), 0) + extra;
  return {
    upper,
    bonus,
    upperTotal: upper + bonus,
    extra,
    lower,
    total: upper + bonus + lower,
    bonusMissing: Math.max(0, BONUS_THRESHOLD - upper),
    bonusReachable: upper + maxStillPossible >= BONUS_THRESHOLD,
    bonusPace: pace,
    filled: CATEGORIES.filter((cat) => sheet[cat] !== undefined).length,
  };
}

// Grobe Richtwerte, was ein Feld im Schnitt bringt. Der Tipp wählt das Feld, das im Vergleich
// dazu am meisten herausholt – bzw. beim Streichen am wenigsten verschenkt.
const TYPICAL: Record<Category, number> = {
  einser: 2,
  zweier: 5,
  dreier: 8,
  vierer: 11,
  fuenfer: 14,
  sechser: 17,
  dreierpasch: 17,
  viererpasch: 10,
  fullHouse: 18,
  kleineStrasse: 22,
  grosseStrasse: 24,
  fuenferpasch: 14,
  chance: 21,
};

/**
 * Empfehlung, wo der aktuelle Wurf am sinnvollsten eingetragen wird.
 *
 * Ein voller Fünferpasch (50) geht immer vor – mehr bringt kein Feld. Sonst zählt, wie viel der
 * Wurf gegenüber dem Üblichen herausholt. Der Bonus oben zählt nur dann voll, wenn er ohne
 * diesen Eintrag kaum noch zu holen wäre; sonst ist er später meist auch noch drin.
 */
export function suggestCategory(sheet: Sheet, options: Partial<Record<Category, number>>): Category | null {
  if (options.fuenferpasch === FIVE_OF_A_KIND_POINTS) return 'fuenferpasch';
  const before = totals(sheet);
  let best: Category | null = null;
  let bestValue = -Infinity;
  for (const cat of CATEGORIES) {
    const points = options[cat];
    if (points === undefined) continue;
    let value = points - TYPICAL[cat];
    if ((UPPER as readonly string[]).includes(cat)) {
      const upperAfter = before.upper + points;
      if (before.bonus === 0 && upperAfter >= BONUS_THRESHOLD) {
        // Kommt der Bonus auch mit einem durchschnittlichen Wurf in diesem Feld zusammen?
        const others = UPPER.filter((o) => o !== cat && sheet[o] === undefined);
        const later = before.upper + faceOf(cat as UpperCategory) * 3 + others.reduce((a, o) => a + faceOf(o) * 3, 0);
        const lastChance = others.length === 0 || later < BONUS_THRESHOLD;
        value += lastChance ? BONUS_POINTS : BONUS_POINTS * 0.4;
      } else if (before.bonusReachable && before.bonus === 0) {
        // Unter dem Soll bleiben gefährdet den Bonus, darüber liegen hilft.
        value += (points - faceOf(cat as UpperCategory) * 3) * 0.8;
      }
    }
    if (value > bestValue) {
      bestValue = value;
      best = cat;
    }
  }
  return best;
}
