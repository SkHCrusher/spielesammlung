import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { describe, test } from 'node:test';
import { around, at, codeOf, DECK, worth, deckCodes, fitsAt, FlickenlandGame, features, freeSpots, region, rotate, tileOf, type Board } from '../src/games/flickenland/game.js';

const ONLINE = new Set(['dev-a', 'dev-b']);
const first = () => 0;

/** Startplättchen und Hände (reihum je drei) vorgeben; danach kommen lauter Wiesen-Plättchen. */
function started(tiles: string[], { names = ['Anna'], bots = 0, plaettchen = 8, random = first as (a: number, b: number) => number } = {}) {
  const game = new FlickenlandGame(random);
  names.forEach((name, i) => game.addSeat(i % 2 ? 'dev-b' : 'dev-a', name));
  for (let i = 0; i < bots; i++) game.addBot('dev-a');
  assert.equal(game.setSetting('plaettchen', plaettchen), null);
  game.stackTiles(...tiles, ...Array<string>(60).fill('0000'));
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

  const parts = (code: string) => features(tileOf(code)).map((f) => `${'WBS'[f.kind]}${f.where.join('')}`);

  test('getrennte Städte: Die eine ist fertig, die andere auf demselben Plättchen bleibt offen', () => {
    // Mitte: Stadt oben und Stadt unten, getrennt. Darüber schließt ein Stadtstück die obere ab, unten liegt nichts.
    const board: Board = new Map([[at(0, 0), tileOf('1010S')], [at(0, -1), tileOf('0010')]]);
    const figures = new Map();
    const tile = features(board.get(at(0, 0))!);
    const upper = region(board, figures, at(0, 0), tile.findIndex((f) => f.kind === 1 && f.where.includes(0)));
    const lower = region(board, figures, at(0, 0), tile.findIndex((f) => f.kind === 1 && f.where.includes(2)));
    assert.deepEqual([upper.open, upper.cells.size], [false, 2], 'oben abgeschlossen: zwei Plättchen');
    assert.deepEqual([lower.open, lower.cells.size], [true, 1], 'unten noch offen, gehört nicht dazu');
    // Zum Vergleich das durchgehende Stadtstück: beide Kanten sind eine Stadt
    board.set(at(0, 0), tileOf('1010'));
    const through = region(board, figures, at(0, 0), features(board.get(at(0, 0))!).findIndex((f) => f.kind === 1));
    assert.deepEqual([through.open, through.cells.size], [true, 2]);
    // Auf jede der beiden Städte passt eine eigene Figur
    board.set(at(0, 0), tileOf('1100S'));
    assert.equal(freeSpots(board, figures, at(0, 0)).filter(([, kind]) => kind === 1).length, 2);
  });

  test('Gelände: zwei Wegkanten sind ein Weg, an einer Kreuzung endet jeder Weg', () => {
    assert.deepEqual(parts('0000'), ['W01234567']);
    assert.deepEqual(parts('0202'), ['S13', 'W0127', 'W3456'], 'der Weg läuft durch und trennt die Wiesen');
    assert.deepEqual(parts('2200'), ['S01', 'W034567', 'W12'], 'Bogen: kleine Wiese innen, große außen');
    assert.deepEqual(parts('2000'), ['S0', 'W01234567'], 'ein Weg, der hier endet, trennt die Wiese nicht');
    assert.deepEqual(parts('2220'), ['S0', 'S1', 'S2', 'W0567', 'W12', 'W34'], 'drei Wege, drei Wiesen');
    assert.deepEqual(parts('2222'), ['S0', 'S1', 'S2', 'S3', 'W07', 'W12', 'W34', 'W56']);
  });

  test('Gelände: Burgen hängen durch die Mitte oder über Eck zusammen; Wiesen laufen um Randburgen herum', () => {
    assert.deepEqual(parts('0011'), ['B23', 'W0123'], 'über Eck verbunden');
    assert.deepEqual(parts('1010'), ['B02', 'W23', 'W67'], 'die Burg reicht durch und trennt die Wiesen');
    assert.deepEqual(parts('1000'), ['B0', 'W234567']);
    assert.deepEqual(parts('1212'), ['S13', 'B0', 'B2', 'W27', 'W36'], 'zwei einzelne Burgen, der Weg trennt die Wiesen');
    assert.deepEqual(parts('2112'), ['S03', 'B12', 'W07', 'W16'], 'Wiese innen im Bogen und zwischen Weg und Burg');
    // Getrennte Burgen (S): gegenüber oder über Eck – zwei Burgen, die Wiese dazwischen hängt zusammen
    assert.deepEqual(parts('1010S'), ['B0', 'B2', 'W2367'], 'gegenüber: zwei Burgen, eine Wiese quer durch');
    assert.deepEqual(parts('1100S'), ['B0', 'B1', 'W4567'], 'über Eck: zwei Burgen');
    assert.deepEqual(parts('1110S').filter((p) => p[0] === 'B'), ['B0', 'B1', 'B2'], 'drei getrennte Burgen');
    assert.deepEqual(parts('1111S').filter((p) => p[0] === 'B'), ['B0', 'B1', 'B2', 'B3'], 'vier getrennte Burgen');
    assert.deepEqual(parts('1112S').filter((p) => p[0] !== 'W').sort(), ['B0', 'B1', 'B2', 'S3'], 'drei Burgen und ein Pfad, der in der Mitte endet');
    assert.deepEqual(parts('0011S'), ['B2', 'B3', 'W0123']);
    assert.equal(codeOf(tileOf('1010S')), '10100S');
    assert.equal(codeOf(rotate(tileOf('1100S'), 1)), '01100S');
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
    assert.deepEqual(view(game).options?.[0][0]['1,0'], [[0, 2, [1, 3]], [1, 0, [0, 1, 2, 7]], [2, 0, [3, 4, 5, 6]]], 'Weg, Wiese oben, Wiese unten');
    assert.equal(place(game, 0, 0, '1,0', 0), null);
    assert.deepEqual(view(game).figures, [[1, 0, a, 2, [1, 3]]]);
    assert.equal(view(game).figuresLeft[a], 3);
    assert.deepEqual(view(game).lastMove, { seq: 1, seatId: a, cell: '1,0', figure: true, gains: [] });
    assert.equal(view(game).scores[a], 0, 'offen: noch keine Punkte');
    assert.equal(place(game, 1, 0, '2,0'), null);
    assert.deepEqual(view(game).lastMove?.gains, [{ seatId: a, points: 3, kind: 2 }]);
    assert.equal(view(game).scores[a], 3);
    assert.equal(view(game).figuresLeft[a], 4);
    assert.deepEqual(view(game).figures, []);
  });

  test('Burg: geschlossen 2 Punkte je Plättchen und 2 je Turm; im besetzten Gebiet ist kein Platz', () => {
    const game = started(['0010', '1010T', '1000', '0000']);
    const [a] = game.seats.map((s) => s.id);
    assert.equal(place(game, 0, 0, '0,1', 0), null);
    assert.match(place(game, 1, 0, '0,2', 0) ?? '', /schon eine Figur/);
    assert.equal(tileAt(game, 0, 2), undefined, 'der abgelehnte Zug hat nichts gelegt');
    assert.deepEqual(view(game).options?.[1][0]['0,2'], [[1, 0, [2, 3, 4, 5, 6, 7]]], 'nur die Wiese ist frei');
    assert.equal(place(game, 1, 0, '0,2', 1), null);
    assert.deepEqual(view(game).lastMove?.gains, [{ seatId: a, points: 8, kind: 1 }]);
    assert.equal(view(game).scores[a], 8);
    assert.equal(view(game).figuresLeft[a], 3, 'die Figur auf der Wiese bleibt stehen');
    assert.deepEqual(view(game).figures, [[0, 2, a, 0, [2, 3, 4, 5, 6, 7]]]);
  });

  test('wachsen zwei besetzte Burgen zusammen, bekommen bei Gleichstand beide die Punkte', () => {
    const game = started(['0000', '0100', '0011', '0000', '1000', '0000', '0000'], { names: ['Anna', 'Ben'] });
    const [a, b] = game.seats.map((s) => s.id);
    assert.equal(place(game, 0, 0, '0,-1', 0), null);
    assert.equal(place(game, 0, 0, '1,0', 0), null);
    assert.deepEqual(view(game).options?.[1][0]['1,-1'].map((spot) => spot[1]), [0], 'in die Burg darf niemand mehr');
    assert.equal(place(game, 1, 0, '1,-1'), null);
    assert.deepEqual(view(game).lastMove?.gains, [{ seatId: a, points: 6, kind: 1 }, { seatId: b, points: 6, kind: 1 }]);
    assert.deepEqual(view(game).scores, { [a]: 6, [b]: 6 });
    assert.deepEqual(view(game).figuresLeft, { [a]: 4, [b]: 4 });
    // Einzelwertung zum Nachsehen: erst am Ende, mit Gebiet und Figuren je Person
    assert.deepEqual(view(game).details, []);
    (game as unknown as { finish(): void }).finish();
    const [detail] = view(game).details;
    assert.deepEqual({ ...detail, cells: [...detail.cells].sort() }, { kind: 1, points: 6, winners: [a, b], counts: { [a]: 1, [b]: 1 }, cells: ['0,-1', '1,-1', '1,0'], final: false });
  });

  test('Mehrheit: Stehen in einer Stadt zwei Figuren von Anna und eine von Ben, bekommt nur Anna die Punkte', () => {
    const game = started(['0000'], { names: ['Anna', 'Ben'], plaettchen: 12 });
    const [a, b] = game.seats.map((s) => s.id);
    // Die Hand wird für den Test passend gemacht: gelegt wird immer das erste Plättchen
    const put = (code: string, cell: string, figure?: number) => {
      const seat = game.currentSeat()!;
      (game as unknown as { hands: Map<string, unknown[]> }).hands.get(seat.id)![0] = tileOf(code);
      assert.equal(place(game, 0, 0, cell, figure), null, `${code} auf ${cell}`);
    };
    put('0100', '0,-1', 0); // Anna: Stadt nach rechts, mit Figur
    put('0000', '1,0');
    put('0100', '0,-2', 0); // Anna: zweite Stadt darüber, mit Figur
    put('0000', '2,0');
    put('0000', '-1,0');
    put('0001', '2,-1', 0); // Ben: Stadt nach links, mit Figur
    put('0011', '1,-2'); // verbindet Annas obere Stadt nach unten
    put('0000', '3,0');
    put('1101', '1,-1'); // schließt alles zu einer Stadt aus fünf Plättchen
    assert.deepEqual(view(game).lastMove?.gains, [{ seatId: a, points: 10, kind: 1 }]);
    assert.deepEqual(view(game).scores, { [a]: 10, [b]: 0 });
    assert.deepEqual(view(game).figuresLeft, { [a]: 4, [b]: 4 }, 'alle Figuren kommen zurück');
    // Die Einzelwertung am Ende zeigt, wer wie viele Figuren darin hatte
    (game as unknown as { finish(): void }).finish();
    const [detail] = view(game).details;
    assert.deepEqual([detail.winners, detail.counts, detail.cells.length, detail.final], [[a], { [a]: 2, [b]: 1 }, 5, false]);
  });

  test('getrennte Stadtteile: Liegen beide Teile eines Plättchens in derselben Stadt, zählt jeder Teil', () => {
    // Unten links das geteilte Plättchen (Stadt oben und rechts, getrennt); die drei anderen führen die Stadt im Kreis herum
    const board: Board = new Map([[at(0, 0), tileOf('1100S')], [at(0, -1), tileOf('0110')], [at(1, -1), tileOf('0011')], [at(1, 0), tileOf('1001')]]);
    const r = region(board, new Map(), at(0, 0), features(board.get(at(0, 0))!).findIndex((f) => f.kind === 1));
    assert.deepEqual([r.open, r.cells.size, r.pieces], [false, 4, 5], 'vier Plättchen, fünf Stadtteile');
    assert.equal(worth(r), 10, 'geschlossen: 2 je Teil');
    // Gehören die Teile zu verschiedenen Städten, zählt jede nur ihren eigenen
    board.delete(at(1, -1));
    const open = region(board, new Map(), at(0, 0), features(board.get(at(0, 0))!).findIndex((f) => f.kind === 1 && f.where.includes(0)));
    assert.deepEqual([open.open, open.pieces], [true, 2]);
  });

  test('Kloster: rundum umbaut bringt 9 Punkte', () => {
    const game = started(['0000', '0000K']);
    const [a] = game.seats.map((s) => s.id);
    assert.deepEqual(view(game).options?.[0][0]['1,0'], [[-1, 3, []], [0, 0, [0, 1, 2, 3, 4, 5, 6, 7]]]);
    assert.equal(place(game, 0, 0, '1,0', -1), null);
    for (const cell of ['0,-1', '1,-1', '2,-1', '2,0', '0,1', '1,1']) assert.equal(place(game, 0, 0, cell), null);
    assert.equal(view(game).scores[a], 0);
    assert.equal(place(game, 0, 0, '2,1'), null);
    assert.deepEqual(view(game).lastMove?.gains, [{ seatId: a, points: 9, kind: 3 }]);
    assert.equal(view(game).phase, 'finished');
    assert.deepEqual(view(game).ranking, [{ seatId: a, total: 9 }]);
  });

  test('Schlusswertung zählt der Reihe nach (Pfad vor Ödland) – und die Aufteilung nennt, woher die Punkte kommen', () => {
    const game = started(['0200', '0202']);
    const id = game.seats[0].id;
    // erst die Figur ins Ödland, dann eine auf den Pfad
    assert.equal(place(game, 1, 0, '0,1', 0), null);
    assert.equal(place(game, 0, 0, '1,0', 0), null);
    assert.equal(game.end(), null);
    const v = view(game);
    assert.deepEqual(v.finale.map((g) => g.kind), [2, 0], 'Pfad zuerst, Ödland zuletzt');
    const [road, land] = v.finale.map((g) => g.points);
    assert.equal(road, 2);
    assert.deepEqual(v.parts[id], [land, 0, 2, 0]);
    // Die Figuren sind gewertet und fort – die Ansicht nennt je Posten, welche dafür stand (für das Mitzählen)
    assert.deepEqual(v.figures, []);
    assert.deepEqual(v.finaleFigures.map((list) => list.map(([x, y, seat, kind]) => [x, y, seat, kind])), [[[1, 0, id, 2]], [[0, 1, id, 0]]]);
    // … und wo jede Person zuletzt gelegt hat
    assert.deepEqual(v.lastCells, { [id]: '1,0' });
    game.restart();
    assert.deepEqual([view(game).finaleFigures, view(game).lastCells], [[], { [id]: null }]);
    assert.equal(v.parts[id].reduce((sum, n) => sum + n, 0), v.scores[id]);
    // neue Partie: die Aufteilung beginnt wieder bei null
    assert.equal(game.restart(), null);
    game.stackTiles(...Array<string>(30).fill('0000'));
    assert.equal(game.start(), null);
    assert.deepEqual(view(game).parts[id], [0, 0, 0, 0]);
  });

  test('Schlusswertung: offene Burg 1 je Plättchen und Turm, Kloster 1 + Nachbarn, Wiese ohne fertige Burg nichts', () => {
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
    assert.deepEqual(view(meadow).finale, [{ seatId: meadow.seats[0].id, points: 0, kind: 0 }]);
    assert.deepEqual(view(meadow).ranking, [{ seatId: meadow.seats[0].id, total: 0 }]);
    assert.deepEqual(view(meadow).figures, []);
  });

  test('Wiese: 3 Punkte je fertiger Burg, die an sie grenzt – jede Burg einmal, offene gar nicht', () => {
    const field = (board: Board, x: number, y: number) => {
      const index = features(board.get(at(x, y))!).findIndex((f) => f.kind === 0);
      return region(board, new Map(), at(x, y), index);
    };
    // Burg A: Start (Burg unten) + Plättchen darunter (Burg oben) – fertig
    const board: Board = new Map([[at(0, 0), tileOf('0010')], [at(0, 1), tileOf('1000')]]);
    assert.equal(worth(field(board, 0, 1)), 3);
    // Burg B rechts daneben ist noch offen: zählt nicht
    board.set(at(1, 1), tileOf('0100'));
    assert.equal(field(board, 0, 1).towns, 1);
    assert.equal(worth(field(board, 0, 1)), 3);
    // … und wird fertig: zwei Burgen an derselben Wiese
    board.set(at(2, 1), tileOf('0001'));
    assert.equal(worth(field(board, 0, 1)), 6);
    // Die Wiese wächst um Burg A herum und berührt sie an zwei Plättchen: A zählt trotzdem nur einmal
    board.set(at(1, 0), tileOf('0000'));
    const big = field(board, 0, 1);
    assert.ok(big.cells.has(at(0, 0)) && big.cells.has(at(1, 1)));
    assert.equal(worth(big), 6);
    // Ein Weg trennt: Die Wiese hinter dem Weg grenzt nicht an die Burg
    const cut: Board = new Map([[at(0, 0), tileOf('0010')], [at(0, 1), tileOf('1202')]]);
    const [near, far] = features(cut.get(at(0, 1))!).flatMap((f, i) => (f.kind === 0 ? [region(cut, new Map(), at(0, 1), i)] : []))
      .sort((p, q) => q.towns - p.towns);
    assert.deepEqual([worth(near), worth(far)], [3, 0]);
    // Getrennte Burgen (S): Die Wiese in der Mitte grenzt an beide
    const split: Board = new Map([[at(0, 0), tileOf('1010S')], [at(0, -1), tileOf('0010')], [at(0, 1), tileOf('1000')]]);
    assert.equal(worth(field(split, 0, 0)), 6);
  });

  test('Wiese in der Schlusswertung: Die Figur im Ödland bekommt 3 Punkte für die fertige Stadt daneben', () => {
    const game = started(['0010', '1000']);
    const id = game.seats[0].id;
    assert.equal(place(game, 0, 0, '0,1', 1), null, 'schließt die Stadt (ohne Figur darin), Figur ins Ödland');
    assert.equal(view(game).scores[id], 0);
    assert.equal(game.end(), null);
    assert.deepEqual(view(game).finale, [{ seatId: id, points: 3, kind: 0 }]);
    assert.deepEqual(view(game).ranking, [{ seatId: id, total: 3 }]);
  });

  test('Kreuzung: jeder Weg endet dort und wird einzeln besetzt und gewertet', () => {
    // Start: Weg endet nach rechts. Hand: Kreuzung (Wege oben, rechts, links), Weg-Ende, Wiese
    const game = started(['0200', '2202', '0002', '0000', '0002'], { names: ['Anna', 'Ben'] });
    const [a, b] = game.seats.map((s) => s.id);
    assert.deepEqual(view(game).options?.[0][0]['1,0'].map((spot) => [spot[1], spot[2]]),
      [[2, [0]], [2, [1]], [2, [3]], [0, [0, 7]], [0, [1, 2]], [0, [3, 4, 5, 6]]], 'drei Wege und drei Wiesen');
    assert.equal(place(game, 0, 0, '1,0', 2), null, 'Anna setzt auf den Weg nach links');
    assert.deepEqual(view(game).lastMove?.gains, [{ seatId: a, points: 2, kind: 2 }], 'vom Wegende bis zur Kreuzung');
    assert.equal(view(game).figuresLeft[a], 4);
    // Der Weg nach rechts ist ein anderer Weg: Ben darf ihn besetzen und schließt ihn gleich ab
    assert.equal(place(game, 0, 0, '2,0', 0), null);
    assert.deepEqual(view(game).lastMove?.gains, [{ seatId: b, points: 2, kind: 2 }]);
    assert.deepEqual(view(game).scores, { [a]: 2, [b]: 2 });
  });

  test('Wiesen: beide Seiten eines Weges sind eigene Wiesen – auch über mehrere Plättchen', () => {
    // Start: Weg von links nach rechts. Hand: derselbe Weg weiter, Wiese
    const game = started(['0202', '0202', '0000', '0000', '0000'], { names: ['Anna', 'Ben'] });
    const [a, b] = game.seats.map((s) => s.id);
    assert.equal(place(game, 0, 0, '1,0', 1), null, 'Anna auf die Wiese oberhalb des Weges');
    assert.deepEqual(view(game).figures, [[1, 0, a, 0, [0, 1, 2, 7]]]);
    // unterhalb des Weges ist frei, oberhalb besetzt
    assert.deepEqual(view(game).options?.[0][0]['0,1'], [[0, 0, [0, 1, 2, 3, 4, 5, 6, 7]]]);
    assert.deepEqual(view(game).options?.[0][0]['0,-1'], [], 'die Wiese oben gehört schon Anna');
    assert.equal(place(game, 0, 0, '0,1', 0), null);
    assert.equal(game.end(), null);
    assert.deepEqual(view(game).lastCells, { [a]: '1,0', [b]: '0,1' });
    assert.deepEqual(view(game).finale, [{ seatId: a, points: 0, kind: 0 }, { seatId: b, points: 0, kind: 0 }], 'keine fertige Stadt am Ödland');
    assert.deepEqual(view(game).finaleFigures.map((list) => list.map(([x, y, seat]) => [x, y, seat])), [[[1, 0, a]], [[0, 1, b]]]);
  });

  test('vier Einwohner von Haus aus: sind alle gesetzt, geht keine Figur mehr', () => {
    const game = started(['0000', ...Array(8).fill('2000')]);
    const [a] = game.seats.map((s) => s.id);
    assert.deepEqual([view(game).figuresLeft[a], view(game).figureSlots[a], view(game).figureBase], [4, 4, 4]);
    // Vier Wegenden, die alle von der Landschaft weg zeigen
    for (const [rotation, cell] of [[0, '0,-1'], [1, '1,0'], [2, '0,1'], [3, '-1,0']] as const) assert.equal(place(game, 0, rotation, cell, 0), null);
    assert.deepEqual([view(game).figuresLeft[a], view(game).figureSlots[a]], [0, 4]);
    assert.deepEqual(view(game).options?.[0][0]['-1,-1'], [], 'keine Stelle mehr im Angebot');
    assert.match(place(game, 0, 0, '-1,-1', 0) ?? '', /keine Figur mehr/);
  });

  test('Zuwanderung: jede offene Stadt mit eigener Figur bringt einen Einwohner dazu – höchstens zwei', () => {
    const game = started(['0000', ...Array(8).fill('1000')]);
    const [a] = game.seats.map((s) => s.id);
    const state = () => [view(game).figuresLeft[a], view(game).figureSlots[a]];
    assert.equal(place(game, 0, 0, '0,-1', 0), null);
    assert.deepEqual(state(), [4, 5], 'die Figur in der Stadt kostet nichts aus dem Vorrat');
    assert.equal(place(game, 0, 1, '1,0', 0), null);
    assert.deepEqual(state(), [4, 6]);
    assert.equal(place(game, 0, 2, '0,1', 0), null);
    assert.deepEqual(state(), [3, 6], 'die dritte Stadt bringt niemanden mehr');
  });

  test('Stadt gewertet: der Anspruch verfällt – die zurückkommende Figur zieht fort', () => {
    // Start: Ödland. Stadt nach oben, vier Wegenden, dann der Abschluss der Stadt
    const game = started(['0000', '1000', '2000', '2000', '2000', '2000', '0010', '0000', '0000', '0000']);
    const [a] = game.seats.map((s) => s.id);
    const state = () => [view(game).figuresLeft[a], view(game).figureSlots[a], view(game).figures.length];
    assert.equal(place(game, 0, 0, '0,-1', 0), null);
    assert.equal(place(game, 1, 1, '1,0', 0), null);
    assert.equal(place(game, 2, 2, '0,1', 0), null);
    assert.equal(place(game, 0, 3, '-1,0', 0), null);
    assert.equal(place(game, 1, 0, '-1,-1', 0), null);
    assert.deepEqual(state(), [0, 5, 5], 'fünf Figuren stehen – eine davon dank der Stadt');
    assert.equal(place(game, 2, 0, '0,-2'), null);
    assert.deepEqual(view(game).lastMove?.gains, [{ seatId: a, points: 4, kind: 1 }]);
    assert.deepEqual(state(), [0, 4, 4], 'die Figur aus der Stadt wird nicht wieder frei');
  });

  test('wachsen zwei eigene Städte zusammen, bleibt jede Figur stehen – erst die nächste, die zurückkommt, zieht fort', () => {
    const game = started(['0000', '0100', '1000', '2000', '2000', '2000', '2000', '1011', '2000', '0000', '0000'], { plaettchen: 12 });
    const [a] = game.seats.map((s) => s.id);
    const state = () => [view(game).figuresLeft[a], view(game).figureSlots[a], view(game).figures.length];
    assert.equal(place(game, 0, 0, '0,-1', 0), null);
    assert.equal(place(game, 1, 0, '1,0', 0), null);
    assert.equal(place(game, 2, 2, '0,1', 0), null);
    assert.equal(place(game, 0, 3, '-1,0', 0), null);
    assert.equal(place(game, 1, 0, '-1,-1', 0), null);
    assert.equal(place(game, 2, 1, '1,1', 0), null);
    assert.deepEqual(state(), [0, 6, 6], 'zwei Städte: sechs Figuren');
    // Das Verbindungsstück macht aus zwei Städten eine: nur noch ein Zugewanderter, aber niemand muss gehen
    assert.equal(place(game, 0, 0, '1,-1'), null);
    assert.deepEqual(view(game).lastMove?.gains, []);
    assert.deepEqual(state(), [0, 5, 6]);
    // Der Weg nach unten wird geschlossen: Die Figur kommt zurück – und zieht fort, weil kein Platz mehr für sie da ist
    assert.equal(place(game, 1, 0, '0,2'), null);
    assert.deepEqual(view(game).lastMove?.gains, [{ seatId: a, points: 2, kind: 2 }]);
    assert.deepEqual(state(), [0, 5, 5]);
  });

  test('höchstens sechs Figuren je Person: sind alle gesetzt, geht keine mehr', () => {
    const game = started(['0000', ...Array(10).fill('1000')]);
    const [a] = game.seats.map((s) => s.id);
    // Sechs Stadtstücke, die alle von der Landschaft weg zeigen
    for (const [rotation, cell] of [[0, '0,-1'], [1, '1,0'], [2, '0,1'], [3, '-1,0'], [0, '1,-1'], [0, '-1,-1']] as const) {
      assert.equal(place(game, 0, rotation, cell, 0), null);
    }
    assert.deepEqual([view(game).figuresLeft[a], view(game).figureSlots[a]], [0, 6]);
    assert.deepEqual(view(game).options?.[0][2]['1,1'], [], 'keine Stelle mehr im Angebot');
    assert.match(place(game, 0, 2, '1,1', 0) ?? '', /keine Figur mehr/);
    assert.equal(place(game, 0, 2, '1,1'), null);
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
    assert.match(place(game, 1, 0, '0,1', 11) ?? '', /keine Figur stehen/);
    assert.match(game.move('place', { tile: '1', rotation: 0, cell: '0,1' }) ?? '', /hast du nicht/);
    assert.match(game.move('nehmen', {}) ?? '', /gibt es nicht/);
    // gedreht passt das Plättchen auch rechts: Wiese zeigt nach links
    assert.equal(place(game, 1, 3, '1,0'), null);
    assert.equal(tileAt(game, 1, 0), '11101-');
  });

  test('wiederholter Zug (schlechte Verbindung): mit der alten Zugnummer wird nichts doppelt gelegt', () => {
    const game = started(['0000']);
    const move = (seq: number) => game.move('place', { tile: 0, rotation: 0, cell: '1,0', seq });
    assert.equal(move(0), null);
    assert.equal(view(game).board.length, 2);
    // Dieselbe Nachricht noch einmal – der Server ist schon einen Zug weiter
    assert.equal(move(0), null);
    assert.equal(view(game).board.length, 2, 'nichts doppelt');
    assert.equal(view(game).lastMove?.seq, 1);
    assert.match(move(1) ?? '', /schon belegt/, 'mit der aktuellen Zugnummer gilt der Zug wieder');
  });

  test('neue Partie im selben Raum: der erste Zug zählt wieder (Zugnummer beginnt neu)', () => {
    const game = started(['0000']);
    assert.equal(game.move('place', { tile: 0, rotation: 0, cell: '1,0', seq: 0 }), null);
    assert.equal(game.end(), null);
    assert.equal(game.restart(), null);
    game.stackTiles(...Array<string>(60).fill('0000'));
    assert.equal(game.start(), null);
    assert.equal(view(game).lastMove, null);
    assert.equal(game.move('place', { tile: 0, rotation: 0, cell: '1,0', seq: 0 }), null);
    assert.equal(view(game).board.length, 2, 'das Plättchen liegt');
    assert.equal(view(game).lastMove?.seq, 1);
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
    // Anna stellt gleich eine Figur auf die große Wiese – ohne fertige Stadt bringt sie nichts
    assert.equal(place(game, 0, 0, '1,0', 0), null);
    for (let i = 0; i < 15; i++) {
      const [cell, spots] = Object.entries(view(game).options![0][0])[0];
      assert.deepEqual(spots, [], 'die Wiese ist besetzt');
      assert.equal(place(game, 0, 0, cell), null);
    }
    const v = view(game);
    assert.equal(v.phase, 'finished');
    assert.equal(v.options, null);
    assert.deepEqual(v.ranking, [{ seatId: a, total: 0 }, { seatId: b, total: 0 }]);
    assert.match(place(game, 0, 0, '9,9') ?? '', /läuft nicht/);
    assert.equal(game.restart(), null);
    assert.deepEqual(view(game).board, []);
  });
});

describe('Flickenland: fester Stapel', () => {
  /** Ein Plättchen unabhängig von seiner Drehung: kleinste Drehung der Kanten plus Zusatz. */
  const kind = (code: string) => {
    const edges = code.slice(0, 4);
    const extra = /[TKS]/.exec(code.slice(4))?.[0] ?? '';
    return [0, 1, 2, 3].map((n) => edges.slice(n) + edges.slice(0, n)).sort()[0] + extra;
  };
  const real = (names: string[], plaettchen: number) => {
    const game = new FlickenlandGame(randomInt);
    names.forEach((name) => game.addSeat('dev-a', name));
    game.setSetting('plaettchen', plaettchen);
    assert.equal(game.start(), null);
    return game;
  };
  /** Legt irgendein passendes Plättchen ohne Figur. */
  const anyMove = (game: FlickenlandGame) => {
    const found = view(game).options!.flatMap((tile, t) => tile.flatMap((cells, r) => Object.keys(cells).map((c) => [t, r, c] as const)))[0];
    assert.ok(found, 'wer dran ist, kann immer legen');
    assert.equal(place(game, found[0], found[1], found[2]), null);
  };

  test('die Ansicht nennt, welche Sorten noch im Stapel liegen und wie oft – ohne Reihenfolge', () => {
    const game = real(['Anna', 'Ben'], 24);
    for (let turn = 0; turn < 12; turn++) {
      const v = view(game);
      assert.equal(v.stack.kinds.reduce((sum, [, n]) => sum + n, 0), v.stack.total);
      assert.ok(v.stack.kinds.every(([code, n]) => /^[012]{5}[TKS-]$/.test(code) && n >= 1), JSON.stringify(v.stack.kinds));
      assert.equal(new Set(v.stack.kinds.map(([code]) => kind(code.slice(0, 4) + code[5].replace('-', '')))).size, v.stack.kinds.length, 'keine Sorte doppelt');
      // In der Reihenfolge des Satzes – daraus lässt sich nicht ablesen, was als Nächstes kommt
      const order = DECK.map(([code]) => kind(code));
      const seen = v.stack.kinds.map(([code]) => order.indexOf(kind(code.slice(0, 4) + code[5].replace('-', ''))));
      assert.deepEqual(seen, [...seen].sort((a, b) => a - b));
      assert.equal(v.stack.kinds.filter(([code]) => code[5] === 'K').reduce((sum, [, n]) => sum + n, 0), v.stack.ruin);
      if (v.phase !== 'playing') break;
      anyMove(game);
    }
  });

  test('der Satz hat 72 Plättchen, jedes ist gültig', () => {
    assert.equal(deckCodes().length, 77);
    assert.equal(deckCodes().includes('0000'), false, 'kein Plättchen nur mit Ödland');
    // viele Pfade und kleine Stadtstücke, große Stadtstücke (drei und mehr Stadtkanten) sind selten
    const count = (test: (code: string) => boolean) => deckCodes().filter(test).length;
    const town = (code: string) => [...code.slice(0, 4)].filter((e) => e === '1').length;
    const paths = count((code) => code.includes('2'));
    assert.ok(paths >= 47 && paths <= 50, 'Pfade auf knapp zwei Dritteln der Plättchen');
    assert.ok(count((code) => town(code) === 1) >= 22, 'kleine Stadtstücke');
    assert.ok(count((code) => town(code) >= 3 && !code.endsWith('S')) <= 7, 'große Stadtstücke');
    assert.deepEqual(DECK.filter(([code]) => code.endsWith('S')).map(([code]) => town(code)).sort(), [2, 2, 3, 3, 4], 'getrennte Städte: zwei, drei und vier');
    assert.equal(new Set(DECK.map(([code]) => kind(code))).size, DECK.length, 'keine Sorte doppelt aufgeführt');
    for (const [code, count] of DECK) {
      assert.match(code, /^[012]{4}[TKS]?$/);
      if (code.endsWith('S')) assert.equal(features(tileOf(code)).filter((f) => f.kind === 1).length, town(code), `${code}: jede Stadtkante ist eine eigene Stadt`);
      assert.ok(count > 0);
      if (code.endsWith('T')) assert.equal(tileOf(code).center, 1, `${code}: ein Uhrturm steht mitten in der Stadt`);
    }
  });

  test('gespielt wird nur mit Plättchen aus dem Satz – keine Sorte öfter, als es sie gibt', () => {
    const allowed = new Map(DECK.map(([code, count]) => [kind(code), count]));
    for (let round = 0; round < 10; round++) {
      const game = real(['Anna', 'Ben'], 24);
      const v = view(game);
      assert.equal(v.stack.total, 1 + 2 * 24 - 1 - 2 * 3, 'Start und Hände sind schon gezogen');
      while (view(game).phase === 'playing') anyMove(game);
      const used = new Map<string, number>();
      for (const [, , code] of view(game).board) used.set(kind(code), (used.get(kind(code)) ?? 0) + 1);
      for (const [code, count] of used) assert.ok(count <= (allowed.get(code) ?? 0), `${code}: ${count}× gelegt, im Satz ${allowed.get(code) ?? 0}×`);
    }
  });

  test('der Stapel zählt herunter; ist er leer, wird die Hand kleiner – am Ende ist alles gelegt', () => {
    const game = real(['Anna'], 8);
    const total = () => view(game).board.length + view(game).hands[game.seats[0].id].length + view(game).stack.total;
    assert.deepEqual([view(game).stack.total, view(game).hands[game.seats[0].id].length], [5, 3]);
    const sizes: number[][] = [];
    while (view(game).phase === 'playing') {
      assert.equal(total(), 9, 'kein Plättchen kommt dazu oder geht verloren');
      const turns = view(game).turnsLeft[game.seats[0].id];
      anyMove(game);
      if (view(game).turnsLeft[game.seats[0].id] === turns - 1) sizes.push([view(game).stack.total, view(game).hands[game.seats[0].id].length]);
    }
    assert.deepEqual(sizes.slice(-4), [[0, 3], [0, 2], [0, 1], [0, 0]]);
    const parts = view(game).stack;
    assert.deepEqual([parts.town, parts.path, parts.ruin], [0, 0, 0]);
  });

  test('der Stapel verrät, was noch kommt: Plättchen mit Stadt, Pfad und Ruine', () => {
    const game = real(['Anna', 'Ben', 'Carla'], 24);
    const { total, town, path, ruin } = view(game).stack;
    assert.equal(total, 1 + 3 * 24 - 1 - 3 * 3);
    assert.ok(town > 0 && town < total && path > 0 && path < total && ruin <= 6, JSON.stringify(view(game).stack));
  });

  test('viele Personen, lange Partie: ein zweiter und dritter Satz kommen dazu', () => {
    const game = real(['A', 'B', 'C', 'D', 'E', 'F'], 24);
    assert.equal(view(game).stack.total, 1 + 6 * 24 - 1 - 6 * 3);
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
    assert.equal(view(game).figuresLeft[bot], 4);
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
        for (const seat of game.seats) {
          const placed = v.figures.filter((figure) => figure[2] === seat.id).length;
          const slots = v.figureSlots[seat.id];
          assert.ok(slots >= 4 && slots <= 6 && placed <= 6, `${placed} gesetzt bei ${slots} Plätzen`);
          assert.equal(v.figuresLeft[seat.id], Math.max(0, slots - placed));
        }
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
      assert.deepEqual(Object.values(v.figuresLeft), [4, 4, 4]);
      assert.ok(v.ranking.some((r) => r.total > 0));
    }
  });
});
