import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { describe, test } from 'node:test';
import { ALL_CARDS, cardName, mod, steps, StoerfallGame, tool, who } from '../src/games/stoerfall/game.js';

const ALL = new Set(['dev-a', 'dev-b', 'dev-c']);
const SOLUTION = { who: 0, module: 0, tool: 0 };

/** Anna, Ben, Carla an je einem Gerät. Lösung: Vega, Brücke, Magnet; Karten wie angegeben, der Rest liegt offen. */
function table(hands: string[][], places = [0, 3, 5], names = ['Anna', 'Ben', 'Carla']) {
  const game = new StoerfallGame(() => 0);
  names.forEach((name, i) => game.addSeat(`dev-${'abc'[i]}`, name));
  assert.equal(game.start(), null);
  game.deal(SOLUTION, hands, places);
  return { game, ids: game.seats.map((s) => s.id) };
}
const view = (game: StoerfallGame, device = 'dev-a') => game.view(ALL, device);
const suspect = (game: StoerfallGame, w: number, m: number, t: number) => game.move('suspect', { who: w, module: m, tool: t });

describe('Störfall: Karten', () => {
  test('20 Karten: drei bilden die Lösung, der Rest wird gleichmäßig verteilt, Übriges liegt offen', () => {
    assert.equal(ALL_CARDS.length, 20);
    assert.equal(cardName('w0'), 'Pilotin Vega');
    assert.equal(cardName('m1'), 'Reaktor');
    assert.equal(cardName('t5'), 'Kaugummi');
    for (const seats of [2, 3, 4, 5, 6]) {
      const game = new StoerfallGame(randomInt);
      for (let i = 0; i < seats; i++) game.addSeat(`dev-${i}`, `P${i}`);
      assert.equal(game.start(), null);
      const each = Math.floor(17 / seats);
      const counts = Object.values(game.view(ALL, 'dev-0').counts);
      assert.deepEqual(counts, Array(seats).fill(each));
      const mine = game.view(ALL, 'dev-0');
      assert.equal(mine.open.length, 17 - each * seats);
      assert.deepEqual(Object.keys(mine.hands), [game.seats[0].id], 'nur die eigenen Karten');
      assert.equal(mine.hands[game.seats[0].id].length, each);
      assert.equal(mine.solution, null);
      // Notizen: eigene und offene Karten sind schon eingetragen
      assert.equal(Object.keys(mine.notes[game.seats[0].id]).length, each + mine.open.length);
    }
  });

  test('Ring: zwei Schritte weit kommt man in einem Zug', () => {
    assert.deepEqual([steps(0, 2), steps(0, 7), steps(0, 4), steps(6, 1)], [2, 1, 4, 3]);
    const { game } = table([[who(1)], [who(2)], [who(3)]]);
    assert.deepEqual(view(game).reach, [0, 1, 2, 6, 7]);
    assert.match(suspect(game, 1, 4, 1) ?? '', /So weit/);
    assert.match(game.move('suspect', { who: 9, module: 0, tool: 0 }) ?? '', /Wähle/);
  });
});

describe('Störfall: Verdacht', () => {
  test('die nächste Person mit passender Karte zeigt sie – nur die beiden Beteiligten sehen, welche', () => {
    const { game, ids: [a, b, c] } = table([[who(1)], [tool(2)], [who(3), mod(1)]]);
    // Anna geht in den Reaktor und verdächtigt Quark (5) mit dem Störsender (3): Ben hat nichts, Carla zeigt den Reaktor
    assert.equal(suspect(game, 5, 1, 3), null);
    const mine = view(game);
    assert.equal(mine.places[a], 1);
    assert.deepEqual(mine.log.at(-1), { seq: 1, kind: 'suspect', seatId: a, triple: { who: 5, module: 1, tool: 3 }, shownBy: c, card: 'm1' });
    assert.equal(mine.notes[a].m1, c, 'steht in Annas Notizen');
    assert.equal(view(game, 'dev-b').log.at(-1)?.card, undefined, 'Ben sieht nur, dass gezeigt wurde');
    assert.equal(view(game, 'dev-c').log.at(-1)?.card, 'm1');
    assert.equal(mine.currentSeatId, b);
  });

  test('wer mehrere passende Karten hat, wählt selbst – so lange warten alle auf sie', () => {
    const { game, ids: [a, b] } = table([[who(1)], [who(5), tool(3)], [who(3)]]);
    assert.equal(suspect(game, 5, 1, 3), null);
    assert.equal(view(game).stage, 'answer');
    assert.deepEqual(view(game).pending, { seatId: b, askerId: a, triple: { who: 5, module: 1, tool: 3 }, cards: [] });
    assert.deepEqual(view(game, 'dev-b').pending?.cards, ['t3', 'w5']);
    assert.equal(game.canControl('dev-a', ALL), false, 'Anna wartet');
    assert.equal(game.canControl('dev-b', ALL), true);
    assert.deepEqual(game.stalledBy(new Set(['dev-a', 'dev-c'])).map((s) => s.id), [b]);
    assert.match(game.move('show', { card: 'w1' }) ?? '', /passt nicht/);
    assert.match(suspect(game, 1, 1, 1) ?? '', /Erst muss/);
    assert.equal(game.move('show', { card: 't3' }), null);
    assert.equal(view(game).stage, 'turn');
    assert.equal(view(game).notes[a].t3, b);
    assert.equal(view(game).currentSeatId, b);
  });

  test('kann niemand zeigen, steht das für alle im Verlauf', () => {
    const { game, ids: [a] } = table([[who(1)], [who(2)], [who(3)]]);
    assert.equal(suspect(game, 0, 0, 0), null);
    assert.deepEqual(view(game, 'dev-c').log.at(-1), { seq: 1, kind: 'suspect', seatId: a, triple: SOLUTION, shownBy: null });
  });
});

describe('Störfall: Anklage', () => {
  test('richtig: gewonnen, die Lösung wird aufgedeckt', () => {
    const { game, ids: [a, b, c] } = table([[who(1)], [who(2)], [who(3)]]);
    assert.equal(game.move('accuse', { who: 0, module: 0, tool: 0 }), null);
    const v = view(game, 'dev-b');
    assert.equal(v.phase, 'finished');
    assert.deepEqual(v.solution, SOLUTION);
    assert.deepEqual(v.ranking, [{ seatId: a, total: 1 }, { seatId: b, total: 0 }, { seatId: c, total: 0 }]);
  });

  test('falsch: ausgeschieden – zeigt aber weiter Karten; bleibt nur eine Person, hat sie den Fall', () => {
    const { game, ids: [a, b, c] } = table([[who(1)], [who(2)], [who(3)]]);
    assert.equal(game.move('accuse', { who: 1, module: 0, tool: 0 }), null);
    assert.deepEqual(view(game).out, [a]);
    assert.equal(view(game).log.at(-1)?.right, false);
    assert.equal(view(game).currentSeatId, b);
    // Ben fragt nach Annas Karte: Carla hat nichts, Anna zeigt – obwohl sie ausgeschieden ist
    assert.equal(suspect(game, 1, 3, 1), null);
    assert.equal(view(game, 'dev-b').log.at(-1)?.shownBy, a);
    assert.equal(view(game).currentSeatId, c, 'Anna wird übersprungen');
    assert.equal(game.move('accuse', { who: 2, module: 2, tool: 2 }), null);
    assert.equal(view(game).phase, 'finished');
    assert.equal(view(game).ranking[0].seatId, b);
  });

  test('vorzeitig beenden: niemand hat den Fall gelöst', () => {
    const { game } = table([[who(1)], [who(2)], [who(3)]]);
    assert.equal(game.end(), null);
    assert.ok(view(game).ranking.every((r) => r.total === 0));
    assert.deepEqual(view(game).solution, SOLUTION);
  });
});

describe('Störfall: Computer', () => {
  test('zeigt eine passende Karte von selbst und klagt erst an, wenn nur noch eine Lösung bleibt – dann richtig', () => {
    for (let run = 0; run < 30; run++) {
      const game = new StoerfallGame(randomInt);
      game.addSeat('dev-a', 'Anna');
      game.addBot('dev-a');
      game.addBot('dev-a');
      assert.equal(game.start(), null);
      // Anna scheidet gleich aus (falsche Anklage) … damit spielen die Computer die Partie unter sich aus
      let turns = 0;
      while (game.phase === 'playing' && turns++ < 400) {
        if (game.isBotTurn()) assert.equal(game.botStep(), null);
        else {
          const v = game.view(ALL, 'dev-a');
          const me = game.seats[0].id;
          // Anna fragt reihum durch, zeigt die erste passende Karte, klagt nie an
          if (v.stage === 'answer') assert.equal(game.move('show', { card: v.pending!.cards[0] }), null);
          else assert.equal(game.move('suspect', { who: turns % 6, module: v.reach[turns % v.reach.length], tool: (turns >> 1) % 6 }), null);
          assert.ok(v.hands[me].length > 0);
        }
      }
      const end = game.view(ALL, 'dev-a');
      assert.equal(end.phase, 'finished', 'die Partie endet');
      const accusations = end.log.filter((entry) => entry.kind === 'accuse');
      assert.ok(accusations.length >= 1 && accusations.every((entry) => entry.right), 'der Computer klagt nur richtig an');
    }
  });
});
