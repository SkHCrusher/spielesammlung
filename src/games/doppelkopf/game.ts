// Doppelkopf: Stichspiel für vier. Zwei Kartensätze (jede Karte doppelt), die beiden Kreuz-Damen
// spielen zusammen (Re) gegen die anderen (Kontra) – wer zu wem gehört, zeigt sich erst im Spiel.
// Die Handkarten bleiben auf dem Server: Jedes Gerät bekommt nur die eigenen zu sehen.
// Gespielt wird das Normalspiel mit Hochzeit und Sonderpunkten (Fuchs, Karlchen, Doppelkopf).

import { expertCard, smartCard } from './bot.js';
import { shuffle, TableGame, type ActionResult, type Random, type Seat } from '../table.js';

/** Farben: C = Kreuz, S = Pik, H = Herz, D = Karo. */
export const SUITS = ['C', 'S', 'H', 'D'] as const;
export type Suit = (typeof SUITS)[number];
/** Werte: 9, T = Zehn, J = Bube, Q = Dame, K = König, A = Ass. */
export const RANKS = ['9', 'T', 'J', 'Q', 'K', 'A'] as const;
export type Rank = (typeof RANKS)[number];
/** Karte als Text: Farbe + Wert + welche der beiden gleichen (a/b), z. B. „HTa“ = eine Herz-Zehn. */
export type Card = string;
export type Party = 're' | 'kontra';

export const suitOf = (card: Card): Suit => card[0] as Suit;
export const rankOf = (card: Card): Rank => card[1] as Rank;
/** Dieselbe Karte ohne die Unterscheidung a/b. */
export const faceOf = (card: Card): string => card.slice(0, 2);

export function isCard(value: unknown): value is Card {
  return typeof value === 'string' && /^[CSHD][9TJQKA][ab]$/.test(value);
}

/** 48 Karten – oder 40 ohne die Neunen. */
export function fullDeck(nines = true): Card[] {
  return SUITS.flatMap((suit) => RANKS.filter((rank) => nines || rank !== '9').flatMap((rank) => [`${suit}${rank}a`, `${suit}${rank}b`]));
}

/** Augen je Karte – zusammen 240. */
const EYES: Record<Rank, number> = { 9: 0, J: 2, Q: 3, K: 4, T: 10, A: 11 };
export const eyesOf = (card: Card): number => EYES[rankOf(card)];

/** Trümpfe von unten nach oben: Karo, dann die Buben, die Damen und ganz oben die Herz-Zehnen. */
const TRUMPS = ['D9', 'DK', 'DT', 'DA', 'DJ', 'HJ', 'SJ', 'CJ', 'DQ', 'HQ', 'SQ', 'CQ', 'HT'];
/** Stärke eines Trumpfs (0 = kleinster) – oder -1, wenn die Karte kein Trumpf ist. */
export const trumpPower = (card: Card): number => TRUMPS.indexOf(faceOf(card));
export const isTrump = (card: Card): boolean => trumpPower(card) >= 0;
/** In den Farben gilt: Ass, Zehn, König, Neun. */
const PLAIN = '9KTA';
/** Was bedient werden muss: „T“ für Trumpf, sonst die Farbe. */
export const groupOf = (card: Card): 'T' | Suit => (isTrump(card) ? 'T' : suitOf(card));

/** Welche Karten der Hand dürfen auf diesen Stich? Trumpf bzw. Farbe bedienen, wenn möglich. */
export function playable(hand: readonly Card[], trick: readonly { card: Card }[]): Card[] {
  if (trick.length === 0) return [...hand];
  const lead = groupOf(trick[0].card);
  const follow = hand.filter((card) => groupOf(card) === lead);
  return follow.length > 0 ? follow : [...hand];
}

/**
 * Wer gewinnt den Stich? Der höchste Trumpf, sonst die höchste Karte der angespielten Farbe. Von zwei gleichen
 * Karten gewinnt die zuerst gelegte – außer mit `secondDulle`: Dann sticht die zweite Herz-Zehn die erste.
 */
export function trickWinner<T extends { card: Card }>(trick: readonly T[], secondDulle = false): T {
  const lead = groupOf(trick[0].card);
  return trick.reduce((best, play) => {
    const [mine, theirs] = [trumpPower(play.card), trumpPower(best.card)];
    if (mine >= 0) return mine > theirs || (mine === theirs && secondDulle && faceOf(play.card) === 'HT') ? play : best;
    if (theirs >= 0 || suitOf(play.card) !== lead) return best;
    return PLAIN.indexOf(rankOf(play.card)) > PLAIN.indexOf(rankOf(best.card)) ? play : best;
  });
}

/** Sortiert eine Hand: erst die Trümpfe von oben nach unten, dann Kreuz, Pik, Herz – jeweils vom Ass abwärts. */
export function sortHand(cards: Card[]): Card[] {
  const key = (card: Card) => (isTrump(card) ? 100 - trumpPower(card) : 200 + SUITS.indexOf(suitOf(card)) * 10 - PLAIN.indexOf(rankOf(card)));
  return cards.sort((x, y) => key(x) - key(y) || x.localeCompare(y));
}

export type Stage = 'play' | 'scored';

interface Play {
  seatId: string;
  card: Card;
}

/** Eine Zeile der Abrechnung: wofür welche Partei einen Punkt bekommt. */
export interface ScoreLine {
  party: Party;
  text: string;
}

export interface GameResult {
  game: number;
  re: string[];
  kontra: string[];
  eyes: Record<Party, number>;
  winner: Party;
  /** Hochzeit ohne Partner: eine Person allein gegen drei. */
  solo: boolean;
  wedding: boolean;
  lines: ScoreLine[];
  /** Spielwert: Punkte der Gewinner minus Sonderpunkte der Verlierer. */
  value: number;
  delta: Record<string, number>;
}

export interface DoppelkopfView {
  /** Zählt die Partien in diesem Raum – daran erkennt der Client eine neue Partie. */
  match: number;
  stage: Stage | null;
  /** Laufendes Spiel und wie viele gespielt werden. */
  game: number;
  games: number;
  nines: boolean;
  secondDulle: boolean;
  /** Zählen Fuchs, Doppelkopf und Karlchen? Ohne gibt es nur die klassischen Punkte. */
  specials: boolean;
  dealerSeatId: string | null;
  /** Je Platz: Anzahl der Handkarten; die Karten selbst nur für das eigene Gerät. */
  hands: Record<string, { count: number; cards: Card[] | null }>;
  /** Karten, die der Platz am Zug jetzt spielen darf – nur für dessen Gerät. */
  playable: Card[];
  trick: Play[];
  lastTrick: { seq: number; plays: Play[]; winnerSeatId: string; eyes: number } | null;
  /** Gewonnene Stiche je Platz. */
  tricks: Record<string, number>;
  /** Wer zu welcher Partei gehört, soweit dieses Gerät es weiß: die eigene immer, fremde erst, wenn sie sich gezeigt haben. */
  parties: Record<string, Party | null>;
  /** Hochzeit: wer beide Kreuz-Damen hält, mit wem – oder ob die Person allein spielt. `open`: Der Partner wird noch gesucht. */
  wedding: { seatId: string; partnerSeatId: string | null; solo: boolean; open: boolean } | null;
  scores: Record<string, number>;
  history: GameResult[];
  ranking: { seatId: string; total: number }[];
}

/** Sonderpunkt, der während des Spiels anfällt – die Partei steht erst bei der Abrechnung fest. */
interface Extra {
  kind: 'fuchs' | 'doppelkopf' | 'karlchen';
  by: string;
  /** Beim Fuchs: wem er gehörte. */
  from?: string;
}

/** Was der Computer auf einem Platz weiß – nicht mehr als eine Person, die mitzählt. */
export interface BotTable {
  hand: readonly Card[];
  trick: readonly Play[];
  me: string;
  /** Parteien, soweit bekannt (die eigene immer). */
  parties: Record<string, Party | null>;
  /** Alles, was in diesem Spiel schon gefallen ist. */
  gone: readonly Card[];
  secondDulle: boolean;
}

/** Wert einer Karte fürs Abwerfen: erst Fehlkarten mit wenig Augen, Trümpfe zuletzt und von unten. */
const cost = (card: Card) => (isTrump(card) ? 1000 + trumpPower(card) * 20 : 0) + eyesOf(card);

/**
 * Karte des Computers. Ausspielen: ein Ass in einer noch nicht gespielten Farbe, sonst zieht Re Trumpf und Kontra
 * spielt Fehl. Bedienen: Liegt die eigene Partei sicher vorn, schmiert er Augen; sonst sticht er, wenn es sich lohnt
 * (als Letzter so billig wie möglich), und wirft andernfalls die wertloseste Karte ab.
 */
export function botCard(table: BotTable): Card {
  const { hand, trick, me, parties, gone, secondDulle } = table;
  const options = playable(hand, trick);
  const cheap = [...options].sort((x, y) => cost(x) - cost(y));
  if (trick.length === 0) {
    const fresh = options.filter((card) => !isTrump(card) && rankOf(card) === 'A' && !gone.some((g) => !isTrump(g) && suitOf(g) === suitOf(card)));
    if (fresh.length) {
      const held = (card: Card) => hand.filter((c) => !isTrump(c) && suitOf(c) === suitOf(card)).length;
      return fresh.sort((x, y) => held(x) - held(y))[0];
    }
    const trumps = options.filter(isTrump).sort((x, y) => trumpPower(x) - trumpPower(y));
    const plain = cheap.filter((card) => !isTrump(card));
    if (parties[me] === 're' && trumps.length) return trumps.find((card) => trumpPower(card) >= trumpPower('DJa')) ?? trumps[0];
    return plain[0] ?? trumps[0];
  }
  const best = trickWinner(trick, secondDulle);
  const last = trick.length === 3;
  const wins = (card: Card) => trickWinner([...trick, { seatId: me, card }], secondDulle).card === card;
  const winning = cheap.filter(wins);
  const eyes = trick.reduce((sum, play) => sum + eyesOf(play.card), 0);
  const mine = parties[me];
  const friend = mine !== null && parties[best.seatId] === mine;
  if (friend) {
    // Sicher ist der Stich als Letzter – oder wenn ganz oben schon ein hoher Trumpf liegt
    const safe = last || trumpPower(best.card) >= trumpPower('SQa');
    if (!safe) return cheap[0];
    // Augen dazugeben, aber keine Buben, Damen und Herz-Zehnen verschenken
    const fat = options.filter((card) => trumpPower(card) < trumpPower('DJa')).sort((x, y) => eyesOf(y) - eyesOf(x) || cost(x) - cost(y));
    return fat[0] ?? cheap[0];
  }
  if (winning.length && (last || eyes >= 10 || !isTrump(trick[0].card))) {
    if (last) return winning[0];
    // Davor lieber eine Karte, die schwer zu überstechen ist: das Ass der Farbe bzw. ein hoher Trumpf
    return eyes >= 10 || !isTrump(trick[0].card) ? winning[winning.length - 1] : winning[0];
  }
  return cheap[0];
}

export class DoppelkopfGame extends TableGame<DoppelkopfView> {
  override readonly privateViews = true;
  private stage: Stage = 'play';
  private match = 0;
  private game = 0;
  private games = 0;
  private nines = true;
  private secondDulle = false;
  private specials = true;
  private dealer = 0;
  private hands = new Map<string, Card[]>();
  private trick: Play[] = [];
  private lastTrick: DoppelkopfView['lastTrick'] = null;
  private seq = 0;
  private trickNo = 0;
  /** Gewonnene Karten je Platz. */
  private won = new Map<string, Card[]>();
  private tricks = new Map<string, number>();
  private party = new Map<string, Party>();
  /** Plätze, deren Partei alle kennen. */
  private shown = new Set<string>();
  private wedding: { seatId: string; partnerSeatId: string | null; solo: boolean; open: boolean } | null = null;
  private extras: Extra[] = [];
  private gone: Card[] = [];
  /** Was ein Platz nachweislich nicht mehr hat ('T' oder Farbe) – das sieht jede/r am Tisch. */
  private voids = new Map<string, Set<string>>();
  private level = 1;
  /** Vermutete Parteien: Wer als Erstes Trumpf anspielt, ist meist Re; wer Fehl ohne Ass anspielt, meist Kontra. */
  private hints = new Map<string, Party>();
  private scores = new Map<string, number>();
  private history: GameResult[] = [];
  /** Vorgegebene Karten für das nächste Austeilen (Tests): reihum ab der Person links vom Geber. */
  private stacked: Card[] = [];

  constructor(random?: Random) {
    super({ minSeats: 4, maxSeats: 4 }, random, [
      {
        id: 'spiele',
        label: 'Spiele',
        options: [
          { value: 4, label: '4 (kurz)' },
          { value: 8, label: '8' },
          { value: 12, label: '12' },
          { value: 16, label: '16' },
        ],
        default: 8,
      },
      {
        id: 'neunen',
        label: 'Neunen',
        options: [
          { value: 1, label: 'Mit (48 Karten)' },
          { value: 0, label: 'Ohne (40 Karten)' },
        ],
        default: 1,
      },
      {
        id: 'dulle',
        label: 'Zweite Herz-Zehn',
        options: [
          { value: 0, label: 'Die erste sticht' },
          { value: 1, label: 'Sticht die erste' },
        ],
        default: 0,
      },
      {
        id: 'sonder',
        label: 'Sonderpunkte',
        options: [
          { value: 1, label: 'Mit (Fuchs, Doppelkopf, Karlchen)' },
          { value: 0, label: 'Ohne (klassisch)' },
        ],
        default: 1,
      },
      {
        id: 'computer',
        label: 'Computer-Spieler',
        options: [
          { value: 0, label: 'Leicht' },
          { value: 1, label: 'Mittel' },
          { value: 2, label: 'Stark' },
        ],
        default: 1,
      },
    ]);
  }

  /** Tests: Diese Karten werden beim nächsten Austeilen zuerst verteilt (reihum, beginnend links vom Geber). */
  stackDeck(...cards: Card[]): void {
    this.stacked = cards;
  }

  protected onStart(): void {
    this.match++;
    this.games = this.settings.spiele;
    this.nines = this.settings.neunen === 1;
    this.secondDulle = this.settings.dulle === 1;
    this.specials = this.settings.sonder === 1;
    this.level = this.settings.computer;
    this.game = 0;
    this.dealer = this.seats.length - 1;
    this.scores = new Map(this.seats.map((seat) => [seat.id, 0]));
    this.history = [];
    this.deal();
  }

  protected onRestart(): void {
    this.hands.clear();
    this.won.clear();
    this.tricks.clear();
    this.party.clear();
    this.shown.clear();
    this.trick = [];
    this.lastTrick = null;
    this.wedding = null;
    this.extras = [];
    this.history = [];
    this.scores.clear();
  }

  /** Vorzeitig beenden: Es zählt der Stand nach dem letzten abgerechneten Spiel. */
  protected override onEnd(): ActionResult {
    this.phase = 'finished';
    return null;
  }

  private deal(): void {
    this.game++;
    if (this.game > 1) this.dealer = (this.dealer + 1) % this.seats.length;
    const deck = shuffle(fullDeck(this.nines), this.random);
    const top = this.stacked.filter((card, i, all) => isCard(card) && deck.includes(card) && all.indexOf(card) === i);
    this.stacked = [];
    const pile = [...top, ...deck.filter((card) => !top.includes(card))];
    this.hands = new Map(this.seats.map((seat) => [seat.id, []]));
    const count = pile.length / this.seats.length;
    for (let c = 0; c < count; c++) {
      for (let s = 1; s <= this.seats.length; s++) this.hands.get(this.seats[(this.dealer + s) % this.seats.length].id)!.push(pile.shift()!);
    }
    for (const hand of this.hands.values()) sortHand(hand);
    this.won = new Map(this.seats.map((seat) => [seat.id, []]));
    this.tricks = new Map(this.seats.map((seat) => [seat.id, 0]));
    this.trick = [];
    this.lastTrick = null;
    this.trickNo = 0;
    this.extras = [];
    this.gone = [];
    this.voids = new Map(this.seats.map((seat) => [seat.id, new Set<string>()]));
    this.hints = new Map();
    this.shown = new Set();
    // Die Kreuz-Damen bestimmen die Parteien; hält jemand beide, ist das eine Hochzeit
    const queens = (seat: Seat) => this.hands.get(seat.id)!.filter((card) => faceOf(card) === 'CQ').length;
    this.party = new Map(this.seats.map((seat) => [seat.id, queens(seat) > 0 ? 're' : 'kontra']));
    const both = this.seats.find((seat) => queens(seat) === 2);
    this.wedding = both ? { seatId: both.id, partnerSeatId: null, solo: false, open: true } : null;
    if (both) this.shown.add(both.id);
    this.stage = 'play';
    this.current = (this.dealer + 1) % this.seats.length;
  }

  /** Zwischen zwei Spielen ist niemand „dran“: Weiter geht es, sobald jemand am Tisch bestätigt. */
  override currentSeat(): Seat | undefined {
    return this.phase === 'playing' && this.stage !== 'scored' ? this.seats[this.current] : undefined;
  }

  protected override actingSeat(payload: Record<string, unknown>): Seat | undefined {
    if (this.phase === 'playing' && this.stage === 'scored') return this.seats.find((seat) => seat.id === payload.seatId && !seat.bot);
    return this.currentSeat();
  }

  /** Nach der Abrechnung kann jede anwesende Person weiterklicken. */
  protected override awaited(): Seat[] {
    if (this.phase === 'playing' && this.stage === 'scored') return this.seats.filter((seat) => !seat.bot);
    return super.awaited();
  }

  move(type: unknown, payload: Record<string, unknown>): ActionResult {
    if (this.phase !== 'playing') return 'Das Spiel läuft nicht.';
    if (type === 'play') return this.play(payload.card);
    if (type === 'next') return this.next();
    return 'Unbekannter Spielzug.';
  }

  private play(card: unknown): ActionResult {
    if (this.stage !== 'play') return 'Das Spiel ist schon abgerechnet.';
    const seat = this.seats[this.current];
    const hand = this.hands.get(seat.id)!;
    if (!isCard(card) || !hand.includes(card)) return 'Diese Karte hast du nicht.';
    if (!playable(hand, this.trick).includes(card)) return isTrump(this.trick[0].card) ? 'Du musst Trumpf bedienen.' : 'Du musst die angespielte Farbe bedienen.';
    hand.splice(hand.indexOf(card), 1);
    if (!this.trick.length && !this.hints.has(seat.id) && !this.wedding && rankOf(card) !== 'A') this.hints.set(seat.id, isTrump(card) ? 're' : 'kontra');
    // Nicht bedient: Diese Farbe (bzw. Trumpf) hat der Platz nicht mehr
    if (this.trick.length && groupOf(card) !== groupOf(this.trick[0].card)) this.voids.get(seat.id)?.add(groupOf(this.trick[0].card));
    this.trick.push({ seatId: seat.id, card });
    this.gone.push(card);
    // Mit der Kreuz-Dame zeigt sich Re – liegen beide, wissen alle Bescheid
    if (faceOf(card) === 'CQ') this.reveal(seat.id);
    if (this.trick.length < this.seats.length) {
      this.nextTurn();
      return null;
    }
    this.closeTrick(hand.length === 0);
    return null;
  }

  private reveal(seatId: string): void {
    this.shown.add(seatId);
    // Bei offener Hochzeit steht die zweite Re-Person noch nicht fest
    if (this.wedding?.open) return;
    const re = this.seats.filter((seat) => this.party.get(seat.id) === 're');
    if (re.every((seat) => this.shown.has(seat.id))) for (const seat of this.seats) this.shown.add(seat.id);
  }

  private closeTrick(lastOne: boolean): void {
    const winner = trickWinner(this.trick, this.secondDulle);
    const eyes = this.trick.reduce((sum, play) => sum + eyesOf(play.card), 0);
    this.trickNo++;
    this.won.get(winner.seatId)!.push(...this.trick.map((play) => play.card));
    this.tricks.set(winner.seatId, this.tricks.get(winner.seatId)! + 1);
    if (eyes >= 40) this.extras.push({ kind: 'doppelkopf', by: winner.seatId });
    for (const play of this.trick) if (faceOf(play.card) === 'DA') this.extras.push({ kind: 'fuchs', by: winner.seatId, from: play.seatId });
    if (lastOne && faceOf(winner.card) === 'CJ') this.extras.push({ kind: 'karlchen', by: winner.seatId });
    // Hochzeit: Wer als Erste/r einen der ersten drei Stiche gewinnt, spielt mit – sonst bleibt es ein Solo
    const w = this.wedding;
    if (w?.open) {
      if (winner.seatId !== w.seatId) {
        w.partnerSeatId = winner.seatId;
        this.party.set(winner.seatId, 're');
        w.open = false;
      } else if (this.trickNo >= 3) {
        w.solo = true;
        w.open = false;
      }
      if (!w.open) for (const seat of this.seats) this.shown.add(seat.id);
    }
    this.lastTrick = { seq: ++this.seq, plays: this.trick, winnerSeatId: winner.seatId, eyes };
    this.trick = [];
    this.current = this.seats.findIndex((seat) => seat.id === winner.seatId);
    if (lastOne) this.score();
  }

  private score(): void {
    const of = (party: Party) => this.seats.filter((seat) => this.party.get(seat.id) === party);
    const eyesOfParty = (party: Party) => of(party).reduce((sum, seat) => sum + this.won.get(seat.id)!.reduce((n, card) => n + eyesOf(card), 0), 0);
    const eyes = { re: eyesOfParty('re'), kontra: eyesOfParty('kontra') };
    const winner: Party = eyes.re >= 121 ? 're' : 'kontra';
    const loser: Party = winner === 're' ? 'kontra' : 're';
    const solo = this.wedding?.solo ?? false;
    const lines: ScoreLine[] = [{ party: winner, text: 'Gewonnen' }];
    if (winner === 'kontra' && !solo) lines.push({ party: winner, text: 'Gegen die Alten' });
    for (const limit of [90, 60, 30]) if (eyes[loser] < limit) lines.push({ party: winner, text: `Keine ${limit}` });
    if (of(loser).every((seat) => this.tricks.get(seat.id) === 0)) lines.push({ party: winner, text: 'Schwarz' });
    // Sonderpunkte gibt es nur im Spiel zwei gegen zwei – und nur, wenn sie eingeschaltet sind
    if (!solo && this.specials) {
      for (const extra of this.extras) {
        const party = this.party.get(extra.by)!;
        if (extra.kind === 'fuchs' && this.party.get(extra.from!) === party) continue;
        lines.push({ party, text: extra.kind === 'fuchs' ? 'Fuchs gefangen' : extra.kind === 'doppelkopf' ? 'Doppelkopf' : 'Karlchen' });
      }
    }
    const value = lines.reduce((sum, line) => sum + (line.party === winner ? 1 : -1), 0);
    const delta: Record<string, number> = {};
    for (const seat of this.seats) {
      const sign = this.party.get(seat.id) === winner ? 1 : -1;
      // Allein gegen drei zählt dreifach – so bleibt die Summe am Tisch null
      delta[seat.id] = sign * value * (solo && this.party.get(seat.id) === 're' ? 3 : 1);
      this.scores.set(seat.id, this.scores.get(seat.id)! + delta[seat.id]);
    }
    this.history.push({
      game: this.game, re: of('re').map((seat) => seat.id), kontra: of('kontra').map((seat) => seat.id),
      eyes, winner, solo, wedding: this.wedding !== null, lines, value, delta,
    });
    for (const seat of this.seats) this.shown.add(seat.id);
    if (this.game >= this.games) this.phase = 'finished';
    else this.stage = 'scored';
  }

  private next(): ActionResult {
    if (this.stage !== 'scored') return 'Das Spiel läuft noch.';
    this.deal();
    return null;
  }

  /** Nach einem vollen Stich bleibt er kurz liegen, bevor der Computer weiterspielt. */
  override botPauseMs(): number {
    return this.stage === 'play' && this.trick.length === 0 && this.lastTrick ? 1700 : 0;
  }

  botStep(): ActionResult {
    const seat = this.currentSeat();
    if (!seat?.bot) return 'Der Computer ist nicht dran.';
    const table = {
      hand: this.hands.get(seat.id)!, trick: this.trick, me: seat.id, parties: this.partiesFor(seat.id), gone: this.gone, secondDulle: this.secondDulle,
    };
    // Leicht: einfache Faustregel. Mittel: die Regeln guter Runden. Stark: rechnet zusätzlich Verteilungen durch.
    if (this.level === 0) return this.play(botCard(table));
    const expert = {
      ...table,
      seats: this.seats.map((s) => s.id),
      voids: Object.fromEntries(this.seats.map((s) => [s.id, [...(this.voids.get(s.id) ?? [])]])),
      hints: Object.fromEntries(this.seats.map((s) => [s.id, s.id === seat.id ? null : this.hints.get(s.id) ?? null])),
      nines: this.nines,
      specials: this.specials,
    };
    if (this.level === 1) return this.play(expertCard(expert));
    return this.play(smartCard({
      ...expert,
      counts: Object.fromEntries(this.seats.map((s) => [s.id, this.hands.get(s.id)!.length])),
      eyes: Object.fromEntries(this.seats.map((s) => [s.id, this.won.get(s.id)!.reduce((sum, card) => sum + eyesOf(card), 0)])),
      wedding: this.wedding && { seatId: this.wedding.seatId, open: this.wedding.open },
      samples: 40,
      random: this.random,
    }));
  }

  /** Parteien aus der Sicht eines Platzes: die eigene und alle, die sich gezeigt haben. */
  private partiesFor(seatId: string | undefined): Record<string, Party | null> {
    return Object.fromEntries(this.seats.map((seat) => [seat.id, seat.id === seatId || this.shown.has(seat.id) ? this.party.get(seat.id) ?? null : null]));
  }

  protected gameView(_connected: ReadonlySet<string>, viewerId?: string): DoppelkopfView {
    const running = this.phase !== 'setup';
    const own = (seat: Seat) => !seat.bot && seat.ownerId === viewerId;
    const turn = this.currentSeat();
    const viewer = this.seats.find(own);
    return {
      match: this.match,
      stage: this.phase === 'playing' ? this.stage : null,
      game: this.game,
      games: running ? this.games : this.settings.spiele,
      nines: running ? this.nines : this.settings.neunen === 1,
      secondDulle: running ? this.secondDulle : this.settings.dulle === 1,
      specials: running ? this.specials : this.settings.sonder === 1,
      dealerSeatId: running ? this.seats[this.dealer]?.id ?? null : null,
      hands: Object.fromEntries(this.seats.flatMap((seat) => {
        const hand = this.hands.get(seat.id);
        return hand ? [[seat.id, { count: hand.length, cards: own(seat) ? [...hand] : null }]] : [];
      })),
      playable: turn && this.stage === 'play' && own(turn) ? playable(this.hands.get(turn.id)!, this.trick) : [],
      trick: this.trick.map((play) => ({ ...play })),
      lastTrick: this.lastTrick && { ...this.lastTrick, plays: this.lastTrick.plays.map((play) => ({ ...play })) },
      tricks: Object.fromEntries(this.seats.map((seat) => [seat.id, this.tricks.get(seat.id) ?? 0])),
      parties: running ? this.partiesFor(viewer?.id) : {},
      wedding: running && this.wedding ? { ...this.wedding } : null,
      scores: Object.fromEntries(this.seats.map((seat) => [seat.id, this.scores.get(seat.id) ?? 0])),
      history: this.history,
      ranking: this.phase === 'finished' ? this.standings((seat) => this.scores.get(seat.id) ?? 0) : [],
    };
  }
}
