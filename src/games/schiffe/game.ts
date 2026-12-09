// Schiffe versenken: Duell zu zweit. Beide stellen verdeckt ihre Flotte auf, dann wird abwechselnd
// geschossen – wer trifft, schießt noch einmal. Wer zuerst alle Schiffe des Gegners versenkt, gewinnt.
// Die Aufstellung bleibt auf dem Server: Jedes Gerät bekommt nur die eigenen Schiffe zu sehen.
// Aufgestellt wird im Browser (frei schieben und drehen); mit „Bereit“ kommt die ganze Aufstellung
// in einem Zug und wird hier vollständig geprüft.

import { TableGame, type ActionResult, type Random, type Seat } from '../table.js';

export interface Ship {
  size: number;
  /** Linkes bzw. oberes Ende. */
  x: number;
  y: number;
  vertical: boolean;
}

/** 0 = unbeschossen, 1 = Wasser, 2 = Treffer, 3 = Wasser, automatisch rund um ein versenktes Schiff */
export type Shot = 0 | 1 | 2 | 3;
export type Stage = 'placing' | 'battle';

/** Flotte je Feldgröße (Schiffslängen). */
export const FLEETS: Record<number, readonly number[]> = {
  10: [5, 4, 3, 3, 2],
  8: [4, 3, 3, 2],
};

interface Fleet {
  ships: Ship[];
  /** Schüsse auf dieses Feld, zeilenweise. */
  shots: Shot[];
  ready: boolean;
}

export interface LastShot {
  seq: number;
  /** Wer geschossen hat und auf wessen Feld. */
  by: string;
  at: string;
  x: number;
  y: number;
  result: 'miss' | 'hit' | 'sunk';
  /** Länge des versenkten Schiffs. */
  size: number | null;
}

export interface BoardView {
  ready: boolean;
  /** Je Feld eine Ziffer (siehe Shot), zeilenweise. */
  shots: string;
  /** Die Aufstellung – nur für das eigene Gerät und nach Spielende, sonst null. */
  ships: Ship[] | null;
  /** Versenkte Schiffe sehen alle. */
  sunk: Ship[];
  /** Längen der Schiffe, die noch schwimmen. */
  afloat: number[];
}

export interface SchiffeView {
  /** Zählt die Partien in diesem Raum – daran erkennt der Client eine neue Partie. */
  match: number;
  stage: Stage | null;
  size: number;
  fleet: readonly number[];
  boards: Record<string, BoardView>;
  lastShot: LastShot | null;
  ranking: { seatId: string; total: number }[];
}

export function cellsOf(ship: Ship): [number, number][] {
  return Array.from({ length: ship.size }, (_, i) => (ship.vertical ? [ship.x, ship.y + i] : [ship.x + i, ship.y]));
}

/** Liegt das Schiff ganz im Feld und berührt kein anderes (auch nicht über Eck)? */
export function fits(ship: Ship, others: readonly Ship[], size: number): boolean {
  const endX = ship.x + (ship.vertical ? 0 : ship.size - 1);
  const endY = ship.y + (ship.vertical ? ship.size - 1 : 0);
  if (ship.x < 0 || ship.y < 0 || endX >= size || endY >= size) return false;
  return others.every((other) => {
    const otherEndX = other.x + (other.vertical ? 0 : other.size - 1);
    const otherEndY = other.y + (other.vertical ? other.size - 1 : 0);
    // Mindestens ein Feld Abstand in einer Richtung
    return ship.x > otherEndX + 1 || endX < other.x - 1 || ship.y > otherEndY + 1 || endY < other.y - 1;
  });
}

/**
 * Zufällige gültige Aufstellung. Findet sich keine (nur mit einer festgelegten Zufallsquelle wie in
 * Tests), liegen die Schiffe untereinander in jeder zweiten Zeile.
 */
export function randomFleet(size: number, sizes: readonly number[], random: Random): Ship[] {
  for (let round = 0; round < 20; round++) {
    const ships: Ship[] = [];
    for (const length of sizes) {
      let placed = false;
      for (let attempt = 0; attempt < 200 && !placed; attempt++) {
        const vertical = random(0, 2) === 1;
        const ship: Ship = {
          size: length,
          vertical,
          x: random(0, vertical ? size : size - length + 1),
          y: random(0, vertical ? size - length + 1 : size),
        };
        if (fits(ship, ships, size)) {
          ships.push(ship);
          placed = true;
        }
      }
      if (!placed) break;
    }
    if (ships.length === sizes.length) return ships;
  }
  return sizes.map((length, i) => ({ size: length, x: 0, y: i * 2, vertical: false }));
}

const whole = (value: unknown): number => (typeof value === 'number' && Number.isInteger(value) ? value : -1);

export class SchiffeGame extends TableGame<SchiffeView> {
  override readonly privateViews = true;
  private stage: Stage = 'placing';
  private size = 10;
  private fleets = new Map<string, Fleet>();
  private lastShot: LastShot | null = null;
  private seq = 0;
  private match = 0;

  constructor(random?: Random) {
    super({ minSeats: 2, maxSeats: 2 }, random, [
      {
        id: 'feld',
        label: 'Feld',
        options: [
          { value: 10, label: '10 × 10' },
          { value: 8, label: '8 × 8' },
        ],
        default: 10,
      },
    ]);
  }

  protected onStart(): void {
    this.size = this.settings.feld;
    this.match++;
    this.stage = 'placing';
    this.lastShot = null;
    this.fleets = new Map(
      this.seats.map((seat) => [
        seat.id,
        // Alle starten mit einer zufälligen Aufstellung; der Computer ist damit sofort fertig.
        { ships: randomFleet(this.size, FLEETS[this.size], this.random), shots: new Array<Shot>(this.size ** 2).fill(0), ready: seat.bot },
      ]),
    );
  }

  protected onRestart(): void {
    this.fleets.clear();
    this.lastShot = null;
    this.stage = 'placing';
  }

  /** Beim Aufstellen geht es zurück in die Einrichtung, in der Schlacht zählt der Zwischenstand. */
  protected override onEnd(): ActionResult {
    if (this.stage === 'placing') {
      this.phase = 'setup';
      this.onRestart();
    } else {
      this.phase = 'finished';
    }
    return null;
  }

  override currentSeat(): Seat | undefined {
    return this.phase === 'playing' && this.stage === 'battle' ? this.seats[this.current] : undefined;
  }

  /** Beim Aufstellen handeln beide gleichzeitig – der Zug nennt seinen Platz. */
  protected override actingSeat(payload: Record<string, unknown>): Seat | undefined {
    if (this.phase === 'playing' && this.stage === 'placing') return this.seats.find((s) => s.id === payload.seatId);
    return this.currentSeat();
  }

  /**
   * Anders als sonst darf hier niemand für ein Gerät einspringen, das gerade weg ist: Der Gegner
   * würde sonst auf seine eigenen Schiffe schießen. Hängt das Spiel, beendet es die Spielleitung.
   */
  override canControl(clientId: string, _connected: ReadonlySet<string>, payload: Record<string, unknown> = {}): boolean {
    const seat = this.actingSeat(payload);
    return !!seat && !seat.bot && seat.ownerId === clientId;
  }

  /** Die Aufstellung eines Platzes – für Tests. */
  fleetOf(seatId: string): readonly Ship[] {
    return this.fleets.get(seatId)?.ships ?? [];
  }

  move(type: unknown, payload: Record<string, unknown>): ActionResult {
    if (this.phase !== 'playing') return 'Das Spiel läuft nicht.';
    if (this.stage === 'battle') {
      if (type !== 'fire') return 'Diesen Zug gibt es nicht.';
      return this.fire(whole(payload.x), whole(payload.y));
    }
    const seat = this.actingSeat(payload);
    const fleet = seat && this.fleets.get(seat.id);
    if (!fleet) return 'Diesen Platz gibt es nicht.';
    if (type === 'ready') {
      if (fleet.ready) return 'Du bist schon bereit.';
      // Der Client stellt lokal auf und reicht die ganze Aufstellung erst mit „Bereit“ ein – geprüft
      // wird hier. Ohne Aufstellung gilt die, die der Server schon kennt (ausgeloste Flotte).
      if (payload.ships !== undefined) {
        const ships = this.checkFleet(payload.ships);
        if (typeof ships === 'string') return ships;
        fleet.ships = ships;
      }
      fleet.ready = true;
      if ([...this.fleets.values()].every((f) => f.ready)) {
        this.stage = 'battle';
        this.current = 0;
      }
      return null;
    }
    if (type === 'unready') {
      fleet.ready = false;
      return null;
    }
    if (fleet.ready) return 'Du bist schon bereit – zum Ändern erst „Ändern“ wählen.';
    if (type === 'shuffle') {
      fleet.ships = randomFleet(this.size, FLEETS[this.size], this.random);
      return null;
    }
    return 'Diesen Zug gibt es nicht.';
  }

  /**
   * Prüft eine eingereichte Aufstellung vollständig: genau die Schiffe dieser Feldgröße (in der
   * Reihenfolge der Flotte), alle im Feld, keines berührt ein anderes. Liefert saubere Kopien oder
   * die Fehlermeldung – übernommen wird nur, was hier durchgeht.
   */
  private checkFleet(input: unknown): Ship[] | string {
    const sizes = FLEETS[this.size];
    const broken = 'Diese Aufstellung passt nicht zur Flotte.';
    if (!Array.isArray(input) || input.length !== sizes.length) return broken;
    const ships: Ship[] = [];
    for (const [i, raw] of input.entries()) {
      if (typeof raw !== 'object' || raw === null) return broken;
      const { size, x, y, vertical } = raw as Record<string, unknown>;
      if (size !== sizes[i] || typeof vertical !== 'boolean') return broken;
      const ship: Ship = { size: sizes[i], x: whole(x), y: whole(y), vertical };
      if (!fits(ship, [], this.size)) return 'Ein Schiff ragt über den Rand.';
      ships.push(ship);
    }
    if (ships.some((ship, i) => !fits(ship, ships.filter((_, j) => j !== i), this.size))) return 'Schiffe dürfen sich nicht berühren.';
    return ships;
  }

  private opponent(): Seat {
    return this.seats[(this.current + 1) % this.seats.length];
  }

  private fire(x: number, y: number): ActionResult {
    if (x < 0 || y < 0 || x >= this.size || y >= this.size) return 'Dieses Feld gibt es nicht.';
    const shooter = this.seats[this.current];
    const target = this.opponent();
    const fleet = this.fleets.get(target.id)!;
    const index = y * this.size + x;
    if (fleet.shots[index] !== 0) return 'Auf dieses Feld wurde schon geschossen.';
    const ship = fleet.ships.find((s) => cellsOf(s).some(([cx, cy]) => cx === x && cy === y));
    let result: LastShot['result'] = 'miss';
    if (!ship) {
      fleet.shots[index] = 1;
      this.nextTurn();
    } else {
      fleet.shots[index] = 2;
      result = 'hit';
      if (this.sunk(fleet, ship)) {
        result = 'sunk';
        // Rund um ein versenktes Schiff kann nichts mehr liegen
        for (let cy = ship.y - 1; cy <= ship.y + (ship.vertical ? ship.size : 1); cy++) {
          for (let cx = ship.x - 1; cx <= ship.x + (ship.vertical ? 1 : ship.size); cx++) {
            if (cx < 0 || cy < 0 || cx >= this.size || cy >= this.size) continue;
            if (fleet.shots[cy * this.size + cx] === 0) fleet.shots[cy * this.size + cx] = 3;
          }
        }
        if (fleet.ships.every((s) => this.sunk(fleet, s))) this.phase = 'finished';
      }
    }
    this.lastShot = { seq: ++this.seq, by: shooter.id, at: target.id, x, y, result, size: result === 'sunk' ? ship!.size : null };
    return null;
  }

  private sunk(fleet: Fleet, ship: Ship): boolean {
    return cellsOf(ship).every(([x, y]) => fleet.shots[y * this.size + x] === 2);
  }

  override isBotTurn(): boolean {
    return this.currentSeat()?.bot === true;
  }

  /**
   * Der Computer kennt nur, was auch ein Mensch sähe: die bisherigen Schüsse. Hat er ein Schiff
   * angeschossen, setzt er daneben nach (bei zwei Treffern in deren Linie), sonst sucht er im
   * Schachbrettmuster – jedes Schiff ist mindestens zwei Felder lang.
   */
  botStep(): ActionResult {
    if (!this.isBotTurn()) return 'Der Computer ist nicht dran.';
    const fleet = this.fleets.get(this.opponent().id)!;
    const n = this.size;
    const shot = (x: number, y: number): Shot | -1 => (x < 0 || y < 0 || x >= n || y >= n ? -1 : fleet.shots[y * n + x]);
    const sunkCells = new Set(
      fleet.ships.filter((s) => this.sunk(fleet, s)).flatMap((s) => cellsOf(s).map(([x, y]) => y * n + x)),
    );
    const open: [number, number][] = [];
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) if (shot(x, y) === 2 && !sunkCells.has(y * n + x)) open.push([x, y]);
    }
    let candidates: [number, number][] = [];
    for (const [x, y] of open) {
      const inRow = shot(x - 1, y) === 2 || shot(x + 1, y) === 2;
      const inColumn = shot(x, y - 1) === 2 || shot(x, y + 1) === 2;
      const steps: [number, number][] = inRow ? [[1, 0], [-1, 0]] : inColumn ? [[0, 1], [0, -1]] : [[1, 0], [-1, 0], [0, 1], [0, -1]];
      for (const [dx, dy] of steps) if (shot(x + dx, y + dy) === 0) candidates.push([x + dx, y + dy]);
    }
    if (!candidates.length) {
      const free: [number, number][] = [];
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (shot(x, y) === 0) free.push([x, y]);
      const pattern = free.filter(([x, y]) => (x + y) % 2 === 0);
      candidates = pattern.length ? pattern : free;
    }
    const [x, y] = candidates[this.random(0, candidates.length)];
    return this.fire(x, y);
  }

  protected gameView(_connected: ReadonlySet<string>, viewerId?: string): SchiffeView {
    const over = this.phase === 'finished';
    const hits = (seatId: string) => this.fleets.get(seatId)?.shots.filter((s) => s === 2).length ?? 0;
    return {
      match: this.match,
      stage: this.phase === 'setup' ? null : this.stage,
      size: this.phase === 'setup' ? this.settings.feld : this.size,
      fleet: FLEETS[this.phase === 'setup' ? this.settings.feld : this.size],
      boards: Object.fromEntries(
        this.seats.flatMap((seat) => {
          const fleet = this.fleets.get(seat.id);
          if (!fleet) return [];
          const own = !seat.bot && seat.ownerId === viewerId;
          const board: BoardView = {
            ready: fleet.ready,
            shots: fleet.shots.join(''),
            ships: over || own ? fleet.ships : null,
            sunk: fleet.ships.filter((s) => this.sunk(fleet, s)),
            afloat: fleet.ships.filter((s) => !this.sunk(fleet, s)).map((s) => s.size),
          };
          return [[seat.id, board]];
        }),
      ),
      lastShot: this.lastShot,
      // Gewertet werden die Treffer beim Gegner
      ranking: over
        ? this.seats
            .map((seat, i) => ({ seatId: seat.id, total: hits(this.seats[1 - i].id) }))
            .sort((a, b) => b.total - a.total)
        : [],
    };
  }
}
