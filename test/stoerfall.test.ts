import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { describe, test } from 'node:test';
import { ALL_CARDS, cardName, distances, mod, ring, SHAFTS, STARTS, StoerfallGame, tool, who } from '../src/games/stoerfall/game.js';

const ALL = new Set(['dev-a', 'dev-b', 'dev-c']);
const SOLUTION = { who: 0, module: 0, tool: 0 };

/** Würfel und sonstiger Zufall getrennt steuerbar: Würfe kommen aus `dice`, alles andere ist 0. */
function table(hands: string[][], figures?: number[], names = ['Anna', 'Ben', 'Carla']) {
  const dice: number[] = [];
  const game = new StoerfallGame((min, max) => (min === 1 && max === 7 ? dice.shift() ?? 1 : min));
  names.forEach((name, i) => game.addSeat(`dev-${'abc'[i]}`, name));
  assert.equal(game.start(), null);
  game.deal(SOLUTION, hands, figures);
  return { game, dice, ids: game.seats.map((s) => s.id) };
}
const view = (game: StoerfallGame, device = 'dev-a') => game.view(ALL, device);
const suspect = (game: StoerfallGame, w: number, t: number) => game.move('suspect', { who: w, tool: t });
const HANDS = [[who(1)], [who(2)], [who(3)]];

describe('Störfall: Karten und Plan', () => {
  test('21 Karten: drei bilden die Lösung, alle anderen werden reihum verteilt', () => {
    assert.equal(ALL_CARDS.length, 21);
    assert.equal(cardName('w0'), 'Kapitänin');
    assert.equal(cardName('m8'), 'Lazarett');
    assert.equal(cardName('t5'), 'Kaugummi');
    for (const seats of [2, 3, 4, 5, 6]) {
      const game = new StoerfallGame(randomInt);
      for (let i = 0; i < seats; i++) game.addSeat(`dev-${i}`, `P${i}`);
      assert.equal(game.start(), null);
      const mine = game.view(ALL, 'dev-0');
      const counts = Object.values(mine.counts);
      assert.equal(counts.reduce((a, b) => a + b, 0), 18);
      assert.ok(Math.max(...counts) - Math.min(...counts) <= 1);
      assert.deepEqual(Object.keys(mine.hands), [game.seats[0].id], 'nur die eigenen Karten');
      assert.equal(mine.solution, null);
      assert.equal(Object.keys(mine.notes[game.seats[0].id]).length, counts[0], 'eigene Karten stehen schon in den Notizen');
      // Jeder Platz spielt eine Crew-Figur; alle sechs stehen auf ihren Startfeldern im Flur
      assert.deepEqual(Object.values(mine.crew), counts.map((_, i) => i));
      assert.deepEqual(mine.figures, STARTS);
    }
  });

  test('Plan: Module hängen am Ringflur, die Lazarett liegt in der Mitte – durch Module läuft man nicht hindurch', () => {
    const fromBridge = distances(0);
    assert.equal(fromBridge[ring(0)], 1);
    assert.equal(fromBridge[1], 6, 'Nachbarmodul');
    assert.equal(fromBridge[7], 6);
    assert.equal(fromBridge[8], 6, 'über die Speiche in die Mitte');
    assert.equal(fromBridge[4], 18, 'außen herum – nicht durch die Mitte');
    assert.deepEqual(SHAFTS, { 0: 4, 4: 0, 2: 6, 6: 2 });
  });
});

describe('Störfall: Ziehen', () => {
  test('würfeln, dann ziehen: Module in Reichweite oder ein Flurfeld genau in Wurfweite', () => {
    const { game, dice, ids: [a, b] } = table(HANDS);
    assert.match(game.move('go', { node: 0 }) ?? '', /Würfle zuerst/);
    assert.match(suspect(game, 1, 1) ?? '', /betreten/);
    dice.push(1, 2);
    assert.equal(game.move('roll', {}), null);
    let v = view(game);
    assert.deepEqual([v.stage, v.dice], ['move', [1, 2]]);
    // Kapitänin steht auf Ringfeld 1: mit 3 in die Brücke (2 Schritte) oder genau 3 Felder weit
    assert.deepEqual(v.targets, [0, ring(30), ring(4), 41].sort((x, y) => x - y));
    assert.match(game.move('roll', {}) ?? '', /schon gewürfelt/);
    assert.match(game.move('go', { node: ring(3) }) ?? '', /nicht/);
    assert.match(game.move('accuse', SOLUTION) ?? '', /Zieh erst/);
    // Im Flur gelandet: Der Zug ist vorbei
    assert.equal(game.move('go', { node: ring(4) }), null);
    v = view(game);
    assert.deepEqual([v.stage, v.currentSeatId, v.figures[0], v.dice], ['turn', b, ring(4), null]);
    assert.equal(a, game.seats[0].id);
  });

  test('besetzte Flurfelder sind kein Ziel; im Modul dürfen mehrere stehen', () => {
    const { game, dice } = table(HANDS, [ring(1), ring(4), 0]);
    dice.push(1, 2);
    game.move('roll', {});
    assert.ok(!view(game).targets.includes(ring(4)));
    assert.equal(game.move('go', { node: 0 }), null);
    assert.equal(view(game).stage, 'suspect');
  });

  test('Wartungsschacht: ohne Würfeln ins gegenüberliegende Modul – und dort gleich verdächtigen', () => {
    const { game } = table(HANDS, [0]);
    assert.equal(view(game).shaft, 4);
    assert.equal(game.move('shaft', {}), null);
    assert.deepEqual([view(game).figures[0], view(game).stage], [4, 'suspect']);
    assert.match(game.move('shaft', {}) ?? '', /keinen Wartungsschacht/);
    const other = table(HANDS, [1]);
    assert.equal(view(other.game).shaft, null);
    assert.match(other.game.move('shaft', {}) ?? '', /keinen Wartungsschacht/);
  });

  test('wer im Modul steht, muss hinaus – außer ein Verdacht hat die Figur dorthin geholt', () => {
    const { game, dice, ids: [, b] } = table(HANDS, [1, ring(20)]);
    assert.equal(view(game).stay, false);
    assert.match(suspect(game, 1, 1) ?? '', /betreten/);
    dice.push(6, 6);
    game.move('roll', {});
    assert.ok(!view(game).targets.includes(1), 'nicht ins selbe Modul zurück');
    assert.equal(game.move('go', { node: 2 }), null);
    // Anna verdächtigt Ingenieur (Bens Figur): Die Figur kommt ins Labor
    assert.equal(suspect(game, 1, 4), null);
    assert.equal(view(game).figures[1], 2);
    assert.equal(game.move('pass', {}), null);
    const v = view(game, 'dev-b');
    assert.deepEqual([v.currentSeatId, v.stay, v.shaft], [b, true, 6]);
    assert.equal(suspect(game, 3, 3), null, 'Ben bleibt und verdächtigt gleich hier');
    assert.equal(view(game).log.at(-1)?.triple.module, 2);
  });
});

describe('Störfall: Verdacht', () => {
  test('die nächste Person mit passender Karte zeigt sie – nur die beiden Beteiligten sehen, welche', () => {
    const { game, ids: [a, b, c] } = table([[who(1)], [tool(2)], [who(3), mod(4)]], [0]);
    game.move('shaft', {});
    // Anna verdächtigt in der Kombüse Forscher (5) mit dem Störsender (3): Ben hat nichts, Carla zeigt die Kombüse
    assert.equal(suspect(game, 5, 3), null);
    const mine = view(game);
    assert.deepEqual(mine.log.at(-1), { seq: 1, kind: 'suspect', seatId: a, triple: { who: 5, module: 4, tool: 3 }, shownBy: c, card: 'm4' });
    assert.equal(mine.figures[5], 4, 'Forscher wurde in die Kombüse geholt');
    assert.equal(mine.notes[a].m4, c, 'steht in Annas Notizen');
    assert.equal(view(game, 'dev-b').log.at(-1)?.card, undefined, 'Ben sieht nur, dass gezeigt wurde');
    assert.equal(view(game, 'dev-c').log.at(-1)?.card, 'm4');
    // Nach dem Verdacht: anklagen oder den Zug beenden
    assert.deepEqual([mine.stage, mine.currentSeatId], ['after', a]);
    assert.match(suspect(game, 1, 1) ?? '', /betreten/);
    assert.equal(game.move('pass', {}), null);
    assert.equal(view(game).currentSeatId, b);
  });

  test('wer mehrere passende Karten hat, wählt selbst – so lange warten alle auf sie', () => {
    const { game, ids: [a, b] } = table([[who(1)], [who(5), tool(3)], [who(3)]], [0]);
    game.move('shaft', {});
    assert.equal(suspect(game, 5, 3), null);
    assert.equal(view(game).stage, 'answer');
    assert.deepEqual(view(game).pending, { seatId: b, askerId: a, triple: { who: 5, module: 4, tool: 3 }, cards: [] });
    assert.deepEqual(view(game, 'dev-b').pending?.cards, ['t3', 'w5']);
    assert.equal(game.canControl('dev-a', ALL), false, 'Anna wartet');
    assert.equal(game.canControl('dev-b', ALL), true);
    assert.deepEqual(game.stalledBy(new Set(['dev-a', 'dev-c'])).map((s) => s.id), [b]);
    assert.match(game.move('show', { card: 'w1' }) ?? '', /passt nicht/);
    assert.match(game.move('pass', {}) ?? '', /Erst muss/);
    assert.equal(game.move('show', { card: 't3' }), null);
    assert.equal(view(game).stage, 'after');
    assert.equal(view(game).notes[a].t3, b);
    assert.equal(view(game).currentSeatId, a);
  });

  test('kann niemand zeigen, steht das für alle im Verlauf; auf den Verdacht darf man verzichten', () => {
    const { game, ids: [a, b] } = table(HANDS, [4, 0]);
    game.move('shaft', {});
    assert.equal(suspect(game, 0, 0), null);
    assert.deepEqual(view(game, 'dev-c').log.at(-1), { seq: 1, kind: 'suspect', seatId: a, triple: SOLUTION, shownBy: null });
    game.move('pass', {});
    game.move('shaft', {});
    assert.equal(view(game).stage, 'suspect');
    assert.equal(game.move('pass', {}), null);
    assert.notEqual(view(game).currentSeatId, b);
  });
});

describe('Störfall: Anklage', () => {
  test('richtig: gewonnen, die Lösung wird aufgedeckt – auch gleich nach dem eigenen Verdacht', () => {
    const { game, ids: [a, b, c] } = table(HANDS, [4]);
    game.move('shaft', {});
    suspect(game, 0, 0);
    assert.equal(game.move('accuse', { who: 0, module: 0, tool: 0 }), null);
    const v = view(game, 'dev-b');
    assert.equal(v.phase, 'finished');
    assert.deepEqual(v.solution, SOLUTION);
    assert.deepEqual(v.ranking, [{ seatId: a, total: 1 }, { seatId: b, total: 0 }, { seatId: c, total: 0 }]);
  });

  test('falsch: ausgeschieden – zeigt aber weiter Karten; bleibt nur eine Person, hat sie den Fall', () => {
    const { game, ids: [a, b, c] } = table(HANDS, [ring(1), 0]);
    assert.match(game.move('accuse', { who: 1, module: 9, tool: 0 }) ?? '', /Wähle/);
    assert.equal(game.move('accuse', { who: 1, module: 0, tool: 0 }), null);
    assert.deepEqual(view(game).out, [a]);
    assert.equal(view(game).log.at(-1)?.right, false);
    assert.equal(view(game).currentSeatId, b);
    // Ben fragt nach Annas Karte: Carla hat nichts, Anna zeigt – obwohl sie ausgeschieden ist
    game.move('shaft', {});
    assert.equal(suspect(game, 1, 1), null);
    assert.equal(view(game, 'dev-b').log.at(-1)?.shownBy, a);
    game.move('pass', {});
    assert.equal(view(game).currentSeatId, c, 'Anna wird übersprungen');
    assert.equal(game.move('accuse', { who: 2, module: 2, tool: 2 }), null);
    assert.equal(view(game).phase, 'finished');
    assert.equal(view(game).ranking[0].seatId, b);
  });

  test('vorzeitig beenden: niemand hat den Fall gelöst', () => {
    const { game } = table(HANDS);
    assert.equal(game.end(), null);
    assert.ok(view(game).ranking.every((r) => r.total === 0));
    assert.deepEqual(view(game).solution, SOLUTION);
  });
});

describe('Störfall: Computer', () => {
  test('würfelt, zieht, verdächtigt und klagt erst an, wenn nur noch eine Lösung bleibt – dann richtig', () => {
    for (let run = 0; run < 30; run++) {
      const game = new StoerfallGame(randomInt);
      game.addSeat('dev-a', 'Anna');
      game.addBot('dev-a');
      game.addBot('dev-a');
      assert.equal(game.start(), null);
      let steps = 0;
      while (game.phase === 'playing' && steps++ < 5000) {
        if (game.isBotTurn()) { assert.equal(game.botStep(), null); continue; }
        // Anna würfelt, zieht aufs erste Ziel, fragt reihum durch, zeigt die erste passende Karte, klagt nie an
        const v = game.view(ALL, 'dev-a');
        if (v.stage === 'answer') assert.equal(game.move('show', { card: v.pending!.cards[0] }), null);
        else if (v.stage === 'turn') assert.equal(game.move('roll', {}), null);
        else if (v.stage === 'move') assert.equal(game.move('go', { node: v.targets[0] }), null);
        else if (v.stage === 'suspect') assert.equal(game.move('suspect', { who: steps % 6, tool: (steps >> 1) % 6 }), null);
        else assert.equal(game.move('pass', {}), null);
      }
      const end = game.view(ALL, 'dev-a');
      assert.equal(end.phase, 'finished', 'die Partie endet');
      const accusations = end.log.filter((entry) => entry.kind === 'accuse');
      assert.ok(accusations.length >= 1 && accusations.every((entry) => entry.right), 'der Computer klagt nur richtig an');
    }
  });
});
