import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { DROPS_PER_TURN, GOLD_VALUE, MuenzschieberGame, START_COINS } from '../src/games/muenzschieber/game.js';
import {
  COIN_R, EDGE, FPS, PERIOD, PUSHER_BACK, PUSHER_STROKE, pusherAt, simulate, type Coin,
} from '../src/games/muenzschieber/physics.js';

const ONLINE = new Set(['dev-a', 'dev-b']);
const first = () => 0;

/**
 * Gerade Kette aneinanderliegender Münzen bei x: vorne knapp vor der Kante, hinten knapp außer
 * Reichweite des Schiebers – nur eine eingeworfene Münze schiebt sie an.
 */
function chain(x: number) {
  const coins = [];
  for (let y = EDGE - 0.03; y - COIN_R > PUSHER_BACK + PUSHER_STROKE + 0.02; y -= 2 * COIN_R) coins.unshift({ x, y, gold: false });
  return coins;
}

function coin(id: number, x: number, y: number, gold = false): Coin {
  return { id, x, y, vx: 0, vy: 0, gold };
}

function startedGame(names = ['Anna'], { rounds = 5, bots = 0 } = {}) {
  const game = new MuenzschieberGame(first);
  names.forEach((name, i) => assert.equal(game.addSeat(i % 2 === 0 ? 'dev-a' : 'dev-b', name), null));
  for (let i = 0; i < bots; i++) game.addBot('dev-a');
  assert.equal(game.setSetting('rounds', rounds), null);
  assert.equal(game.start(), null);
  return game;
}

const view = (game: MuenzschieberGame) => game.view(ONLINE);
const seatId = (game: MuenzschieberGame, i = 0) => game.seats[i].id;
const drop = (game: MuenzschieberGame, x: number) => game.move('drop', { x });

describe('Münzschieber: Physik', () => {
  test('Schieber fährt einmal vor und wieder zurück', () => {
    assert.equal(pusherAt(0), PUSHER_BACK);
    assert.ok(Math.abs(pusherAt(PERIOD / 2) - (PUSHER_BACK + PUSHER_STROKE)) < 1e-9);
    assert.ok(Math.abs(pusherAt(PERIOD) - PUSHER_BACK) < 1e-9);
  });

  test('der Schieber drückt eine Kette nach vorne – die vorderen fallen über die Kante', () => {
    const coins = [coin(1, 0.5, PUSHER_BACK + COIN_R), ...chain(0.5).map((c, i) => coin(i + 2, c.x, c.y))];
    const { falls } = simulate(coins);
    assert.ok(falls.length >= 1, 'mindestens eine fällt');
    assert.ok(falls.every((f) => f.side === 'front'));
    assert.ok(coins.every((c) => c.y <= EDGE), 'die übrigen liegen noch auf der Fläche');
    assert.ok(coins.some((c) => c.id === 1 && c.y > PUSHER_BACK + COIN_R + 0.2), 'die eingeworfene ist nach vorne gerutscht');
  });

  test('am Rand landen Münzen in der Seitenrinne', () => {
    const coins = [coin(1, COIN_R + 0.005, PUSHER_BACK + COIN_R), ...chain(COIN_R + 0.005).map((c, i) => coin(i + 2, c.x, c.y))];
    const { falls } = simulate(coins);
    assert.ok(falls.length >= 1);
    assert.ok(falls.every((f) => f.side === 'side'));
  });

  test('ohne Einwurf erreicht der Schieber die Kette nicht', () => {
    const coins = chain(0.5).map((c, i) => coin(i + 1, c.x, c.y));
    assert.deepEqual(simulate(coins).falls, []);
  });

  test('ohne Kette bewegt sich vorne nichts; die Rechnung ist immer gleich', () => {
    const lay = () => [coin(1, 0.5, PUSHER_BACK + COIN_R), coin(2, 0.2, 1.1), coin(3, 0.8, 1.15)];
    const a = lay();
    const b = lay();
    const ra = simulate(a, true);
    const rb = simulate(b, true);
    assert.deepEqual(ra.falls, []);
    assert.deepEqual(a, b);
    assert.deepEqual(ra.recording, rb.recording);
    assert.equal(ra.recording!.frames.length, PERIOD * FPS + 1);
    assert.deepEqual(ra.recording!.ids, [1], 'nur die bewegte Münze wird aufgezeichnet');
    assert.equal(ra.recording!.frames[0].length, 2);
    assert.deepEqual(a.slice(1).map((c) => [c.x, c.y]), [[0.2, 1.1], [0.8, 1.15]]);
  });

  test('Aufzeichnung: gefallene Münzen mit Bildnummer und Seite', () => {
    const coins = [coin(1, 0.5, PUSHER_BACK + COIN_R), ...chain(0.5).map((c, i) => coin(i + 2, c.x, c.y))];
    const { recording } = simulate(coins, true);
    // Bilder als Unterschiede: aufsummiert ergibt das letzte Bild die Endlage
    const end = recording!.frames.reduce((sum, f) => sum.map((v, i) => v + f[i]));
    const live = new Map(coins.map((c) => [c.id, c]));
    recording!.ids.forEach((id, i) => {
      const c = live.get(id);
      if (c) assert.deepEqual([end[2 * i], end[2 * i + 1]], [Math.round(c.x * 1000), Math.round(c.y * 1000)]);
    });
    for (const f of recording!.falls) {
      assert.ok(f.frame > 0 && f.frame < recording!.frames.length);
      assert.equal(f.side, 'front');
    }
  });
});

describe('Münzschieber: Ablauf', () => {
  test('Start: voller Automat mit Goldmünzen, jede/r hat 20 Münzen', () => {
    const game = startedGame(['Anna', 'Ben']);
    const v = view(game);
    assert.equal(v.phase, 'playing');
    assert.ok(v.coins.length > 70, `${v.coins.length} Münzen auf der Fläche`);
    assert.equal(v.coins.filter((c) => c[3] === 1).length, 4);
    assert.equal(v.players[seatId(game)].coins, START_COINS);
    assert.equal(v.dropsLeft, DROPS_PER_TURN);
    assert.equal(v.currentSeatId, seatId(game));
  });

  test('Einwurf kostet eine Münze; was vorne fällt, gehört mir; nach drei Würfen ist der Nächste dran', () => {
    const game = startedGame(['Anna', 'Ben']);
    game.setCoins(chain(0.5));
    game.forceGold(false, false, false);
    assert.equal(drop(game, 0.5), null);
    let v = view(game);
    const gain = v.lastDrop!.gain;
    assert.ok(gain >= 1, 'die Kette schiebt vorne etwas herunter');
    assert.equal(v.players[seatId(game)].coins, START_COINS - 1 + gain);
    assert.equal(v.players[seatId(game)].won, gain);
    assert.equal(v.lastDrop!.seatId, seatId(game));
    assert.equal(v.dropsLeft, 2);
    drop(game, 0.2);
    drop(game, 0.8);
    v = view(game);
    assert.equal(v.currentSeatId, seatId(game, 1));
    assert.equal(v.dropsLeft, DROPS_PER_TURN);
    assert.equal(v.round, 1);
  });

  test('Goldmünze zählt 5; Seitenrinne geht an den Automaten', () => {
    const game = startedGame();
    const links = chain(COIN_R + 0.005);
    game.setCoins([...chain(0.5).map((c, i, all) => ({ ...c, gold: i === all.length - 1 })), ...links]);
    game.forceGold(false);
    drop(game, 0.5);
    const d = view(game).lastDrop!;
    assert.ok(d.gain >= GOLD_VALUE, `Gewinn ${d.gain}`);
    game.forceGold(false);
    drop(game, 0);
    const side = view(game).lastDrop!;
    assert.equal(side.gain, 0);
    assert.ok(side.lost >= 1);
  });

  test('eingeworfene Goldmünze: per Zufall (1 zu 6) oder im Test vorgegeben', () => {
    const game = startedGame();
    game.forceGold(true);
    drop(game, 0.5);
    assert.equal(view(game).lastDrop!.gold, true);
    assert.equal(view(game).lastDrop!.recording.gold.length > 0, true);
  });

  test('ungültige Züge', () => {
    const game = startedGame();
    assert.match(game.move('drop', { x: 'links' }) ?? '', /Wohin/);
    assert.match(game.move('jump', {}) ?? '', /Unbekannt/);
    assert.equal(drop(game, -5), null, 'Position wird auf den Einwurf begrenzt');
    assert.ok(view(game).lastDrop!.x > 0);
  });

  test('Spielende nach der Rundenzahl; Rangliste nach Münzen', () => {
    const game = startedGame(['Anna', 'Ben'], { rounds: 5 });
    for (let turn = 0; turn < 10; turn++) for (let d = 0; d < DROPS_PER_TURN; d++) assert.equal(drop(game, 0.5), null);
    const v = view(game);
    assert.equal(v.phase, 'finished');
    assert.equal(v.ranking.length, 2);
    assert.ok(v.ranking[0].total >= v.ranking[1].total);
    assert.equal(v.ranking.find((r) => r.seatId === seatId(game))!.total, v.players[seatId(game)].coins);
  });

  test('Spieldauer „Offen“: keine Rundengrenze – Schluss, wenn die Münzen alle sind', () => {
    const game = startedGame(['Anna'], { rounds: 0 });
    game.setCoins([]);
    for (let turn = 0; turn < 7; turn++) for (let d = 0; d < DROPS_PER_TURN; d++) assert.equal(drop(game, 0.5), null);
    let v = view(game);
    assert.equal(v.phase, 'playing', 'nach 7 Runden geht es weiter');
    assert.equal(v.rounds, 0);
    assert.equal(v.round, 8);
    game.setCoins([]);
    game.setSupply(seatId(game), 1);
    assert.equal(drop(game, 0.5), null); // letzte Münze, leere Fläche → nichts zurück
    v = view(game);
    assert.equal(v.phase, 'finished');
    assert.equal(v.ranking.length, 1);
  });

  test('ohne Münzen setzt man aus; haben alle keine mehr, ist Schluss', () => {
    const game = startedGame(['Anna', 'Ben']);
    game.setSupply(seatId(game, 1), 0);
    game.setCoins([]);
    for (let d = 0; d < DROPS_PER_TURN; d++) drop(game, 0.5);
    let v = view(game);
    assert.equal(v.currentSeatId, seatId(game), 'Ben setzt aus, Anna ist gleich wieder dran');
    assert.equal(v.round, 2);
    assert.equal(v.players[seatId(game, 1)].out, true);
    game.setSupply(seatId(game), 1);
    drop(game, 0.5); // letzte Münze, leere Fläche → nichts zurück
    v = view(game);
    assert.equal(v.phase, 'finished');
  });

  test('Computer rechnet Stellen durch und wirft dort ein, wo am meisten fällt', () => {
    const game = startedGame(['Anna'], { bots: 1 });
    for (let d = 0; d < DROPS_PER_TURN; d++) drop(game, 0.5);
    assert.equal(game.isBotTurn(), true);
    const spot = 0.06 + (0.88 * 7) / 8; // eine der Stellen, die der Computer prüft
    game.setCoins(chain(spot));
    game.forceGold(false);
    assert.equal(game.botStep(), null);
    const d = view(game).lastDrop!;
    assert.equal(d.seatId, seatId(game, 1));
    assert.ok(Math.abs(d.x - spot) < 0.01, `Einwurf bei ${d.x.toFixed(2)}`);
    assert.ok(d.gain >= 1);
    assert.ok(game.botPauseMs() > 0, 'wartet die Wiedergabe ab');
  });

  test('Spielleitung kann jederzeit beenden; neues Spiel beginnt frisch', () => {
    const game = startedGame(['Anna', 'Ben']);
    drop(game, 0.5);
    assert.equal(game.end(), null);
    assert.equal(view(game).phase, 'finished');
    game.restart();
    assert.equal(game.start(), null);
    const v = view(game);
    assert.equal(v.players[seatId(game)].coins, START_COINS);
    assert.equal(v.lastDrop, null);
    assert.equal(v.round, 1);
  });
});
