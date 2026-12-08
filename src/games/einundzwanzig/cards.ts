// Karten, Kartenschlitten und Handwerte für „Einundzwanzig“.

import type { Random } from '../table.js';

export const SUITS = ['♠', '♥', '♦', '♣'] as const;
export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'] as const;
export type Suit = (typeof SUITS)[number];
export type Rank = (typeof RANKS)[number];
/** Eine Karte als kurzer Text, z. B. „A♠“, „10♥“, „K♦“. */
export type Card = `${Rank}${Suit}`;

export const DECKS = 6;
/** Ist weniger als ein Viertel übrig, wird vor der nächsten Runde neu gemischt. */
export const RESHUFFLE_BELOW = Math.floor((DECKS * 52) / 4);

export function rankOf(card: Card): Rank {
  return card.slice(0, -1) as Rank;
}

export function isCard(value: unknown): value is Card {
  if (typeof value !== 'string' || value.length < 2) return false;
  return (SUITS as readonly string[]).includes(value.slice(-1)) && (RANKS as readonly string[]).includes(value.slice(0, -1));
}

/** Wert einer Karte; Ass zählt hier 1 (ob es 11 zählt, entscheidet handValue). */
export function cardValue(card: Card): number {
  const rank = rankOf(card);
  if (rank === 'A') return 1;
  if (rank === 'J' || rank === 'Q' || rank === 'K') return 10;
  return Number(rank);
}

export interface HandValue {
  total: number;
  /** Ein Ass zählt gerade als 11 („weiche“ Hand). */
  soft: boolean;
}

export function handValue(cards: readonly Card[]): HandValue {
  let total = 0;
  let aces = 0;
  for (const card of cards) {
    total += cardValue(card);
    if (rankOf(card) === 'A') aces++;
  }
  const soft = aces > 0 && total + 10 <= 21;
  return { total: soft ? total + 10 : total, soft };
}

/** Ass + Zehnerkarte als erste zwei Karten (nicht nach dem Teilen). */
export function isBlackjack(cards: readonly Card[]): boolean {
  return cards.length === 2 && handValue(cards).total === 21;
}

export function freshShoe(random: Random, decks = DECKS): Card[] {
  const cards: Card[] = [];
  for (let d = 0; d < decks; d++) {
    for (const suit of SUITS) for (const rank of RANKS) cards.push(`${rank}${suit}`);
  }
  for (let i = cards.length - 1; i > 0; i--) {
    const j = random(0, i + 1);
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}
