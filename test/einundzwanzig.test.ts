import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { handValue, isBlackjack, freshShoe, type Card } from '../src/games/einundzwanzig/cards.js';
import { EinundzwanzigGame, MIN_BET, START_CHIPS } from '../src/games/einundzwanzig/game.js';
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
const bet = (game: EinundzwanzigGame, i: number, amount: number) => game.move('bet', { seatId: seatId(game, i), amount });

/** Runde mit einer Person: Karten in Ausgabereihenfolge Spieler, Geber, Spieler, Geber, danach Nachzieher. */
function dealOne(game: EinundzwanzigGame, cards: string[], amount = 10) {
  game.stackShoe(cards);
  assert.equal(bet(game, 0, amount), null);
}

/** Geber spielt zu Ende. */
function runDealer(game: EinundzwanzigGame) {
  for (let i = 0; i < 20 && view(game).stage === 'dealer'; i++) assert.equal(game.botStep(), null);
}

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
    // Ist Anna offline, darf Ben für sie setzen, damit nichts hängt
    assert.equal(game.canControl('dev-b', new Set(['dev-b']), { seatId: seatId(game, 0) }), true);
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
    assert.deepEqual(v.options, { hit: true, stand: true, double: true, split: false });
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
    assert.equal(v.stage, 'betting');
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
