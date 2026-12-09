// Seitenwetten für „Einundzwanzig“: kleine Zusatzwetten neben dem Einsatz, jede Runde höchstens eine.
// Paarwette und Dreierwette stehen nach dem Austeilen fest, „Geber platzt“ erst am Ende der Runde.

import { RANKS, rankOf, type Card } from './cards.js';

export const SIDE_KINDS = ['pair', 'trio', 'bust'] as const;
export type SideKind = (typeof SIDE_KINDS)[number];

export const SIDE_NAMES: Record<SideKind, string> = {
  pair: 'Paarwette',
  trio: 'Dreierwette',
  bust: 'Geber platzt',
};

/** Ergebnis einer Seitenwette: Quote (Gewinn je gesetztem Euro, 0 = verloren) und was getroffen wurde. */
export interface SideOutcome {
  odds: number;
  label: string;
}

const LOST: SideOutcome = { odds: 0, label: '' };
const suitOf = (card: Card): string => card.slice(-1);
const red = (card: Card): boolean => suitOf(card) === '♥' || suitOf(card) === '♦';

/** Paarwette: die eigenen ersten zwei Karten haben denselben Rang (10 und König sind kein Paar). */
export function pairOutcome(cards: readonly Card[]): SideOutcome {
  if (cards.length < 2 || rankOf(cards[0]) !== rankOf(cards[1])) return LOST;
  if (suitOf(cards[0]) === suitOf(cards[1])) return { odds: 25, label: 'Gleiches Paar' };
  if (red(cards[0]) === red(cards[1])) return { odds: 12, label: 'Paar in einer Farbe' };
  return { odds: 6, label: 'Gemischtes Paar' };
}

/** Dreierwette: die eigenen ersten zwei Karten und die offene Karte des Gebers als Dreier-Blatt. */
export function trioOutcome(own: readonly Card[], dealerUp: Card): SideOutcome {
  if (own.length < 2) return LOST;
  const cards = [own[0], own[1], dealerUp];
  const ranks = cards.map((c) => RANKS.indexOf(rankOf(c)) + 1).sort((a, b) => a - b); // Ass = 1
  const flush = cards.every((c) => suitOf(c) === suitOf(cards[0]));
  const trips = ranks[0] === ranks[2];
  // Straße: drei aufeinanderfolgende Ränge; das Ass passt unten (A-2-3) und oben (D-K-A)
  const straight = (ranks[0] + 1 === ranks[1] && ranks[1] + 1 === ranks[2]) || (ranks[0] === 1 && ranks[1] === 12 && ranks[2] === 13);
  if (trips && flush) return { odds: 100, label: 'Gleicher Drilling' };
  if (straight && flush) return { odds: 40, label: 'Straße in einer Farbe' };
  if (trips) return { odds: 30, label: 'Drilling' };
  if (straight) return { odds: 10, label: 'Straße' };
  if (flush) return { odds: 5, label: 'Drei in einer Farbe' };
  return LOST;
}

/** „Geber platzt“: Der Geber überkauft sich – je mehr Karten er dafür braucht, desto mehr gibt es. */
export function bustOutcome(dealer: readonly Card[], dealerTotal: number): SideOutcome {
  if (dealerTotal <= 21) return LOST;
  const n = dealer.length;
  if (n >= 6) return { odds: 12, label: `Geber platzt mit ${n} Karten` };
  if (n === 5) return { odds: 4, label: 'Geber platzt mit 5 Karten' };
  return { odds: 2, label: `Geber platzt mit ${n} Karten` };
}
