import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { handValue, isBlackjack, freshShoe, type Card } from '../src/games/einundzwanzig/cards.js';
import { EinundzwanzigGame, MIN_BET, START_CHIPS } from '../src/games/einundzwanzig/game.js';
import { bustOutcome, pairOutcome, trioOutcome, type SideKind } from '../src/games/einundzwanzig/side.js';
import { advise, botBet } from '../src/games/einundzwanzig/strategy.js';

const ONLINE = new Set(['dev-a', 'dev-b']);
const first = () => 0; // Mischen ohne Zufall

function startedGame(names = ['Anna'], { rounds = 10, bots = 0 } = {}) {
  const game = new EinundzwanzigGame(first);
  names.forEach((name, i) => assert.equal(game.addSeat(i % 2 === 0 ? 'dev-a' : 'dev-b', name), null));
  for (let i = 0; i < bots; i++) game.addBot('dev-a');
  assert.equal(game.setSetting('rounds', rounds), null);
  assert.equal(game.start(), null);
  return game;
}

const view = (game: EinundzwanzigGame) => game.view(ONLINE);
const seatId = (game: EinundzwanzigGame, i = 0) => game.seats[i].id;
/** Setzen; zeigt der Geber danach ein Ass, lehnen hier alle die Versicherung ab (eigene Tests dafür weiter unten). */
function bet(game: EinundzwanzigGame, i: number, amount: number, { insurance = false } = {}) {
  const result = game.move('bet', { seatId: seatId(game, i), amount });
  if (!insurance && view(game).stage === 'insurance') for (const id of view(game).waitingFor) assert.equal(game.move('insure', { seatId: id, take: false }), null);
  return result;
}

/** Runde mit einer Person: Karten in Ausgabereihenfolge Spieler, Geber, Spieler, Geber, danach Nachzieher. */
function dealOne(game: EinundzwanzigGame, cards: string[], amount = 10) {
  game.stackShoe(cards);
  assert.equal(bet(game, 0, amount), null);
}

/** Geber spielt zu Ende. */
function runDealer(game: EinundzwanzigGame) {
  for (let i = 0; i < 20 && view(game).stage === 'dealer'; i++) assert.equal(game.botStep(), null);
}

/** Ergebnis gesehen → nächste Runde. */
const next = (game: EinundzwanzigGame, i = 0) => game.move('next', { seatId: seatId(game, i) });

describe('Karten und Handwerte', () => {
  test('Ass zählt 11 oder 1, Bilder 10', () => {
    assert.deepEqual(handValue(['A♠', '6♥']), { total: 17, soft: true });
    assert.deepEqual(handValue(['A♠', '6♥', '9♣']), { total: 16, soft: false });
    assert.deepEqual(handValue(['A♠', 'A♥', '9♣']), { total: 21, soft: true });
    assert.deepEqual(handValue(['K♠', 'Q♥', '5♣']), { total: 25, soft: false });
    assert.equal(isBlackjack(['A♠', 'J♦']), true);
    assert.equal(isBlackjack(['7♠', '7♦', '7♣']), false);
  });

  test('Schlitten: 6 Decks, jede Karte sechsmal', () => {
    const shoe = freshShoe(first);
    assert.equal(shoe.length, 312);
    assert.equal(shoe.filter((c) => c === 'A♠').length, 6);
  });
});

describe('Grundstrategie', () => {
  const free = { canDouble: true, canSplit: true };
  test('typische Entscheidungen', () => {
    assert.equal(advise(['10♠', '6♥'], '10♣', free), 'hit');
    assert.equal(advise(['10♠', '6♥'], '5♣', free), 'stand');
    assert.equal(advise(['6♠', '5♥'], '6♣', free), 'double');
    assert.equal(advise(['6♠', '5♥'], 'A♣', free), 'hit');
    assert.equal(advise(['8♠', '8♥'], '10♣', free), 'split');
    assert.equal(advise(['A♠', 'A♥'], '6♣', free), 'split');
    assert.equal(advise(['10♠', 'K♥'], '6♣', free), 'stand');
    assert.equal(advise(['A♠', '7♥'], '9♣', free), 'hit');
    assert.equal(advise(['A♠', '7♥'], '8♣', free), 'stand');
    assert.equal(advise(['A♠', '7♥'], '4♣', free), 'double');
    assert.equal(advise(['A♠', '7♥'], '4♣', { canDouble: false, canSplit: false }), 'stand');
    assert.equal(advise(['8♠', '8♥'], '10♣', { canDouble: true, canSplit: false }), 'hit');
  });

  test('Computer setzt etwa ein Zehntel, mindestens den Mindesteinsatz', () => {
    assert.equal(botBet(75, 3), 8);
    assert.equal(botBet(20, 3), 3);
    assert.equal(botBet(2.5, 3), 2);
    assert.equal(botBet(82.5, 3), 8, 'ganze Euro');
  });
});

describe('Einundzwanzig: Ablauf', () => {
  test('Einstellungen: Spieldauer wählbar, nur gültige Werte, nur vor dem Start', () => {
    const game = new EinundzwanzigGame(first);
    assert.equal(game.settings.rounds, 10);
    assert.equal(game.setSetting('rounds', 0), null);
    assert.match(game.setSetting('rounds', 7) ?? '', /gibt es nicht/);
    assert.match(game.setSetting('quatsch', 1) ?? '', /gibt es nicht/);
    game.addSeat('dev-a', 'Anna');
    game.start();
    assert.match(game.setSetting('rounds', 5) ?? '', /vor dem Start/);
    assert.deepEqual(view(game).rounds, 0);
  });

  test('alle setzen gleichzeitig – jede/r nur für eigene Plätze', () => {
    const game = startedGame(['Anna', 'Ben']);
    const v = view(game);
    assert.equal(v.stage, 'betting');
    assert.deepEqual(v.waitingFor, [seatId(game, 0), seatId(game, 1)]);
    assert.equal(v.players[seatId(game)].chips, START_CHIPS);
    // Ben (dev-b) darf für sich setzen, auch wenn Anna noch nicht gesetzt hat
    assert.equal(game.canControl('dev-b', ONLINE, { seatId: seatId(game, 1) }), true);
    assert.equal(game.canControl('dev-b', ONLINE, { seatId: seatId(game, 0) }), false);
    // Ist Anna offline, darf Ben weder für sie setzen noch sie aussetzen lassen – er wartet
    assert.equal(game.canControl('dev-b', new Set(['dev-b']), { type: 'bet', seatId: seatId(game, 0) }), false);
    assert.equal(game.canControl('dev-b', new Set(['dev-b']), { type: 'sitout', seatId: seatId(game, 0) }), false);
    assert.equal(game.canControl('dev-b', ONLINE, { type: 'sitout', seatId: seatId(game, 0) }), false);
    // Solange Ben selbst noch setzen muss, hängt nichts; hat er gesetzt, warten alle auf Anna
    assert.deepEqual(game.stalledBy(new Set(['dev-b'])), []);
    assert.deepEqual(game.stalledBy(ONLINE), []);
    assert.match(bet(game, 0, 2) ?? '', /mindestens 3 €/);
    assert.match(bet(game, 0, 500) ?? '', /So viel Geld/);
    assert.match(bet(game, 1, 4.5) ?? '', /ganzen Euro/);
    assert.equal(bet(game, 1, 5), null);
    assert.match(bet(game, 1, 5) ?? '', /steht schon/);
    assert.equal(view(game).players[seatId(game, 1)].chips, 70);
    assert.equal(view(game).stage, 'betting');
    game.stackShoe(['10♠', '9♥', '7♦', '8♣', '10♥', '6♠']);
    assert.equal(bet(game, 0, 10), null);
    assert.equal(view(game).stage, 'turns', 'alle haben gesetzt → es wird ausgeteilt');
  });

  test('Austeilen: Geberkarte verdeckt, wer dran ist, Optionen und Tipp', () => {
    const game = startedGame();
    dealOne(game, ['10♠', '7♥', '6♦', 'K♣']); // Anna 16, Geber 7 + verdeckt
    const v = view(game);
    assert.equal(v.stage, 'turns');
    assert.deepEqual(v.dealer.cards, ['7♥', null]);
    assert.equal(v.dealer.value, 7);
    assert.deepEqual(v.players[seatId(game)].hands[0].cards, ['10♠', '6♦']);
    assert.deepEqual(v.active, { seatId: seatId(game), hand: 0 });
    assert.deepEqual(v.options, { hit: true, stand: true, double: true, split: false, surrender: true });
    assert.equal(v.hint, 'hit');
    assert.equal(v.currentSeatId, seatId(game));
  });

  test('Karte nehmen bis über 21: verloren, Geber zieht dann nicht', () => {
    const game = startedGame();
    dealOne(game, ['10♠', '7♥', '6♦', 'K♣', '9♠']);
    assert.equal(game.move('hit', {}), null);
    let v = view(game);
    assert.equal(v.players[seatId(game)].hands[0].status, 'bust');
    assert.equal(v.stage, 'dealer');
    runDealer(game);
    v = view(game);
    assert.deepEqual(v.dealer.cards, ['7♥', 'K♣'], 'Geber deckt nur auf');
    assert.equal(v.players[seatId(game)].chips, 65);
    assert.equal(v.players[seatId(game)].lastNet, -10);
    assert.equal(v.players[seatId(game)].hands[0].result, 'lose');
    assert.equal(v.stage, 'result', 'das Ergebnis bleibt liegen');
    assert.equal(v.round, 1);
    assert.equal(next(game), null);
    v = view(game);
    assert.equal(v.stage, 'betting');
    assert.equal(v.round, 2);
  });

  test('Halten: Geber zieht bis 17 und überkauft sich → Gewinn 1:1', () => {
    const game = startedGame();
    dealOne(game, ['10♠', '6♥', '8♦', '10♣', '9♠']); // Anna 18, Geber 16 → zieht 9 = 25
    assert.equal(game.move('stand', {}), null);
    assert.equal(game.botStep(), null); // aufdecken
    assert.deepEqual(view(game).dealer.cards, ['6♥', '10♣']);
    assert.equal(game.botStep(), null); // ziehen
    assert.equal(view(game).dealer.bust, true);
    assert.equal(game.botStep(), null); // abrechnen
    const p = view(game).players[seatId(game)];
    assert.equal(p.chips, 85);
    assert.equal(p.hands[0].result, 'win');
  });

  test('Geber bleibt bei weicher 17 stehen; Gleichstand gibt den Einsatz zurück', () => {
    const game = startedGame();
    dealOne(game, ['10♠', 'A♥', '7♦', '6♣']); // Anna 17, Geber A+6 = weiche 17
    game.move('stand', {});
    runDealer(game);
    const v = view(game);
    assert.deepEqual(v.dealer.cards, ['A♥', '6♣']);
    assert.equal(v.players[seatId(game)].hands[0].result, 'push');
    assert.equal(v.players[seatId(game)].chips, 75);
  });

  test('Blackjack zahlt 3:2; Geber mit Blackjack beendet die Runde sofort', () => {
    let game = startedGame();
    dealOne(game, ['A♠', '9♥', 'K♦', '8♣']);
    assert.equal(view(game).stage, 'dealer', 'mit Blackjack ist nichts mehr zu tun');
    runDealer(game);
    assert.equal(view(game).players[seatId(game)].chips, 90);
    assert.equal(view(game).players[seatId(game)].hands[0].result, 'blackjack');

    game = startedGame();
    dealOne(game, ['10♠', 'A♥', '9♦', 'K♣']); // Geber Blackjack
    const v = view(game);
    assert.equal(v.stage, 'result');
    assert.equal(v.dealer.blackjack, true);
    assert.deepEqual(v.dealer.cards, ['A♥', 'K♣']);
    assert.equal(v.players[seatId(game)].chips, 65);
  });

  test('Blackjack mit 3 € Einsatz zahlt 4,50 €', () => {
    const game = startedGame();
    dealOne(game, ['A♠', '9♥', 'K♦', '8♣'], MIN_BET);
    runDealer(game);
    const p = view(game).players[seatId(game)];
    assert.equal(p.hands[0].payout, 7.5);
    assert.equal(p.chips, 79.5);
    assert.equal(p.lastNet, 4.5);
  });

  test('Verdoppeln: doppelter Einsatz, genau eine Karte', () => {
    const game = startedGame();
    dealOne(game, ['6♠', '10♥', '5♦', '7♣', 'K♠', '10♦']); // Anna 11 → verdoppelt → 21; Geber 17
    assert.equal(game.move('double', {}), null);
    let v = view(game);
    assert.equal(v.players[seatId(game)].chips, 55);
    assert.equal(v.players[seatId(game)].hands[0].bet, 20);
    assert.equal(v.players[seatId(game)].hands[0].doubled, true);
    assert.equal(v.stage, 'dealer');
    runDealer(game);
    v = view(game);
    assert.equal(v.players[seatId(game)].chips, 95);
    assert.match(game.move('double', {}) ?? '', /Nächste Runde/);
    next(game);
    assert.match(game.move('double', {}) ?? '', /setzen/);
  });

  test('Teilen: zwei Hände nacheinander, Verdoppeln danach erlaubt', () => {
    const game = startedGame();
    // Anna 8+8, Geber 6 + 10; nach dem Teilen: Hand 1 bekommt 3 (11), Hand 2 bekommt 10 (18)
    dealOne(game, ['8♠', '6♥', '8♦', '10♣', '3♠', '10♦', 'K♥', '9♣']);
    assert.equal(view(game).options?.split, true);
    assert.equal(view(game).hint, 'split');
    assert.equal(game.move('split', {}), null);
    let v = view(game);
    const hands = v.players[seatId(game)].hands;
    assert.deepEqual(hands.map((h) => h.cards), [['8♠', '3♠'], ['8♦', '10♦']]);
    assert.equal(v.players[seatId(game)].chips, 55);
    assert.deepEqual(v.active, { seatId: seatId(game), hand: 0 });
    assert.equal(game.move('double', {}), null); // 11 + K = 21
    v = view(game);
    assert.deepEqual(v.active, { seatId: seatId(game), hand: 1 });
    assert.equal(game.move('stand', {}), null);
    runDealer(game); // Geber 16 → zieht 9 → 25
    v = view(game);
    assert.deepEqual(v.players[seatId(game)].hands.map((h) => h.result), ['win', 'win']);
    assert.equal(v.players[seatId(game)].chips, 75 - 30 + 40 + 20);
  });

  test('geteilte Asse bekommen nur je eine Karte; 21 danach ist kein Blackjack', () => {
    const game = startedGame();
    dealOne(game, ['A♠', '9♥', 'A♦', '9♣', 'K♠', '5♦']);
    game.move('split', {});
    const v = view(game);
    assert.deepEqual(v.players[seatId(game)].hands.map((h) => h.status), ['stand', 'stand']);
    assert.equal(v.stage, 'dealer');
    runDealer(game); // Geber 18
    const p = view(game).players[seatId(game)];
    assert.deepEqual(p.hands.map((h) => h.result), ['win', 'lose']);
    assert.equal(p.chips, 75 - 20 + 20, '21 zahlt nur 1:1');
  });

  test('mehrere Personen: Reihenfolge, nur wer dran ist, darf ziehen', () => {
    const game = startedGame(['Anna', 'Ben']);
    game.stackShoe(['10♠', '10♥', '9♦', '7♣', '10♦', '9♠']); // Anna 19, Ben 20, Geber 7+...
    bet(game, 0, 3);
    bet(game, 1, 3);
    assert.equal(view(game).active?.seatId, seatId(game, 0));
    assert.equal(game.canControl('dev-b', ONLINE), false);
    assert.equal(game.canControl('dev-a', ONLINE), true);
    game.move('stand', {});
    assert.equal(view(game).active?.seatId, seatId(game, 1));
    assert.equal(game.canControl('dev-b', ONLINE), true);
  });

  test('Computer-Mitspieler setzen und spielen selbst', () => {
    const game = startedGame(['Anna'], { bots: 1 });
    assert.equal(game.isBotTurn(), true, 'Computer muss setzen');
    assert.equal(game.botStep(), null);
    assert.equal(view(game).players[seatId(game, 1)].bet, 8);
    assert.equal(game.isBotTurn(), false, 'jetzt wartet alles auf Anna');
    game.stackShoe(['10♠', '10♥', '9♦', '9♣', '6♦', '5♠', '5♣']); // Anna 19, Robbi 16, Geber 9+5
    bet(game, 0, 10);
    game.move('stand', {});
    assert.equal(game.isBotTurn(), true);
    assert.equal(view(game).hint, null, 'kein Tipp für den Computer');
    assert.equal(game.botStep(), null); // Robbi: 16 gegen 9 → Karte
    assert.deepEqual(view(game).players[seatId(game, 1)].hands[0].cards, ['10♥', '6♦', '5♣']);
  });

  test('Spielende nach eingestellter Rundenzahl; Rangliste nach Geld', () => {
    const game = startedGame(['Anna'], { rounds: 5 });
    for (let round = 1; round <= 5; round++) {
      assert.equal(view(game).round, round);
      dealOne(game, ['A♠', '9♥', 'K♦', '8♣']); // Blackjack: +15
      runDealer(game);
      if (round < 5) assert.equal(next(game), null);
    }
    const v = view(game);
    assert.equal(v.phase, 'finished');
    assert.deepEqual(v.ranking, [{ seatId: seatId(game), total: 150 }]);
  });

  test('offene Spieldauer: Spielleitung beendet zwischen den Runden; Einsätze gehen zurück', () => {
    const game = startedGame(['Anna', 'Ben'], { rounds: 0 });
    bet(game, 0, 10);
    assert.equal(game.end(), null);
    const v = view(game);
    assert.equal(v.phase, 'finished');
    assert.equal(v.players[seatId(game, 0)].chips, 75);
  });

  test('mitten in der Runde kann nicht beendet werden', () => {
    const game = startedGame();
    dealOne(game, ['10♠', '7♥', '6♦', 'K♣']);
    assert.match(game.end() ?? '', /zu Ende spielen/);
  });

  test('pleite: setzt aus; sind alle pleite, ist das Spiel vorbei', () => {
    const game = startedGame(['Anna', 'Ben'], { rounds: 0 });
    // Anna 10+6, Ben 10+9, Geber 9+K
    game.stackShoe(['10♠', '10♥', '9♦', '6♦', '9♣', 'K♣', 'Q♠']);
    bet(game, 0, 75); // Anna setzt alles
    bet(game, 1, 3);
    assert.equal(game.move('hit', {}), null); // Anna: Q → 26, überkauft
    assert.equal(game.move('stand', {}), null); // Ben 19
    runDealer(game); // Geber 19 → Ben unentschieden
    next(game);
    const v = view(game);
    assert.equal(v.players[seatId(game, 0)].chips, 0);
    assert.equal(v.players[seatId(game, 0)].broke, true);
    assert.deepEqual(v.waitingFor, [seatId(game, 1)], 'Anna setzt aus');
    assert.equal(v.phase, 'playing');
  });

  test('Neues Spiel: wieder Startkapital', () => {
    const game = startedGame(['Anna', 'Ben'], { rounds: 0 });
    bet(game, 0, MIN_BET);
    game.end();
    game.restart();
    game.start();
    assert.equal(view(game).players[seatId(game)].chips, START_CHIPS);
    assert.equal(view(game).round, 1);
  });
});

describe('Einundzwanzig: Ergebnis bleibt liegen, bis die nächste Runde beginnt', () => {
  test('Geber-Blackjack: Runde sofort vorbei, aber Karten und Ergebnis bleiben sichtbar – kein neues Setzen', () => {
    const game = startedGame();
    dealOne(game, ['10♠', 'Q♣', '7♣', 'A♥'], 5); // Anna 17, Geber Dame + Ass
    let v = view(game);
    assert.equal(v.stage, 'result');
    assert.equal(v.round, 1, 'noch dieselbe Runde');
    assert.deepEqual(v.waitingFor, [], 'niemand soll schon wieder setzen');
    assert.equal(v.dealer.blackjack, true);
    assert.deepEqual(v.dealer.cards, ['Q♣', 'A♥']);
    const p = v.players[seatId(game)];
    assert.deepEqual(p.hands.map((h) => [h.cards, h.result, h.payout]), [[['10♠', '7♣'], 'lose', 0]]);
    assert.equal(p.lastNet, -5);
    assert.equal(p.chips, 70);
    assert.equal(p.bet, null);
    assert.equal(v.lastAction?.type, 'settle');
    // Ein zweiter Tipp auf „Setzen“ (Doppeltipp) setzt nicht schon für die nächste Runde
    assert.match(bet(game, 0, 5) ?? '', /nicht gesetzt/);
    assert.match(game.move('hit', {}) ?? '', /Nächste Runde/);
    assert.equal(view(game).players[seatId(game)].chips, 70);
    assert.equal(game.isBotTurn(), false, 'der Server räumt nicht von selbst ab');

    assert.equal(next(game), null);
    v = view(game);
    assert.equal(v.stage, 'betting');
    assert.equal(v.round, 2);
    assert.deepEqual(v.dealer.cards, [], 'Tisch ist abgeräumt');
    assert.equal(v.dealer.value, null);
    assert.equal(v.dealer.blackjack, false);
    assert.deepEqual(v.players[seatId(game)].hands, []);
    assert.deepEqual(v.waitingFor, [seatId(game)]);
    assert.equal(v.lastAction?.type, 'next');
    // Nochmal „Nächste Runde“ (zweites Gerät, Doppeltipp) ändert nichts
    assert.equal(next(game), null);
    assert.equal(view(game).round, 2);
    game.stackShoe(['10♠', '7♥', '6♦', 'K♣']);
    assert.equal(bet(game, 0, 5), null);
    assert.equal(view(game).stage, 'turns');
    assert.match(next(game) ?? '', /läuft noch/);
  });

  test('„Nächste Runde“ nur für eigene Plätze – auch wenn jemand offline ist', () => {
    const game = startedGame(['Anna', 'Ben']);
    game.stackShoe(['10♠', '10♥', 'K♦', '7♣', '9♥', 'A♠']); // Geber Blackjack
    bet(game, 0, 3);
    bet(game, 1, 3);
    assert.equal(view(game).stage, 'result');
    assert.equal(game.canControl('dev-b', ONLINE, { seatId: seatId(game, 0) }), false);
    assert.equal(game.canControl('dev-b', ONLINE, { seatId: seatId(game, 1) }), true);
    assert.equal(game.canControl('dev-b', new Set(['dev-b']), { seatId: seatId(game, 0) }), false);
    assert.deepEqual(game.stalledBy(new Set(['dev-b'])), [], 'Ben ist da und kann weiterklicken');
    assert.equal(game.canControl('dev-x', ONLINE, { seatId: 'gibt-es-nicht' }), false);
    assert.equal(next(game, 1), null);
    assert.equal(view(game).stage, 'betting');
  });

  test('nach dem Ergebnis kann die Spielleitung beenden; nach der letzten Runde bleibt das Ergebnis stehen', () => {
    let game = startedGame(['Anna'], { rounds: 0 });
    dealOne(game, ['10♠', 'Q♣', '7♣', 'A♥'], 5);
    assert.equal(game.end(), null);
    assert.equal(view(game).phase, 'finished');
    assert.equal(view(game).players[seatId(game)].chips, 70);

    game = startedGame(['Anna'], { rounds: 5 });
    for (let round = 1; round <= 5; round++) {
      dealOne(game, ['10♠', 'Q♣', '7♣', 'A♥'], 5);
      if (round < 5) next(game);
    }
    const v = view(game);
    assert.equal(v.phase, 'finished');
    assert.equal(v.round, 5);
    assert.deepEqual(v.dealer.cards, ['Q♣', 'A♥']);
    assert.match(next(game) ?? '', /läuft nicht/);
  });
});

describe('Einundzwanzig: Spielstand', () => {
  type Save = { v: number; rounds: number; round: number; chips: number[]; shoe: string[] };
  const save = (game: EinundzwanzigGame) => game.snapshot() as { data: Save; summary: string } | null;
  function restored(data: unknown, names = ['Anna']) {
    const game = new EinundzwanzigGame(first);
    names.forEach((name) => game.addSeat('dev-a', name));
    return { game, ok: game.restore(JSON.parse(JSON.stringify(data))) };
  }

  test('vor dem Start und nach dem Ende gibt es nichts zu speichern', () => {
    const game = new EinundzwanzigGame(first);
    game.addSeat('dev-a', 'Anna');
    assert.equal(game.snapshot(), null);
    game.setSetting('rounds', 0);
    game.start();
    assert.notEqual(game.snapshot(), null);
    game.end();
    assert.equal(game.snapshot(), null);
  });

  test('zwischen den Runden: Geld, Runde, Spieldauer und Schlitten – weiterspielen an derselben Stelle', () => {
    const game = startedGame(['Anna'], { rounds: 20 });
    dealOne(game, ['A♠', '9♥', 'K♦', '8♣'], 3); // Blackjack: +4,50 €
    runDealer(game);
    // Ergebnis liegt noch: gespeichert ist schon der Stand vor Runde 2
    const afterResult = save(game)!;
    assert.equal(afterResult.summary, '79,50 € · Runde 2 von 20');
    next(game);
    const s = save(game)!;
    assert.deepEqual(s, afterResult);
    assert.deepEqual({ ...s.data, shoe: s.data.shoe.length }, { v: 1, rounds: 20, round: 2, chips: [79.5], rebuys: [0], shoe: 312, sides: ['pair', 'trio', 'bust'] });

    const { game: again, ok } = restored(s.data);
    assert.equal(ok, true);
    const v = view(again);
    assert.equal(v.phase, 'playing');
    assert.equal(v.stage, 'betting');
    assert.equal(v.round, 2);
    assert.equal(v.rounds, 20);
    assert.equal(v.players[seatId(again)].chips, 79.5);
    assert.deepEqual(v.players[seatId(again)].hands, []);
    assert.deepEqual(v.dealer.cards, []);
    assert.equal(v.shoeLeft, 312);
    assert.deepEqual(v.waitingFor, [seatId(again)]);
    // … und es lässt sich normal weiterspielen
    dealOne(again, ['10♠', '7♥', '9♦', 'K♣'], 10);
    assert.equal(again.move('stand', {}), null);
    runDealer(again);
    assert.equal(view(again).players[seatId(again)].chips, 89.5);
  });

  test('fair: eine begonnene Hand zählt beim Weiterspielen als verloren – Neuladen rettet keinen Einsatz', () => {
    const game = startedGame(['Anna'], { rounds: 10 });
    const before = save(game)!;
    assert.equal(before.summary, '75 € · Runde 1 von 10');
    // Schlechte Hand: 16 gegen eine Zehn
    dealOne(game, ['10♠', 'K♥', '6♦', '9♣', '8♠', '8♥'], 20);
    const during = save(game)!;
    assert.deepEqual(during.data.chips, [55], 'der Einsatz ist weg');
    assert.equal(during.data.round, 2, 'die Runde ist verbraucht');
    assert.match(during.summary, /^55 € · Runde 2 von 10 \(die begonnene Hand zählt als verloren\)$/);
    // Verdoppeln und Teilen kosten ebenfalls sofort
    game.move('double', {});
    assert.deepEqual(save(game)!.data.chips, [35]);
    assert.equal(view(game).stage, 'dealer');
    assert.equal(save(game)!.data.round, 2);
    // Weiterspielen aus dem Stand „mitten in der Hand“: keine Karten, kein Einsatz zurück
    const { game: again, ok } = restored(save(game)!.data);
    assert.equal(ok, true);
    assert.equal(view(again).players[seatId(again)].chips, 35);
    assert.equal(view(again).stage, 'betting');
    assert.equal(view(again).round, 2);
    // Zu Ende gespielt steht man nie schlechter da als mit dem gespeicherten Stand
    runDealer(game);
    assert.ok(view(game).players[seatId(game)].chips >= 35);
    assert.deepEqual(save(game)!.data.chips, [view(game).players[seatId(game)].chips]);
  });

  test('wäre mit der verlorenen Hand Schluss (letzte Runde oder kein Geld), gibt es keinen Stand mehr', () => {
    let game = startedGame(['Anna'], { rounds: 5 });
    for (let round = 1; round < 5; round++) {
      dealOne(game, ['10♠', '7♥', '9♦', 'K♣', '5♠'], 3);
      game.move('stand', {});
      runDealer(game);
      next(game);
    }
    assert.equal(save(game)!.data.round, 5);
    dealOne(game, ['10♠', '7♥', '9♦', 'K♣'], 3);
    assert.equal(save(game), null, 'letzte Runde läuft');

    game = startedGame(['Anna'], { rounds: 0 });
    dealOne(game, ['10♠', '7♥', '9♦', 'K♣'], 73);
    assert.deepEqual(save(game)!.data.chips, [2], 'alleine geht es auch mit 2 € Rest weiter – es gibt neues Startgeld');
    const two = startedGame(['Anna', 'Ben'], { rounds: 0 });
    two.stackShoe(['10♠', '10♥', '7♥', '9♦', '9♥', 'K♣']);
    assert.equal(bet(two, 0, 73), null);
    assert.equal(bet(two, 1, 73), null);
    assert.equal(save(two), null, 'zu mehreren: mit 2 € Rest kann niemand mehr setzen');
  });

  test('der Schlitten merkt sich die gespielten Karten; die Reihenfolge wird beim Laden neu gemischt', () => {
    let seed = 7;
    const random = (min: number, max: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return min + (seed % (max - min));
    };
    const game = new EinundzwanzigGame(random);
    game.addSeat('dev-a', 'Anna');
    game.start();
    assert.equal(bet(game, 0, 3), null);
    while (view(game).stage === 'turns') game.move('stand', {});
    runDealer(game);
    const s = save(game)!;
    const used = 312 - s.data.shoe.length;
    assert.ok(used >= 4, 'gespielte Karten fehlen im Schlitten');
    const again = new EinundzwanzigGame(random);
    again.addSeat('dev-a', 'Anna');
    assert.equal(again.restore(s.data), true);
    const after = save(again)!.data.shoe;
    assert.deepEqual([...after].sort(), [...s.data.shoe].sort(), 'dieselben Karten');
    assert.notDeepEqual(after, s.data.shoe, 'andere Reihenfolge');
  });

  test('restore prüft alles: kaputte oder erfundene Stände werden abgelehnt', () => {
    const good = save(startedGame(['Anna'], { rounds: 10 }))!.data;
    assert.equal(restored(good).ok, true);
    const bad = (change: (d: Record<string, unknown>) => void, names = ['Anna']) => {
      const data = JSON.parse(JSON.stringify(good)) as Record<string, unknown>;
      change(data);
      const { game, ok } = restored(data, names);
      assert.equal(game.phase, ok ? 'playing' : 'setup');
      return ok;
    };
    assert.equal(restored(null).ok, false);
    assert.equal(restored('75').ok, false);
    assert.equal(restored([]).ok, false);
    assert.equal(bad((d) => { d.v = 2; }), false);
    assert.equal(bad(() => {}, ['Anna', 'Ben']), false, 'andere Platzzahl');
    assert.equal(bad(() => {}, []), false);
    for (const chips of [[-5], [1e9], ['75'], [75.25], [Number.NaN], [null], [], [75, 75], 75]) {
      assert.equal(bad((d) => { d.chips = chips; }), false, `Geld ${JSON.stringify(chips)}`);
    }
    assert.equal(bad((d) => { d.chips = [79.5]; }), true, 'halbe Euro vom Blackjack sind in Ordnung');
    assert.equal(bad((d) => { d.chips = [2]; }), true, 'alleine: pleite ist in Ordnung, es gibt neues Startgeld');
    for (const round of [0, -1, 1.5, 11, '2', null, 1e9]) assert.equal(bad((d) => { d.round = round; }), false, `Runde ${round}`);
    for (const rounds of [7, -1, '10', null]) assert.equal(bad((d) => { d.rounds = rounds; }), false, `Spieldauer ${rounds}`);
    assert.equal(bad((d) => { d.rounds = 0; d.round = 500; }), true, 'offene Spieldauer');
    assert.equal(bad((d) => { d.shoe = 'A♠'; }), false);
    assert.equal(bad((d) => { d.shoe = ['A♠', 'Joker']; }), false);
    assert.equal(bad((d) => { d.shoe = ['A♠', 7]; }), false);
    assert.equal(bad((d) => { d.shoe = Array(7).fill('A♠'); }), false, 'mehr Asse als in sechs Decks');
    assert.equal(bad((d) => { d.shoe = [...(d.shoe as string[]), '2♣']; }), false, 'zu viele Karten');
    assert.equal(bad((d) => { d.shoe = []; }), true, 'leerer Schlitten: es wird neu gemischt');
    // Nur in der Einrichtung
    const running = startedGame();
    assert.equal(running.restore(good), false);
  });

  test('ein leerer Schlitten aus dem Stand wird vor dem Austeilen neu gemischt', () => {
    const data = { ...save(startedGame(['Anna'], { rounds: 10 }))!.data, shoe: [] };
    const { game } = restored(data);
    assert.equal(bet(game, 0, 3), null);
    assert.equal(view(game).players[seatId(game)].hands[0].cards.length, 2);
    assert.equal(view(game).shoeLeft, 308);
  });
});

describe('Einundzwanzig: Aufgeben, Versicherung, Aussetzen', () => {
  const chips = (game: EinundzwanzigGame, i = 0) => view(game).players[seatId(game, i)].chips;
  const insure = (game: EinundzwanzigGame, i: number, take: boolean) => game.move('insure', { seatId: seatId(game, i), take });

  test('Aufgeben: nur als erste Entscheidung, der halbe Einsatz kommt zurück', () => {
    const game = startedGame();
    dealOne(game, ['10♠', '10♥', '6♦', '7♣']); // Anna 16 gegen 10
    assert.equal(view(game).options?.surrender, true);
    assert.equal(game.move('surrender', {}), null);
    assert.equal(view(game).players[seatId(game)].hands[0].status, 'surrender');
    runDealer(game);
    const p = view(game).players[seatId(game)];
    assert.equal(p.hands[0].result, 'surrender');
    assert.equal(p.lastNet, -5);
    assert.equal(p.chips, START_CHIPS - 5);
    // Nach einer Karte geht es nicht mehr
    assert.equal(next(game), null);
    dealOne(game, ['5♠', '10♥', '4♦', '7♣', '2♣']);
    assert.equal(game.move('hit', {}), null);
    assert.equal(view(game).options?.surrender, false);
    assert.match(game.move('surrender', {}) ?? '', /nur gleich am Anfang/);
  });

  test('Aufgeben geht nicht nach dem Teilen', () => {
    const game = startedGame();
    dealOne(game, ['8♠', '10♥', '8♦', '7♣', '3♣', '4♣']);
    assert.equal(game.move('split', {}), null);
    assert.equal(view(game).options?.surrender, false);
    assert.match(game.move('surrender', {}) ?? '', /nur gleich am Anfang/);
  });

  test('Versicherung: Geber zeigt ein Ass – wer versichert, bekommt bei Geber-Blackjack 2:1', () => {
    const game = startedGame(['Anna', 'Ben']);
    game.stackShoe(['10♠', '9♠', 'A♥', '8♦', '9♦', 'K♣']); // Anna 18, Ben 18, Geber Ass + König
    assert.equal(bet(game, 0, 10, { insurance: true }), null);
    assert.equal(bet(game, 1, 10, { insurance: true }), null);
    let v = view(game);
    assert.equal(v.stage, 'insurance');
    assert.deepEqual(v.waitingFor, [seatId(game, 0), seatId(game, 1)]);
    assert.deepEqual(v.dealer.cards, ['A♥', null], 'die zweite Karte bleibt verdeckt');
    assert.match(game.move('hit', {}) ?? '', /Versicherung/);
    // Nur wem der Platz gehört, darf versichern oder ablehnen – auch wenn die Person offline ist
    assert.equal(game.canControl('dev-b', new Set(['dev-b']), { type: 'insure', seatId: seatId(game, 0), take: true }), false);
    assert.equal(game.canControl('dev-b', new Set(['dev-b']), { type: 'insure', seatId: seatId(game, 0), take: false }), false);
    assert.equal(game.canControl('dev-b', ONLINE, { type: 'insure', seatId: seatId(game, 0), take: false }), false);
    assert.equal(insure(game, 0, true), null);
    assert.equal(chips(game, 0), START_CHIPS - 15);
    assert.match(insure(game, 0, false) ?? '', /schon entschieden/);
    assert.deepEqual(view(game).waitingFor, [seatId(game, 1)]);
    assert.equal(insure(game, 1, false), null);
    v = view(game);
    assert.equal(v.stage, 'result');
    assert.equal(v.dealer.blackjack, true);
    // Anna: Einsatz weg, Versicherung 5 € zahlt 10 € → plus/minus null. Ben verliert 10 €.
    assert.equal(v.players[seatId(game, 0)].lastNet, 0);
    assert.equal(chips(game, 0), START_CHIPS);
    assert.equal(v.players[seatId(game, 1)].lastNet, -10);
  });

  test('Versicherung ohne Geber-Blackjack ist verloren; danach geht die Runde normal weiter', () => {
    const game = startedGame();
    game.stackShoe(['10♠', 'A♥', '9♦', '6♣', '10♦']); // Anna 19, Geber Ass + 6, zieht 10 → 17
    assert.equal(bet(game, 0, 10, { insurance: true }), null);
    assert.equal(view(game).stage, 'insurance');
    assert.equal(insure(game, 0, true), null);
    assert.equal(view(game).stage, 'turns');
    assert.equal(view(game).players[seatId(game)].insurance, 5);
    assert.equal(game.move('stand', {}), null);
    runDealer(game);
    assert.equal(view(game).players[seatId(game)].lastNet, 5, '10 € gewonnen, 5 € Versicherung weg');
    assert.equal(chips(game), START_CHIPS + 5);
  });

  test('Versicherung: Computer lehnen ab; wer sie sich nicht leisten kann, wird nicht gefragt', () => {
    const game = startedGame(['Anna'], { bots: 1 });
    game.stackShoe(['10♠', '9♠', 'A♥', '8♦', '9♦', '6♣']);
    assert.equal(game.botStep(), null);
    assert.equal(bet(game, 0, START_CHIPS, { insurance: true }), null);
    // Anna hat alles gesetzt, der Computer versichert nie → niemand wird gefragt
    assert.equal(view(game).stage, 'turns');
    assert.equal(view(game).players[seatId(game, 0)].insurance, 0);
  });

  test('Blackjack wird sofort ausgezahlt, sobald feststeht, dass der Geber keinen hat – und nicht doppelt', () => {
    const game = startedGame(['Anna', 'Ben']);
    game.stackShoe(['10♠', 'A♠', 'J♥', '8♦', 'K♣', '7♣']); // Anna 18, Ben Blackjack, Geber Bube + 7
    assert.equal(bet(game, 0, 5), null);
    assert.equal(bet(game, 1, 6), null);
    let v = view(game);
    assert.equal(v.stage, 'turns');
    assert.equal(v.currentSeatId, seatId(game, 0), 'Anna spielt noch');
    assert.equal(v.players[seatId(game, 1)].hands[0].result, 'blackjack');
    assert.equal(v.players[seatId(game, 1)].hands[0].payout, 15);
    assert.equal(chips(game, 1), START_CHIPS + 9, '6 € Einsatz zurück plus 9 € Gewinn');
    assert.equal(game.move('stand', {}), null);
    runDealer(game);
    v = view(game);
    assert.equal(v.stage, 'result');
    assert.equal(chips(game, 1), START_CHIPS + 9, 'beim Abrechnen nicht noch einmal');
    assert.equal(v.players[seatId(game, 1)].lastNet, 9);
    assert.equal(chips(game, 0), START_CHIPS + 5);
  });

  test('alleine und pleite: neues Startgeld holen statt Spielende – gezählt und im Spielstand gemerkt', () => {
    const game = startedGame(['Anna'], { rounds: 0 });
    assert.match(game.move('rebuy', { seatId: seatId(game) }) ?? '', /noch Geld/);
    dealOne(game, ['10♠', '10♥', '6♦', '10♣', 'K♦'], START_CHIPS); // alles gesetzt, 16 + König = überkauft
    assert.equal(game.move('hit', {}), null);
    runDealer(game);
    let v = view(game);
    assert.equal(v.phase, 'playing', 'nicht vorbei');
    assert.equal(v.players[seatId(game)].chips, 0);
    assert.equal(next(game), null);
    v = view(game);
    assert.equal(v.players[seatId(game)].broke, true);
    assert.deepEqual(v.waitingFor, []);
    assert.equal(game.canControl('dev-b', new Set(['dev-b']), { type: 'rebuy', seatId: seatId(game) }), false);
    assert.equal(game.move('rebuy', { seatId: seatId(game) }), null);
    v = view(game);
    assert.equal(v.players[seatId(game)].chips, START_CHIPS);
    assert.equal(v.players[seatId(game)].rebuys, 1);
    assert.deepEqual(v.waitingFor, [seatId(game)]);
    const saved = game.snapshot()!.data as { rebuys: number[] };
    assert.deepEqual(saved.rebuys, [1]);
    const again = new EinundzwanzigGame(first);
    again.addSeat('dev-a', 'Anna');
    assert.equal(again.restore(saved), true);
    assert.equal(again.view(ONLINE).players[again.seats[0].id].rebuys, 1);
    // zu mehreren gibt es das nicht
    const two = startedGame(['Anna', 'Ben']);
    assert.match(two.move('rebuy', { seatId: seatId(two) }) ?? '', /nur beim Alleinespielen/);
  });

  test('offline: niemand spielt die Hand einer anderen Person – der Tisch wartet', () => {
    const game = startedGame(['Anna', 'Ben']);
    game.stackShoe(['8♠', '9♠', '7♥', '8♦', '9♦', 'K♣']);
    assert.equal(bet(game, 0, 5), null);
    assert.equal(bet(game, 1, 5), null);
    const alone = new Set(['dev-b']);
    for (const type of ['hit', 'stand', 'double', 'split', 'surrender']) {
      assert.equal(game.canControl('dev-b', alone, { type }), false, type);
      assert.equal(game.canControl('dev-a', ONLINE, { type }), true, type);
    }
    assert.deepEqual(game.stalledBy(alone).map((s) => s.name), ['Anna']);
    assert.deepEqual(game.stalledBy(ONLINE), []);
    // Die Spielleitung kann mitten in der Runde nicht beenden; hängt die Partie, geht es – die Einsätze gehen zurück
    assert.match(game.end() ?? '', /laufende Runde/);
    assert.equal(game.end(true), null);
    assert.equal(game.phase, 'finished');
    assert.deepEqual([chips(game, 0), chips(game, 1)], [START_CHIPS, START_CHIPS]);
  });

  test('Geber-Historie: was der Geber in den letzten Runden hatte', () => {
    const game = startedGame();
    assert.deepEqual(view(game).dealerHistory, []);
    dealOne(game, ['10♠', '6♥', '9♦', '5♣', 'K♦']); // Geber 6+5+König = 21
    assert.equal(game.move('stand', {}), null);
    runDealer(game);
    assert.equal(next(game), null);
    dealOne(game, ['10♠', 'K♥', '9♦', 'A♣']); // Geber-Blackjack
    assert.deepEqual(view(game).dealerHistory, [
      { round: 1, cards: ['6♥', '5♣', 'K♦'], value: 21, blackjack: false, bust: false },
      { round: 2, cards: ['K♥', 'A♣'], value: 21, blackjack: true, bust: false },
    ]);
  });

  test('Aussetzen: ein Platz ohne Einsatz hält die Runde nicht auf und ist nächste Runde wieder dabei', () => {
    const game = startedGame(['Anna', 'Ben']);
    game.stackShoe(['10♠', '7♥', '9♦', 'K♣']);
    assert.equal(bet(game, 1, 5), null);
    assert.equal(game.move('sitout', { seatId: seatId(game, 0) }), null);
    let v = view(game);
    assert.equal(v.stage, 'turns');
    assert.equal(v.players[seatId(game, 0)].out, true);
    assert.deepEqual(v.players[seatId(game, 0)].hands, []);
    assert.equal(v.currentSeatId, seatId(game, 1));
    assert.equal(game.move('stand', {}), null);
    runDealer(game);
    assert.equal(view(game).players[seatId(game, 0)].lastNet, null);
    assert.equal(next(game, 1), null);
    v = view(game);
    assert.equal(v.players[seatId(game, 0)].out, false);
    assert.deepEqual(v.waitingFor, [seatId(game, 0), seatId(game, 1)]);
    // Alle können nicht aussetzen
    assert.equal(game.move('sitout', { seatId: seatId(game, 0) }), null);
    assert.match(game.move('sitout', { seatId: seatId(game, 1) }) ?? '', /Mindestens eine Person/);
  });
});

describe('Einundzwanzig: Kartenschlitten', () => {
  test('6 Decks bleiben im Spiel, bis weniger als 78 Karten übrig sind – erst dann wird neu gemischt', () => {
    let seed = 42; // fest, damit der Test immer gleich läuft
    const random = (min: number, max: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return min + (seed % (max - min));
    };
    const game = new EinundzwanzigGame(random);
    game.addSeat('dev-a', 'Anna');
    for (let i = 0; i < 5; i++) game.addBot('dev-a');
    game.setSetting('rounds', 0);
    game.start();
    const anna = seatId(game);
    let left = view(game).shoeLeft;
    assert.equal(left, 312);
    let reshuffles = 0;
    for (let step = 0; step < 5000 && reshuffles < 2; step++) {
      const v = view(game);
      if (v.phase !== 'playing') break;
      if (v.stage === 'betting' && v.waitingFor.includes(anna)) assert.equal(bet(game, 0, MIN_BET), null);
      else if (v.stage === 'turns' && v.active?.seatId === anna) assert.equal(game.move('stand', {}), null);
      else if (v.stage === 'insurance') assert.equal(game.move('insure', { seatId: anna, take: false }), null);
      else if (v.stage === 'result') assert.equal(next(game), null);
      else assert.equal(game.botStep(), null);
      const now = view(game).shoeLeft;
      if (now > left) {
        // Neu gemischt wird nur beim Austeilen und nur, wenn der Schlitten unter die Marke gefallen ist
        assert.ok(left < 78, `gemischt bei ${left} Karten`);
        assert.ok(now > 312 - 30, 'frischer Schlitten mit 6 Decks');
        reshuffles++;
      }
      left = now;
    }
    assert.ok(reshuffles >= 1, 'im Lauf des Spiels wird neu gemischt');
  });
});

describe('Seitenwetten', () => {
  /** Eine Person, Seitenwette festgelegt, Karten gestapelt, Einsatz 10 € + Seitenwette. */
  function sideRound(kind: SideKind, cards: string[], side: number, game = startedGame(['Anna'])) {
    game.setSide(kind);
    game.stackShoe(cards);
    assert.equal(game.move('bet', { seatId: seatId(game), amount: 10, side }), null);
    return game;
  }
  const me = (game: EinundzwanzigGame) => view(game).players[seatId(game)];

  test('Quoten: Paarwette', () => {
    assert.equal(pairOutcome(['8♠', '8♥']).odds, 6);
    assert.equal(pairOutcome(['8♠', '8♣']).odds, 12);
    assert.equal(pairOutcome(['8♠', '8♠']).odds, 25);
    assert.equal(pairOutcome(['10♠', 'K♠']).odds, 0, '10 und König sind kein Paar');
  });

  test('Quoten: Dreierwette mit der offenen Geberkarte', () => {
    assert.equal(trioOutcome(['2♠', '9♠'], 'K♠').odds, 5);
    assert.equal(trioOutcome(['4♠', '6♥'], '5♦').odds, 10);
    assert.equal(trioOutcome(['A♠', '3♥'], '2♦').odds, 10, 'Ass unten');
    assert.equal(trioOutcome(['A♠', 'K♥'], 'Q♦').odds, 10, 'Ass oben');
    assert.equal(trioOutcome(['K♠', '2♥'], 'A♦').odds, 0, 'nicht ums Eck');
    assert.equal(trioOutcome(['7♠', '7♥'], '7♦').odds, 30);
    assert.equal(trioOutcome(['4♠', '6♠'], '5♠').odds, 40);
    assert.equal(trioOutcome(['7♠', '7♠'], '7♠').odds, 100);
    assert.equal(trioOutcome(['7♠', '7♥'], '9♦').odds, 0);
  });

  test('Quoten: Geber platzt – mehr Karten, mehr Geld', () => {
    assert.equal(bustOutcome(['10♠', '6♥', '9♦'], 25).odds, 2);
    assert.equal(bustOutcome(['5♠', '6♥', '2♦', '10♣'], 23).odds, 2);
    assert.equal(bustOutcome(['2♠', '3♥', '4♦', '5♣', '10♣'], 24).odds, 4);
    assert.equal(bustOutcome(['2♠', '2♥', '2♦', '3♣', '4♣', '10♣'], 23).odds, 12);
    assert.equal(bustOutcome(['10♠', '9♥'], 19).odds, 0);
  });

  test('jede Runde wird zufällig eine der erlaubten Seitenwetten angeboten', () => {
    // „aus drei“ fragt zuerst das Mischen (letzter Tausch), danach die Auswahl der Wette: erst 2, dann 0
    const picks = [0, 2, 0];
    let calls = 0;
    const game = new EinundzwanzigGame((min, max) => (max === 3 ? picks[calls++ % 3] : min));
    game.addSeat('dev-a', 'Anna');
    game.start();
    assert.deepEqual(view(game).sideBet, { kind: 'bust', name: 'Geber platzt' });
    game.stackShoe(['10♠', '9♥', '8♦', '10♣']);
    game.move('bet', { seatId: seatId(game), amount: 5 });
    game.move('stand', {});
    runDealer(game);
    next(game);
    assert.equal(view(game).sideBet?.kind, 'pair');
    assert.equal(view(game).players[seatId(game)].side, 0, 'neue Runde, neue Wette');
  });

  test('Lobby: nur erlaubte Seitenwetten kommen dran; alle aus → keine', () => {
    const one = new EinundzwanzigGame(first);
    one.addSeat('dev-a', 'Anna');
    assert.equal(one.setSetting('side_pair', 0), null);
    assert.equal(one.setSetting('side_bust', 0), null);
    one.start();
    assert.equal(view(one).sideBet?.kind, 'trio');

    const none = new EinundzwanzigGame(first);
    none.addSeat('dev-a', 'Anna');
    for (const id of ['side_pair', 'side_trio', 'side_bust']) none.setSetting(id, 0);
    none.start();
    assert.equal(view(none).sideBet, null);
    assert.match(none.move('bet', { seatId: seatId(none), amount: 10, side: 2 }) ?? '', /keine Seitenwette/);
    assert.equal(none.move('bet', { seatId: seatId(none), amount: 10 }), null);
  });

  test('Paarwette: Treffer wird gleich nach dem Austeilen ausgezahlt und zählt zum Rundenergebnis', () => {
    const game = sideRound('pair', ['8♠', '10♦', '8♥', '7♣', '10♥'], 2); // Anna 8+8, Geber 17
    assert.deepEqual(me(game).sideResult, { label: 'Gemischtes Paar', payout: 14 });
    assert.equal(me(game).chips, START_CHIPS - 12 + 14);
    game.move('stand', {});
    runDealer(game);
    assert.equal(me(game).lastNet, -10 + 12, 'Hand verloren, Seitenwette 6:1');
    assert.equal(me(game).chips, START_CHIPS + 2);
  });

  test('Paarwette verloren: der Einsatz darauf ist weg', () => {
    const game = sideRound('pair', ['10♠', '10♦', '9♥', '7♣'], 3); // Anna 19, Geber 17
    assert.deepEqual(me(game).sideResult, { label: '', payout: 0 });
    game.move('stand', {});
    runDealer(game);
    assert.equal(me(game).lastNet, 10 - 3);
    assert.equal(me(game).chips, START_CHIPS + 7);
  });

  test('Dreierwette zahlt auch, wenn der Geber Blackjack hat', () => {
    const game = sideRound('trio', ['J♠', 'K♦', 'Q♥', 'A♣'], 1); // Bube-Dame + König des Gebers = Straße
    assert.equal(view(game).stage, 'result');
    assert.deepEqual(me(game).sideResult, { label: 'Straße', payout: 11 });
    assert.equal(me(game).lastNet, -10 + 10);
    assert.equal(me(game).chips, START_CHIPS);
  });

  test('Geber platzt: entscheidet sich am Ende – der Geber zieht dafür auch, wenn alle überkauft sind', () => {
    const game = sideRound('bust', ['10♠', '10♦', '6♥', '6♣', 'K♥', '9♠'], 2); // Anna 16, Geber 16
    assert.equal(me(game).sideResult, null, 'noch offen');
    game.move('hit', {}); // König → 26, überkauft
    runDealer(game); // Geber zieht 9 → 25
    assert.equal(view(game).dealer.bust, true);
    assert.deepEqual(me(game).sideResult, { label: 'Geber platzt mit 3 Karten', payout: 6 });
    assert.equal(me(game).lastNet, -10 + 4);
    assert.equal(me(game).chips, START_CHIPS - 6);
  });

  test('Geber platzt nicht: Wette verloren', () => {
    const game = sideRound('bust', ['10♠', '10♦', '9♥', '7♣'], 2);
    game.move('stand', {});
    runDealer(game);
    assert.deepEqual(me(game).sideResult, { label: '', payout: 0 });
    assert.equal(me(game).lastNet, 10 - 2);
  });

  test('Grenzen: ganze Euro, höchstens der Einsatz, nicht mehr als das Guthaben', () => {
    const game = startedGame(['Anna']);
    game.setSide('pair');
    const id = seatId(game);
    assert.match(game.move('bet', { seatId: id, amount: 10, side: 11 }) ?? '', /höchstens so hoch/);
    assert.match(game.move('bet', { seatId: id, amount: 10, side: 1.5 }) ?? '', /ganzen Euro/);
    assert.match(game.move('bet', { seatId: id, amount: 10, side: -1 }) ?? '', /ganzen Euro/);
    assert.match(game.move('bet', { seatId: id, amount: 40, side: 40 }) ?? '', /So viel Geld/);
    assert.equal(view(game).players[id].chips, START_CHIPS, 'nichts abgezogen');
  });

  test('Computer wetten nicht nebenbei; Spiel beenden gibt Einsatz und Seitenwette zurück', () => {
    const game = startedGame(['Anna', 'Ben'], { rounds: 0 });
    game.setSide('pair');
    assert.equal(game.move('bet', { seatId: seatId(game), amount: 10, side: 5 }), null);
    assert.equal(view(game).players[seatId(game)].chips, START_CHIPS - 15);
    assert.equal(game.end(), null);
    assert.equal(view(game).players[seatId(game)].chips, START_CHIPS);
  });
});
