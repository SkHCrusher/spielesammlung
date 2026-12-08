// Computer-Spieler für „Würfelglück“: entscheidet nach jedem Wurf, ob er einträgt
// oder welche Würfel er hält. Bewusst einfach und nachvollziehbar, aber solide.

import {
  FIVE_OF_A_KIND_POINTS,
  FULL_HOUSE_POINTS,
  LARGE_STRAIGHT_POINTS,
  SMALL_STRAIGHT_POINTS,
  UPPER,
  scoreOptions,
  suggestCategory,
  type Category,
  type Dice,
  type Sheet,
} from './scoring.js';

export type BotDecision = { score: Category } | { hold: boolean[] };

/** Längste Folge aufeinanderfolgender Augenzahlen im Wurf, z. B. [2,3,4]. */
function longestRun(dice: Dice): number[] {
  const faces = [...new Set(dice)].sort((a, b) => a - b);
  let best: number[] = [];
  let run: number[] = [];
  for (const face of faces) {
    run = run.length && face === run[run.length - 1] + 1 ? [...run, face] : [face];
    if (run.length > best.length) best = run;
  }
  return best;
}

export function decide(sheet: Sheet, dice: Dice, rollsLeft: number): BotDecision {
  const { options } = scoreOptions(sheet, dice);
  const best = suggestCategory(sheet, options);
  if (!best) throw new Error('Kein freies Feld mehr');
  if (rollsLeft === 0) return { score: best };

  // Sichere Top-Ergebnisse sofort nehmen
  const jackpots: [Category, number][] = [
    ['fuenferpasch', FIVE_OF_A_KIND_POINTS],
    ['grosseStrasse', LARGE_STRAIGHT_POINTS],
    ['fullHouse', FULL_HOUSE_POINTS],
  ];
  for (const [cat, points] of jackpots) if (options[cat] === points) return { score: cat };
  if (options.kleineStrasse === SMALL_STRAIGHT_POINTS && options.grosseStrasse === undefined) {
    return { score: 'kleineStrasse' };
  }

  const free = (cat: Category) => sheet[cat] === undefined;
  const counts = [0, 0, 0, 0, 0, 0, 0];
  for (const d of dice) counts[d]++;
  const maxCount = Math.max(...counts);

  // Auf eine Straße gehen, wenn sie noch frei ist und schon drei in Folge liegen
  const run = longestRun(dice);
  const wantsStraight = free('kleineStrasse') || free('grosseStrasse');
  if (wantsStraight && run.length >= 3 && maxCount <= 2) {
    const kept = new Set<number>();
    return {
      hold: dice.map((d) => {
        if (!run.includes(d) || kept.has(d)) return false;
        kept.add(d);
        return true;
      }),
    };
  }

  // Sonst auf mehrere Gleiche gehen: viele, hohe, und gern mit freiem oberen Feld
  let target = 0;
  let targetValue = -Infinity;
  for (let face = 1; face <= 6; face++) {
    if (counts[face] < 2) continue;
    const value = counts[face] * 10 + face + (free(UPPER[face - 1]) ? 4 : 0);
    if (value > targetValue) {
      targetValue = value;
      target = face;
    }
  }
  const hold = dice.map((d) => target > 0 && d === target);
  // Alles gehalten (z. B. weiterer Fünferpasch) → nichts mehr zu würfeln, also eintragen
  if (hold.every(Boolean)) return { score: best };
  return { hold };
}
