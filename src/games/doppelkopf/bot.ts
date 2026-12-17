// Stärkere Computer-Spieler für Doppelkopf.
//
// „Mittel“ (expertCard) spielt nach den gängigen Faustregeln guter Runden: frische Asse zuerst, Re zieht Trumpf,
// Kontra spielt Fehl, dem Partner wird geschmiert (der Fuchs zuerst), in der Mitte hoch und hinten billig
// gestochen, kurze Farben werden blank gemacht, Herz-Zehn und Karlchen aufgehoben.
// „Stark“ (smartCard) rechnet zusätzlich durch: Er weiß nur, was eine aufmerksame Person am Tisch auch weiß –
// die eigene Hand, alle gespielten Karten, die Parteien, die sich gezeigt haben, und wer Trumpf oder eine Farbe
// nicht mehr bedienen konnte. Die übrigen Karten verteilt er viele Male zufällig auf die anderen, spielt jede
// Verteilung mit den Faustregeln zu Ende und nimmt die Karte, die im Schnitt am meisten bringt.
// In fremde Hände schaut keiner von beiden.

import {
  eyesOf, faceOf, fullDeck, groupOf, isTrump, playable, rankOf, suitOf, trickWinner, trumpPower,
  type BotTable, type Card, type Party,
} from './game.js';
import { shuffle, type Random } from '../table.js';

export interface ExpertTable extends BotTable {
  /** Sitzreihenfolge – daraus ergibt sich, wer in diesem Stich noch kommt. */
  seats?: readonly string[];
  /** Was ein Platz nachweislich nicht mehr hat: 'T' (Trumpf) oder eine Farbe. */
  voids?: Record<string, readonly string[]>;
  /** Vermutete Partei eines Platzes, solange sie sich nicht gezeigt hat (wer Trumpf anspielt, ist meist Re). */
  hints?: Record<string, Party | null>;
  nines?: boolean;
  /** Zählen Fuchs, Doppelkopf und Karlchen? */
  specials?: boolean;
}

const JACK = 4; // trumpPower des Karo-Buben: ab hier beginnen die Bildtrümpfe
const QUEEN = 8;

/** Karte nach den Faustregeln guter Runden. */
export function expertCard(table: ExpertTable): Card {
  const { hand, trick, me, parties, gone, secondDulle } = table;
  const options = playable(hand, trick);
  if (options.length === 1) return options[0];
  const specials = table.specials ?? true;
  const mine = parties[me];
  const side = (seat: string) => parties[seat] ?? table.hints?.[seat] ?? null;
  const known = new Set([...hand, ...gone]);
  const outside = fullDeck(table.nines ?? true).filter((card) => !known.has(card));
  // `gone` enthält auch den laufenden Stich – für „lief die Farbe schon?“ zählt nur, was davor war
  const before = gone.slice(0, Math.max(0, gone.length - trick.length));
  const ran = (suit: string) => before.some((card) => !isTrump(card) && suitOf(card) === suit);
  const own = (suit: string) => hand.filter((card) => !isTrump(card) && suitOf(card) === suit).length;
  const fox = (card: Card) => faceOf(card) === 'DA';
  const picture = (card: Card) => trumpPower(card) >= JACK;
  // Abwerfen: wenig Augen zuerst, einzelne Karten einer Farbe bevorzugt (blank machen), Trümpfe zuletzt und von unten
  const cost = (card: Card) => (isTrump(card) ? 1000 + trumpPower(card) * 20 + eyesOf(card) : eyesOf(card) * 3 - (own(suitOf(card)) === 1 && eyesOf(card) < 10 ? 2 : 0));
  const cheap = [...options].sort((x, y) => cost(x) - cost(y));

  if (trick.length === 0) {
    // 1. Ein Ass in einer Farbe, die noch nicht lief – kurze Farbe zuerst, Herz zuletzt (dort sind weniger Karten im Spiel)
    const aces = options.filter((card) => !isTrump(card) && rankOf(card) === 'A' && !ran(suitOf(card)));
    if (aces.length) {
      const rate = (card: Card) => own(suitOf(card)) + (suitOf(card) === 'H' ? 3 : 0) - (hand.filter((c) => faceOf(c) === faceOf(card)).length > 1 ? 1 : 0);
      return aces.sort((x, y) => rate(x) - rate(y))[0];
    }
    const trumps = options.filter(isTrump).sort((x, y) => trumpPower(x) - trumpPower(y));
    const plain = options.filter((card) => !isTrump(card));
    // 2. Re zieht Trumpf: mit einem Buben (den Kreuz-Buben fürs Ende aufheben), nie mit Fuchs oder Karo-Zehn
    if (mine === 're' && trumps.length) {
      const keep = (card: Card) => specials && faceOf(card) === 'CJ' && hand.length > 1;
      const order = (card: Card) => {
        const power = trumpPower(card);
        if (power >= JACK && power < QUEEN) return keep(card) ? 40 : power;
        if (power < 2) return 20 + power; // Karo-Neun, Karo-König
        if (power >= QUEEN && power < 12) return 30 + power; // Damen
        return 50 + power; // Karo-Zehn, Fuchs, Herz-Zehn
      };
      // sind die Trümpfe schon knapp, lieber Fehl
      if (trumps.length > 2 || !plain.length) return [...trumps].sort((x, y) => order(x) - order(y))[0];
    }
    // 3. Kontra spielt Fehl: wenig Augen, aus kurzer Farbe – keine Zehn ohne Not verschenken
    if (plain.length) {
      const rate = (card: Card) => eyesOf(card) * 3 + own(suitOf(card)) + (rankOf(card) === 'A' ? 20 : 0);
      return [...plain].sort((x, y) => rate(x) - rate(y))[0];
    }
    return trumps.find((card) => !fox(card) && faceOf(card) !== 'DT') ?? trumps[0];
  }

  const lead = trick[0].card;
  const group = groupOf(lead);
  const best = trickWinner(trick, secondDulle);
  const size = table.seats?.length ?? 4;
  const last = trick.length === size - 1;
  const eyes = trick.reduce((sum, play) => sum + eyesOf(play.card), 0);
  const wins = (card: Card) => trickWinner([...trick, { seatId: me, card }], secondDulle).card === card;
  const power = (card: Card) => (isTrump(card) ? 100 + trumpPower(card) : '9KTA'.indexOf(rankOf(card)));
  const winning = options.filter(wins).sort((x, y) => power(x) - power(y));
  const friend = mine !== null && side(best.seatId) === mine;
  // Wer kommt noch – und kann von denen jemand, der nicht zu mir gehört, die Karte `top` überbieten?
  const index = table.seats ? table.seats.indexOf(me) : -1;
  const behind = table.seats && index >= 0 ? Array.from({ length: size - 1 - trick.length }, (_, i) => table.seats![(index + 1 + i) % size]) : [];
  const rivals = behind.filter((seat) => mine === null || side(seat) !== mine);
  const threat = (top: Card, by: string) => {
    if (last) return false;
    if (table.seats && !rivals.length) return false;
    const trial = [...trick, { seatId: by, card: top }];
    return outside.some((card) => {
      if (trickWinner([...trial, { seatId: '?', card }], secondDulle).seatId !== '?') return false;
      // Trumpf auf eine Farbe geht nur, wer die Farbe nicht hat: im ersten Lauf ist das unwahrscheinlich
      if (group !== 'T' && isTrump(card)) {
        const voidKnown = rivals.some((seat) => (table.voids?.[seat] ?? []).includes(group));
        return voidKnown || ran(group) || group === 'H';
      }
      return true;
    });
  };

  if (friend) {
    // Der Stich gehört uns: Augen dazu – den Fuchs zuerst –, aber keine Bildtrümpfe verschenken
    if (!threat(best.card, best.seatId)) {
      const fat = options.filter((card) => !picture(card)).sort((x, y) => (fox(y) ? 1 : 0) - (fox(x) ? 1 : 0) || eyesOf(y) - eyesOf(x) || cost(x) - cost(y));
      if (fat.length && eyesOf(fat[0]) > 0) return fat[0];
    }
    return cheap[0];
  }

  if (winning.length) {
    const value = eyes + (trick.some((play) => fox(play.card)) ? 15 : 0);
    if (last) {
      // Hinten so billig wie möglich – am liebsten mit einer Karte, die selbst Augen bringt (Fuchs, Ass, Zehn)
      const rich = winning.filter((card) => !picture(card)).sort((x, y) => eyesOf(y) - eyesOf(x));
      if (rich.length) return rich[0];
      // Für einen leeren Stich keine Dame opfern
      return value >= 4 || trumpPower(winning[0]) < QUEEN ? winning[0] : cheap[0];
    }
    if (group !== 'T') {
      if (!isTrump(winning[0])) {
        // Farbe bedient: das Ass nimmt den Stich; die Zehn nur, wenn kein Ass mehr draußen ist
        const top = winning[winning.length - 1];
        if (rankOf(top) === 'A' || !threat(top, me)) return top;
        return cheap[0];
      }
      // Einstechen. Erster Lauf: klein (gern mit dem Fuchs, der so nach Hause kommt). Später in der Mitte hoch.
      if (!ran(group) && group !== 'H') return winning.find(fox) ?? winning[0];
      if (value >= 10) return winning.find((card) => trumpPower(card) >= QUEEN && faceOf(card) !== 'HT') ?? winning[winning.length - 1];
      return winning.find((card) => !fox(card)) ?? winning[0];
    }
    // Trumpf liegt: nur für einen lohnenden Stich hoch gehen – und dann so, dass es hält
    const sure = winning.find((card) => !threat(card, me));
    if (sure && (value >= 10 || !picture(sure))) return sure;
    if (value >= 14) return winning[winning.length - 1];
  }
  // Nichts zu holen: die wertloseste Karte weg – der Fuchs bleibt, solange es geht
  return cheap.find((card) => !fox(card)) ?? cheap[0];
}

export interface SmartTable extends ExpertTable {
  /** Sitzreihenfolge. */
  seats: readonly string[];
  /** Handkarten je Platz – jetzt, vor dem eigenen Zug. */
  counts: Record<string, number>;
  voids: Record<string, readonly string[]>;
  /** Schon gewonnene Augen je Platz. */
  eyes: Record<string, number>;
  nines: boolean;
  specials: boolean;
  /** Hochzeit: wer beide Kreuz-Damen hält – und ob noch offen ist, wer mitspielt. */
  wedding: { seatId: string; open: boolean } | null;
  /** Wie viele Verteilungen durchgespielt werden. */
  samples: number;
  random: Random;
}

/** Verteilt die unbekannten Karten auf die anderen Plätze – passend zu dem, was man über sie weiß. */
function deal(table: SmartTable, unknown: Card[]): Record<string, Card[]> | null {
  const others = table.seats.filter((seat) => seat !== table.me);
  const holder = table.wedding && table.wedding.seatId !== table.me ? table.wedding.seatId : null;
  const fits = (seat: string, card: Card, strict: boolean) => {
    if (faceOf(card) === 'CQ') {
      // Bei einer Hochzeit liegen beide Kreuz-Damen bei einer Person; wer als Kontra bekannt ist, hat keine
      if (holder) return seat === holder;
      if (table.parties[seat] === 'kontra') return false;
    }
    return !strict || !(table.voids[seat] ?? []).includes(groupOf(card));
  };
  for (let attempt = 0; attempt < 24; attempt++) {
    const strict = attempt < 20;
    const hands: Record<string, Card[]> = Object.fromEntries(others.map((seat) => [seat, []]));
    const room = (seat: string) => table.counts[seat] - hands[seat].length;
    // Karten mit den wenigsten möglichen Plätzen zuerst, sonst bleibt am Ende kein passender Platz
    const pile = shuffle([...unknown], table.random)
      .map((card) => ({ card, open: others.filter((seat) => fits(seat, card, strict)).length }))
      .sort((x, y) => x.open - y.open);
    let ok = true;
    for (const { card } of pile) {
      const seats = others.filter((seat) => room(seat) > 0 && fits(seat, card, strict));
      if (!seats.length) {
        ok = false;
        break;
      }
      // eher dorthin, wo noch viel Platz ist – so geht die Verteilung öfter auf
      const total = seats.reduce((sum, seat) => sum + room(seat), 0);
      let pick = table.random(0, total);
      const seat = seats.find((s) => (pick -= room(s)) < 0)!;
      hands[seat].push(card);
    }
    if (ok) return hands;
  }
  return null;
}

/** Spielt eine Verteilung mit den Faustregeln zu Ende; `first` ist die eigene Karte. Ergebnis aus Sicht der eigenen Partei. */
function playout(table: SmartTable, dealt: Record<string, Card[]>, parties: Record<string, Party>, first: Card): number {
  const { seats, me, secondDulle } = table;
  const hands: Record<string, Card[]> = { ...Object.fromEntries(Object.entries(dealt).map(([seat, cards]) => [seat, [...cards]])), [me]: [...table.hand] };
  const solo = table.wedding !== null && seats.filter((seat) => parties[seat] === 're').length === 1;
  const eyes: Record<Party, number> = { re: 0, kontra: 0 };
  for (const seat of seats) eyes[parties[seat]] += table.eyes[seat] ?? 0;
  const extra: Record<Party, number> = { re: 0, kontra: 0 };
  let trick = table.trick.map((play) => ({ ...play }));
  const gone = [...table.gone];
  let turn = seats.indexOf(me);
  let card: Card | null = first;
  for (let guard = 0; guard < 60; guard++) {
    const seat = seats[turn];
    const hand = hands[seat];
    if (!hand.length) break;
    const pick: Card = card ?? expertCard({ hand, trick, me: seat, parties, gone, secondDulle, seats, nines: table.nines, specials: table.specials });
    card = null;
    hand.splice(hand.indexOf(pick), 1);
    trick.push({ seatId: seat, card: pick });
    gone.push(pick);
    if (trick.length < seats.length) {
      turn = (turn + 1) % seats.length;
      continue;
    }
    const winner = trickWinner(trick, secondDulle);
    const side = parties[winner.seatId];
    const sum = trick.reduce((total, play) => total + eyesOf(play.card), 0);
    eyes[side] += sum;
    if (table.specials && !solo) {
      if (sum >= 40) extra[side]++;
      for (const play of trick) if (faceOf(play.card) === 'DA' && parties[play.seatId] !== side) extra[side]++;
      if (!hands[winner.seatId].length && faceOf(winner.card) === 'CJ') extra[side]++;
    }
    trick = [];
    turn = seats.indexOf(winner.seatId);
  }
  const mine = parties[me];
  const other: Party = mine === 're' ? 'kontra' : 're';
  const winner: Party = eyes.re >= 121 ? 're' : 'kontra';
  const loser: Party = winner === 're' ? 'kontra' : 're';
  let points = 1 + (winner === 'kontra' && !solo ? 1 : 0);
  for (const limit of [90, 60, 30]) if (eyes[loser] < limit) points++;
  const value = (winner === mine ? points : -points) + extra[mine] - extra[other];
  // Spielpunkte entscheiden; die Augen geben den Ausschlag, wenn es bei den Punkten gleich steht
  return value * 60 + (eyes[mine] - eyes[other]) * 0.25;
}

/** Karte des stärkeren Computers. */
export function smartCard(table: SmartTable): Card {
  const options = playable(table.hand, table.trick);
  const simple = expertCard(table);
  // gleiche Karten (jede gibt es zweimal) nur einmal durchrechnen
  const candidates = options.filter((card, i) => options.findIndex((other) => faceOf(other) === faceOf(card)) === i);
  if (candidates.length < 2 || table.samples < 1) return simple;
  const known = new Set([...table.hand, ...table.gone]);
  const unknown = fullDeck(table.nines).filter((card) => !known.has(card));
  const totals = new Map<Card, number>(candidates.map((card) => [card, 0]));
  let done = 0;
  for (let n = 0; n < table.samples; n++) {
    const dealt = deal(table, unknown);
    if (!dealt) continue;
    // Parteien in dieser Verteilung: was bekannt ist, bleibt; sonst entscheidet die Kreuz-Dame
    const parties: Record<string, Party> = {};
    for (const seat of table.seats) {
      const shown = table.parties[seat];
      if (table.wedding?.open) parties[seat] = seat === table.wedding.seatId ? 're' : 'kontra';
      else if (shown) parties[seat] = shown;
      else parties[seat] = (dealt[seat] ?? []).some((card) => faceOf(card) === 'CQ') ? 're' : 'kontra';
    }
    for (const card of candidates) totals.set(card, totals.get(card)! + playout(table, dealt, parties, card));
    done++;
  }
  if (!done) return simple;
  let best = candidates[0];
  for (const card of candidates) if (totals.get(card)! > totals.get(best)!) best = card;
  // Bringt die Faustregel-Karte praktisch dasselbe, bleibt es bei ihr – das spielt sich natürlicher
  const same = candidates.find((card) => faceOf(card) === faceOf(simple));
  if (same && totals.get(best)! - totals.get(same)! < done * 1.5) return same;
  return best;
}
