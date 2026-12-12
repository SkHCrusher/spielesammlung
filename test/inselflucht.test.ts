import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { describe, test } from 'node:test';
import {
  botChoice, CAMP, InselfluchtGame, isHome, LAST, options, slotsFor, stuck, trackField, type Group,
} from '../src/games/inselflucht/game.js';

const ONLINE = new Set(['dev-a', 'dev-b', 'dev-c', 'dev-d']);
const group = (slot: number, ...pieces: number[]): Group => ({ slot, pieces });

/** Anna und Ben (und weitere) an je einem Gerät; `rolls` sind die nächsten Würfe. */
function table(rolls: number[], names = ['Anna', 'Ben'], settings: Record<string, number> = {}) {
  const queue = [...rolls];
  const game = new InselfluchtGame(() => {
    assert.ok(queue.length > 0, 'kein Wurf mehr vorgegeben');
    return queue.shift()!;
  });
  names.forEach((name, i) => game.addSeat(`dev-${'abcd'[i]}`, name));
  for (const [id, value] of Object.entries(settings)) assert.equal(game.setSetting(id, value), null);
  assert.equal(game.start(), null);
  return { game, ids: game.seats.map((s) => s.id), queue };
}
const view = (game: InselfluchtGame) => game.view(ONLINE);
const roll = (game: InselfluchtGame) => game.move('roll', {});
const step = (game: InselfluchtGame, piece: number) => game.move('step', { piece });

describe('Inselflucht: Regeln für einen Wurf', () => {
  test('zu zweit sitzt man sich gegenüber; das Startfeld liegt je ein Viertel weiter', () => {
    assert.deepEqual(slotsFor(2), [0, 2]);
    assert.deepEqual(slotsFor(3), [0, 1, 2]);
    assert.deepEqual(slotsFor(4), [0, 1, 2, 3]);
    assert.equal(trackField(0, 0), 0);
    assert.equal(trackField(2, 0), 20);
    assert.equal(trackField(3, 39), 29, 'das letzte Feld vor dem eigenen Startfeld');
  });

  test('nur mit einer 6 kommt eine Figur aus dem Lager – und dann muss sie auch', () => {
    const groups = [group(0, CAMP, CAMP, CAMP, CAMP), group(2, CAMP, CAMP, CAMP, CAMP)];
    for (let die = 1; die <= 5; die++) assert.deepEqual(options(groups, 0, die), []);
    assert.deepEqual(options(groups, 0, 6), [{ piece: 0, from: CAMP, to: 0, hits: false }]);
    // Auch wenn eine andere Figur ziehen könnte: mit der 6 geht es aus dem Lager
    assert.deepEqual(options([group(0, 12, CAMP, CAMP, CAMP), groups[1]], 0, 6).map((o) => o.piece), [1]);
  });

  test('das Startfeld muss frei werden, solange noch Figuren im Lager warten', () => {
    const groups = [group(0, 0, 14, CAMP, CAMP), group(2, CAMP, CAMP, CAMP, CAMP)];
    assert.deepEqual(options(groups, 0, 3).map((o) => o.piece), [0]);
    assert.deepEqual(options(groups, 0, 6).map((o) => o.piece), [0], 'mit der 6 erst recht: das Startfeld ist belegt');
    // Kann die Figur auf dem Startfeld nicht weg (eigene Figur im Weg), ziehen die anderen
    assert.deepEqual(options([group(0, 0, 3, CAMP, CAMP), groups[1]], 0, 3).map((o) => o.piece), [1]);
    // Wartet niemand mehr im Lager, gibt es keinen Zwang
    assert.deepEqual(options([group(0, 0, 14, 41, 43), groups[1]], 0, 1).map((o) => o.piece), [0, 1, 2]);
  });

  test('nie auf eine eigene Figur; eine fremde wird geschlagen', () => {
    const groups = [group(0, 5, 8, CAMP, CAMP), group(2, 30, CAMP, CAMP, CAMP)];
    assert.deepEqual(options(groups, 0, 3).map((o) => o.piece), [1], 'Figur 0 stünde auf der eigenen');
    // Bens Figur steht auf Feld 20 + 30 = 10 → von Annas 8 aus zwei Schritte
    assert.equal(trackField(2, 30), 10);
    assert.deepEqual(options(groups, 0, 2), [{ piece: 0, from: 5, to: 7, hits: false }, { piece: 1, from: 8, to: 10, hits: true }]);
  });

  test('Schlagzwang: Wer schlagen kann, muss', () => {
    const groups = [group(0, 5, 8, CAMP, CAMP), group(2, 30, CAMP, CAMP, CAMP)];
    assert.deepEqual(options(groups, 0, 2, true).map((o) => o.piece), [1]);
    assert.deepEqual(options(groups, 0, 4, true).map((o) => o.piece), [0, 1], 'ohne Schlagmöglichkeit bleibt alles erlaubt');
  });

  test('auf den Steg und ans Floß: nur mit passender Augenzahl, ohne zu überspringen', () => {
    const other = group(2, CAMP, CAMP, CAMP, CAMP);
    assert.equal(LAST, 43);
    assert.deepEqual(options([group(0, 38, 43, 42, 41), other], 0, 2).map((o) => o.to), [40]);
    assert.deepEqual(options([group(0, 38, 43, 42, 41), other], 0, 3), [], 'Platz 41 ist besetzt');
    assert.deepEqual(options([group(0, 38, 43, 42, 41), other], 0, 6), [], 'über das Floß hinaus geht nicht');
    // Figur auf 40 kommt nicht an der auf 41 vorbei; die von 38 nicht an der auf 40
    assert.deepEqual(options([group(0, 40, 41, CAMP, CAMP), other], 0, 2).map((o) => o.piece), [1]);
    assert.deepEqual(options([group(0, 38, 40, 10, 11), other], 0, 4).map((o) => o.piece), [2, 3]);
    // Auf dem Steg ist man sicher: Dort steht nie eine fremde Figur
    assert.equal(options([group(0, 38, CAMP, CAMP, CAMP), group(2, 40, 41, 42, 43)], 0, 3)[0].hits, false);
  });

  test('drei Würfe, wenn nichts ziehen könnte: alle im Lager oder ganz vorn am Floß', () => {
    const other = group(2, 5, CAMP, CAMP, CAMP);
    assert.equal(stuck([group(0, CAMP, CAMP, CAMP, CAMP), other], 0), true);
    assert.equal(stuck([group(0, CAMP, CAMP, 43, 42), other], 0), true);
    assert.equal(stuck([group(0, CAMP, CAMP, 43, 41), other], 0), false, 'die Figur auf 41 kann noch aufrücken');
    assert.equal(stuck([group(0, 7, CAMP, CAMP, CAMP), other], 0), false);
    assert.equal(isHome(group(0, 40, 41, 42, 43)), true);
    assert.equal(isHome(group(0, 39, 41, 42, 43)), false);
  });
});

describe('Inselflucht: Ablauf', () => {
  test('Start: alle im Lager, Anna hat drei Würfe; ohne 6 ist danach Ben dran', () => {
    const { game, ids } = table([1, 2, 3, 6]);
    let v = view(game);
    assert.equal(v.stage, 'roll');
    assert.equal(v.triesLeft, 3);
    assert.deepEqual(v.groups[ids[0]], { slot: 0, pieces: [CAMP, CAMP, CAMP, CAMP] });
    assert.deepEqual(v.groups[ids[1]].slot, 2);
    assert.equal(step(game, 0), 'Erst würfeln.');
    roll(game); roll(game);
    assert.equal(view(game).currentSeatId, ids[0]);
    assert.equal(view(game).triesLeft, 1);
    assert.deepEqual(view(game).lastRoll, { seq: 2, seatId: ids[0], value: 2, playable: false });
    roll(game);
    v = view(game);
    assert.equal(v.currentSeatId, ids[1], 'drei Würfe ohne 6');
    assert.equal(v.triesLeft, 3);
    // Ben würfelt gleich die 6: Figur aufs Startfeld, und er ist noch einmal dran
    roll(game);
    v = view(game);
    assert.equal(v.stage, 'move');
    assert.equal(v.die, 6);
    assert.deepEqual(v.options, [{ piece: 0, from: CAMP, to: 0, hits: false }]);
    assert.equal(roll(game), 'Erst eine Figur ziehen.');
    assert.equal(step(game, 1), 'Diese Figur kann jetzt nicht ziehen.');
    assert.equal(step(game, 0), null);
    v = view(game);
    assert.deepEqual(v.groups[ids[1]].pieces, [0, CAMP, CAMP, CAMP]);
    assert.equal(v.currentSeatId, ids[1], 'nach einer 6 noch einmal');
    assert.equal(v.stage, 'roll');
    assert.equal(v.triesLeft, 1, 'mit einer Figur auf dem Weg nur ein Wurf');
    assert.deepEqual(v.lastMove, { seq: 5, seatId: ids[1], piece: 0, from: CAMP, to: 0, hit: null });
  });

  test('schlagen: die fremde Figur muss zurück ins Lager', () => {
    const { game, ids } = table([2]);
    game.place(ids[0], [8, CAMP, CAMP, CAMP]);
    game.place(ids[1], [30, CAMP, CAMP, CAMP]);
    roll(game);
    assert.deepEqual(view(game).options, [{ piece: 0, from: 8, to: 10, hits: true }]);
    assert.equal(step(game, 0), null);
    const v = view(game);
    assert.deepEqual(v.groups[ids[0]].pieces, [10, CAMP, CAMP, CAMP]);
    assert.deepEqual(v.groups[ids[1]].pieces, [CAMP, CAMP, CAMP, CAMP]);
    assert.deepEqual(v.lastMove?.hit, { seatId: ids[1], piece: 0, from: 30 });
    assert.equal(v.currentSeatId, ids[1]);
    assert.equal(v.triesLeft, 3, 'Ben steht wieder ganz im Lager');
  });

  test('aus dem Lager aufs Startfeld schlägt, wer dort steht', () => {
    const { game, ids } = table([6]);
    game.place(ids[1], [20, CAMP, CAMP, CAMP]);
    roll(game);
    assert.equal(view(game).options[0].hits, true);
    step(game, 0);
    assert.deepEqual(view(game).groups[ids[1]].pieces, [CAMP, CAMP, CAMP, CAMP]);
  });

  test('eine 6 ohne Zugmöglichkeit: trotzdem noch einmal würfeln', () => {
    const { game, ids } = table([6, 4]);
    game.place(ids[0], [38, 43, 42, 41]);
    game.place(ids[1], [5, CAMP, CAMP, CAMP]);
    roll(game);
    assert.equal(view(game).currentSeatId, ids[0]);
    assert.equal(view(game).stage, 'roll');
    assert.equal(view(game).lastRoll?.playable, false);
    roll(game);
    assert.equal(view(game).currentSeatId, ids[1], 'die 4 passt nicht – weiter');
  });

  test('wer alle vier auf dem Steg hat, gewinnt; Rangliste nach Figuren am Floß', () => {
    const { game, ids } = table([2]);
    game.place(ids[0], [38, 43, 42, 41]);
    game.place(ids[1], [40, 12, CAMP, CAMP]);
    roll(game);
    assert.equal(step(game, 0), null);
    const v = view(game);
    assert.equal(v.phase, 'finished');
    assert.equal(v.stage, null);
    assert.deepEqual(v.ranking.map((r) => [r.seatId, r.home]), [[ids[0], 4], [ids[1], 1]]);
    // Die gemeinsame Siegerehrung liest `total`: eindeutig, die Gewinnerin steht allein vorn
    assert.deepEqual(v.ranking.map((r) => r.total), v.ranking.map((r) => r.home * 1000 + r.progress));
    assert.ok(v.ranking[0].total > v.ranking[1].total);
    assert.equal(roll(game), 'Das Spiel läuft nicht.');
    assert.equal(game.restart(), null);
    assert.equal(game.start(), null);
    assert.deepEqual(view(game).groups[ids[0]].pieces, [CAMP, CAMP, CAMP, CAMP]);
    assert.equal(view(game).match, 2);
  });

  test('Schlagzwang als Einstellung', () => {
    const { game, ids } = table([2], ['Anna', 'Ben'], { schlagzwang: 1 });
    assert.equal(view(game).mustHit, true);
    game.place(ids[0], [5, 8, CAMP, CAMP]);
    game.place(ids[1], [30, CAMP, CAMP, CAMP]);
    roll(game);
    assert.deepEqual(view(game).options.map((o) => o.piece), [1]);
    assert.equal(step(game, 0), 'Diese Figur kann jetzt nicht ziehen.');
  });

  test('vorzeitig beenden: Rangliste nach Fortschritt', () => {
    const { game, ids } = table([]);
    game.place(ids[0], [3, CAMP, CAMP, CAMP]);
    game.place(ids[1], [30, 2, CAMP, CAMP]);
    assert.equal(game.end(), null);
    assert.deepEqual(view(game).ranking.map((r) => r.seatId), [ids[1], ids[0]]);
  });
});

describe('Inselflucht: Computer', () => {
  test('schlägt, wenn es geht – und läuft nicht ohne Not vor eine fremde Figur', () => {
    const groups = [group(0, 5, 8, CAMP, CAMP), group(2, 30, CAMP, CAMP, CAMP)];
    // Bens Figur steht auf Feld 10: Annas Figur 1 (auf 8) schlägt sie mit einer 2
    assert.equal(botChoice(groups, 0, options(groups, 0, 2)).piece, 1);
    const safe = [group(0, 2, 20, 41, 43), group(2, 23, CAMP, CAMP, CAMP)];
    // Figur 0 liefe von 2 auf 5 = zwei Felder hinter Bens Figur (Feld 3) → bedroht; Figur 1 bleibt außer Reichweite
    assert.equal(trackField(2, 23), 3);
    assert.equal(botChoice(safe, 0, options(safe, 0, 3)).piece, 1);
  });

  test('ganze Partien mit echtem Zufall: nur erlaubte Züge, am Ende steht eine Gruppe am Floß', () => {
    for (const seats of [2, 3, 4]) {
      for (const schlagzwang of [0, 1]) {
        const game = new InselfluchtGame(randomInt);
        game.addSeat('dev-a', 'Anna');
        for (let i = 1; i < seats; i++) game.addBot('dev-a');
        game.setSetting('schlagzwang', schlagzwang);
        assert.equal(game.start(), null);
        for (let guard = 0; guard < 20000 && game.phase === 'playing'; guard++) {
          const v = game.view(new Set(['dev-a']));
          if (game.isBotTurn()) assert.equal(game.botStep(), null);
          else if (v.stage === 'roll') assert.equal(roll(game), null);
          else assert.equal(step(game, v.options[0].piece), null);
          // Nie zwei Figuren auf demselben Feld
          const fields = Object.values(game.view(new Set()).groups).flatMap((g) => g.pieces.filter((p) => p >= 0).map((p) => (p < 40 ? `w${trackField(g.slot, p)}` : `s${g.slot}-${p}`)));
          assert.equal(new Set(fields).size, fields.length);
        }
        const v = game.view(new Set());
        assert.equal(v.phase, 'finished', `${seats} am Tisch`);
        assert.equal(v.ranking[0].home, 4);
      }
    }
  });
});
