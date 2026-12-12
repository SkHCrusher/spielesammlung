import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { describe, test } from 'node:test';
import { colOf, LevelsprungGame, makeBoard, rowOf, SIDES } from '../src/games/levelsprung/game.js';

const ONLINE = new Set(['dev-a', 'dev-b', 'dev-c']);

/** Anna und Ben (und weitere) an je einem Gerät; `rolls` sind die nächsten Würfe. Das Brett ist leer, bis der Test es füllt. */
function table(rolls: number[], names = ['Anna', 'Ben'], settings: Record<string, number> = {}) {
  const queue = [...rolls];
  const game = new LevelsprungGame((min, max) => {
    if (min !== 1 || max !== 7) return min;
    assert.ok(queue.length > 0, 'kein Wurf mehr vorgegeben');
    return queue.shift()!;
  });
  names.forEach((name, i) => game.addSeat(`dev-${'abc'[i]}`, name));
  for (const [id, value] of Object.entries(settings)) assert.equal(game.setSetting(id, value), null);
  assert.equal(game.start(), null);
  game.setBoard({});
  return { game, ids: game.seats.map((s) => s.id) };
}
const view = (game: LevelsprungGame) => game.view(ONLINE);
const roll = (game: LevelsprungGame) => game.move('roll');

describe('Levelsprung: Brett', () => {
  test('jede Größe: nichts liegt doppelt, Boosts führen nach oben, Glitches nach unten, Start und Ziel bleiben frei', () => {
    for (const size of [36, 64, 100]) {
      for (let run = 0; run < 40; run++) {
        const board = makeBoard(size, randomInt);
        assert.equal(board.side, SIDES[size]);
        const used = [...board.boosts.flat(), ...board.glitches.flat(), ...board.shields, ...board.extras];
        assert.equal(new Set(used).size, used.length, 'kein Feld doppelt belegt');
        assert.ok(used.every((level) => level > 1 && level < size), 'Level 1 und das Ziel bleiben frei');
        for (const [from, to] of [...board.boosts, ...board.glitches]) assert.ok(Math.abs(colOf(board, from) - colOf(board, to)) <= 2, 'höchstens zwei Spalten daneben');
        for (const [from, to] of board.boosts) assert.ok(rowOf(board, to) > rowOf(board, from) && rowOf(board, to) - rowOf(board, from) <= 3);
        for (const [from, to] of board.glitches) assert.ok(rowOf(board, to) < rowOf(board, from) && rowOf(board, from) - rowOf(board, to) <= 3);
        assert.ok(board.boosts.length >= 3 && board.glitches.length >= 3, `${size}: genug Boosts und Glitches`);
        assert.ok(board.glitches.some(([from]) => rowOf(board, from) === size / board.side - 1), 'oben lauert ein Glitch');
        assert.ok(board.shields.length >= 2 && board.extras.length >= 2);
      }
    }
    assert.deepEqual([colOf({ side: 8 }, 1), colOf({ side: 8 }, 8), colOf({ side: 8 }, 9), colOf({ side: 8 }, 16)], [0, 7, 7, 0], 'Schlangenlinie');
    {
      {
      }
    }
  });

  test('die Einstellung bestimmt die Größe; jede Partie bekommt ein neues Brett', () => {
    const game = new LevelsprungGame(randomInt);
    game.addSeat('dev-a', 'Anna');
    game.addSeat('dev-b', 'Ben');
    assert.equal(game.setSetting('level', 36), null);
    assert.equal(game.start(), null);
    const first = view(game);
    assert.equal(first.board?.size, 36);
    assert.deepEqual(Object.values(first.positions), [0, 0]);
    assert.equal(game.end(), null);
    assert.equal(game.restart(), null);
    assert.equal(game.setSetting('level', 100), null);
    assert.equal(game.start(), null);
    assert.equal(view(game).board?.size, 100);
    assert.equal(view(game).match, first.match + 1);
  });
});

describe('Levelsprung: Züge', () => {
  test('würfeln läuft weiter, dann ist die nächste Person dran; mehrere dürfen auf einem Level stehen', () => {
    const { game, ids: [a, b] } = table([3, 3]);
    assert.equal(roll(game), null);
    assert.deepEqual(view(game).lastMove, { seq: 1, seatId: a, roll: 3, from: 0, to: 3, over: false, jump: null, blocked: false, shield: false, again: false });
    assert.equal(view(game).currentSeatId, b);
    assert.equal(roll(game), null);
    assert.deepEqual(view(game).positions, { [a]: 3, [b]: 3 });
    assert.match(game.move('step') ?? '', /Unbekannter/);
  });

  test('Boost trägt hinauf, Glitch wirft zurück', () => {
    const { game, ids: [a, b] } = table([2, 4]);
    game.setBoard({ boosts: [[2, 19]], glitches: [[14, 5]] });
    game.place(b, 10);
    assert.equal(roll(game), null);
    assert.deepEqual(view(game).lastMove?.jump, { kind: 'boost', to: 19 });
    assert.equal(view(game).positions[a], 19);
    assert.equal(roll(game), null);
    assert.deepEqual(view(game).lastMove?.jump, { kind: 'glitch', to: 5 });
    assert.equal(view(game).positions[b], 5);
  });

  test('Schild: einsammeln, fängt den nächsten Glitch ab und ist dann verbraucht', () => {
    const { game, ids: [a, b] } = table([2, 1, 3, 1, 1, 1, 2]);
    game.setBoard({ shields: [2, 9], glitches: [[5, 1], [8, 3]] });
    assert.equal(roll(game), null);
    assert.equal(view(game).lastMove?.shield, true);
    assert.deepEqual(view(game).shields, { [a]: true, [b]: false });
    roll(game); // Ben
    assert.equal(roll(game), null); // Anna auf den Glitch bei 5
    assert.deepEqual([view(game).lastMove?.blocked, view(game).lastMove?.jump, view(game).positions[a]], [true, null, 5]);
    assert.equal(view(game).shields[a], false, 'verbraucht');
    roll(game); // Ben
    assert.equal(roll(game), null); // Anna 6
    roll(game); // Ben
    assert.equal(roll(game), null); // Anna auf den Glitch bei 8 – ohne Schild
    assert.equal(view(game).positions[a], 3);
  });

  test('Sechs und Blitz-Feld: noch einmal dran', () => {
    const { game, ids: [a, b] } = table([6, 4, 1, 2]);
    game.setBoard({ extras: [10] });
    assert.equal(roll(game), null);
    assert.equal(view(game).lastMove?.again, true);
    assert.equal(view(game).currentSeatId, a, 'Sechs');
    assert.equal(roll(game), null);
    assert.equal(view(game).positions[a], 10);
    assert.equal(view(game).lastMove?.again, true);
    assert.equal(view(game).currentSeatId, a, 'Blitz');
    assert.equal(roll(game), null);
    assert.equal(view(game).currentSeatId, b);
  });

  test('ins Ziel: drüber reicht – wer das letzte Level erreicht, gewinnt sofort', () => {
    const { game, ids: [a, b] } = table([5], ['Anna', 'Ben'], { level: 36 });
    game.setBoard({ size: 36 });
    game.place(a, 33);
    game.place(b, 20);
    assert.equal(roll(game), null);
    const v = view(game);
    assert.equal(v.phase, 'finished');
    assert.equal(v.lastMove?.to, 36);
    assert.deepEqual(v.ranking, [{ seatId: a, total: 36 }, { seatId: b, total: 20 }]);
    assert.match(roll(game) ?? '', /läuft nicht/);
  });

  test('ins Ziel: genau treffen – zu hoch gewürfelt bleibt die Figur stehen', () => {
    const { game, ids: [a] } = table([5, 1, 3], ['Anna', 'Ben'], { level: 36, ziel: 1 });
    game.setBoard({ size: 36 });
    game.place(a, 33);
    assert.equal(view(game).exact, true);
    assert.equal(roll(game), null);
    assert.deepEqual([view(game).lastMove?.over, view(game).lastMove?.to, view(game).positions[a], view(game).phase], [true, 33, 33, 'playing']);
    roll(game); // Ben
    assert.equal(roll(game), null);
    assert.equal(view(game).phase, 'finished');
  });

  test('vorzeitig beenden: es zählt, wer am höchsten steht', () => {
    const { game, ids: [a, b] } = table([]);
    game.place(a, 7);
    game.place(b, 12);
    assert.equal(game.end(), null);
    assert.deepEqual(view(game).ranking, [{ seatId: b, total: 12 }, { seatId: a, total: 7 }]);
  });

  test('Computer würfelt selbst – eine ganze Partie läuft bis ins Ziel', () => {
    const game = new LevelsprungGame(randomInt);
    game.addSeat('dev-a', 'Anna');
    game.addBot('dev-a');
    game.addBot('dev-a');
    assert.equal(game.start(), null);
    let turns = 0;
    while (game.phase === 'playing' && turns++ < 5000) {
      assert.equal(game.isBotTurn() ? game.botStep() : roll(game), null);
      assert.ok(game.botPauseMs() >= 0);
    }
    assert.equal(game.phase, 'finished');
    assert.equal(view(game).ranking[0].total, 64);
  });
});
