import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { describe, test } from 'node:test';
import { codeOf, fitsAt, FlickenlandGame, groups, rotate, tileOf, type Tile } from '../src/games/flickenland/game.js';

const ONLINE = new Set(['dev-a', 'dev-b']);
const first = () => 0; // ohne Zufall: lauter Wiesen-Plättchen
const CENTER = 40; // Mitte des 9 × 9-Felds
const BELOW = 49;

/** Startplättchen und Hände (reihum je drei) vorgeben; der Rest kommt aus der Zufallsquelle. */
function started(tiles: string[], { names = ['Anna'], bots = 0, plaettchen = 8, random = first as (a: number, b: number) => number } = {}) {
  const game = new FlickenlandGame(random);
  names.forEach((name, i) => game.addSeat(i % 2 ? 'dev-b' : 'dev-a', name));
  for (let i = 0; i < bots; i++) game.addBot('dev-a');
  assert.equal(game.setSetting('plaettchen', plaettchen), null);
  game.stackTiles(...tiles);
  assert.equal(game.start(), null);
  return game;
}

const view = (game: FlickenlandGame) => game.view(ONLINE);
const place = (game: FlickenlandGame, tile: number, rotation: number, cell: number) => game.move('place', { tile, rotation, cell });

describe('Flickenland: Plättchen', () => {
  test('drehen im Uhrzeigersinn; die Mitte ist das häufigste Gelände', () => {
    assert.equal(codeOf(tileOf('0123')), '01230');
    assert.equal(codeOf(tileOf('0111')), '01111');
    assert.equal(codeOf(rotate(tileOf('0123'), 1)), '30120');
    assert.equal(codeOf(rotate(tileOf('0123'), 4)), '01230');
  });

  test('Zusammenhang: die Mitte verbindet, anderes Gelände nur über Eck', () => {
    assert.deepEqual(groups(tileOf('0000')), [0, 0, 0, 0]);
    assert.deepEqual(groups(tileOf('0101')), [0, 1, 0, 2], 'gegenüberliegende Wälder sind getrennt');
    assert.deepEqual(groups(tileOf('0011')), [0, 0, 1, 1], 'über Eck verbunden');
    assert.deepEqual(groups(tileOf('1002')), [1, 0, 0, 2]);
    assert.deepEqual(groups(rotate(tileOf('2211'), 1)), [1, 0, 0, 1], 'über Eck auch von links nach oben');
  });

  test('anlegen: frei, mit Nachbar, alle berührenden Kanten passen', () => {
    const board: (Tile | null)[] = new Array(81).fill(null);
    board[CENTER] = tileOf('0120');
    assert.equal(fitsAt(board, BELOW, tileOf('2000')), true);
    assert.equal(fitsAt(board, BELOW, tileOf('0002')), false, 'Kante passt nicht');
    assert.equal(fitsAt(board, CENTER, tileOf('0000')), false, 'belegt');
    assert.equal(fitsAt(board, 0, tileOf('0000')), false, 'ohne Nachbar');
    board[BELOW + 1] = tileOf('3333');
    assert.equal(fitsAt(board, BELOW, tileOf('2000')), false, 'zweiter Nachbar passt nicht');
    assert.equal(fitsAt(board, BELOW, tileOf('2300')), true);
  });
});

describe('Flickenland: Punkte', () => {
  test('ein vergrößertes Gebiet bringt so viele Punkte, wie es Plättchen hat', () => {
    const game = started(['0000', '0111', '0000', '0000']);
    assert.equal(view(game).options?.[0][0][BELOW], 2, 'Vorschau');
    assert.equal(place(game, 0, 0, BELOW), null);
    assert.equal(view(game).scores[game.seats[0].id], 2);
    assert.deepEqual(view(game).lastMove, { seq: 1, seatId: game.seats[0].id, cell: BELOW, points: 2, closed: 0 });
    assert.equal(view(game).board[BELOW], '01111');
    // Wiese rechts neben den Start: Gebiet aus drei Plättchen
    assert.equal(place(game, 1, 0, CENTER + 1), null);
    assert.equal(view(game).scores[game.seats[0].id], 5);
  });

  test('Dörfer zählen doppelt, abgeschlossene Gebiete noch einmal doppelt', () => {
    const game = started(['0030', '3000', '3111', '0000']);
    // Dorf oben an Dorf unten: zwei Plättchen, keine offene Kante mehr → 2 × 2 × 2
    assert.equal(view(game).options?.[0][0][BELOW], 8);
    assert.equal(place(game, 0, 0, BELOW), null);
    assert.deepEqual([view(game).lastMove?.points, view(game).lastMove?.closed], [8, 1]);
  });

  test('offenes Dorf: doppelt, aber nicht abgeschlossen; getrennte Gebiete zählen einzeln', () => {
    const game = started(['0030', '3030', '0000', '0000']);
    // Dorf läuft durch die Mitte nach unten weiter → offen: 2 × 2
    assert.equal(place(game, 0, 0, BELOW), null);
    assert.deepEqual([view(game).lastMove?.points, view(game).lastMove?.closed], [4, 0]);
  });

  test('der Spielfeldrand schließt ein Gebiet ab', () => {
    const game = started(['0000', '0000', '0000', '0000'], { plaettchen: 16 });
    // Wiesen von der Mitte bis an den oberen Rand: bleibt offen, weil die Wiese ringsum weitergeht
    for (const cell of [31, 22, 13, 4]) assert.equal(place(game, 0, 0, cell), null);
    assert.equal(view(game).lastMove?.closed, 0);
    assert.equal(view(game).lastMove?.points, 5);
  });
});

describe('Flickenland: Ablauf', () => {
  test('ungültige Züge werden abgelehnt', () => {
    const game = started(['0000', '1111', '0111', '0000']);
    assert.match(place(game, 0, 0, BELOW) ?? '', /passt das Plättchen nicht/);
    assert.match(place(game, 1, 0, 0) ?? '', /passt das Plättchen nicht/, 'ohne Nachbar');
    assert.match(place(game, 1, 0, CENTER) ?? '', /belegt/);
    assert.match(place(game, 3, 0, BELOW) ?? '', /hast du nicht/);
    assert.match(place(game, 1, 4, BELOW) ?? '', /gibt es nicht/);
    assert.match(place(game, 1, 0, 81) ?? '', /gibt es nicht/);
    assert.match(game.move('place', { tile: '1', rotation: 0, cell: BELOW }) ?? '', /hast du nicht/);
    assert.match(game.move('nehmen', {}) ?? '', /gibt es nicht/);
    assert.equal(place(game, 1, 0, BELOW), null);
    // gedreht passt dasselbe Plättchen auch rechts: Wiese zeigt nach links
    assert.equal(place(game, 1, 3, CENTER + 1), null);
  });

  test('reihum: Hand wird aufgefüllt, nur wer dran ist, darf legen', () => {
    const game = started([], { names: ['Anna', 'Ben'] });
    const [a, b] = game.seats.map((s) => s.id);
    assert.equal(view(game).currentSeatId, a);
    assert.equal(game.canControl('dev-b', ONLINE), false);
    assert.equal(place(game, 0, 0, BELOW), null);
    assert.equal(view(game).hands[a].length, 3);
    assert.deepEqual(view(game).turnsLeft, { [a]: 7, [b]: 8 });
    assert.equal(view(game).currentSeatId, b);
    assert.equal(game.canControl('dev-b', ONLINE), true);
  });

  test('passt kein Handplättchen, wird die Hand getauscht', () => {
    const game = started(['0000', '1111', '2222', '3333']);
    assert.deepEqual(view(game).hands[game.seats[0].id], ['00000', '00000', '00000']);
    assert.equal(view(game).turnsLeft[game.seats[0].id], 8, 'der Zug bleibt');
  });

  test('Ende, wenn alle ihre Plättchen gelegt haben; Rangliste nach Punkten', () => {
    const game = started([], { names: ['Anna', 'Ben'] });
    const [a, b] = game.seats.map((s) => s.id);
    for (let i = 0; i < 16; i++) {
      const cells = Object.keys(view(game).options![0][0]).map(Number);
      assert.equal(place(game, 0, 0, cells[0]), null);
    }
    const v = view(game);
    assert.equal(v.phase, 'finished');
    assert.equal(v.options, null);
    // Eine einzige Wiese wächst von 2 auf 17 Plättchen: Anna bekommt 2, 4, …, 16 – Ben 3, 5, …, 17
    assert.deepEqual(v.ranking, [{ seatId: b, total: 80 }, { seatId: a, total: 72 }]);
    assert.match(place(game, 0, 0, 0) ?? '', /läuft nicht/);
    assert.equal(game.restart(), null);
    assert.deepEqual(view(game).board, []);
  });

  test('die Spielleitung kann vorzeitig beenden', () => {
    const game = started([]);
    place(game, 0, 0, BELOW);
    assert.equal(game.end(), null);
    assert.deepEqual(view(game).ranking, [{ seatId: game.seats[0].id, total: 2 }]);
  });
});

describe('Flickenland: Computer', () => {
  test('nimmt den Zug mit den meisten Punkten', () => {
    // Start mit Dorf unten; der Computer hält das Plättchen, das es abschließt (8 Punkte)
    const game = started(['0030', '0000', '0000', '0000', '0000', '3000', '0000'], { bots: 1 });
    assert.equal(game.isBotTurn(), false);
    assert.match(game.botStep() ?? '', /nicht dran/);
    assert.equal(place(game, 0, 0, CENTER + 1), null);
    assert.equal(game.isBotTurn(), true);
    assert.equal(game.botStep(), null);
    assert.deepEqual([view(game).lastMove?.cell, view(game).lastMove?.points], [BELOW, 8]);
  });

  test('ganze Partien mit echtem Zufall: nur gültige Landschaften, Spiel endet', () => {
    for (let round = 0; round < 15; round++) {
      const game = new FlickenlandGame(randomInt);
      game.addSeat('dev-a', 'Anna');
      game.addBot('dev-a');
      game.addBot('dev-a');
      game.setSetting('plaettchen', 16);
      game.start();
      for (let guard = 0; view(game).phase === 'playing'; guard++) {
        assert.ok(guard < 200, 'Partie endet nicht');
        if (game.isBotTurn()) {
          assert.equal(game.botStep(), null);
          continue;
        }
        const options = view(game).options!;
        const found = options.flatMap((tile, t) => tile.flatMap((cells, r) => Object.keys(cells).map((c) => [t, r, Number(c)])))[0];
        assert.ok(found, 'wer dran ist, kann immer legen');
        assert.equal(place(game, found[0], found[1], found[2]), null);
      }
      // Jede Kante passt zum Nachbarn
      const board = view(game).board;
      board.forEach((code, cell) => {
        if (!code) return;
        const right = cell % 9 < 8 ? board[cell + 1] : null;
        const below = board[cell + 9] ?? null;
        if (right) assert.equal(code[1], right[3]);
        if (below) assert.equal(code[2], below[0]);
      });
      assert.ok(board.filter(Boolean).length > 30);
    }
  });
});
