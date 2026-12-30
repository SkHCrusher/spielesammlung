// „Flurfunk“: Logikrätsel für eine Person. Im Büro ist etwas vorgefallen; aus den Hinweisen ergibt sich, wer wo
// war – eine Person je Zeile und Spalte. Schuldig ist, wer allein mit der betroffenen Person in einem Raum war.
// Auf dem Schreibtisch liegen beliebig viele angefangene Fälle; jeder lässt sich jederzeit fortsetzen.
// Gespeichert werden je Fall nur Startzahl, Größe, Stufe und die eigenen Eintragungen – das Rätsel selbst
// entsteht aus der Startzahl immer wieder gleich (siehe puzzle.ts).

import { isWhole, TableGame, type ActionResult, type Random } from '../table.js';
import { generate, LEVEL_SIZES, LEVELS, SIZES, storyTitle, THINGS, VERSION, type Clue, type Person, type Puzzle, type ThingType } from './puzzle.js';

/** So viele offene Fälle passen auf den Schreibtisch – und so viele gelöste bleiben liegen. */
export const MAX_OPEN = 12;
/** So viele gelöste Fälle konnten ältere Spielstände noch enthalten (heute bleibt keiner liegen). */
export const MAX_DONE = 8;

/** Rechenaufwand für ein Rätsel je Stufe (siehe `effort` in table.ts): „Profi“ dauert im Schnitt 140 ms, manchmal 300. */
const LEVEL_EFFORT = [1, 1, 4, 12] as const;

interface Case {
  id: number;
  seed: number;
  n: number;
  level: number;
  /** Generator-Version, mit der der Fall angelegt wurde. */
  v: number;
  /** Eingetragenes Feld je Person (−1: noch nicht gesetzt). */
  place: number[];
  /** Felder mit Kreuz („hier war niemand“). */
  cross: number[];
  /** Abgehakte Hinweise. */
  ticks: number[];
  /** Wie oft geprüft oder ein Tipp geholt wurde. */
  helps: number;
  solved: boolean;
  startedAt: number;
}

export interface CaseSummary {
  id: number;
  title: string;
  n: number;
  level: number;
  placed: number;
  solved: boolean;
  helps: number;
  startedAt: number;
}

export interface CaseView extends CaseSummary {
  room: number[];
  rooms: Puzzle['rooms'];
  things: Puzzle['things'];
  windows: Puzzle['windows'];
  /** Auf welchen Möbeln man sitzen kann (alle anderen sperren ihr Feld). */
  seats: ThingType[];
  people: Pick<Person, 'name' | 'short' | 'g'>[];
  victim: number;
  story: string;
  clues: Clue[];
  place: number[];
  cross: number[];
  ticks: number[];
  /** Ergebnis des letzten Prüfens: so viele Personen stehen falsch (null: nicht geprüft oder seither geändert). */
  wrong: number | null;
  /** Erst nach dem Lösen: wer es war – und was noch dazu zu sagen ist. */
  culprit: number | null;
  tip: string | null;
}

export interface FlurfunkView {
  cases: CaseSummary[];
  active: CaseView | null;
  /** Kleinste und größte Rastergröße je Stufe. */
  levelSizes: readonly (readonly [number, number])[];
  levels: readonly string[];
  maxOpen: number;
  solvedTotal: number;
}

const whole = isWhole;

export class FlurfunkGame extends TableGame<FlurfunkView> {
  private cases: Case[] = [];
  private active: number | null = null;
  private nextId = 1;
  private solvedTotal = 0;
  /** Letztes Prüfergebnis des offenen Falls. */
  private wrong: number | null = null;
  /** Fertige Rätsel (aus der Startzahl gebaut) – nur ein Zwischenspeicher. */
  private built: Record<number, Puzzle> = {};

  constructor(random?: Random) {
    super({ minSeats: 1, maxSeats: 1 }, random);
  }

  protected onStart(): void {
    this.cases = [];
    this.active = null;
    this.wrong = null;
    this.built = {};
  }

  protected onRestart(): void {
    this.onStart();
  }

  botStep(): ActionResult {
    return 'Hier spielt kein Computer mit.';
  }

  private puzzle(c: Case): Puzzle {
    return (this.built[c.id] ??= generate(c.seed, c.n, c.level, c.v));
  }

  /** Tests: Lösung des offenen Falls (Feld je Person). */
  solution(): number[] {
    const c = this.cases.find((x) => x.id === this.active);
    return c ? [...this.puzzle(c).solution] : [];
  }

  private opened(): Case | null {
    return this.cases.find((c) => c.id === this.active) ?? null;
  }

  /** Teuer ist nur, was ein Rätsel neu baut: ein neuer Fall – oder einer, der nach dem Laden noch nicht gebaut ist. */
  override effort(type: unknown, payload: Record<string, unknown>): number {
    if (type === 'new') return whole(payload.level, 1, LEVELS.length) ? LEVEL_EFFORT[payload.level - 1] : 0;
    if (type !== 'open') return 0;
    const c = this.cases.find((x) => x.id === payload.id);
    return c && !this.built[c.id] ? LEVEL_EFFORT[c.level - 1] : 0;
  }

  move(type: unknown, payload: Record<string, unknown>): ActionResult {
    const result = this.act(type, payload);
    this.tidy();
    return result;
  }

  /** Gelöste Fälle bleiben nur liegen, solange man sie noch offen vor sich hat – danach zählt nur noch die Zahl. */
  private tidy(): void {
    for (const done of this.cases.filter((c) => c.solved && c.id !== this.active)) delete this.built[done.id];
    this.cases = this.cases.filter((c) => !c.solved || c.id === this.active);
  }

  private act(type: unknown, payload: Record<string, unknown>): ActionResult {
    if (this.phase !== 'playing') return 'Das Spiel läuft nicht.';
    if (type === 'new') return this.create(payload.level);
    if (type === 'open') return this.open(payload.id);
    if (type === 'drop') return this.drop(payload.id);
    if (type === 'desk') {
      this.active = null;
      this.wrong = null;
      return null;
    }
    const c = this.opened();
    if (!c) return 'Öffne zuerst einen Fall.';
    if (type === 'tick') return this.tick(c, payload.clue);
    if (c.solved) return 'Dieser Fall ist schon gelöst.';
    if (type === 'place') return this.place(c, payload.person, payload.cell);
    if (type === 'cross') return this.cross(c, payload.cell);
    if (type === 'check') return this.check(c);
    if (type === 'hint') return this.hint(c);
    if (type === 'close') return this.close(c);
    return 'Unbekannter Spielzug.';
  }

  /** Neuer Fall: Die Stufe legt den Größenbereich fest, daraus wird die Größe ausgelost. */
  private create(level: unknown): ActionResult {
    if (!whole(level, 1, LEVELS.length)) return 'Diese Stufe gibt es nicht.';
    if (this.cases.filter((c) => !c.solved).length >= MAX_OPEN) return `Auf dem Schreibtisch liegen schon ${MAX_OPEN} offene Fälle – schließe erst einen ab oder lege einen weg.`;
    const [min, max] = LEVEL_SIZES[level - 1];
    const size = this.random(min, max + 1);
    const c: Case = {
      id: this.nextId++, seed: this.random(0, 2 ** 31 - 1), n: size, level, v: VERSION,
      place: new Array<number>(size).fill(-1), cross: [], ticks: [], helps: 0, solved: false, startedAt: Date.now(),
    };
    this.cases.push(c);
    this.active = c.id;
    this.wrong = null;
    return null;
  }

  private open(id: unknown): ActionResult {
    if (!this.cases.some((c) => c.id === id)) return 'Diesen Fall gibt es nicht (mehr).';
    this.active = id as number;
    this.wrong = null;
    return null;
  }

  private drop(id: unknown): ActionResult {
    const at = this.cases.findIndex((c) => c.id === id);
    if (at < 0) return 'Diesen Fall gibt es nicht (mehr).';
    delete this.built[this.cases[at].id];
    this.cases.splice(at, 1);
    if (this.active === id) this.active = null;
    return null;
  }

  /** Kann auf diesem Feld jemand stehen? */
  private standable(p: Puzzle, cell: unknown): cell is number {
    if (!whole(cell, 0, p.n * p.n - 1) || p.room[cell] < 0) return false;
    const thing = p.things.find((t) => t.cells.includes(cell));
    return !thing || THINGS[thing.type].sit;
  }

  /** Person auf ein Feld setzen (dort steht sie schon: wieder herunternehmen). Wer dort stand, weicht. */
  private place(c: Case, person: unknown, cell: unknown): ActionResult {
    const p = this.puzzle(c);
    if (!whole(person, 0, c.n - 1)) return 'Diese Person gibt es nicht.';
    if (!this.standable(p, cell)) return 'Auf diesem Feld kann niemand stehen.';
    const was = c.place[person];
    c.place = c.place.map((at) => (at === cell ? -1 : at));
    c.place[person] = was === cell ? -1 : cell;
    c.cross = c.cross.filter((x) => x !== cell);
    this.wrong = null;
    return null;
  }

  private cross(c: Case, cell: unknown): ActionResult {
    const p = this.puzzle(c);
    if (!this.standable(p, cell)) return 'Auf diesem Feld kann ohnehin niemand stehen.';
    if (c.place.includes(cell)) return 'Hier steht schon jemand.';
    c.cross = c.cross.includes(cell) ? c.cross.filter((x) => x !== cell) : [...c.cross, cell];
    return null;
  }

  private tick(c: Case, clue: unknown): ActionResult {
    if (!whole(clue, 0, this.puzzle(c).clues.length - 1)) return 'Diesen Hinweis gibt es nicht.';
    c.ticks = c.ticks.includes(clue) ? c.ticks.filter((x) => x !== clue) : [...c.ticks, clue];
    return null;
  }

  /** Hilfe: Wie viele der gesetzten Personen stehen falsch? */
  private check(c: Case): ActionResult {
    if (c.place.every((at) => at < 0)) return 'Setze erst jemanden – dann gibt es etwas zu prüfen.';
    const p = this.puzzle(c);
    this.wrong = c.place.filter((at, e) => at >= 0 && at !== p.solution[e]).length;
    c.helps++;
    return null;
  }

  /** Hilfe: Eine Person, die noch fehlt oder falsch steht, kommt an ihren Platz. */
  private hint(c: Case): ActionResult {
    const p = this.puzzle(c);
    const open = c.place.map((at, e) => (at === p.solution[e] ? -1 : e)).filter((e) => e >= 0);
    if (open.length === 0) return 'Alle stehen schon richtig – schließe den Fall ab.';
    // Zuerst Falsches richtigstellen, dann die betroffene Person zuletzt
    const wrong = open.filter((e) => c.place[e] >= 0);
    const rest = open.filter((e) => e !== p.victim);
    const e = wrong[0] ?? (rest.length > 0 ? rest[this.random(0, rest.length)] : open[0]);
    const cell = p.solution[e];
    c.place = c.place.map((at) => (at === cell ? -1 : at));
    c.place[e] = cell;
    c.cross = c.cross.filter((x) => x !== cell);
    c.helps++;
    this.wrong = null;
    return null;
  }

  /** Abschließen: Alle müssen gesetzt sein und richtig stehen. */
  private close(c: Case): ActionResult {
    if (c.place.some((at) => at < 0)) return 'Erst müssen alle Personen im Grundriss stehen.';
    const p = this.puzzle(c);
    if (c.place.some((at, e) => at !== p.solution[e])) return 'Das geht noch nicht auf – mindestens ein Hinweis passt nicht zu deiner Aufstellung.';
    c.solved = true;
    this.solvedTotal++;
    this.wrong = null;
    return null;
  }

  override snapshot(): { data: unknown; summary: string } | null {
    if (this.phase !== 'playing' || (this.cases.length === 0 && this.solvedTotal === 0)) return null;
    const open = this.cases.filter((c) => !c.solved).length;
    return {
      summary: `${open} ${open === 1 ? 'offener Fall' : 'offene Fälle'} · ${this.solvedTotal} gelöst`,
      data: {
        v: 1,
        nextId: this.nextId,
        solved: this.solvedTotal,
        active: this.active,
        cases: this.cases.map((c) => ({ ...c, place: [...c.place], cross: [...c.cross], ticks: [...c.ticks] })),
      },
    };
  }

  override restore(raw: unknown): boolean {
    if (this.phase !== 'setup' || this.seats.length !== 1 || !raw || typeof raw !== 'object') return false;
    const d = raw as Record<string, unknown>;
    if (d.v !== 1 || !Array.isArray(d.cases) || d.cases.length > MAX_OPEN + MAX_DONE) return false;
    if (!whole(d.nextId, 1, 1e9) || !whole(d.solved, 0, 1e9)) return false;
    const cases: Case[] = [];
    for (const item of d.cases as unknown[]) {
      if (!item || typeof item !== 'object') return false;
      const c = item as Record<string, unknown>;
      if (!whole(c.id, 1, d.nextId - 1) || cases.some((x) => x.id === c.id)) return false;
      if (!whole(c.seed, 0, 2 ** 31) || !whole(c.n, SIZES[0], SIZES[SIZES.length - 1]) || !whole(c.level, 1, LEVELS.length)) return false;
      if (!whole(c.helps, 0, 1e6) || typeof c.solved !== 'boolean' || !whole(c.startedAt, 0, 1e14)) return false;
      const cells = c.n * c.n - 1;
      if (!Array.isArray(c.place) || c.place.length !== c.n || !c.place.every((at) => whole(at, -1, cells))) return false;
      if (!Array.isArray(c.cross) || c.cross.length > cells + 1 || !c.cross.every((at) => whole(at, 0, cells))) return false;
      if (!Array.isArray(c.ticks) || c.ticks.length > 60 || !c.ticks.every((at) => whole(at, 0, 59))) return false;
      // Jeder Fall wird mit dem Generator-Stand gebaut, mit dem er angelegt wurde; Unbekanntes fällt weg
      if (!whole(c.v, 1, VERSION)) continue;
      cases.push({
        id: c.id, seed: c.seed, n: c.n, level: c.level, v: c.v, place: [...c.place] as number[], cross: [...new Set(c.cross as number[])],
        ticks: [...new Set(c.ticks as number[])], helps: c.helps, solved: c.solved, startedAt: c.startedAt,
      });
    }
    this.cases = cases;
    this.nextId = d.nextId;
    this.solvedTotal = d.solved;
    this.active = cases.some((c) => c.id === d.active) ? (d.active as number) : null;
    this.wrong = null;
    this.built = {};
    this.tidy();
    this.current = 0;
    this.phase = 'playing';
    return true;
  }

  private summary(c: Case): CaseSummary {
    return {
      id: c.id, title: storyTitle(c.seed, c.v), n: c.n, level: c.level, placed: c.place.filter((at) => at >= 0).length,
      solved: c.solved, helps: c.helps, startedAt: c.startedAt,
    };
  }

  protected gameView(): FlurfunkView {
    const c = this.phase === "playing" ? this.opened() : null;
    let active: CaseView | null = null;
    if (c) {
      const p = this.puzzle(c);
      active = {
        ...this.summary(c),
        room: p.room,
        rooms: p.rooms,
        things: p.things,
        windows: p.windows,
        seats: (Object.keys(THINGS) as ThingType[]).filter((t) => THINGS[t].sit),
        people: p.people.map(({ name, short, g }) => ({ name, short, g })),
        victim: p.victim,
        story: p.story,
        clues: p.clues,
        place: [...c.place],
        cross: [...c.cross],
        ticks: [...c.ticks],
        wrong: this.wrong,
        culprit: c.solved ? p.culprit : null,
        tip: c.solved ? p.tip : null,
      };
    }
    return {
      cases: this.cases.map((x) => this.summary(x)),
      active,
      levelSizes: LEVEL_SIZES,
      levels: LEVELS,
      maxOpen: MAX_OPEN,
      solvedTotal: this.solvedTotal,
    };
  }
}
