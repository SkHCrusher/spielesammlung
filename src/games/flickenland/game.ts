// Flickenland: Legespiel. Reihum wird ein Plättchen an die gemeinsame Landschaft angelegt – alle
// berührenden Kanten müssen passen. Punkte gibt es für jedes Gebiet, das das Plättchen vergrößert.

import { TableGame, type ActionResult, type Random, type Seat } from '../table.js';

/** 0 = Wiese, 1 = Wald, 2 = Wasser, 3 = Dorf */
export type Terrain = 0 | 1 | 2 | 3;
export const TERRAINS = 4;
/** Punkte je Plättchen eines Gebiets – Dörfer zählen doppelt. */
export const VALUE: readonly number[] = [1, 1, 1, 2];
export const SIZE = 9;
export const HAND = 3;

export interface Tile {
  /** Kanten im Uhrzeigersinn: oben, rechts, unten, links. */
  edges: readonly [Terrain, Terrain, Terrain, Terrain];
  /** Gelände in der Mitte: verbindet alle Kanten dieses Geländes. */
  center: Terrain;
}

type Board = (Tile | null)[];
const STEP: readonly [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]];

/** Plättchen aus vier Ziffern (oben, rechts, unten, links); die Mitte ist das häufigste Gelände. */
export function tileOf(code: string): Tile {
  const edges = [...code].map(Number) as unknown as Tile['edges'];
  const count = (t: Terrain) => edges.filter((e) => e === t).length;
  const center = edges.reduce((best, t) => (count(t) > count(best) ? t : best), edges[0]);
  return { edges, center };
}

export const codeOf = (tile: Tile): string => tile.edges.join('') + tile.center;

/** Dreht ein Plättchen um Vierteldrehungen im Uhrzeigersinn. */
export function rotate(tile: Tile, turns: number): Tile {
  const edges = tile.edges.map((_, i) => tile.edges[(i - turns + 8) % 4]) as unknown as Tile['edges'];
  return { edges, center: tile.center };
}

/**
 * Welche Kanten eines Plättchens hängen zusammen? Liefert je Kante eine Gruppennummer.
 * Kanten im Gelände der Mitte gehören zusammen; sonst nur gleiche Kanten, die über Eck benachbart sind.
 */
export function groups(tile: Tile): number[] {
  const group = [-1, -1, -1, -1];
  let next = 1;
  for (let i = 0; i < 4; i++) {
    if (tile.edges[i] === tile.center) group[i] = 0;
    else if (i > 0 && tile.edges[i - 1] === tile.edges[i]) group[i] = group[i - 1];
    else group[i] = next++;
  }
  if (tile.edges[0] !== tile.center && tile.edges[0] === tile.edges[3]) {
    const old = group[3];
    for (let i = 0; i < 4; i++) if (group[i] === old) group[i] = group[0];
  }
  return group;
}

const neighbor = (cell: number, side: number): number => {
  const x = (cell % SIZE) + STEP[side][0];
  const y = Math.floor(cell / SIZE) + STEP[side][1];
  return x < 0 || y < 0 || x >= SIZE || y >= SIZE ? -1 : y * SIZE + x;
};

/** Darf das Plättchen auf dieses Feld? Frei, mit Nachbar, und alle berührenden Kanten passen. */
export function fitsAt(board: Board, cell: number, tile: Tile): boolean {
  if (board[cell]) return false;
  let touching = 0;
  for (let side = 0; side < 4; side++) {
    const other = board[neighbor(cell, side)];
    if (!other) continue;
    if (other.edges[(side + 2) % 4] !== tile.edges[side]) return false;
    touching++;
  }
  return touching > 0;
}

/** Das Gebiet, zu dem eine Kantengruppe eines liegenden Plättchens gehört. */
export function region(board: Board, cell: number, group: number): { tiles: number; open: boolean; terrain: Terrain } {
  const seen = new Set<string>();
  const tiles = new Set<number>();
  let open = false;
  const stack: [number, number][] = [[cell, group]];
  const start = board[cell]!;
  const terrain = start.edges[groups(start).indexOf(group)];
  while (stack.length) {
    const [at, g] = stack.pop()!;
    if (seen.has(`${at}:${g}`)) continue;
    seen.add(`${at}:${g}`);
    tiles.add(at);
    const own = groups(board[at]!);
    for (let side = 0; side < 4; side++) {
      if (own[side] !== g) continue;
      const next = neighbor(at, side);
      if (next < 0) continue; // Spielfeldrand schließt ab
      const other = board[next];
      if (!other) open = true;
      else stack.push([next, groups(other)[(side + 2) % 4]]);
    }
  }
  return { tiles: tiles.size, open, terrain };
}

/** Punkte für das Plättchen, das auf `cell` liegt: je vergrößertem Gebiet dessen Größe, abgeschlossen doppelt. */
export function scoreAt(board: Board, cell: number): { points: number; closed: number } {
  let points = 0;
  let closed = 0;
  for (const group of new Set(groups(board[cell]!))) {
    const r = region(board, cell, group);
    if (r.tiles < 2) continue;
    points += r.tiles * VALUE[r.terrain] * (r.open ? 1 : 2);
    if (!r.open) closed++;
  }
  return { points, closed };
}

export interface LastMove {
  seq: number;
  seatId: string;
  /** Feld des gelegten Plättchens; null = ausgesetzt, weil nichts passte. */
  cell: number | null;
  points: number;
  /** So viele Gebiete hat der Zug abgeschlossen. */
  closed: number;
}

export interface FlickenlandView {
  size: number;
  /** Je Feld null oder fünf Ziffern: Kanten oben, rechts, unten, links und die Mitte. */
  board: (string | null)[];
  hands: Record<string, string[]>;
  scores: Record<string, number>;
  /** Plättchen, die jede Person noch legt. */
  turnsLeft: Record<string, number>;
  /** Für die Person am Zug: je Handplättchen und Drehung die erlaubten Felder mit ihren Punkten. */
  options: Record<number, number>[][] | null;
  lastMove: LastMove | null;
  ranking: { seatId: string; total: number }[];
}

export class FlickenlandGame extends TableGame<FlickenlandView> {
  private board: Board = [];
  private hands = new Map<string, Tile[]>();
  private scores = new Map<string, number>();
  private turnsLeft = new Map<string, number>();
  private lastMove: LastMove | null = null;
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
    return roll < 34 ? 0 : roll < 64 ? 1 : roll < 86 ? 2 : 3;
  }

  private draw(): Tile {
    const stacked = this.queue.shift();
    if (stacked) return stacked;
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
    return rotate(tileOf(edges.join('')), this.random(0, 4));
  }

  protected onStart(): void {
    this.board = new Array<Tile | null>(SIZE * SIZE).fill(null);
    this.board[(SIZE * SIZE - 1) / 2] = this.draw();
    this.lastMove = null;
    this.hands = new Map(this.seats.map((s) => [s.id, Array.from({ length: HAND }, () => this.draw())]));
    this.scores = new Map(this.seats.map((s) => [s.id, 0]));
    this.turnsLeft = new Map(this.seats.map((s) => [s.id, this.settings.plaettchen]));
    this.prepareTurn();
  }

  protected onRestart(): void {
    this.board = [];
    this.hands.clear();
    this.scores.clear();
    this.turnsLeft.clear();
    this.lastMove = null;
  }

  protected override onEnd(): ActionResult {
    this.phase = 'finished';
    return null;
  }

  /** Erlaubte Züge eines Platzes: je Handplättchen und Drehung Feld → Punkte. */
  private optionsOf(seat: Seat): Record<number, number>[][] {
    return this.hands.get(seat.id)!.map((tile) =>
      [0, 1, 2, 3].map((turns) => {
        const turned = rotate(tile, turns);
        const cells: Record<number, number> = {};
        for (let cell = 0; cell < this.board.length; cell++) {
          if (!fitsAt(this.board, cell, turned)) continue;
          this.board[cell] = turned;
          cells[cell] = scoreAt(this.board, cell).points;
          this.board[cell] = null;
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
      if (this.seats.every((s) => this.turnsLeft.get(s.id) === 0) || this.board.every(Boolean)) break;
      const seat = this.seats[this.current];
      if (this.turnsLeft.get(seat.id)! > 0) {
        for (let swap = 0; swap < 10 && !this.canPlace(seat); swap++) {
          this.hands.set(seat.id, Array.from({ length: HAND }, () => this.draw()));
        }
        if (this.canPlace(seat)) return;
        this.turnsLeft.set(seat.id, this.turnsLeft.get(seat.id)! - 1);
        this.lastMove = { seq: ++this.seq, seatId: seat.id, cell: null, points: 0, closed: 0 };
      }
      this.nextTurn();
    }
    this.phase = 'finished';
  }

  move(type: unknown, payload: Record<string, unknown>): ActionResult {
    if (this.phase !== 'playing') return 'Das Spiel läuft nicht.';
    if (type !== 'place') return 'Diesen Zug gibt es nicht.';
    const whole = (value: unknown, max: number): number =>
      typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < max ? value : -1;
    return this.place(whole(payload.tile, HAND), whole(payload.rotation, 4), whole(payload.cell, SIZE * SIZE));
  }

  private place(index: number, turns: number, cell: number): ActionResult {
    const seat = this.seats[this.current];
    const hand = this.hands.get(seat.id)!;
    if (index < 0 || !hand[index]) return 'Dieses Plättchen hast du nicht.';
    if (turns < 0 || cell < 0) return 'Dieses Feld gibt es nicht.';
    const tile = rotate(hand[index], turns);
    if (this.board[cell]) return 'Dieses Feld ist schon belegt.';
    if (!fitsAt(this.board, cell, tile)) return 'Hier passt das Plättchen nicht – alle Kanten müssen zu den Nachbarn passen.';
    this.board[cell] = tile;
    const { points, closed } = scoreAt(this.board, cell);
    this.scores.set(seat.id, this.scores.get(seat.id)! + points);
    this.turnsLeft.set(seat.id, this.turnsLeft.get(seat.id)! - 1);
    hand[index] = this.draw();
    this.lastMove = { seq: ++this.seq, seatId: seat.id, cell, points, closed };
    this.nextTurn();
    this.prepareTurn();
    return null;
  }

  /** Der Computer nimmt den Zug mit den meisten Punkten (bei Gleichstand zufällig). */
  botStep(): ActionResult {
    const seat = this.currentSeat();
    if (!seat?.bot) return 'Der Computer ist nicht dran.';
    let best: [number, number, number][] = [];
    let top = -1;
    this.optionsOf(seat).forEach((tile, index) => tile.forEach((cells, turns) => {
      for (const [cell, points] of Object.entries(cells)) {
        if (points > top) {
          top = points;
          best = [];
        }
        if (points === top) best.push([index, turns, Number(cell)]);
      }
    }));
    const [index, turns, cell] = best[this.random(0, best.length)];
    return this.place(index, turns, cell);
  }

  protected gameView(): FlickenlandView {
    const seat = this.currentSeat();
    const record = <T>(map: Map<string, T>, fallback: T) => Object.fromEntries(this.seats.map((s) => [s.id, map.get(s.id) ?? fallback]));
    return {
      size: SIZE,
      board: this.board.map((tile) => (tile ? codeOf(tile) : null)),
      hands: Object.fromEntries(this.seats.map((s) => [s.id, (this.hands.get(s.id) ?? []).map(codeOf)])),
      scores: record(this.scores, 0),
      turnsLeft: record(this.turnsLeft, this.settings.plaettchen),
      options: seat ? this.optionsOf(seat) : null,
      lastMove: this.lastMove,
      ranking: this.phase === 'finished'
        ? this.seats.map((s) => ({ seatId: s.id, total: this.scores.get(s.id) ?? 0 })).sort((a, b) => b.total - a.total)
        : [],
    };
  }
}
