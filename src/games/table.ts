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

/** Einstellung, die die Spielleitung in der Lobby wählt (z. B. Rundenzahl). */
export interface SettingSpec {
  id: string;
  label: string;
  options: readonly { value: number; label: string }[];
  default: number;
  /** Schalter (1 = an, 0 = aus) mit derselben Gruppe stehen in der Lobby zusammen in einer Zeile. */
  group?: string;
}

export interface SeatLimits {
  minSeats: number;
  maxSeats: number;
}

/** Ganze Zahl in [min, max]? Für alles, was von außen kommt (Züge, gespeicherte Stände). */
export const isWhole = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

/** Zahl in [min, max]? */
export const isWithin = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

/** Mischt die Liste an Ort und Stelle (Fisher-Yates) und gibt sie zurück. */
export function shuffle<T>(list: T[], random: Random): T[] {
  for (let i = list.length - 1; i > 0; i--) {
    const j = random(0, i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

const BOT_NAMES = ['Robbi', 'Chip', 'Pixel', 'Nova', 'Bitty', 'Ziffer'];

let seatCounter = 0;

export abstract class TableGame<View extends object = object> {
  phase: Phase = 'setup';
  seats: Seat[] = [];
  protected current = 0;
  /** Gewählte Einstellungen (id → Wert); gelten ab dem nächsten Start. */
  settings: Record<string, number>;
  /** Feste Reihenfolge (wie in der Liste)? Sonst wird sie bei jedem Start neu ausgelost. */
  fixedOrder = false;

  constructor(
    readonly limits: SeatLimits,
    protected readonly random: Random = randomInt,
    readonly settingSpecs: readonly SettingSpec[] = [],
  ) {
    this.settings = Object.fromEntries(settingSpecs.map((s) => [s.id, s.default]));
  }

  setSetting(id: string, value: number): ActionResult {
    if (this.phase !== 'setup') return 'Einstellungen gehen nur vor dem Start.';
    const spec = this.settingSpecs.find((s) => s.id === id);
    if (!spec) return 'Diese Einstellung gibt es nicht.';
    if (!spec.options.some((o) => o.value === value)) return 'Diesen Wert gibt es nicht.';
    this.settings[id] = value;
    return null;
  }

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

  shuffleSeats(random: Random = this.random): ActionResult {
    if (this.phase !== 'setup') return 'Das Spiel läuft bereits.';
    shuffle(this.seats, random);
    return null;
  }

  /** Feste Reihenfolge an oder aus (aus = bei jedem Start auslosen). */
  setFixedOrder(fixed: boolean): ActionResult {
    if (this.phase !== 'setup') return 'Das geht nur vor dem Start.';
    this.fixedOrder = fixed;
    return null;
  }

  /** Schiebt einen Platz in der Liste um eins nach vorn (-1) oder hinten (1). */
  moveSeat(seatId: string, by: number): ActionResult {
    if (this.phase !== 'setup') return 'Das geht nur vor dem Start.';
    const from = this.seats.findIndex((s) => s.id === seatId);
    const to = from + by;
    if (from < 0 || (by !== 1 && by !== -1) || to < 0 || to >= this.seats.length) return 'Dorthin geht es nicht.';
    [this.seats[from], this.seats[to]] = [this.seats[to], this.seats[from]];
    return null;
  }

  /**
   * Startet die Partie. `draw`: Zufall fürs Auslosen der Reihenfolge – ist er angegeben und keine feste
   * Reihenfolge gewählt, wird vor dem Start gemischt.
   */
  start(draw?: Random): ActionResult {
    if (this.phase !== 'setup') return 'Das Spiel läuft bereits.';
    if (this.seats.length < this.limits.minSeats) {
      return this.limits.minSeats === 1
        ? 'Füge mindestens eine Person hinzu.'
        : `Es müssen mindestens ${this.limits.minSeats} mitspielen.`;
    }
    if (!this.seats.some((s) => !s.bot)) return 'Mindestens ein Mensch muss mitspielen.';
    if (draw && !this.fixedOrder) this.shuffleSeats(draw);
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

  /**
   * Das Spiel vorzeitig beenden. Die Spielleitung darf das nur, wenn das Spiel es erlaubt. `stalled`:
   * Die Partie hängt an jemandem, der nicht mehr verbunden ist – dann geht es in jedem Spiel und zu
   * jedem Zeitpunkt (was gerade läuft, wird nicht gewertet).
   */
  end(stalled = false): ActionResult {
    if (this.phase !== 'playing') return 'Das Spiel läuft nicht.';
    return this.onEnd(stalled);
  }

  protected onEnd(stalled: boolean): ActionResult {
    if (!stalled) return 'Dieses Spiel lässt sich nicht vorzeitig beenden.';
    this.phase = 'finished';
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
   * Darf dieses Gerät gerade ziehen? Nur, wenn ihm der Platz gehört. Ist die Person nicht verbunden,
   * spielt niemand für sie: Die anderen warten (siehe `stalledBy`) oder beenden die Partie.
   * Computer-Spieler zieht nur der Server.
   */
  canControl(clientId: string, _connected: ReadonlySet<string>, payload: Record<string, unknown> = {}): boolean {
    const seat = this.actingSeat(payload);
    return !!seat && !seat.bot && seat.ownerId === clientId;
  }

  /** Auf wen wartet das Spiel gerade? Normalerweise auf den Platz, der dran ist. */
  protected awaited(): Seat[] {
    const seat = this.currentSeat();
    return seat ? [seat] : [];
  }

  /**
   * Hängt die Partie, weil alle, auf die sie wartet, gerade nicht verbunden sind? Dann sind das diese
   * Plätze – sonst ist die Liste leer (auch wenn noch jemand Anwesendes oder der Computer ziehen kann).
   */
  stalledBy(connected: ReadonlySet<string>): Seat[] {
    if (this.phase !== 'playing') return [];
    const waiting = this.awaited();
    return waiting.length > 0 && waiting.every((seat) => !seat.bot && !connected.has(seat.ownerId)) ? waiting : [];
  }

  /**
   * Für welchen Platz gilt dieser Zug? Normalerweise der Platz, der dran ist. Spiele, in denen
   * alle gleichzeitig handeln (z. B. Einsätze setzen), nennen den Platz im Zug (payload.seatId).
   */
  protected actingSeat(_payload: Record<string, unknown>): Seat | undefined {
    return this.currentSeat();
  }

  /** Ein Spielzug der Person, die dran ist (Rechte prüft der Aufrufer mit canControl). */
  abstract move(type: unknown, payload: Record<string, unknown>): ActionResult;

  /**
   * Wie viel Rechenzeit kostet dieser Zug den Server (1 ≈ bis 50 ms, 0 = nicht der Rede wert)? Teure Züge
   * gehen vom Rechen-Budget der Adresse ab – sonst könnte ein Gerät allein den Server für alle ausbremsen.
   */
  effort(_type: unknown, _payload: Record<string, unknown>): number {
    return 0;
  }

  /** Ein Schritt des Computer-Spielers, der gerade dran ist. */
  abstract botStep(): ActionResult;

  /**
   * Zusätzliche Pause vor dem nächsten Computer-Zug (ms, bezogen auf die normale Pause von 1,1 s),
   * z. B. solange beim Client eine Animation läuft.
   */
  botPauseMs(): number {
    return 0;
  }

  /** Felder, die zum Aufbau des Spiels gehören und nicht zum Stand – sie entstehen beim Anlegen neu. */
  private static readonly FIXED = new Set(['limits', 'random', 'settingSpecs']);

  /**
   * Der ganze Zustand dieses Spiels (alle eigenen Felder) – für die Sicherung offener Räume, damit
   * eine laufende Partie einen Neustart des Servers übersteht. Gegenstück: thaw().
   */
  freeze(): Record<string, unknown> {
    const state: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(this)) {
      if (!TableGame.FIXED.has(key) && typeof value !== 'function') state[key] = value;
    }
    return state;
  }

  /** Übernimmt einen mit freeze() gesicherten Zustand in ein frisch angelegtes Spiel derselben Art. */
  thaw(state: Record<string, unknown>): void {
    for (const [key, value] of Object.entries(state)) {
      if (!TableGame.FIXED.has(key)) (this as Record<string, unknown>)[key] = value;
    }
    // Neue Plätze dürfen keine Kennung bekommen, die ein wiederhergestellter Platz schon trägt
    for (const seat of this.seats) seatCounter = Math.max(seatCounter, Number(seat.id.slice(1)) || 0);
  }

  /**
   * Spielstand zum Speichern (für „später weiterspielen“) samt Kurzbeschreibung – oder null, wenn
   * das Spiel das nicht kann oder gerade nichts zu speichern ist.
   */
  snapshot(): { data: unknown; summary: string } | null {
    return null;
  }

  /**
   * Setzt einen gespeicherten Stand fort. Die Plätze stehen schon (Einrichtung); bei Erfolg läuft
   * das Spiel. Die Daten kommen von der Platte – trotzdem alles prüfen, nichts ungeprüft übernehmen.
   */
  restore(_data: unknown): boolean {
    return false;
  }

  /**
   * Zeigt dieses Spiel jedem Gerät etwas anderes (verdeckte Aufstellung, Handkarten …)? Dann
   * schickt der Server jedem Gerät seine eigene Ansicht statt einer für den ganzen Raum.
   */
  readonly privateViews: boolean = false;

  /**
   * Spielspezifischer Teil der Ansicht für die Clients. `viewerId` ist das Gerät, für das die
   * Ansicht bestimmt ist – nur für Spiele mit `privateViews` von Belang.
   */
  protected abstract gameView(connected: ReadonlySet<string>, viewerId?: string): View;

  protected abstract onStart(): void;
  protected abstract onRestart(): void;

  /** Ein Wurf mit einem sechsseitigen Würfel (in Tests über `random` steuerbar). */
  protected rollDie(): number {
    return this.random(1, 7);
  }

  /** Rangliste: alle Plätze mit ihrer Punktzahl, die meisten zuerst (bei Gleichstand in Sitzreihenfolge). */
  protected standings(score: (seat: Seat, index: number) => number): { seatId: string; total: number }[] {
    return this.seats.map((seat, i) => ({ seatId: seat.id, total: score(seat, i) })).sort((a, b) => b.total - a.total);
  }

  /** Nächste Person ist dran. */
  protected nextTurn(): void {
    this.current = (this.current + 1) % this.seats.length;
  }

  view(connected: ReadonlySet<string>, viewerId?: string) {
    return {
      phase: this.phase,
      minSeats: this.limits.minSeats,
      maxSeats: this.limits.maxSeats,
      currentSeatId: this.currentSeat()?.id ?? null,
      // Plätze, auf die alle warten, weil die Person gerade nicht verbunden ist (sonst leer)
      away: this.stalledBy(connected).map((seat) => seat.id),
      settingSpecs: this.settingSpecs,
      settings: this.settings,
      fixedOrder: this.fixedOrder,
      seats: this.seats.map((s) => ({
        id: s.id,
        name: s.name,
        ownerId: s.ownerId,
        bot: s.bot,
        color: s.color,
        ownerConnected: s.bot || connected.has(s.ownerId),
      })),
      ...this.gameView(connected, viewerId),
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
