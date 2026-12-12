// „Störfall“: Ermittlungsspiel auf einer Raumstation. Ein Crew-Mitglied hat in einem Modul mit einem
// Werkzeug sabotiert – diese drei Karten liegen verdeckt beiseite, der Rest ist verteilt. Wer dran ist,
// geht in ein Modul und äußert einen Verdacht; die nächste Person, die eine der drei Karten hat, zeigt
// ihr verdeckt eine. Wer sich sicher ist, klagt an: richtig gewinnt, falsch scheidet aus.
// Regeln, Karten, Notizen und Computer laufen hier auf dem Server; jedes Gerät sieht nur die eigenen Karten.

import { TableGame, type ActionResult, type Random, type Seat } from '../table.js';

/** Karten: w = wer (Crew), m = Modul, t = Werkzeug – jeweils mit Nummer. */
export const CREW = ['Pilotin Vega', 'Mechaniker Bolt', 'Ärztin Lumen', 'Funker Echo', 'Köchin Zimt', 'Forscher Quark'] as const;
export const TOOLS = ['Magnet', 'Kabelschere', 'Kühlmittel', 'Störsender', 'Laserbrenner', 'Kaugummi'] as const;
/** Die Module liegen im Ring – von jedem geht es zu den Nachbarn. */
export const MODULES = ['Brücke', 'Reaktor', 'Labor', 'Gewächshaus', 'Kombüse', 'Frachtraum', 'Sternwarte', 'Schleuse'] as const;
/** So weit kommt man in einem Zug durch den Ring. */
export const REACH = 2;

export const who = (i: number): string => `w${i}`;
export const tool = (i: number): string => `t${i}`;
export const mod = (i: number): string => `m${i}`;
export const ALL_CARDS: readonly string[] = [
  ...CREW.map((_, i) => who(i)), ...MODULES.map((_, i) => mod(i)), ...TOOLS.map((_, i) => tool(i)),
];
const KINDS = ['w', 'm', 't'] as const;
const ofKind = (kind: string): string[] => ALL_CARDS.filter((card) => card[0] === kind);
export const cardName = (card: string): string => {
  const i = Number(card.slice(1));
  return card[0] === 'w' ? CREW[i] : card[0] === 'm' ? MODULES[i] : TOOLS[i];
};

/** Schritte durch den Ring von Modul `a` nach `b`. */
export const steps = (a: number, b: number): number => {
  const d = Math.abs(a - b) % MODULES.length;
  return Math.min(d, MODULES.length - d);
};

export interface Triple {
  who: number;
  module: number;
  tool: number;
}
const cardsOf = (t: Triple): string[] => [who(t.who), mod(t.module), tool(t.tool)];

/** Was alle sehen: ein Verdacht und wer eine Karte gezeigt hat – oder eine Anklage und ob sie stimmte. */
export interface LogEntry {
  seq: number;
  kind: 'suspect' | 'accuse';
  seatId: string;
  triple: Triple;
  /** Verdacht: wer gezeigt hat (null = niemand konnte). */
  shownBy?: string | null;
  /** Verdacht: die gezeigte Karte – nur für die, die gefragt oder gezeigt haben. */
  card?: string;
  /** Anklage: richtig? */
  right?: boolean;
}

export interface StoerfallView {
  match: number;
  /** turn = Verdacht oder Anklage; answer = jemand muss eine Karte zeigen. */
  stage: 'turn' | 'answer' | null;
  /** In welchem Modul jeder Platz steht. */
  places: Record<string, number>;
  /** Wie viele Karten jeder Platz hält. */
  counts: Record<string, number>;
  /** Wer nach einer falschen Anklage nur noch Karten zeigt. */
  out: string[];
  /** Karten, die offen liegen (Rest beim Verteilen). */
  open: string[];
  /** Eigene Karten je eigenem Platz. */
  hands: Record<string, string[]>;
  /** Eigene Notizen je eigenem Platz: Karte → wer sie hat (Platz, „open“ für offen). */
  notes: Record<string, Record<string, string>>;
  /** Module, in die die Person am Zug gehen kann. */
  reach: number[];
  /** Läuft gerade ein Verdacht? Wer zeigen muss – und (nur für diese Person) welche Karten passen. */
  pending: { seatId: string; askerId: string; triple: Triple; cards: string[] } | null;
  log: LogEntry[];
  /** Die Lösung – erst am Ende. */
  solution: Triple | null;
  ranking: { seatId: string; total: number }[];
}

interface Pending {
  seatId: string;
  triple: Triple;
}

export class StoerfallGame extends TableGame<StoerfallView> {
  override readonly privateViews = true;
  private match = 0;
  private stage: 'turn' | 'answer' = 'turn';
  private solution: Triple = { who: 0, module: 0, tool: 0 };
  private hands: Record<string, string[]> = {};
  private open: string[] = [];
  private places: Record<string, number> = {};
  private out: string[] = [];
  /** Notizen je Platz: Karte → wer sie hat. Für Menschen die Merkhilfe, für den Computer sein Wissen. */
  private notes: Record<string, Record<string, string>> = {};
  /** Computer: Karten, die er für die Lösung hält (niemand konnte sie zeigen). */
  private sure: Record<string, string[]> = {};
  private pending: Pending | null = null;
  private log: LogEntry[] = [];
  private seq = 0;
  private winner: string | null = null;

  constructor(random?: Random) {
    super({ minSeats: 2, maxSeats: 6 }, random);
  }

  protected onStart(): void {
    this.match++;
    this.seq = 0;
    this.stage = 'turn';
    this.pending = null;
    this.log = [];
    this.out = [];
    this.winner = null;
    const pick = (kind: string) => Number(ofKind(kind)[this.random(0, ofKind(kind).length)].slice(1));
    this.solution = { who: pick('w'), module: pick('m'), tool: pick('t') };
    const deck = ALL_CARDS.filter((card) => !cardsOf(this.solution).includes(card));
    for (let i = deck.length - 1; i > 0; i--) {
      const j = this.random(0, i + 1);
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    // Alle bekommen gleich viele Karten; was übrig bleibt, liegt offen
    const each = Math.floor(deck.length / this.seats.length);
    this.hands = Object.fromEntries(this.seats.map((seat, i) => [seat.id, deck.slice(i * each, (i + 1) * each).sort()]));
    this.open = deck.slice(each * this.seats.length).sort();
    this.places = Object.fromEntries(this.seats.map((seat, i) => [seat.id, Math.floor((i * MODULES.length) / this.seats.length)]));
    this.notes = {};
    this.sure = {};
    for (const seat of this.seats) {
      this.notes[seat.id] = {};
      this.sure[seat.id] = [];
      for (const card of this.hands[seat.id]) this.notes[seat.id][card] = seat.id;
      for (const card of this.open) this.notes[seat.id][card] = 'open';
    }
  }

  protected onRestart(): void {
    this.hands = {};
    this.open = [];
    this.places = {};
    this.notes = {};
    this.sure = {};
    this.pending = null;
    this.log = [];
    this.out = [];
    this.winner = null;
  }

  /** Tests: Lösung und Karten festlegen (Plätze in Sitzreihenfolge), der Rest liegt offen. */
  deal(solution: Triple, hands: string[][], places?: number[]): void {
    this.solution = solution;
    const used = [...cardsOf(solution), ...hands.flat()];
    this.open = ALL_CARDS.filter((card) => !used.includes(card));
    this.seats.forEach((seat, i) => {
      this.hands[seat.id] = [...hands[i]].sort();
      this.notes[seat.id] = {};
      this.sure[seat.id] = [];
      for (const card of this.hands[seat.id]) this.notes[seat.id][card] = seat.id;
      for (const card of this.open) this.notes[seat.id][card] = 'open';
      if (places) this.places[seat.id] = places[i];
    });
  }

  /** Solange jemand eine Karte zeigen muss, zieht der Computer nicht weiter. */
  override isBotTurn(): boolean {
    return this.stage === 'turn' && super.isBotTurn();
  }

  private answerer(): Seat | undefined {
    return this.pending ? this.seats.find((seat) => seat.id === this.pending!.seatId) : undefined;
  }

  protected override actingSeat(): Seat | undefined {
    return this.phase === 'playing' && this.stage === 'answer' ? this.answerer() : this.currentSeat();
  }

  protected override awaited(): Seat[] {
    const seat = this.actingSeat();
    return seat ? [seat] : [];
  }

  private reach(seat: Seat): number[] {
    return MODULES.map((_, i) => i).filter((i) => steps(this.places[seat.id], i) <= REACH);
  }

  move(type: unknown, payload: Record<string, unknown>): ActionResult {
    if (this.phase !== 'playing') return 'Das Spiel läuft nicht.';
    if (type === 'show') return this.show(payload.card);
    if (this.stage !== 'turn') return 'Erst muss eine Karte gezeigt werden.';
    const index = (value: unknown, list: readonly unknown[]): number | null =>
      typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < list.length ? value : null;
    const triple = { who: index(payload.who, CREW), module: index(payload.module, MODULES), tool: index(payload.tool, TOOLS) };
    if (triple.who === null || triple.module === null || triple.tool === null) return 'Wähle Crew-Mitglied, Modul und Werkzeug.';
    if (type === 'suspect') return this.suspect(triple as Triple);
    if (type === 'accuse') return this.accuse(triple as Triple);
    return 'Unbekannter Spielzug.';
  }

  /** In ein Modul gehen und einen Verdacht äußern: Reihum zeigt die erste Person, die kann, eine Karte. */
  private suspect(triple: Triple): ActionResult {
    const asker = this.seats[this.current];
    if (!this.reach(asker).includes(triple.module)) return 'So weit kommst du in einem Zug nicht.';
    this.places[asker.id] = triple.module;
    const cards = cardsOf(triple);
    for (let i = 1; i < this.seats.length; i++) {
      const seat = this.seats[(this.current + i) % this.seats.length];
      const match = this.hands[seat.id].filter((card) => cards.includes(card));
      if (!match.length) continue;
      if (seat.bot || match.length === 1) {
        this.reveal(asker, seat, triple, seat.bot ? this.botShows(seat, asker, match) : match[0]);
        return null;
      }
      this.pending = { seatId: seat.id, triple };
      this.stage = 'answer';
      return null;
    }
    // Niemand konnte zeigen: Was der Fragende nicht selbst hält, gehört zur Lösung
    this.log.push({ seq: ++this.seq, kind: 'suspect', seatId: asker.id, triple, shownBy: null });
    const own = this.hands[asker.id];
    this.sure[asker.id] = [...new Set([...this.sure[asker.id], ...cards.filter((card) => !own.includes(card))])];
    this.endTurn();
    return null;
  }

  private show(card: unknown): ActionResult {
    const seat = this.answerer();
    if (this.stage !== 'answer' || !seat || !this.pending) return 'Gerade muss niemand eine Karte zeigen.';
    const cards = cardsOf(this.pending.triple);
    if (typeof card !== 'string' || !cards.includes(card) || !this.hands[seat.id].includes(card)) return 'Diese Karte passt nicht zum Verdacht.';
    const { triple } = this.pending;
    this.pending = null;
    this.stage = 'turn';
    this.reveal(this.seats[this.current], seat, triple, card);
    return null;
  }

  private reveal(asker: Seat, shower: Seat, triple: Triple, card: string): void {
    this.notes[asker.id][card] = shower.id;
    this.log.push({ seq: ++this.seq, kind: 'suspect', seatId: asker.id, triple, shownBy: shower.id, card });
    this.endTurn();
  }

  /** Der Computer zeigt am liebsten eine Karte, die diese Person schon von ihm kennt. */
  private botShows(seat: Seat, asker: Seat, match: string[]): string {
    return match.find((card) => this.notes[asker.id][card] === seat.id) ?? match[this.random(0, match.length)];
  }

  private accuse(triple: Triple): ActionResult {
    const seat = this.seats[this.current];
    const right = triple.who === this.solution.who && triple.module === this.solution.module && triple.tool === this.solution.tool;
    this.log.push({ seq: ++this.seq, kind: 'accuse', seatId: seat.id, triple, right });
    if (right) {
      this.winner = seat.id;
      this.phase = 'finished';
      return null;
    }
    this.out.push(seat.id);
    const left = this.seats.filter((s) => !this.out.includes(s.id));
    // Bleibt nur eine Person übrig, hat sie den Fall – ist kein Mensch mehr dabei, ist die Partie vorbei
    if (left.length === 1 || !left.some((s) => !s.bot)) {
      this.winner = left.length === 1 ? left[0].id : null;
      this.phase = 'finished';
      return null;
    }
    this.endTurn();
    return null;
  }

  private endTurn(): void {
    do this.nextTurn(); while (this.out.includes(this.seats[this.current].id));
  }

  /** Vorzeitig beenden: Niemand hat den Fall gelöst. */
  protected override onEnd(): ActionResult {
    this.phase = 'finished';
    return null;
  }

  /** Was der Computer noch nicht ausschließen kann – je Art. */
  private unknown(seat: Seat, kind: string): string[] {
    const sure = this.sure[seat.id].find((card) => card[0] === kind);
    return sure ? [sure] : ofKind(kind).filter((card) => !this.notes[seat.id][card]);
  }

  botStep(): ActionResult {
    const seat = this.currentSeat();
    if (!seat?.bot || this.stage !== 'turn') return 'Der Computer ist nicht dran.';
    const open = Object.fromEntries(KINDS.map((kind) => [kind, this.unknown(seat, kind)]));
    const num = (card: string) => Number(card.slice(1));
    // Bleibt je Art nur eine Karte, klagt er an
    if (KINDS.every((kind) => open[kind].length === 1)) {
      return this.accuse({ who: num(open.w[0]), module: num(open.m[0]), tool: num(open.t[0]) });
    }
    const any = (list: string[], kind: string) => (list.length ? list : ofKind(kind));
    const pick = (list: string[]) => list[this.random(0, list.length)];
    // Modul: eines in Reichweite, das noch offen ist – sonst so nah wie möglich an ein offenes heran
    const reach = this.reach(seat);
    const wanted = any(open.m, 'm').map(num);
    const near = reach.filter((i) => wanted.includes(i));
    const room = near.length
      ? near[this.random(0, near.length)]
      : [...reach].sort((a, b) => Math.min(...wanted.map((w) => steps(a, w))) - Math.min(...wanted.map((w) => steps(b, w))))[0];
    return this.suspect({ who: num(pick(any(open.w, 'w'))), module: room, tool: num(pick(any(open.t, 't'))) });
  }

  /** Den Verdacht kurz stehen lassen, bevor der Computer weitermacht. */
  override botPauseMs(): number {
    return 900;
  }

  protected gameView(_connected: ReadonlySet<string>, viewerId?: string): StoerfallView {
    const own = (seat: Seat) => !seat.bot && seat.ownerId === viewerId;
    const mine = this.seats.filter(own).map((seat) => seat.id);
    const running = this.phase === 'playing';
    const over = this.phase === 'finished';
    const seat = this.currentSeat();
    const answerer = this.answerer();
    return {
      match: this.match,
      stage: running ? this.stage : null,
      places: { ...this.places },
      counts: Object.fromEntries(this.seats.map((s) => [s.id, this.hands[s.id]?.length ?? 0])),
      out: [...this.out],
      open: [...this.open],
      hands: Object.fromEntries(mine.map((id) => [id, this.hands[id] ?? []])),
      notes: Object.fromEntries(mine.map((id) => [id, this.notes[id] ?? {}])),
      reach: running && seat && this.stage === 'turn' ? this.reach(seat) : [],
      pending: running && this.pending && answerer
        ? {
          seatId: answerer.id,
          askerId: this.seats[this.current].id,
          triple: this.pending.triple,
          cards: own(answerer) ? this.hands[answerer.id].filter((card) => cardsOf(this.pending!.triple).includes(card)) : [],
        }
        : null,
      // Die gezeigte Karte sehen nur die beiden Beteiligten
      log: this.log.slice(-30).map((entry) => {
        const { card, ...rest } = entry;
        return card && (over || mine.includes(entry.seatId) || mine.includes(entry.shownBy ?? '')) ? entry : rest;
      }),
      solution: over ? this.solution : null,
      ranking: over
        ? this.seats.map((s) => ({ seatId: s.id, total: s.id === this.winner ? 1 : 0 })).sort((a, b) => b.total - a.total)
        : [],
    };
  }
}
