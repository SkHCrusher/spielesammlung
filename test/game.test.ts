import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { MAX_SEATS, WuerfelGame } from '../src/games/wuerfel/game.js';
import { CATEGORIES } from '../src/games/wuerfel/scoring.js';
import { scriptedDice } from './helpers.js';

const ONLINE = new Set(['dev-a', 'dev-b']);

function startedGame(dice = scriptedDice(), names = ['Anna', 'Ben']) {
  const game = new WuerfelGame(dice);
  names.forEach((name, i) => assert.equal(game.addSeat(i % 2 === 0 ? 'dev-a' : 'dev-b', name), null));
  assert.equal(game.start(), null);
  return { game, dice };
}

const view = (game: WuerfelGame) => game.view(ONLINE);

describe('Einrichtung', () => {
  test('Personen hinzufügen, auch mehrere pro Gerät', () => {
    const game = new WuerfelGame();
    assert.equal(game.addSeat('dev-a', 'Anna'), null);
    assert.equal(game.addSeat('dev-a', 'Ben'), null);
    assert.equal(game.addSeat('dev-b', 'Carla'), null);
    assert.deepEqual(game.seats.map((s) => [s.name, s.ownerId]), [['Anna', 'dev-a'], ['Ben', 'dev-a'], ['Carla', 'dev-b']]);
    assert.equal(new Set(game.seats.map((s) => s.id)).size, 3, 'eindeutige IDs');
    assert.equal(game.hasHumanSeatOf('dev-b'), true);
    assert.equal(game.hasHumanSeatOf('dev-c'), false);
  });

  test('doppelte Namen werden abgelehnt (ohne Groß/klein)', () => {
    const game = new WuerfelGame();
    game.addSeat('dev-a', 'Anna');
    assert.match(game.addSeat('dev-b', 'ANNA') ?? '', /spielt schon mit/);
  });

  test(`höchstens ${MAX_SEATS} Personen`, () => {
    const game = new WuerfelGame();
    for (let i = 0; i < MAX_SEATS; i++) assert.equal(game.addSeat('dev-a', `P${i}`), null);
    assert.match(game.addSeat('dev-a', 'Zuviel') ?? '', /höchstens/);
  });

  test('umbenennen', () => {
    const game = new WuerfelGame();
    game.addSeat('dev-a', 'Anna');
    game.addSeat('dev-a', 'Ben');
    const [anna] = game.seats;
    assert.equal(game.renameSeat(anna.id, 'Annika'), null);
    assert.equal(game.seats[0].name, 'Annika');
    assert.equal(game.renameSeat(anna.id, 'annika'), null, 'eigener Name in anderer Schreibweise ist ok');
    assert.match(game.renameSeat(anna.id, 'Ben') ?? '', /spielt schon mit/);
    assert.match(game.renameSeat('gibtsnicht', 'X') ?? '', /gibt es nicht/);
  });

  test('entfernen', () => {
    const game = new WuerfelGame();
    game.addSeat('dev-a', 'Anna');
    game.addSeat('dev-b', 'Ben');
    assert.equal(game.removeSeat(game.seats[0].id), null);
    assert.deepEqual(game.seats.map((s) => s.name), ['Ben']);
  });

  test('removeSeatsOf entfernt alle Plätze eines Geräts – nur in der Einrichtung', () => {
    const game = new WuerfelGame();
    game.addSeat('dev-a', 'Anna');
    game.addSeat('dev-a', 'Ben');
    game.addSeat('dev-b', 'Carla');
    game.removeSeatsOf('dev-a');
    assert.deepEqual(game.seats.map((s) => s.name), ['Carla']);

    const { game: running } = startedGame();
    running.removeSeatsOf('dev-a');
    assert.equal(running.seats.length, 2, 'im laufenden Spiel bleiben die Plätze');
  });

  test('Reihenfolge auslosen vertauscht die Plätze', () => {
    const game = new WuerfelGame(scriptedDice()); // liefert immer das Minimum → feste Permutation
    for (const name of ['A', 'B', 'C', 'D']) game.addSeat('dev-a', name);
    assert.equal(game.shuffleSeats(), null);
    assert.deepEqual(game.seats.map((s) => s.name).sort(), ['A', 'B', 'C', 'D']);
    assert.deepEqual(game.seats.map((s) => s.name), ['B', 'C', 'D', 'A']);
  });

  test('jeder Platz hat eine feste Farbe – auch nach dem Auslosen', () => {
    const game = new WuerfelGame(scriptedDice());
    for (const name of ['A', 'B', 'C', 'D']) game.addSeat('dev-a', name);
    game.addBot('dev-a');
    const colorOf = () => Object.fromEntries(game.view(ONLINE).seats.map((s) => [s.name, s.color]));
    assert.deepEqual(colorOf(), { A: 0, B: 1, C: 2, D: 3, Robbi: 4 });
    game.shuffleSeats();
    assert.notEqual(game.seats[0].name, 'A');
    assert.deepEqual(colorOf(), { A: 0, B: 1, C: 2, D: 3, Robbi: 4 }, 'Farben wandern mit');
    // Freie Farbe wird wiederverwendet, keine doppelt
    game.removeSeat(game.seats.find((s) => s.name === 'B')!.id);
    game.addSeat('dev-b', 'E');
    assert.equal(colorOf().E, 1);
    game.addSeat('dev-b', 'F');
    assert.equal(new Set(Object.values(colorOf())).size, 6);
    // Neue Runde: gleiche Farben
    game.start();
    const before = colorOf();
    game.phase = 'finished';
    game.restart();
    assert.deepEqual(colorOf(), before);
  });

  test('starten braucht mindestens eine Person', () => {
    const game = new WuerfelGame();
    assert.match(game.start() ?? '', /mindestens eine/);
    assert.equal(game.phase, 'setup');
  });

  test('nach dem Start ist die Besetzung fest', () => {
    const { game } = startedGame();
    assert.equal(game.phase, 'playing');
    assert.match(game.addSeat('dev-a', 'Neu') ?? '', /läuft bereits/);
    assert.match(game.removeSeat(game.seats[0].id) ?? '', /Während des Spiels/);
    assert.match(game.shuffleSeats() ?? '', /läuft bereits/);
    assert.match(game.start() ?? '', /läuft bereits/);
    assert.match(game.restart() ?? '', /läuft noch/);
  });
});

describe('Würfeln und Halten', () => {
  test('vor dem Start sind keine Spielzüge möglich', () => {
    const game = new WuerfelGame();
    game.addSeat('dev-a', 'Anna');
    assert.match(game.roll() ?? '', /läuft nicht/);
    assert.match(game.toggleHold(0) ?? '', /läuft nicht/);
    assert.match(game.score('chance') ?? '', /läuft nicht/);
    assert.equal(game.canControl('dev-a', ONLINE), false);
  });

  test('Würfe kommen aus der Würfelquelle', () => {
    const { game } = startedGame(scriptedDice(1, 2, 3, 4, 5));
    assert.equal(game.roll(), null);
    const t = view(game).turn!;
    assert.deepEqual(t.dice, [1, 2, 3, 4, 5]);
    assert.equal(t.rollsUsed, 1);
    assert.equal(t.rollsLeft, 2);
  });

  test('gehaltene Würfel behalten ihren Wert', () => {
    const { game } = startedGame(scriptedDice(6, 6, 1, 2, 3, /* 2. Wurf */ 6, 4, 5));
    game.roll();
    assert.equal(game.toggleHold(0), null);
    assert.equal(game.toggleHold(1), null);
    game.roll();
    assert.deepEqual(view(game).turn!.dice, [6, 6, 6, 4, 5]);
    assert.deepEqual(view(game).turn!.held, [true, true, false, false, false]);
  });

  test('Halten lässt sich wieder lösen', () => {
    const { game } = startedGame(scriptedDice(1, 1, 1, 1, 1));
    game.roll();
    game.toggleHold(2);
    game.toggleHold(2);
    assert.deepEqual(view(game).turn!.held, [false, false, false, false, false]);
  });

  test('Halten erst nach dem ersten Wurf und nur gültige Würfel', () => {
    const { game } = startedGame(scriptedDice(1, 1, 1, 1, 1));
    assert.match(game.toggleHold(0) ?? '', /Erst würfeln/);
    game.roll();
    for (const bad of [-1, 5, 1.5, '0', null, undefined]) {
      assert.match(game.toggleHold(bad) ?? '', /Ungültiger Würfel/, `Index ${String(bad)}`);
    }
  });

  test('höchstens drei Würfe, danach kein Halten mehr', () => {
    const { game } = startedGame(scriptedDice(...Array(15).fill(2)));
    for (let i = 0; i < 3; i++) assert.equal(game.roll(), null);
    assert.match(game.roll() ?? '', /Keine Würfe mehr/);
    assert.match(game.toggleHold(0) ?? '', /Keine Würfe mehr/);
    assert.equal(view(game).turn!.rollsLeft, 0);
  });

  test('alle Würfel gehalten → nicht nochmal würfeln', () => {
    const { game } = startedGame(scriptedDice(3, 3, 3, 3, 3));
    game.roll();
    for (let i = 0; i < 5; i++) game.toggleHold(i);
    assert.match(game.roll() ?? '', /Alle Würfel sind gehalten/);
  });

  test('rollSeq zählt jeden Wurf (für die Animation)', () => {
    const { game } = startedGame(scriptedDice(...Array(10).fill(4)));
    const before = view(game).turn!.rollSeq;
    game.roll();
    game.roll();
    assert.equal(view(game).turn!.rollSeq, before + 2);
  });
});

describe('Eintragen', () => {
  test('vor dem ersten Wurf kann nichts eingetragen werden', () => {
    const { game } = startedGame();
    assert.match(game.score('chance') ?? '', /Erst würfeln/);
  });

  test('unbekanntes Feld', () => {
    const { game } = startedGame(scriptedDice(1, 2, 3, 4, 5));
    game.roll();
    assert.match(game.score('kniffel') ?? '', /Unbekanntes Feld/);
    assert.match(game.score(undefined) ?? '', /Unbekanntes Feld/);
  });

  test('Punkte landen im Bogen, nächste Person ist dran, Zug wird zurückgesetzt', () => {
    const { game } = startedGame(scriptedDice(1, 2, 3, 4, 5));
    const [anna, ben] = game.seats;
    game.roll();
    game.toggleHold(0);
    assert.equal(game.score('grosseStrasse'), null);
    const v = view(game);
    assert.equal(v.sheets[anna.id].sheet.grosseStrasse, 40);
    assert.equal(v.sheets[v.seats[0].id].totals.total, 40);
    assert.equal(v.turn!.seatId, ben.id);
    assert.equal(v.turn!.rollsUsed, 0);
    assert.deepEqual(v.turn!.held, [false, false, false, false, false]);
    assert.deepEqual(v.lastAction, { seq: 1, seatId: anna.id, category: 'grosseStrasse', points: 40, joker: false, bonus: 0 });
  });

  test('Streichen: Feld mit 0 Punkten belegen', () => {
    const { game } = startedGame(scriptedDice(1, 2, 3, 4, 6));
    game.roll();
    assert.equal(game.score('fuenferpasch'), null);
    assert.equal(view(game).sheets[game.seats[0].id].sheet.fuenferpasch, 0);
  });

  test('belegtes Feld kann nicht nochmal belegt werden', () => {
    const { game } = startedGame(scriptedDice(1, 2, 3, 4, 6, 2, 2, 2, 2, 3, 1, 1, 1, 1, 1), ['Solo']);
    game.roll();
    game.score('chance');
    game.roll();
    assert.match(game.score('chance') ?? '', /schon belegt/);
  });

  test('Joker im Spielablauf: passendes oberes Feld ist Pflicht', () => {
    const { game } = startedGame(scriptedDice(5, 5, 5, 5, 5, 5, 5, 5, 5, 5), ['Solo']);
    game.roll();
    assert.equal(game.score('fuenferpasch'), null);
    game.roll();
    const t = view(game).turn!;
    assert.equal(t.joker, true);
    assert.deepEqual(t.options, { fuenfer: 25 });
    assert.equal(t.suggestion, 'fuenfer');
    assert.match(game.score('fullHouse') ?? '', /passende obere Feld/);
    assert.equal(game.score('fuenfer'), null);
    assert.equal(view(game).lastAction!.joker, true);
  });

  test('weiterer Fünferpasch: 100 Punkte extra, wenn im Feld schon 50 stehen – auch als Joker in der großen Straße', () => {
    // 1. Fünferpasch (50), 2. Fünfer oben (25 + 100), 3. Joker unten: große Straße (40 + 100)
    const { game } = startedGame(scriptedDice(5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5), ['Solo']);
    const seat = game.seats[0].id;
    game.roll();
    assert.equal(view(game).turn!.extra, false, 'der erste Fünferpasch bringt keinen Bonus');
    assert.equal(game.score('fuenferpasch'), null);
    assert.equal(view(game).lastAction!.bonus, 0);
    assert.equal(view(game).sheets[seat].totals.total, 50);

    game.roll();
    assert.equal(view(game).turn!.extra, true);
    assert.equal(game.score('fuenfer'), null);
    assert.deepEqual(view(game).lastAction, { seq: 2, seatId: seat, category: 'fuenfer', points: 25, joker: true, bonus: 100 });
    assert.equal(view(game).sheets[seat].totals.extra, 100);
    assert.equal(view(game).sheets[seat].totals.total, 50 + 25 + 100);

    game.roll();
    assert.equal(view(game).turn!.options.grosseStrasse, 40, 'Joker: die Straße zählt voll');
    assert.equal(game.score('grosseStrasse'), null);
    const t = view(game).sheets[seat].totals;
    assert.equal(t.extra, 200);
    assert.equal(t.lower, 50 + 40 + 200, 'der Bonus zählt zum unteren Teil');
    assert.equal(t.total, 50 + 25 + 40 + 200);
    assert.equal(view(game).history[2].result!.bonus, 100);
  });

  test('gestrichener Fünferpasch: Joker ja, aber kein 100er-Bonus', () => {
    const { game } = startedGame(scriptedDice(1, 2, 3, 4, 6, 2, 2, 2, 2, 2), ['Solo']);
    const seat = game.seats[0].id;
    game.roll();
    assert.equal(game.score('fuenferpasch'), null);
    game.roll();
    assert.equal(view(game).turn!.joker, true);
    assert.equal(view(game).turn!.extra, false);
    assert.equal(game.score('zweier'), null);
    assert.equal(view(game).lastAction!.bonus, 0);
    assert.equal(view(game).sheets[seat].totals.extra, 0);
    assert.equal(view(game).sheets[seat].totals.total, 10);
  });

  test('Optionen und Tipp erst nach dem Würfeln', () => {
    const { game } = startedGame(scriptedDice(2, 2, 2, 3, 3));
    assert.deepEqual(view(game).turn!.options, {});
    assert.equal(view(game).turn!.suggestion, null);
    game.roll();
    assert.equal(view(game).turn!.options.fullHouse, 25);
    assert.equal(view(game).turn!.suggestion, 'fullHouse');
  });
});

describe('Würfelverlauf', () => {
  test('merkt sich jeden Wurf mit gehaltenen Würfeln und das Ergebnis', () => {
    const { game } = startedGame(scriptedDice(6, 6, 1, 2, 3, 6, 4, 5, 1, 2, 3, 4, 5));
    const [anna, ben] = game.seats;
    assert.deepEqual(view(game).history, []);
    game.roll();
    game.toggleHold(0);
    game.toggleHold(1);
    game.roll();
    let h = view(game).history;
    assert.equal(h.length, 1);
    assert.deepEqual(h[0], {
      seatId: anna.id,
      round: 1,
      rolls: [
        { dice: [6, 6, 1, 2, 3], kept: [false, false, false, false, false] },
        { dice: [6, 6, 6, 4, 5], kept: [true, true, false, false, false] },
      ],
      result: null,
    });
    game.score('sechser');
    game.roll();
    game.score('grosseStrasse');
    h = view(game).history;
    assert.deepEqual(h[0].result, { category: 'sechser', points: 18, joker: false, bonus: 0 });
    assert.deepEqual(h[1], { seatId: ben.id, round: 1, rolls: [{ dice: [1, 2, 3, 4, 5], kept: [false, false, false, false, false] }], result: { category: 'grosseStrasse', points: 40, joker: false, bonus: 0 } });
  });

  test('neue Runde beginnt mit leerem Verlauf', () => {
    const { game } = startedGame(scriptedDice(...Array(13 * 5).fill(2)), ['Solo']);
    while (game.phase === 'playing') {
      game.roll();
      game.score(Object.keys(view(game).turn!.options)[0]);
    }
    assert.equal(view(game).history.length, 13);
    assert.ok(view(game).history.every((t, i) => t.round === i + 1 && t.result !== null));
    game.restart();
    assert.deepEqual(view(game).history, []);
  });
});

describe('Wer darf ziehen?', () => {
  test('nur das Gerät, dem der Platz gehört', () => {
    const { game } = startedGame();
    assert.equal(game.canControl('dev-a', ONLINE), true);
    assert.equal(game.canControl('dev-b', ONLINE), false);
    assert.equal(game.canControl('fremd', ONLINE), false);
  });

  test('ist das Gerät offline, übernimmt niemand – die Partie wartet auf diesen Platz', () => {
    const { game } = startedGame();
    const onlyBen = new Set(['dev-b']);
    assert.equal(game.canControl('dev-b', onlyBen), false);
    assert.deepEqual(game.stalledBy(onlyBen).map((s) => s.name), [game.seats[0].name]);
    assert.deepEqual(game.view(onlyBen).away, [game.seats[0].id]);
    assert.deepEqual(game.stalledBy(ONLINE), []);
    assert.deepEqual(game.view(ONLINE).away, []);
  });

  test('view meldet, ob die Besitzer verbunden sind', () => {
    const { game } = startedGame();
    const v = game.view(new Set(['dev-b']));
    assert.deepEqual(v.seats.map((s) => s.ownerConnected), [false, true]);
  });
});

describe('Spielende', () => {
  /** Spielt das ganze Spiel: jede Person trägt der Reihe nach in das erste freie Feld ein. */
  function playToEnd(game: WuerfelGame) {
    let turns = 0;
    while (game.phase === 'playing') {
      assert.equal(game.roll(), null);
      const [first] = Object.keys(view(game).turn!.options);
      assert.equal(game.score(first), null);
      turns++;
      assert.ok(turns < 200, 'Spiel endet nicht');
    }
    return turns;
  }

  test('nach 13 Runden pro Person ist Schluss', () => {
    const dice = scriptedDice();
    // Anna würfelt immer 6-6-6-6-6, Ben immer 1-2-3-4-6
    for (let i = 0; i < 13; i++) dice.push(6, 6, 6, 6, 6, 1, 2, 3, 4, 6);
    const { game } = startedGame(dice);
    assert.equal(playToEnd(game), 26);
    assert.equal(dice.remaining(), 0);
    const v = view(game);
    assert.equal(v.phase, 'finished');
    assert.equal(v.turn, null);
    for (const seat of v.seats) assert.equal(v.sheets[seat.id].totals.filled, CATEGORIES.length);
    // Rangliste absteigend nach Punkten: Anna 170 + 100 Bonus (ein weiterer Fünferpasch nach dem Eintrag), Ben 62
    assert.deepEqual(v.ranking.map((r) => r.seatId), [game.seats[0].id, game.seats[1].id]);
    assert.deepEqual(v.ranking.map((r) => r.total), [270, 62]);
    assert.equal(v.ranking[0].total, v.sheets[v.seats[0].id].totals.total);
    assert.equal(game.roll(), 'Das Spiel läuft nicht.');
  });

  test('Nochmal spielen: gleiche Personen, leerer Bogen', () => {
    const { game } = startedGame(scriptedDice(...Array(13 * 5).fill(3)), ['Solo']);
    playToEnd(game);
    assert.ok(view(game).sheets[game.seats[0].id].totals.extra > 0, 'lauter Fünferpasche: es gab den 100er-Bonus');
    assert.equal(game.restart(), null);
    assert.equal(game.phase, 'setup');
    assert.deepEqual(game.seats.map((s) => s.name), ['Solo']);
    assert.equal(view(game).lastAction, null);
    assert.equal(game.start(), null);
    assert.equal(view(game).sheets[game.seats[0].id].totals.extra, 0, 'der Bonus beginnt wieder bei null');
    assert.deepEqual(view(game).sheets[game.seats[0].id].sheet, {});
    assert.equal(view(game).turn!.round, 1);
  });

  test('Rundenzähler', () => {
    const { game } = startedGame(scriptedDice(...Array(20).fill(2)), ['Solo']);
    assert.equal(view(game).turn!.round, 1);
    game.roll();
    game.score('zweier');
    assert.equal(view(game).turn!.round, 2);
  });
});
