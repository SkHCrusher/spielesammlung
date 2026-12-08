import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { describe, test } from 'node:test';
import { decide } from '../src/games/wuerfel/bot.js';
import { WuerfelGame } from '../src/games/wuerfel/game.js';
import { CATEGORIES, scoreOptions, type Sheet } from '../src/games/wuerfel/scoring.js';
import { scriptedDice } from './helpers.js';

const NONE = new Set<string>();

describe('Computer-Spieler: Entscheidungen', () => {
  test('nimmt sichere Top-Ergebnisse sofort', () => {
    assert.deepEqual(decide({}, [4, 4, 4, 4, 4], 2), { score: 'fuenferpasch' });
    assert.deepEqual(decide({}, [2, 3, 4, 5, 6], 2), { score: 'grosseStrasse' });
    assert.deepEqual(decide({}, [3, 3, 5, 5, 5], 2), { score: 'fullHouse' });
  });

  test('kleine Straße sofort, wenn die große schon belegt ist', () => {
    assert.deepEqual(decide({ grosseStrasse: 40 }, [1, 2, 3, 4, 6], 2), { score: 'kleineStrasse' });
  });

  test('geht auf eine Straße, wenn drei in Folge liegen', () => {
    assert.deepEqual(decide({}, [2, 3, 4, 4, 6], 2), { hold: [true, true, true, false, false] });
  });

  test('hält sonst die besten Gleichen', () => {
    assert.deepEqual(decide({}, [6, 6, 1, 6, 2], 2), { hold: [true, true, false, true, false] });
    // zwei Paare: das höhere mit freiem oberen Feld
    assert.deepEqual(decide({ sechser: 18 }, [6, 6, 5, 5, 1], 1), { hold: [false, false, true, true, false] });
  });

  test('ohne Würfe trägt er ein freies, erlaubtes Feld ein', () => {
    const sheet: Sheet = { chance: 20, einser: 3 };
    const decision = decide(sheet, [1, 1, 2, 3, 6], 0);
    assert.ok('score' in decision);
    assert.ok(decision.score in scoreOptions(sheet, [1, 1, 2, 3, 6]).options);
  });

  test('weiterer Fünferpasch bei belegtem Feld: Joker wird eingetragen statt alles zu halten', () => {
    const sheet: Sheet = { fuenferpasch: 50, dreier: 9 };
    const decision = decide(sheet, [3, 3, 3, 3, 3], 2);
    assert.ok('score' in decision);
    assert.ok(decision.score in scoreOptions(sheet, [3, 3, 3, 3, 3]).options);
  });
});

describe('Computer-Spieler im Spiel', () => {
  test('botStep nur, wenn der Computer dran ist', () => {
    const game = new WuerfelGame(scriptedDice());
    game.addSeat('dev-a', 'Anna');
    game.addBot('dev-a');
    game.start();
    assert.equal(game.isBotTurn(), false);
    assert.equal(game.botStep(), 'Gerade ist kein Computer dran.');
    assert.equal(game.canControl('dev-a', NONE), true);
  });

  test('Computer-Plätze darf kein Gerät steuern', () => {
    const game = new WuerfelGame(scriptedDice(1, 2, 3, 4, 6));
    game.addBot('dev-a');
    game.addSeat('dev-a', 'Anna');
    game.start();
    assert.equal(game.isBotTurn(), true);
    assert.equal(game.canControl('dev-a', new Set(['dev-a'])), false);
    assert.equal(game.canControl('dev-a', NONE), false, 'auch nicht, wenn „offline“');
  });

  test('nur Computer → Start wird abgelehnt', () => {
    const game = new WuerfelGame();
    game.addBot('dev-a');
    assert.equal(game.start(), 'Mindestens ein Mensch muss mitspielen.');
  });

  test('Computer bekommen freie Namen', () => {
    const game = new WuerfelGame();
    game.addSeat('dev-a', 'Robbi');
    game.addBot('dev-a');
    game.addBot('dev-a');
    assert.deepEqual(game.seats.map((s) => [s.name, s.bot]), [['Robbi', false], ['Chip', true], ['Pixel', true]]);
  });

  test('ganze Spiele mit Zufallswürfeln: der Computer macht nur erlaubte Züge und füllt seinen Bogen', () => {
    for (let run = 0; run < 25; run++) {
      const game = new WuerfelGame(randomInt);
      game.addSeat('dev-a', 'Anna');
      game.addBot('dev-a');
      game.addBot('dev-a');
      game.start();
      let steps = 0;
      while (game.phase === 'playing') {
        if (game.isBotTurn()) {
          assert.equal(game.botStep(), null);
        } else {
          assert.equal(game.move('roll', {}), null);
          const [first] = Object.keys(game.view(NONE).turn!.options);
          assert.equal(game.move('score', { category: first }), null);
        }
        assert.ok(++steps < 2000, 'Spiel endet nicht');
      }
      const v = game.view(NONE);
      for (const seat of v.seats) assert.equal(v.sheets[seat.id].totals.filled, CATEGORIES.length);
    }
  });

  test('der Computer spielt ordentlich (Durchschnitt über viele Spiele)', () => {
    let sum = 0;
    const games = 60;
    for (let run = 0; run < games; run++) {
      const game = new WuerfelGame(randomInt);
      game.addBot('dev-a');
      game.addSeat('dev-a', 'Anna');
      game.start();
      while (game.phase === 'playing') {
        if (game.isBotTurn()) game.botStep();
        else {
          game.move('roll', {});
          game.move('score', { category: Object.keys(game.view(NONE).turn!.options)[0] });
        }
      }
      sum += game.view(NONE).ranking.find((r) => r.seatId === game.seats[0].id)!.total;
    }
    // Zufällig eintragen bringt ~ 45–60 Punkte; ein vernünftiger Computer deutlich über 150.
    assert.ok(sum / games > 150, `Durchschnitt nur ${Math.round(sum / games)}`);
  });
});
