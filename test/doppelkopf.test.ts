import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { expertCard, smartCard } from '../src/games/doppelkopf/bot.js';
import {
  botCard, DoppelkopfGame, eyesOf, fullDeck, groupOf, isCard, isTrump, playable, sortHand, trickWinner, trumpPower, type Card, type DoppelkopfView,
} from '../src/games/doppelkopf/game.js';

const ONLINE = new Set(['dev-a', 'dev-b', 'dev-c', 'dev-d']);
const first = () => 0;
const plays = (...cards: Card[]) => cards.map((card, i) => ({ seatId: String(i), card }));

/**
 * Anna, Ben, Cleo und Dora an je einem Gerät. `hands` gibt die Hände vor (in dieser Reihenfolge); Cleo gibt im
 * ersten Spiel nicht – Dora gibt, Anna spielt aus.
 */
function table({ hands = [] as Card[][], spiele = 4, neunen = 1, dulle = 0, sonder = 1 } = {}) {
  const game = new DoppelkopfGame(first);
  for (const [i, name] of ['Anna', 'Ben', 'Cleo', 'Dora'].entries()) game.addSeat(`dev-${'abcd'[i]}`, name);
  assert.equal(game.setSetting('spiele', spiele), null);
  assert.equal(game.setSetting('neunen', neunen), null);
  assert.equal(game.setSetting('dulle', dulle), null);
  assert.equal(game.setSetting('sonder', sonder), null);
  stack(game, hands);
  assert.equal(game.start(), null);
  const [a, b, c, d] = game.seats.map((s) => s.id);
  return { game, a, b, c, d };
}
/** Hände reihum als Stapel: erste Karte an die Person links vom Geber, usw. */
function stack(game: DoppelkopfGame, hands: Card[][]) {
  const deck: Card[] = [];
  for (let i = 0; i < Math.max(0, ...hands.map((h) => h.length)); i++) for (const hand of hands) if (hand[i]) deck.push(hand[i]);
  game.stackDeck(...deck);
}
const view = (game: DoppelkopfGame, viewer = 'dev-a') => game.view(ONLINE, viewer) as unknown as DoppelkopfView & { phase: string; currentSeatId: string | null };
const play = (game: DoppelkopfGame, card: unknown) => game.move('play', { card });
/** Spielt das laufende Spiel zu Ende: Jede Person legt ihre erste erlaubte Karte. */
function finish(game: DoppelkopfGame) {
  for (let guard = 0; guard < 60; guard++) {
    const seat = game.currentSeat();
    if (!seat) return;
    const v = game.view(ONLINE, seat.ownerId) as unknown as DoppelkopfView;
    assert.equal(play(game, v.playable[0]), null);
  }
}

describe('Doppelkopf: Karten und Stiche', () => {
  test('48 Karten, jede doppelt, zusammen 240 Augen – ohne Neunen 40', () => {
    const deck = fullDeck();
    assert.equal(deck.length, 48);
    assert.equal(new Set(deck).size, 48);
    assert.equal(deck.reduce((sum, card) => sum + eyesOf(card), 0), 240);
    assert.equal(fullDeck(false).length, 40);
    assert.equal(fullDeck(false).reduce((sum, card) => sum + eyesOf(card), 0), 240);
    assert.ok(isCard('HTa') && isCard('C9b') && !isCard('HT') && !isCard('X9a') && !isCard(7));
  });

  test('Trumpf: Herz-Zehn ganz oben, dann Damen, Buben und Karo – 26 von 48 Karten', () => {
    assert.equal(fullDeck().filter(isTrump).length, 26);
    const order = ['D9a', 'DKa', 'DTa', 'DAa', 'DJa', 'HJa', 'SJa', 'CJa', 'DQa', 'HQa', 'SQa', 'CQa', 'HTa'];
    assert.deepEqual([...order].sort((x, y) => trumpPower(x) - trumpPower(y)), order);
    assert.deepEqual(['CAa', 'STa', 'HAa', 'HKa', 'H9a'].map(isTrump), [false, false, false, false, false]);
    assert.deepEqual([groupOf('HTa'), groupOf('HAa'), groupOf('CQa'), groupOf('C9a'), groupOf('D9a')], ['T', 'H', 'T', 'C', 'T']);
  });

  test('bedienen: Trumpf auf Trumpf, Farbe auf Farbe – Damen und Buben gehören nicht zu ihrer Farbe', () => {
    const hand = ['CQa', 'D9a', 'CAa', 'C9a', 'SKa'];
    assert.deepEqual(playable(hand, []), hand);
    assert.deepEqual(playable(hand, plays('CTa')), ['CAa', 'C9a']);
    assert.deepEqual(playable(hand, plays('HJa')), ['CQa', 'D9a']);
    assert.deepEqual(playable(hand, plays('HAa')), hand, 'kein Herz: alles geht');
  });

  test('wer sticht: höchster Trumpf, sonst höchste Karte der Farbe; von zwei gleichen die erste', () => {
    assert.equal(trickWinner(plays('CAa', 'CTa', 'CKa', 'C9a')).card, 'CAa');
    assert.equal(trickWinner(plays('C9a', 'CKa', 'CTa', 'SAa')).card, 'CTa', 'Pik-Ass bedient nicht');
    assert.equal(trickWinner(plays('CAa', 'D9a', 'CTa', 'C9a')).card, 'D9a', 'der kleinste Trumpf sticht jede Farbe');
    assert.equal(trickWinner(plays('DAa', 'CJa', 'DQa', 'HTa')).card, 'HTa');
    assert.equal(trickWinner(plays('CAa', 'CAb', 'C9a', 'C9b')).card, 'CAa');
    assert.equal(trickWinner(plays('HTa', 'HTb', 'D9a', 'D9b')).card, 'HTa');
    assert.equal(trickWinner(plays('HTa', 'HTb', 'D9a', 'D9b'), true).card, 'HTb', 'mit der Regel sticht die zweite Herz-Zehn');
    assert.equal(trickWinner(plays('CQa', 'CQb', 'D9a', 'D9b'), true).card, 'CQa', 'die Regel gilt nur für Herz-Zehnen');
  });

  test('die Hand ist sortiert: Trümpfe von oben, dann Kreuz, Pik, Herz', () => {
    assert.deepEqual(sortHand(['H9a', 'CAa', 'D9a', 'HTa', 'SKa', 'CJa', 'C9a', 'CQa']), ['HTa', 'CQa', 'CJa', 'D9a', 'CAa', 'C9a', 'SKa', 'H9a']);
  });
});

/** Vier Hände mit je zwölf Karten: Anna und Cleo halten je eine Kreuz-Dame. */
const NORMAL: Card[][] = [
  ['CQa', 'HTa', 'DAa', 'DJa', 'D9a', 'CAa', 'CTa', 'C9a', 'SAa', 'SKa', 'HAa', 'H9a'],
  ['HTb', 'SQa', 'HQa', 'CJa', 'DKa', 'CAb', 'CKa', 'S9a', 'STa', 'HKa', 'H9b', 'D9b'],
  ['CQb', 'DQa', 'SJa', 'HJa', 'DTa', 'CTb', 'C9b', 'SAb', 'SKb', 'HAb', 'DAb', 'DKb'],
  ['SQb', 'HQb', 'DQb', 'CJb', 'SJb', 'HJb', 'DJb', 'DTb', 'CKb', 'STb', 'S9b', 'HKb'],
];

describe('Doppelkopf: Parteien, Hochzeit und Abrechnung', () => {
  test('zu viert, zwölf Karten für alle; die eigene Hand sieht nur, wem sie gehört', () => {
    const { game, a, b, d } = table({ hands: NORMAL });
    const v = view(game);
    assert.deepEqual([v.stage, v.game, v.games, v.dealerSeatId, v.currentSeatId], ['play', 1, 4, d, a]);
    assert.deepEqual(Object.values(v.hands).map((h) => h.count), [12, 12, 12, 12]);
    assert.deepEqual(v.hands[a].cards, sortHand([...NORMAL[0]]));
    assert.equal(v.hands[b].cards, null);
    assert.deepEqual(view(game, 'dev-b').hands[b].cards, sortHand([...NORMAL[1]]));
    assert.deepEqual(view(game, 'dev-b').playable, [], 'Ben ist nicht dran');
    assert.equal(v.playable.length, 12);
    assert.match(new DoppelkopfGame().start() ?? '', /4|vier/i);
  });

  test('wer zu wem gehört, zeigt sich erst mit den Kreuz-Damen', () => {
    const { game, a, b, c, d } = table({ hands: NORMAL });
    assert.deepEqual(view(game).parties, { [a]: 're', [b]: null, [c]: null, [d]: null }, 'Anna kennt nur sich');
    assert.deepEqual(view(game, 'dev-b').parties, { [a]: null, [b]: 'kontra', [c]: null, [d]: null });
    assert.match(play(game, 'XXa') ?? '', /hast du nicht/);
    assert.match(play(game, 'HTb') ?? '', /hast du nicht/);
    // Anna spielt die Kreuz-Dame aus: Jetzt wissen alle, dass sie Re ist
    assert.equal(play(game, 'CQa'), null);
    assert.deepEqual(view(game, 'dev-b').parties, { [a]: 're', [b]: 'kontra', [c]: null, [d]: null });
    assert.match(play(game, 'CAb') ?? '', /Trumpf bedienen/);
    assert.equal(play(game, 'HTb'), null);
    // Cleo legt die zweite Kreuz-Dame: Damit sind alle Parteien bekannt
    assert.equal(play(game, 'CQb'), null);
    assert.deepEqual(view(game, 'dev-d').parties, { [a]: 're', [b]: 'kontra', [c]: 're', [d]: 'kontra' });
    assert.equal(play(game, 'DTb'), null);
    const v = view(game);
    assert.deepEqual([v.lastTrick?.winnerSeatId, v.lastTrick?.eyes, v.currentSeatId], [b, 26, b]);
    assert.deepEqual(v.tricks, { [a]: 0, [b]: 1, [c]: 0, [d]: 0 });
    assert.match(play(game, 'CAa') ?? '', /hast du nicht/, 'Ben ist dran, nicht Anna');
    assert.equal(play(game, 'CAb'), null);
    assert.match(play(game, 'SAb') ?? '', /Farbe bedienen/);
  });

  test('Abrechnung: Augen je Partei, 121 gewinnen, die Summe der Punkte am Tisch ist null', () => {
    const { game } = table({ hands: NORMAL });
    finish(game);
    const v = view(game);
    assert.equal(v.stage, 'scored');
    const r = v.history[0];
    assert.equal(r.eyes.re + r.eyes.kontra, 240);
    assert.equal(r.winner, r.eyes.re >= 121 ? 're' : 'kontra');
    assert.deepEqual([r.re.length, r.kontra.length, r.solo, r.wedding], [2, 2, false, false]);
    assert.equal(r.lines[0].text, 'Gewonnen');
    assert.equal(r.lines.some((l) => l.text === 'Gegen die Alten'), r.winner === 'kontra');
    assert.equal(r.value, r.lines.reduce((sum, l) => sum + (l.party === r.winner ? 1 : -1), 0));
    assert.equal(Object.values(r.delta).reduce((x, y) => x + y, 0), 0);
    for (const id of r[r.winner]) assert.equal(r.delta[id], r.value);
    assert.deepEqual(v.scores, r.delta);
    assert.ok(Object.values(v.parties).every((p) => p !== null), 'nach dem Spiel liegen alle Parteien offen');
    // Weiter geht es, sobald jemand bestätigt; die nächste Person gibt
    assert.equal(view(game).currentSeatId, null);
    assert.equal(game.move('next', { seatId: game.seats[1].id }), null);
    assert.deepEqual([view(game).game, view(game).dealerSeatId, view(game).currentSeatId], [2, game.seats[0].id, game.seats[1].id]);
  });

  test('Sonderpunkte: Fuchs gefangen, Doppelkopf und Karlchen', () => {
    // Stich 1: Anna (Re) spielt den Fuchs, Ben (Kontra) sticht mit der Herz-Zehn, Cleo und Dora schmieren: 11+10+10+10
    const hands: Card[][] = [
      ['DAa', 'CQa', ...NORMAL[0].filter((c) => !['DAa', 'CQa'].includes(c))],
      ['HTb', ...NORMAL[1].filter((c) => c !== 'HTb')],
      ['DTa', ...NORMAL[2].filter((c) => c !== 'DTa')],
      ['DTb', ...NORMAL[3].filter((c) => c !== 'DTb')],
    ];
    const { game, b } = table({ hands });
    for (const card of ['DAa', 'HTb', 'DTa', 'DTb']) assert.equal(play(game, card), null);
    assert.deepEqual([view(game).lastTrick?.winnerSeatId, view(game).lastTrick?.eyes], [b, 41]);
    finish(game);
    const r = view(game).history[0];
    assert.ok(r.lines.some((l) => l.text === 'Fuchs gefangen' && l.party === 'kontra'), JSON.stringify(r.lines));
    assert.ok(r.lines.some((l) => l.text === 'Doppelkopf' && l.party === 'kontra'));
    assert.equal(Object.values(r.delta).reduce((x, y) => x + y, 0), 0);
    assert.equal(view(game).specials, true);

    // Klassisch ohne Sonderpunkte: dieselben Karten, aber nur Gewonnen, gegen die Alten, keine 90/60/30, schwarz
    const plain = table({ hands, sonder: 0 }).game;
    assert.equal(view(plain).specials, false);
    for (const card of ['DAa', 'HTb', 'DTa', 'DTb']) assert.equal(play(plain, card), null);
    finish(plain);
    const p = view(plain).history[0];
    assert.deepEqual([p.winner, p.eyes], [r.winner, r.eyes], 'das Spiel selbst läuft gleich');
    assert.ok(p.lines.every((l) => /^(Gewonnen|Gegen die Alten|Keine (90|60|30)|Schwarz)$/.test(l.text)), JSON.stringify(p.lines));
    assert.deepEqual(p.lines, r.lines.filter((l) => !['Fuchs gefangen', 'Doppelkopf', 'Karlchen'].includes(l.text)));
    assert.equal(p.value, p.lines.length);
    assert.equal(Object.values(p.delta).reduce((x, y) => x + y, 0), 0);
  });

  test('Karlchen: Der Kreuz-Bube gewinnt den letzten Stich', () => {
    // Letzter Stich: Alle halten nur noch eine Karte, Ben den Kreuz-Buben
    const { game, b } = table({ hands: NORMAL });
    const g = game as unknown as { hands: Map<string, Card[]> };
    for (const [i, cards] of [['D9a'], ['CJa'], ['DKb'], ['DTb']].entries()) g.hands.set(game.seats[i].id, cards);
    finish(game);
    const r = view(game).history[0];
    assert.equal(view(game).lastTrick?.winnerSeatId, b);
    assert.ok(r.lines.some((l) => l.text === 'Karlchen' && l.party === 'kontra'), JSON.stringify(r.lines));
    assert.ok(r.lines.some((l) => l.text === 'Schwarz'), 'Re hat keinen Stich gemacht');
    assert.ok(['Keine 90', 'Keine 60', 'Keine 30'].every((text) => r.lines.some((l) => l.text === text)));
  });

  test('Hochzeit: Wer beide Kreuz-Damen hält, bekommt als Partner, wer zuerst einen der ersten drei Stiche gewinnt', () => {
    const hands: Card[][] = [[], NORMAL[1], [], NORMAL[3]];
    // Anna hält beide Kreuz-Damen, Cleo dafür Annas Herz-Neun
    hands[0] = ['CQa', 'CQb', 'HTa', 'DAa', 'DJa', 'D9a', 'CAa', 'CTa', 'C9a', 'SAa', 'SKa', 'HAa'];
    hands[2] = ['H9a', 'DQa', 'SJa', 'HJa', 'DTa', 'CTb', 'C9b', 'SAb', 'SKb', 'HAb', 'DAb', 'DKb'];
    const { game, a, b, c, d } = table({ hands });
    assert.deepEqual(view(game, 'dev-d').wedding, { seatId: a, partnerSeatId: null, solo: false, open: true });
    assert.deepEqual(view(game, 'dev-d').parties, { [a]: 're', [b]: null, [c]: null, [d]: 'kontra' }, 'die Hochzeit ist angesagt');
    // Stich 1 gewinnt Anna selbst (Kreuz-Ass), Stich 2 Ben mit der Herz-Zehn → Ben spielt mit Anna
    for (const card of ['CAa', 'CAb', 'CTb', 'CKb']) assert.equal(play(game, card), null);
    assert.equal(view(game).wedding?.open, true);
    for (const card of ['D9a', 'HTb', 'DTa', 'DTb']) assert.equal(play(game, card), null);
    assert.deepEqual(view(game, 'dev-d').wedding, { seatId: a, partnerSeatId: b, solo: false, open: false });
    assert.deepEqual(view(game, 'dev-d').parties, { [a]: 're', [b]: 're', [c]: 'kontra', [d]: 'kontra' });
    finish(game);
    const r = view(game).history[0];
    assert.deepEqual([r.re, r.kontra, r.wedding, r.solo], [[a, b], [c, d], true, false]);
  });

  test('Hochzeit: Eine ausgespielte Kreuz-Dame verrät noch nicht, wer mitspielt', () => {
    const hands: Card[][] = [[], NORMAL[1], [], NORMAL[3]];
    hands[0] = ['CQa', 'CQb', 'HTa', 'DAa', 'DJa', 'D9a', 'CAa', 'CTa', 'C9a', 'SAa', 'SKa', 'HAa'];
    hands[2] = ['H9a', 'DQa', 'SJa', 'HJa', 'DTa', 'CTb', 'C9b', 'SAb', 'SKb', 'HAb', 'DAb', 'DKb'];
    const { game, a, b, c, d } = table({ hands });
    assert.equal(play(game, 'CQa'), null);
    assert.deepEqual(view(game, 'dev-d').parties, { [a]: 're', [b]: null, [c]: null, [d]: 'kontra' });
  });

  test('Hochzeit ohne Partner: Gewinnt die Person die ersten drei Stiche selbst, spielt sie allein – das zählt dreifach', () => {
    const { game, a } = table({ hands: NORMAL });
    const g = game as unknown as { hands: Map<string, Card[]>; party: Map<string, string>; wedding: unknown; shown: Set<string> };
    // Anna hält alles Hohe: beide Kreuz-Damen und beide Herz-Zehnen
    const high = ['HTa', 'HTb', 'CQa', 'CQb'];
    g.hands.set(game.seats[0].id, [...high]);
    g.hands.set(game.seats[1].id, ['D9a', 'D9b', 'DKa', 'DKb']);
    g.hands.set(game.seats[2].id, ['DTa', 'DJa', 'HJa', 'SJa']);
    g.hands.set(game.seats[3].id, ['DTb', 'DJb', 'HJb', 'SJb']);
    g.party = new Map(game.seats.map((s, i) => [s.id, i === 0 ? 're' : 'kontra']));
    g.wedding = { seatId: a, partnerSeatId: null, solo: false, open: true };
    finish(game);
    const v = view(game);
    assert.deepEqual(v.wedding, { seatId: a, partnerSeatId: null, solo: true, open: false });
    const r = v.history[0];
    // Mit den wenigen Karten dieses Tests kommt Anna nicht auf 121 Augen: Sie verliert – und zahlt an alle drei
    assert.deepEqual([r.re, r.solo, r.winner], [[a], true, 'kontra']);
    assert.equal(r.delta[a], -3 * r.value);
    assert.ok(r.kontra.every((id) => r.delta[id] === r.value));
    assert.equal(Object.values(r.delta).reduce((x, y) => x + y, 0), 0);
    assert.ok(!r.lines.some((l) => ['Doppelkopf', 'Fuchs gefangen', 'Karlchen', 'Gegen die Alten'].includes(l.text)), 'im Solo keine Sonderpunkte');
  });

  test('nach dem letzten Spiel ist Schluss; die Rangfolge geht nach Punkten', () => {
    const { game } = table({ hands: NORMAL, spiele: 4 });
    for (let n = 0; n < 4; n++) {
      finish(game);
      if (n < 3) assert.equal(game.move('next', { seatId: game.seats[0].id }), null);
    }
    const v = view(game);
    assert.equal(v.phase, 'finished');
    assert.equal(v.history.length, 4);
    assert.equal(v.ranking.length, 4);
    assert.deepEqual(v.ranking.map((r) => r.total), [...v.ranking.map((r) => r.total)].sort((x, y) => y - x));
    assert.equal(Object.values(v.scores).reduce((x, y) => x + y, 0), 0);
  });

  test('ohne Neunen: 40 Karten, zehn für jede Person', () => {
    const { game } = table({ neunen: 0 });
    const v = view(game);
    assert.deepEqual(Object.values(v.hands).map((h) => h.count), [10, 10, 10, 10]);
    assert.ok(v.hands[game.seats[0].id].cards!.every((card) => card[1] !== '9'));
    assert.equal(v.nines, false);
  });
});

describe('Doppelkopf: Computer-Stufen', () => {
  /** Zufall mit festem Startwert – so sind die Vergleiche wiederholbar. */
  const seeded = (seed: number) => (min: number, max: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return min + Math.floor((seed / 2147483648) * (max - min));
  };
  const ex = { me: 'x', gone: [] as Card[], secondDulle: false, seats: ['x', 'p', 'q', 'r'] };

  test('Einstellung: Leicht, Mittel (Standard) und Stark – jede Stufe spielt eine Partie regelgerecht zu Ende', () => {
    for (const level of [0, 1, 2]) {
      const game = new DoppelkopfGame(seeded(7 + level));
      game.addSeat('dev-a', 'Anna');
      for (let i = 0; i < 3; i++) game.addBot('dev-a');
      assert.equal(game.settings.computer, 1);
      assert.equal(game.setSetting('computer', level), null);
      assert.equal(game.setSetting('spiele', 4), null);
      assert.equal(game.start(), null);
      for (let guard = 0; guard < 400 && game.phase === 'playing'; guard++) {
        const seat = game.currentSeat();
        if (!seat) assert.equal(game.move('next', { seatId: game.seats[0].id }), null);
        else if (seat.bot) assert.equal(game.botStep(), null, `Stufe ${level}`);
        else assert.equal(play(game, (game.view(ONLINE, 'dev-a') as unknown as DoppelkopfView).playable[0]), null);
      }
      assert.equal(game.phase, 'finished');
      for (const r of (game.view(ONLINE, 'dev-a') as unknown as DoppelkopfView).history) assert.equal(r.eyes.re + r.eyes.kontra, 240);
    }
  });

  test('Mittel – Ausspielen: frisches Ass aus kurzer Farbe, Herz zuletzt; Re zieht Trumpf mit einem Buben, Kontra spielt kleines Fehl', () => {
    assert.equal(expertCard({ ...ex, hand: ['CQa', 'D9a', 'HAa', 'SAa', 'SKa', 'CAa'], trick: [], parties: { x: 're' } }), 'CAa', 'das blanke Ass zuerst');
    assert.equal(expertCard({ ...ex, hand: ['D9a', 'HAa', 'H9a'], trick: [], parties: { x: 'kontra' } }), 'HAa');
    // Alle Farben liefen schon: Re zieht Trumpf – nicht mit Fuchs, Zehn oder dem Kreuz-Buben
    const gone: Card[] = ['C9a', 'S9a', 'H9a'];
    assert.equal(expertCard({ ...ex, gone, hand: ['CQa', 'CJa', 'SJa', 'DAa', 'DTa', 'SAa'], trick: [], parties: { x: 're' } }), 'SJa');
    assert.equal(expertCard({ ...ex, gone, hand: ['DJa', 'DAa', 'STa', 'SKa', 'CKa', 'CKb'], trick: [], parties: { x: 'kontra' } }), 'SKa', 'Kontra: wenig Augen, kurze Farbe');
  });

  test('Mittel – dem Partner schmieren: der Fuchs zuerst; ist der Stich nicht sicher, bleiben die Augen auf der Hand', () => {
    const mates = { x: 're' as const, p: 're' as const, q: 'kontra' as const, r: 'kontra' as const };
    // Partner liegt mit der Herz-Zehn vorn, ich bin Letzter: Fuchs nach Hause
    const high = [{ seatId: 'q', card: 'DJa' }, { seatId: 'p', card: 'HTa' }, { seatId: 'r', card: 'D9a' }];
    assert.equal(expertCard({ ...ex, hand: ['DAa', 'DTa', 'DKa', 'CQa'], trick: high, parties: mates }), 'DAa');
    // Partner liegt nur mit dem Karo-Buben vorn und ein Gegner kommt noch: nichts verschenken
    const thin = [{ seatId: 'p', card: 'DJa' }];
    assert.equal(expertCard({ ...ex, hand: ['DAa', 'DTa', 'D9a', 'CQa'], trick: thin, parties: mates }), 'D9a');
    // Erster Lauf einer Farbe, Partnerin hat das Ass gelegt: die Zehn dazu
    const first = [{ seatId: 'p', card: 'CAa' }];
    assert.equal(expertCard({ ...ex, hand: ['CTa', 'C9a', 'HTa'], trick: first, parties: mates }), 'CTa');
  });

  test('Mittel – stechen: hinten billig und am liebsten mit Augen, im ersten Lauf mit dem Fuchs, später in der Mitte hoch', () => {
    const foes = { x: 're' as const, p: 'kontra' as const, q: 'kontra' as const, r: null };
    const full = [{ seatId: 'p', card: 'SAa' }, { seatId: 'q', card: 'STa' }, { seatId: 'r', card: 'SKa' }];
    assert.equal(expertCard({ ...ex, hand: ['DAa', 'DJa', 'CQa', 'H9a'], trick: full, parties: foes }), 'DAa', 'als Letzter: der Fuchs sticht und kommt heim');
    // Pik läuft zum ersten Mal, zwei kommen noch: klein einstechen – mit dem Fuchs
    const fresh = [{ seatId: 'p', card: 'SAa' }];
    assert.equal(expertCard({ ...ex, hand: ['DAa', 'D9a', 'CQa', 'H9a'], trick: fresh, parties: foes }), 'DAa');
    // Pik lief schon: Jetzt kann hinten jemand überstechen – mit einer Dame hoch, die Herz-Zehn bleibt
    assert.equal(expertCard({ ...ex, gone: ['S9a', 'S9b', 'SKb', 'STb', 'SAa'], hand: ['DAa', 'D9a', 'SQa', 'HTa', 'H9a'], trick: fresh, parties: foes }), 'SQa');
    // Nichts zu holen: die wertloseste Karte weg, der Fuchs bleibt
    const top = [{ seatId: 'p', card: 'HTa' }, { seatId: 'q', card: 'DKa' }, { seatId: 'r', card: 'D9a' }];
    assert.equal(expertCard({ ...ex, hand: ['DAa', 'DKb', 'CQa'], trick: top, parties: foes }), 'DKb');
  });

  test('Stark rechnet mit dem, was am Tisch bekannt ist – und legt immer eine erlaubte Karte', () => {
    const hand: Card[] = ['CQa', 'HTa', 'DJa', 'D9a', 'CAa', 'CKa', 'SAa', 'S9a', 'HAa', 'H9a', 'DKa', 'SJa'];
    const table = {
      ...ex, hand, trick: [], parties: { x: 're' as const, p: null, q: null, r: null }, counts: { x: 12, p: 12, q: 12, r: 12 }, voids: {}, eyes: {},
      nines: true, specials: true, wedding: null, samples: 12, random: seeded(3),
    };
    assert.ok(hand.includes(smartCard(table)));
    // Bedienen bleibt Pflicht, auch wenn gerechnet wird
    const led = { ...table, trick: [{ seatId: 'r', card: 'S9b' }], gone: ['S9b'], counts: { x: 12, p: 12, q: 12, r: 11 } };
    assert.ok(['SAa', 'S9a'].includes(smartCard(led)));
    // Kurz vor Schluss, wenige Karten unbekannt: Auch dann kommt eine erlaubte Karte – Trumpf muss bedient werden
    const end = {
      ...table, hand: ['CJa', 'D9a', 'CAa'] as Card[], counts: { x: 3, p: 3, q: 3, r: 2 },
      parties: { x: 're' as const, p: 're' as const, q: 'kontra' as const, r: 'kontra' as const },
      trick: [{ seatId: 'r', card: 'DJa' }],
      gone: fullDeck().filter((c) => !['CJa', 'D9a', 'CAa', 'DKa', 'H9a', 'S9a', 'C9a', 'D9b', 'HKa', 'SKa', 'CKa'].includes(c)),
      eyes: { x: 60, p: 60, q: 50, r: 50 }, samples: 8,
    };
    assert.ok(['CJa', 'D9a'].includes(smartCard(end)));
  });

  test('Mittel ist über viele Spiele besser als Leicht (fester Zufall)', () => {
    // Plätze 1 und 3 spielen Mittel, 2 und 4 Leicht; die Parteien wechseln mit den Karten
    const random = seeded(11);
    const game = new DoppelkopfGame(random);
    for (const name of ['Anna', 'Ben', 'Cleo', 'Dora']) game.addSeat(`dev-${name}`, name);
    assert.equal(game.setSetting('spiele', 16), null);
    const inner = game as unknown as {
      hands: Map<string, Card[]>; trick: { seatId: string; card: Card }[]; gone: Card[]; voids: Map<string, Set<string>>; hints: Map<string, 're' | 'kontra'>;
      partiesFor(id: string): Record<string, 're' | 'kontra' | null>;
    };
    const total = [0, 0];
    for (let match = 0; match < 12; match++) {
      assert.equal(match ? game.restart() ?? game.start() : game.start(), null);
      for (let guard = 0; guard < 2000 && game.phase === 'playing'; guard++) {
        const seat = game.currentSeat();
        if (!seat) {
          assert.equal(game.move('next', { seatId: game.seats[0].id }), null);
          continue;
        }
        const table = { hand: inner.hands.get(seat.id)!, trick: inner.trick, me: seat.id, parties: inner.partiesFor(seat.id), gone: inner.gone, secondDulle: false };
        const card = game.seats.indexOf(seat) % 2 ? botCard(table) : expertCard({
          ...table, seats: game.seats.map((s) => s.id),
          voids: Object.fromEntries(game.seats.map((s) => [s.id, [...inner.voids.get(s.id)!]])),
          hints: Object.fromEntries(game.seats.map((s) => [s.id, s.id === seat.id ? null : inner.hints.get(s.id) ?? null])),
        });
        assert.equal(play(game, card), null);
      }
      const scores = (game.view(ONLINE, 'dev-Anna') as unknown as DoppelkopfView).scores;
      game.seats.forEach((seat, i) => { total[i % 2] += scores[seat.id]; });
    }
    assert.ok(total[0] > total[1] + 20, `Mittel ${total[0]} : Leicht ${total[1]}`);
  });
});

describe('Doppelkopf: Computer-Gegner', () => {
  const base = { me: 'x', gone: [] as Card[], secondDulle: false };
  test('legt nur erlaubte Karten und spielt eine ganze Partie zu Ende', () => {
    const game = new DoppelkopfGame(() => 0);
    game.addSeat('dev-a', 'Anna');
    for (let i = 0; i < 3; i++) game.addBot('dev-a');
    assert.equal(game.setSetting('spiele', 4), null);
    assert.equal(game.start(), null);
    for (let guard = 0; guard < 400 && game.phase === 'playing'; guard++) {
      const seat = game.currentSeat();
      if (!seat) assert.equal(game.move('next', { seatId: game.seats[0].id }), null);
      else if (seat.bot) assert.equal(game.botStep(), null);
      else assert.equal(play(game, (game.view(ONLINE, 'dev-a') as unknown as DoppelkopfView).playable[0]), null);
    }
    assert.equal(game.phase, 'finished');
    const v = game.view(ONLINE, 'dev-a') as unknown as DoppelkopfView;
    assert.equal(v.history.length, 4);
    for (const r of v.history) assert.equal(r.eyes.re + r.eyes.kontra, 240);
  });

  test('spielt ein frisches Ass aus, schmiert der eigenen Partei und sticht als Letzter so billig wie möglich', () => {
    assert.equal(botCard({ ...base, hand: ['CQa', 'D9a', 'SAa', 'SKa', 'H9a'], trick: [], parties: { x: 're' } }), 'SAa');
    // Pik wurde schon gespielt: Re zieht lieber Trumpf, Kontra spielt Fehl
    assert.equal(botCard({ ...base, gone: ['S9a'], hand: ['CQa', 'DJa', 'D9a', 'SAa', 'H9a'], trick: [], parties: { x: 're' } }), 'DJa');
    assert.equal(botCard({ ...base, gone: ['S9a'], hand: ['DJa', 'D9a', 'SAa', 'H9a'], trick: [], parties: { x: 'kontra' } }), 'H9a');
    // Die Partnerin liegt als Vorletzte sicher vorn: die Zehn dazu, nicht die Neun
    const trick = [{ seatId: 'p', card: 'CAa' }, { seatId: 'q', card: 'C9a' }, { seatId: 'r', card: 'CKa' }];
    assert.equal(botCard({ ...base, hand: ['CTa', 'C9b', 'HTa'], trick, parties: { x: 're', p: 're', q: 'kontra', r: 'kontra' } }), 'CTa');
    // Die Gegenseite liegt vorn, kein Kreuz mehr: mit dem kleinsten Trumpf stechen, der reicht
    assert.equal(botCard({ ...base, hand: ['HTa', 'DJa', 'D9a', 'SAa'], trick, parties: { x: 're', p: 'kontra', q: null, r: null } }), 'D9a');
    // Nichts zu holen: die wertloseste Karte weg
    const high = [{ seatId: 'p', card: 'HTa' }, { seatId: 'q', card: 'D9a' }, { seatId: 'r', card: 'DKa' }];
    assert.equal(botCard({ ...base, hand: ['DAa', 'D9b', 'CQa'], trick: high, parties: { x: 'kontra', p: null, q: null, r: null } }), 'D9b');
  });
});
