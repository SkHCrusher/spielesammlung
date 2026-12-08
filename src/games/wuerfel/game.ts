// Spielablauf von „Würfelglück“: fünf Würfel, drei Würfe, 13 Felder.
// Plätze, Reihenfolge und Rechte kommen aus dem gemeinsamen Kern (TableGame).

import { TableGame, type ActionResult, type Random } from '../table.js';
import { decide } from './bot.js';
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

export interface LastAction {
  seq: number;
  seatId: string;
  category: Category;
  points: number;
  joker: boolean;
}

/** Ein Zug im Würfelverlauf: alle Würfe (welche Würfel dabei gehalten waren) und das Ergebnis. */
export interface HistoryTurn {
  seatId: string;
  round: number;
  rolls: { dice: number[]; kept: boolean[] }[];
  result: { category: Category; points: number; joker: boolean } | null;
}

export interface WuerfelView {
  sheets: Record<string, { sheet: Sheet; totals: ReturnType<typeof totals> }>;
  turn: {
    seatId: string;
    round: number;
    dice: number[];
    held: boolean[];
    rollsUsed: number;
    rollsLeft: number;
    rollSeq: number;
    options: Partial<Record<Category, number>>;
    joker: boolean;
    suggestion: Category | null;
  } | null;
  lastAction: LastAction | null;
  ranking: { seatId: string; total: number }[];
  /** Würfelverlauf, ältester Zug zuerst. */
  history: HistoryTurn[];
}

export class WuerfelGame extends TableGame<WuerfelView> {
  private sheets = new Map<string, Sheet>();
  private dice: number[] = Array(DICE_COUNT).fill(1);
  private held: boolean[] = Array(DICE_COUNT).fill(false);
  private rollsUsed = 0;
  private rollSeq = 0;
  private actionSeq = 0;
  private lastAction: LastAction | null = null;
  private history: HistoryTurn[] = [];

  constructor(random?: Random) {
    super({ minSeats: 1, maxSeats: MAX_SEATS }, random);
  }

  protected onStart(): void {
    this.sheets = new Map(this.seats.map((s) => [s.id, {}]));
    this.lastAction = null;
    this.history = [];
    this.resetTurn();
  }

  protected onRestart(): void {
    this.sheets = new Map();
    this.lastAction = null;
    this.history = [];
  }

  // ---- Züge ----------------------------------------------------------------------------------

  move(type: unknown, payload: Record<string, unknown>): ActionResult {
    switch (type) {
      case 'roll':
        return this.roll();
      case 'hold':
        return this.toggleHold(payload.index);
      case 'score':
        return this.score(payload.category);
      default:
        return 'Unbekannter Spielzug.';
    }
  }

  roll(): ActionResult {
    if (this.phase !== 'playing') return 'Das Spiel läuft nicht.';
    if (this.rollsUsed >= ROLLS_PER_TURN) return 'Keine Würfe mehr – trage jetzt ein Ergebnis ein.';
    if (this.rollsUsed > 0 && this.held.every(Boolean)) return 'Alle Würfel sind gehalten.';
    const kept = this.rollsUsed > 0 ? [...this.held] : Array(DICE_COUNT).fill(false);
    this.dice = this.dice.map((value, i) => (kept[i] ? value : this.random(1, 7)));
    if (this.rollsUsed === 0) {
      const seat = this.currentSeat()!;
      this.history.push({ seatId: seat.id, round: totals(this.sheets.get(seat.id)!).filled + 1, rolls: [], result: null });
    }
    this.history.at(-1)!.rolls.push({ dice: [...this.dice], kept });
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
    this.history.at(-1)!.result = { category, points, joker };
    this.lastAction = { seq: ++this.actionSeq, seatId: seat.id, category, points, joker };
    this.advance();
    return null;
  }

  /**
   * Computer-Spieler: ein sichtbarer Schritt pro Aufruf – würfeln, Würfel halten oder eintragen.
   * So können alle am Tisch mitverfolgen, was der Computer macht.
   */
  botStep(): ActionResult {
    const seat = this.currentSeat();
    if (!seat?.bot) return 'Gerade ist kein Computer dran.';
    if (this.rollsUsed === 0) return this.roll();
    const decision = decide(this.sheets.get(seat.id)!, this.dice, ROLLS_PER_TURN - this.rollsUsed);
    if ('score' in decision) return this.score(decision.score);
    if (decision.hold.some((h, i) => h !== this.held[i])) {
      this.held = [...decision.hold];
      return null;
    }
    return this.roll();
  }

  private advance(): void {
    const allDone = this.seats.every((s) => totals(this.sheets.get(s.id)!).filled === CATEGORIES.length);
    if (allDone) {
      this.phase = 'finished';
      return;
    }
    this.nextTurn();
    this.resetTurn();
  }

  private resetTurn(): void {
    this.held = Array(DICE_COUNT).fill(false);
    this.rollsUsed = 0;
  }

  // ---- Ansicht -------------------------------------------------------------------------------

  protected gameView(_connected: ReadonlySet<string>): WuerfelView {
    const seat = this.currentSeat();
    let options: Partial<Record<Category, number>> = {};
    let joker = false;
    let suggestion: Category | null = null;
    if (seat && this.rollsUsed > 0) {
      const sheet = this.sheets.get(seat.id)!;
      ({ options, joker } = scoreOptions(sheet, this.dice));
      suggestion = suggestCategory(sheet, options);
    }

    const sheets = Object.fromEntries(
      this.seats.map((s) => {
        const sheet = this.sheets.get(s.id) ?? {};
        return [s.id, { sheet, totals: totals(sheet) }];
      }),
    );

    const ranking =
      this.phase === 'finished'
        ? this.seats
            .map((s) => ({ seatId: s.id, total: totals(this.sheets.get(s.id)!).total }))
            .sort((a, b) => b.total - a.total)
        : [];

    return {
      sheets,
      turn: seat
        ? {
            seatId: seat.id,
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
      history: this.history,
    };
  }
}
