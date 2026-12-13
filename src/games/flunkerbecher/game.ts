// „Flunkerbecher“: Bluff-Würfelspiel. Alle würfeln verdeckt unter ihrem Becher und sehen nur die eigenen
// Würfel. Reihum wird angesagt, wie viele Würfel am ganzen Tisch mindestens eine Augenzahl zeigen – jede
// Ansage muss die vorige überbieten (auf der Leiste ein Feld weiter; zwischen den Zahlen liegen die Joker-Felder). Wer nicht mehr glaubt, was angesagt wurde, zweifelt an: Dann decken
// alle auf, und wer falsch lag, gibt einen Würfel ab. Wer keinen mehr hat, scheidet aus; der letzte Becher
// gewinnt. Wer dran ist, darf vor dem Überbieten Würfel offen herauslegen und den Rest neu würfeln. Regeln, Würfel und Computer laufen hier auf dem Server; jedes Gerät bekommt nur die eigenen Würfel.

import { TableGame, type ActionResult, type Random } from '../table.js';

export interface Bid {
  seatId: string;
  /** So viele Würfel am ganzen Tisch … */
  count: number;
  /** … zeigen mindestens diese Augenzahl. */
  face: number;
}

/** Aufgedeckt nach dem Anzweifeln: alle Würfel der Runde und wer einen abgibt. */
export interface Reveal {
  seq: number;
  dice: Record<string, number[]>;
  bid: Bid;
  challengerId: string;
  /** So viele Würfel passten tatsächlich (Joker mitgezählt). */
  actual: number;
  loserId: string;
  /** Ist die Person damit ausgeschieden? */
  out: boolean;
}

export interface FlunkerView {
  match: number;
  round: number;
  /** Zählen Einsen als Joker für jede Augenzahl? */
  jokers: boolean;
  /** Wie viele Würfel jeder Platz noch hat. */
  counts: Record<string, number>;
  /** Eigene Würfel unter dem Becher je eigenem Platz (am Ende: alle). */
  dice: Record<string, number[]>;
  /** Offen herausgelegte Würfel je Platz – die sehen alle, und sie zählen weiter mit. */
  open: Record<string, number[]>;
  /** Darf man herauslegen und neu würfeln? */
  setOut: boolean;
  /** Wer dran ist, hat in diesem Zug schon herausgelegt und neu gewürfelt – und muss jetzt überbieten. */
  rolled: boolean;
  /** Die Ansagen dieser Runde – die letzte gilt. */
  bids: Bid[];
  /** Die kleinste erlaubte Ansage je Augenzahl (Augenzahl → Anzahl); leer, wenn nichts mehr geht. */
  lowest: Record<number, number>;
  /** Das letzte Aufdecken – bleibt stehen, bis wieder angezweifelt wird. */
  reveal: Reveal | null;
  /** In der Reihenfolge des Ausscheidens. */
  out: string[];
  ranking: { seatId: string; total: number }[];
}

/** Die Leiste hat Zahlenfelder von 1 bis 20 (mit Jokern dazu zehn Joker-Felder). */
export const TRACK = 20;

/**
 * Platz einer Ansage auf der Leiste. Mit Jokern liegt nach je zwei Zahlenfeldern ein Joker-Feld:
 * 1, 2, J1, 3, 4, J2, 5, 6, J3 … – „zwei Joker“ ist also mehr als „vier Fünfen“ und weniger als „fünf Zweien“.
 * Ohne Joker gibt es nur die Zahlenfelder.
 */
export const fieldOf = (bid: Pick<Bid, 'count' | 'face'>, jokers: boolean): number => {
  if (!jokers) return bid.count - 1;
  return bid.face === 1 ? 3 * bid.count - 1 : bid.count - 1 + Math.floor((bid.count - 1) / 2);
};

/** Überbietet `next` die Ansage `prev`? Ein Feld weiter auf der Leiste – oder dasselbe Zahlenfeld mit höherer Augenzahl. */
export const outbids = (next: Pick<Bid, 'count' | 'face'>, prev: Pick<Bid, 'count' | 'face'> | null, jokers = true): boolean => {
  if (!prev) return true;
  const [a, b] = [fieldOf(next, jokers), fieldOf(prev, jokers)];
  return a > b || (a === b && next.face > prev.face);
};

/** Wie viele dieser Würfel zählen für die Augenzahl (Einsen als Joker, wenn eingestellt)? */
export const matching = (dice: readonly number[], face: number, jokers: boolean): number =>
  dice.filter((d) => d === face || (jokers && d === 1)).length;

export class FlunkerbecherGame extends TableGame<FlunkerView> {
  override readonly privateViews = true;
  private match = 0;
  private round = 0;
  private jokers = true;
  /** Würfel unter dem Becher. */
  private dice: Record<string, number[]> = {};
  /** Offen herausgelegte Würfel (bis zum Ende der Runde). */
  private open: Record<string, number[]> = {};
  private setOut = true;
  private rolled = false;
  private bids: Bid[] = [];
  private reveal: Reveal | null = null;
  private out: string[] = [];
  private seq = 0;
  /** Gerade wurde aufgedeckt: Der Computer lässt den Tisch erst schauen. */
  private fresh = false;

  constructor(random?: Random) {
    super({ minSeats: 2, maxSeats: 6 }, random, [
      {
        id: 'wuerfel',
        label: 'Würfel',
        options: [
          { value: 3, label: '3' },
          { value: 5, label: '5' },
        ],
        default: 5,
      },
      {
        id: 'joker',
        label: 'Einsen',
        options: [
          { value: 1, label: 'Joker' },
          { value: 0, label: 'Normal' },
        ],
        default: 1,
      },
      {
        id: 'rauslegen',
        label: 'Herauslegen',
        options: [
          { value: 1, label: 'An' },
          { value: 0, label: 'Aus' },
        ],
        default: 1,
      },
    ]);
  }

  protected onStart(): void {
    this.match++;
    this.round = 0;
    this.seq = 0;
    this.jokers = this.settings.joker === 1;
    this.setOut = this.settings.rauslegen === 1;
    this.out = [];
    this.reveal = null;
    this.dice = Object.fromEntries(this.seats.map((seat) => [seat.id, Array<number>(this.settings.wuerfel).fill(0)]));
    this.deal();
  }

  protected onRestart(): void {
    this.dice = {};
    this.open = {};
    this.rolled = false;
    this.bids = [];
    this.reveal = null;
    this.out = [];
    this.fresh = false;
  }

  /** Neue Runde: Alle, die noch dabei sind, würfeln verdeckt. */
  private deal(): void {
    this.round++;
    this.bids = [];
    this.rolled = false;
    for (const seat of this.seats) {
      this.dice[seat.id] = this.dice[seat.id].map(() => this.random(1, 7)).sort((a, b) => a - b);
      this.open[seat.id] = [];
    }
  }

  /** Alle Würfel eines Platzes: unter dem Becher und herausgelegt. */
  private all(id: string): number[] {
    return [...(this.dice[id] ?? []), ...(this.open[id] ?? [])];
  }

  /** Tests: Würfel festlegen (in Sitzreihenfolge). */
  setDice(dice: number[][]): void {
    this.seats.forEach((seat, i) => { if (dice[i]) this.dice[seat.id] = [...dice[i]].sort((a, b) => a - b); });
  }

  private total(): number {
    return this.seats.reduce((sum, seat) => sum + this.all(seat.id).length, 0);
  }

  /** So weit reicht die Leiste: Zahlenfelder bis 20, Joker-Felder bis 10 – unabhängig davon, wie viele Würfel noch liegen. */
  private most(face: number): number {
    return this.jokers && face === 1 ? TRACK / 2 : TRACK;
  }

  /** Kleinste erlaubte Ansage je Augenzahl (1 = Joker, wenn sie zählen) – mehr, als die Leiste hergibt, kann niemand ansagen. */
  private lowest(): Record<number, number> {
    const last = this.bids.at(-1) ?? null;
    const entries = [1, 2, 3, 4, 5, 6].flatMap((face) => {
      let count = 1;
      while (count <= this.most(face) && !outbids({ count, face }, last, this.jokers)) count++;
      return count <= this.most(face) ? [[face, count] as const] : [];
    });
    return Object.fromEntries(entries);
  }

  move(type: unknown, payload: Record<string, unknown>): ActionResult {
    if (this.phase !== 'playing') return 'Das Spiel läuft nicht.';
    this.fresh = false;
    if (type === 'bid') return this.bid(payload.count, payload.face);
    if (type === 'doubt') return this.doubt();
    if (type === 'reroll') return this.reroll(payload.out);
    return 'Unbekannter Spielzug.';
  }

  private bid(count: unknown, face: unknown): ActionResult {
    if (typeof face !== 'number' || !Number.isInteger(face) || face < 1 || face > 6) return 'Sag eine Augenzahl von 1 bis 6 an.';
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 1) return 'Sag an, wie viele Würfel es mindestens sind.';
    if (count > this.most(face)) return this.jokers && face === 1 ? `Mehr als ${this.most(face)} Joker kann man nicht ansagen.` : `Die Leiste geht nur bis ${TRACK}.`;
    if (!outbids({ count, face }, this.bids.at(-1) ?? null, this.jokers)) return 'Du musst überbieten: ein Feld weiter auf der Leiste – oder dasselbe Feld mit höherer Augenzahl.';
    this.bids.push({ seatId: this.seats[this.current].id, count, face });
    this.rolled = false;
    this.advance();
    return null;
  }

  /**
   * Herauslegen: Die genannten Würfel (Augenzahlen aus dem eigenen Becher) kommen offen auf den Tisch und zählen
   * weiter mit, der Rest wird neu gewürfelt. Danach muss überboten werden – anzweifeln geht in diesem Zug nicht mehr.
   */
  private reroll(out: unknown): ActionResult {
    if (!this.setOut) return 'Herauslegen ist in dieser Partie ausgeschaltet.';
    if (this.rolled) return 'Du hast in diesem Zug schon neu gewürfelt – jetzt musst du überbieten.';
    if (Object.keys(this.lowest()).length === 0) return 'Höher geht es nicht mehr – du kannst nur noch anzweifeln.';
    if (!Array.isArray(out) || out.length === 0 || !out.every((d) => Number.isInteger(d))) return 'Wähle mindestens einen Würfel zum Herauslegen.';
    const id = this.seats[this.current].id;
    const cup = [...this.dice[id]];
    for (const d of out as number[]) {
      const at = cup.indexOf(d);
      if (at < 0) return 'Diesen Würfel hast du nicht unter dem Becher.';
      cup.splice(at, 1);
    }
    if (cup.length === 0) return 'Mindestens ein Würfel muss unter dem Becher bleiben.';
    this.open[id] = [...this.open[id], ...(out as number[])].sort((a, b) => a - b);
    this.dice[id] = cup.map(() => this.random(1, 7)).sort((a, b) => a - b);
    this.rolled = true;
    return null;
  }

  /** Anzweifeln: Alle decken auf. Stimmt die Ansage, verliert die zweifelnde Person einen Würfel – sonst die, die angesagt hat. */
  private doubt(): ActionResult {
    const bid = this.bids.at(-1);
    if (!bid) return 'Es gibt noch keine Ansage, die du anzweifeln könntest.';
    if (this.rolled) return 'Nach dem Neuwürfeln musst du überbieten.';
    const challenger = this.seats[this.current];
    // Herausgelegte Würfel zählen mit und wandern für die nächste Runde zurück in den Becher
    for (const seat of this.seats) {
      this.dice[seat.id] = this.all(seat.id).sort((a, b) => a - b);
      this.open[seat.id] = [];
    }
    const actual = Object.values(this.dice).reduce((sum, d) => sum + matching(d, bid.face, this.jokers), 0);
    const loserId = actual >= bid.count ? challenger.id : bid.seatId;
    const shown = Object.fromEntries(Object.entries(this.dice).map(([id, d]) => [id, [...d]]));
    this.dice[loserId].pop();
    const gone = this.dice[loserId].length === 0;
    if (gone) this.out.push(loserId);
    this.reveal = { seq: ++this.seq, dice: shown, bid, challengerId: challenger.id, actual, loserId, out: gone };
    this.fresh = true;
    const left = this.seats.filter((seat) => this.dice[seat.id].length > 0);
    // Der letzte Becher gewinnt – ist kein Mensch mehr dabei, ist die Partie auch vorbei
    if (left.length <= 1 || !left.some((seat) => !seat.bot)) {
      this.phase = 'finished';
      return null;
    }
    // Wer den Würfel abgibt, beginnt die nächste Runde (ist die Person raus: die nächste am Tisch)
    this.current = this.seats.findIndex((seat) => seat.id === loserId);
    if (gone) this.advance();
    this.deal();
    return null;
  }

  private advance(): void {
    do this.nextTurn(); while (this.dice[this.seats[this.current].id].length === 0);
  }

  /** Vorzeitig beenden: Es zählt, wer noch die meisten Würfel hat. */
  protected override onEnd(): ActionResult {
    this.phase = 'finished';
    return null;
  }

  /**
   * Der Computer rechnet: eigene passende Würfel plus der Anteil, der bei den anderen zu erwarten ist.
   * Liegt die Ansage deutlich darüber, zweifelt er an – sonst überbietet er mit dem, was er am besten stützen kann.
   */
  botStep(): ActionResult {
    const seat = this.currentSeat();
    if (!seat?.bot) return 'Der Computer ist nicht dran.';
    this.fresh = false;
    const own = this.dice[seat.id];
    // Bekannt sind die eigenen Würfel und alles, was offen liegt – der Rest wird geschätzt
    const lying = this.seats.flatMap((s) => this.open[s.id]);
    const others = this.total() - own.length - lying.length;
    const chance = this.jokers ? 1 / 3 : 1 / 6;
    const expected = (face: number) => matching(own, face, this.jokers) + matching(lying, face, this.jokers) + others * (face === 1 ? 1 / 6 : chance);
    const last = this.bids.at(-1) ?? null;
    const lowest = this.lowest();
    // Beste Überbietung: die Augenzahl, bei der die kleinste erlaubte Ansage am wenigsten über der Erwartung liegt
    const options = Object.entries(lowest).map(([face, count]) => ({ face: Number(face), count, gap: count - expected(Number(face)) }));
    options.sort((a, b) => a.gap - b.gap || b.face - a.face);
    const best = options[0];
    const nerve = this.random(0, 2) * 0.5;
    if (this.rolled) return best ? this.bid(best.count, best.face) : 'Der Computer kann nicht mehr überbieten.';
    if (last && (!best || last.count - expected(last.face) > 0.9 + nerve || (best.gap > 1.2 + nerve && last.count - expected(last.face) > 0))) return this.doubt();
    if (!best) return this.doubt();
    // Wackelt die eigene Ansage, legt er heraus, was sie stützt, und versucht mit dem Rest sein Glück
    if (this.setOut && last && best.gap > 0.3) {
      const keep = own.filter((d) => d === best.face || (this.jokers && d === 1));
      if (keep.length > 0 && keep.length < own.length) return this.reroll(keep);
    }
    // Ohne Vorgabe darf es gleich etwas mehr sein: so viel, wie er selbst erwartet
    const count = last ? best.count : Math.max(1, Math.min(this.most(best.face), Math.floor(expected(best.face))));
    return this.bid(count, best.face);
  }

  /** Nach dem Aufdecken schauen erst alle auf die Würfel. */
  override botPauseMs(): number {
    return this.fresh ? 5200 : 1100;
  }

  protected gameView(_connected: ReadonlySet<string>, viewerId?: string): FlunkerView {
    const over = this.phase === 'finished';
    const mine = this.seats.filter((seat) => !seat.bot && seat.ownerId === viewerId).map((seat) => seat.id);
    const left = (id: string) => this.all(id).length;
    return {
      match: this.match,
      round: this.round,
      jokers: this.phase === 'setup' ? this.settings.joker === 1 : this.jokers,
      counts: Object.fromEntries(this.seats.map((seat) => [seat.id, left(seat.id)])),
      dice: Object.fromEntries(this.seats.filter((seat) => over || mine.includes(seat.id)).map((seat) => [seat.id, [...(this.dice[seat.id] ?? [])]])),
      open: Object.fromEntries(this.seats.map((seat) => [seat.id, [...(this.open[seat.id] ?? [])]])),
      setOut: this.phase === 'setup' ? this.settings.rauslegen === 1 : this.setOut,
      rolled: this.phase === 'playing' && this.rolled,
      bids: this.phase === 'playing' ? [...this.bids] : [],
      lowest: this.phase === 'playing' ? this.lowest() : {},
      reveal: this.reveal,
      out: [...this.out],
      // Wer länger dabei war, steht weiter oben; unter den Verbliebenen zählen die Würfel
      ranking: over
        ? this.seats
          .map((seat) => ({ seatId: seat.id, total: left(seat.id), gone: this.out.indexOf(seat.id) }))
          .sort((a, b) => b.total - a.total || b.gone - a.gone)
          .map(({ seatId, total }) => ({ seatId, total }))
        : [],
    };
  }
}
