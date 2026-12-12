// Stichelei: Stichspiel mit Ansage für drei bis sechs. Jede Runde gibt es eine Karte mehr; vor dem
// Ausspielen sagt jede Person an, wie viele Stiche sie macht. Punkte gibt es nur für die genau
// getroffene Ansage – jeder Stich daneben kostet. Die Handkarten bleiben auf dem Server: Jedes
// Gerät bekommt nur die eigenen zu sehen.
// Auf Wunsch mit Sonderkarten: der Komet sticht immer, der Nebel nie.

import { TableGame, type ActionResult, type Random, type Seat } from '../table.js';
import { chooseBid, chooseCard, type BotTable } from './bot.js';

/** Vier Farben: a = Sonne, b = Mond, c = Stern, d = Blatt. */
export const SUITS = ['a', 'b', 'c', 'd'] as const;
export type Suit = (typeof SUITS)[number];
export const RANKS = 13;
/** Sonderkarten: k = Komet (sticht immer), n = Nebel (sticht nie) – je vier, wenn eingeschaltet. */
export const SPECIALS = 4;
/**
 * Karte als Text: Farbe + Wert (1–13), z. B. „b7“. Die 13 ist die höchste.
 * Sonderkarten heißen „k1“–„k4“ (Komet) und „n1“–„n4“ (Nebel); die Zahl unterscheidet sie nur.
 */
export type Card = string;

/** Genau getroffen: Grundpunkte plus Punkte je Stich. Daneben: Abzug je Stich Abweichung. */
export const HIT_POINTS = 20;
export const TRICK_POINTS = 10;
export const MISS_POINTS = 10;

/** `trump`: Ein Komet liegt als Trumpfkarte – wer gibt, wählt die Trumpffarbe. */
export type Stage = 'trump' | 'bid' | 'play' | 'scored';

/** Farbe einer Farbkarte – für Sonderkarten nicht gedacht (siehe isComet, isFog). */
export const suitOf = (card: Card): Suit => card[0] as Suit;
export const rankOf = (card: Card): number => Number(card.slice(1));
export const isComet = (card: Card): boolean => card[0] === 'k';
export const isFog = (card: Card): boolean => card[0] === 'n';
const isSpecial = (card: Card): boolean => isComet(card) || isFog(card);

export function fullDeck(specials = false): Card[] {
  const deck = SUITS.flatMap((suit) => Array.from({ length: RANKS }, (_, i) => `${suit}${i + 1}`));
  if (specials) for (const kind of ['k', 'n']) for (let i = 1; i <= SPECIALS; i++) deck.push(`${kind}${i}`);
  return deck;
}

export function isCard(value: unknown): value is Card {
  return typeof value === 'string' && /^(?:[abcd](?:[1-9]|1[0-3])|[kn][1-4])$/.test(value);
}

/** Punkte einer Runde für Ansage und gemachte Stiche. */
export function roundPoints(bid: number, won: number): number {
  return bid === won ? HIT_POINTS + TRICK_POINTS * won : -MISS_POINTS * Math.abs(bid - won);
}

/**
 * Welche Farbe muss bedient werden? Die erste Farbkarte im Stich bestimmt sie – ein Nebel davor
 * zählt nicht. Liegt vorher ein Komet, ist der Stich schon vergeben und alle legen frei (null).
 */
export function leadSuit(trick: readonly { card: Card }[]): Suit | null {
  for (const { card } of trick) {
    if (isComet(card)) return null;
    if (!isFog(card)) return suitOf(card);
  }
  return null;
}

/** Welche Karten der Hand dürfen auf diesen Stich? Farbe bedienen, wenn möglich – Sonderkarten gehen immer. */
export function playable(hand: readonly Card[], trick: readonly { card: Card }[]): Card[] {
  const lead = leadSuit(trick);
  if (!lead) return [...hand];
  const follow = hand.filter((card) => !isSpecial(card) && suitOf(card) === lead);
  return follow.length > 0 ? hand.filter((card) => isSpecial(card) || follow.includes(card)) : [...hand];
}

/**
 * Wer gewinnt den Stich? Der erste Komet. Sonst der höchste Trumpf, sonst die höchste Karte der
 * angespielten Farbe. Liegen nur Nebel, gewinnt der zuerst gelegte.
 */
export function trickWinner<T extends { card: Card }>(trick: readonly T[], trump: Suit | null): T {
  const comet = trick.find((play) => isComet(play.card));
  if (comet) return comet;
  const lead = leadSuit(trick);
  const strength = (card: Card) => (isFog(card) ? -1000 : (suitOf(card) === trump ? 100 : suitOf(card) === lead ? 0 : -100) + rankOf(card));
  return trick.reduce((best, play) => (strength(play.card) > strength(best.card) ? play : best));
}

/** Karten je Runde: jede Runde eine mehr, höchstens so viele, wie der Stapel für alle hergibt. */
export function cardsInRound(round: number, seats: number, specials = false): number {
  return Math.min(round, Math.floor(fullDeck(specials).length / seats));
}

/** Regel für die Ansagen: 0 = frei, 1 = dürfen nicht aufgehen, 2 = müssen aufgehen. */
export type BidRule = 0 | 1 | 2;

/**
 * Welche Ansagen sind erlaubt? Die Regel trifft nur, wer zuletzt ansagt: Bei „dürfen nicht aufgehen“
 * ist die Zahl gesperrt, mit der die Summe genau die Stichzahl ergäbe – dann verfehlt immer jemand.
 * Bei „müssen aufgehen“ bleibt nur diese Zahl; ist schon mehr angesagt, als es Stiche gibt, nur die 0.
 */
export function allowedBids(cards: number, said: readonly number[], seats: number, rule: BidRule): number[] {
  const all = Array.from({ length: cards + 1 }, (_, n) => n);
  if (rule === 0 || said.length !== seats - 1) return all;
  const rest = cards - said.reduce((a, b) => a + b, 0);
  if (rule === 1) return all.filter((n) => n !== rest);
  return [Math.max(0, rest)];
}

/**
 * Wie viele Runden hat die Partie? „Ganzer Stapel“ (0): so viele, bis in der letzten Runde alle
 * Karten verteilt sind – je mehr am Tisch sitzen, desto weniger. Sonst die gewählte Zahl, höchstens das.
 */
export function roundsFor(setting: number, seats: number, specials = false): number {
  const full = Math.floor(fullDeck(specials).length / seats);
  return setting > 0 ? Math.min(setting, full) : full;
}

const ORDER = 'abcdnk';
const sortHand = (cards: Card[]): Card[] =>
  cards.sort((x, y) => ORDER.indexOf(x[0]) - ORDER.indexOf(y[0]) || rankOf(x) - rankOf(y));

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
  /** Aufgedeckte Trumpfkarte – null: keine Farbkarte aufgedeckt (Stapel leer oder Komet). */
  trump: Card | null;
  /** Trumpffarbe dieser Runde – aus der Trumpfkarte oder vom Geber gewählt; null: ohne Trumpf. */
  trumpSuit: Suit | null;
  /** Alle fürs Trumpf-Bestimmen aufgedeckten Karten in Reihenfolge (übersprungene Nebel, zuletzt Trumpf oder Komet). */
  turned: Card[];
  /** Regel für die Ansagen (siehe BidRule) und die Zahlen, die der Platz am Zug ansagen darf. */
  bidRule: BidRule;
  bidOptions: number[];
  /** Wird mit Komet und Nebel gespielt? */
  specials: boolean;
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
  private specials = false;
  private bidRule: BidRule = 0;
  private dealer = 0;
  private trump: Card | null = null;
  private turned: Card[] = [];
  private trumpSuit: Suit | null = null;
  private cometChoice = true;
  private hands = new Map<string, Card[]>();
  private bids = new Map<string, number>();
  private tricks = new Map<string, number>();
  private trick: Play[] = [];
  private lastTrick: SticheleiView['lastTrick'] = null;
  private seq = 0;
  private scores = new Map<string, number>();
  private history: RoundResult[] = [];
  /** Was in dieser Runde schon gespielt wurde und wer welche Farbe nicht mehr bedienen konnte – das merkt sich der Computer wie eine aufmerksame Person. */
  private gone: Card[] = [];
  private voids: Record<string, string[]> = {};
  /** Vorgegebene Karten für den nächsten Stapel (Tests) – werden zuerst ausgeteilt. */
  private stacked: Card[] = [];

  constructor(random?: Random) {
    super({ minSeats: 3, maxSeats: 6 }, random, [
      {
        id: 'runden',
        label: 'Runden',
        options: [
          { value: 0, label: 'Alle' },
          { value: 8, label: '8' },
          { value: 5, label: '5 (kurz)' },
        ],
        default: 0,
      },
      {
        id: 'sonder',
        label: 'Sonderkarten',
        options: [
          { value: 1, label: 'Komet & Nebel' },
          { value: 0, label: 'Ohne' },
        ],
        default: 1,
      },
      {
        id: 'ansage',
        label: 'Ansagen',
        options: [
          { value: 0, label: 'Frei' },
          { value: 1, label: 'Gehen nie auf' },
          { value: 2, label: 'Gehen auf' },
        ],
        default: 0,
      },
      {
        id: 'komet',
        label: 'Komet als Trumpfkarte',
        options: [
          { value: 1, label: 'Geber wählt Trumpf' },
          { value: 0, label: 'Ohne Trumpf' },
        ],
        default: 1,
      },
    ]);
  }

  /** Tests: Diese Karten liegen beim nächsten Austeilen oben (reihum, zuletzt die Trumpfkarte). */
  stackDeck(...cards: Card[]): void {
    this.stacked = cards;
  }

  protected onStart(): void {
    this.match++;
    this.specials = this.settings.sonder === 1;
    this.bidRule = this.settings.ansage as BidRule;
    this.cometChoice = this.settings.komet === 1;
    this.rounds = roundsFor(this.settings.runden, this.seats.length, this.specials);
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
    this.trumpSuit = null;
    this.turned = [];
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
    const deck = fullDeck(this.specials);
    for (let i = deck.length - 1; i > 0; i--) {
      const j = this.random(0, i + 1);
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    // Vorgegebene Karten (Tests) nach oben, ohne Doppelte
    const top = this.stacked.filter((card, i, all) => isCard(card) && all.indexOf(card) === i);
    this.stacked = [];
    const pile = [...top, ...deck.filter((card) => !top.includes(card))];
    const count = this.cardCount();
    this.hands = new Map(this.seats.map((seat) => [seat.id, []]));
    // Reihum austeilen, beginnend links vom Geber
    for (let c = 0; c < count; c++) {
      for (let s = 1; s <= this.seats.length; s++) {
        this.hands.get(this.seats[(this.dealer + s) % this.seats.length].id)!.push(pile.shift()!);
      }
    }
    for (const hand of this.hands.values()) sortHand(hand);
    // Trumpf aufdecken: Ein Nebel zählt nicht (nächste Karte), ein Komet heißt „ohne Trumpf“
    this.turned = [];
    let turned = pile.shift();
    while (turned) {
      this.turned.push(turned);
      if (!isFog(turned)) break;
      turned = pile.shift();
    }
    this.trump = turned && !isSpecial(turned) ? turned : null;
    this.trumpSuit = this.trump ? suitOf(this.trump) : null;
    this.bids = new Map();
    this.tricks = new Map(this.seats.map((seat) => [seat.id, 0]));
    this.trick = [];
    this.lastTrick = null;
    this.gone = [];
    this.voids = {};
    // Komet aufgedeckt: Je nach Einstellung wählt, wer gibt, die Trumpffarbe – sonst bleibt die Runde ohne Trumpf
    const choose = this.cometChoice && turned !== undefined && isComet(turned);
    this.stage = choose ? 'trump' : 'bid';
    this.current = choose ? this.dealer : (this.dealer + 1) % this.seats.length;
  }

  private cardCount(): number {
    return cardsInRound(this.round, this.seats.length, this.specials);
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

  /** Nach der Wertung kann jede anwesende Person weiterklicken. */
  protected override awaited(): Seat[] {
    if (this.phase === 'playing' && this.stage === 'scored') return this.seats.filter((seat) => !seat.bot);
    return super.awaited();
  }

  move(type: unknown, payload: Record<string, unknown>): ActionResult {
    if (this.phase !== 'playing') return 'Das Spiel läuft nicht.';
    switch (type) {
      case 'trump':
        return this.chooseTrump(payload.suit);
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

  private chooseTrump(suit: unknown): ActionResult {
    if (this.stage !== 'trump') return 'Der Trumpf steht schon fest.';
    if (typeof suit !== 'string' || !(SUITS as readonly string[]).includes(suit)) return 'Wähl eine der vier Farben.';
    this.trumpSuit = suit as Suit;
    this.stage = 'bid';
    this.current = (this.dealer + 1) % this.seats.length;
    return null;
  }

  private bid(value: unknown): ActionResult {
    if (this.stage === 'trump') return 'Erst wird der Trumpf gewählt.';
    if (this.stage !== 'bid') return 'Angesagt wird vor dem Ausspielen.';
    const count = this.cardCount();
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > count) {
      return `Sag eine Zahl von 0 bis ${count} an.`;
    }
    if (!this.bidOptions().includes(value)) {
      return this.bidRule === 1
        ? `Die Ansagen dürfen nicht aufgehen – ${value} geht für dich nicht.`
        : `Die Ansagen müssen aufgehen – für dich bleibt ${this.bidOptions()[0]}.`;
    }
    this.bids.set(this.seats[this.current].id, value);
    this.nextTurn();
    if (this.bids.size === this.seats.length) {
      this.stage = 'play';
      this.current = (this.dealer + 1) % this.seats.length;
    }
    return null;
  }

  private bidOptions(): number[] {
    return allowedBids(this.cardCount(), [...this.bids.values()], this.seats.length, this.bidRule);
  }

  private play(card: unknown): ActionResult {
    if (this.stage !== 'play') return 'Erst wird angesagt.';
    const seat = this.seats[this.current];
    const hand = this.hands.get(seat.id)!;
    if (!isCard(card) || !hand.includes(card)) return 'Diese Karte hast du nicht.';
    if (!playable(hand, this.trick).includes(card)) return 'Du musst die angespielte Farbe bedienen.';
    // Farbe nicht bedient (und keine Sonderkarte gelegt): Diese Farbe hat der Platz nicht mehr
    const lead = leadSuit(this.trick);
    if (lead && !isSpecial(card) && suitOf(card) !== lead) (this.voids[seat.id] ??= []).includes(lead) || this.voids[seat.id].push(lead);
    hand.splice(hand.indexOf(card), 1);
    this.trick.push({ seatId: seat.id, card });
    this.gone.push(card);
    if (this.trick.length < this.seats.length) {
      this.nextTurn();
      return null;
    }
    const winner = trickWinner(this.trick, this.trumpSuit);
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
    this.history.push({ round: this.round, cards: this.cardCount(), results });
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
    return this.stage === 'play' && this.trick.length === 0 && this.lastTrick ? 1700 : 0;
  }

  // ---- Computer-Spieler ------------------------------------------------------------------------

  botStep(): ActionResult {
    const seat = this.currentSeat();
    if (!seat?.bot) return 'Der Computer ist nicht dran.';
    const hand = this.hands.get(seat.id)!;
    if (this.stage === 'trump') return this.chooseTrump(botTrump(hand));
    if (this.stage === 'bid') {
      return this.bid(chooseBid(this.botTable(seat), this.bidOptions()));
    }
    return this.play(chooseCard(this.botTable(seat)));
  }

  /** Was der Computer auf diesem Platz weiß – nicht mehr als eine Person, die mitzählt. */
  private botTable(seat: Seat): BotTable {
    const index = (id: string) => this.seats.findIndex((s) => s.id === id);
    const hand = this.hands.get(seat.id)!;
    const seen = new Set([...hand, ...this.gone, ...this.turned]);
    return {
      me: index(seat.id),
      seats: this.seats.length,
      hand,
      handSizes: this.seats.map((s) => this.hands.get(s.id)!.length),
      trump: this.trumpSuit,
      bids: this.seats.map((s) => this.bids.get(s.id) ?? null),
      tricks: this.seats.map((s) => this.tricks.get(s.id) ?? 0),
      trick: this.trick.map((play) => ({ seat: index(play.seatId), card: play.card })),
      unknown: fullDeck(this.specials).filter((card) => !seen.has(card)),
      voids: this.seats.map((s) => this.voids[s.id] ?? []),
      leader: (this.dealer + 1) % this.seats.length,
    };
  }

  protected gameView(_connected: ReadonlySet<string>, viewerId?: string): SticheleiView {
    const running = this.phase !== 'setup';
    const own = (seat: Seat) => !seat.bot && seat.ownerId === viewerId;
    const turn = this.currentSeat();
    return {
      match: this.match,
      stage: this.phase === 'playing' ? this.stage : null,
      round: this.round,
      rounds: running ? this.rounds : roundsFor(this.settings.runden, Math.max(this.seats.length, this.limits.minSeats), this.settings.sonder === 1),
      cards: running ? this.cardCount() : 0,
      trump: running ? this.trump : null,
      turned: running ? [...this.turned] : [],
      trumpSuit: running ? this.trumpSuit : null,
      bidRule: running ? this.bidRule : (this.settings.ansage as BidRule),
      bidOptions: this.phase === 'playing' && this.stage === 'bid' ? this.bidOptions() : [],
      specials: running ? this.specials : this.settings.sonder === 1,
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

/** Trumpfwahl des Computers: die Farbe, von der er am meisten (und bei Gleichstand die höheren) Karten hält. */
export function botTrump(hand: readonly Card[]): Suit {
  const weight = (suit: Suit) => hand.filter((c) => !isSpecial(c) && suitOf(c) === suit).reduce((n, c) => n + 20 + rankOf(c), 0);
  return [...SUITS].sort((x, y) => weight(y) - weight(x))[0];
}

/**
 * Ansage des Computers: schätzt je Karte, wie wahrscheinlich sie sticht – Kometen und hohe Trümpfe
 * fast sicher, hohe Karten anderer Farben manchmal, je mehr am Tisch sitzen, desto seltener.
 */
export function botBid(hand: readonly Card[], trump: Suit | null, seats: number): number {
  let expected = 0;
  let sure = 0;
  for (const card of hand) {
    const rank = rankOf(card);
    if (isComet(card)) sure++;
    else if (isFog(card)) continue;
    else if (suitOf(card) === trump) expected += rank >= 11 ? 0.95 : rank >= 7 ? 0.6 : 0.3;
    else if (rank === 13) expected += trump ? 0.7 : 0.9;
    else if (rank === 12) expected += trump ? 0.45 : 0.6;
    else if (rank === 11) expected += 0.25;
  }
  return Math.max(0, Math.min(hand.length, sure + Math.round(expected * (4 / Math.max(3, seats)) ** 0.5)));
}

/**
 * Karte des Computers: Braucht er noch Stiche, sticht er so billig wie möglich (oder spielt hoch aus).
 * Hat er genug, bleibt er mit der höchsten Karte darunter, die nicht sticht – und wird so hohe Karten los.
 * Den Kometen hebt er auf, bis er ihn braucht; der Nebel ist sein Notausgang.
 */
export function botCard(hand: readonly Card[], trick: readonly Play[], trump: Suit | null, wantsTrick: boolean, seats: number): Card {
  const options = playable(hand, trick);
  const byValue = [...options].sort((x, y) => value(x, trump) - value(y, trump));
  const lowest = byValue[0];
  const highest = byValue[byValue.length - 1];
  if (trick.length === 0) {
    if (!wantsTrick) return lowest;
    // Hoch ausspielen – am liebsten Trumpf, der kann kaum überstochen werden
    const colours = options.filter((card) => !isSpecial(card)).sort((x, y) => rankOf(x) - rankOf(y));
    const trumps = colours.filter((card) => suitOf(card) === trump);
    if (trumps.length && rankOf(trumps[trumps.length - 1]) >= 10) return trumps[trumps.length - 1];
    const top = colours[colours.length - 1];
    // Mit einer schwachen Hand lieber gleich den Kometen
    return top && rankOf(top) >= 11 ? top : highest;
  }
  const wins = (card: Card) => trickWinner([...trick, { seatId: '', card }], trump).card === card;
  const winning = byValue.filter(wins);
  const losing = byValue.filter((card) => !wins(card));
  if (wantsTrick) {
    if (!winning.length) return losing[0];
    // Als Letzter reicht die kleinste Karte, die sticht; davor lieber eine sichere
    return trick.length === seats - 1 ? winning[0] : winning[winning.length - 1];
  }
  // Höchste Karte, die nicht sticht – den Nebel (kleinster Wert) zuletzt
  if (losing.length) return losing[losing.length - 1];
  return highest;
}

/** Wert einer Karte fürs Abwägen: Nebel ganz unten, Trümpfe über den Farben, der Komet ganz oben. */
const value = (card: Card, trump: Suit | null) =>
  isFog(card) ? -1 : isComet(card) ? 50 : rankOf(card) + (suitOf(card) === trump ? 20 : 0);
