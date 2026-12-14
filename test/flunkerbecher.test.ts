import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { describe, test } from 'node:test';
import { fieldOf, FlunkerbecherGame, matching, outbids } from '../src/games/flunkerbecher/game.js';

const ALL = new Set(['dev-a', 'dev-b', 'dev-c']);

/** Anna, Ben, Carla an je einem Gerät; Würfel wie angegeben. */
function table(dice: number[][], settings: Record<string, number> = {}, names = ['Anna', 'Ben', 'Carla']) {
  const game = new FlunkerbecherGame(() => 2);
  names.forEach((name, i) => game.addSeat(`dev-${'abc'[i]}`, name));
  for (const [id, value] of Object.entries(settings)) assert.equal(game.setSetting(id, value), null);
  assert.equal(game.start(), null);
  game.setDice(dice);
  return { game, ids: game.seats.map((s) => s.id) };
}
const view = (game: FlunkerbecherGame, device = 'dev-a') => game.view(ALL, device);
const bid = (game: FlunkerbecherGame, count: number, face: number) => game.move('bid', { count, face });
const DICE = [[1, 2, 2, 5, 6], [2, 3, 3, 4, 6], [1, 1, 4, 5, 5]];

describe('Flunkerbecher: Ansagen', () => {
  test('alle würfeln verdeckt: jedes Gerät bekommt nur die eigenen Würfel', () => {
    const { game, ids: [a, b, c] } = table(DICE);
    const mine = view(game);
    assert.deepEqual(mine.dice, { [a]: [1, 2, 2, 5, 6] });
    assert.deepEqual(view(game, 'dev-b').dice, { [b]: [2, 3, 3, 4, 6] });
    assert.deepEqual(mine.counts, { [a]: 5, [b]: 5, [c]: 5 });
    assert.deepEqual([mine.round, mine.jokers, mine.reveal, mine.bids], [1, true, null, []]);
    assert.deepEqual(mine.lowest, { 1: 1, 2: 1, 3: 1, 4: 1, 5: 1, 6: 1 });
  });

  test('Leiste: nach je zwei Zahlenfeldern liegt ein Joker-Feld – überbieten heißt weiter nach vorn oder höhere Augenzahl', () => {
    // 1, 2, J1, 3, 4, J2, 5, 6, J3
    assert.deepEqual([1, 2, 3, 4, 5, 6].map((count) => fieldOf({ count, face: 4 }, true)), [0, 1, 3, 4, 6, 7]);
    assert.deepEqual([1, 2, 3].map((count) => fieldOf({ count, face: 1 }, true)), [2, 5, 8]);
    assert.deepEqual([1, 2, 3].map((count) => fieldOf({ count, face: 1 }, false)), [0, 1, 2], 'ohne Joker ist die Eins eine Zahl wie jede andere');
    assert.ok(outbids({ count: 2, face: 3 }, null));
    assert.ok(outbids({ count: 3, face: 2 }, { count: 2, face: 6 }));
    assert.ok(outbids({ count: 2, face: 4 }, { count: 2, face: 3 }));
    assert.ok(!outbids({ count: 2, face: 3 }, { count: 2, face: 3 }));
    assert.ok(!outbids({ count: 2, face: 2 }, { count: 2, face: 3 }));
    // Zwei Joker schlagen vier Sechsen, fünf Zweien schlagen zwei Joker
    assert.ok(outbids({ count: 2, face: 1 }, { count: 4, face: 6 }));
    assert.ok(!outbids({ count: 2, face: 1 }, { count: 5, face: 2 }));
    assert.ok(outbids({ count: 5, face: 2 }, { count: 2, face: 1 }));
    assert.ok(!outbids({ count: 4, face: 6 }, { count: 2, face: 1 }));
    assert.ok(outbids({ count: 3, face: 1 }, { count: 2, face: 1 }));
    const { game, ids: [a, b, c] } = table(DICE);
    assert.match(game.move('doubt', {}) ?? '', /noch keine Ansage/);
    assert.match(bid(game, 2, 7) ?? '', /1 bis 6/);
    assert.match(bid(game, 0, 3) ?? '', /wie viele/);
    assert.match(bid(game, 21, 3) ?? '', /nur bis 20/);
    assert.match(bid(game, 11, 1) ?? '', /Mehr als 10 Joker/);
    assert.equal(bid(game, 3, 4), null);
    assert.deepEqual(view(game).bids, [{ seatId: a, count: 3, face: 4 }]);
    assert.equal(view(game).currentSeatId, b);
    assert.deepEqual(view(game).lowest, { 1: 2, 2: 4, 3: 4, 4: 4, 5: 3, 6: 3 });
    assert.match(bid(game, 3, 3) ?? '', /überbieten/);
    assert.match(bid(game, 1, 1) ?? '', /überbieten/);
    // Ben sagt zwei Joker an: Danach geht es bei den Zahlen erst mit fünf weiter
    assert.equal(bid(game, 2, 1), null);
    assert.deepEqual(view(game).lowest, { 1: 3, 2: 5, 3: 5, 4: 5, 5: 5, 6: 5 });
    assert.equal(view(game).currentSeatId, c);
  });

  test('Joker angesagt: Beim Aufdecken zählen nur die Einsen', () => {
    const { game, ids: [a, b] } = table(DICE);
    // Einsen am Tisch: Anna 1, Carla 2
    assert.equal(bid(game, 3, 1), null);
    assert.equal(game.move('doubt', {}), null);
    assert.deepEqual([view(game).reveal?.actual, view(game).reveal?.loserId], [3, b]);
    const other = table(DICE);
    bid(other.game, 4, 1);
    other.game.move('doubt', {});
    assert.deepEqual([view(other.game).reveal?.actual, view(other.game).reveal?.loserId], [3, other.ids[0]]);
    assert.equal(a, game.seats[0].id);
  });

  test('ohne Joker zählt die Eins als normale Augenzahl und darf angesagt werden', () => {
    assert.equal(matching([1, 1, 4, 5, 5], 5, true), 4);
    assert.equal(matching([1, 1, 4, 5, 5], 5, false), 2);
    const { game } = table(DICE, { joker: 0 });
    assert.equal(view(game).jokers, false);
    assert.equal(bid(game, 2, 1), null);
    assert.deepEqual(view(game).lowest, { 1: 3, 2: 2, 3: 2, 4: 2, 5: 2, 6: 2 });
  });
});

describe('Flunkerbecher: Anzweifeln', () => {
  test('Ansage stimmt (Joker zählen mit): Wer zweifelt, gibt einen Würfel ab und beginnt die nächste Runde', () => {
    const { game, ids: [a, b, c] } = table(DICE);
    // Fünfen am Tisch: Anna 5 + Joker, Carla 5, 5 + zwei Joker = 6
    assert.equal(bid(game, 6, 5), null);
    assert.equal(game.move('doubt', {}), null);
    const v = view(game, 'dev-c');
    assert.deepEqual(v.reveal, {
      seq: 1, dice: { [a]: [1, 2, 2, 5, 6], [b]: [2, 3, 3, 4, 6], [c]: [1, 1, 4, 5, 5] },
      bid: { seatId: a, count: 6, face: 5 }, challengerId: b, actual: 6, loserId: b, out: false,
    });
    assert.deepEqual(v.counts, { [a]: 5, [b]: 4, [c]: 5 });
    assert.deepEqual([v.round, v.currentSeatId, v.bids.length], [2, b, 0]);
    assert.deepEqual(Object.keys(v.dice), [c], 'die neuen Würfel sind wieder verdeckt');
  });

  test('Ansage zu hoch: Wer angesagt hat, gibt einen Würfel ab', () => {
    const { game, ids: [a, b] } = table(DICE);
    bid(game, 7, 5);
    game.move('doubt', {});
    const v = view(game);
    assert.deepEqual([v.reveal?.actual, v.reveal?.loserId, v.counts[a], v.counts[b], v.currentSeatId], [6, a, 4, 5, a]);
  });

  test('letzter Würfel weg: ausgeschieden, die nächste Person beginnt – der letzte Becher gewinnt', () => {
    const { game, ids: [a, b, c] } = table([[3], [4], [5, 5]], { wuerfel: 3 });
    assert.equal(view(game).counts[c], 2);
    bid(game, 2, 6);
    game.move('doubt', {});
    let v = view(game);
    assert.deepEqual([v.reveal?.loserId, v.reveal?.out, v.out, v.counts[a], v.currentSeatId, v.phase], [a, true, [a], 0, b, 'playing']);
    assert.deepEqual(v.dice, { [a]: [] });
    game.setDice([[], [4], [5, 5]]);
    assert.equal(bid(game, 1, 4), null);
    assert.equal(view(game).currentSeatId, c, 'Anna wird übersprungen');
    assert.equal(bid(game, 3, 5), null);
    assert.equal(view(game).currentSeatId, b);
    assert.equal(game.move('doubt', {}), null);
    assert.equal(view(game).counts[c], 1);
    game.setDice([[], [4], [5]]);
    assert.equal(bid(game, 2, 5), null);
    assert.equal(game.move('doubt', {}), null);
    v = view(game);
    assert.equal(v.phase, 'finished');
    assert.deepEqual(v.ranking, [{ seatId: b, total: 1 }, { seatId: c, total: 0 }, { seatId: a, total: 0 }]);
    assert.deepEqual(Object.keys(v.dice).length, 3, 'am Ende liegt alles offen');
  });

  test('vorzeitig beenden: es zählt, wer die meisten Würfel hat', () => {
    const { game, ids: [a, b, c] } = table(DICE);
    bid(game, 7, 5);
    game.move('doubt', {});
    assert.equal(game.end(), null);
    assert.deepEqual(view(game).ranking.map((r) => r.total), [5, 5, 4]);
    assert.equal(view(game).ranking[2].seatId, a);
    assert.ok([b, c].includes(view(game).ranking[0].seatId));
  });
});

describe('Flunkerbecher: Computer', () => {
  test('sagt nur Erlaubtes an, zweifelt irgendwann an – die Partie endet mit einem Becher', () => {
    for (let run = 0; run < 40; run++) {
      const game = new FlunkerbecherGame(randomInt);
      game.addSeat('dev-a', 'Anna');
      game.addBot('dev-a');
      game.addBot('dev-a');
      if (run % 2) game.setSetting('joker', 0);
      assert.equal(game.start(), null);
      let steps = 0;
      while (game.phase === 'playing' && steps++ < 3000) {
        if (game.isBotTurn()) { assert.equal(game.botStep(), null); continue; }
        // Anna überbietet zweimal mit der kleinsten Ansage, dann zweifelt sie an
        const v = game.view(ALL, 'dev-a');
        const [face, count] = Object.entries(v.lowest)[0] ?? [];
        if (v.bids.length >= 2 || face === undefined) assert.equal(game.move('doubt', {}), null);
        else assert.equal(game.move('bid', { count, face: Number(face) }), null);
      }
      const end = game.view(ALL, 'dev-a');
      assert.equal(end.phase, 'finished', 'die Partie endet');
      assert.ok(end.ranking[0].total >= 1);
    }
  });

  test('zweifelt eine unmögliche Ansage an und überbietet eine harmlose', () => {
    const game = new FlunkerbecherGame(() => 0);
    game.addSeat('dev-a', 'Anna');
    game.addBot('dev-a');
    assert.equal(game.start(), null);
    game.setDice([[2, 2, 3, 3, 4], [6, 6, 6, 5, 4]]);
    assert.equal(game.move('bid', { count: 9, face: 2 }), null);
    assert.equal(game.botStep(), null);
    assert.equal(game.view(ALL, 'dev-a').reveal?.loserId, game.seats[0].id);
    game.setDice([[2, 2, 3, 3], [6, 6, 6, 5, 4]]);
    assert.equal(game.move('bid', { count: 1, face: 2 }), null);
    assert.equal(game.botStep(), null);
    const v = game.view(ALL, 'dev-a');
    assert.equal(v.bids.length, 2);
    assert.equal(v.bids[1].face, 6);
  });
});

describe('Flunkerbecher: Herauslegen mit der Ansage', () => {
  const lay = (game: FlunkerbecherGame, count: number, face: number, out: number[]) => game.move('bid', { count, face, out });

  test('mit der Ansage gehen die gewählten Würfel offen hinaus, erst danach wird der Rest neu gewürfelt – ein Zug', () => {
    const { game, ids: [a, b, c] } = table(DICE);
    assert.equal(view(game).setOut, true);
    assert.match(lay(game, 3, 2, [3]) ?? '', /nicht unter dem Becher/);
    assert.match(lay(game, 3, 2, [2, 2, 2]) ?? '', /nicht unter dem Becher/);
    assert.match(lay(game, 3, 2, [1, 2, 2, 5, 6]) ?? '', /unter dem Becher bleiben/);
    assert.match(game.move('bid', { count: 3, face: 2, out: 'x' }) ?? '', /Würfel zum Herauslegen/);
    // Eine ungültige Ansage legt nichts heraus
    assert.match(lay(game, 0, 2, [2]) ?? '', /wie viele/);
    assert.deepEqual([view(game).open[a], view(game).dice[a], view(game).bids.length], [[], [1, 2, 2, 5, 6], 0]);
    assert.equal(lay(game, 3, 2, [2, 1, 2]), null);
    // Die Würfelquelle im Test liefert immer 2; der Zug ist vorbei, Ben ist dran
    assert.deepEqual(view(game).dice, { [a]: [2, 2] });
    assert.deepEqual(view(game, 'dev-b').open, { [a]: [1, 2, 2], [b]: [], [c]: [] });
    assert.deepEqual(view(game, 'dev-b').dice, { [b]: [2, 3, 3, 4, 6] }, 'Annas Becher bleibt für Ben verdeckt');
    assert.deepEqual(view(game).counts, { [a]: 5, [b]: 5, [c]: 5 });
    assert.deepEqual(view(game).bids, [{ seatId: a, count: 3, face: 2, setOut: 3 }]);
    assert.equal(view(game).currentSeatId, b);
    // Ben und Carla legen auch heraus; ohne `out` bleibt alles im Becher
    assert.equal(lay(game, 6, 2, [2]), null);
    assert.equal(bid(game, 7, 2), null);
    assert.deepEqual(view(game).bids.at(-1), { seatId: c, count: 7, face: 2 });
    // Anna ist wieder dran und legt ein zweites Mal heraus: Jetzt liegen vier offen, einer bleibt im Becher
    assert.equal(view(game).currentSeatId, a);
    assert.equal(lay(game, 8, 2, [2]), null);
    assert.deepEqual([view(game).open[a], view(game).dice[a]], [[1, 2, 2, 2], [2]]);
    // Ben zweifelt an: Herausgelegte zählen mit – Anna 5, Ben 5 (2 + vier neue Zweien), Carla zwei Einsen
    assert.equal(game.move('doubt', {}), null);
    const reveal = view(game).reveal!;
    assert.deepEqual(reveal.dice, { [a]: [1, 2, 2, 2, 2], [b]: [2, 2, 2, 2, 2], [c]: [1, 1, 4, 5, 5] });
    assert.deepEqual([reveal.actual, reveal.loserId], [12, b]);
    // Neue Runde: nichts liegt mehr offen, alle Würfel sind wieder im Becher
    assert.deepEqual(view(game).open, { [a]: [], [b]: [], [c]: [] });
    assert.deepEqual(view(game).counts, { [a]: 5, [b]: 4, [c]: 5 });
    assert.equal(view(game).dice[a].length, 5);
  });

  test('abschaltbar – ansagen geht dann weiter, nur ohne Herauslegen', () => {
    const { game } = table(DICE, { rauslegen: 0 });
    assert.equal(view(game).setOut, false);
    assert.match(lay(game, 3, 2, [2]) ?? '', /ausgeschaltet/);
    assert.equal(view(game).bids.length, 0);
    assert.equal(lay(game, 3, 2, []), null);
  });

  test('der Computer legt mit seiner Ansage heraus, was sie stützt, und würfelt den Rest neu', () => {
    const game = new FlunkerbecherGame(() => 2);
    game.addSeat('dev-a', 'Anna');
    game.addBot('dev-a');
    assert.equal(game.start(), null);
    game.setDice([[3, 3, 4, 5, 6], [6, 6, 6, 3, 4]]);
    const bot = game.seats[1].id;
    // Erwartet bei Sechsen: 3 eigene + 5/3 ≈ 4,7 – „fünf Sechsen“ wackelt also ein wenig
    assert.equal(bid(game, 4, 6), null);
    assert.equal(game.botStep(), null);
    assert.deepEqual(view(game).open[bot], [6, 6, 6]);
    assert.deepEqual(view(game).bids.at(-1), { seatId: bot, count: 5, face: 6, setOut: 3 });
    assert.equal(view(game).currentSeatId, game.seats[0].id);
  });
});
