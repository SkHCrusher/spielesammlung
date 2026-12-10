import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  earnsExtra,
  BONUS_POINTS,
  CATEGORIES,
  LOWER,
  UPPER,
  faceOf,
  isCategory,
  isFiveOfAKind,
  rawScore,
  scoreOptions,
  suggestCategory,
  totals,
  type Category,
  type Sheet,
} from '../src/games/wuerfel/scoring.js';

/** Bogen, in dem alle angegebenen Felder belegt sind (Wert 0, wenn nicht anders gesetzt). */
function sheetWith(categories: readonly Category[], values: Sheet = {}): Sheet {
  return Object.fromEntries(categories.map((c) => [c, values[c] ?? 0]));
}

describe('Felder', () => {
  test('13 Felder: 6 oben, 7 unten', () => {
    assert.equal(CATEGORIES.length, 13);
    assert.equal(UPPER.length, 6);
    assert.equal(LOWER.length, 7);
  });

  test('isCategory erkennt nur echte Felder', () => {
    assert.equal(isCategory('chance'), true);
    assert.equal(isCategory('kniffel'), false);
    assert.equal(isCategory(''), false);
    assert.equal(isCategory(undefined), false);
    assert.equal(isCategory(3), false);
    assert.equal(isCategory('__proto__'), false);
  });

  test('faceOf liefert die Augenzahl der oberen Felder', () => {
    assert.deepEqual(UPPER.map(faceOf), [1, 2, 3, 4, 5, 6]);
  });

  test('isFiveOfAKind', () => {
    assert.equal(isFiveOfAKind([3, 3, 3, 3, 3]), true);
    assert.equal(isFiveOfAKind([3, 3, 3, 3, 2]), false);
  });
});

describe('rawScore – oberer Teil', () => {
  test('zählt nur die passende Augenzahl', () => {
    const dice = [1, 2, 2, 6, 6];
    assert.equal(rawScore('einser', dice), 1);
    assert.equal(rawScore('zweier', dice), 4);
    assert.equal(rawScore('dreier', dice), 0);
    assert.equal(rawScore('vierer', dice), 0);
    assert.equal(rawScore('fuenfer', dice), 0);
    assert.equal(rawScore('sechser', dice), 12);
  });

  test('fünf Gleiche oben', () => {
    assert.equal(rawScore('sechser', [6, 6, 6, 6, 6]), 30);
    assert.equal(rawScore('einser', [1, 1, 1, 1, 1]), 5);
  });
});

describe('rawScore – unterer Teil', () => {
  test('Dreierpasch: mindestens drei Gleiche, Summe aller Würfel', () => {
    assert.equal(rawScore('dreierpasch', [4, 4, 4, 2, 1]), 15);
    assert.equal(rawScore('dreierpasch', [4, 4, 4, 4, 1]), 17);
    assert.equal(rawScore('dreierpasch', [2, 2, 2, 2, 2]), 10);
    assert.equal(rawScore('dreierpasch', [4, 4, 3, 2, 1]), 0);
  });

  test('Viererpasch: mindestens vier Gleiche, Summe aller Würfel', () => {
    assert.equal(rawScore('viererpasch', [6, 6, 6, 6, 2]), 26);
    assert.equal(rawScore('viererpasch', [6, 6, 6, 6, 6]), 30);
    assert.equal(rawScore('viererpasch', [6, 6, 6, 2, 2]), 0);
  });

  test('Full House: genau drei plus zwei', () => {
    assert.equal(rawScore('fullHouse', [2, 2, 5, 5, 5]), 25);
    assert.equal(rawScore('fullHouse', [5, 2, 5, 2, 5]), 25);
    assert.equal(rawScore('fullHouse', [5, 5, 5, 5, 5]), 0, 'fünf Gleiche sind ohne Joker kein Full House');
    assert.equal(rawScore('fullHouse', [5, 5, 5, 5, 2]), 0);
    assert.equal(rawScore('fullHouse', [2, 2, 5, 5, 1]), 0);
  });

  test('Kleine Straße: vier in Folge, auch mit doppeltem Würfel', () => {
    assert.equal(rawScore('kleineStrasse', [1, 2, 3, 4, 6]), 30);
    assert.equal(rawScore('kleineStrasse', [2, 3, 4, 5, 2]), 30);
    assert.equal(rawScore('kleineStrasse', [3, 4, 5, 6, 6]), 30);
    assert.equal(rawScore('kleineStrasse', [1, 2, 2, 3, 4]), 30);
    assert.equal(rawScore('kleineStrasse', [1, 2, 3, 4, 5]), 30, 'große Straße enthält eine kleine');
    assert.equal(rawScore('kleineStrasse', [1, 2, 3, 5, 6]), 0);
    assert.equal(rawScore('kleineStrasse', [1, 1, 3, 4, 5]), 0);
  });

  test('Große Straße: fünf in Folge, Reihenfolge egal', () => {
    assert.equal(rawScore('grosseStrasse', [1, 2, 3, 4, 5]), 40);
    assert.equal(rawScore('grosseStrasse', [6, 4, 2, 5, 3]), 40);
    assert.equal(rawScore('grosseStrasse', [1, 2, 3, 4, 6]), 0);
    assert.equal(rawScore('grosseStrasse', [2, 3, 4, 5, 5]), 0);
  });

  test('Fünferpasch: 50 Punkte', () => {
    assert.equal(rawScore('fuenferpasch', [2, 2, 2, 2, 2]), 50);
    assert.equal(rawScore('fuenferpasch', [2, 2, 2, 2, 3]), 0);
  });

  test('Chance: immer die Summe', () => {
    assert.equal(rawScore('chance', [1, 2, 3, 4, 6]), 16);
    assert.equal(rawScore('chance', [1, 1, 1, 1, 1]), 5);
    assert.equal(rawScore('chance', [6, 6, 6, 6, 6]), 30);
  });
});

describe('totals – Summen und Bonus', () => {
  test('leerer Bogen', () => {
    const t = totals({});
    assert.deepEqual(
      { upper: t.upper, bonus: t.bonus, lower: t.lower, total: t.total, filled: t.filled },
      { upper: 0, bonus: 0, lower: 0, total: 0, filled: 0 },
    );
    assert.equal(t.bonusMissing, 63);
    assert.equal(t.bonusReachable, true);
    assert.equal(t.bonusPace, 0);
  });

  test('genau 63 oben → 35 Bonus', () => {
    const t = totals({ einser: 3, zweier: 6, dreier: 9, vierer: 12, fuenfer: 15, sechser: 18 });
    assert.equal(t.upper, 63);
    assert.equal(t.bonus, BONUS_POINTS);
    assert.equal(t.upperTotal, 98);
    assert.equal(t.bonusMissing, 0);
    assert.equal(t.bonusPace, 0);
  });

  test('62 oben → kein Bonus, 1 fehlt, nicht mehr erreichbar', () => {
    const t = totals({ einser: 2, zweier: 6, dreier: 9, vierer: 12, fuenfer: 15, sechser: 18 });
    assert.equal(t.bonus, 0);
    assert.equal(t.bonusMissing, 1);
    assert.equal(t.bonusReachable, false);
    assert.equal(t.bonusPace, -1);
  });

  test('Bonus-Fortschritt: fehlende Punkte und Soll', () => {
    const t = totals({ sechser: 24, einser: 1 });
    assert.equal(t.bonusMissing, 38);
    assert.equal(t.bonusPace, 6 - 2);
    assert.equal(t.bonusReachable, true);
  });

  test('Bonus unerreichbar, wenn die freien Felder nicht mehr reichen', () => {
    assert.equal(totals({ sechser: 0, fuenfer: 0, vierer: 0 }).bonusReachable, false);
    // 0 bei Sechsern, Rest maximal: 5+10+15+20+25 = 75 → noch erreichbar
    assert.equal(totals({ sechser: 0 }).bonusReachable, true);
  });

  test('unten und Gesamtsumme, gestrichene Felder zählen als belegt', () => {
    const sheet: Sheet = { dreierpasch: 20, fullHouse: 25, fuenferpasch: 0, chance: 22, sechser: 24 };
    const t = totals(sheet);
    assert.equal(t.lower, 67);
    assert.equal(t.upper, 24);
    assert.equal(t.total, 91);
    assert.equal(t.filled, 5);
  });

  test('Bonus für weitere Fünferpasche: je 100, zählt unten und in die Gesamtsumme', () => {
    const sheet: Sheet = { fuenferpasch: 50, fuenfer: 25 };
    assert.equal(totals(sheet).extra, 0);
    const t = totals(sheet, 2);
    assert.equal(t.extra, 200);
    assert.equal(t.lower, 250);
    assert.equal(t.total, 275);
    assert.equal(earnsExtra({ fuenferpasch: 50 }, [3, 3, 3, 3, 3]), true);
    assert.equal(earnsExtra({ fuenferpasch: 0 }, [3, 3, 3, 3, 3]), false, 'gestrichen: kein Bonus');
    assert.equal(earnsExtra({}, [3, 3, 3, 3, 3]), false, 'der erste Fünferpasch');
    assert.equal(earnsExtra({ fuenferpasch: 50 }, [3, 3, 3, 3, 4]), false);
  });

  test('voller Bogen mit Höchstpunktzahl ohne Joker', () => {
    const sheet: Sheet = {
      einser: 5, zweier: 10, dreier: 15, vierer: 20, fuenfer: 25, sechser: 30,
      dreierpasch: 30, viererpasch: 30, fullHouse: 25, kleineStrasse: 30, grosseStrasse: 40, fuenferpasch: 50, chance: 30,
    };
    const t = totals(sheet);
    assert.equal(t.filled, 13);
    assert.equal(t.total, 105 + 35 + 235);
  });
});

describe('scoreOptions – erlaubte Felder', () => {
  test('ohne Joker: jedes freie Feld, auch mit 0', () => {
    const { options, joker } = scoreOptions({ chance: 20 }, [1, 2, 3, 4, 6]);
    assert.equal(joker, false);
    assert.equal(Object.keys(options).length, 12);
    assert.equal(options.chance, undefined, 'belegtes Feld');
    assert.equal(options.fuenferpasch, 0);
    assert.equal(options.kleineStrasse, 30);
  });

  test('voller Bogen: keine Optionen', () => {
    assert.deepEqual(scoreOptions(sheetWith(CATEGORIES), [1, 2, 3, 4, 5]).options, {});
  });

  test('erster Fünferpasch ist kein Joker', () => {
    const { options, joker } = scoreOptions({}, [3, 3, 3, 3, 3]);
    assert.equal(joker, false);
    assert.equal(options.fuenferpasch, 50);
    assert.equal(options.fullHouse, 0);
  });

  test('Joker: muss ins passende obere Feld, wenn frei', () => {
    const { options, joker } = scoreOptions({ fuenferpasch: 50 }, [4, 4, 4, 4, 4]);
    assert.equal(joker, true);
    assert.deepEqual(options, { vierer: 20 });
  });

  test('Joker gilt auch, wenn der Fünferpasch gestrichen wurde', () => {
    const { options, joker } = scoreOptions({ fuenferpasch: 0 }, [2, 2, 2, 2, 2]);
    assert.equal(joker, true);
    assert.deepEqual(options, { zweier: 10 });
  });

  test('Joker: oberes Feld belegt → freies unteres Feld, Full House und Straßen zählen voll', () => {
    const { options } = scoreOptions({ fuenferpasch: 50, vierer: 12, viererpasch: 22 }, [4, 4, 4, 4, 4]);
    assert.deepEqual(options, {
      dreierpasch: 20,
      fullHouse: 25,
      kleineStrasse: 30,
      grosseStrasse: 40,
      chance: 20,
    });
  });

  test('Joker: unten alles voll → ein freies oberes Feld streichen', () => {
    const sheet = sheetWith([...LOWER, 'sechser', 'einser']);
    const { options } = scoreOptions(sheet, [6, 6, 6, 6, 6]);
    assert.deepEqual(options, { zweier: 0, dreier: 0, vierer: 0, fuenfer: 0 });
  });
});

describe('suggestCategory – Tipp', () => {
  const tip = (sheet: Sheet, dice: number[]) => suggestCategory(sheet, scoreOptions(sheet, dice).options);

  test('empfiehlt nur erlaubte Felder', () => {
    for (const dice of [[1, 1, 2, 3, 5], [6, 6, 6, 2, 2], [4, 4, 4, 4, 4], [1, 2, 3, 4, 6]]) {
      const sheet: Sheet = { chance: 20, einser: 3 };
      const options = scoreOptions(sheet, dice).options;
      const pick = suggestCategory(sheet, options);
      assert.ok(pick && options[pick] !== undefined, `Tipp ${pick} für ${dice}`);
    }
  });

  test('offensichtliche Fälle', () => {
    assert.equal(tip({}, [1, 2, 3, 4, 5]), 'grosseStrasse');
    assert.equal(tip({}, [5, 5, 5, 5, 5]), 'fuenferpasch');
    assert.equal(tip({}, [3, 3, 5, 5, 5]), 'fullHouse');
  });

  test('sichert den Bonus, wenn er mit diesem Wurf erreicht wird', () => {
    const sheet: Sheet = { einser: 3, zweier: 6, dreier: 9, vierer: 12, fuenfer: 15 };
    assert.equal(tip(sheet, [6, 6, 6, 1, 2]), 'sechser');
  });

  test('fünf Gleiche: der Fünferpasch geht vor, auch wenn das obere Feld den Bonus brächte', () => {
    // 43 Punkte oben, fünf Vieren brächten mit 20 den Bonus – 50 Punkte sind trotzdem mehr wert
    const sheet: Sheet = { einser: 3, zweier: 6, dreier: 9, fuenfer: 25 };
    assert.equal(tip(sheet, [4, 4, 4, 4, 4]), 'fuenferpasch');
    for (let face = 1; face <= 6; face++) {
      assert.equal(tip({ chance: 20 }, [face, face, face, face, face]), 'fuenferpasch');
      assert.equal(tip({ einser: 4, zweier: 8, dreier: 12, fuenfer: 20, sechser: 18 }, Array(5).fill(face)), 'fuenferpasch');
    }
  });

  test('große Straße schlägt einen Bonus, der später noch leicht zu holen ist', () => {
    // 61 oben, Einser und Sechser noch offen: der Bonus kommt ohnehin
    const sheet: Sheet = { zweier: 10, dreier: 15, vierer: 16, fuenfer: 20 };
    assert.equal(tip(sheet, [2, 3, 4, 5, 6]), 'grosseStrasse');
  });

  test('beim Streichen wird ein Feld vorgeschlagen', () => {
    const sheet = sheetWith(CATEGORIES.filter((c) => c !== 'fuenferpasch' && c !== 'grosseStrasse'));
    const pick = tip(sheet, [1, 1, 2, 3, 6]);
    assert.ok(pick === 'fuenferpasch' || pick === 'grosseStrasse');
  });

  test('ohne Optionen kein Tipp', () => {
    assert.equal(suggestCategory({}, {}), null);
  });
});
