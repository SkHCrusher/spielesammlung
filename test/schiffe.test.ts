import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { describe, test } from 'node:test';
import { cellsOf, fits, FLEETS, randomFleet, SchiffeGame, type Ship } from '../src/games/schiffe/game.js';

const ONLINE = new Set(['dev-a', 'dev-b']);
const first = () => 0; // ohne Zufall: Schiffe untereinander in jeder zweiten Zeile, ab Spalte 0

/** Anna (dev-a) gegen Ben (dev-b) oder gegen den Computer; beide sind bereit, Anna beginnt. */
function battle({ bot = false, feld = 10, random = first as (min: number, max: number) => number } = {}) {
  const game = new SchiffeGame(random);
  game.addSeat('dev-a', 'Anna');
  if (bot) game.addBot('dev-a');
  else game.addSeat('dev-b', 'Ben');
  assert.equal(game.setSetting('feld', feld), null);
  assert.equal(game.start(), null);
  const [a, b] = game.seats.map((s) => s.id);
  assert.equal(game.move('ready', { seatId: a }), null);
  if (!bot) assert.equal(game.move('ready', { seatId: b }), null);
  return { game, a, b };
}

const fire = (game: SchiffeGame, x: number, y: number) => game.move('fire', { x, y });
const view = (game: SchiffeGame, viewer?: string) => game.view(ONLINE, viewer);

describe('Schiffe versenken: Aufstellung', () => {
  test('Schiffe müssen im Feld liegen und dürfen sich nicht berühren – auch nicht über Eck', () => {
    const ship: Ship = { size: 3, x: 2, y: 2, vertical: false };
    assert.equal(fits({ size: 4, x: 7, y: 0, vertical: false }, [], 10), false, 'ragt rechts hinaus');
    assert.equal(fits({ size: 4, x: 0, y: 7, vertical: true }, [], 10), false, 'ragt unten hinaus');
    assert.equal(fits({ size: 4, x: 6, y: 0, vertical: false }, [], 10), true);
    assert.equal(fits({ size: 2, x: 3, y: 2, vertical: true }, [ship], 10), false, 'überlappt');
    assert.equal(fits({ size: 2, x: 5, y: 2, vertical: false }, [ship], 10), false, 'stößt an');
    assert.equal(fits({ size: 2, x: 5, y: 3, vertical: false }, [ship], 10), false, 'berührt über Eck');
    assert.equal(fits({ size: 2, x: 6, y: 2, vertical: false }, [ship], 10), true, 'ein Feld Abstand');
    assert.equal(fits({ size: 2, x: 2, y: 4, vertical: false }, [ship], 10), true);
  });

  test('zufällige Aufstellungen sind immer gültig und vollständig', () => {
    for (const size of [10, 8]) {
      for (let i = 0; i < 200; i++) {
        const ships = randomFleet(size, FLEETS[size], randomInt);
        assert.deepEqual(ships.map((s) => s.size), FLEETS[size]);
        ships.forEach((ship, n) => assert.ok(fits(ship, ships.filter((_, m) => m !== n), size), JSON.stringify(ships)));
      }
    }
  });

  test('es spielen genau zwei; mit einer Person startet das Spiel nicht', () => {
    const game = new SchiffeGame(first);
    game.addSeat('dev-a', 'Anna');
    assert.match(game.start() ?? '', /mindestens 2/);
    game.addSeat('dev-b', 'Ben');
    assert.match(game.addSeat('dev-b', 'Carla') ?? '', /höchstens 2/);
  });

  /** Gültige Aufstellung für 10 × 10, anders als die ausgeloste: alles senkrecht in jeder zweiten Spalte. */
  const upright = (): Ship[] => FLEETS[10].map((size, i) => ({ size, x: i * 2, y: 0, vertical: true }));

  function placing(feld = 10) {
    const game = new SchiffeGame(first);
    game.addSeat('dev-a', 'Anna');
    game.addSeat('dev-b', 'Ben');
    assert.equal(game.setSetting('feld', feld), null);
    game.start();
    const [a, b] = game.seats.map((s) => s.id);
    return { game, a, b };
  }

  test('„Bereit“ reicht die ganze Aufstellung ein: nur die eigene Flotte, nicht mehr nach „Bereit“', () => {
    const { game, a, b } = placing();
    assert.equal(view(game).currentSeatId, null, 'beim Aufstellen ist niemand „dran“');
    assert.equal(game.canControl('dev-a', ONLINE, { seatId: a }), true);
    assert.equal(game.canControl('dev-a', ONLINE, { seatId: b }), false, 'fremde Flotte');
    assert.equal(game.canControl('dev-a', new Set(['dev-a']), { seatId: b }), false, 'auch wenn der Gegner weg ist');
    assert.match(game.move('place', { seatId: a, ship: 4, x: 9, y: 0, vertical: true }) ?? '', /gibt es nicht/, 'einzelne Schiffe setzt der Server nicht mehr');
    assert.equal(game.move('shuffle', { seatId: a }), null);

    assert.equal(game.move('ready', { seatId: a, ships: upright() }), null);
    assert.deepEqual(game.fleetOf(a), upright());
    assert.deepEqual(view(game, 'dev-a').boards[a].ships, upright(), 'Anna sieht ihre Aufstellung');
    assert.equal(view(game, 'dev-b').boards[a].ships, null, 'Ben nicht');
    assert.match(game.move('ready', { seatId: a, ships: upright() }) ?? '', /schon bereit/);
    assert.match(game.move('shuffle', { seatId: a }) ?? '', /bereit/);
    assert.equal(view(game).stage, 'placing', 'Ben fehlt noch');

    // Aufstellung ändern: zurücknehmen, neu einreichen
    assert.equal(game.move('unready', { seatId: a }), null);
    assert.deepEqual(game.fleetOf(a), upright(), 'die eingereichte Aufstellung bleibt stehen');
    const moved = upright();
    moved[4] = { size: 2, x: 8, y: 9, vertical: false };
    assert.equal(game.move('ready', { seatId: a, ships: moved }), null);
    assert.deepEqual(game.fleetOf(a)[4], { size: 2, x: 8, y: 9, vertical: false });
    assert.equal(game.move('ready', { seatId: b }), null, 'ohne Aufstellung gilt die ausgeloste');
    assert.equal(view(game).stage, 'battle');
    assert.equal(view(game).currentSeatId, a);
    assert.match(game.move('ready', { seatId: a, ships: upright() }) ?? '', /gibt es nicht/, 'in der Schlacht ist Schluss');
  });

  test('eine eingereichte Aufstellung wird streng geprüft – sonst bleibt die alte und niemand ist bereit', () => {
    const { game, a } = placing();
    const before = structuredClone(game.fleetOf(a));
    const rejected = (ships: unknown, pattern: RegExp, message: string) => {
      assert.match(game.move('ready', { seatId: a, ships }) ?? '', pattern, message);
      assert.deepEqual(game.fleetOf(a), before, `${message}: alte Aufstellung bleibt`);
      assert.equal(view(game).boards[a].ready, false, `${message}: nicht bereit`);
    };
    const change = (index: number, patch: Record<string, unknown>) => upright().map((ship, i) => (i === index ? { ...ship, ...patch } : ship));

    // Anzahl und Längen
    rejected(upright().slice(0, 4), /passt nicht/, 'ein Schiff fehlt');
    rejected([...upright(), { size: 2, x: 9, y: 8, vertical: true }], /passt nicht/, 'ein Schiff zu viel');
    rejected(change(4, { size: 3 }), /passt nicht/, 'Zweier als Dreier');
    rejected(change(0, { size: 4 }), /passt nicht/, 'Fünfer zu kurz');
    rejected([...upright()].reverse(), /passt nicht/, 'falsche Reihenfolge der Längen');
    rejected(FLEETS[8].map((size, i) => ({ size, x: i * 2, y: 0, vertical: true })), /passt nicht/, 'Flotte des kleinen Felds');
    // im Feld
    rejected(change(0, { y: 6 }), /Rand/, 'ragt unten hinaus');
    rejected(change(0, { vertical: false, x: 6, y: 9 }), /Rand/, 'ragt rechts hinaus');
    rejected(change(4, { x: -1 }), /Rand/, 'links außerhalb');
    rejected(change(4, { x: 10 }), /Rand/, 'rechts außerhalb');
    rejected(change(4, { y: 1.5 }), /Rand/, 'halbes Feld');
    // Abstand
    rejected(change(1, { x: 0 }), /berühren/, 'liegt aufeinander');
    rejected(change(1, { x: 1 }), /berühren/, 'Seite an Seite');
    rejected(change(4, { x: 7, y: 3 }), /berühren/, 'berührt über Eck');
    rejected(change(4, { x: 5, y: 2, vertical: false }), /berühren/, 'liegt quer über zwei anderen');
    // kaputte Daten
    rejected(null, /passt nicht/, 'null');
    rejected('5,4,3,3,2', /passt nicht/, 'Text');
    rejected({ length: 5 }, /passt nicht/, 'kein Array');
    rejected([null, null, null, null, null], /passt nicht/, 'leere Einträge');
    rejected(change(2, { vertical: 'ja' }), /passt nicht/, 'Richtung ist kein Wahrheitswert');
    rejected(change(2, { x: '4' }), /Rand/, 'Zahl als Text');
    rejected(change(2, { x: Number.NaN }), /Rand/, 'keine Zahl');
    rejected(change(2, { size: undefined }), /passt nicht/, 'Länge fehlt');

    // Was durchgeht, wird bereinigt übernommen – Zusätze des Absenders landen nicht im Spiel
    assert.equal(game.move('ready', { seatId: a, ships: upright().map((ship) => ({ ...ship, sunk: true, extra: 'x' })) }), null);
    assert.deepEqual(game.fleetOf(a), upright());
  });

  test('Aufstellung einreichen auf dem kleinen Feld: vier Schiffe, Rand bei 8', () => {
    const { game, a } = placing(8);
    const small: Ship[] = FLEETS[8].map((size, i) => ({ size, x: i * 2, y: 0, vertical: true }));
    assert.match(game.move('ready', { seatId: a, ships: FLEETS[10].map((size, i) => ({ size, x: i * 2, y: 0, vertical: true })) }) ?? '', /passt nicht/);
    assert.match(game.move('ready', { seatId: a, ships: small.map((ship, i) => (i === 3 ? { ...ship, x: 8 } : ship)) }) ?? '', /Rand/);
    assert.equal(game.move('ready', { seatId: a, ships: small }), null);
    assert.deepEqual(game.fleetOf(a), small);
  });

  test('kleines Feld: 8 × 8 mit vier Schiffen', () => {
    const { game, a } = battle({ feld: 8 });
    assert.equal(view(game).size, 8);
    assert.deepEqual(game.fleetOf(a).map((s) => s.size), [4, 3, 3, 2]);
    assert.match(fire(game, 8, 0) ?? '', /gibt es nicht/);
  });
});

describe('Schiffe versenken: Schlacht', () => {
  test('Wasser: der Gegner ist dran. Treffer: noch einmal schießen', () => {
    const { game, a, b } = battle();
    assert.equal(fire(game, 9, 9), null);
    assert.equal(view(game).lastShot?.result, 'miss');
    assert.equal(view(game).currentSeatId, b);
    assert.equal(game.canControl('dev-a', ONLINE), false);
    assert.equal(fire(game, 0, 0), null, 'Ben trifft Annas Fünfer');
    assert.equal(view(game).lastShot?.result, 'hit');
    assert.equal(view(game).currentSeatId, b, 'Ben darf noch einmal');
    assert.match(fire(game, 0, 0) ?? '', /schon geschossen/);
    assert.match(fire(game, 10, 0) ?? '', /gibt es nicht/);
    assert.match(game.move('fire', { x: '1', y: 0 }) ?? '', /gibt es nicht/);
    assert.equal(fire(game, 5, 5), null);
    assert.equal(view(game).currentSeatId, a);
    assert.equal(view(game).boards[a].shots[0], '2');
    assert.equal(view(game).boards[a].shots[55], '1');
  });

  test('versenkt: Wasser ringsum wird markiert, das Schiff wird für alle sichtbar', () => {
    const { game, b } = battle();
    // Bens Zweier liegt in Zeile 8, Spalten 0–1
    assert.equal(fire(game, 0, 8), null);
    assert.equal(view(game, 'dev-a').boards[b].sunk.length, 0);
    assert.equal(fire(game, 1, 8), null);
    const v = view(game, 'dev-a');
    assert.deepEqual(v.lastShot && { result: v.lastShot.result, size: v.lastShot.size }, { result: 'sunk', size: 2 });
    assert.deepEqual(v.boards[b].sunk, [{ size: 2, x: 0, y: 8, vertical: false }]);
    assert.deepEqual(v.boards[b].afloat, [5, 4, 3, 3]);
    const at = (x: number, y: number) => v.boards[b].shots[y * 10 + x];
    for (const [x, y] of [[0, 7], [1, 7], [2, 7], [2, 8], [0, 9], [1, 9], [2, 9]]) assert.equal(at(x, y), '3', `${x}/${y}`);
    assert.equal(at(3, 8), '0');
    assert.match(fire(game, 2, 8) ?? '', /schon geschossen/, 'markiertes Wasser ist kein Ziel mehr');
  });

  test('wer zuerst alle Schiffe versenkt, gewinnt; gewertet werden die Treffer', () => {
    const { game, a, b } = battle();
    fire(game, 9, 9); // Anna: Wasser
    fire(game, 0, 0); // Ben: ein Treffer …
    fire(game, 9, 9); // … dann Wasser
    for (const [x, y] of game.fleetOf(b).flatMap(cellsOf)) assert.equal(fire(game, x, y), null);
    const v = view(game);
    assert.equal(v.phase, 'finished');
    assert.deepEqual(v.ranking, [{ seatId: a, total: 17 }, { seatId: b, total: 1 }]);
    assert.deepEqual(v.boards[b].afloat, []);
    assert.match(fire(game, 5, 5) ?? '', /läuft nicht/);
    assert.equal(game.restart(), null);
    assert.deepEqual(view(game).boards, {});
  });

  test('vorzeitig beenden: beim Aufstellen zurück in die Einrichtung, in der Schlacht zählt der Stand', () => {
    const placing = new SchiffeGame(first);
    placing.addSeat('dev-a', 'Anna');
    placing.addSeat('dev-b', 'Ben');
    placing.start();
    assert.equal(placing.end(), null);
    assert.equal(placing.phase, 'setup');
    const { game, a } = battle();
    fire(game, 0, 0);
    assert.equal(game.end(), null);
    assert.equal(view(game).phase, 'finished');
    assert.equal(view(game).ranking[0].seatId, a);
  });
});

describe('Schiffe versenken: Geheimhaltung', () => {
  test('die Ansicht enthält nur die eigene Aufstellung; nach dem Ende alles', () => {
    const { game, a, b } = battle();
    assert.equal(view(game, 'dev-a').boards[a].ships?.length, 5);
    assert.equal(view(game, 'dev-a').boards[b].ships, null);
    assert.equal(view(game, 'dev-b').boards[a].ships, null);
    assert.equal(view(game, 'dev-c').boards[a].ships, null, 'Zuschauer');
    assert.equal(view(game).boards[b].ships, null, 'ohne Betrachter');
    assert.doesNotMatch(JSON.stringify(view(game, 'dev-a').boards[b]), /"vertical"/);
    for (const [x, y] of game.fleetOf(b).flatMap(cellsOf)) fire(game, x, y);
    assert.equal(view(game, 'dev-a').boards[b].ships?.length, 5);
    assert.equal(view(game, 'dev-b').boards[a].ships?.length, 5);
  });

  test('die Schiffe des Computers sieht auch das Gerät nicht, das ihn hinzugefügt hat', () => {
    const { game, a, b } = battle({ bot: true });
    assert.equal(game.seats[1].ownerId, 'dev-a');
    assert.equal(view(game, 'dev-a').boards[b].ships, null);
    assert.equal(view(game, 'dev-a').boards[a].ships?.length, 5);
  });

  test('zu zweit an einem Gerät bekommt das Gerät beide Aufstellungen (verdeckt wird beim Weitergeben)', () => {
    const game = new SchiffeGame(first);
    game.addSeat('dev-a', 'Anna');
    game.addSeat('dev-a', 'Ben');
    game.start();
    const v = view(game, 'dev-a');
    assert.ok(game.seats.every((s) => v.boards[s.id].ships?.length === 5));
  });
});

describe('Schiffe versenken: Computer', () => {
  test('ist sofort bereit und schießt nur, wenn er dran ist', () => {
    const { game } = battle({ bot: true });
    assert.equal(view(game).stage, 'battle');
    assert.equal(game.isBotTurn(), false);
    assert.match(game.botStep() ?? '', /nicht dran/);
    fire(game, 9, 9);
    assert.equal(game.isBotTurn(), true);
    assert.equal(game.canControl('dev-a', ONLINE), false, 'für den Computer zieht nur der Server');
  });

  test('setzt nach einem Treffer daneben nach, bleibt in der Linie und versenkt das Schiff', () => {
    const { game, a } = battle({ bot: true });
    fire(game, 9, 9);
    // Ohne Zufall nimmt er das erste freie Feld: A1 – Treffer auf Annas Fünfer (Zeile 0, Spalten 0–4)
    assert.equal(game.botStep(), null);
    assert.equal(view(game).lastShot?.result, 'hit');
    const shots: string[] = [];
    while (game.isBotTurn() && view(game).boards[a].afloat.includes(5)) {
      assert.equal(game.botStep(), null);
      const s = view(game).lastShot!;
      shots.push(`${s.x}/${s.y}`);
      if (s.result === 'miss') fire(game, 9 - shots.length, 9);
    }
    assert.deepEqual(view(game).boards[a].afloat, [4, 3, 3, 2]);
    // Nach dem zweiten Treffer nur noch in der Zeile: kein Schuss mehr darunter
    assert.ok(shots.filter((s) => s.endsWith('/1')).length <= 1, shots.join(' '));
    assert.ok(shots.length <= 6, shots.join(' '));
  });

  test('gewinnt jede Partie in endlich vielen Zügen und schießt nie doppelt', () => {
    for (let round = 0; round < 30; round++) {
      const { game, a } = battle({ bot: true, random: randomInt, feld: round % 2 ? 8 : 10 });
      const size = view(game).size;
      // Anna schießt reihum nur auf Wasser bzw. bereits Bekanntes vorbei: sie nimmt freie Felder von hinten
      let guard = 0;
      while (view(game).phase === 'playing') {
        assert.ok(++guard < 400, 'Partie endet nicht');
        if (game.isBotTurn()) {
          assert.equal(game.botStep(), null);
        } else {
          const board = view(game).boards[game.seats[1].id];
          const free = [...board.shots].map((s, i) => (s === '0' ? i : -1)).filter((i) => i >= 0);
          const bot = game.fleetOf(game.seats[1].id).flatMap(cellsOf).map(([x, y]) => y * size + x);
          const water = free.find((i) => !bot.includes(i));
          if (water === undefined) break;
          assert.equal(fire(game, water % size, Math.floor(water / size)), null);
        }
      }
      assert.equal(view(game).phase, 'finished');
      assert.equal(view(game).ranking[0].seatId, game.seats[1].id);
      assert.deepEqual(view(game).boards[a].afloat, []);
    }
  });
});
