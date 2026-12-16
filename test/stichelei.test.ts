import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { describe, test } from 'node:test';
import {
  allowedBids, botBid, botTrump, botCard, cardsInRound, fullDeck, isCard, leadSuit, playable, roundsFor, rankOf, roundPoints, SticheleiGame, suitOf, trickWinner, type Card,
} from '../src/games/stichelei/game.js';
import { chooseBid, chooseCard, type BotTable } from '../src/games/stichelei/bot.js';

const ONLINE = new Set(['dev-a', 'dev-b', 'dev-c']);
const first = () => 0;

/** Anna, Ben und Cleo an je einem Gerät; `deck` liegt beim ersten Austeilen oben. */
function table({ runden = 5, sonder = 0, ansage = 0, komet = 0, deck = [] as Card[], random = first as (min: number, max: number) => number } = {}) {
  const game = new SticheleiGame(random);
  game.addSeat('dev-a', 'Anna');
  game.addSeat('dev-b', 'Ben');
  game.addSeat('dev-c', 'Cleo');
  assert.equal(game.setSetting('runden', runden), null);
  assert.equal(game.setSetting('sonder', sonder), null);
  assert.equal(game.setSetting('ansage', ansage), null);
  assert.equal(game.setSetting('komet', komet), null);
  game.stackDeck(...deck);
  assert.equal(game.start(), null);
  const [a, b, c] = game.seats.map((s) => s.id);
  return { game, a, b, c };
}
const view = (game: SticheleiGame, viewer?: string) => game.view(ONLINE, viewer);
const bid = (game: SticheleiGame, value: unknown) => game.move('bid', { value });
const play = (game: SticheleiGame, card: unknown) => game.move('play', { card });

describe('Stichelei: Karten und Stiche', () => {
  test('52 Karten: vier Farben mit 1 bis 13', () => {
    const deck = fullDeck();
    assert.equal(deck.length, 52);
    assert.equal(new Set(deck).size, 52);
    assert.equal(suitOf('c12'), 'c');
    assert.equal(rankOf('c12'), 12);
  });

  test('Farbe bedienen, wenn möglich – sonst ist alles erlaubt', () => {
    const hand = ['a3', 'a9', 'b5', 'c13'];
    assert.deepEqual(playable(hand, []), hand);
    assert.deepEqual(playable(hand, [{ card: 'a1' }]), ['a3', 'a9']);
    assert.deepEqual(playable(hand, [{ card: 'd1' }]), hand);
  });

  test('höchster Trumpf sticht, sonst die höchste Karte der angespielten Farbe', () => {
    const trick = [{ seatId: '1', card: 'a5' }, { seatId: '2', card: 'a11' }, { seatId: '3', card: 'b13' }];
    assert.equal(trickWinner(trick, null).seatId, '2', 'fremde Farbe sticht nicht');
    assert.equal(trickWinner(trick, 'b').seatId, '3', 'Trumpf sticht');
    assert.equal(trickWinner([...trick, { seatId: '4', card: 'b2' }], 'b').seatId, '3', 'höherer Trumpf');
    assert.equal(trickWinner(trick, 'd').seatId, '2');
  });

  test('Punkte: genau getroffen 20 + 10 je Stich, sonst 10 Abzug je Stich daneben', () => {
    assert.equal(roundPoints(0, 0), 20);
    assert.equal(roundPoints(3, 3), 50);
    assert.equal(roundPoints(2, 0), -20);
    assert.equal(roundPoints(1, 4), -30);
  });

  test('jede Runde eine Karte mehr – höchstens so viele, wie der Stapel für alle hergibt', () => {
    assert.equal(cardsInRound(1, 4), 1);
    assert.equal(cardsInRound(10, 4), 10);
    assert.equal(cardsInRound(10, 6), 8);
  });
});

describe('Stichelei: Ablauf', () => {
  test('drei bis sechs spielen mit', () => {
    const game = new SticheleiGame(first);
    game.addSeat('dev-a', 'Anna');
    game.addSeat('dev-b', 'Ben');
    assert.match(game.start() ?? '', /mindestens 3/);
    for (const n of ['C', 'D', 'E', 'F']) assert.equal(game.addSeat('dev-a', n), null);
    assert.match(game.addSeat('dev-a', 'G') ?? '', /höchstens 6/);
  });

  test('erste Runde: eine Karte, Trumpf aufgedeckt, links vom Geber sagt zuerst an', () => {
    const { game, a, b, c } = table({ deck: ['a5', 'a9', 'b2', 'c7'] });
    const v = view(game, 'dev-a');
    assert.equal(v.stage, 'bid');
    assert.equal(v.round, 1);
    assert.equal(v.cards, 1);
    assert.equal(v.trump, 'c7');
    assert.equal(v.dealerSeatId, c, 'die letzte Person gibt zuerst');
    assert.equal(v.currentSeatId, a);
    assert.deepEqual(v.hands[a], { count: 1, cards: ['a5'] });
    assert.deepEqual(v.hands[b], { count: 1, cards: null }, 'fremde Karten bleiben verdeckt');
    assert.deepEqual(view(game, 'dev-b').hands[b].cards, ['a9']);
    assert.deepEqual(view(game).hands[a].cards, null, 'ohne Gerät sieht man keine Hand');
  });

  test('Ansage: reihum eine Zahl von 0 bis zur Kartenzahl; danach spielt links vom Geber aus', () => {
    const { game, a, b } = table({ deck: ['a5', 'a9', 'b2', 'c7'] });
    assert.match(play(game, 'a5') ?? '', /Erst wird angesagt/);
    for (const bad of [-1, 2, 0.5, '1', null]) assert.match(bid(game, bad) ?? '', /0 bis 1/);
    assert.equal(bid(game, 1), null);
    assert.equal(view(game).currentSeatId, b);
    assert.equal(bid(game, 1), null);
    assert.equal(view(game).stage, 'bid');
    assert.equal(bid(game, 0), null);
    const v = view(game);
    assert.equal(v.stage, 'play');
    assert.equal(v.currentSeatId, a);
    assert.deepEqual(Object.values(v.bids), [1, 1, 0]);
    assert.match(bid(game, 0) ?? '', /vor dem Ausspielen/);
  });

  test('Stich: bedienen ist Pflicht, der Stich geht an die höchste Karte, danach wird gewertet', () => {
    const { game, a, b, c } = table({ deck: ['a5', 'a9', 'b2', 'c7'] });
    bid(game, 1); bid(game, 1); bid(game, 0);
    assert.deepEqual(view(game, 'dev-a').playable, ['a5']);
    assert.deepEqual(view(game, 'dev-b').playable, [], 'nur wer dran ist, bekommt die spielbaren Karten');
    assert.match(play(game, 'a9') ?? '', /hast du nicht/);
    assert.match(play(game, 'x1') ?? '', /hast du nicht/);
    assert.equal(play(game, 'a5'), null);
    assert.equal(view(game).trick.length, 1);
    assert.equal(play(game, 'a9'), null);
    assert.equal(play(game, 'b2'), null);
    const v = view(game);
    assert.equal(v.stage, 'scored');
    assert.equal(v.currentSeatId, null);
    assert.deepEqual(v.trick, []);
    assert.equal(v.lastTrick?.winnerSeatId, b);
    assert.deepEqual(v.lastTrick?.plays.map((p) => p.card), ['a5', 'a9', 'b2']);
    assert.deepEqual(v.history[0].results[a], { bid: 1, won: 0, points: -10 });
    assert.deepEqual(v.history[0].results[b], { bid: 1, won: 1, points: 30 });
    assert.deepEqual(v.history[0].results[c], { bid: 0, won: 0, points: 20 });
    assert.deepEqual(v.scores, { [a]: -10, [b]: 30, [c]: 20 });
  });

  test('wer bedienen kann, darf nicht abwerfen oder trumpfen; wer sticht, spielt aus', () => {
    // Runde 2: Anna a5 b3, Ben a9 c2, Cleo b8 c4; Trumpf c
    const { game, a, c } = table({ deck: ['d1', 'd2', 'd3', 'd4'] });
    bid(game, 0); bid(game, 0); bid(game, 0);
    play(game, 'd1'); play(game, 'd2'); play(game, 'd3');
    // ausgeteilt wird reihum ab links vom (neuen) Geber Anna: Ben, Cleo, Anna
    game.stackDeck('a9', 'b8', 'a5', 'c2', 'c4', 'b3', 'c9');
    assert.equal(game.move('next', { seatId: a }), null);
    let v = view(game, 'dev-b');
    assert.equal(v.round, 2);
    assert.equal(v.trump, 'c9');
    assert.equal(v.dealerSeatId, a, 'der Geber wandert weiter');
    assert.equal(v.currentSeatId, game.seats[1].id, 'links vom Geber beginnt');
    // Ansage reihum: Ben, Cleo, Anna
    bid(game, 1); bid(game, 1); bid(game, 0);
    assert.deepEqual(view(game, 'dev-b').hands[game.seats[1].id].cards, ['a9', 'c2']);
    assert.equal(play(game, 'a9'), null); // Ben spielt a9 aus
    // Cleo hat kein a: darf trumpfen
    assert.deepEqual(view(game, 'dev-c').playable, ['b8', 'c4']);
    assert.equal(play(game, 'c4'), null);
    // Anna muss a bedienen
    assert.match(play(game, 'b3') ?? '', /bedienen/);
    assert.equal(play(game, 'a5'), null);
    v = view(game);
    assert.equal(v.lastTrick?.winnerSeatId, c, 'der Trumpf sticht');
    assert.equal(v.currentSeatId, c, 'wer sticht, spielt aus');
    assert.equal(v.tricks[c], 1);
    assert.equal(v.stage, 'play');
  });

  test('zwischen den Runden bestätigt irgendein Mensch am Tisch – kein Computer, niemand Fremdes', () => {
    const game = new SticheleiGame(first);
    game.addSeat('dev-a', 'Anna');
    game.addBot('dev-a');
    game.addBot('dev-a');
    game.setSetting('runden', 5);
    game.setSetting('sonder', 0);
    game.start();
    const [a, bot] = game.seats.map((s) => s.id);
    bid(game, 0);
    while (game.isBotTurn()) assert.equal(game.botStep(), null);
    play(game, view(game, 'dev-a').hands[a].cards![0]);
    while (game.isBotTurn()) assert.equal(game.botStep(), null);
    assert.equal(view(game).stage, 'scored');
    assert.equal(game.isBotTurn(), false);
    const online = new Set(['dev-a']);
    assert.equal(game.canControl('dev-a', online, { type: 'next', seatId: bot }), false);
    assert.equal(game.canControl('dev-x', online, { type: 'next', seatId: a }), false);
    assert.equal(game.canControl('dev-a', online, { type: 'next', seatId: a }), true);
    assert.match(play(game, 'a1') ?? '', /Erst wird angesagt|läuft/);
    assert.equal(game.move('next', { seatId: a }), null);
    assert.equal(view(game).round, 2);
    assert.match(game.move('next', { seatId: a }) ?? '', /läuft noch/);
  });

  test('nach der letzten Runde ist Schluss: Rangliste nach Punkten', () => {
    const { game, a, b, c } = table({ runden: 5 });
    for (let round = 1; round <= 5; round++) {
      for (let i = 0; i < 3; i++) assert.equal(bid(game, 0), null);
      while (view(game).stage === 'play') {
        const seat = game.seats.find((s) => s.id === view(game).currentSeatId)!;
        assert.equal(play(game, view(game, seat.ownerId).playable[0]), null);
      }
      if (round < 5) assert.equal(game.move('next', { seatId: a }), null);
    }
    const v = view(game);
    assert.equal(v.phase, 'finished');
    assert.equal(v.history.length, 5);
    assert.equal(v.ranking.length, 3);
    assert.ok(v.ranking[0].total >= v.ranking[1].total && v.ranking[1].total >= v.ranking[2].total);
    for (const id of [a, b, c]) {
      assert.equal(v.scores[id], v.history.reduce((sum, r) => sum + r.results[id].points, 0));
      assert.equal(v.history.every((r) => Object.values(r.results).reduce((sum, x) => sum + x.won, 0) === r.cards), true);
    }
    assert.equal(game.restart(), null);
    assert.equal(game.start(), null);
    assert.equal(view(game).round, 1);
    assert.deepEqual(Object.values(view(game).scores), [0, 0, 0]);
  });

  test('vorzeitig beenden wertet den Stand der abgeschlossenen Runden', () => {
    const { game } = table();
    bid(game, 0);
    assert.equal(game.end(), null);
    assert.equal(view(game).phase, 'finished');
    assert.equal(view(game).ranking.length, 3);
  });

  test('unsinnige Züge bringen nichts durcheinander', () => {
    const { game } = table();
    for (const type of [null, 7, '__proto__', 'constructor', 'deal']) assert.match(game.move(type, {}) ?? '', /Unbekannt/);
    assert.match(game.move('next', {}) ?? '', /läuft noch/);
    assert.equal(view(game).stage, 'bid');
  });
});

describe('Stichelei: Regel für die Ansagen', () => {
  test('nur wer zuletzt ansagt, ist eingeschränkt', () => {
    assert.deepEqual(allowedBids(3, [1, 1], 4, 1), [0, 1, 2, 3], 'noch nicht die letzte Ansage');
    assert.deepEqual(allowedBids(3, [1, 1, 0], 4, 0), [0, 1, 2, 3], 'frei');
    assert.deepEqual(allowedBids(3, [1, 1, 0], 4, 1), [0, 2, 3], 'dürfen nicht aufgehen: 1 ist gesperrt');
    assert.deepEqual(allowedBids(3, [2, 2, 1], 4, 1), [0, 1, 2, 3], 'schon zu viel angesagt: nichts gesperrt');
    assert.deepEqual(allowedBids(3, [1, 1, 0], 4, 2), [1], 'müssen aufgehen: nur der Rest');
    assert.deepEqual(allowedBids(3, [2, 2, 1], 4, 2), [0], 'schon zu viel angesagt: nur die 0');
  });

  test('dürfen nicht aufgehen: die letzte Person kann die passende Zahl nicht ansagen', () => {
    const { game } = table({ ansage: 1, deck: ['a5', 'a9', 'b2', 'c7'] });
    assert.equal(view(game).bidRule, 1);
    assert.deepEqual(view(game).bidOptions, [0, 1]);
    bid(game, 1); bid(game, 0);
    assert.deepEqual(view(game).bidOptions, [1], 'mit 0 ginge es auf');
    assert.match(bid(game, 0) ?? '', /dürfen nicht aufgehen/);
    assert.equal(view(game).stage, 'bid');
    assert.equal(bid(game, 1), null);
    assert.equal(view(game).stage, 'play');
    assert.deepEqual(view(game).bidOptions, []);
  });

  test('müssen aufgehen: für die letzte Person bleibt genau der Rest', () => {
    const { game } = table({ ansage: 2, deck: ['a5', 'a9', 'b2', 'c7'] });
    bid(game, 0); bid(game, 0);
    assert.deepEqual(view(game).bidOptions, [1]);
    assert.match(bid(game, 0) ?? '', /müssen aufgehen – für dich bleibt 1/);
    assert.equal(bid(game, 1), null);
  });

  test('der Computer hält sich an die Regel', () => {
    for (const ansage of [1, 2]) {
      for (let run = 0; run < 30; run++) {
        const game = new SticheleiGame(randomInt);
        game.addSeat('dev-a', 'Anna');
        for (let i = 0; i < 3; i++) game.addBot('dev-a');
        game.setSetting('runden', 5);
        game.setSetting('ansage', ansage);
        game.start();
        const a = game.seats[0].id;
        for (let guard = 0; guard < 2000 && game.phase === 'playing'; guard++) {
          const v = game.view(new Set(['dev-a']), 'dev-a');
          if (v.stage === 'scored') assert.equal(game.move('next', { seatId: a }), null);
          else if (game.isBotTurn()) assert.equal(game.botStep(), null);
          else if (v.stage === 'trump') assert.equal(game.move('trump', { suit: 'a' }), null);
          else if (v.stage === 'bid') assert.equal(bid(game, v.bidOptions[0]), null);
          else assert.equal(play(game, v.playable[0]), null);
        }
        for (const round of game.view(new Set()).history) {
          const sum = Object.values(round.results).reduce((n, r) => n + r.bid, 0);
          if (ansage === 1) assert.notEqual(sum, round.cards);
          else assert.ok(sum >= round.cards, 'geht auf – oder es war schon vorher zu viel angesagt');
        }
      }
    }
  });
});

describe('Stichelei: Rundenzahl', () => {
  test('ganzer Stapel: je mehr am Tisch sitzen, desto weniger Runden', () => {
    assert.deepEqual([3, 4, 5, 6].map((n) => roundsFor(0, n)), [17, 13, 10, 8]);
    assert.deepEqual([3, 4, 5, 6].map((n) => roundsFor(0, n, true)), [20, 15, 12, 10]);
    assert.equal(roundsFor(8, 4), 8);
    assert.equal(roundsFor(5, 6, true), 5);
  });

  test('Vorgabe ist der ganze Stapel; in der letzten Runde sind alle Karten verteilt und es gibt keinen Trumpf', () => {
    const game = new SticheleiGame(randomInt);
    game.addSeat('dev-a', 'Anna');
    for (let i = 0; i < 3; i++) game.addBot('dev-a');
    game.setSetting('sonder', 0);
    assert.equal(game.view(new Set(['dev-a']), 'dev-a').rounds, 13, 'schon in der Lobby');
    assert.equal(game.start(), null);
    const a = game.seats[0].id;
    let last = game.view(new Set(['dev-a']), 'dev-a');
    for (let guard = 0; guard < 5000 && game.phase === 'playing'; guard++) {
      const v = game.view(new Set(['dev-a']), 'dev-a');
      if (v.round === 13 && v.stage === 'bid') last = v;
      if (v.stage === 'scored') assert.equal(game.move('next', { seatId: a }), null);
      else if (game.isBotTurn()) assert.equal(game.botStep(), null);
      else if (v.stage === 'bid') assert.equal(bid(game, 0), null);
      else assert.equal(play(game, v.playable[0]), null);
    }
    assert.equal(last.rounds, 13);
    assert.equal(last.cards, 13);
    assert.equal(last.trump, null, 'keine Karte mehr zum Aufdecken');
    assert.deepEqual(last.turned, []);
    assert.equal(game.view(new Set(['dev-a'])).history.length, 13);
  });
});

describe('Stichelei: Komet und Nebel', () => {
  test('mit Sonderkarten 60 Karten: je vier Kometen und vier Nebel', () => {
    const deck = fullDeck(true);
    assert.equal(deck.length, 60);
    assert.equal(new Set(deck).size, 60);
    assert.deepEqual(deck.slice(52), ['k1', 'k2', 'k3', 'k4', 'n1', 'n2', 'n3', 'n4']);
    for (const card of deck) assert.equal(isCard(card), true, card);
    for (const bad of ['k0', 'k5', 'n5', 'a14', 'e1', 'k', '', 'a01']) assert.equal(isCard(bad), false, bad);
    assert.equal(cardsInRound(10, 6, true), 10);
    assert.equal(cardsInRound(11, 6, true), 10);
  });

  test('der Komet sticht immer – auch über Trumpf; von mehreren der zuerst gelegte', () => {
    const trick = [{ seatId: '1', card: 'a13' }, { seatId: '2', card: 'b13' }, { seatId: '3', card: 'k2' }, { seatId: '4', card: 'k1' }];
    assert.equal(trickWinner(trick, 'b').seatId, '3');
    assert.equal(trickWinner([{ seatId: '1', card: 'k3' }, { seatId: '2', card: 'b13' }], 'b').seatId, '1');
  });

  test('der Nebel sticht nie; liegen nur Nebel, gewinnt der zuerst gelegte', () => {
    assert.equal(trickWinner([{ seatId: '1', card: 'n1' }, { seatId: '2', card: 'a1' }, { seatId: '3', card: 'c9' }], null).seatId, '2',
      'nach dem Nebel bestimmt die erste Farbkarte die Farbe');
    assert.equal(trickWinner([{ seatId: '1', card: 'a2' }, { seatId: '2', card: 'n1' }, { seatId: '3', card: 'n2' }], 'd').seatId, '1');
    assert.equal(trickWinner([{ seatId: '1', card: 'n2' }, { seatId: '2', card: 'n1' }, { seatId: '3', card: 'n3' }], 'd').seatId, '1');
    assert.equal(trickWinner([{ seatId: '1', card: 'n2' }, { seatId: '2', card: 'k1' }], 'd').seatId, '2');
  });

  test('bedienen: Sonderkarten gehen immer; nach einem Kometen legen alle frei', () => {
    const hand = ['a3', 'b5', 'k1', 'n1'];
    assert.deepEqual(playable(hand, [{ card: 'a9' }]), ['a3', 'k1', 'n1'], 'Farbe oder Sonderkarte');
    assert.deepEqual(playable(hand, [{ card: 'd9' }]), hand, 'Farbe nicht da: alles');
    assert.deepEqual(playable(hand, [{ card: 'n2' }]), hand, 'nur ein Nebel liegt: noch keine Farbe');
    assert.deepEqual(playable(hand, [{ card: 'n2' }, { card: 'a9' }]), ['a3', 'k1', 'n1'], 'die erste Farbkarte zählt');
    assert.deepEqual(playable(hand, [{ card: 'k2' }, { card: 'a9' }]), hand, 'Komet vorn: frei');
    assert.deepEqual(playable(hand, [{ card: 'a9' }, { card: 'k2' }]), ['a3', 'k1', 'n1'], 'Komet später: Farbe gilt weiter');
    assert.equal(leadSuit([{ card: 'n1' }, { card: 'c4' }, { card: 'a1' }]), 'c');
    assert.equal(leadSuit([{ card: 'k1' }, { card: 'c4' }]), null);
  });

  test('Trumpf aufdecken: Ein Nebel heißt ohne Trumpf – es wird keine weitere Karte aufgedeckt', () => {
    const fog = table({ sonder: 1, deck: ['a5', 'a9', 'b2', 'n1', 'n2', 'c7'] });
    assert.equal(view(fog.game).trump, null);
    assert.equal(view(fog.game).trumpSuit, null);
    assert.equal(view(fog.game).stage, 'bid', 'niemand wählt eine Farbe – das gibt es nur beim Kometen');
    assert.deepEqual(view(fog.game).turned, ['n1'], 'der Nebel bleibt zu sehen');
    assert.equal(view(fog.game).specials, true);
    const comet = table({ sonder: 1, deck: ['a5', 'a9', 'b2', 'k1'] });
    assert.equal(view(comet.game).trump, null);
    assert.deepEqual(view(comet.game).turned, ['k1'], 'auch der Komet, der den Trumpf verhindert');
    assert.deepEqual(view(table({ deck: ['a5', 'a9', 'b2', 'c7'] }).game).turned, ['c7']);
    assert.equal(view(table().game).specials, false);
  });

  test('im Spiel: Komet nimmt den Stich trotz Trumpf, Nebel darf trotz passender Farbe gelegt werden', () => {
    const { game, a, b } = table({ sonder: 1, deck: ['d1', 'd2', 'd3', 'd4'] });
    bid(game, 0); bid(game, 0); bid(game, 0);
    play(game, 'd1'); play(game, 'd2'); play(game, 'd3');
    // Runde 2, Anna gibt: Ben a9 + n1, Cleo c4 + a2, Anna k1 + a5; Trumpf Stern
    game.stackDeck('a9', 'c4', 'k1', 'n1', 'a2', 'a5', 'c9');
    assert.equal(game.move('next', { seatId: a }), null);
    bid(game, 0); bid(game, 0); bid(game, 1);
    assert.deepEqual(view(game, 'dev-a').hands[a].cards, ['a5', 'k1'], 'Sonderkarten stehen hinten');
    assert.equal(play(game, 'a9'), null); // Ben
    assert.match(play(game, 'c4') ?? '', /bedienen/, 'Cleo hat Sonne und muss bedienen');
    assert.equal(play(game, 'a2'), null);
    assert.deepEqual(view(game, 'dev-a').playable, ['a5', 'k1']);
    assert.equal(play(game, 'k1'), null); // Anna
    assert.equal(view(game).lastTrick?.winnerSeatId, a);
    // Anna spielt aus; Ben legt den Nebel, obwohl er nichts bedienen müsste – und Cleo sticht mit Trumpf
    assert.equal(play(game, 'a5'), null);
    assert.equal(play(game, 'n1'), null);
    assert.equal(play(game, 'c4'), null);
    const v = view(game);
    assert.equal(v.stage, 'scored');
    assert.deepEqual(v.history[1].results[a], { bid: 1, won: 1, points: 30 });
    assert.deepEqual(v.history[1].results[b], { bid: 0, won: 0, points: 20 });
  });
});

describe('Stichelei: Komet als Trumpfkarte', () => {
  // Anna, Ben, Cleo bekommen je eine Karte, dann liegt der Komet als Trumpfkarte – Cleo gibt
  const deck = ['a5', 'b9', 'c2', 'k1'];

  test('wer gibt, wählt die Trumpffarbe – erst danach wird angesagt', () => {
    const { game, a, c } = table({ sonder: 1, komet: 1, deck });
    const v = view(game);
    assert.equal(v.stage, 'trump');
    assert.equal(v.dealerSeatId, c);
    assert.equal(v.currentSeatId, c, 'Cleo gibt und wählt');
    assert.equal(v.trump, null);
    assert.equal(v.trumpSuit, null);
    assert.deepEqual(v.turned, ['k1']);
    assert.match(bid(game, 0) ?? '', /Erst wird der Trumpf gewählt/);
    assert.match(game.move('trump', { suit: 'x' }) ?? '', /vier Farben/);
    assert.equal(game.move('trump', { suit: 'c' }), null);
    assert.equal(view(game).stage, 'bid');
    assert.equal(view(game).trumpSuit, 'c');
    assert.equal(view(game).trump, null, 'eine Trumpfkarte gibt es nicht – nur die Farbe');
    assert.equal(view(game).currentSeatId, a, 'links vom Geber sagt zuerst an');
    assert.match(game.move('trump', { suit: 'a' }) ?? '', /steht schon fest/);
    // Die gewählte Farbe sticht: Cleos Stern 2 schlägt Sonne 5 und Mond 9
    bid(game, 0); bid(game, 0); bid(game, 1);
    play(game, 'a5'); play(game, 'b9'); play(game, 'c2');
    assert.equal(view(game).lastTrick?.winnerSeatId, c);
  });

  test('abgeschaltet: Komet als Trumpfkarte heißt ohne Trumpf', () => {
    const { game } = table({ sonder: 1, komet: 0, deck });
    assert.equal(view(game).stage, 'bid');
    assert.equal(view(game).trumpSuit, null);
  });

  test('eine Farbkarte legt den Trumpf wie gewohnt fest', () => {
    const { game } = table({ sonder: 1, komet: 1, deck: ['a5', 'b9', 'c2', 'd7'] });
    assert.equal(view(game).stage, 'bid');
    assert.equal(view(game).trumpSuit, 'd');
  });

  test('der Computer wählt die Farbe, von der er am meisten hält', () => {
    assert.equal(botTrump(['a3', 'b5', 'b9', 'k1']), 'b');
    assert.equal(botTrump(['a3', 'c12', 'n1']), 'c', 'bei Gleichstand die höhere Karte');
    assert.ok(['a', 'b', 'c', 'd'].includes(botTrump(['k1', 'n2'])), 'nur Sonderkarten: irgendeine Farbe');
    const game = new SticheleiGame(first);
    game.addSeat('dev-a', 'Anna');
    game.addBot('dev-a'); game.addBot('dev-a');
    game.setSetting('runden', 5);
    game.stackDeck('a5', 'b9', 'c2', 'k1');
    game.start();
    assert.equal(game.view(new Set(['dev-a']), 'dev-a').stage, 'trump');
    assert.ok(game.isBotTurn(), 'der dritte Platz gibt – ein Computer');
    assert.equal(game.botStep(), null);
    assert.equal(game.view(new Set(['dev-a']), 'dev-a').trumpSuit, 'c');
  });
});

describe('Stichelei: Computer', () => {
  test('Komet zählt als sicherer Stich, Nebel als keiner', () => {
    assert.equal(botBid(['k1', 'k2', 'n1', 'a2'], 'd', 4), 2);
    assert.equal(botBid(['n1', 'n2'], null, 3), 0);
  });

  test('hebt den Kometen auf, bis er ihn braucht, und den Nebel als Notausgang', () => {
    const trick = [{ seatId: '1', card: 'a8' }, { seatId: '2', card: 'a9' }];
    assert.equal(botCard(['a10', 'k1'], trick, null, true, 3), 'a10', 'als Letzter reicht die Zehn');
    assert.equal(botCard(['a3', 'k1'], trick, null, true, 3), 'k1', 'sonst sticht nur der Komet');
    assert.equal(botCard(['a12', 'n1'], trick, null, false, 3), 'n1', 'will nicht stechen: Nebel statt Zwölf');
    assert.equal(botCard(['a3', 'n1'], trick, null, false, 3), 'a3', 'kleine Karte zuerst, der Nebel bleibt');
    assert.equal(botCard(['a3', 'k1', 'n1'], [], null, false, 3), 'n1', 'will nicht: Nebel ausspielen');
  });

  test('sagt mit starken Karten mehr an als mit schwachen', () => {
    assert.equal(botBid(['a1', 'b2', 'c3'], 'd', 4), 0);
    assert.ok(botBid(['d13', 'd12', 'd11', 'a13'], 'd', 4) >= 3);
    assert.ok(botBid(['a13', 'b13'], null, 3) >= 1);
  });

  test('braucht er den Stich, sticht er; hat er genug, bleibt er darunter', () => {
    const trick = [{ seatId: '1', card: 'a8' }];
    assert.equal(botCard(['a3', 'a10', 'a12'], trick, null, true, 3), 'a12', 'mitten im Stich lieber sicher');
    assert.equal(botCard(['a3', 'a10', 'a12'], [...trick, { seatId: '2', card: 'a9' }], null, true, 3), 'a10', 'als Letzter reicht knapp');
    assert.equal(botCard(['a3', 'a7', 'a12'], trick, null, false, 3), 'a7', 'höchste Karte, die nicht sticht');
    assert.equal(botCard(['a12', 'a13'], trick, null, false, 3), 'a13', 'muss stechen: dann die höchste loswerden');
    assert.equal(botCard(['b2', 'c5'], trick, 'c', true, 3), 'c5', 'kann nicht bedienen: trumpfen');
    assert.equal(botCard(['b2', 'c5'], trick, 'c', false, 3), 'b2', 'will nicht: abwerfen');
  });

  test('ganze Partien nur mit erlaubten Zügen – mit echtem Zufall, drei bis sechs am Tisch', () => {
    for (let seats = 3; seats <= 6; seats++) {
      const game = new SticheleiGame(randomInt);
      game.addSeat('dev-a', 'Anna');
      for (let i = 1; i < seats; i++) game.addBot('dev-a');
      game.setSetting('sonder', seats % 2);
      assert.equal(game.start(), null);
      const a = game.seats[0].id;
      for (let guard = 0; guard < 5000 && game.phase === 'playing'; guard++) {
        const v = game.view(new Set(['dev-a']), 'dev-a');
        if (v.stage === 'scored') assert.equal(game.move('next', { seatId: a }), null);
        else if (game.isBotTurn()) assert.equal(game.botStep(), null);
        else if (v.stage === 'trump') assert.equal(game.move('trump', { suit: 'b' }), null);
        else if (v.stage === 'bid') assert.equal(bid(game, 0), null);
        else assert.equal(play(game, v.playable[0]), null);
      }
      const v = game.view(new Set(['dev-a']), 'dev-a');
      assert.equal(v.phase, 'finished', `${seats} am Tisch`);
      const rounds = roundsFor(0, seats, seats % 2 === 1);
      assert.equal(v.history.length, rounds);
      assert.equal(v.history.at(-1)!.cards, rounds);
    }
  });
});

describe('Stichelei: Computer rechnet durch', () => {
  const lone = (hand: Card[], more: Partial<BotTable> = {}): BotTable => {
    const seats = 3;
    const known = new Set([...hand, ...(more.trick ?? []).map((p) => p.card)]);
    return {
      me: 0, seats, hand, handSizes: [hand.length, hand.length, hand.length], trump: null,
      bids: [1, 1, 1], tricks: [0, 0, 0], trick: [], voids: [[], [], []], leader: 0,
      unknown: fullDeck().filter((card) => !known.has(card)),
      ...more,
    };
  };

  test('merkt sich, was gespielt ist: die höchste verbliebene Karte einer Farbe ist ein sicherer Stich', () => {
    // Sonne 13 und 12 sind schon gefallen – die 11 ist jetzt die höchste. Wer genau einen Stich braucht, spielt sie aus.
    const gone = ['a13', 'a12'];
    const hand = ['a11', 'b2'];
    const base = lone(hand, { bids: [1, 0, 0], handSizes: [2, 2, 2] });
    const table = { ...base, unknown: base.unknown.filter((card) => !gone.includes(card)) };
    assert.equal(chooseCard(table), 'a11');
    // Liegen 13 und 12 noch draußen, ist die 11 keineswegs sicher – dieselbe Hand, andere Rechnung
    const bidHigh = chooseBid({ ...table, bids: [null, null, null] }, [0, 1, 2]);
    const bidLow = chooseBid({ ...base, bids: [null, null, null] }, [0, 1, 2]);
    assert.ok(bidHigh >= bidLow && bidHigh >= 1, `${bidHigh} >= ${bidLow}`);
  });

  test('hat er seine Stiche, weicht er aus; fehlt ihm einer, nimmt er ihn als Letzter so billig wie möglich', () => {
    const trick = [{ seat: 1, card: 'a9' }, { seat: 2, card: 'a4' }];
    assert.equal(chooseCard(lone(['a3', 'a10', 'a12'], { bids: [0, 1, 1], trick, handSizes: [3, 2, 2] })), 'a3');
    assert.equal(chooseCard(lone(['a3', 'a10', 'a12'], { bids: [1, 1, 1], tricks: [1, 0, 0], trick, handSizes: [3, 2, 2] })), 'a3');
    assert.equal(chooseCard(lone(['a3', 'a10', 'b2'], { bids: [1, 0, 0], trick, handSizes: [3, 2, 2] })), 'a10');
  });

  test('hält sich an die Regeln und an die erlaubten Ansagen', () => {
    const trick = [{ seat: 1, card: 'b9' }];
    assert.equal(chooseCard(lone(['a13', 'b2'], { trick, handSizes: [2, 1, 2] })), 'b2', 'bedienen ist Pflicht');
    assert.equal(chooseBid(lone(['a13', 'b13'], { bids: [null, 1, 1] }), [1]), 1);
    assert.ok([0, 2].includes(chooseBid(lone(['a2', 'b3'], { bids: [null, 1, 0] }), [0, 2])));
  });

  test('schaut niemandem in die Karten: gleiche eigene Hand, andere Verteilung bei den Menschen → gleiche Ansage', () => {
    const bids = [['a1', 'a2'], ['c9', 'c10']].map((others) => {
      const game = new SticheleiGame(first);
      game.addSeat('dev-a', 'Anna');
      game.addBot('dev-a');
      game.addSeat('dev-b', 'Ben');
      game.setSetting('runden', 5);
      game.setSetting('sonder', 0);
      // Runde 1: je eine Karte – Robbi (Platz 2) bekommt immer Sonne 12, Trumpf ist Blatt 5
      game.stackDeck('a12', others[0], others[1], 'd5');
      game.start();
      while (!game.isBotTurn()) assert.equal(game.move('bid', { value: 0 }), null);
      assert.equal(game.botStep(), null);
      return game.view(new Set(['dev-a']), 'dev-a').bids[game.seats[1].id];
    });
    assert.equal(bids[0], bids[1]);
  });

  test('trifft seine Ansage in einer ganzen Partie oft – und rechnet auch mit 20 Karten nicht lange', () => {
    let state = 7;
    const random = (min: number, max: number) => {
      state = (state * 1103515245 + 12345) & 0x7fffffff;
      return min + (state % (max - min));
    };
    const game = new SticheleiGame(random);
    game.addSeat('dev-a', 'Anna');
    game.addBot('dev-a'); game.addBot('dev-a');
    game.setSetting('sonder', 1);
    game.start();
    const human = game.seats[0].id;
    let longest = 0;
    for (let guard = 0; guard < 5000 && game.phase === 'playing'; guard++) {
      const v = game.view(new Set(['dev-a']), 'dev-a');
      if (v.stage === 'scored') assert.equal(game.move('next', { seatId: human }), null);
      else if (game.isBotTurn()) {
        const t0 = performance.now();
        assert.equal(game.botStep(), null);
        longest = Math.max(longest, performance.now() - t0);
      } else if (v.stage === 'trump') assert.equal(game.move('trump', { suit: 'a' }), null);
      else if (v.stage === 'bid') assert.equal(game.move('bid', { value: botBid(v.hands[human].cards!, v.trumpSuit, 3) }), null);
      else assert.equal(game.move('play', { card: botCard(v.hands[human].cards!, v.trick, v.trumpSuit, v.tricks[human] < v.bids[human]!, 3) }), null);
    }
    assert.equal(game.phase, 'finished');
    const v = game.view(new Set(['dev-a']), 'dev-a');
    assert.equal(v.history.length, 20);
    const bots = game.seats.filter((s) => s.bot).map((s) => s.id);
    const hits = v.history.flatMap((r) => bots.map((id) => r.results[id])).filter((r) => r.bid === r.won).length;
    assert.ok(hits / (20 * bots.length) > 0.45, `${hits} von ${20 * bots.length} Ansagen getroffen`);
    assert.ok(longest < 400, `längster Zug ${longest.toFixed(0)} ms`);
  });
});
