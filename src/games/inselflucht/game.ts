// „Inselflucht“: Würfel-Laufspiel für zwei bis vier. Jede Gruppe Gestrandeter (vier Figuren) läuft
// einmal rund um die Insel und über den eigenen Steg aufs Rettungsfloß. Regeln, Würfel und Computer
// laufen hier auf dem Server; der Client zeigt Insel und Figuren und schickt Würfeln und Ziehen.

import { TableGame, type ActionResult, type Random, type Seat } from '../table.js';

/** Felder auf dem Rundweg der Insel. */
export const TRACK = 40;
/** Figuren je Gruppe – und Plätze auf dem Steg. */
export const PIECES = 4;
/** Abstand der Startfelder auf dem Strandweg. */
export const QUARTER = TRACK / 4;
/** Letzte Position: der innerste Platz am Floß. */
export const LAST = TRACK + PIECES - 1;
/** Im Lager (noch nicht auf dem Weg). */
export const CAMP = -1;
/** Würfe, wenn keine Figur ziehen könnte (alle im Lager oder schon ganz vorn am Floß). */
export const TRIES = 3;

/**
 * Position einer Figur aus Sicht ihrer Gruppe: -1 = Lager, 0 = eigenes Startfeld, 1…39 = Schritte
 * auf dem Strandweg, 40…43 = Plätze auf dem eigenen Steg (43 liegt direkt am Floß).
 */
export type Position = number;

/** Feld auf dem Strandweg (0…39, im Uhrzeigersinn), auf dem eine Figur mit `pos` einer Gruppe im Viertel `slot` steht. */
export const trackField = (slot: number, pos: Position): number => (slot * QUARTER + pos) % TRACK;

/** Welche Viertel der Insel belegt sind: zu zweit sitzt man sich gegenüber. */
export const slotsFor = (seats: number): number[] => (seats === 2 ? [0, 2] : Array.from({ length: seats }, (_, i) => i));

export interface Group {
  slot: number;
  pieces: Position[];
}

/** Eine Figur kann ziehen: von `from` nach `to`; `hits` = dort steht eine fremde Figur, die zurück ins Lager muss. */
export interface Option {
  piece: number;
  from: Position;
  to: Position;
  hits: boolean;
}

/** Steht auf dem Zielfeld eine fremde Figur? Liefert Gruppe und Figur. */
function strangerAt(groups: readonly Group[], own: Group, to: Position): { group: number; piece: number } | null {
  if (to < 0 || to >= TRACK) return null;
  const field = trackField(own.slot, to);
  for (let g = 0; g < groups.length; g++) {
    if (groups[g] === own) continue;
    const piece = groups[g].pieces.findIndex((pos) => pos >= 0 && pos < TRACK && trackField(groups[g].slot, pos) === field);
    if (piece >= 0) return { group: g, piece };
  }
  return null;
}

/**
 * Welche Figuren der Gruppe `index` dürfen mit diesem Wurf ziehen?
 *
 * - Mit einer 6 muss eine Figur aus dem Lager aufs Startfeld – solange dort keine eigene steht.
 * - Steht eine eigene Figur auf dem Startfeld und warten noch welche im Lager, muss sie zuerst weiter.
 * - Auf ein Feld mit einer eigenen Figur darf niemand; auf dem Steg wird nicht übersprungen.
 * - Aufs Floß geht es nur mit passender Augenzahl.
 * - `mustHit` (Schlagzwang): Kann jemand eine fremde Figur schlagen, muss geschlagen werden.
 */
export function options(groups: readonly Group[], index: number, die: number, mustHit = false): Option[] {
  const own = groups[index];
  const taken = (to: Position) => own.pieces.includes(to);
  const waiting = own.pieces.some((pos) => pos === CAMP);
  const enter = (piece: number): Option => ({ piece, from: CAMP, to: 0, hits: strangerAt(groups, own, 0) !== null });

  if (die === 6 && waiting && !taken(0)) return [enter(own.pieces.indexOf(CAMP))];

  const moves: Option[] = [];
  own.pieces.forEach((from, piece) => {
    if (from === CAMP) return;
    const to = from + die;
    if (to > LAST || taken(to)) return;
    // Auf dem Steg stehen die Figuren hintereinander – vorbei kommt keine
    for (let step = Math.max(from + 1, TRACK); step < to; step++) if (taken(step)) return;
    moves.push({ piece, from, to, hits: strangerAt(groups, own, to) !== null });
  });

  // Das Startfeld muss frei werden, solange noch Figuren im Lager warten
  const blocker = moves.filter((move) => move.from === 0);
  if (waiting && blocker.length) return blocker;
  const hits = moves.filter((move) => move.hits);
  return mustHit && hits.length ? hits : moves;
}

/** Könnte die Gruppe mit irgendeiner Augenzahl unter 6 ziehen? Wenn nicht, hat sie drei Würfe. */
export function stuck(groups: readonly Group[], index: number): boolean {
  for (let die = 1; die < 6; die++) if (options(groups, index, die).length) return false;
  return true;
}

export const isHome = (group: Group): boolean => group.pieces.every((pos) => pos >= TRACK);

/** Fortschritt einer Gruppe für die Rangliste: Schritte aller Figuren (Lager = 0). */
export const progress = (group: Group): number => group.pieces.reduce((sum, pos) => sum + pos + 1, 0);

export interface LastRoll {
  seq: number;
  seatId: string;
  value: number;
  /** Konnte mit dem Wurf gezogen werden? */
  playable: boolean;
}

export interface LastMove {
  seq: number;
  seatId: string;
  piece: number;
  from: Position;
  to: Position;
  /** Geschlagene Figur (zurück ins Lager) – oder null. */
  hit: { seatId: string; piece: number; from: Position } | null;
}

export interface InselfluchtView {
  /** Zählt die Partien in diesem Raum – daran erkennt der Client eine neue Partie. */
  match: number;
  /** `roll`: wer dran ist, würfelt; `move`: eine Figur wählen. */
  stage: 'roll' | 'move' | null;
  die: number | null;
  /** Würfe, die in diesem Zug noch bleiben (nur wenn nichts ziehen könnte: bis zu drei). */
  triesLeft: number;
  groups: Record<string, Group>;
  /** Figuren, die jetzt ziehen dürfen (Stufe `move`). */
  options: Option[];
  lastRoll: LastRoll | null;
  lastMove: LastMove | null;
  mustHit: boolean;
  /**
   * Rangliste am Ende. `total` ist die Zahl für die gemeinsame Siegerehrung: Figuren am Floß × 1000 + gelaufene
   * Felder – so gibt es nur dann geteilte Plätze, wenn wirklich beides gleich ist.
   */
  ranking: { seatId: string; total: number; home: number; progress: number }[];
}

export class InselfluchtGame extends TableGame<InselfluchtView> {
  private match = 0;
  private groups = new Map<string, Group>();
  private stage: 'roll' | 'move' = 'roll';
  private die: number | null = null;
  private triesLeft = 1;
  private mustHit = false;
  private seq = 0;
  private lastRoll: LastRoll | null = null;
  private lastMove: LastMove | null = null;

  constructor(random?: Random) {
    super({ minSeats: 2, maxSeats: 4 }, random, [
      {
        id: 'schlagzwang',
        label: 'Schlagzwang',
        options: [
          { value: 0, label: 'Aus' },
          { value: 1, label: 'An' },
        ],
        default: 0,
      },
    ]);
  }

  protected onStart(): void {
    this.match++;
    this.mustHit = this.settings.schlagzwang === 1;
    const slots = slotsFor(this.seats.length);
    this.groups = new Map(this.seats.map((seat, i) => [seat.id, { slot: slots[i], pieces: Array<Position>(PIECES).fill(CAMP) }]));
    this.lastRoll = null;
    this.lastMove = null;
    this.beginTurn();
  }

  protected onRestart(): void {
    this.groups = new Map();
    this.lastRoll = null;
    this.lastMove = null;
    this.die = null;
    this.stage = 'roll';
  }

  /** Vorzeitig beenden: Es zählt, wer am weitesten ist. */
  protected override onEnd(): ActionResult {
    this.phase = 'finished';
    return null;
  }

  /** Tests: Figuren einer Gruppe hinstellen (Positionen aus Sicht der Gruppe). */
  place(seatId: string, pieces: Position[]): void {
    this.groups.get(seatId)!.pieces = [...pieces];
    if (this.seats[this.current]?.id === seatId && this.stage === 'roll') this.triesLeft = this.tries();
  }

  private list(): Group[] {
    return this.seats.map((seat) => this.groups.get(seat.id)!);
  }

  private tries(): number {
    return stuck(this.list(), this.current) ? TRIES : 1;
  }

  private beginTurn(): void {
    this.stage = 'roll';
    this.die = null;
    this.triesLeft = this.tries();
  }

  private pass(): void {
    this.nextTurn();
    this.beginTurn();
  }

  move(type: unknown, payload: Record<string, unknown>): ActionResult {
    if (this.phase !== 'playing') return 'Das Spiel läuft nicht.';
    switch (type) {
      case 'roll':
        return this.roll();
      case 'step':
        return this.step(payload.piece);
      default:
        return 'Unbekannter Spielzug.';
    }
  }

  private roll(): ActionResult {
    if (this.stage !== 'roll') return 'Erst eine Figur ziehen.';
    const seat = this.seats[this.current];
    const value = this.random(1, 7);
    const playable = options(this.list(), this.current, value, this.mustHit).length > 0;
    this.lastRoll = { seq: ++this.seq, seatId: seat.id, value, playable };
    this.triesLeft--;
    if (playable) {
      this.die = value;
      this.stage = 'move';
    } else if (value === 6) {
      // Eine 6 ohne Zugmöglichkeit: trotzdem noch einmal würfeln
      this.triesLeft = this.tries();
    } else if (this.triesLeft <= 0) {
      this.pass();
    }
    return null;
  }

  private step(piece: unknown): ActionResult {
    if (this.stage !== 'move' || this.die === null) return 'Erst würfeln.';
    const seat = this.seats[this.current];
    const groups = this.list();
    const option = options(groups, this.current, this.die, this.mustHit).find((o) => o.piece === piece);
    if (!option) return 'Diese Figur kann jetzt nicht ziehen.';
    const own = groups[this.current];
    const victim = strangerAt(groups, own, option.to);
    let hit: LastMove['hit'] = null;
    if (victim) {
      const other = groups[victim.group];
      hit = { seatId: this.seats[victim.group].id, piece: victim.piece, from: other.pieces[victim.piece] };
      other.pieces[victim.piece] = CAMP;
    }
    own.pieces[option.piece] = option.to;
    this.lastMove = { seq: ++this.seq, seatId: seat.id, piece: option.piece, from: option.from, to: option.to, hit };
    if (isHome(own)) {
      this.phase = 'finished';
      return null;
    }
    // Nach einer 6 ist dieselbe Gruppe noch einmal dran
    if (this.die === 6) this.beginTurn();
    else this.pass();
    return null;
  }

  /** Nach einem Wurf oder Zug kurz warten, bis der Client ihn gezeigt hat. */
  override botPauseMs(): number {
    return this.stage === 'move' ? 300 : 700;
  }

  botStep(): ActionResult {
    const seat = this.currentSeat();
    if (!seat?.bot) return 'Der Computer ist nicht dran.';
    if (this.stage === 'roll') return this.roll();
    const groups = this.list();
    return this.step(botChoice(groups, this.current, options(groups, this.current, this.die!, this.mustHit)).piece);
  }

  protected gameView(): InselfluchtView {
    const running = this.phase === 'playing';
    const groups = this.list();
    return {
      match: this.match,
      stage: running ? this.stage : null,
      die: running ? this.die : null,
      triesLeft: running ? this.triesLeft : 0,
      groups: Object.fromEntries(this.seats.flatMap((seat) => {
        const group = this.groups.get(seat.id);
        return group ? [[seat.id, { slot: group.slot, pieces: [...group.pieces] }]] : [];
      })),
      options: running && this.stage === 'move' ? options(groups, this.current, this.die!, this.mustHit) : [],
      lastRoll: this.lastRoll,
      lastMove: this.lastMove,
      mustHit: this.phase === 'setup' ? this.settings.schlagzwang === 1 : this.mustHit,
      ranking: this.phase === 'finished'
        ? this.seats
          .map((seat: Seat) => {
            const group = this.groups.get(seat.id)!;
            const home = group.pieces.filter((pos) => pos >= TRACK).length;
            return { seatId: seat.id, total: home * 1000 + progress(group), home, progress: progress(group) };
          })
          .sort((x, y) => y.home - x.home || y.progress - x.progress)
        : [],
    };
  }
}

/**
 * Zug des Computers: schlagen, wenn es geht; sonst aufs Floß bzw. den Steg, eine bedrohte Figur in
 * Sicherheit bringen oder die vorderste Figur weiterziehen – und möglichst nicht direkt vor eine
 * fremde Figur laufen.
 */
export function botChoice(groups: readonly Group[], index: number, choices: readonly Option[]): Option {
  const own = groups[index];
  /** Kann eine fremde Figur das Feld `pos` (aus Sicht der eigenen Gruppe) mit einem Wurf erreichen? */
  const threatened = (pos: Position): boolean => {
    if (pos < 0 || pos >= TRACK) return false;
    const field = trackField(own.slot, pos);
    return groups.some((group) => group !== own && group.pieces.some((p) => {
      if (p < 0 || p >= TRACK) return false;
      const gap = (field - trackField(group.slot, p) + TRACK) % TRACK;
      return gap >= 1 && gap <= 6 && p + gap < TRACK;
    }));
  };
  const score = (o: Option): number => {
    let value = o.to;
    if (o.hits) value += 60;
    if (o.from === CAMP) value += 30;
    if (o.to >= TRACK && o.from < TRACK) value += 40;
    if (threatened(o.from)) value += 25;
    if (threatened(o.to)) value -= 20;
    return value;
  };
  return [...choices].sort((x, y) => score(y) - score(x))[0];
}
