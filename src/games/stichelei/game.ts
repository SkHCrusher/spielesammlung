// Stichelei: Stichspiel mit Ansage für drei bis sechs. Jede Runde gibt es eine Karte mehr; vor dem
// Ausspielen sagt jede Person an, wie viele Stiche sie macht. Punkte gibt es nur für die genau
// getroffene Ansage – jeder Stich daneben kostet. Die Handkarten bleiben auf dem Server: Jedes
// Gerät bekommt nur die eigenen zu sehen.

import { TableGame, type ActionResult, type Random, type Seat } from '../table.js';

/** Vier Farben: a = Sonne, b = Mond, c = Stern, d = Blatt. */
export const SUITS = ['a', 'b', 'c', 'd'] as const;
export type Suit = (typeof SUITS)[number];
export const RANKS = 13;
/** Karte als Text: Farbe + Wert (1–13), z. B. „b7“. Die 13 ist die höchste. */
export type Card = string;

/** Genau getroffen: Grundpunkte plus Punkte je Stich. Daneben: Abzug je Stich Abweichung. */
export const HIT_POINTS = 10;
export const TRICK_POINTS = 5;
export const MISS_POINTS = 5;

export type Stage = 'bid' | 'play' | 'scored';

export const suitOf = (card: Card): Suit => card[0] as Suit;
export const rankOf = (card: Card): number => Number(card.slice(1));

export function fullDeck(): Card[] {
  return SUITS.flatMap((suit) => Array.from({ length: RANKS }, (_, i) => `${suit}${i + 1}`));
}

export function isCard(value: unknown): value is Card {
  return typeof value === 'string' && /^[abcd](?:[1-9]|1[0-3])$/.test(value);
}

/** Punkte einer Runde für Ansage und gemachte Stiche. */
export function roundPoints(bid: number, won: number): number {
  return bid === won ? HIT_POINTS + TRICK_POINTS * won : -MISS_POINTS * Math.abs(bid - won);
}

/** Welche Karten der Hand dürfen auf diesen Stich? Farbe bedienen, wenn möglich – sonst alles. */
export function playable(hand: readonly Card[], trick: readonly { card: Card }[]): Card[] {
  if (trick.length === 0) return [...hand];
  const lead = suitOf(trick[0].card);
  const follow = hand.filter((card) => suitOf(card) === lead);
  return follow.length > 0 ? follow : [...hand];
}

/** Wer gewinnt den Stich? Höchster Trumpf, sonst die höchste Karte der angespielten Farbe. */
export function trickWinner<T extends { card: Card }>(trick: readonly T[], trump: Suit | null): T {
  const lead = suitOf(trick[0].card);
  const strength = (card: Card) => (suitOf(card) === trump ? 100 : suitOf(card) === lead ? 0 : -100) + rankOf(card);
  return trick.reduce((best, play) => (strength(play.card) > strength(best.card) ? play : best));
}

/** Karten je Runde: jede Runde eine mehr, höchstens so viele, wie der Stapel für alle hergibt. */
export function cardsInRound(round: number, seats: number): number {
  return Math.min(round, Math.floor(fullDeck().length / seats));
}

const sortHand = (cards: Card[]): Card[] =>
  cards.sort((x, y) => SUITS.indexOf(suitOf(x)) - SUITS.indexOf(suitOf(y)) || rankOf(x) - rankOf(y));

interface Play {
  seatId: string;
  card: Card;
}

export interface RoundResult {
  round: number;
  cards: number;
  results: Record<string, { bid: number; won: number; points: number }>;
}

export interface SticheleiView {
  /** Zählt die Partien in diesem Raum – daran erkennt der Client eine neue Partie. */
  match: number;
  stage: Stage | null;
  round: number;
  rounds: number;
  /** Karten je Person in dieser Runde. */
  cards: number;
  /** Aufgedeckte Trumpfkarte – null: Runde ohne Trumpf. */
  trump: Card | null;
  dealerSeatId: string | null;
  /** Je Platz: Anzahl der Handkarten; die Karten selbst nur für das eigene Gerät. */
  hands: Record<string, { count: number; cards: Card[] | null }>;
  /** Karten, die der Platz am Zug jetzt spielen darf – nur für dessen Gerät. */
  playable: Card[];
  bids: Record<string, number | null>;
  tricks: Record<string, number>;
  trick: Play[];
  lastTrick: { seq: number; plays: Play[]; winnerSeatId: string } | null;
  scores: Record<string, number>;
  history: RoundResult[];
  ranking: { seatId: string; total: number }[];
}

export class SticheleiGame extends TableGame<SticheleiView> {
  override readonly privateViews = true;
  private stage: Stage = 'bid';
  private match = 0;
  private round = 0;
  private rounds = 0;
  private dealer = 0;
  private trump: Card | null = null;
  private hands = new Map<string, Card[]>();
  private bids = new Map<string, number>();
  private tricks = new Map<string, number>();
  private trick: Play[] = [];
  private lastTrick: SticheleiView['lastTrick'] = null;
  private seq = 0;
  private scores = new Map<string, number>();
  private history: RoundResult[] = [];
  /** Vorgegebene Karten für den nächsten Stapel (Tests) – werden zuerst ausgeteilt. */
  private stacked: Card[] = [];

  constructor(random?: Random) {
    super({ minSeats: 3, maxSeats: 6 }, random, [
      {
        id: 'runden',
        label: 'Runden',
        options: [
          { value: 5, label: '5 (kurz)' },
          { value: 8, label: '8' },
          { value: 10, label: '10 (lang)' },
        ],
        default: 8,
      },
    ]);
  }

  /** Tests: Diese Karten liegen beim nächsten Austeilen oben (reihum, zuletzt die Trumpfkarte). */
  stackDeck(...cards: Card[]): void {
    this.stacked = cards;
  }

  protected onStart(): void {
    this.match++;
    this.rounds = this.settings.runden;
    this.round = 0;
    this.dealer = this.seats.length - 1;
    this.scores = new Map(this.seats.map((seat) => [seat.id, 0]));
    this.history = [];
    this.deal();
  }

  protected onRestart(): void {
    this.hands.clear();
    this.bids.clear();
    this.tricks.clear();
    this.trick = [];
    this.lastTrick = null;
    this.trump = null;
    this.history = [];
    this.scores.clear();
  }

  /** Vorzeitig beenden: Es zählt der Stand nach der letzten gewerteten Runde. */
  protected override onEnd(): ActionResult {
    this.phase = 'finished';
    return null;
  }

  private deal(): void {
    this.round++;
    if (this.round > 1) this.dealer = (this.dealer + 1) % this.seats.length;
    const deck = fullDeck();
    for (let i = deck.length - 1; i > 0; i--) {
      const j = this.random(0, i + 1);
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    // Vorgegebene Karten (Tests) nach oben, ohne Doppelte
    const top = this.stacked.filter((card, i, all) => isCard(card) && all.indexOf(card) === i);
    this.stacked = [];
    const pile = [...top, ...deck.filter((card) => !top.includes(card))];
    const count = cardsInRound(this.round, this.seats.length);
    this.hands = new Map(this.seats.map((seat) => [seat.id, []]));
    // Reihum austeilen, beginnend links vom Geber
    for (let c = 0; c < count; c++) {
      for (let s = 1; s <= this.seats.length; s++) {
        this.hands.get(this.seats[(this.dealer + s) % this.seats.length].id)!.push(pile.shift()!);
      }
    }
    for (const hand of this.hands.values()) sortHand(hand);
    this.trump = pile.shift() ?? null;
    this.bids = new Map();
    this.tricks = new Map(this.seats.map((seat) => [seat.id, 0]));
    this.trick = [];
    this.lastTrick = null;
    this.stage = 'bid';
    this.current = (this.dealer + 1) % this.seats.length;
  }

  /** Zwischen zwei Runden ist niemand „dran“: Weiter geht es, sobald jemand am Tisch bestätigt. */
  override currentSeat(): Seat | undefined {
    return this.phase === 'playing' && this.stage !== 'scored' ? this.seats[this.current] : undefined;
  }

  protected override actingSeat(payload: Record<string, unknown>): Seat | undefined {
    if (this.phase === 'playing' && this.stage === 'scored') {
      return this.seats.find((seat) => seat.id === payload.seatId && !seat.bot);
    }
    return this.currentSeat();
  }

  move(type: unknown, payload: Record<string, unknown>): ActionResult {
    if (this.phase !== 'playing') return 'Das Spiel läuft nicht.';
    switch (type) {
      case 'bid':
        return this.bid(payload.value);
      case 'play':
        return this.play(payload.card);
      case 'next':
        return this.next();
      default:
        return 'Unbekannter Spielzug.';
    }
  }

  private bid(value: unknown): ActionResult {
    if (this.stage !== 'bid') return 'Angesagt wird vor dem Ausspielen.';
    const count = cardsInRound(this.round, this.seats.length);
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > count) {
      return `Sag eine Zahl von 0 bis ${count} an.`;
    }
    this.bids.set(this.seats[this.current].id, value);
    this.nextTurn();
    if (this.bids.size === this.seats.length) {
      this.stage = 'play';
      this.current = (this.dealer + 1) % this.seats.length;
    }
    return null;
  }

  private play(card: unknown): ActionResult {
    if (this.stage !== 'play') return 'Erst wird angesagt.';
    const seat = this.seats[this.current];
    const hand = this.hands.get(seat.id)!;
    if (!isCard(card) || !hand.includes(card)) return 'Diese Karte hast du nicht.';
    if (!playable(hand, this.trick).includes(card)) return 'Du musst die angespielte Farbe bedienen.';
    hand.splice(hand.indexOf(card), 1);
    this.trick.push({ seatId: seat.id, card });
    if (this.trick.length < this.seats.length) {
      this.nextTurn();
      return null;
    }
    const winner = trickWinner(this.trick, this.trump ? suitOf(this.trump) : null);
    this.tricks.set(winner.seatId, this.tricks.get(winner.seatId)! + 1);
    this.lastTrick = { seq: ++this.seq, plays: this.trick, winnerSeatId: winner.seatId };
    this.trick = [];
    this.current = this.seats.findIndex((s) => s.id === winner.seatId);
    if (hand.length === 0) this.score();
    return null;
  }

  private score(): void {
    const results: RoundResult['results'] = {};
    for (const seat of this.seats) {
      const bid = this.bids.get(seat.id)!;
      const won = this.tricks.get(seat.id)!;
      const points = roundPoints(bid, won);
      results[seat.id] = { bid, won, points };
      this.scores.set(seat.id, this.scores.get(seat.id)! + points);
    }
    this.history.push({ round: this.round, cards: cardsInRound(this.round, this.seats.length), results });
    if (this.round >= this.rounds) this.phase = 'finished';
    else this.stage = 'scored';
  }

  private next(): ActionResult {
    if (this.stage !== 'scored') return 'Die Runde läuft noch.';
    this.deal();
    return null;
  }

  /** Nach einem vollen Stich bleibt er kurz liegen, bevor der Computer weiterspielt. */
  override botPauseMs(): number {
    return this.stage === 'play' && this.trick.length === 0 && this.lastTrick ? 1500 : 0;
  }

  // ---- Computer-Spieler ------------------------------------------------------------------------

  botStep(): ActionResult {
    const seat = this.currentSeat();
    if (!seat?.bot) return 'Der Computer ist nicht dran.';
    const hand = this.hands.get(seat.id)!;
    const trump = this.trump ? suitOf(this.trump) : null;
    if (this.stage === 'bid') return this.bid(botBid(hand, trump, this.seats.length));
    const need = this.bids.get(seat.id)! - this.tricks.get(seat.id)!;
    return this.play(botCard(hand, this.trick, trump, need > 0, this.seats.length));
  }

  protected gameView(_connected: ReadonlySet<string>, viewerId?: string): SticheleiView {
    const running = this.phase !== 'setup';
    const own = (seat: Seat) => !seat.bot && seat.ownerId === viewerId;
    const turn = this.currentSeat();
    return {
      match: this.match,
      stage: this.phase === 'playing' ? this.stage : null,
      round: this.round,
      rounds: running ? this.rounds : this.settings.runden,
      cards: running ? cardsInRound(this.round, this.seats.length) : 0,
      trump: running ? this.trump : null,
      dealerSeatId: running ? this.seats[this.dealer]?.id ?? null : null,
      hands: Object.fromEntries(
        this.seats.flatMap((seat) => {
          const hand = this.hands.get(seat.id);
          return hand ? [[seat.id, { count: hand.length, cards: own(seat) ? [...hand] : null }]] : [];
        }),
      ),
      playable: turn && this.stage === 'play' && own(turn) ? playable(this.hands.get(turn.id)!, this.trick) : [],
      bids: Object.fromEntries(this.seats.map((seat) => [seat.id, this.bids.get(seat.id) ?? null])),
      tricks: Object.fromEntries(this.seats.map((seat) => [seat.id, this.tricks.get(seat.id) ?? 0])),
      trick: this.trick.map((play) => ({ ...play })),
      lastTrick: this.lastTrick && { ...this.lastTrick, plays: this.lastTrick.plays.map((play) => ({ ...play })) },
      scores: Object.fromEntries(this.seats.map((seat) => [seat.id, this.scores.get(seat.id) ?? 0])),
      history: this.history,
      ranking: this.phase === 'finished'
        ? this.seats.map((seat) => ({ seatId: seat.id, total: this.scores.get(seat.id) ?? 0 })).sort((x, y) => y.total - x.total)
        : [],
    };
  }
}

/**
 * Ansage des Computers: schätzt je Karte, wie wahrscheinlich sie sticht – hohe Trümpfe fast sicher,
 * hohe Karten anderer Farben manchmal, je mehr am Tisch sitzen, desto seltener.
 */
export function botBid(hand: readonly Card[], trump: Suit | null, seats: number): number {
  let expected = 0;
  for (const card of hand) {
    const rank = rankOf(card);
    if (suitOf(card) === trump) expected += rank >= 11 ? 0.95 : rank >= 7 ? 0.6 : 0.3;
    else if (rank === 13) expected += trump ? 0.7 : 0.9;
    else if (rank === 12) expected += trump ? 0.45 : 0.6;
    else if (rank === 11) expected += 0.25;
  }
  return Math.max(0, Math.min(hand.length, Math.round(expected * (4 / Math.max(3, seats)) ** 0.5)));
}

/**
 * Karte des Computers: Braucht er noch Stiche, sticht er so billig wie möglich (oder spielt hoch aus).
 * Hat er genug, bleibt er mit der höchsten Karte darunter, die nicht sticht – und wird so hohe Karten los.
 */
export function botCard(hand: readonly Card[], trick: readonly Play[], trump: Suit | null, wantsTrick: boolean, seats: number): Card {
  const options = playable(hand, trick);
  const byRank = [...options].sort((x, y) => rankOf(x) - rankOf(y));
  const lowest = byRank[0];
  const highest = byRank[byRank.length - 1];
  if (trick.length === 0) {
    if (!wantsTrick) return lowest;
    // Hoch ausspielen – am liebsten Trumpf, der kann nicht überstochen werden
    const trumps = byRank.filter((card) => suitOf(card) === trump);
    return trumps.length && rankOf(trumps[trumps.length - 1]) >= 10 ? trumps[trumps.length - 1] : highest;
  }
  const wins = (card: Card) => trickWinner([...trick, { seatId: '', card }], trump).card === card;
  const winning = byRank.filter(wins);
  const losing = byRank.filter((card) => !wins(card));
  if (wantsTrick) {
    if (!winning.length) return cheapest(losing, trump);
    // Als Letzter reicht die kleinste Karte, die sticht; davor lieber eine sichere
    const last = trick.length === seats - 1;
    return last ? cheapest(winning, trump) : cheapest(winning, trump, true);
  }
  if (losing.length) return [...losing].sort((x, y) => value(y, trump) - value(x, trump))[0];
  return highest;
}

const value = (card: Card, trump: Suit | null) => rankOf(card) + (suitOf(card) === trump ? 20 : 0);

/** Die am wenigsten wertvolle Karte (Trümpfe zählen mehr) – oder mit `strong` die wertvollste. */
function cheapest(cards: readonly Card[], trump: Suit | null, strong = false): Card {
  const sorted = [...cards].sort((x, y) => value(x, trump) - value(y, trump));
  return strong ? sorted[sorted.length - 1] : sorted[0];
}
