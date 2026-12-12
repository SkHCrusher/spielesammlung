// „Störfall“: Ermittlungsspiel auf einer Raumstation, gespielt nach den klassischen Detektivspiel-Regeln.
// Ein Crew-Mitglied hat in einem Modul mit einem Werkzeug sabotiert – diese drei Karten liegen verdeckt
// beiseite, alle anderen sind verteilt. Wer dran ist, würfelt und zieht seine Figur über die Flure; in einem
// Modul äußert man einen Verdacht (die verdächtigte Figur wird dorthin geholt), und reihum zeigt die erste
// Person, die eine der drei Karten hat, verdeckt eine. Wer sich sicher ist, klagt an: richtig gewinnt,
// falsch scheidet aus. Regeln, Karten, Notizen und Computer laufen hier; jedes Gerät sieht nur die eigenen Karten.

import { TableGame, type ActionResult, type Random, type Seat } from '../table.js';

/** Karten: w = wer (Crew), m = Modul, t = Werkzeug – jeweils mit Nummer. Jeder Platz spielt eine Crew-Figur. */
export const CREW = ['Pilotin Vega', 'Mechaniker Bolt', 'Ärztin Lumen', 'Funker Echo', 'Köchin Zimt', 'Forscher Quark'] as const;
export const TOOLS = ['Magnet', 'Kabelschere', 'Kühlmittel', 'Störsender', 'Laserbrenner', 'Kaugummi'] as const;
/** Acht Module hängen außen am Ringflur, die Krankenstation liegt in der Mitte. */
export const MODULES = ['Brücke', 'Reaktor', 'Labor', 'Gewächshaus', 'Kombüse', 'Frachtraum', 'Sternwarte', 'Schleuse', 'Krankenstation'] as const;

// ---- Der Stationsplan: Felder (Knoten) und ihre Nachbarn -------------------------------------------
// 0–8 Module; 9–40 Ringflur (32 Felder); 41–48 vier Speichen zur Mitte (je zwei Felder).
export const RING = 32;
export const ring = (k: number): number => 9 + (((k % RING) + RING) % RING);
const spoke = (j: number, outer: boolean): number => 41 + 2 * j + (outer ? 1 : 0);
export const NODES = 49;
export const isModule = (node: number): boolean => node < MODULES.length;
/** Wartungsschächte: von diesen Modulen geht es ohne Würfeln direkt ins gegenüberliegende. */
export const SHAFTS: Readonly<Record<number, number>> = { 0: 4, 4: 0, 2: 6, 6: 2 };
/** Startfelder der sechs Crew-Figuren auf dem Ringflur. */
export const STARTS: readonly number[] = [1, 7, 13, 17, 23, 29].map(ring);
const NEIGHBOURS: number[][] = Array.from({ length: NODES }, () => []);
const link = (a: number, b: number) => { NEIGHBOURS[a].push(b); NEIGHBOURS[b].push(a); };
for (let k = 0; k < RING; k++) link(ring(k), ring(k + 1));
for (let i = 0; i < 8; i++) link(i, ring(4 * i));
for (let j = 0; j < 4; j++) {
  link(8, spoke(j, false));
  link(spoke(j, false), spoke(j, true));
  link(spoke(j, true), ring(8 * j + 2));
}

/** Schritte von `from` zu jedem Feld; ein Modul zu betreten beendet den Weg (man läuft nicht hindurch). */
export function distances(from: number): number[] {
  const dist = Array<number>(NODES).fill(Infinity);
  dist[from] = 0;
  const queue = [from];
  for (const node of queue) {
    if (node !== from && isModule(node)) continue;
    for (const next of NEIGHBOURS[node]) {
      if (dist[next] !== Infinity) continue;
      dist[next] = dist[node] + 1;
      queue.push(next);
    }
  }
  return dist;
}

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

export type Stage = 'turn' | 'move' | 'suspect' | 'answer' | 'after';

export interface StoerfallView {
  match: number;
  /**
   * turn = würfeln (oder Schacht, bleiben, anklagen); move = Ziel wählen; suspect = im Modul: Verdacht äußern;
   * answer = jemand muss eine Karte zeigen; after = nach dem Verdacht: anklagen oder Zug beenden.
   */
  stage: Stage | null;
  /** Auf welchem Feld jede der sechs Crew-Figuren steht. */
  figures: number[];
  /** Welche Crew-Figur jeder Platz spielt. */
  crew: Record<string, number>;
  /** Der Wurf dieses Zuges. */
  dice: number[] | null;
  /** Felder, auf die die Person am Zug ziehen kann (Stufe move). */
  targets: number[];
  /** Zu Zugbeginn: Wohin der Wartungsschacht führt (sonst null). */
  shaft: number | null;
  /** Zu Zugbeginn: Darf die Person bleiben und gleich hier verdächtigen (sie wurde hergeholt)? */
  stay: boolean;
  /** Wie viele Karten jeder Platz hält. */
  counts: Record<string, number>;
  /** Wer nach einer falschen Anklage nur noch Karten zeigt. */
  out: string[];
  /** Eigene Karten je eigenem Platz. */
  hands: Record<string, string[]>;
  /** Eigene Notizen je eigenem Platz: Karte → wer sie hat. */
  notes: Record<string, Record<string, string>>;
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

const index = (value: unknown, list: readonly unknown[]): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < list.length ? value : null;
const num = (card: string): number => Number(card.slice(1));

export class StoerfallGame extends TableGame<StoerfallView> {
  override readonly privateViews = true;
  private match = 0;
  private stage: Stage = 'turn';
  private solution: Triple = { who: 0, module: 0, tool: 0 };
  private hands: Record<string, string[]> = {};
  private figures: number[] = [...STARTS];
  private dice: number[] | null = null;
  /** Wer seit dem eigenen letzten Zug durch einen Verdacht in ein Modul geholt wurde. */
  private summoned = new Set<string>();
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
    this.dice = null;
    this.log = [];
    this.out = [];
    this.winner = null;
    this.summoned.clear();
    this.figures = [...STARTS];
    const pick = (kind: string) => num(ofKind(kind)[this.random(0, ofKind(kind).length)]);
    this.solution = { who: pick('w'), module: pick('m'), tool: pick('t') };
    const deck = ALL_CARDS.filter((card) => !cardsOf(this.solution).includes(card));
    for (let i = deck.length - 1; i > 0; i--) {
      const j = this.random(0, i + 1);
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    // Alle Karten werden reihum verteilt – geht es nicht auf, haben manche eine mehr
    this.hands = Object.fromEntries(this.seats.map((seat) => [seat.id, [] as string[]]));
    deck.forEach((card, i) => this.hands[this.seats[i % this.seats.length].id].push(card));
    this.notes = {};
    this.sure = {};
    for (const seat of this.seats) {
      this.hands[seat.id].sort();
      this.notes[seat.id] = Object.fromEntries(this.hands[seat.id].map((card) => [card, seat.id]));
      this.sure[seat.id] = [];
    }
  }

  protected onRestart(): void {
    this.hands = {};
    this.figures = [...STARTS];
    this.notes = {};
    this.sure = {};
    this.pending = null;
    this.dice = null;
    this.log = [];
    this.out = [];
    this.winner = null;
    this.summoned.clear();
  }

  /** Tests: Lösung, Karten (in Sitzreihenfolge) und Felder der Crew-Figuren festlegen. */
  deal(solution: Triple, hands: string[][], figures?: number[]): void {
    this.solution = solution;
    this.seats.forEach((seat, i) => {
      this.hands[seat.id] = [...hands[i]].sort();
      this.notes[seat.id] = Object.fromEntries(this.hands[seat.id].map((card) => [card, seat.id]));
      this.sure[seat.id] = [];
    });
    figures?.forEach((node, i) => { this.figures[i] = node; });
  }

  /** Solange jemand eine Karte zeigen muss, zieht der Computer nicht weiter. */
  override isBotTurn(): boolean {
    return this.stage !== 'answer' && super.isBotTurn();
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

  /** Wo die Figur der Person am Zug steht. */
  private here(): number {
    return this.figures[this.current];
  }

  /** Mit diesem Wurf erreichbar: Module in Reichweite (nicht das eigene) und freie Flurfelder genau in Wurfweite. */
  private targets(): number[] {
    if (!this.dice) return [];
    const roll = this.dice[0] + this.dice[1];
    const from = this.here();
    const dist = distances(from);
    return dist.flatMap((d, node) => {
      if (node === from || d > roll) return [];
      if (isModule(node)) return [node];
      return d === roll && !this.figures.includes(node) ? [node] : [];
    });
  }

  private canStay(): boolean {
    return this.stage === 'turn' && isModule(this.here()) && this.summoned.has(this.seats[this.current].id);
  }

  move(type: unknown, payload: Record<string, unknown>): ActionResult {
    if (this.phase !== 'playing') return 'Das Spiel läuft nicht.';
    if (type === 'show') return this.show(payload.card);
    if (this.stage === 'answer') return 'Erst muss eine Karte gezeigt werden.';
    if (type === 'roll') return this.roll();
    if (type === 'go') return this.go(payload.node);
    if (type === 'shaft') return this.shaft();
    if (type === 'pass') return this.pass();
    const triple = { who: index(payload.who, CREW), module: index(payload.module, MODULES), tool: index(payload.tool, TOOLS) };
    if (type === 'suspect') {
      if (this.stage !== 'suspect' && !this.canStay()) return 'Einen Verdacht äußerst du in dem Modul, das du gerade betreten hast.';
      if (triple.who === null || triple.tool === null) return 'Wähle Crew-Mitglied und Werkzeug.';
      return this.suspect({ who: triple.who, module: this.here(), tool: triple.tool });
    }
    if (type === 'accuse') {
      if (this.stage === 'move') return 'Zieh erst deine Figur.';
      if (triple.who === null || triple.module === null || triple.tool === null) return 'Wähle Crew-Mitglied, Modul und Werkzeug.';
      return this.accuse(triple as Triple);
    }
    return 'Unbekannter Spielzug.';
  }

  private roll(): ActionResult {
    if (this.stage !== 'turn') return 'Du hast schon gewürfelt.';
    this.dice = [this.random(1, 7), this.random(1, 7)];
    this.stage = 'move';
    if (!this.targets().length) this.endTurn();
    return null;
  }

  private go(node: unknown): ActionResult {
    if (this.stage !== 'move') return 'Würfle zuerst.';
    if (typeof node !== 'number' || !this.targets().includes(node)) return 'Dorthin kommst du mit diesem Wurf nicht.';
    this.figures[this.current] = node;
    if (isModule(node)) this.stage = 'suspect';
    else this.endTurn();
    return null;
  }

  /** Durch den Wartungsschacht ins gegenüberliegende Modul – statt zu würfeln. */
  private shaft(): ActionResult {
    const to = SHAFTS[this.here()];
    if (this.stage !== 'turn' || to === undefined) return 'Hier gibt es keinen Wartungsschacht.';
    this.figures[this.current] = to;
    this.stage = 'suspect';
    return null;
  }

  /** Auf den Verdacht verzichten bzw. den Zug nach dem Verdacht beenden. */
  private pass(): ActionResult {
    if (this.stage !== 'suspect' && this.stage !== 'after') return 'Du musst erst ziehen.';
    this.endTurn();
    return null;
  }

  /** Verdacht im eigenen Modul: Die verdächtigte Figur wird geholt, reihum zeigt die erste Person, die kann, eine Karte. */
  private suspect(triple: Triple): ActionResult {
    const asker = this.seats[this.current];
    if (this.figures[triple.who] !== triple.module) {
      this.figures[triple.who] = triple.module;
      const moved = this.seats[triple.who];
      if (moved && moved.id !== asker.id) this.summoned.add(moved.id);
    }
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
    this.stage = 'after';
    return null;
  }

  private show(card: unknown): ActionResult {
    const seat = this.answerer();
    if (this.stage !== 'answer' || !seat || !this.pending) return 'Gerade muss niemand eine Karte zeigen.';
    const cards = cardsOf(this.pending.triple);
    if (typeof card !== 'string' || !cards.includes(card) || !this.hands[seat.id].includes(card)) return 'Diese Karte passt nicht zum Verdacht.';
    const { triple } = this.pending;
    this.pending = null;
    this.reveal(this.seats[this.current], seat, triple, card);
    return null;
  }

  private reveal(asker: Seat, shower: Seat, triple: Triple, card: string): void {
    this.notes[asker.id][card] = shower.id;
    this.log.push({ seq: ++this.seq, kind: 'suspect', seatId: asker.id, triple, shownBy: shower.id, card });
    this.stage = 'after';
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
    this.summoned.delete(this.seats[this.current].id);
    this.dice = null;
    this.stage = 'turn';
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
    if (!seat?.bot || this.stage === 'answer') return 'Der Computer ist nicht dran.';
    const open = Object.fromEntries(KINDS.map((kind) => [kind, this.unknown(seat, kind)]));
    const certain = KINDS.every((kind) => open[kind].length === 1);
    const any = (list: string[], kind: string) => (list.length ? list : ofKind(kind));
    const pick = <T>(list: T[]): T => list[this.random(0, list.length)];
    const wanted = any(open.m, 'm').map(num);
    const ask = () => this.suspect({ who: num(pick(any(open.w, 'w'))), module: this.here(), tool: num(pick(any(open.t, 't'))) });
    if (this.stage === 'move') {
      const targets = this.targets();
      const modules = targets.filter(isModule);
      const good = modules.filter((m) => wanted.includes(m));
      if (good.length) return this.go(pick(good));
      if (modules.length) return this.go(pick(modules));
      // Kein Modul in Reichweite: so nah wie möglich an ein offenes heran
      const near = (node: number) => { const d = distances(node); return Math.min(...wanted.map((m) => d[m])); };
      return this.go([...targets].sort((a, b) => near(a) - near(b))[0]);
    }
    // Bleibt je Art nur eine Karte, klagt er an
    if (certain) return this.accuse({ who: num(open.w[0]), module: num(open.m[0]), tool: num(open.t[0]) });
    if (this.stage === 'suspect') return ask();
    if (this.stage === 'after') return this.pass();
    if (this.canStay() && wanted.includes(this.here())) return ask();
    const to = SHAFTS[this.here()];
    if (to !== undefined && wanted.includes(to)) return this.shaft();
    return this.roll();
  }

  /** Wurf und Verdacht kurz stehen lassen, bevor der Computer weitermacht. */
  override botPauseMs(): number {
    return 900;
  }

  protected gameView(_connected: ReadonlySet<string>, viewerId?: string): StoerfallView {
    const own = (seat: Seat) => !seat.bot && seat.ownerId === viewerId;
    const mine = this.seats.filter(own).map((seat) => seat.id);
    const running = this.phase === 'playing';
    const over = this.phase === 'finished';
    const answerer = this.answerer();
    const start = running && this.stage === 'turn';
    return {
      match: this.match,
      stage: running ? this.stage : null,
      figures: [...this.figures],
      crew: Object.fromEntries(this.seats.map((s, i) => [s.id, i])),
      dice: running && this.dice ? [...this.dice] : null,
      targets: running && this.stage === 'move' ? this.targets() : [],
      shaft: start ? SHAFTS[this.here()] ?? null : null,
      stay: running && this.canStay(),
      counts: Object.fromEntries(this.seats.map((s) => [s.id, this.hands[s.id]?.length ?? 0])),
      out: [...this.out],
      hands: Object.fromEntries(mine.map((id) => [id, this.hands[id] ?? []])),
      notes: Object.fromEntries(mine.map((id) => [id, this.notes[id] ?? {}])),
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
