// Computer-Spieler für Stichelei: rechnet durch statt zu schätzen.
//
// Er weiß nur, was eine aufmerksame Person am Tisch auch weiß: die eigene Hand, die aufgedeckten
// Karten, alle bisher gespielten Karten, die Ansagen – und wer eine Farbe nicht mehr bedienen konnte.
// Die übrigen Karten verteilt er viele Male zufällig auf die anderen, spielt jede Verteilung mit einer
// einfachen Faustregel (botBid/botCard) zu Ende und nimmt die Ansage bzw. Karte, die im Schnitt die
// meisten Punkte bringt.

import {
  botBid, botCard, playable, roundPoints, suitOf, trickWinner, isComet, isFog, type Card, type Suit,
} from './game.js';

export interface BotTable {
  /** Platz des Computers (Index in Sitzreihenfolge) und Zahl der Plätze. */
  me: number;
  seats: number;
  hand: readonly Card[];
  /** Karten auf der Hand je Platz – jetzt, vor dem eigenen Zug. */
  handSizes: readonly number[];
  trump: Suit | null;
  /** Ansagen je Platz (null = sagt noch an) und bisher gemachte Stiche. */
  bids: readonly (number | null)[];
  tricks: readonly number[];
  /** Der laufende Stich. */
  trick: readonly { seat: number; card: Card }[];
  /** Karten, die der Computer nicht kennt: weder eigene noch gespielte noch aufgedeckte. */
  unknown: readonly Card[];
  /** Farben, die ein Platz nachweislich nicht mehr hat. */
  voids: readonly (readonly string[])[];
  /** Wer nach dem Ansagen ausspielt (nur fürs Ansagen nötig). */
  leader: number;
}

/** Kleiner Zufallsgenerator mit festem Startwert: gleiche Lage → gleiche Entscheidung, die Würfel des Spiels bleiben unberührt. */
function rng(seedText: string): () => number {
  let a = 2166136261;
  for (let i = 0; i < seedText.length; i++) a = Math.imul(a ^ seedText.charCodeAt(i), 16777619);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Verteilt die unbekannten Karten zufällig auf die anderen Plätze – möglichst so, dass niemand eine Farbe bekommt, die er nicht mehr hat. */
function dealUnknown(table: BotTable, random: () => number): Card[][] {
  for (let attempt = 0; attempt < 6; attempt++) {
    const pool = [...table.unknown];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const strict = attempt < 5;
    const hands: Card[][] = Array.from({ length: table.seats }, () => []);
    hands[table.me] = [...table.hand];
    // Wer die meisten Farben nicht mehr hat, wählt zuerst
    const order = Array.from({ length: table.seats }, (_, s) => s).filter((s) => s !== table.me)
      .sort((x, y) => table.voids[y].length - table.voids[x].length);
    let ok = true;
    for (const seat of order) {
      const barred = table.voids[seat];
      for (let need = table.handSizes[seat]; need > 0; need--) {
        const at = pool.findIndex((card) => !strict || isComet(card) || isFog(card) || !barred.includes(suitOf(card)));
        if (at < 0) { ok = false; break; }
        hands[seat].push(pool.splice(at, 1)[0]);
      }
      if (!ok) break;
    }
    if (ok) return hands;
  }
  throw new Error('Karten lassen sich nicht verteilen');
}

/** So oft legt ein anderer Platz in der Probe irgendeine erlaubte Karte – Menschen spielen nicht nach Faustregel. */
const WILD = 0.15;

/** Spielt eine Verteilung mit der Faustregel zu Ende; liefert die Stiche je Platz. */
function playOut(
  hands: Card[][], trickIn: readonly { seat: number; card: Card }[], turnIn: number, tricksIn: readonly number[],
  targets: readonly number[], trump: Suit | null, me = -1, random: () => number = () => 1,
): number[] {
  const seats = hands.length;
  const tricks = [...tricksIn];
  let trick = trickIn.map((play) => ({ seatId: String(play.seat), card: play.card }));
  let turn = turnIn;
  for (;;) {
    if (trick.length === seats) {
      const winner = Number(trickWinner(trick, trump).seatId);
      tricks[winner]++;
      trick = [];
      turn = winner;
    }
    const hand = hands[turn];
    if (hand.length === 0) return tricks;
    // Die anderen spielen nicht immer nach Lehrbuch: ab und zu legen sie in der Probe irgendeine erlaubte Karte
    let card: Card;
    if (turn !== me && random() < WILD) {
      const options = playable(hand, trick);
      card = options[Math.floor(random() * options.length)];
    } else card = botCard(hand, trick, trump, tricks[turn] < targets[turn], seats);
    hand.splice(hand.indexOf(card), 1);
    trick.push({ seatId: String(turn), card });
    turn = (turn + 1) % seats;
  }
}

/** So viele Durchläufe, dass ein Zug nie spürbar lange rechnet – wenige Möglichkeiten und kurze Runden bekommen mehr. */
const runsFor = (choices: number, cardsLeft: number, seats: number) =>
  Math.max(10, Math.min(120, Math.floor(6000 / (choices * Math.max(1, cardsLeft) * seats))));

/** Welche Karte legt der Computer? */
export function chooseCard(table: BotTable): Card {
  const options = playable(table.hand, table.trick.map((play) => ({ card: play.card })));
  if (options.length === 1) return options[0];
  const random = rng(`${table.hand.join()}|${table.trick.map((p) => p.card).join()}|${table.unknown.length}`);
  const targets = table.bids.map((bid) => bid ?? 0);
  const runs = runsFor(options.length, table.hand.length, table.seats);
  const deals = Array.from({ length: runs }, () => dealUnknown(table, random));
  const rule = botCard(table.hand, table.trick.map((p) => ({ seatId: String(p.seat), card: p.card })), table.trump, table.tricks[table.me] < targets[table.me], table.seats);
  let best = rule;
  let bestScore = -Infinity;
  for (const card of options) {
    let sum = 0;
    for (const deal of deals) {
      const hands = deal.map((hand) => [...hand]);
      hands[table.me].splice(hands[table.me].indexOf(card), 1);
      const tricks = playOut(hands, [...table.trick, { seat: table.me, card }], (table.me + 1) % table.seats, table.tricks, targets, table.trump, table.me, random);
      sum += roundPoints(targets[table.me], tricks[table.me]);
    }
    // Bei Gleichstand gilt die Faustregel
    const score = sum / runs + (card === rule ? 0.01 : 0);
    if (score > bestScore) { bestScore = score; best = card; }
  }
  return best;
}

/** Wie viele Stiche sagt der Computer an? `options`: was die Ansage-Regel erlaubt. */
export function chooseBid(table: BotTable, options: readonly number[]): number {
  if (options.length === 1) return options[0];
  const guess = botBid(table.hand, table.trump, table.seats);
  // Rund um die Schätzung nachrechnen – weit daneben liegt die beste Ansage nie
  const near = options.filter((n) => Math.abs(n - guess) <= 3);
  const candidates = near.length ? near : [options.reduce((best, n) => (Math.abs(n - guess) < Math.abs(best - guess) ? n : best))];
  if (candidates.length === 1) return candidates[0];
  const random = rng(`${table.hand.join()}|${table.trump}|${table.bids.join()}`);
  const runs = runsFor(candidates.length, table.hand.length, table.seats);
  const deals = Array.from({ length: runs }, () => dealUnknown(table, random));
  let best = candidates[0];
  let bestScore = -Infinity;
  for (const bid of candidates) {
    let sum = 0;
    for (const deal of deals) {
      const hands = deal.map((hand) => [...hand]);
      // Wer noch nicht angesagt hat, sagt in der Probe nach der Faustregel an
      const targets = table.bids.map((said, seat) => (seat === table.me ? bid : said ?? botBid(hands[seat], table.trump, table.seats)));
      const tricks = playOut(hands, [], table.leader, table.tricks, targets, table.trump, table.me, random);
      sum += roundPoints(bid, tricks[table.me]);
    }
    const score = sum / runs - Math.abs(bid - guess) * 0.01;
    if (score > bestScore) { bestScore = score; best = bid; }
  }
  return best;
}
