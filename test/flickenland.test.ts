import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { describe, test } from 'node:test';
import { around, at, codeOf, fitsAt, FlickenlandGame, groups, rotate, tileOf, type Board } from '../src/games/flickenland/game.js';

const ONLINE = new Set(['dev-a', 'dev-b']);
const first = () => 0; // ohne Zufall: lauter Wiesen-Plättchen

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
const place = (game: FlickenlandGame, tile: number, rotation: number, cell: string, figure?: number) =>
  game.move('place', { tile, rotation, cell, figure });
const tileAt = (game: FlickenlandGame, x: number, y: number) => view(game).board.find((t) => t[0] === x && t[1] === y)?.[2];

describe('Flickenland: Plättchen', () => {
  test('drehen im Uhrzeigersinn; die Mitte ist das häufigste Gelände', () => {
    assert.equal(codeOf(tileOf('0120')), '01200-');
    assert.equal(codeOf(tileOf('0111')), '01111-');
    assert.equal(codeOf(tileOf('1100T')), '11001T');
    assert.equal(codeOf(tileOf('2000K')), '20000K', 'ein Kloster steht auf der Wiese');
    assert.equal(codeOf(rotate(tileOf('0120'), 1)), '00120-');
    assert.equal(codeOf(rotate(tileOf('2000K'), 4)), '20000K');
  });

  test('Zusammenhang: die Mitte verbindet, anderes Gelände nur über Eck', () => {
    assert.deepEqual(groups(tileOf('0000')), [0, 0, 0, 0]);
    assert.deepEqual(groups(tileOf('0202')), [1, 0, 2, 0], 'der Weg läuft durch und trennt die Wiesen');
    assert.deepEqual(groups(tileOf('2000')), [1, 0, 0, 0]);
    assert.deepEqual(groups(tileOf('0011')), [1, 1, 0, 0], 'über Eck verbunden');
    assert.deepEqual(groups(rotate(tileOf('1002'), 0)), [1, 0, 0, 2]);
  });

  test('anlegen: frei, mit Nachbar, alle berührenden Kanten passen – in alle Richtungen', () => {
    const board: Board = new Map([[at(0, 0), tileOf('0120')]]);
    assert.equal(fitsAt(board, at(0, 1), tileOf('2000')), true);
    assert.equal(fitsAt(board, at(0, 1), tileOf('0002')), false, 'Kante passt nicht');
    assert.equal(fitsAt(board, at(0, 0), tileOf('0000')), false, 'belegt');
    assert.equal(fitsAt(board, at(3, 3), tileOf('0000')), false, 'ohne Nachbar');
    assert.equal(fitsAt(board, at(-1, 0), tileOf('0000')), true, 'auch links vom Start');
    board.set(at(1, 1), tileOf('1111'));
    assert.equal(fitsAt(board, at(0, 1), tileOf('2000')), false, 'zweiter Nachbar passt nicht');
    assert.equal(fitsAt(board, at(0, 1), tileOf('2100')), true);
    assert.equal(around(board, at(0, 1)), 2);
  });
});

describe('Flickenland: Figuren und Wertung', () => {
  test('Weg: geschlossen 1 Punkt je Plättchen, die Figur kommt zurück', () => {
    // Start: Weg endet nach rechts. Hand: Weg quer durch, Weg-Ende, Wiese
    const game = started(['0200', '0202', '0002', '0000']);
    const [a] = game.seats.map((s) => s.id);
    assert.deepEqual(view(game).options?.[0][0]['1,0'], [[1, 0, 0], [0, 2, -1], [2, 0, 2]], 'Wiese oben, Weg, Wiese unten');
    assert.equal(place(game, 0, 0, '1,0', 0), null);
    assert.deepEqual(view(game).figures, [[1, 0, a, -1]]);
    assert.equal(view(game).figuresLeft[a], 4);
    assert.deepEqual(view(game).lastMove, { seq: 1, seatId: a, cell: '1,0', figure: true, gains: [] });
    assert.equal(view(game).scores[a], 0, 'offen: noch keine Punkte');
    assert.equal(place(game, 1, 0, '2,0'), null);
    assert.deepEqual(view(game).lastMove?.gains, [{ seatId: a, points: 3, kind: 2 }]);
    assert.equal(view(game).scores[a], 3);
    assert.equal(view(game).figuresLeft[a], 5);
    assert.deepEqual(view(game).figures, []);
  });

  test('Burg: geschlossen 2 Punkte je Plättchen und 2 je Turm; im besetzten Gebiet ist kein Platz', () => {
    const game = started(['0010', '1010T', '1000', '0000']);
    const [a] = game.seats.map((s) => s.id);
    assert.equal(place(game, 0, 0, '0,1', 0), null);
    assert.match(place(game, 1, 0, '0,2', 1) ?? '', /schon eine Figur/);
    assert.equal(tileAt(game, 0, 2), undefined, 'der abgelehnte Zug hat nichts gelegt');
    assert.deepEqual(view(game).options?.[1][0]['0,2'], [[0, 0, -1]], 'nur die Wiese ist frei');
    assert.equal(place(game, 1, 0, '0,2', 0), null);
    assert.deepEqual(view(game).lastMove?.gains, [{ seatId: a, points: 8, kind: 1 }]);
    assert.equal(view(game).scores[a], 8);
    assert.equal(view(game).figuresLeft[a], 4, 'die Figur auf der Wiese bleibt stehen');
    assert.deepEqual(view(game).figures, [[0, 2, a, -1]]);
  });

  test('wachsen zwei besetzte Burgen zusammen, bekommen bei Gleichstand beide die Punkte', () => {
    const game = started(['0000', '0100', '0011', '0000', '1000', '0000', '0000'], { names: ['Anna', 'Ben'] });
    const [a, b] = game.seats.map((s) => s.id);
    assert.equal(place(game, 0, 0, '0,-1', 1), null);
    assert.equal(place(game, 0, 0, '1,0', 1), null);
    assert.deepEqual(view(game).options?.[1][0]['1,-1'].map((spot) => spot[1]), [0], 'in die Burg darf niemand mehr');
    assert.equal(place(game, 1, 0, '1,-1'), null);
    assert.deepEqual(view(game).lastMove?.gains, [{ seatId: a, points: 6, kind: 1 }, { seatId: b, points: 6, kind: 1 }]);
    assert.deepEqual(view(game).scores, { [a]: 6, [b]: 6 });
    assert.deepEqual(view(game).figuresLeft, { [a]: 5, [b]: 5 });
  });

  test('Kloster: rundum umbaut bringt 9 Punkte', () => {
    const game = started(['0000', '0000K']);
    const [a] = game.seats.map((s) => s.id);
    assert.deepEqual(view(game).options?.[0][0]['1,0'], [[-1, 3, -1], [0, 0, 0]]);
    assert.equal(place(game, 0, 0, '1,0', -1), null);
    for (const cell of ['0,-1', '1,-1', '2,-1', '2,0', '0,1', '1,1']) assert.equal(place(game, 0, 0, cell), null);
    assert.equal(view(game).scores[a], 0);
    assert.equal(place(game, 0, 0, '2,1'), null);
    assert.deepEqual(view(game).lastMove?.gains, [{ seatId: a, points: 9, kind: 3 }]);
    assert.equal(view(game).phase, 'finished');
    assert.deepEqual(view(game).ranking, [{ seatId: a, total: 9 }]);
  });

  test('Schlusswertung: offene Burg 1 je Plättchen und Turm, Kloster 1 + Nachbarn, Wiese 1 je zwei Plättchen', () => {
    const castle = started(['0010', '1010T']);
    assert.equal(place(castle, 0, 0, '0,1', 0), null);
    assert.equal(castle.end(), null);
    assert.deepEqual(view(castle).finale, [{ seatId: castle.seats[0].id, points: 3, kind: 1 }]);

    const cloister = started(['0000', '0000K']);
    assert.equal(place(cloister, 0, 0, '1,0', -1), null);
    assert.equal(place(cloister, 0, 0, '1,1'), null);
    assert.equal(cloister.end(), null);
    assert.deepEqual(view(cloister).finale, [{ seatId: cloister.seats[0].id, points: 3, kind: 3 }]);

    const road = started(['0200', '0202']);
    assert.equal(place(road, 0, 0, '1,0', 0), null);
    assert.equal(road.end(), null);
    assert.deepEqual(view(road).finale, [{ seatId: road.seats[0].id, points: 2, kind: 2 }]);

    const meadow = started([]);
    assert.equal(place(meadow, 0, 0, '1,0', 0), null);
    assert.equal(place(meadow, 0, 0, '2,0'), null);
    assert.equal(meadow.end(), null);
    assert.deepEqual(view(meadow).finale, [{ seatId: meadow.seats[0].id, points: 1, kind: 0 }]);
    assert.deepEqual(view(meadow).ranking, [{ seatId: meadow.seats[0].id, total: 1 }]);
    assert.deepEqual(view(meadow).figures, []);
  });

  test('fünf Figuren je Person: sind alle gesetzt, geht keine mehr', () => {
    const game = started(['0000', ...Array(8).fill('1000')]);
    const [a] = game.seats.map((s) => s.id);
    // Fünf Burgstücke, die alle von der Landschaft weg zeigen
    for (const [rotation, cell] of [[0, '0,-1'], [1, '1,0'], [2, '0,1'], [3, '-1,0'], [0, '1,-1']] as const) {
      assert.equal(place(game, 0, rotation, cell, 1), null);
    }
    assert.equal(view(game).figuresLeft[a], 0);
    assert.deepEqual(view(game).options?.[0][0]['-1,-1'], [], 'keine Stelle mehr im Angebot');
    assert.match(place(game, 0, 0, '-1,-1', 1) ?? '', /keine Figur mehr/);
    assert.equal(place(game, 0, 0, '-1,-1'), null);
  });
});

describe('Flickenland: Ablauf', () => {
  test('ungültige Züge werden abgelehnt', () => {
    const game = started(['0000', '1111', '0111', '0000']);
    assert.match(place(game, 0, 0, '0,1') ?? '', /passt das Plättchen nicht/);
    assert.match(place(game, 1, 0, '5,5') ?? '', /passt das Plättchen nicht/, 'ohne Nachbar');
    assert.match(place(game, 1, 0, '0,0') ?? '', /belegt/);
    assert.match(place(game, 3, 0, '0,1') ?? '', /hast du nicht/);
    assert.match(place(game, 1, 4, '0,1') ?? '', /gibt es nicht/);
    assert.match(place(game, 1, 0, '0;1') ?? '', /gibt es nicht/);
    assert.match(place(game, 1, 0, '0,1', 7) ?? '', /keine Figur stehen/);
    assert.match(game.move('place', { tile: '1', rotation: 0, cell: '0,1' }) ?? '', /hast du nicht/);
    assert.match(game.move('nehmen', {}) ?? '', /gibt es nicht/);
    // gedreht passt das Plättchen auch rechts: Wiese zeigt nach links
    assert.equal(place(game, 1, 3, '1,0'), null);
    assert.equal(tileAt(game, 1, 0), '11101-');
  });

  test('reihum: Hand wird aufgefüllt, nur wer dran ist, darf legen', () => {
    const game = started([], { names: ['Anna', 'Ben'] });
    const [a, b] = game.seats.map((s) => s.id);
    assert.equal(view(game).currentSeatId, a);
    assert.equal(game.canControl('dev-b', ONLINE), false);
    assert.equal(place(game, 0, 0, '0,1'), null);
    assert.equal(view(game).hands[a].length, 3);
    assert.deepEqual(view(game).turnsLeft, { [a]: 7, [b]: 8 });
    assert.equal(view(game).currentSeatId, b);
    assert.equal(game.canControl('dev-b', ONLINE), true);
  });

  test('passt kein Handplättchen, wird die Hand getauscht', () => {
    const game = started(['0000', '1111', '2222', '1212']);
    assert.deepEqual(view(game).hands[game.seats[0].id], ['00000-', '00000-', '00000-']);
    assert.equal(view(game).turnsLeft[game.seats[0].id], 8, 'der Zug bleibt');
  });

  test('Ende, wenn alle ihre Plättchen gelegt haben; danach neu starten', () => {
    const game = started([], { names: ['Anna', 'Ben'] });
    const [a, b] = game.seats.map((s) => s.id);
    // Anna stellt gleich eine Figur auf die große Wiese – am Ende 17 Plättchen → 8 Punkte
    assert.equal(place(game, 0, 0, '1,0', 0), null);
    for (let i = 0; i < 15; i++) {
      const [cell, spots] = Object.entries(view(game).options![0][0])[0];
      assert.deepEqual(spots, [], 'die Wiese ist besetzt');
      assert.equal(place(game, 0, 0, cell), null);
    }
    const v = view(game);
    assert.equal(v.phase, 'finished');
    assert.equal(v.options, null);
    assert.deepEqual(v.ranking, [{ seatId: a, total: 8 }, { seatId: b, total: 0 }]);
    assert.match(place(game, 0, 0, '9,9') ?? '', /läuft nicht/);
    assert.equal(game.restart(), null);
    assert.deepEqual(view(game).board, []);
  });
});

describe('Flickenland: Computer', () => {
  test('schließt, was ihm Punkte bringt', () => {
    const game = started(['0010', '0000', '0000', '0000', '1010', '1000', '0000'], { bots: 1 });
    const bot = game.seats[1].id;
    assert.equal(game.isBotTurn(), false);
    assert.match(game.botStep() ?? '', /nicht dran/);
    assert.equal(place(game, 0, 0, '1,0'), null);
    assert.equal(game.isBotTurn(), true);
    assert.equal(game.botStep(), null);
    // Er nimmt die Burg mit Figur: sofort geschlossen (Start + sein Plättchen) = 4 Punkte
    assert.deepEqual(view(game).lastMove?.gains, [{ seatId: bot, points: 4, kind: 1 }]);
    assert.equal(view(game).figuresLeft[bot], 5);
  });

  test('ganze Partien mit echtem Zufall: nur gültige Landschaften, alle Figuren kommen zurück', () => {
    for (let round = 0; round < 15; round++) {
      const game = new FlickenlandGame(randomInt);
      game.addSeat('dev-a', 'Anna');
      game.addBot('dev-a');
      game.addBot('dev-a');
      game.setSetting('plaettchen', 16);
      game.start();
      for (let guard = 0; view(game).phase === 'playing'; guard++) {
        assert.ok(guard < 200, 'Partie endet nicht');
        const v = view(game);
        for (const left of Object.values(v.figuresLeft)) assert.ok(left >= 0 && left <= 5);
        assert.equal(v.figures.length, 15 - Object.values(v.figuresLeft).reduce((sum, n) => sum + n, 0));
        if (game.isBotTurn()) {
          assert.equal(game.botStep(), null);
          continue;
        }
        const found = v.options!.flatMap((tile, t) => tile.flatMap((cells, r) => Object.entries(cells).map(([c, spots]) => [t, r, c, spots] as const)))[0];
        assert.ok(found, 'wer dran ist, kann immer legen');
        const spots = found[3];
        assert.equal(place(game, found[0], found[1], found[2], spots.length ? spots[guard % spots.length][0] : undefined), null);
      }
      // Jede Kante passt zum Nachbarn
      const v = view(game);
      const board = new Map(v.board.map(([x, y, code]) => [`${x},${y}`, code]));
      for (const [x, y, code] of v.board) {
        const right = board.get(`${x + 1},${y}`);
        const below = board.get(`${x},${y + 1}`);
        if (right) assert.equal(code[1], right[3]);
        if (below) assert.equal(code[2], below[0]);
      }
      assert.ok(v.board.length > 30);
      assert.deepEqual(v.figures, []);
      assert.deepEqual(Object.values(v.figuresLeft), [5, 5, 5]);
      assert.ok(v.ranking.some((r) => r.total > 0));
    }
  });
});
