import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WuerfelGame } from '../src/games/wuerfel/game.js';
import { rawScore, scoreOptions, suggestCategory, totals, type Sheet } from '../src/games/wuerfel/scoring.js';

test('obere Felder zählen nur die passende Augenzahl', () => {
  assert.equal(rawScore('dreier', [3, 3, 1, 3, 6]), 9);
  assert.equal(rawScore('sechser', [1, 2, 3, 4, 5]), 0);
});

test('Pasch-Felder zählen die Augensumme', () => {
  assert.equal(rawScore('dreierpasch', [4, 4, 4, 2, 1]), 15);
  assert.equal(rawScore('dreierpasch', [4, 4, 3, 2, 1]), 0);
  assert.equal(rawScore('viererpasch', [6, 6, 6, 6, 2]), 26);
  assert.equal(rawScore('viererpasch', [6, 6, 6, 6, 6]), 30);
  assert.equal(rawScore('viererpasch', [6, 6, 6, 2, 2]), 0);
});

test('Full House braucht genau drei plus zwei', () => {
  assert.equal(rawScore('fullHouse', [2, 2, 5, 5, 5]), 25);
  assert.equal(rawScore('fullHouse', [5, 5, 5, 5, 5]), 0);
  assert.equal(rawScore('fullHouse', [2, 2, 5, 5, 1]), 0);
});

test('Straßen', () => {
  assert.equal(rawScore('kleineStrasse', [1, 2, 3, 4, 6]), 30);
  assert.equal(rawScore('kleineStrasse', [3, 4, 5, 6, 6]), 30);
  assert.equal(rawScore('kleineStrasse', [1, 2, 3, 5, 6]), 0);
  assert.equal(rawScore('grosseStrasse', [2, 3, 4, 5, 6]), 40);
  assert.equal(rawScore('grosseStrasse', [5, 4, 3, 2, 1]), 40);
  assert.equal(rawScore('grosseStrasse', [1, 2, 3, 4, 6]), 0);
  assert.equal(rawScore('kleineStrasse', [1, 2, 3, 4, 5]), 30);
});

test('Fünferpasch und Chance', () => {
  assert.equal(rawScore('fuenferpasch', [2, 2, 2, 2, 2]), 50);
  assert.equal(rawScore('fuenferpasch', [2, 2, 2, 2, 3]), 0);
  assert.equal(rawScore('chance', [1, 2, 3, 4, 6]), 16);
});

test('Bonus ab 63 Punkten oben', () => {
  const sheet: Sheet = { einser: 3, zweier: 6, dreier: 9, vierer: 12, fuenfer: 15, sechser: 18 };
  const t = totals(sheet);
  assert.equal(t.upper, 63);
  assert.equal(t.bonus, 35);
  assert.equal(t.upperTotal, 98);
  assert.equal(t.bonusMissing, 0);
  assert.equal(t.bonusPace, 0);
});

test('Bonus-Fortschritt: fehlende Punkte, Soll und Erreichbarkeit', () => {
  const t = totals({ sechser: 24, einser: 1 });
  assert.equal(t.bonusMissing, 38);
  assert.equal(t.bonusPace, 6 - 2); // +6 bei den Sechsern, −2 bei den Einsern
  assert.equal(t.bonusReachable, true);
  const hopeless = totals({ sechser: 0, fuenfer: 0, vierer: 0 });
  assert.equal(hopeless.bonusReachable, false);
});

test('Joker: weiterer Fünferpasch muss erst ins passende obere Feld', () => {
  const { options, joker } = scoreOptions({ fuenferpasch: 50 }, [4, 4, 4, 4, 4]);
  assert.equal(joker, true);
  assert.deepEqual(options, { vierer: 20 });
});

test('Joker: oberes Feld belegt → unten frei wählbar, Straßen zählen voll', () => {
  const { options } = scoreOptions({ fuenferpasch: 0, vierer: 12 }, [4, 4, 4, 4, 4]);
  assert.equal(options.fullHouse, 25);
  assert.equal(options.kleineStrasse, 30);
  assert.equal(options.grosseStrasse, 40);
  assert.equal(options.chance, 20);
  assert.equal(options.einser, undefined);
});

test('Ohne Joker darf jedes freie Feld genommen werden (auch mit 0)', () => {
  const { options, joker } = scoreOptions({ chance: 20 }, [1, 2, 3, 4, 6]);
  assert.equal(joker, false);
  assert.equal(options.chance, undefined);
  assert.equal(options.fuenferpasch, 0);
  assert.equal(options.kleineStrasse, 30);
});

test('Tipp wählt die große Straße', () => {
  const { options } = scoreOptions({}, [1, 2, 3, 4, 5]);
  assert.equal(suggestCategory({}, options), 'grosseStrasse');
});

test('Spielablauf: drei Würfe, eintragen, nächster Spieler, Ende nach 13 Runden', () => {
  const game = new WuerfelGame();
  assert.equal(game.addSeat('dev-a', 'Anna'), null);
  assert.equal(game.addSeat('dev-a', 'Ben'), null);
  assert.notEqual(game.addSeat('dev-b', 'anna'), null, 'doppelter Name');
  assert.equal(game.start(), null);

  const connected = new Set(['dev-a']);
  assert.equal(game.canControl('dev-a', connected), true);
  assert.equal(game.canControl('dev-b', new Set(['dev-a', 'dev-b'])), false);

  assert.notEqual(game.score('chance'), null, 'erst würfeln');
  assert.notEqual(game.toggleHold(0), null, 'erst würfeln');
  for (let i = 0; i < 3; i++) assert.equal(game.roll(), null);
  assert.notEqual(game.roll(), null, 'nur drei Würfe');

  // Alle 26 Züge spielen
  const order = ['einser', 'zweier', 'dreier', 'vierer', 'fuenfer', 'sechser', 'dreierpasch',
    'viererpasch', 'fullHouse', 'kleineStrasse', 'grosseStrasse', 'fuenferpasch', 'chance'];
  let turns = 0;
  while (game.phase === 'playing') {
    const view = game.view(connected);
    if (view.turn!.rollsUsed === 0) game.roll();
    const free = Object.keys(game.view(connected).turn!.options);
    const pick = order.find((c) => free.includes(c))!;
    assert.equal(game.score(pick), null);
    turns++;
  }
  assert.equal(turns, 26);
  assert.equal(game.view(connected).ranking.length, 2);
  assert.equal(game.restart(), null);
  assert.equal(game.phase, 'setup');
  assert.equal(game.seats.length, 2);
});
