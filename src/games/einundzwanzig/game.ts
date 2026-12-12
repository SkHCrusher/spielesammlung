// Spielablauf von „Einundzwanzig“: alle gegen den Kartengeber.
// Runde: Einsätze setzen (alle gleichzeitig) → austeilen → reihum Karte/Halten/Verdoppeln/Teilen
// → Geber deckt auf und zieht bis 17 → Auszahlung → Ergebnis bleibt liegen, bis jemand „Nächste Runde“
// wählt. Wer am Ende die meisten Chips hat, gewinnt.

import { TableGame, type ActionResult, type Random, type Seat, type SettingSpec } from '../table.js';
import {
  cardValue,
  DECKS,
  freshShoe,
  handValue,
  isBlackjack,
  isCard,
  rankOf,
  RESHUFFLE_BELOW,
  type Card,
} from './cards.js';
import { bustOutcome, pairOutcome, SIDE_KINDS, SIDE_NAMES, trioOutcome, type SideKind, type SideOutcome } from './side.js';
import { advise, botBet, type Decision } from './strategy.js';

export const MAX_SEATS = 6;
/** Startgeld in Euro. */
export const START_CHIPS = 75;
/** Mindesteinsatz in Euro (Einsätze in ganzen Euro, Blackjack zahlt 3:2 auch in 50 Cent). */
export const MIN_BET = 3;
/** Höchstens so viele Hände nach dem Teilen. */
export const MAX_HANDS = 4;

export const SETTINGS: readonly SettingSpec[] = [
  {
    id: 'rounds',
    label: 'Spieldauer',
    options: [
      { value: 5, label: '5 Runden' },
      { value: 10, label: '10 Runden' },
      { value: 20, label: '20 Runden' },
      { value: 0, label: 'Offen' },
    ],
    default: 10,
  },
  // Seitenwetten: Jede Runde wird zufällig eine der erlaubten angeboten
  ...SIDE_KINDS.map((kind) => ({
    id: `side_${kind}`,
    label: SIDE_NAMES[kind],
    options: [{ value: 1, label: 'Erlaubt' }, { value: 0, label: 'Aus' }],
    default: 1,
    group: 'Seitenwetten – jede Runde zufällig eine',
  })),
];

/**
 * betting: alle setzen · insurance: Geber zeigt ein Ass, wer will, versichert sich ·
 * turns: reihum ziehen · dealer: Geber deckt auf und zieht ·
 * result: abgerechnet – Karten und Ergebnis bleiben liegen, bis jemand die nächste Runde beginnt.
 */
export type Stage = 'betting' | 'insurance' | 'turns' | 'dealer' | 'result';
export type HandStatus = 'playing' | 'stand' | 'bust' | 'blackjack' | 'surrender';
export type HandResult = 'win' | 'lose' | 'push' | 'blackjack' | 'surrender';

interface Hand {
  cards: Card[];
  bet: number;
  doubled: boolean;
  /** Entstanden durch Teilen: 21 mit zwei Karten zählt dann nicht als Blackjack. */
  fromSplit: boolean;
  status: HandStatus;
  result: HandResult | null;
  /** Ausgezahlte Chips (inkl. Einsatz), sobald abgerechnet. */
  payout: number;
  /** Schon ausgezahlt (Blackjack gleich nach dem Austeilen) – beim Abrechnen nicht noch einmal. */
  paid?: boolean;
}

interface Player {
  chips: number;
  /** Einsatz dieser Runde; null = noch nicht gesetzt. */
  bet: number | null;
  hands: Hand[];
  /** Gewinn/Verlust der letzten abgerechneten Runde. */
  lastNet: number | null;
  /** Setzt diese Runde aus (z. B. offline, als gesetzt wurde). */
  out: boolean;
  /** Versicherung gegen einen Blackjack des Gebers: null = noch nicht entschieden, 0 = keine, sonst der Betrag. */
  insurance: number | null;
  /** Wie oft neues Startgeld geholt wurde (nur beim Alleinespielen). */
  rebuys: number;
  /** Einsatz auf die Seitenwette dieser Runde (0 = keine). */
  side: number;
  /** Ergebnis der Seitenwette, sobald es feststeht; payout = ausgezahlt inkl. Einsatz. */
  sideResult: { label: string; payout: number } | null;
  /** Seitenwette schon ausgezahlt (gleich nach dem Austeilen). */
  sidePaid: boolean;
}

const newPlayer = (chips: number, rebuys = 0): Player => ({
  chips, bet: null, hands: [], lastNet: null, out: false, insurance: null, rebuys, side: 0, sideResult: null, sidePaid: false,
});

export interface LastAction {
  seq: number;
  seatId: string | null; // null = Geber
  type: 'bet' | 'rebuy' | 'sitout' | 'insure' | 'deal' | 'hit' | 'stand' | 'double' | 'split' | 'surrender' | 'reveal' | 'draw' | 'settle' | 'shuffle' | 'next';
}

export interface EinundzwanzigView {
  stage: Stage | null;
  round: number;
  rounds: number;
  minBet: number;
  startChips: number;
  dealer: { cards: (Card | null)[]; value: number | null; soft: boolean; revealed: boolean; blackjack: boolean; bust: boolean };
  players: Record<string, {
    chips: number;
    bet: number | null;
    broke: boolean;
    /** Setzt diese Runde aus. */
    out: boolean;
    /** Versicherung dieser Runde (null = keine Angabe, 0 = abgelehnt). */
    insurance: number | null;
    /** Wie oft neues Startgeld geholt wurde. */
    rebuys: number;
    lastNet: number | null;
    /** Einsatz auf die Seitenwette dieser Runde und – sobald es feststeht – ihr Ergebnis. */
    side: number;
    sideResult: { label: string; payout: number } | null;
    hands: {
      cards: Card[];
      bet: number;
      value: number;
      soft: boolean;
      status: HandStatus;
      doubled: boolean;
      result: HandResult | null;
      payout: number;
    }[];
  }>;
  /** Seitenwette dieser Runde (jede Runde zufällig eine der erlaubten) – null = keine. */
  sideBet: { kind: SideKind; name: string } | null;
  /** Was der Geber in den letzten Runden hatte (älteste zuerst, höchstens 20). */
  dealerHistory: { round: number; cards: Card[]; value: number; blackjack: boolean; bust: boolean }[];
  /** Wer gerade spielt (und welche Hand). */
  active: { seatId: string; hand: number } | null;
  options: { hit: boolean; stand: boolean; double: boolean; split: boolean; surrender: boolean } | null;
  /** ★ Tipp nach der Grundstrategie – nur für Menschen. */
  hint: Decision | null;
  /** Plätze, die noch setzen bzw. über die Versicherung entscheiden müssen. */
  waitingFor: string[];
  lastAction: LastAction | null;
  shoeLeft: number;
  ranking: { seatId: string; total: number }[];
}

/** Betrag in Euro: „75 €“, „4,50 €“. */
const euro = (n: number): string => `${Number.isInteger(n) ? n : n.toFixed(2).replace('.', ',')} €`;

export class EinundzwanzigGame extends TableGame<EinundzwanzigView> {
  private stage: Stage = 'betting';
  private round = 0;
  private players = new Map<string, Player>();
  private dealer: Card[] = [];
  private holeRevealed = false;
  private history: EinundzwanzigView['dealerHistory'] = [];
  private sideKind: SideKind | null = null;
  private shoe: Card[] = [];
  /** Für Tests: diese Karten kommen als nächstes (vorne zuerst). */
  private stacked: Card[] = [];
  private actionSeq = 0;
  private lastAction: LastAction | null = null;

  constructor(random?: Random) {
    super({ minSeats: 1, maxSeats: MAX_SEATS }, random, SETTINGS);
  }

  /** Für Tests: legt Karten oben auf den Schlitten. */
  stackShoe(cards: readonly string[]): void {
    for (const card of cards) if (!isCard(card)) throw new Error(`Keine Karte: ${card}`);
    this.stacked.push(...(cards as Card[]));
  }

  // ---- Ablauf --------------------------------------------------------------------------------

  protected onStart(): void {
    this.players = new Map(this.seats.map((s) => [s.id, newPlayer(START_CHIPS)]));
    this.shoe = freshShoe(this.random);
    this.dealer = [];
    this.history = [];
    this.holeRevealed = false;
    this.round = 1;
    this.stage = 'betting';
    this.lastAction = null;
    this.pickSide();
  }

  /** Welche Seitenwetten die Spielleitung erlaubt hat. */
  private allowedSides(): SideKind[] {
    return SIDE_KINDS.filter((kind) => this.settings[`side_${kind}`] === 1);
  }

  /** Neue Runde: zufällig eine der erlaubten Seitenwetten anbieten. */
  private pickSide(): void {
    const allowed = this.allowedSides();
    this.sideKind = allowed.length === 0 ? null : allowed.length === 1 ? allowed[0] : allowed[this.random(0, allowed.length)];
  }

  /** Für Tests: legt die Seitenwette der laufenden Setzrunde fest. */
  setSide(kind: SideKind | null): void {
    this.sideKind = kind;
  }

  protected onRestart(): void {
    this.players = new Map();
    this.dealer = [];
    this.lastAction = null;
  }

  protected override onEnd(stalled: boolean): ActionResult {
    const between = this.stage === 'betting' || this.stage === 'result';
    if (!between && !stalled) return 'Erst die laufende Runde zu Ende spielen.';
    for (const player of this.players.values()) {
      if (between) {
        // Schon gesetzte Einsätze gehen zurück
        if (player.bet !== null) player.chips += player.bet + player.side;
      } else {
        // Mitten in der Runde abgebrochen: Sie wird nicht gewertet – alles, was noch auf dem Tisch liegt,
        // geht zurück (schon ausgezahlte Blackjacks und Seitenwetten bleiben)
        for (const hand of player.hands) if (!hand.paid) player.chips += hand.bet;
        player.chips += player.insurance ?? 0;
        if (!player.sidePaid) player.chips += player.side;
        player.hands = [];
        player.insurance = null;
      }
      player.bet = null;
      player.side = 0;
    }
    this.phase = 'finished';
    return null;
  }

  override currentSeat(): Seat | undefined {
    return this.phase === 'playing' && this.stage === 'turns' ? this.seats[this.current] : undefined;
  }

  protected override actingSeat(payload: Record<string, unknown>): Seat | undefined {
    // Setzen, Versichern und „Nächste Runde“ gehen für jeden eigenen Platz, nicht nur für den, der dran ist
    if (this.phase === 'playing' && (this.stage === 'betting' || this.stage === 'insurance' || this.stage === 'result')) {
      return this.seats.find((s) => s.id === payload.seatId);
    }
    return this.currentSeat();
  }

  /** Beim Setzen und Versichern wartet der Tisch auf alle, die noch nicht entschieden haben. */
  protected override awaited(): Seat[] {
    if (this.phase !== 'playing') return [];
    if (this.stage === 'betting') return this.seats.filter((s) => this.needsBet(s.id));
    if (this.stage === 'insurance') return this.seats.filter((s) => this.needsInsurance(s.id));
    if (this.stage === 'result') return this.seats.filter((s) => !s.bot);
    return this.stage === 'turns' ? super.awaited() : [];
  }

  override isBotTurn(): boolean {
    if (this.phase !== 'playing') return false;
    if (this.stage === 'dealer') return true;
    if (this.stage === 'insurance') return false;
    if (this.stage === 'betting') return this.seats.some((s) => s.bot && this.needsBet(s.id));
    return super.isBotTurn();
  }

  private player(seatId: string): Player {
    return this.players.get(seatId)!;
  }

  private needsBet(seatId: string): boolean {
    const p = this.player(seatId);
    return p.bet === null && !p.out && p.chips >= MIN_BET;
  }

  move(type: unknown, payload: Record<string, unknown>): ActionResult {
    if (this.phase !== 'playing') return 'Das Spiel läuft nicht.';
    if (type === 'bet') {
      const seat = this.actingSeat(payload);
      return seat ? this.bet(seat.id, payload.amount, payload.side) : 'Diesen Platz gibt es nicht.';
    }
    if (type === 'rebuy') {
      const seat = this.actingSeat(payload);
      return seat ? this.rebuy(seat.id) : 'Diesen Platz gibt es nicht.';
    }
    if (type === 'sitout') {
      const seat = this.actingSeat(payload);
      return seat ? this.sitOut(seat.id) : 'Diesen Platz gibt es nicht.';
    }
    if (type === 'insure') {
      const seat = this.actingSeat(payload);
      return seat ? this.insure(seat.id, payload.take === true) : 'Diesen Platz gibt es nicht.';
    }
    if (type === 'next') return this.nextRound();
    if (this.stage === 'insurance') return 'Erst entscheiden alle über die Versicherung.';
    if (this.stage === 'result') return 'Die Runde ist vorbei – weiter mit „Nächste Runde“.';
    if (this.stage !== 'turns') return this.stage === 'betting' ? 'Erst setzen alle ihren Einsatz.' : 'Der Geber ist dran.';
    switch (type) {
      case 'hit': return this.hit();
      case 'stand': return this.stand();
      case 'double': return this.double();
      case 'split': return this.split();
      case 'surrender': return this.surrender();
      default: return 'Unbekannter Spielzug.';
    }
  }

  bet(seatId: string, amount: unknown, side: unknown = 0): ActionResult {
    if (this.stage !== 'betting') return 'Gerade wird nicht gesetzt.';
    const p = this.players.get(seatId);
    if (!p) return 'Diesen Platz gibt es nicht.';
    if (p.bet !== null) return 'Der Einsatz steht schon.';
    if (p.chips < MIN_BET) return 'Kein Geld mehr – du setzt aus.';
    if (!Number.isInteger(amount) || (amount as number) < MIN_BET) return `Der Einsatz ist mindestens ${MIN_BET} € (in ganzen Euro).`;
    if ((amount as number) > p.chips) return 'So viel Geld hast du nicht.';
    // Seitenwette: in ganzen Euro, höchstens so hoch wie der Einsatz
    const extra = side === undefined || side === null ? 0 : side;
    if (!Number.isInteger(extra) || (extra as number) < 0) return 'Die Seitenwette geht nur in ganzen Euro.';
    if ((extra as number) > 0 && !this.sideKind) return 'In dieser Runde gibt es keine Seitenwette.';
    if ((extra as number) > (amount as number)) return 'Die Seitenwette ist höchstens so hoch wie der Einsatz.';
    if ((amount as number) + (extra as number) > p.chips) return 'So viel Geld hast du nicht.';
    p.chips -= (amount as number) + (extra as number);
    p.bet = amount as number;
    p.side = extra as number;
    this.note(seatId, 'bet');
    if (!this.seats.some((s) => this.needsBet(s.id))) this.deal();
    return null;
  }

  /** Alleine spielen: Ist das Geld weg, gibt es neues Startgeld – so läuft derselbe Stand über Tage weiter. */
  rebuy(seatId: string): ActionResult {
    if (this.seats.length !== 1) return 'Neues Startgeld gibt es nur beim Alleinespielen.';
    if (this.stage !== 'betting') return 'Das geht nur vor dem Setzen.';
    const p = this.players.get(seatId);
    if (!p) return 'Diesen Platz gibt es nicht.';
    if (p.chips >= MIN_BET) return 'Du hast noch Geld.';
    p.chips = START_CHIPS;
    p.rebuys++;
    this.note(seatId, 'rebuy');
    return null;
  }

  /** Ein Platz setzt diese Runde aus (z. B. weil die Person offline ist) – die anderen spielen weiter. */
  sitOut(seatId: string): ActionResult {
    if (this.stage !== 'betting') return 'Gerade wird nicht gesetzt.';
    const p = this.players.get(seatId);
    if (!p) return 'Diesen Platz gibt es nicht.';
    if (p.bet !== null) return 'Der Einsatz steht schon.';
    if (!this.needsBet(seatId)) return null;
    const others = this.seats.filter((s) => s.id !== seatId);
    if (!others.some((s) => this.player(s.id).bet !== null || this.needsBet(s.id))) return 'Mindestens eine Person muss mitspielen.';
    p.out = true;
    this.note(seatId, 'sitout');
    if (!this.seats.some((s) => this.needsBet(s.id))) this.deal();
    return null;
  }

  private needsInsurance(seatId: string): boolean {
    const p = this.player(seatId);
    return this.stage === 'insurance' && p.bet !== null && p.insurance === null;
  }

  /** Der Geber zeigt ein Ass: für den halben Einsatz versichern (zahlt 2:1, wenn er Blackjack hat) – oder nicht. */
  insure(seatId: string, take: boolean): ActionResult {
    if (this.stage !== 'insurance') return 'Gerade gibt es nichts zu versichern.';
    const p = this.players.get(seatId);
    if (!p || p.bet === null) return 'Dieser Platz spielt nicht mit.';
    if (p.insurance !== null) return 'Das ist schon entschieden.';
    const price = p.bet / 2;
    if (take && p.chips < price) return 'Dafür reicht dein Geld nicht.';
    p.insurance = take ? price : 0;
    if (take) p.chips -= price;
    this.note(seatId, 'insure');
    if (!this.seats.some((s) => this.needsInsurance(s.id))) this.peek();
    return null;
  }

  /** Nach dem Ergebnis: Tisch abräumen, neue Einsätze. */
  nextRound(): ActionResult {
    // Zwei Geräte tippen gleichzeitig auf „Nächste Runde“: das zweite ändert nichts mehr
    if (this.stage === 'betting') return null;
    if (this.stage !== 'result') return 'Die Runde läuft noch.';
    for (const p of this.players.values()) {
      p.hands = [];
      p.out = false;
      p.insurance = null;
      p.side = 0;
      p.sideResult = null;
      p.sidePaid = false;
    }
    this.dealer = [];
    this.holeRevealed = false;
    this.round++;
    this.stage = 'betting';
    this.pickSide();
    this.note(null, 'next');
    return null;
  }

  private draw(): Card {
    if (this.stacked.length > 0) return this.stacked.shift()!;
    if (this.shoe.length === 0) this.shoe = freshShoe(this.random);
    return this.shoe.pop()!;
  }

  private deal(): void {
    if (this.shoe.length < RESHUFFLE_BELOW) {
      this.shoe = freshShoe(this.random);
      this.note(null, 'shuffle');
    }
    const inRound = this.seats.filter((s) => this.player(s.id).bet !== null);
    for (const seat of this.seats) {
      const p = this.player(seat.id);
      p.hands = p.bet === null ? [] : [{ cards: [], bet: p.bet, doubled: false, fromSplit: false, status: 'playing', result: null, payout: 0 }];
    }
    this.dealer = [];
    this.holeRevealed = false;
    for (let pass = 0; pass < 2; pass++) {
      for (const seat of inRound) this.player(seat.id).hands[0].cards.push(this.draw());
      this.dealer.push(this.draw());
    }
    for (const seat of inRound) {
      const hand = this.player(seat.id).hands[0];
      if (isBlackjack(hand.cards)) hand.status = 'blackjack';
    }
    this.note(null, 'deal');
    for (const p of this.players.values()) p.insurance = null;
    // Paar- und Dreierwette stehen mit den ausgeteilten Karten fest und werden gleich ausgezahlt
    if (this.sideKind === 'pair' || this.sideKind === 'trio') {
      for (const seat of inRound) {
        const p = this.player(seat.id);
        if (p.side <= 0) continue;
        const cards = p.hands[0].cards;
        this.resolveSide(p, this.sideKind === 'pair' ? pairOutcome(cards) : trioOutcome(cards, this.dealer[0]));
        p.sidePaid = true;
        p.chips += p.sideResult!.payout;
      }
    }
    // Zeigt der Geber ein Ass, dürfen sich alle erst versichern. Computer tun das nie; wer es sich
    // nicht leisten kann, wird nicht gefragt.
    if (rankOf(this.dealer[0]) === 'A') {
      this.stage = 'insurance';
      for (const seat of inRound) {
        const p = this.player(seat.id);
        if (seat.bot || p.chips < p.bet! / 2) p.insurance = 0;
      }
      if (this.seats.some((s) => this.needsInsurance(s.id))) return;
    }
    this.peek();
  }

  private resolveSide(p: Player, outcome: SideOutcome): void {
    p.sideResult = { label: outcome.label, payout: outcome.odds > 0 ? p.side * (outcome.odds + 1) : 0 };
  }

  /** Geber schaut bei Ass oder Zehn unter die verdeckte Karte: Blackjack → Runde sofort vorbei. */
  private peek(): void {
    if ((cardValue(this.dealer[0]) >= 10 || rankOf(this.dealer[0]) === 'A') && isBlackjack(this.dealer)) {
      this.holeRevealed = true;
      this.settle();
      return;
    }
    // Kein Geber-Blackjack: Ein Blackjack der Spieler steht damit fest und wird sofort ausgezahlt (3:2)
    for (const p of this.players.values()) {
      for (const hand of p.hands) {
        if (hand.status !== 'blackjack' || hand.fromSplit) continue;
        hand.result = 'blackjack';
        hand.payout = hand.bet + (hand.bet * 3) / 2;
        hand.paid = true;
        p.chips += hand.payout;
      }
    }
    this.stage = 'turns';
    this.proceed();
  }

  /** Nächste Hand, die noch spielt – oder der Geber ist dran. */
  private proceed(): void {
    for (let i = 0; i < this.seats.length; i++) {
      const hands = this.player(this.seats[i].id).hands;
      if (hands.some((h) => h.status === 'playing')) {
        this.current = i;
        return;
      }
    }
    this.stage = 'dealer';
  }

  private activeHand(): Hand | undefined {
    const seat = this.currentSeat();
    return seat ? this.player(seat.id).hands.find((h) => h.status === 'playing') : undefined;
  }

  /** Nach einer Karte: über 21 → verloren, genau 21 → automatisch halten. */
  private check(hand: Hand): void {
    const { total } = handValue(hand.cards);
    if (total > 21) hand.status = 'bust';
    else if (total === 21) hand.status = 'stand';
  }

  private canDouble(hand: Hand, p: Player): boolean {
    return hand.cards.length === 2 && p.chips >= hand.bet && !(hand.fromSplit && rankOf(hand.cards[0]) === 'A');
  }

  private canSplit(hand: Hand, p: Player): boolean {
    return hand.cards.length === 2 && cardValue(hand.cards[0]) === cardValue(hand.cards[1]) &&
      p.hands.length < MAX_HANDS && p.chips >= hand.bet;
  }

  /** Aufgeben geht nur als allererste Entscheidung: mit den zwei ausgeteilten Karten, nicht nach dem Teilen. */
  private canSurrender(hand: Hand): boolean {
    return hand.cards.length === 2 && !hand.fromSplit;
  }

  /** Aufgeben: Die Hand ist vorbei, der halbe Einsatz kommt zurück. */
  surrender(): ActionResult {
    const hand = this.activeHand();
    if (!hand) return 'Gerade ist keine Hand dran.';
    if (!this.canSurrender(hand)) return 'Aufgeben geht nur gleich am Anfang, mit den ersten zwei Karten.';
    hand.status = 'surrender';
    this.note(this.currentSeat()!.id, 'surrender');
    this.proceed();
    return null;
  }

  hit(): ActionResult {
    const hand = this.activeHand();
    if (!hand) return 'Gerade ist keine Hand dran.';
    hand.cards.push(this.draw());
    this.check(hand);
    this.note(this.currentSeat()!.id, 'hit');
    this.proceed();
    return null;
  }

  stand(): ActionResult {
    const hand = this.activeHand();
    if (!hand) return 'Gerade ist keine Hand dran.';
    hand.status = 'stand';
    this.note(this.currentSeat()!.id, 'stand');
    this.proceed();
    return null;
  }

  double(): ActionResult {
    const hand = this.activeHand();
    if (!hand) return 'Gerade ist keine Hand dran.';
    const p = this.player(this.currentSeat()!.id);
    if (hand.cards.length !== 2) return 'Verdoppeln geht nur mit den ersten zwei Karten.';
    if (!this.canDouble(hand, p)) return 'Dafür reichen deine Chips nicht.';
    p.chips -= hand.bet;
    hand.bet *= 2;
    hand.doubled = true;
    hand.cards.push(this.draw());
    hand.status = handValue(hand.cards).total > 21 ? 'bust' : 'stand';
    this.note(this.currentSeat()!.id, 'double');
    this.proceed();
    return null;
  }

  split(): ActionResult {
    const hand = this.activeHand();
    if (!hand) return 'Gerade ist keine Hand dran.';
    const seatId = this.currentSeat()!.id;
    const p = this.player(seatId);
    if (hand.cards.length !== 2 || cardValue(hand.cards[0]) !== cardValue(hand.cards[1])) {
      return 'Teilen geht nur mit zwei gleichwertigen Karten.';
    }
    if (p.hands.length >= MAX_HANDS) return `Höchstens ${MAX_HANDS} Hände.`;
    if (p.chips < hand.bet) return 'Dafür reichen deine Chips nicht.';
    p.chips -= hand.bet;
    const second: Hand = { cards: [hand.cards.pop()!], bet: hand.bet, doubled: false, fromSplit: true, status: 'playing', result: null, payout: 0 };
    hand.fromSplit = true;
    p.hands.splice(p.hands.indexOf(hand) + 1, 0, second);
    hand.cards.push(this.draw());
    second.cards.push(this.draw());
    const aces = rankOf(hand.cards[0]) === 'A';
    for (const h of [hand, second]) {
      // Geteilte Asse bekommen nur je eine Karte.
      if (aces) h.status = handValue(h.cards).total > 21 ? 'bust' : 'stand';
      else this.check(h);
    }
    this.note(seatId, 'split');
    this.proceed();
    return null;
  }

  /**
   * Server-Schritt: Computer-Mitspieler setzen bzw. ziehen; der Geber deckt auf und zieht.
   * Ein sichtbarer Schritt pro Aufruf, damit alle mitverfolgen können.
   */
  botStep(): ActionResult {
    if (this.phase !== 'playing') return 'Das Spiel läuft nicht.';
    if (this.stage === 'betting') {
      const bots = this.seats.filter((s) => s.bot && this.needsBet(s.id));
      if (bots.length === 0) return 'Kein Computer muss setzen.';
      for (const seat of bots) {
        const error = this.bet(seat.id, botBet(this.player(seat.id).chips, MIN_BET));
        if (error) return error;
        if (this.stage !== 'betting') break;
      }
      return null;
    }
    if (this.stage === 'dealer') return this.dealerStep();
    const seat = this.currentSeat();
    if (!seat?.bot) return 'Gerade ist kein Computer dran.';
    switch (this.advice(seat.id)) {
      case 'split': return this.split();
      case 'double': return this.double();
      case 'stand': return this.stand();
      default: return this.hit();
    }
  }

  private advice(seatId: string): Decision | null {
    const hand = this.currentSeat()?.id === seatId ? this.activeHand() : undefined;
    if (!hand) return null;
    const p = this.player(seatId);
    return advise(hand.cards, this.dealer[0], { canDouble: this.canDouble(hand, p), canSplit: this.canSplit(hand, p) });
  }

  private dealerStep(): ActionResult {
    if (!this.holeRevealed) {
      this.holeRevealed = true;
      this.note(null, 'reveal');
      return null;
    }
    // Ziehen lohnt nur, wenn noch eine Hand im Spiel ist (nicht alle überkauft oder Blackjack).
    // … oder jemand darauf gewettet hat, dass der Geber sich überkauft
    const contest = [...this.players.values()].some((p) => p.hands.some((h) => h.status === 'stand') || (this.sideKind === 'bust' && p.side > 0));
    if (contest && handValue(this.dealer).total < 17) {
      this.dealer.push(this.draw());
      this.note(null, 'draw');
      return null;
    }
    this.settle();
    return null;
  }

  private settle(): void {
    const dealer = handValue(this.dealer).total;
    const dealerBlackjack = isBlackjack(this.dealer);
    for (const p of this.players.values()) {
      if (p.bet === null) {
        p.lastNet = null;
        continue;
      }
      let staked = 0;
      let returned = 0;
      let already = 0;
      for (const hand of p.hands) {
        const natural = hand.status === 'blackjack' && !hand.fromSplit;
        const total = handValue(hand.cards).total;
        let result: HandResult;
        if (hand.status === 'surrender') result = 'surrender';
        else if (hand.status === 'bust') result = 'lose';
        else if (natural) result = dealerBlackjack ? 'push' : 'blackjack';
        else if (dealerBlackjack) result = 'lose';
        else if (dealer > 21 || total > dealer) result = 'win';
        else if (total === dealer) result = 'push';
        else result = 'lose';
        hand.result = result;
        hand.payout = result === 'blackjack' ? hand.bet + (hand.bet * 3) / 2
          : result === 'win' ? hand.bet * 2
          : result === 'push' ? hand.bet
          : result === 'surrender' ? hand.bet / 2
          : 0;
        if (hand.status === 'playing') hand.status = 'stand';
        staked += hand.bet;
        returned += hand.payout;
        if (hand.paid) already += hand.payout;
      }
      // Versicherung: zahlt 2:1, wenn der Geber Blackjack hat – sonst ist sie weg
      const insured = p.insurance ?? 0;
      staked += insured;
      if (dealerBlackjack) returned += insured * 3;
      // Seitenwette: „Geber platzt“ entscheidet sich erst jetzt, die anderen sind schon ausgezahlt
      if (p.side > 0) {
        if (!p.sideResult) this.resolveSide(p, bustOutcome(this.dealer, dealer));
        staked += p.side;
        returned += p.sideResult!.payout;
        if (p.sidePaid) already += p.sideResult!.payout;
      }
      p.chips += returned - already;
      p.lastNet = returned - staked;
      p.bet = null;
    }
    this.history.push({ round: this.round, cards: [...this.dealer], value: dealer, blackjack: dealerBlackjack, bust: dealer > 21 });
    if (this.history.length > 20) this.history.shift();
    this.note(null, 'settle');
    const rounds = this.settings.rounds ?? 0;
    // Wer alleine spielt, kann sich neues Startgeld holen – dann ist bei 0 € nicht Schluss
    const anyoneCanBet = this.seats.length === 1 || this.seats.some((s) => this.player(s.id).chips >= MIN_BET);
    if ((rounds > 0 && this.round >= rounds) || !anyoneCanBet) {
      this.stage = 'result';
      this.phase = 'finished';
      return;
    }
    // Das Ergebnis bleibt liegen – weiter geht es erst mit „Nächste Runde“ (nextRound)
    this.stage = 'result';
  }

  // ---- Spielstand ---------------------------------------------------------------------------

  /**
   * Gespeichert wird immer der Stand „vor der nächsten Runde“ – nie eine laufende Hand. Sind schon
   * Karten ausgeteilt, gelten die Einsätze dieser Runde als verloren: Wer mitten in einer Hand
   * aufhört und später weiterspielt, wird eine schlechte Hand so nicht los. Wäre das Spiel damit
   * vorbei (letzte Runde, kein Geld mehr), gibt es nichts zum Weiterspielen.
   */
  override snapshot(): { data: unknown; summary: string } | null {
    if (this.phase !== 'playing') return null;
    const betting = this.stage === 'betting';
    const round = betting ? this.round : this.round + 1;
    const rounds = this.settings.rounds ?? 0;
    // Beim Setzen ist noch nichts passiert: ein schon gelegter Einsatz geht zurück
    const chips = this.seats.map((s) => this.player(s.id).chips + (betting && this.player(s.id).bet !== null ? this.player(s.id).bet! + this.player(s.id).side : 0));
    if ((rounds > 0 && round > rounds) || (this.seats.length > 1 && !chips.some((c) => c >= MIN_BET))) return null;
    const abandoned = this.stage === 'insurance' || this.stage === 'turns' || this.stage === 'dealer';
    return {
      summary: `${chips.map(euro).join(' / ')} · Runde ${round}${rounds ? ` von ${rounds}` : ''}`
        + (abandoned ? ' (die begonnene Hand zählt als verloren)' : ''),
      data: { v: 1, rounds, round, chips, rebuys: this.seats.map((s) => this.player(s.id).rebuys), shoe: [...this.shoe], sides: this.allowedSides() },
    };
  }

  override restore(raw: unknown): boolean {
    if (this.phase !== 'setup' || !raw || typeof raw !== 'object') return false;
    const d = raw as Record<string, unknown>;
    if (d.v !== 1 || !Array.isArray(d.chips) || !Array.isArray(d.shoe)) return false;
    if (d.chips.length !== this.seats.length || this.seats.length === 0) return false;
    // Geld: in halben Euro (Blackjack zahlt 3:2), nie negativ
    const money = (v: unknown): v is number =>
      typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e7 && Number.isInteger(v * 2);
    if (!d.chips.every(money) || (d.chips.length > 1 && !d.chips.some((c) => c >= MIN_BET))) return false;
    const count = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 1e6;
    const rebuys = Array.isArray(d.rebuys) && d.rebuys.length === d.chips.length && d.rebuys.every(count) ? (d.rebuys as number[]) : [];
    if (typeof d.round !== 'number' || !Number.isInteger(d.round) || d.round < 1 || d.round > 1e7) return false;
    const spec = this.settingSpecs.find((s) => s.id === 'rounds');
    if (typeof d.rounds !== 'number' || !spec?.options.some((o) => o.value === d.rounds)) return false;
    if (d.rounds > 0 && d.round > d.rounds) return false;
    // Schlitten: nur echte Karten, keine öfter als es sie in sechs Decks gibt
    if (d.shoe.length > DECKS * 52) return false;
    const counts = new Map<string, number>();
    for (const card of d.shoe) {
      if (!isCard(card)) return false;
      const n = (counts.get(card) ?? 0) + 1;
      if (n > DECKS) return false;
      counts.set(card, n);
    }

    this.settings.rounds = d.rounds;
    // Erlaubte Seitenwetten wie beim Speichern (ältere Spielstände: wie in der Lobby eingestellt)
    if (Array.isArray(d.sides)) for (const kind of SIDE_KINDS) this.settings[`side_${kind}`] = d.sides.includes(kind) ? 1 : 0;
    const chips = d.chips as number[];
    this.players = new Map(this.seats.map((s, i) => [s.id, newPlayer(chips[i], rebuys[i] ?? 0)]));
    // Dieselben Karten, aber neu gemischt: aus einem Spielstand lässt sich keine Reihenfolge ablesen
    const shoe = [...(d.shoe as Card[])];
    for (let i = shoe.length - 1; i > 0; i--) {
      const j = this.random(0, i + 1);
      [shoe[i], shoe[j]] = [shoe[j], shoe[i]];
    }
    this.shoe = shoe;
    this.stacked = [];
    this.dealer = [];
    this.history = [];
    this.holeRevealed = false;
    this.round = d.round;
    this.stage = 'betting';
    this.current = 0;
    this.lastAction = null;
    this.phase = 'playing';
    this.pickSide();
    return true;
  }

  private note(seatId: string | null, type: LastAction['type']): void {
    this.lastAction = { seq: ++this.actionSeq, seatId, type };
  }

  // ---- Ansicht -------------------------------------------------------------------------------

  protected gameView(_connected: ReadonlySet<string>): EinundzwanzigView {
    const playing = this.phase === 'playing';
    const seat = this.currentSeat();
    const hand = this.activeHand();
    const shown = this.holeRevealed ? this.dealer : this.dealer.slice(0, 1);
    const dealerValue = handValue(shown);
    let options: EinundzwanzigView['options'] = null;
    if (seat && hand) {
      const p = this.player(seat.id);
      options = { hit: true, stand: true, double: this.canDouble(hand, p), split: this.canSplit(hand, p), surrender: this.canSurrender(hand) };
    }
    return {
      stage: playing ? this.stage : null,
      round: this.round,
      rounds: this.settings.rounds ?? 0,
      minBet: MIN_BET,
      startChips: START_CHIPS,
      dealer: {
        cards: this.dealer.map((c, i) => (i === 1 && !this.holeRevealed ? null : c)),
        value: this.dealer.length ? dealerValue.total : null,
        soft: dealerValue.soft,
        revealed: this.holeRevealed,
        blackjack: this.holeRevealed && isBlackjack(this.dealer),
        bust: dealerValue.total > 21,
      },
      players: Object.fromEntries(this.seats.map((s) => {
        const p = this.players.get(s.id) ?? newPlayer(START_CHIPS);
        return [s.id, {
          chips: p.chips,
          bet: p.bet,
          broke: playing && this.stage === 'betting' && p.bet === null && p.chips < MIN_BET,
          out: p.out,
          rebuys: p.rebuys,
          insurance: p.insurance,
          lastNet: p.lastNet,
          side: p.side,
          sideResult: p.sideResult,
          hands: p.hands.map((h) => {
            const v = handValue(h.cards);
            return { cards: h.cards, bet: h.bet, value: v.total, soft: v.soft, status: h.status, doubled: h.doubled, result: h.result, payout: h.payout };
          }),
        }];
      })),
      sideBet: this.sideKind ? { kind: this.sideKind, name: SIDE_NAMES[this.sideKind] } : null,
      dealerHistory: this.history,
      active: seat && hand ? { seatId: seat.id, hand: this.player(seat.id).hands.indexOf(hand) } : null,
      options,
      hint: seat && !seat.bot ? this.advice(seat.id) : null,
      waitingFor: !playing ? []
        : this.stage === 'betting' ? this.seats.filter((s) => this.needsBet(s.id)).map((s) => s.id)
        : this.stage === 'insurance' ? this.seats.filter((s) => this.needsInsurance(s.id)).map((s) => s.id) : [],
      lastAction: this.lastAction,
      shoeLeft: this.shoe.length,
      ranking: this.phase === 'finished'
        ? this.seats.map((s) => ({ seatId: s.id, total: this.player(s.id).chips })).sort((a, b) => b.total - a.total)
        : [],
    };
  }
}
