// Flickenland: Legespiel. Reihum wird ein Plättchen an die gemeinsame Landschaft angelegt – alle
// berührenden Kanten müssen passen; die Landschaft wächst frei in alle Richtungen. Danach darf eine
// Figur auf Burg, Weg, Wiese oder Kloster des Plättchens gesetzt werden. Geschlossene Burgen, Wege
// und umbaute Klöster werden sofort gewertet, alles andere am Schluss.

import { TableGame, type ActionResult, type Random, type Seat } from '../table.js';

/** 0 = Wiese, 1 = Burg, 2 = Weg */
export type Terrain = 0 | 1 | 2;
export const TERRAINS = 3;
/** Wertung für das Kloster (kein Gelände, steht mitten auf dem Plättchen). */
export const CLOISTER = 3;
export const HAND = 3;
export const FIGURES = 5;
/** So weit darf die Landschaft vom Startplättchen weg wachsen (hält die Nachrichten klein). */
export const REACH = 30;

export interface Tile {
  /** Kanten im Uhrzeigersinn: oben, rechts, unten, links. */
  edges: readonly [Terrain, Terrain, Terrain, Terrain];
  /** Gelände in der Mitte: verbindet alle Kanten dieses Geländes. */
  center: Terrain;
  /** T = Turm in der Burg (zählt extra), K = Kloster in der Mitte. */
  extra: '' | 'T' | 'K';
}

/** Die Landschaft: Plättchen nach Ort („x,y“; das Startplättchen liegt auf 0,0, y wächst nach unten). */
export type Board = Map<string, Tile>;
/** Figuren nach Ort des Plättchens: wem sie gehört und worauf sie steht (Kantengruppe oder -1 = Kloster). */
export type Figures = Map<string, { seatId: string; spot: number }>;

const STEP: readonly [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]];
export const at = (x: number, y: number): string => `${x},${y}`;
const xy = (key: string): [number, number] => key.split(',').map(Number) as [number, number];
const next = (key: string, side: number): string => {
  const [x, y] = xy(key);
  return at(x + STEP[side][0], y + STEP[side][1]);
};

/** Bei Gleichstand bestimmt diese Reihenfolge die Mitte: Wege laufen durch, Wiese zuletzt. */
const CENTER_ORDER: readonly Terrain[] = [2, 1, 0];

/**
 * Plättchen aus vier Ziffern (oben, rechts, unten, links), optional gefolgt von T (Turm) oder
 * K (Kloster). Die Mitte ist das häufigste Gelände – unabhängig von der Drehung. Ein Kloster steht
 * immer auf der Wiese.
 */
export function tileOf(code: string): Tile {
  const edges = [...code.slice(0, 4)].map(Number) as unknown as Tile['edges'];
  const extra = (code[4] === 'T' || code[4] === 'K' ? code[4] : '') as Tile['extra'];
  const count = (t: Terrain) => edges.filter((e) => e === t).length;
  const center = extra === 'K' ? 0 : CENTER_ORDER.reduce((best, t) => (count(t) > count(best) ? t : best));
  return { edges, center, extra };
}

/** Für die Clients: vier Kanten, Mitte und Zusatz (T, K oder -). */
export const codeOf = (tile: Tile): string => `${tile.edges.join('')}${tile.center}${tile.extra || '-'}`;

/** Dreht ein Plättchen um Vierteldrehungen im Uhrzeigersinn. */
export function rotate(tile: Tile, turns: number): Tile {
  const edges = tile.edges.map((_, i) => tile.edges[(i - turns + 8) % 4]) as unknown as Tile['edges'];
  return { ...tile, edges };
}

/**
 * Welche Kanten eines Plättchens hängen zusammen? Liefert je Kante eine Gruppennummer.
 * Kanten im Gelände der Mitte gehören zusammen (Gruppe 0); sonst nur gleiche Kanten, die über Eck
 * benachbart sind.
 */
export function groups(tile: Tile): number[] {
  const group = [-1, -1, -1, -1];
  let fresh = 1;
  for (let i = 0; i < 4; i++) {
    if (tile.edges[i] === tile.center) group[i] = 0;
    else if (i > 0 && tile.edges[i - 1] === tile.edges[i]) group[i] = group[i - 1];
    else group[i] = fresh++;
  }
  if (tile.edges[0] !== tile.center && tile.edges[0] === tile.edges[3]) {
    const old = group[3];
    for (let i = 0; i < 4; i++) if (group[i] === old) group[i] = group[0];
  }
  return group;
}

/** Darf das Plättchen auf dieses Feld? Frei, mit Nachbar, und alle berührenden Kanten passen. */
export function fitsAt(board: Board, cell: string, tile: Tile): boolean {
  if (board.has(cell)) return false;
  const [x, y] = xy(cell);
  if (!Number.isInteger(x) || !Number.isInteger(y) || Math.abs(x) > REACH || Math.abs(y) > REACH) return false;
  let touching = 0;
  for (let side = 0; side < 4; side++) {
    const other = board.get(next(cell, side));
    if (!other) continue;
    if (other.edges[(side + 2) % 4] !== tile.edges[side]) return false;
    touching++;
  }
  return touching > 0;
}

/** Freie Felder neben der Landschaft. */
export function frontier(board: Board): string[] {
  const free = new Set<string>();
  for (const cell of board.keys()) {
    for (let side = 0; side < 4; side++) {
      const beside = next(cell, side);
      if (!board.has(beside)) free.add(beside);
    }
  }
  return [...free];
}

export interface Region {
  terrain: Terrain;
  /** Orte der Plättchen des Gebiets. */
  cells: Set<string>;
  /** Hat das Gebiet noch eine Kante, an der nichts liegt? */
  open: boolean;
  towers: number;
  /** Orte der Plättchen, auf denen eine Figur in diesem Gebiet steht. */
  figures: string[];
}

/** Das Gebiet, zu dem eine Kantengruppe eines liegenden Plättchens gehört. */
export function region(board: Board, figures: Figures, cell: string, group: number): Region {
  const seen = new Set<string>();
  const start = board.get(cell)!;
  const result: Region = { terrain: start.edges[groups(start).indexOf(group)], cells: new Set(), open: false, towers: 0, figures: [] };
  const stack: [string, number][] = [[cell, group]];
  while (stack.length) {
    const [here, g] = stack.pop()!;
    if (seen.has(`${here}:${g}`)) continue;
    seen.add(`${here}:${g}`);
    const tile = board.get(here)!;
    if (!result.cells.has(here) && tile.extra === 'T' && result.terrain === 1) result.towers++;
    result.cells.add(here);
    if (figures.get(here)?.spot === g) result.figures.push(here);
    const own = groups(tile);
    for (let side = 0; side < 4; side++) {
      if (own[side] !== g) continue;
      const beside = next(here, side);
      const other = board.get(beside);
      if (!other) result.open = true;
      else stack.push([beside, groups(other)[(side + 2) % 4]]);
    }
  }
  return result;
}

/** Plättchen rund um ein Feld (ohne das Feld selbst), höchstens acht. */
export function around(board: Board, cell: string): number {
  const [x, y] = xy(cell);
  let count = 0;
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if ((dx || dy) && board.has(at(x + dx, y + dy))) count++;
  return count;
}

/**
 * Punkte eines Gebiets. Weg: 1 je Plättchen. Burg: geschlossen 2 je Plättchen und 2 je Turm, offen
 * (Schlusswertung) je 1. Wiese (nur am Schluss): 1 je zwei Plättchen.
 */
export function worth(r: Region): number {
  if (r.terrain === 2) return r.cells.size;
  if (r.terrain === 1) return (r.cells.size + r.towers) * (r.open ? 1 : 2);
  return Math.floor(r.cells.size / 2);
}

/** Wo auf einem Plättchen eine Figur stehen kann: [Kantengruppe oder -1 = Kloster, Wertungsart, Kante oder -1 = Mitte]. */
export type Spot = [group: number, kind: number, side: number];

/** Alle Stellen eines liegenden Plättchens, an denen noch keine Figur im selben Gebiet steht. */
export function freeSpots(board: Board, figures: Figures, cell: string): Spot[] {
  const tile = board.get(cell)!;
  const own = groups(tile);
  const spots: Spot[] = [];
  if (tile.extra === 'K') spots.push([-1, CLOISTER, -1]);
  for (const group of new Set(own)) {
    if (region(board, figures, cell, group).figures.length) continue;
    // Die Gruppe der Mitte steht in der Mitte – außer dort steht schon das Kloster
    const side = group === 0 && tile.extra !== 'K' ? -1 : own.indexOf(group);
    spots.push([group, tile.edges[own.indexOf(group)], side]);
  }
  return spots;
}

export interface Gain {
  seatId: string;
  points: number;
  /** 0 Wiese, 1 Burg, 2 Weg, 3 Kloster */
  kind: number;
}

export interface LastMove {
  seq: number;
  seatId: string;
  /** Feld des gelegten Plättchens („x,y“); null = ausgesetzt, weil nichts passte. */
  cell: string | null;
  /** Wurde eine Figur gesetzt? */
  figure: boolean;
  /** Was der Zug abgeschlossen hat und wem es Punkte brachte. */
  gains: Gain[];
}

export interface FlickenlandView {
  /** Liegende Plättchen: [x, y, sechs Zeichen] – Kanten oben, rechts, unten, links, Mitte, Zusatz. */
  board: [number, number, string][];
  /** Figuren: [x, y, Platz, Kante oder -1 = Mitte]. */
  figures: [number, number, string, number][];
  hands: Record<string, string[]>;
  scores: Record<string, number>;
  figuresLeft: Record<string, number>;
  /** Plättchen, die jede Person noch legt. */
  turnsLeft: Record<string, number>;
  /** Für die Person am Zug: je Handplättchen und Drehung die erlaubten Felder mit den Stellen für eine Figur. */
  options: Record<string, Spot[]>[][] | null;
  lastMove: LastMove | null;
  /** Schlusswertung: was die Figuren gebracht haben, die am Ende noch standen. */
  finale: Gain[];
  ranking: { seatId: string; total: number }[];
}

export class FlickenlandGame extends TableGame<FlickenlandView> {
  private board: Board = new Map();
  private figures: Figures = new Map();
  private hands = new Map<string, Tile[]>();
  private scores = new Map<string, number>();
  private figuresLeft = new Map<string, number>();
  private turnsLeft = new Map<string, number>();
  private lastMove: LastMove | null = null;
  private finale: Gain[] = [];
  private seq = 0;
  private queue: Tile[] = [];

  constructor(random?: Random) {
    super({ minSeats: 1, maxSeats: 6 }, random, [
      {
        id: 'plaettchen',
        label: 'Plättchen',
        options: [
          { value: 8, label: '8' },
          { value: 12, label: '12' },
          { value: 16, label: '16' },
        ],
        default: 12,
      },
    ]);
  }

  /** Legt Plättchen oben auf den Stapel (Tests): zuerst das Startplättchen, dann die Hände reihum. */
  stackTiles(...codes: string[]): void {
    this.queue.push(...codes.map(tileOf));
  }

  private terrain(): Terrain {
    const roll = this.random(0, 100);
    return roll < 40 ? 0 : roll < 74 ? 2 : 1;
  }

  private draw(): Tile {
    const stacked = this.queue.shift();
    if (stacked) return stacked;
    const turns = this.random(0, 4);
    const kind = this.random(0, 100);
    // Jedes zwölfte Plättchen etwa ist ein Kloster: Wiese ringsum, manchmal führt ein Weg hin
    if (kind >= 92) return rotate(tileOf(this.random(0, 2) === 0 ? '0000K' : '2000K'), turns);
    const a = this.terrain();
    const other = (than: Terrain) => ((than + 1 + this.random(0, TERRAINS - 1)) % TERRAINS) as Terrain;
    const b = other(a);
    const roll = this.random(0, 100);
    // Viele Plättchen mit zwei gleichen Kanten – so wachsen Gebiete, statt zu zerfasern
    const edges: Terrain[] = roll < 8 ? [a, a, a, a]
      : roll < 30 ? [a, a, a, b]
      : roll < 58 ? [a, a, b, b]
      : roll < 70 ? [a, b, a, b]
      : [a, a, b, other(a)];
    const tile = tileOf(edges.join(''));
    // In größeren Burgstücken steht manchmal ein Turm
    const tower = tile.center === 1 && edges.filter((e) => e === 1).length >= 2 && this.random(0, 3) === 0;
    return rotate({ ...tile, extra: tower ? 'T' : '' }, turns);
  }

  protected onStart(): void {
    this.board = new Map([[at(0, 0), this.draw()]]);
    this.figures = new Map();
    this.lastMove = null;
    this.finale = [];
    this.hands = new Map(this.seats.map((s) => [s.id, Array.from({ length: HAND }, () => this.draw())]));
    this.scores = new Map(this.seats.map((s) => [s.id, 0]));
    this.figuresLeft = new Map(this.seats.map((s) => [s.id, FIGURES]));
    this.turnsLeft = new Map(this.seats.map((s) => [s.id, this.settings.plaettchen]));
    this.prepareTurn();
  }

  protected onRestart(): void {
    this.board = new Map();
    this.figures = new Map();
    this.hands.clear();
    this.scores.clear();
    this.figuresLeft.clear();
    this.turnsLeft.clear();
    this.lastMove = null;
    this.finale = [];
  }

  protected override onEnd(): ActionResult {
    this.finish();
    return null;
  }

  /** Erlaubte Züge eines Platzes: je Handplättchen und Drehung Feld → Stellen für eine Figur. */
  private optionsOf(seat: Seat): Record<string, Spot[]>[][] {
    const free = frontier(this.board);
    const canSet = this.figuresLeft.get(seat.id)! > 0;
    return this.hands.get(seat.id)!.map((tile) =>
      [0, 1, 2, 3].map((turns) => {
        const turned = rotate(tile, turns);
        const cells: Record<string, Spot[]> = {};
        for (const cell of free) {
          if (!fitsAt(this.board, cell, turned)) continue;
          this.board.set(cell, turned);
          cells[cell] = canSet ? freeSpots(this.board, this.figures, cell) : [];
          this.board.delete(cell);
        }
        return cells;
      }),
    );
  }

  private canPlace(seat: Seat): boolean {
    return this.optionsOf(seat).some((tile) => tile.some((cells) => Object.keys(cells).length > 0));
  }

  /**
   * Sorgt dafür, dass die Person am Zug legen kann: Passt kein Handplättchen, wird die Hand
   * getauscht; hilft auch das nicht, setzt sie aus. Beendet das Spiel, wenn alle fertig sind.
   */
  private prepareTurn(): void {
    for (let skipped = 0; skipped <= this.seats.length; skipped++) {
      if (this.seats.every((s) => this.turnsLeft.get(s.id) === 0)) break;
      const seat = this.seats[this.current];
      if (this.turnsLeft.get(seat.id)! > 0) {
        for (let swap = 0; swap < 10 && !this.canPlace(seat); swap++) {
          this.hands.set(seat.id, Array.from({ length: HAND }, () => this.draw()));
        }
        if (this.canPlace(seat)) return;
        this.turnsLeft.set(seat.id, this.turnsLeft.get(seat.id)! - 1);
        this.lastMove = { seq: ++this.seq, seatId: seat.id, cell: null, figure: false, gains: [] };
      }
      this.nextTurn();
    }
    this.finish();
  }

  /** Wertet ein Gebiet: Wer die meisten Figuren darin hat, bekommt die Punkte; die Figuren gehen zurück. */
  private award(r: Region, into: Gain[]): void {
    if (!r.figures.length) return;
    const count = new Map<string, number>();
    for (const cell of r.figures) {
      const owner = this.figures.get(cell)!.seatId;
      count.set(owner, (count.get(owner) ?? 0) + 1);
      this.figuresLeft.set(owner, this.figuresLeft.get(owner)! + 1);
      this.figures.delete(cell);
    }
    const most = Math.max(...count.values());
    const points = worth(r);
    for (const [seatId, n] of count) {
      if (n !== most) continue;
      this.scores.set(seatId, this.scores.get(seatId)! + points);
      into.push({ seatId, points, kind: r.terrain });
    }
  }

  private awardCloister(cell: string, into: Gain[]): void {
    const figure = this.figures.get(cell)!;
    const points = 1 + around(this.board, cell);
    this.figures.delete(cell);
    this.figuresLeft.set(figure.seatId, this.figuresLeft.get(figure.seatId)! + 1);
    this.scores.set(figure.seatId, this.scores.get(figure.seatId)! + points);
    into.push({ seatId: figure.seatId, points, kind: CLOISTER });
  }

  /** Nach dem Legen: geschlossene Burgen und Wege des Plättchens und rundum umbaute Klöster werten. */
  private settle(cell: string): Gain[] {
    const gains: Gain[] = [];
    for (const group of new Set(groups(this.board.get(cell)!))) {
      const r = region(this.board, this.figures, cell, group);
      if (r.terrain !== 0 && !r.open) this.award(r, gains);
    }
    const [x, y] = xy(cell);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const near = at(x + dx, y + dy);
        if (this.figures.get(near)?.spot === -1 && around(this.board, near) === 8) this.awardCloister(near, gains);
      }
    }
    return gains;
  }

  /** Schlusswertung: alles, worauf noch Figuren stehen. */
  private finish(): void {
    if (this.phase === 'finished') return;
    this.finale = [];
    for (const cell of [...this.figures.keys()]) {
      const figure = this.figures.get(cell);
      if (!figure) continue; // schon mit einem anderen Gebiet gewertet
      if (figure.spot === -1) this.awardCloister(cell, this.finale);
      else this.award(region(this.board, this.figures, cell, figure.spot), this.finale);
    }
    this.phase = 'finished';
  }

  move(type: unknown, payload: Record<string, unknown>): ActionResult {
    if (this.phase !== 'playing') return 'Das Spiel läuft nicht.';
    if (type !== 'place') return 'Diesen Zug gibt es nicht.';
    const whole = (value: unknown, min: number, max: number): number | null =>
      typeof value === 'number' && Number.isInteger(value) && value >= min && value < max ? value : null;
    const cell = typeof payload.cell === 'string' && /^-?\d{1,2},-?\d{1,2}$/.test(payload.cell) ? payload.cell : null;
    const figure = payload.figure === undefined || payload.figure === null ? null : whole(payload.figure, -1, 4);
    if (figure === null && payload.figure !== undefined && payload.figure !== null) return 'Dort kann keine Figur stehen.';
    return this.place(whole(payload.tile, 0, HAND), whole(payload.rotation, 0, 4), cell, figure);
  }

  private place(index: number | null, turns: number | null, cell: string | null, spot: number | null): ActionResult {
    const seat = this.seats[this.current];
    const hand = this.hands.get(seat.id)!;
    if (index === null || !hand[index]) return 'Dieses Plättchen hast du nicht.';
    if (turns === null || cell === null) return 'Dieses Feld gibt es nicht.';
    const tile = rotate(hand[index], turns);
    if (this.board.has(cell)) return 'Dieses Feld ist schon belegt.';
    if (!fitsAt(this.board, cell, tile)) return 'Hier passt das Plättchen nicht – alle Kanten müssen zu den Nachbarn passen.';
    this.board.set(cell, tile);
    if (spot !== null) {
      const error = this.figuresLeft.get(seat.id)! <= 0 ? 'Du hast keine Figur mehr frei.'
        : freeSpots(this.board, this.figures, cell).some(([g]) => g === spot) ? null
        : 'Dort steht schon eine Figur im selben Gebiet – oder die Stelle gibt es nicht.';
      if (error) {
        this.board.delete(cell);
        return error;
      }
      this.figures.set(cell, { seatId: seat.id, spot });
      this.figuresLeft.set(seat.id, this.figuresLeft.get(seat.id)! - 1);
    }
    const gains = this.settle(cell);
    this.turnsLeft.set(seat.id, this.turnsLeft.get(seat.id)! - 1);
    hand[index] = this.draw();
    this.lastMove = { seq: ++this.seq, seatId: seat.id, cell, figure: spot !== null, gains };
    this.nextTurn();
    this.prepareTurn();
    return null;
  }

  /**
   * Was ein Zug dem Computer wert ist: Punkte, die er sofort bringt (für andere zählen sie dagegen),
   * plus die Aussicht einer neu gesetzten Figur. Figuren werden knapper, je weniger er hat.
   */
  private rate(seat: Seat, tile: Tile, cell: string, spot: number | null): number {
    this.board.set(cell, tile);
    let value = 0;
    const pretend: Figures = new Map(this.figures);
    if (spot !== null) pretend.set(cell, { seatId: seat.id, spot });
    for (const group of new Set(groups(tile))) {
      const r = region(this.board, pretend, cell, group);
      const mine = r.figures.filter((c) => pretend.get(c)!.seatId === seat.id).length;
      const theirs = r.figures.length - mine;
      if (r.terrain !== 0 && !r.open) value += mine >= theirs && mine > 0 ? worth(r) + 2 : theirs > mine ? -worth(r) : 0;
      else if (group === spot) value += worth({ ...r, open: true }) * 0.7 + (r.terrain === 1 ? 1 : 0);
      else if (mine > theirs) value += r.terrain === 0 ? 0.2 : 1;
    }
    if (spot === -1) value += (1 + around(this.board, cell)) * 0.8;
    if (spot !== null) value -= [9, 3.5, 2, 1.2, 0.8][Math.min(4, this.figuresLeft.get(seat.id)! - 1)];
    this.board.delete(cell);
    return value;
  }

  /** Der Computer nimmt den Zug mit dem besten Wert (bei Gleichstand zufällig). */
  botStep(): ActionResult {
    const seat = this.currentSeat();
    if (!seat?.bot) return 'Der Computer ist nicht dran.';
    let best: [number, number, string, number | null][] = [];
    let top = -Infinity;
    const hand = this.hands.get(seat.id)!;
    this.optionsOf(seat).forEach((tile, index) => tile.forEach((cells, turns) => {
      for (const [cell, spots] of Object.entries(cells)) {
        for (const spot of [null, ...spots.map(([g]) => g)]) {
          const value = Math.round(this.rate(seat, rotate(hand[index], turns), cell, spot) * 100);
          if (value > top) {
            top = value;
            best = [];
          }
          if (value === top) best.push([index, turns, cell, spot]);
        }
      }
    }));
    const [index, turns, cell, spot] = best[this.random(0, best.length)];
    return this.place(index, turns, cell, spot);
  }

  protected gameView(): FlickenlandView {
    const seat = this.currentSeat();
    const record = <T>(map: Map<string, T>, fallback: T) => Object.fromEntries(this.seats.map((s) => [s.id, map.get(s.id) ?? fallback]));
    return {
      board: [...this.board].map(([cell, tile]) => [...xy(cell), codeOf(tile)] as [number, number, string]),
      figures: [...this.figures].map(([cell, f]) => {
        const tile = this.board.get(cell)!;
        const side = f.spot === -1 || (f.spot === 0 && tile.extra !== 'K') ? -1 : groups(tile).indexOf(f.spot);
        return [...xy(cell), f.seatId, side] as [number, number, string, number];
      }),
      hands: Object.fromEntries(this.seats.map((s) => [s.id, (this.hands.get(s.id) ?? []).map(codeOf)])),
      scores: record(this.scores, 0),
      figuresLeft: record(this.figuresLeft, FIGURES),
      turnsLeft: record(this.turnsLeft, this.settings.plaettchen),
      options: seat ? this.optionsOf(seat) : null,
      lastMove: this.lastMove,
      finale: this.finale,
      ranking: this.phase === 'finished'
        ? this.seats.map((s) => ({ seatId: s.id, total: this.scores.get(s.id) ?? 0 })).sort((a, b) => b.total - a.total)
        : [],
    };
  }
}
