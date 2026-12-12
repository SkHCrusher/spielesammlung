// „Levelsprung“: Leiterspiel im Arcade-Gewand. Alle würfeln sich Level für Level nach oben; Boosts
// tragen hinauf, Glitches werfen zurück, ein Schild fängt einen Glitch ab, ein Blitz-Feld schenkt
// einen Extrawurf. Jede Partie bekommt ein neues, ausgelostes Brett. Regeln, Würfel und Computer
// laufen hier auf dem Server; der Client zeigt Brett und Figuren und schickt nur „würfeln“.

import { TableGame, type ActionResult, type Random } from '../table.js';

/** Brettgrößen: Felder → Felder je Reihe. */
export const SIDES: Readonly<Record<number, number>> = { 36: 6, 64: 8, 100: 10 };

export interface Board {
  /** Zahl der Level; das letzte ist das Ziel. */
  size: number;
  /** Level je Reihe. */
  side: number;
  /** Boosts: [von, nach] – nach oben. */
  boosts: [number, number][];
  /** Glitches: [von, nach] – nach unten. */
  glitches: [number, number][];
  /** Felder, auf denen es einen Schild gibt. */
  shields: number[];
  /** Felder, die einen Extrawurf schenken. */
  extras: number[];
}

/** Reihe eines Levels (0 = unterste). */
export const rowOf = (board: Pick<Board, 'side'>, level: number): number => Math.floor((level - 1) / board.side);

/** Spalte eines Levels (0 = links): Die Reihen laufen abwechselnd nach rechts und nach links. */
export const colOf = (board: Pick<Board, 'side'>, level: number): number => {
  const at = (level - 1) % board.side;
  return rowOf(board, level) % 2 ? board.side - 1 - at : at;
};

/**
 * Lost ein Brett aus. Kein Feld trägt zwei Dinge, Start- und Zielfeld bleiben frei, Boosts und Glitches
 * überbrücken eine bis drei Reihen und
 * höchstens zwei Spalten (so bleibt das Brett lesbar). In der obersten Reihe lauert immer ein Glitch.
 */
export function makeBoard(size: number, random: Random): Board {
  const side = SIDES[size] ?? 8;
  const board: Board = { size, side, boosts: [], glitches: [], shields: [], extras: [] };
  const free = new Set<number>();
  for (let level = 2; level < size; level++) free.add(level);
  /** Zieht ein freies Feld, das die Bedingung erfüllt – oder null. */
  const take = (ok: (level: number) => boolean): number | null => {
    const fits = [...free].filter(ok);
    if (!fits.length) return null;
    const level = fits[random(0, fits.length)];
    free.delete(level);
    return level;
  };
  const rows = size / side;
  const jumps = Math.max(3, Math.round(size / 14));
  /** Ende eines Sprungs: `rows` Reihen entfernt (1–3), höchstens zwei Spalten daneben. */
  const near = (from: number, level: number, rows: number) => rows >= 1 && rows <= 3 && Math.abs(colOf(board, from) - colOf(board, level)) <= 2;
  /** Legt einen Sprung: sucht einen Anfang, zu dem es ein passendes Ende gibt (`up`: Boost, sonst Glitch). */
  const jump = (up: boolean, okStart: (level: number) => boolean): void => {
    const tried = new Set<number>();
    for (;;) {
      const from = take((level) => !tried.has(level) && okStart(level));
      if (from === null) return;
      const to = take((level) => near(from, level, (rowOf(board, level) - rowOf(board, from)) * (up ? 1 : -1)));
      if (to !== null) return void (up ? board.boosts : board.glitches).push([from, to]);
      free.add(from);
      tried.add(from);
    }
  };
  for (let i = 0; i < jumps; i++) {
    // Glitch: beginnt ab der zweiten Reihe; der erste sitzt in der obersten
    jump(false, (level) => (i === 0 ? rowOf(board, level) === rows - 1 : rowOf(board, level) >= 1));
    // Boost: beginnt spätestens in der vorletzten Reihe
    jump(true, (level) => rowOf(board, level) <= rows - 2);
  }
  const bonus = Math.round(size / 30) + 1;
  for (let i = 0; i < bonus; i++) {
    const shield = take(() => true);
    if (shield !== null) board.shields.push(shield);
    const extra = take(() => true);
    if (extra !== null) board.extras.push(extra);
  }
  const byStart = (a: [number, number], b: [number, number]) => a[0] - b[0];
  board.boosts.sort(byStart);
  board.glitches.sort(byStart);
  board.shields.sort((a, b) => a - b);
  board.extras.sort((a, b) => a - b);
  return board;
}

export interface LastMove {
  seq: number;
  seatId: string;
  roll: number;
  from: number;
  /** Wohin die Figur gelaufen ist (vor Boost oder Glitch). Gleich `from`, wenn der Wurf zu hoch war. */
  to: number;
  /** Zu hoch gewürfelt (nur mit „Genau ins Ziel“): Die Figur bleibt stehen. */
  over: boolean;
  /** Boost oder Glitch, der die Figur weiterträgt. */
  jump: { kind: 'boost' | 'glitch'; to: number } | null;
  /** Ein Glitch – aber der Schild hat ihn abgefangen (und ist verbraucht). */
  blocked: boolean;
  /** Schild eingesammelt. */
  shield: boolean;
  /** Dieselbe Person ist noch einmal dran (Sechs oder Blitz-Feld). */
  again: boolean;
}

export interface LevelsprungView {
  /** Zählt die Partien – der Client beginnt bei einer neuen frisch. */
  match: number;
  board: Board | null;
  /** Level je Platz; 0 = noch am Start. */
  positions: Record<string, number>;
  /** Wer gerade einen Schild trägt. */
  shields: Record<string, boolean>;
  /** Muss das Ziel genau getroffen werden? */
  exact: boolean;
  lastMove: LastMove | null;
  ranking: { seatId: string; total: number }[];
}

export class LevelsprungGame extends TableGame<LevelsprungView> {
  private match = 0;
  private board: Board | null = null;
  private positions = new Map<string, number>();
  private shields = new Map<string, boolean>();
  private exact = false;
  private lastMove: LastMove | null = null;
  private seq = 0;

  constructor(random?: Random) {
    super({ minSeats: 2, maxSeats: 6 }, random, [
      {
        id: 'level',
        label: 'Level',
        options: [
          { value: 36, label: '36' },
          { value: 64, label: '64' },
          { value: 100, label: '100' },
        ],
        default: 64,
      },
      {
        id: 'ziel',
        label: 'Ins Ziel',
        options: [
          { value: 0, label: 'Drüber reicht' },
          { value: 1, label: 'Genau treffen' },
        ],
        default: 0,
      },
    ]);
  }

  protected onStart(): void {
    this.match++;
    this.seq = 0;
    this.board = makeBoard(this.settings.level, this.random);
    this.exact = this.settings.ziel === 1;
    this.positions = new Map(this.seats.map((seat) => [seat.id, 0]));
    this.shields = new Map(this.seats.map((seat) => [seat.id, false]));
    this.lastMove = null;
  }

  protected onRestart(): void {
    this.board = null;
    this.positions.clear();
    this.shields.clear();
    this.lastMove = null;
  }

  /** Vorzeitig beenden: Es zählt, wer am höchsten steht. */
  protected override onEnd(): ActionResult {
    this.phase = 'finished';
    return null;
  }

  /** Tests: Brett festlegen (fehlende Angaben = leer). */
  setBoard(board: Partial<Board>): void {
    const size = board.size ?? this.board!.size;
    this.board = { size, side: SIDES[size] ?? 8, boosts: [], glitches: [], shields: [], extras: [], ...board };
  }

  /** Tests: Figur hinstellen, optional mit Schild. */
  place(seatId: string, level: number, shield = false): void {
    this.positions.set(seatId, level);
    this.shields.set(seatId, shield);
  }

  move(type: unknown): ActionResult {
    if (this.phase !== 'playing') return 'Das Spiel läuft nicht.';
    if (type !== 'roll') return 'Unbekannter Spielzug.';
    return this.roll();
  }

  private roll(): ActionResult {
    const seat = this.seats[this.current];
    const board = this.board!;
    const value = this.random(1, 7);
    const from = this.positions.get(seat.id)!;
    const over = this.exact && from + value > board.size;
    const to = over ? from : Math.min(board.size, from + value);
    const move: LastMove = { seq: ++this.seq, seatId: seat.id, roll: value, from, to, over, jump: null, blocked: false, shield: false, again: false };
    let end = to;
    if (!over) {
      const boost = board.boosts.find(([start]) => start === to);
      const glitch = board.glitches.find(([start]) => start === to);
      if (boost) {
        move.jump = { kind: 'boost', to: boost[1] };
        end = boost[1];
      } else if (glitch) {
        if (this.shields.get(seat.id)) {
          move.blocked = true;
          this.shields.set(seat.id, false);
        } else {
          move.jump = { kind: 'glitch', to: glitch[1] };
          end = glitch[1];
        }
      } else if (board.shields.includes(to) && !this.shields.get(seat.id)) {
        move.shield = true;
        this.shields.set(seat.id, true);
      }
    }
    this.positions.set(seat.id, end);
    this.lastMove = move;
    if (end >= board.size) {
      this.phase = 'finished';
      return null;
    }
    // Sechs oder Blitz-Feld: gleich noch einmal
    move.again = value === 6 || (!over && board.extras.includes(to));
    if (!move.again) this.nextTurn();
    return null;
  }

  /** Der Client zeigt erst Würfel, Schritte und Sprung – so lange wartet der Computer mit dem nächsten Wurf. */
  override botPauseMs(): number {
    const move = this.lastMove;
    if (!move) return 0;
    return 250 + (move.to - move.from) * 130 + (move.jump ? 700 : 0);
  }

  botStep(): ActionResult {
    if (!this.currentSeat()?.bot) return 'Der Computer ist nicht dran.';
    return this.roll();
  }

  protected gameView(): LevelsprungView {
    return {
      match: this.match,
      board: this.board,
      positions: Object.fromEntries(this.seats.map((seat) => [seat.id, this.positions.get(seat.id) ?? 0])),
      shields: Object.fromEntries(this.seats.map((seat) => [seat.id, this.shields.get(seat.id) ?? false])),
      exact: this.phase === 'setup' ? this.settings.ziel === 1 : this.exact,
      lastMove: this.lastMove,
      ranking: this.phase === 'finished'
        ? this.seats.map((seat) => ({ seatId: seat.id, total: this.positions.get(seat.id) ?? 0 })).sort((a, b) => b.total - a.total)
        : [],
    };
  }
}
