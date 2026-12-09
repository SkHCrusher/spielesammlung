import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  BONUS_EVERY, DIAMOND_VALUE, DROPS_PER_TURN, GOLD_RUSH, GOLD_VALUE, MuenzschieberGame, POWER_BOOST, RAIN_COINS, RAPID_GAP_MS, RAPID_LEAD_FRAMES,
  START_COINS,
} from '../src/games/muenzschieber/game.js';
import {
  COIN_R, DROP_MAX, DROP_MIN, DROP_Y, EDGE, FPS, landsOnBar, MAX_Z, PERIOD, PUSHER_BACK, PUSHER_STROKE, pusherAt, simulate, SWEEP_PERIOD, sweepAt, TEETER,
  type Coin,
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
  game.now = () => 0; // Schieber steht beim Einwurf ganz hinten – Tests mit anderer Stellung stellen die Uhr selbst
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
    // ein halber Hub bis ganz vorne, dann rollt es kurz aus
    assert.equal(ra.recording!.frames.length, Math.ceil((PERIOD / 2 + 0.4) * FPS) + 1);
    assert.equal(ra.recording!.start, 0);
    assert.deepEqual(ra.recording!.bar, []);
    assert.deepEqual(ra.recording!.ids, [1], 'nur die bewegte Münze wird aufgezeichnet');
    assert.equal(ra.recording!.frames[0].length, 2);
    assert.deepEqual(a.slice(1).map((c) => [c.x, c.y]), [[0.2, 1.1], [0.8, 1.15]]);
  });

  test('Münze auf dem Balken: fährt mit, wird beim Zurückfahren abgestreift und dann angeschoben', () => {
    const start = PERIOD * 0.3; // Schieber fährt gerade vor und steht schon unter der Einwurfstelle
    assert.equal(landsOnBar(start), true);
    assert.equal(landsOnBar(0), false, 'ganz hinten landet die Münze direkt auf der Fläche');
    const coins = [{ ...coin(1, 0.5, DROP_Y), onBar: true }, ...chain(0.5).map((c, i) => coin(i + 2, c.x, c.y))];
    const { falls, recording } = simulate(coins, true, start);
    const rec = recording!;
    assert.ok(Math.abs(rec.start - start) < 0.01);
    const [[id, landed]] = rec.bar;
    assert.equal(id, 1);
    // Bilder aufsummieren: y der eingeworfenen Münze je Bild
    const n = rec.ids.indexOf(1);
    const ys: number[] = [];
    rec.frames.reduce((sum, f) => { const next = sum.map((v, i) => v + f[i]); ys.push(next[2 * n + 1] / 1000); return next; }, rec.frames[0].map(() => 0));
    const top = Math.max(...ys.slice(0, landed));
    assert.ok(top > DROP_Y + 0.05, `fährt auf dem Balken mit nach vorne (${top})`);
    // beim Abstreifen liegt sie wieder an der Einwurfstelle – der Balken ist unter ihr weggefahren
    assert.ok(Math.abs(ys[landed] - DROP_Y) < 0.02, `abgestreift bei ${ys[landed]}`);
    const landedAt = start + landed / FPS;
    assert.ok(pusherAt(landedAt) <= DROP_Y - COIN_R + 0.02, 'Balken ist zurückgefahren');
    assert.ok(landedAt > PERIOD / 2, 'erst beim Zurückfahren');
    // danach schiebt der nächste Hub sie an – die Kette fällt vorne
    assert.ok(ys.at(-1)! > PUSHER_BACK + PUSHER_STROKE, 'nach vorne geschoben');
    assert.ok(falls.length >= 1 && falls.every((f) => f.side === 'front' && f.frame > landed));
    assert.equal(coins.some((c) => c.onBar), false);
  });

  test('gleiches Ergebnis, egal wann eingeworfen wird – nur der Weg dauert unterschiedlich lang', () => {
    const run = (start: number) => {
      const coins = [{ ...coin(1, 0.5, DROP_Y), onBar: landsOnBar(start) }, ...chain(0.5).map((c, i) => coin(i + 2, c.x, c.y))];
      const { falls, recording } = simulate(coins, true, start);
      return { falls: falls.length, seconds: (recording!.frames.length - 1) / FPS };
    };
    const results = [0, 0.3, 0.6, 1.2, 1.8, 2.2].map(run);
    assert.ok(results.every((r) => r.falls === results[0].falls && r.falls >= 1), JSON.stringify(results));
    assert.ok(results.every((r) => r.seconds <= PERIOD * 1.5 + 0.5), 'nie viel länger als anderthalb Hübe');
  });

  /**
   * Dichter Fächer aus sich berührenden Münzen: von einer einzelnen Münze hinten (id 1) aus wird er
   * nach vorne breiter – wer sie schiebt, müsste alle mitbewegen.
   */
  function fan(columns: number): Coin[] {
    const coins: Coin[] = [];
    let id = 0;
    const dx = 2 * COIN_R * Math.cos(Math.PI / 6);
    const half = (columns - 1) / 2;
    for (const c of [0, ...Array.from({ length: half }, (_, i) => [i + 1, -(i + 1)]).flat()]) {
      for (let y = 0.5 + Math.abs(c) * COIN_R; y <= 1.1; y += 2 * COIN_R) coins.push(coin(++id, 0.5 + c * dx, y));
    }
    return coins;
  }

  test('Druck: vor einem dichten Feld schiebt sich die Münze obendrauf, statt alles anzuschieben', () => {
    const coins = [...fan(7), coin(999, 0.5, DROP_Y)];
    const before = new Map(coins.map((c) => [c.id, c.y]));
    const { falls, recording } = simulate(coins, true);
    const dropped = coins.find((c) => c.id === 999)!;
    assert.equal(dropped.z, 1, 'liegt eine Lage höher');
    assert.deepEqual(falls, []);
    assert.ok(coins.every((c) => c.id === 999 || Math.abs(c.y - before.get(c.id)!) < 0.02), 'das Feld bleibt liegen');
    // liegt auf der Münze, gegen die sie geschoben wurde
    const onto = coins.find((c) => c.id === 1)!;
    assert.ok(Math.hypot(dropped.x - onto.x, dropped.y - onto.y) < 2 * COIN_R - 0.01);
    const rec = recording!;
    assert.equal(rec.z[rec.ids.indexOf(999)], 0, 'startet auf der Fläche');
    const lift = rec.lifts.find(([, id]) => id === 999)!;
    assert.equal(lift[2], 1);
    assert.ok(lift[0] > 0 && lift[0] < rec.frames.length);
  });

  test('wenig Widerstand: eine schmale Bahn wird einfach geschoben – niemand liegt obenauf', () => {
    const coins = [...fan(1), coin(999, 0.5, DROP_Y)];
    const { recording } = simulate(coins, true);
    assert.ok(coins.every((c) => c.z === 0));
    assert.deepEqual(recording!.lifts, []);
    assert.ok(coins.find((c) => c.id === 1)!.y > 0.53, 'die Bahn ist vorgerückt');
  });

  test('obere Münzen fahren mit; fällt ihre Unterlage über die Kante, rutschen sie herunter', () => {
    const lane = chain(0.5).map((c, i) => coin(i + 2, c.x, c.y));
    const front = lane.at(-1)!;
    const rider = { ...coin(500, 0.5, front.y - 0.04), z: 1 }; // liegt auf der vordersten Münze
    const mid = lane[2];
    const passenger = { ...coin(501, 0.5, mid.y), z: 1 }; // liegt mitten in der Bahn obenauf
    const coins = [coin(1, 0.5, DROP_Y), ...lane, rider, passenger];
    const midStart = mid.y;
    const { falls, recording } = simulate(coins, true);
    assert.ok(falls.some((f) => f.id === front.id), 'die vorderste fällt');
    // der Mitfahrer in der Mitte ist genauso weit vorgerückt wie seine Unterlage und liegt weiter oben
    assert.equal(passenger.z, 1);
    assert.ok(mid.y - midStart > 0.05);
    assert.ok(Math.abs(passenger.y - mid.y) < 0.01);
    // die vordere obere Münze: Unterlage weg → heruntergerutscht (oder gleich mit über die Kante)
    const slid = recording!.lifts.some(([, id, z]) => id === 500 && z === 0);
    assert.ok(slid || falls.some((f) => f.id === 500));
    assert.ok(coins.every((c) => c.id !== 500 || c.z === 0));
  });

  test('an der Kante kippeln Münzen und fallen erst später', () => {
    const coins = [coin(1, 0.5, EDGE - TEETER * 0.95), coin(2, 0.3, EDGE - TEETER * 2)];
    const { falls, recording } = simulate(coins, true);
    assert.deepEqual(falls.map((f) => [f.id, f.side]), [[1, 'front']]);
    assert.ok(falls[0].frame > FPS * 1.5, `fällt erst nach ${falls[0].frame} Bildern`);
    assert.ok(recording!.frames.length > (PERIOD / 2 + 0.4) * FPS + 2, 'die Rechnung läuft so lange weiter');
    assert.deepEqual(coins.map((c) => c.id), [2], 'wer etwas weiter hinten liegt, bleibt');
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
    const game = startedGame(['Anna', 'Ben'], { rounds: 0 });
    game.setCoins([]);
    for (let turn = 0; turn < 14; turn++) for (let d = 0; d < DROPS_PER_TURN; d++) assert.equal(drop(game, 0.5), null);
    let v = view(game);
    assert.equal(v.phase, 'playing', 'nach 7 Runden geht es weiter');
    assert.equal(v.rounds, 0);
    assert.equal(v.round, 8);
    game.setCoins([]);
    game.setSupply(seatId(game, 0), 1);
    game.setSupply(seatId(game, 1), 0);
    assert.equal(drop(game, 0.5), null); // letzte Münze, leere Fläche → nichts zurück
    v = view(game);
    assert.equal(v.phase, 'finished');
    assert.equal(v.ranking.length, 2);
  });

  test('alleine ist Endlos-Modus: keine Rundengrenze, und sind die Münzen alle, gibt es neue', () => {
    const game = startedGame(['Anna'], { rounds: 5 });
    assert.equal(view(game).endless, true);
    game.setCoins([]);
    for (let i = 0; i < 6 * DROPS_PER_TURN; i++) assert.equal(drop(game, 0.5), null);
    assert.equal(view(game).phase, 'playing', 'die Rundenzahl spielt alleine keine Rolle');
    assert.match(game.move('refill', {}) ?? '', /noch Münzen/);
    game.setCoins([]);
    game.setSupply(seatId(game), 1);
    assert.equal(drop(game, 0.5), null);
    let v = view(game);
    assert.equal(v.phase, 'playing', 'ohne Münzen ist nicht Schluss');
    assert.equal(v.players[seatId(game)].coins, 0);
    assert.equal(v.players[seatId(game)].out, false);
    assert.match(drop(game, 0.5) ?? '', /Keine Münzen/);
    assert.equal(game.move('refill', {}), null);
    v = view(game);
    assert.equal(v.players[seatId(game)].coins, 20);
    assert.equal(v.players[seatId(game)].refills, 1);
    assert.equal(drop(game, 0.5), null);
    // Der Stand ohne Münzen lässt sich speichern und fortsetzen
    game.setSupply(seatId(game), 0);
    const resumed = new MuenzschieberGame(first);
    resumed.addSeat('dev-a', 'Anna');
    assert.equal(resumed.restore(JSON.parse(JSON.stringify(game.snapshot()!.data))), true);
    assert.equal(view(resumed).players[seatId(resumed)].refills, 1);
    assert.equal(resumed.move('refill', {}), null);
  });

  test('neue Münzen gibt es nur alleine', () => {
    const game = startedGame(['Anna', 'Ben']);
    assert.equal(view(game).endless, false);
    assert.match(game.move('refill', {}) ?? '', /nur beim Alleinespielen/);
  });

  test('viele Einwürfe: Münzen schieben sich aufeinander, liegen aber immer auf etwas', () => {
    const game = startedGame(['Anna'], { rounds: 0 });
    let seed = 3;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    let clock = 0;
    game.now = () => clock;
    let lifts = 0;
    let gain = 0;
    for (let i = 0; i < 40; i++) {
      game.setSupply(seatId(game), 5);
      game.forceGold(false);
      clock += 500 + rnd() * 3000; // der Schieber steht bei jedem Einwurf woanders
      assert.equal(drop(game, rnd()), null);
      const v = view(game);
      const d = v.lastDrop!;
      lifts += d.recording.lifts.filter(([, , z]) => z > 0).length;
      gain += d.gain;
      assert.equal(d.recording.z.length, d.recording.ids.length);
      assert.ok(d.recording.frames.length <= (PERIOD * 4 + 1) * FPS, 'kein Einwurf dauert ewig');
      const coins = v.coins.map(([, x, y, , z]) => ({ x: x / 1000, y: y / 1000, z }));
      for (const c of coins) {
        assert.ok(c.z >= 0 && c.z <= MAX_Z);
        assert.ok(c.y <= EDGE + 0.001 && c.y >= PUSHER_BACK + COIN_R - 0.001);
        if (c.z > 0) assert.ok(coins.some((u) => u.z === c.z - 1 && Math.hypot(u.x - c.x, u.y - c.y) < 2 * COIN_R), 'obere Münze liegt auf einer unteren');
      }
    }
    assert.ok(lifts >= 3, `aufgeschoben: ${lifts}`);
    assert.ok(gain >= 10, `gewonnen: ${gain}`);
    assert.ok(view(game).coins.some(([, , , , z]) => z > 0), 'es liegen Münzen obenauf');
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

describe('Münzschieber: Spielstand', () => {
  test('speichern und fortsetzen: Münzen, Vorrat, Runde und Einstellung bleiben', () => {
    const game = startedGame(['Anna'], { rounds: 0 });
    game.setCoins(chain(0.5));
    assert.equal(drop(game, 0.5), null);
    assert.equal(drop(game, 0.3), null);
    const before = view(game);
    const saved = game.snapshot();
    assert.ok(saved);
    assert.match(saved.summary, /^\d+ Münzen · \d+ gewonnen$/);

    // Über die Platte: nur was JSON übersteht, zählt
    const data = JSON.parse(JSON.stringify(saved.data));
    const resumed = new MuenzschieberGame(first);
    resumed.now = () => 0;
    resumed.addSeat('dev-a', 'Anna');
    assert.equal(resumed.restore(data), true);
    const after = view(resumed);
    assert.equal(after.phase, 'playing');
    assert.equal(after.rounds, 0);
    assert.equal(after.round, before.round);
    assert.equal(after.dropsLeft, 1);
    assert.equal(after.lastDrop, null, 'keine Wiedergabe beim Fortsetzen');
    const id = resumed.seats[0].id;
    assert.deepEqual({ ...after.players[id] }, { ...before.players[seatId(game)] });
    const places = (v: typeof before) => v.coins.map(([, x, y, gold, z]) => [x, y, gold, z]);
    assert.deepEqual(places(after), places(before));

    // Derselbe Einwurf führt in beiden Spielen zum selben Ergebnis
    assert.equal(drop(game, 0.5), null);
    assert.equal(drop(resumed, 0.5), null);
    assert.deepEqual(places(view(resumed)), places(view(game)));
    assert.equal(view(resumed).players[id].coins, view(game).players[seatId(game)].coins);
    assert.equal(view(resumed).round, 2);
  });

  test('gespeichert wird nur ein laufendes Spiel', () => {
    const game = new MuenzschieberGame(first);
    game.addSeat('dev-a', 'Anna');
    assert.equal(game.snapshot(), null);
    game.start();
    assert.ok(game.snapshot());
    game.end();
    assert.equal(game.snapshot(), null);
  });

  test('kaputte oder unpassende Stände werden abgelehnt', () => {
    const good = JSON.parse(JSON.stringify(startedGame().snapshot()!.data)) as Record<string, unknown>;
    const fresh = () => {
      const game = new MuenzschieberGame(first);
      game.addSeat('dev-a', 'Anna');
      return game;
    };
    assert.equal(fresh().restore(good), true);
    const bad: unknown[] = [
      null, 'x', 7, [], {},
      { ...good, v: 2 },
      { ...good, rounds: 7 },
      { ...good, round: 0 },
      { ...good, round: 1.5 },
      { ...good, current: 1 },
      { ...good, dropsLeft: 0 },
      { ...good, dropsLeft: 4 },
      { ...good, players: [] },
      { ...good, players: [[-1, 0]] },
      { ...good, players: [[20, 0, -1]] },
      { ...good, players: [['20', 0]] },
      { ...good, players: [[1e9, 0]] },
      { ...good, coins: 'viele' },
      { ...good, coins: [[0.5, 0.5, 0]] },
      { ...good, coins: [[5, 0.5, 0, 0]] },
      { ...good, coins: [[0.5, null, 0, 0]] },
      { ...good, coins: [[0.5, 0.5, 2, 0]] },
      { ...good, coins: [[0.5, 0.5, 0, 3]] },
      { ...good, coins: new Array(601).fill([0.5, 0.5, 0, 0]) },
    ];
    for (const data of bad) {
      const game = fresh();
      assert.equal(game.restore(data), false, JSON.stringify(data)?.slice(0, 60));
      assert.equal(game.phase, 'setup');
    }
    // Zwei Plätze passen nicht zu einem Solo-Stand; ein laufendes Spiel wird nicht überschrieben
    const two = fresh();
    two.addSeat('dev-b', 'Ben');
    assert.equal(two.restore(good), false);
    assert.equal(startedGame().restore(good), false);
  });
});

describe('Münzschieber: Schnellfeuer', () => {
  /** Lage aller aufgezeichneten Münzen (id → [x, y]) in Bild `frame`. */
  function positions(rec: { ids: number[]; frames: number[][] }, frame: number) {
    const sum = rec.frames[0].slice();
    for (let k = 1; k <= frame; k++) rec.frames[k].forEach((d, i) => { sum[i] += d; });
    return new Map(rec.ids.map((id, n) => [id, [sum[2 * n], sum[2 * n + 1]]]));
  }

  function rapid(names = ['Anna']) {
    const game = new MuenzschieberGame(first);
    let now = 0;
    game.now = () => now;
    names.forEach((name, i) => game.addSeat(i % 2 === 0 ? 'dev-a' : 'dev-b', name));
    assert.equal(game.setSetting('rapid', 1), null);
    assert.equal(game.start(), null);
    game.forceGold(false, false, false, false, false, false);
    game.forceEmoji(null, null, null, null, null, null);
    return { game, at: (ms: number) => { now = ms; } };
  }

  test('Standard ist aus; an: zweite Münze fällt, während die erste noch rollt – die neue Aufzeichnung setzt nahtlos an', () => {
    assert.equal(view(startedGame()).rapid, false);
    const { game, at } = rapid();
    assert.equal(view(game).rapid, true);
    assert.equal(drop(game, 0.3), null);
    const one = view(game).lastDrop!;
    assert.equal(one.cut, null);
    assert.ok(one.recording.frames.length > 20, 'die erste rollt lange genug');
    at(1000);
    assert.equal(drop(game, 0.7), null);
    const two = view(game).lastDrop!;
    // der Schnitt liegt zwei Bilder nach der Ankunft (1 s = Bild 15)
    assert.deepEqual({ seq: two.cut!.seq, frame: two.cut!.frame }, { seq: one.seq, frame: 15 + RAPID_LEAD_FRAMES });
    assert.ok(Math.abs(two.at - ((15 + RAPID_LEAD_FRAMES) * 1000) / FPS) < 1e-6, 'beginnt genau an dem Bild, an dem die erste abgeschnitten wird');
    // Jede Münze, die in beiden Aufzeichnungen vorkommt, liegt am Übergang an derselben Stelle
    const before = positions(one.recording, 15 + RAPID_LEAD_FRAMES);
    const after = positions(two.recording, 0);
    let shared = 0;
    for (const [id, pos] of after) {
      if (!before.has(id)) continue;
      shared++;
      assert.deepEqual(pos, before.get(id), `Münze ${id}`);
    }
    assert.ok(shared >= 1, 'die erste Münze rollt in der zweiten Aufzeichnung weiter');
    assert.ok(two.recording.ids.includes(one.recording.ids.at(-1)!));
  });

  test('gezählt wird jede gefallene Münze genau einmal', () => {
    const { game, at } = rapid();
    const id = seatId(game);
    const count = () => view(game).coins.length;
    const coins0 = count();
    assert.equal(drop(game, 0.5), null);
    const one = view(game).lastDrop!;
    at(600);
    assert.equal(drop(game, 0.5), null);
    const two = view(game).lastDrop!;
    at(1300);
    assert.equal(drop(game, 0.45), null);
    const three = view(game).lastDrop!;
    const p = view(game).players[id];
    assert.equal(p.coins, START_COINS - 3 + two.cut!.gain + three.cut!.gain + three.gain);
    assert.equal(p.won, two.cut!.gain + three.cut!.gain + three.gain);
    assert.ok(two.cut!.gain <= one.gain && three.cut!.gain <= two.gain);
    // Münzen gehen nicht verloren und entstehen nicht: Fläche = vorher + 3 − alles, was wirklich fiel
    const fell = (rec: typeof one.recording, until: number) => rec.falls.filter((f) => f.frame <= until).length;
    assert.equal(count(), coins0 + 3 - fell(one.recording, two.cut!.frame) - fell(two.recording, three.cut!.frame) - three.recording.falls.length);
  });

  test('zu schnell hintereinander geht nicht; nach dem Ausrollen ist es ein ganz normaler Einwurf', () => {
    const { game, at } = rapid();
    assert.equal(drop(game, 0.5), null);
    at(RAPID_GAP_MS - 1);
    assert.equal(drop(game, 0.5), 'Nicht so schnell.');
    at(60_000);
    assert.equal(drop(game, 0.5), null);
    assert.equal(view(game).lastDrop!.cut, null);
  });

  test('mit mehreren: nur im eigenen Zug – der Nächste wartet, bis alles liegt', () => {
    const { game, at } = rapid(['Anna', 'Ben']);
    for (let i = 0; i < DROPS_PER_TURN; i++) {
      at(i * 700);
      assert.equal(drop(game, 0.4), null, `Einwurf ${i + 1}`);
    }
    assert.equal(view(game).currentSeatId, seatId(game, 1));
    at(DROPS_PER_TURN * 700);
    assert.equal(drop(game, 0.4), 'Die Münzen rollen noch.');
    at(120_000);
    assert.equal(drop(game, 0.4), null);
    assert.equal(view(game).lastDrop!.cut, null);
  });

  test('ohne Schnellfeuer bleibt alles beim Alten: kein Schnitt, auch wenn früh eingeworfen wird', () => {
    const game = startedGame();
    game.forceGold(false, false);
    let now = 0;
    game.now = () => now;
    assert.equal(drop(game, 0.5), null);
    now = 800;
    assert.equal(drop(game, 0.5), null);
    assert.equal(view(game).lastDrop!.cut, null);
  });

  test('Kraftschub läuft über den Schnitt hinweg weiter; der Spielstand merkt sich die Einstellung', () => {
    const { game, at } = rapid();
    game.forceBonus('power');
    assert.equal(drop(game, 0.5), null);
    const boost = view(game).lastDrop!.boost!;
    at(700);
    assert.equal(drop(game, 0.6), null);
    assert.deepEqual(view(game).lastDrop!.boost, boost, 'derselbe Hub bleibt stark');
    const again = new MuenzschieberGame(first);
    again.addSeat('dev-a', 'Anna');
    assert.equal(again.restore(JSON.parse(JSON.stringify(game.snapshot()!.data))), true);
    assert.equal(view(again).rapid, true);
  });
});

describe('Münzschieber: Einwurf pendelt', () => {
  test('die Einwurfstelle wandert gleichmäßig von links nach rechts und zurück', () => {
    assert.ok(Math.abs(sweepAt(0) - DROP_MIN) < 1e-9);
    assert.ok(Math.abs(sweepAt((SWEEP_PERIOD / 2) * 1000) - DROP_MAX) < 1e-9);
    assert.ok(Math.abs(sweepAt((SWEEP_PERIOD / 4) * 1000) - (DROP_MIN + DROP_MAX) / 2) < 1e-9);
    assert.ok(Math.abs(sweepAt(SWEEP_PERIOD * 1000) - DROP_MIN) < 1e-9);
    assert.ok(Math.abs(sweepAt((SWEEP_PERIOD * 0.75) * 1000) - (DROP_MIN + DROP_MAX) / 2) < 1e-9);
  });

  function pendulum() {
    const game = new MuenzschieberGame(first);
    game.addSeat('dev-a', 'Anna');
    assert.equal(game.setSetting('aim', 1), null);
    assert.equal(game.start(), null);
    game.setCoins([]);
    return game;
  }

  test('Standard ist „Selbst zielen“; im Pendel-Modus bestimmt der Moment die Stelle, nicht das gesendete x', () => {
    assert.equal(view(startedGame()).sweep, 0);
    const game = pendulum();
    assert.equal(view(game).sweep, SWEEP_PERIOD);
    const now = 100_000;
    game.now = () => now;
    // der Client nennt den Moment, den er gezeigt hat (kurz vor der Ankunft beim Server)
    assert.equal(game.move('drop', { x: 0.9, t: now - 600 }), null);
    assert.ok(Math.abs(view(game).lastDrop!.x - sweepAt(now - 600)) < 1e-9);
    // ohne Moment zählt die Ankunft
    assert.equal(game.move('drop', { x: 0.9 }), null);
    assert.ok(Math.abs(view(game).lastDrop!.x - sweepAt(now)) < 1e-9);
  });

  test('ein Moment in der Zukunft oder von lange her zählt nicht – dann gilt die Ankunft', () => {
    const game = pendulum();
    const now = 200_000;
    game.now = () => now;
    for (const t of [now + 1000, now - 60_000, Number.NaN]) {
      assert.equal(game.move('drop', { x: 0.5, t }), null);
      assert.ok(Math.abs(view(game).lastDrop!.x - sweepAt(now)) < 1e-9, `t=${t}`);
    }
  });

  test('der Spielstand merkt sich den Pendel-Modus', () => {
    const game = pendulum();
    const again = new MuenzschieberGame(first);
    again.addSeat('dev-a', 'Anna');
    assert.equal(again.restore(JSON.parse(JSON.stringify(game.snapshot()!.data))), true);
    assert.equal(view(again).sweep, SWEEP_PERIOD);
  });
});

describe('Münzschieber: Münzen mit Bildchen und Bonus-Ereignisse', () => {
  test('die nächste Münze steht vorher fest und ist beim Zielen zu sehen (golden, mit Bildchen)', () => {
    const game = startedGame(['Anna', 'Ben']);
    game.setCoins([]);
    game.forceGold(false, true, false);
    game.forceEmoji('🚀', null, null);
    assert.deepEqual(view(game).next, { gold: false, emoji: '🚀' });
    assert.equal(drop(game, 0.5), null);
    assert.equal(view(game).lastDrop!.gold, false);
    assert.equal(Object.values(view(game).emojis).filter((e) => e === '🚀').length, 1, 'genau die angekündigte Münze liegt jetzt da');
    // die nächste ist golden – und fällt auch golden
    assert.deepEqual(view(game).next, { gold: true, emoji: null });
    assert.equal(drop(game, 0.3), null);
    assert.equal(view(game).lastDrop!.gold, true);
    assert.deepEqual(view(game).next, { gold: false, emoji: null });
  });

  test('Goldrausch: die angekündigte nächste Münze ist golden', () => {
    const game = startedGame();
    game.setCoins([]);
    game.forceGold(false, false);
    game.forceEmoji('🐸', null);
    game.forceBonus('gold');
    assert.deepEqual(view(game).next, { gold: false, emoji: '🐸' });
    assert.equal(drop(game, 0.5), null);
    assert.deepEqual(view(game).next, { gold: true, emoji: null });
  });

  test('wiederholter Einwurf (wackelige Verbindung): derselbe Versuch fällt nicht doppelt', () => {
    const game = startedGame();
    game.forceGold(false, false);
    const before = view(game).players[seatId(game)].coins;
    const seq = view(game).lastDrop?.seq ?? 0;
    assert.equal(game.move('drop', { x: 0.5, seq }), null);
    const after = view(game);
    // der Client hat keine Antwort bekommen und schickt denselben Einwurf noch einmal
    assert.equal(game.move('drop', { x: 0.5, seq }), null);
    assert.equal(view(game).lastDrop!.seq, after.lastDrop!.seq, 'kein zweiter Einwurf');
    assert.equal(view(game).players[seatId(game)].coins, after.players[seatId(game)].coins);
    assert.ok(after.players[seatId(game)].coins >= before - 1);
    // mit dem neuen Stand geht der nächste Einwurf normal durch
    assert.equal(game.move('drop', { x: 0.5, seq: after.lastDrop!.seq }), null);
    assert.equal(view(game).lastDrop!.seq, after.lastDrop!.seq + 1);
  });

  test('Spielstand merkt sich die nächste Münze', () => {
    const game = startedGame();
    game.forceEmoji('💎');
    game.forceGold(false);
    const saved = game.snapshot()!;
    const again = new MuenzschieberGame(first);
    again.addSeat('dev-a', 'Anna');
    assert.equal(again.restore(JSON.parse(JSON.stringify(saved.data))), true);
    assert.deepEqual(view(again).next, { gold: false, emoji: '💎' });
  });

  /** Alleine, Schieber ganz hinten, Kette bei 0,5 – die vorderste Münze trägt das Bildchen. */
  function withEmojiFront(emoji: string) {
    const game = startedGame(['Anna']);
    game.now = () => 0;
    const coins: { x: number; y: number; gold: boolean; emoji?: string }[] = chain(0.5);
    coins[coins.length - 1].emoji = emoji;
    game.setCoins(coins);
    game.forceGold(false);
    game.forceEmoji(null);
    return game;
  }

  test('Münze mit Bildchen fällt vorne: zählt 1 und wird gemeldet', () => {
    const game = withEmojiFront('🚀');
    assert.deepEqual(Object.values(view(game).emojis), ['🚀']);
    assert.equal(drop(game, 0.5), null);
    const d = view(game).lastDrop!;
    assert.equal(d.gain, 1);
    assert.equal(d.emojis.length, 1);
    assert.equal(d.emojis[0][1], '🚀');
    assert.deepEqual(view(game).emojis, {}, 'liegt nicht mehr auf der Fläche');
  });

  test('💎 zählt 10; nach 🍀 ist die nächste eingeworfene Münze golden', () => {
    const diamond = withEmojiFront('💎');
    assert.equal(drop(diamond, 0.5), null);
    assert.equal(view(diamond).lastDrop!.gain, DIAMOND_VALUE);
    assert.equal(view(diamond).players[seatId(diamond)].coins, START_COINS - 1 + DIAMOND_VALUE);

    const clover = withEmojiFront('🍀');
    assert.equal(drop(clover, 0.5), null);
    assert.equal(view(clover).bonus!.goldRush, 1);
    clover.forceGold(false);
    clover.forceEmoji(null);
    assert.equal(drop(clover, 0.2), null);
    assert.equal(view(clover).lastDrop!.gold, true);
    assert.equal(view(clover).bonus!.goldRush, 0);
  });

  test('eingeworfene Münzen tragen ab und zu ein Bildchen – goldene nie', () => {
    const game = startedGame(['Anna']);
    game.setCoins([]);
    game.forceGold(false, true);
    game.forceEmoji('🐸', '🐸');
    assert.equal(drop(game, 0.3), null);
    assert.deepEqual(Object.values(view(game).emojis), ['🐸']);
    assert.equal(drop(game, 0.7), null);
    assert.deepEqual(Object.values(view(game).emojis), ['🐸'], 'die goldene bleibt ohne Bildchen');
  });

  test('zum Start liegen ein paar Münzen mit Bildchen auf der Fläche', () => {
    const game = startedGame(['Anna']);
    assert.equal(Object.keys(view(game).emojis).length, 3);
  });

  test('Bonus-Leiste: nur alleine, füllt sich mit jedem Einwurf und beginnt nach dem Bonus neu', () => {
    assert.equal(view(startedGame(['Anna', 'Ben'])).bonus, null);
    const game = startedGame(['Anna']);
    game.setCoins([]);
    assert.deepEqual(view(game).bonus, { count: 0, every: BONUS_EVERY, goldRush: 0 });
    assert.equal(drop(game, 0.5), null);
    assert.equal(view(game).bonus!.count, 1);
    assert.equal(view(game).lastDrop!.bonus, null);
    game.forceBonus('gold');
    assert.equal(drop(game, 0.5), null);
    assert.equal(view(game).lastDrop!.bonus, 'gold');
    assert.equal(view(game).bonus!.count, 0);
  });

  test('Goldrausch: die nächsten fünf Einwürfe sind golden', () => {
    const game = startedGame(['Anna']);
    game.setCoins([]);
    game.forceBonus('gold');
    game.forceGold(false);
    assert.equal(drop(game, 0.5), null);
    assert.equal(view(game).lastDrop!.gold, false, 'der auslösende Einwurf selbst noch nicht');
    assert.equal(view(game).bonus!.goldRush, GOLD_RUSH);
    for (let i = 0; i < GOLD_RUSH; i++) {
      game.forceGold(false);
      assert.equal(drop(game, 0.1 + i * 0.15), null);
      assert.equal(view(game).lastDrop!.gold, true);
    }
    game.forceGold(false);
    assert.equal(drop(game, 0.9), null);
    assert.equal(view(game).lastDrop!.gold, false);
  });

  test('Münzregen: sechs Münzen fallen zusätzlich auf die Fläche, ohne den Vorrat zu kosten', () => {
    const game = startedGame(['Anna']);
    game.now = () => 0;
    game.setCoins([]);
    game.forceBonus('rain');
    game.forceGold(false);
    game.forceEmoji(null);
    assert.equal(drop(game, 0.5), null);
    const v = view(game);
    assert.equal(v.lastDrop!.bonus, 'rain');
    assert.equal(v.coins.length + v.lastDrop!.recording.falls.length, 1 + RAIN_COINS);
    assert.equal(v.players[seatId(game)].coins, START_COINS - 1 + v.lastDrop!.gain);
  });

  test('Kraftschub: ein Hub reicht weiter – er beginnt und endet ganz hinten', () => {
    const plain = startedGame(['Anna']);
    plain.now = () => 0;
    plain.setCoins([]);
    plain.forceGold(false);
    plain.forceEmoji(null);
    assert.equal(drop(plain, 0.5), null);
    const strong = startedGame(['Anna']);
    strong.now = () => 0;
    strong.setCoins([]);
    strong.forceBonus('power');
    strong.forceGold(false);
    strong.forceEmoji(null);
    assert.equal(drop(strong, 0.5), null);
    const d = view(strong).lastDrop!;
    assert.equal(d.bonus, 'power');
    assert.deepEqual(d.boost, { from: 0, to: PERIOD * 1000, factor: POWER_BOOST });
    assert.equal(view(plain).lastDrop!.boost, null);
    const y = (g: MuenzschieberGame) => view(g).coins[0][2] / 1000;
    assert.ok(Math.abs(y(plain) - (PUSHER_BACK + PUSHER_STROKE + COIN_R)) < 0.02, `ohne Schub bei ${y(plain)}`);
    assert.ok(Math.abs(y(strong) - (PUSHER_BACK + PUSHER_STROKE * POWER_BOOST + COIN_R)) < 0.02, `mit Schub bei ${y(strong)}`);
  });

  test('Spielstand: Bildchen, Bonus-Leiste und Goldrausch bleiben', () => {
    const game = withEmojiFront('👻');
    game.forceBonus('gold', 10);
    assert.equal(drop(game, 0.1), null); // Leiste 11, nichts fällt
    const data = JSON.parse(JSON.stringify(game.snapshot()!.data));
    const resumed = new MuenzschieberGame(first);
    resumed.addSeat('dev-a', 'Anna');
    assert.equal(resumed.restore(data), true);
    assert.deepEqual(Object.values(view(resumed).emojis), ['👻']);
    assert.equal(view(resumed).bonus!.count, 11);
    assert.equal(new MuenzschieberGame(first).restore({ ...data, bonus: [99, 0] }), false);
    const odd = { ...data, coins: [[0.5, 0.9, 0, 0, '🦄']] };
    const other = new MuenzschieberGame(first);
    other.addSeat('dev-a', 'Anna');
    assert.equal(other.restore(odd), false, 'unbekanntes Bildchen');
  });
});
