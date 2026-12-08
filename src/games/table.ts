// Gemeinsamer Kern für alle rundenbasierten Spiele der Sammlung:
// Plätze (Menschen und Computer), Einrichtung, Reihenfolge, wer dran ist, wer ziehen darf.
// Ein konkretes Spiel erbt davon und liefert nur seine Regeln, Züge und den Computer-Spieler.

import { randomInt } from 'node:crypto';

export type Phase = 'setup' | 'playing' | 'finished';
/** Ergebnis einer Aktion: null bei Erfolg, sonst eine Fehlermeldung für den Spieler. */
export type ActionResult = string | null;
/** Liefert eine ganze Zahl in [min, max) – austauschbar für Tests. */
export type Random = (min: number, max: number) => number;

export interface Seat {
  id: string;
  name: string;
  /** Gerät, dem der Platz gehört (bei Computer-Spielern das Gerät, das ihn hinzugefügt hat). */
  ownerId: string;
  bot: boolean;
  /** Feste Farbe (Index in der Farbpalette des Clients); bleibt beim Auslosen erhalten. */
  color: number;
}

export interface SeatLimits {
  minSeats: number;
  maxSeats: number;
}

const BOT_NAMES = ['Robbi', 'Chip', 'Pixel', 'Nova', 'Bitty', 'Ziffer'];

let seatCounter = 0;

export abstract class TableGame<View extends object = object> {
  phase: Phase = 'setup';
  seats: Seat[] = [];
  protected current = 0;

  constructor(
    readonly limits: SeatLimits,
    protected readonly random: Random = randomInt,
  ) {}

  // ---- Einrichtung ---------------------------------------------------------------------------

  addSeat(ownerId: string, name: string, bot = false): ActionResult {
    if (this.phase !== 'setup') return 'Das Spiel läuft bereits.';
    if (this.seats.length >= this.limits.maxSeats) {
      return `Es können höchstens ${this.limits.maxSeats} Personen mitspielen.`;
    }
    if (this.nameTaken(name)) return `„${name}“ spielt schon mit – bitte einen anderen Namen wählen.`;
    this.seats.push({ id: `s${++seatCounter}`, name, ownerId, bot, color: this.freeColor() });
    return null;
  }

  /** Fügt einen Computer-Spieler mit freiem Namen hinzu. */
  addBot(ownerId: string): ActionResult {
    const name = BOT_NAMES.find((n) => !this.nameTaken(n)) ?? `Computer ${this.seats.length + 1}`;
    return this.addSeat(ownerId, name, true);
  }

  removeSeat(seatId: string): ActionResult {
    if (this.phase !== 'setup') return 'Während des Spiels kann niemand entfernt werden.';
    this.seats = this.seats.filter((s) => s.id !== seatId);
    return null;
  }

  renameSeat(seatId: string, name: string): ActionResult {
    const seat = this.seats.find((s) => s.id === seatId);
    if (!seat) return 'Diesen Platz gibt es nicht.';
    if (this.nameTaken(name, seatId)) return `„${name}“ spielt schon mit.`;
    seat.name = name;
    return null;
  }

  /** Entfernt in der Einrichtung alle Plätze eines Geräts (z. B. wenn es den Raum verlässt). */
  removeSeatsOf(ownerId: string): void {
    if (this.phase === 'setup') this.seats = this.seats.filter((s) => s.ownerId !== ownerId);
  }

  hasHumanSeatOf(ownerId: string): boolean {
    return this.seats.some((s) => s.ownerId === ownerId && !s.bot);
  }

  shuffleSeats(): ActionResult {
    if (this.phase !== 'setup') return 'Das Spiel läuft bereits.';
    for (let i = this.seats.length - 1; i > 0; i--) {
      const j = this.random(0, i + 1);
      [this.seats[i], this.seats[j]] = [this.seats[j], this.seats[i]];
    }
    return null;
  }

  start(): ActionResult {
    if (this.phase !== 'setup') return 'Das Spiel läuft bereits.';
    if (this.seats.length < this.limits.minSeats) {
      return this.limits.minSeats === 1
        ? 'Füge mindestens eine Person hinzu.'
        : `Es müssen mindestens ${this.limits.minSeats} mitspielen.`;
    }
    if (!this.seats.some((s) => !s.bot)) return 'Mindestens ein Mensch muss mitspielen.';
    this.current = 0;
    this.phase = 'playing';
    this.onStart();
    return null;
  }

  /** Zurück zur Einrichtung mit denselben Plätzen – für eine neue Runde. */
  restart(): ActionResult {
    if (this.phase === 'playing') return 'Das Spiel läuft noch.';
    this.phase = 'setup';
    this.onRestart();
    return null;
  }

  // ---- Züge ----------------------------------------------------------------------------------

  currentSeat(): Seat | undefined {
    return this.phase === 'playing' ? this.seats[this.current] : undefined;
  }

  isBotTurn(): boolean {
    return this.currentSeat()?.bot === true;
  }

  /**
   * Darf dieses Gerät gerade ziehen? Der Platz gehört dem Gerät – oder dessen Besitzer ist nicht
   * mehr verbunden, dann darf jemand anderes für ihn weiterspielen, damit das Spiel nicht hängt.
   * Computer-Spieler zieht nur der Server.
   */
  canControl(clientId: string, connected: ReadonlySet<string>): boolean {
    const seat = this.currentSeat();
    if (!seat || seat.bot) return false;
    return seat.ownerId === clientId || !connected.has(seat.ownerId);
  }

  /** Ein Spielzug der Person, die dran ist (Rechte prüft der Aufrufer mit canControl). */
  abstract move(type: unknown, payload: Record<string, unknown>): ActionResult;

  /** Ein Schritt des Computer-Spielers, der gerade dran ist. */
  abstract botStep(): ActionResult;

  /** Spielspezifischer Teil der Ansicht für die Clients. */
  protected abstract gameView(connected: ReadonlySet<string>): View;

  protected abstract onStart(): void;
  protected abstract onRestart(): void;

  /** Nächste Person ist dran. */
  protected nextTurn(): void {
    this.current = (this.current + 1) % this.seats.length;
  }

  view(connected: ReadonlySet<string>) {
    return {
      phase: this.phase,
      minSeats: this.limits.minSeats,
      maxSeats: this.limits.maxSeats,
      currentSeatId: this.currentSeat()?.id ?? null,
      seats: this.seats.map((s) => ({
        id: s.id,
        name: s.name,
        ownerId: s.ownerId,
        bot: s.bot,
        color: s.color,
        ownerConnected: s.bot || connected.has(s.ownerId),
      })),
      ...this.gameView(connected),
    };
  }

  /** Kleinste Farbe, die noch niemand hat. */
  private freeColor(): number {
    const used = new Set(this.seats.map((s) => s.color));
    let color = 0;
    while (used.has(color)) color++;
    return color;
  }

  private nameTaken(name: string, exceptSeatId?: string): boolean {
    return this.seats.some((s) => s.id !== exceptSeatId && s.name.toLowerCase() === name.toLowerCase());
  }
}
