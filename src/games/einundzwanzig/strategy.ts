// Grundstrategie für 6 Decks, Geber bleibt bei weicher 17 stehen, Verdoppeln nach Teilen erlaubt.
// Spielt die Computer-Mitspieler und liefert den ★-Tipp für Menschen.

import { cardValue, handValue, rankOf, type Card } from './cards.js';

export type Decision = 'hit' | 'stand' | 'double' | 'split';

export interface Choices {
  canDouble: boolean;
  canSplit: boolean;
}

/** Was sagt die Grundstrategie zu dieser Hand gegen die offene Geberkarte? */
export function advise(cards: readonly Card[], dealerUp: Card, { canDouble, canSplit }: Choices): Decision {
  const up = cardValue(dealerUp) === 1 ? 11 : cardValue(dealerUp);
  const between = (lo: number, hi: number) => up >= lo && up <= hi;
  const double = (fallback: Decision): Decision => (canDouble ? 'double' : fallback);

  if (canSplit && cards.length === 2 && cardValue(cards[0]) === cardValue(cards[1])) {
    const pair = rankOf(cards[0]) === 'A' ? 11 : cardValue(cards[0]);
    const split =
      pair === 11 || pair === 8 ||
      (pair === 9 && (between(2, 6) || between(8, 9))) ||
      (pair === 7 && between(2, 7)) ||
      (pair === 6 && between(2, 6)) ||
      (pair === 4 && between(5, 6)) ||
      ((pair === 2 || pair === 3) && between(2, 7));
    if (split) return 'split';
  }

  const { total, soft } = handValue(cards);
  if (soft) {
    if (total >= 20) return 'stand';
    if (total === 19) return up === 6 ? double('stand') : 'stand';
    if (total === 18) return between(2, 6) ? double('stand') : between(7, 8) ? 'stand' : 'hit';
    if (total === 17) return between(3, 6) ? double('hit') : 'hit';
    if (total >= 15) return between(4, 6) ? double('hit') : 'hit';
    return between(5, 6) ? double('hit') : 'hit';
  }
  if (total >= 17) return 'stand';
  if (total >= 13) return between(2, 6) ? 'stand' : 'hit';
  if (total === 12) return between(4, 6) ? 'stand' : 'hit';
  if (total === 11) return up === 11 ? 'hit' : double('hit');
  if (total === 10) return between(2, 9) ? double('hit') : 'hit';
  if (total === 9) return between(3, 6) ? double('hit') : 'hit';
  return 'hit';
}

/** Einsatz eines Computer-Mitspielers: etwa ein Zehntel seiner Chips, in Zehnerschritten. */
export function botBet(chips: number, minBet: number): number {
  const bet = Math.max(minBet, Math.round(chips / 10 / 10) * 10);
  return Math.min(bet, chips);
}
