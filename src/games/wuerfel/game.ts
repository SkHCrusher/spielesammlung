// Spielablauf von „Würfelglück“. Mehrere Spieler können an einem Gerät sitzen:
// Jeder Platz (Seat) gehört dem Gerät (clientId), das ihn angelegt hat.

import { randomInt } from 'node:crypto';
import {
  CATEGORIES,
  isCategory,
  scoreOptions,
  suggestCategory,
  totals,
  type Category,
  type Sheet,
} from './scoring.js';

export const MAX_SEATS = 6;
export const ROLLS_PER_TURN = 3;
const DICE_COUNT = 5;

export interface Seat {
  id: string;
  name: string;
  ownerId: string;
}

type Phase = 'setup' | 'playing' | 'finished';

export interface LastAction {
  seq: number;
  seatId: string;
  category: Category;
  points: number;
  joker: boolean;
}

/** Ergebnis einer Aktion: null bei Erfolg, sonst eine Fehlermeldung für den Spieler. */
export type ActionResult = string | null;

let seatCounter = 0;

export class WuerfelGame {
  phase: Phase = 'setup';
  seats: Seat[] = [];
  private sheets = new Map<string, Sheet>();
  private current = 0;
  private dice: number[] = Array(DICE_COUNT).fill(1);
  private held: boolean[] = Array(DICE_COUNT).fill(false);
  private rollsUsed = 0;
  private rollSeq = 0;
  private actionSeq = 0;
  private lastAction: LastAction | null = null;

  /** @param random liefert eine ganze Zahl in [min, max) – austauschbar für Tests. */
  constructor(private readonly random: (min: number, max: number) => number = randomInt) {}

  // ---- Einrichtung ---------------------------------------------------------------------------

  addSeat(ownerId: string, name: string): ActionResult {
    if (this.phase !== 'setup') return 'Das Spiel läuft bereits.';
    if (this.seats.length >= MAX_SEATS) return `Es können höchstens ${MAX_SEATS} Personen mitspielen.`;
    if (this.seats.some((s) => s.name.toLowerCase() === name.toLowerCase())) {
      return `„${name}“ spielt schon mit – bitte einen anderen Namen wählen.`;
    }
    this.seats.push({ id: `s${++seatCounter}`, name, ownerId });
    return null;
  }

  removeSeat(seatId: string): ActionResult {
    if (this.phase !== 'setup') return 'Während des Spiels kann niemand entfernt werden.';
    this.seats = this.seats.filter((s) => s.id !== seatId);
    return null;
  }

  renameSeat(seatId: string, name: string): ActionResult {
    const seat = this.seats.find((s) => s.id === seatId);
    if (!seat) return 'Diesen Platz gibt es nicht.';
    if (this.seats.some((s) => s.id !== seatId && s.name.toLowerCase() === name.toLowerCase())) {
      return `„${name}“ spielt schon mit.`;
    }
    seat.name = name;
    return null;
  }

  removeSeatsOf(ownerId: string): void {
    if (this.phase === 'setup') this.seats = this.seats.filter((s) => s.ownerId !== ownerId);
  }

  hasSeatOf(ownerId: string): boolean {
    return this.seats.some((s) => s.ownerId === ownerId);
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
    if (this.seats.length === 0) return 'Füge mindestens eine Person hinzu.';
    this.sheets = new Map(this.seats.map((s) => [s.id, {}]));
    this.current = 0;
    this.lastAction = null;
    this.phase = 'playing';
    this.resetTurn();
    return null;
  }

  /** Zurück zur Einrichtung, gleiche Personen – für eine neue Runde. */
  restart(): ActionResult {
    if (this.phase === 'playing') return 'Das Spiel läuft noch.';
    this.phase = 'setup';
    this.sheets = new Map();
    this.lastAction = null;
    return null;
  }

  // ---- Spielzüge -----------------------------------------------------------------------------

  /**
   * Darf dieses Gerät gerade würfeln? Der Platz gehört dem Gerät – oder dessen Besitzer ist
   * nicht mehr verbunden, dann darf jemand anderes für ihn weiterspielen, damit das Spiel nicht hängt.
   */
  canControl(clientId: string, connected: ReadonlySet<string>): boolean {
    const seat = this.currentSeat();
    if (this.phase !== 'playing' || !seat) return false;
    return seat.ownerId === clientId || !connected.has(seat.ownerId);
  }

  roll(): ActionResult {
    if (this.phase !== 'playing') return 'Das Spiel läuft nicht.';
    if (this.rollsUsed >= ROLLS_PER_TURN) return 'Keine Würfe mehr – trage jetzt ein Ergebnis ein.';
    if (this.rollsUsed > 0 && this.held.every(Boolean)) return 'Alle Würfel sind gehalten.';
    this.dice = this.dice.map((value, i) => (this.held[i] ? value : this.random(1, 7)));
    this.rollsUsed++;
    this.rollSeq++;
    return null;
  }

  toggleHold(index: unknown): ActionResult {
    if (this.phase !== 'playing') return 'Das Spiel läuft nicht.';
    if (!Number.isInteger(index) || (index as number) < 0 || (index as number) >= DICE_COUNT) {
      return 'Ungültiger Würfel.';
    }
    if (this.rollsUsed === 0) return 'Erst würfeln, dann halten.';
    if (this.rollsUsed >= ROLLS_PER_TURN) return 'Keine Würfe mehr übrig.';
    this.held[index as number] = !this.held[index as number];
    return null;
  }

  score(category: unknown): ActionResult {
    if (this.phase !== 'playing') return 'Das Spiel läuft nicht.';
    if (!isCategory(category)) return 'Unbekanntes Feld.';
    if (this.rollsUsed === 0) return 'Erst würfeln, dann eintragen.';
    const seat = this.currentSeat()!;
    const sheet = this.sheets.get(seat.id)!;
    const { options, joker } = scoreOptions(sheet, this.dice);
    const points = options[category];
    if (points === undefined) {
      return sheet[category] !== undefined
        ? 'Dieses Feld ist schon belegt.'
        : 'Bei einem weiteren Fünferpasch musst du zuerst das passende obere Feld nehmen.';
    }
    sheet[category] = points;
    this.lastAction = { seq: ++this.actionSeq, seatId: seat.id, category, points, joker };
    this.advance();
    return null;
  }

  private advance(): void {
    const allDone = this.seats.every((s) => totals(this.sheets.get(s.id)!).filled === CATEGORIES.length);
    if (allDone) {
      this.phase = 'finished';
      return;
    }
    this.current = (this.current + 1) % this.seats.length;
    this.resetTurn();
  }

  private resetTurn(): void {
    this.held = Array(DICE_COUNT).fill(false);
    this.rollsUsed = 0;
  }

  private currentSeat(): Seat | undefined {
    return this.seats[this.current];
  }

  // ---- Ansicht für die Clients ---------------------------------------------------------------

  view(connected: ReadonlySet<string>) {
    const seat = this.phase === 'playing' ? this.currentSeat() : undefined;
    let options: Partial<Record<Category, number>> = {};
    let joker = false;
    let suggestion: Category | null = null;
    if (seat && this.rollsUsed > 0) {
      const sheet = this.sheets.get(seat.id)!;
      ({ options, joker } = scoreOptions(sheet, this.dice));
      suggestion = suggestCategory(sheet, options);
    }

    const ranking =
      this.phase === 'finished'
        ? this.seats
            .map((s) => ({ seatId: s.id, total: totals(this.sheets.get(s.id)!).total }))
            .sort((a, b) => b.total - a.total)
        : [];

    return {
      type: 'wuerfel' as const,
      phase: this.phase,
      maxSeats: MAX_SEATS,
      seats: this.seats.map((s) => ({
        id: s.id,
        name: s.name,
        ownerId: s.ownerId,
        ownerConnected: connected.has(s.ownerId),
        sheet: this.sheets.get(s.id) ?? {},
        totals: totals(this.sheets.get(s.id) ?? {}),
      })),
      turn: seat
        ? {
            seatId: seat.id,
            ownerId: seat.ownerId,
            ownerConnected: connected.has(seat.ownerId),
            round: totals(this.sheets.get(seat.id)!).filled + 1,
            dice: this.dice,
            held: this.held,
            rollsUsed: this.rollsUsed,
            rollsLeft: ROLLS_PER_TURN - this.rollsUsed,
            rollSeq: this.rollSeq,
            options,
            joker,
            suggestion,
          }
        : null,
      lastAction: this.lastAction,
      ranking,
    };
  }
}
