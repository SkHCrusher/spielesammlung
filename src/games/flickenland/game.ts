// Rostland (hieß zuerst „Flickenland“): Legespiel. Reihum wird ein Plättchen an die gemeinsame Landschaft angelegt – alle
// berührenden Kanten müssen passen; die Landschaft wächst frei in alle Richtungen. Danach darf eine
// Figur auf Burg, Weg, Wiese oder Kloster des Plättchens gesetzt werden. Geschlossene Burgen, Wege
// und umbaute Klöster werden sofort gewertet, alles andere am Schluss.
// Auf dem Tisch heißt das Gelände anders (Steampunk-Optik): Wiese = Ödland, Burg = Stadt, Weg = Pfad,
// Kloster = Ruine, Turm = Uhrturm – die Namen hier im Code sind die alten geblieben.

import { TableGame, type ActionResult, type Random, type Seat } from '../table.js';

/** 0 = Wiese, 1 = Burg, 2 = Weg */
export type Terrain = 0 | 1 | 2;
export const TERRAINS = 3;
/** Wertung für das Kloster (kein Gelände, steht mitten auf dem Plättchen). */
export const CLOISTER = 3;
export const HAND = 3;
/** Einwohner (Figuren), die jede Person von Haus aus hat. */
export const BASE_FIGURES = 4;
/** Zuwanderung: je offener Stadt mit eigener Figur kommt ein Einwohner dazu – höchstens so viele. */
export const EXTRA_FIGURES = 2;
/** Mehr Figuren hat niemand. */
export const FIGURES = BASE_FIGURES + EXTRA_FIGURES;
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
/** Figuren nach Ort des Plättchens: wem sie gehört und worauf sie steht (Nummer aus `features` oder -1 = Kloster). */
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
 * Ein Stück Gelände auf einem Plättchen, auf dem eine Figur stehen kann.
 * Weg und Burg hängen an ganzen Kanten; Wiesen an halben Kanten – neben einem Weg liegt auf jeder
 * Seite Wiese. Halbe Kanten im Uhrzeigersinn: 0 oben links, 1 oben rechts, 2 rechts oben,
 * 3 rechts unten, 4 unten rechts, 5 unten links, 6 links unten, 7 links oben.
 */
export interface Feature {
  kind: Terrain;
  /** Weg, Burg: Kanten (0 oben, 1 rechts, 2 unten, 3 links). Wiese: halbe Kanten (0–7). */
  where: number[];
  /** Burg, die durch die Mitte des Plättchens reicht (dort steht der Turm). */
  central: boolean;
}

const featureCache = new WeakMap<Tile, Feature[]>();

/**
 * Das Gelände eines Plättchens.
 * - Wege: Zwei Wegkanten sind ein durchgehender Weg; ein einzelner Weg endet auf dem Plättchen;
 *   ab drei Wegkanten ist es eine Kreuzung – dort endet jeder Weg.
 * - Burgen: Reicht die Burg durch die Mitte, gehören alle Burgkanten zusammen; sonst nur über Eck.
 * - Wiesen: alles, was rund um das Plättchen zusammenhängt. Durchgehende Wege und Kreuzungen
 *   trennen; eine Burg trennt nur, wenn sie durch die Mitte reicht.
 */
export function features(tile: Tile): Feature[] {
  const cached = featureCache.get(tile);
  if (cached) return cached;
  const list: Feature[] = [];
  const sides = [0, 1, 2, 3];
  const roads = sides.filter((i) => tile.edges[i] === 2);
  if (roads.length === 2) list.push({ kind: 2, where: roads, central: false });
  else for (const i of roads) list.push({ kind: 2, where: [i], central: false });

  const castles = sides.filter((i) => tile.edges[i] === 1);
  if (tile.center === 1) list.push({ kind: 1, where: castles, central: true });
  else {
    const parts: number[][] = [];
    for (const i of castles) {
      const before = parts.find((part) => part.includes((i + 3) % 4));
      if (before) before.push(i);
      else parts.push([i]);
    }
    // links und oben liegen auch über Eck
    if (parts.length > 1 && parts[0].includes(0) && parts[parts.length - 1].includes(3)) parts[0].push(...parts.pop()!);
    for (const part of parts) list.push({ kind: 1, where: part, central: false });
  }

  const has = (slot: number) => tile.edges[slot >> 1] !== 1;
  const group = [0, 1, 2, 3, 4, 5, 6, 7];
  const join = (a: number, b: number) => {
    const [from, to] = [group[a], group[b]];
    for (let i = 0; i < 8; i++) if (group[i] === from) group[i] = to;
  };
  const cutting = roads.length >= 2;
  for (let slot = 0; slot < 8; slot++) {
    if (!has(slot)) continue;
    let other = (slot + 1) % 8;
    // zwei Hälften derselben Kante: ein Weg dazwischen trennt, wenn er weiterführt
    if (slot % 2 === 0) {
      if (!(tile.edges[slot >> 1] === 2 && cutting)) join(slot, other);
      continue;
    }
    // über die Ecke – und um Burgen am Rand herum, solange die Burg nicht durch die Mitte reicht
    let skipped = false;
    while (!has(other) && other !== slot) {
      other = (other + 1) % 8;
      skipped = true;
    }
    if (has(other) && other !== slot && !(skipped && tile.center === 1)) join(slot, other);
  }
  for (const id of new Set(group.filter((_, slot) => has(slot)))) {
    list.push({ kind: 0, where: group.flatMap((g, slot) => (g === id && has(slot) ? [slot] : [])), central: false });
  }
  featureCache.set(tile, list);
  return list;
}

/** Die halbe Kante, die auf dem Nachbarplättchen an diese halbe Kante grenzt. */
const SLOT_MATE = [5, 4, 7, 6, 1, 0, 3, 2];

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

/** Das Gebiet, zu dem ein Stück Gelände (Nummer aus `features`) eines liegenden Plättchens gehört. */
export function region(board: Board, figures: Figures, cell: string, feature: number): Region {
  const seen = new Set<string>();
  const kind = features(board.get(cell)!)[feature].kind;
  const result: Region = { terrain: kind, cells: new Set(), open: false, towers: 0, figures: [] };
  const stack: [string, number][] = [[cell, feature]];
  while (stack.length) {
    const [here, index] = stack.pop()!;
    if (seen.has(`${here}:${index}`)) continue;
    seen.add(`${here}:${index}`);
    const tile = board.get(here)!;
    const part = features(tile)[index];
    if (part.central && tile.extra === 'T') result.towers++;
    result.cells.add(here);
    if (figures.get(here)?.spot === index) result.figures.push(here);
    for (const place of part.where) {
      const side = kind === 0 ? place >> 1 : place;
      const mate = kind === 0 ? SLOT_MATE[place] : (side + 2) % 4;
      const beside = next(here, side);
      const other = board.get(beside);
      if (!other) {
        result.open = true;
        continue;
      }
      const match = features(other).findIndex((f) => f.kind === kind && f.where.includes(mate));
      if (match >= 0) stack.push([beside, match]);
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

/**
 * Wo auf einem Plättchen eine Figur stehen kann: [Nummer des Geländes oder -1 = Kloster, Wertungsart,
 * Lage – bei Weg und Burg die Kanten, bei Wiese die halben Kanten, beim Kloster leer].
 */
export type Spot = [id: number, kind: number, where: number[]];

/** Alle Stellen eines liegenden Plättchens, an denen noch keine Figur im selben Gebiet steht. */
export function freeSpots(board: Board, figures: Figures, cell: string): Spot[] {
  const tile = board.get(cell)!;
  const spots: Spot[] = [];
  if (tile.extra === 'K') spots.push([-1, CLOISTER, []]);
  features(tile).forEach((part, index) => {
    if (!region(board, figures, cell, index).figures.length) spots.push([index, part.kind, part.where]);
  });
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
  /** Figuren: [x, y, Platz, Wertungsart, Lage wie bei `Spot`]. */
  figures: [number, number, string, number, number[]][];
  hands: Record<string, string[]>;
  scores: Record<string, number>;
  /** Freie Figuren: Plätze (siehe `figureSlots`) minus gesetzte Figuren, nie unter null. */
  figuresLeft: Record<string, number>;
  /** Wie viele Figuren die Person gerade haben darf: Grundstock plus Zuwanderung durch besetzte offene Städte. */
  figureSlots: Record<string, number>;
  /** Figuren, die jede Person von Haus aus hat (ohne Zuwanderung). */
  figureBase: number;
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
          { value: 20, label: '20' },
          { value: 24, label: '24' },
        ],
        default: 16,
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
    this.turnsLeft = new Map(this.seats.map((s) => [s.id, this.settings.plaettchen]));
    this.prepareTurn();
  }

  protected onRestart(): void {
    this.board = new Map();
    this.figures = new Map();
    this.hands.clear();
    this.scores.clear();
    this.turnsLeft.clear();
    this.lastMove = null;
    this.finale = [];
  }

  protected override onEnd(): ActionResult {
    this.finish();
    return null;
  }

  /** Offene Städte, in denen eine Figur dieses Platzes steht – jede Stadt zählt einmal. */
  private homes(seatId: string): number {
    const counted = new Set<string>();
    let homes = 0;
    for (const [cell, figure] of this.figures) {
      if (figure.seatId !== seatId || figure.spot === -1 || counted.has(cell)) continue;
      if (features(this.board.get(cell)!)[figure.spot].kind !== 1) continue;
      const r = region(this.board, this.figures, cell, figure.spot);
      for (const other of r.figures) counted.add(other);
      if (r.open) homes++;
    }
    return homes;
  }

  /**
   * Wie viele Figuren ein Platz gerade haben darf: vier von Haus aus, dazu je offener Stadt mit eigener
   * Figur eine weitere (Zuwanderung), höchstens zwei. Wird die Stadt gewertet, verfällt der Anspruch.
   */
  private figureSlots(seatId: string): number {
    return BASE_FIGURES + Math.min(EXTRA_FIGURES, this.homes(seatId));
  }

  /**
   * Freie Figuren. Stehen mehr Figuren in der Landschaft, als der Platz noch haben darf, bleibt jede
   * stehen – erst wenn eine zurückkommt, zieht sie fort, statt wieder frei zu werden.
   */
  private figuresLeft(seatId: string): number {
    let placed = 0;
    for (const figure of this.figures.values()) if (figure.seatId === seatId) placed++;
    return Math.max(0, this.figureSlots(seatId) - placed);
  }

  /** Erlaubte Züge eines Platzes: je Handplättchen und Drehung Feld → Stellen für eine Figur. */
  private optionsOf(seat: Seat): Record<string, Spot[]>[][] {
    const free = frontier(this.board);
    const canSet = this.figuresLeft(seat.id) > 0;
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
    this.scores.set(figure.seatId, this.scores.get(figure.seatId)! + points);
    into.push({ seatId: figure.seatId, points, kind: CLOISTER });
  }

  /** Nach dem Legen: geschlossene Burgen und Wege des Plättchens und rundum umbaute Klöster werten. */
  private settle(cell: string): Gain[] {
    const gains: Gain[] = [];
    features(this.board.get(cell)!).forEach((part, index) => {
      if (part.kind === 0) return;
      const r = region(this.board, this.figures, cell, index);
      if (!r.open) this.award(r, gains);
    });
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
    // Wiederholung bei schlechter Verbindung: `seq` nennt den Zug, den das Gerät zuletzt gesehen hat. War der
    // erste Versuch doch schon angekommen, ist das Spiel weiter – dann wird nichts doppelt gelegt.
    if (typeof payload.seq === 'number' && payload.seq !== this.seq) return null;
    if (this.phase !== 'playing') return 'Das Spiel läuft nicht.';
    if (type !== 'place') return 'Diesen Zug gibt es nicht.';
    const whole = (value: unknown, min: number, max: number): number | null =>
      typeof value === 'number' && Number.isInteger(value) && value >= min && value < max ? value : null;
    const cell = typeof payload.cell === 'string' && /^-?\d{1,2},-?\d{1,2}$/.test(payload.cell) ? payload.cell : null;
    const figure = payload.figure === undefined || payload.figure === null ? null : whole(payload.figure, -1, 11);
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
    // Ob eine Figur frei ist, entscheidet der Stand vor dem Legen – wie im Angebot (options)
    const free = this.figuresLeft(seat.id);
    this.board.set(cell, tile);
    if (spot !== null) {
      const error = free <= 0 ? 'Du hast keine Figur mehr frei.'
        : freeSpots(this.board, this.figures, cell).some(([g]) => g === spot) ? null
        : 'Dort steht schon eine Figur im selben Gebiet – oder die Stelle gibt es nicht.';
      if (error) {
        this.board.delete(cell);
        return error;
      }
      this.figures.set(cell, { seatId: seat.id, spot });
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
    for (let group = 0; group < features(tile).length; group++) {
      const r = region(this.board, pretend, cell, group);
      const mine = r.figures.filter((c) => pretend.get(c)!.seatId === seat.id).length;
      const theirs = r.figures.length - mine;
      if (r.terrain !== 0 && !r.open) value += mine >= theirs && mine > 0 ? worth(r) + 2 : theirs > mine ? -worth(r) : 0;
      else if (group === spot) value += worth({ ...r, open: true }) * 0.7 + (r.terrain === 1 ? 1 : 0);
      else if (mine > theirs) value += r.terrain === 0 ? 0.2 : 1;
    }
    if (spot === -1) value += (1 + around(this.board, cell)) * 0.8;
    // Eine Figur in einer neuen Stadt lockt selbst einen Einwohner an – sie kostet dann nichts aus dem Vorrat
    const settles = spot !== null && spot !== -1 && features(tile)[spot].kind === 1 && this.homes(seat.id) < EXTRA_FIGURES;
    if (spot !== null && !settles) value -= [9, 3.5, 2, 1.2, 0.8, 0.8][Math.min(5, this.figuresLeft(seat.id) - 1)];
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
        const part = f.spot === -1 ? null : features(this.board.get(cell)!)[f.spot];
        return [...xy(cell), f.seatId, part ? part.kind : CLOISTER, part ? part.where : []] as [number, number, string, number, number[]];
      }),
      hands: Object.fromEntries(this.seats.map((s) => [s.id, (this.hands.get(s.id) ?? []).map(codeOf)])),
      scores: record(this.scores, 0),
      figuresLeft: Object.fromEntries(this.seats.map((s) => [s.id, this.figuresLeft(s.id)])),
      figureSlots: Object.fromEntries(this.seats.map((s) => [s.id, this.figureSlots(s.id)])),
      figureBase: BASE_FIGURES,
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
