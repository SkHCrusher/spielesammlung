// „Münzschieber“: alle spielen reihum am selben Automaten. Pro Zug drei Münzen einwerfen; was
// der Schieber vorne über die Kante drückt, gehört dir. Was du nur nach vorne schiebst, räumt
// vielleicht der Nächste ab. Goldmünzen zählen 5. Die Physik rechnet der Server (physics.ts),
// der Client spielt die aufgezeichneten Bilder nur ab.

import type { ActionResult, Random, SettingSpec } from '../table.js';
import { TableGame } from '../table.js';
import {
  boostWindow, clampDrop, COIN_R, DROP_MAX, DROP_MIN, DROP_Y, EDGE, FPS, GUTTER, isFree, landsOnBar, PERIOD, PUSHER_BACK,
  PUSHER_STROKE, boostSpan, FRAME_STEPS, phaseStep, simulate, STEP, SWEEP_PERIOD, sweepAt, TEETER, WIDTH, type BoostSpan, type Coin, type Recording,
} from './physics.js';

export const START_COINS = 20;
export const DROPS_PER_TURN = 3;
export const GOLD_VALUE = 5;
/** Chance (1 zu …), dass die eingeworfene Münze golden ist. */
export const GOLD_CHANCE = 6;
const START_GOLD = 4;
/** Münzen mit Bildchen: fallen sie vorne, gibt es eine kleine Überraschung (💎 zählt 10, 🍀 macht die nächste Münze golden). */
export const EMOJIS = ['🎉', '🌈', '🐸', '🚀', '👻', '💎', '🍀'] as const;
/** Chance (1 zu …), dass eine eingeworfene Münze ein Bildchen trägt. */
export const EMOJI_CHANCE = 15;
const START_EMOJIS = 3;
export const DIAMOND_VALUE = 10;
/** Endlos-Modus: nach so vielen Einwürfen gibt es ein Bonus-Ereignis. */
export const BONUS_EVERY = 25;
export const BONUS_KINDS = ['rain', 'gold', 'power'] as const;
export type BonusKind = (typeof BONUS_KINDS)[number];
/** Münzregen: so viele Münzen fallen zusätzlich auf die Fläche. */
export const RAIN_COINS = 6;
/** Goldrausch: so viele Einwürfe sind danach golden. */
export const GOLD_RUSH = 5;
/** Kraftschub: so viel weiter reicht ein Hub des Schiebers. */
export const POWER_BOOST = 1.5;
/** Einwürfe, mit denen der Automat vor dem ersten Spiel „eingespielt“ wird. */
const WARM_DROPS = 60;
const MAX_SEATS = 6;
/** Kandidaten-Positionen, die der Computer durchrechnet. */
const BOT_CANDIDATES = 9;

const SETTINGS: readonly SettingSpec[] = [
  {
    id: 'rounds',
    label: 'Runden',
    options: [
      { value: 5, label: '5' },
      { value: 10, label: '10' },
      { value: 15, label: '15' },
      // Offen: keine feste Rundenzahl – Schluss, wenn alle Münzen weg sind oder die Spielleitung beendet.
      { value: 0, label: 'Offen' },
    ],
    default: 5,
  },
  {
    // Selbst zielen – oder die Einwurfstelle pendelt von selbst hin und her, man bestimmt nur den Moment
    id: 'aim',
    label: 'Einwurf',
    options: [
      { value: 0, label: 'Selbst zielen' },
      { value: 1, label: 'Pendelt' },
    ],
    default: 0,
  },
  {
    // Schnellfeuer: die nächste Münze einwerfen, während die vorige noch rollt (im eigenen Zug)
    id: 'rapid',
    label: 'Schnellfeuer',
    options: [
      { value: 0, label: 'Aus' },
      { value: 1, label: 'An' },
    ],
    default: 0,
  },
];

/** Schnellfeuer: So viel Zeit (ms) muss zwischen zwei Einwürfen mindestens liegen. */
export const RAPID_GAP_MS = 350;

/** Schnellfeuer: So viele Bilder nach der Ankunft setzt der neue Einwurf an. */
export const RAPID_LEAD_FRAMES = 2;

/** Pendel-Modus: So alt (ms) darf der vom Client genannte Moment des Einwurfs höchstens sein. */
const SWEEP_SLACK_MS = 8000;

interface PlayerState {
  coins: number;
  /** Gewonnene Münzen insgesamt (Gold zählt 5). */
  won: number;
  /** Wie oft neue Münzen geholt wurden (nur im Endlos-Modus alleine). */
  refills: number;
}

interface LastDrop {
  seq: number;
  seatId: string;
  x: number;
  gold: boolean;
  /** Gewinn dieses Einwurfs (Gold zählt 5). */
  gain: number;
  lost: number;
  /** Serverzeit (ms) des Einwurfs – daran hängen alle Geräte die Wiedergabe, damit alle dasselbe Bild sehen. */
  at: number;
  recording: Recording;
  /** Bildchen der Münzen, die bei diesem Einwurf vorne gefallen sind: [id, Bildchen]. */
  emojis: [number, string][];
  /** Bonus-Ereignis, das dieser Einwurf ausgelöst hat. */
  bonus: BonusKind | null;
  /** Kraftschub: Serverzeit (ms) von/bis, in der der Schieber um `factor` weiter reicht. */
  boost: { from: number; to: number; factor: number } | null;
  /**
   * Schnellfeuer: Dieser Einwurf kam, während der vorige (`seq`) noch rollte. Dessen Aufzeichnung gilt
   * nur bis Bild `frame` – dort setzt diese an; bis dahin hatte er `gain` gebracht.
   */
  cut: { seq: number; frame: number; gain: number } | null;
}

export interface MuenzschieberView {
  board: {
    width: number; edge: number; coinR: number; gutter: number;
    pusherBack: number; pusherStroke: number; period: number; fps: number;
    dropMin: number; dropMax: number; dropY: number; teeter: number;
  };
  /** Stellung des Schiebers jetzt (Sekunden im Hub) – er läuft ununterbrochen. */
  clock: number;
  /** Serverzeit (ms) dieser Ansicht: der Client gleicht seine Uhr damit ab (Schieber = Zeit modulo Hub). */
  now: number;
  round: number;
  rounds: number;
  /** Alleine am Automaten: keine Runden, kein Spielende – sind die Münzen weg, gibt es neue. */
  endless: boolean;
  /** Pendel-Modus: Dauer (Sekunden) für einmal hin und zurück; 0 = man zielt selbst. */
  sweep: number;
  /** Schnellfeuer: im eigenen Zug darf die nächste Münze fallen, während die vorige noch rollt. */
  rapid: boolean;
  perTurn: number;
  dropsLeft: number;
  goldValue: number;
  diamondValue: number;
  startCoins: number;
  /** Münzen auf der Fläche: [id, x, y, gold, Lage] mit x/y in Tausendsteln; Lage 0 = unten. */
  coins: [number, number, number, 0 | 1, number][];
  /** Münzen mit Bildchen auf der Fläche: id → Bildchen. */
  emojis: Record<number, string>;
  /** Die Münze, die als nächste eingeworfen wird (golden? mit Bildchen?) – beim Zielen schon zu sehen. */
  next: { gold: boolean; emoji: string | null } | null;
  /** Bonus-Leiste (nur im Endlos-Modus): Einwürfe seit dem letzten Bonus, Ziel, noch goldene Einwürfe. */
  bonus: { count: number; every: number; goldRush: number } | null;
  players: Record<string, PlayerState & { out: boolean }>;
  lastDrop: LastDrop | null;
  ranking: { seatId: string; total: number }[];
}

/** Voller Automat zum Start: einmal vorgerechnet (immer gleich), je Spiel zufällig gespiegelt. */
let warmLayout: { x: number; y: number; z: number }[] | null = null;
function startLayout(): { x: number; y: number; z: number }[] {
  if (warmLayout) return warmLayout;
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const coins: Coin[] = [];
  let id = 0;
  const dx = 2 * COIN_R * 1.15;
  let row = 0;
  for (let y = EDGE - COIN_R - 0.02; y > PUSHER_BACK + PUSHER_STROKE + COIN_R; y -= dx * 0.866, row++) {
    for (let x = COIN_R + (row % 2 ? dx / 2 : 0) + 0.005; x < WIDTH - COIN_R; x += dx) {
      const jx = x + (rnd() - 0.5) * 0.02;
      const jy = y + (rnd() - 0.5) * 0.02;
      if (isFree(coins, jx, jy)) coins.push({ id: ++id, x: jx, y: jy, vx: 0, vy: 0, gold: false });
    }
  }
  // Einwerfen, bis der Automat so voll ist wie im Spiel – samt Münzen, die sich aufeinandergeschoben haben
  for (let d = 0; d < WARM_DROPS; d++) {
    coins.push({ id: ++id, x: clampDrop(rnd()), y: DROP_Y, vx: 0, vy: 0, gold: false });
    simulate(coins);
  }
  warmLayout = coins.map(({ x, y, z }) => ({ x, y, z: z ?? 0 }));
  return warmLayout;
}

/** Startaufstellung vorab rechnen (dauert etwa eine Sekunde) – sonst hakt der erste Spielstart. */
export function warmUp(): void {
  startLayout();
}

export class MuenzschieberGame extends TableGame<MuenzschieberView> {
  private coins: Coin[] = [];
  private nextId = 1;
  private players = new Map<string, PlayerState>();
  private round = 1;
  private dropsLeft = DROPS_PER_TURN;
  private lastDrop: LastDrop | null = null;
  private dropSeq = 0;
  /** Für Tests: nächste Einwürfe golden (true) oder nicht (false), statt Zufall. */
  private forcedGold: boolean[] = [];
  private forcedEmoji: (string | null)[] = [];
  private forcedBonus: BonusKind[] = [];
  /** Einwürfe seit dem letzten Bonus-Ereignis (Endlos-Modus). */
  private bonusCount = 0;
  /** So viele Einwürfe sind noch garantiert golden (Goldrausch, 🍀). */
  private goldRush = 0;
  /** Die Münze, die als nächste eingeworfen wird – steht vorher fest, damit man sie beim Zielen sieht. */
  private upcoming: { gold: boolean; emoji?: string } = { gold: false };
  /** Uhr des Schiebers (Millisekunden) – in Tests ersetzbar. */
  now: () => number = Date.now;
  /** Bis dahin (Uhrzeit) läuft die Wiedergabe des letzten Einwurfs beim Client. */
  private busyUntil = 0;
  /**
   * Der letzte Einwurf, solange er noch rollt (Schnellfeuer): Lage vor der Rechnung, damit sich die
   * Bewegung bis zum nächsten Einwurf nachrechnen lässt.
   */
  private live: {
    seatId: string; at: number; start: number; pre: Coin[]; boost: BoostSpan | null; frames: number;
    gain: number; emojiOf: Map<number, string>;
  } | null = null;

  /** Stellung des Schiebers (Sekunden im Hub). */
  private clock(): number {
    return ((this.now() / 1000) % PERIOD + PERIOD) % PERIOD;
  }

  constructor(random?: Random) {
    super({ minSeats: 1, maxSeats: MAX_SEATS }, random, SETTINGS);
  }

  /** Für Tests: Lage der Münzen setzen (x/y in Flächeneinheiten). */
  setCoins(coins: { x: number; y: number; gold?: boolean; z?: number; emoji?: string }[]): void {
    this.coins = coins.map((c) => ({ id: this.nextId++, x: c.x, y: c.y, vx: 0, vy: 0, gold: c.gold ?? false, z: c.z ?? 0, emoji: c.emoji }));
  }

  /** Für Tests: Bildchen der nächsten Einwürfe (null = keins), statt Zufall. */
  forceEmoji(...emoji: (string | null)[]): void {
    // Die nächste Münze steht im laufenden Spiel schon fest – der erste Wert ersetzt ihr Bildchen
    if (this.phase === 'playing' && emoji.length > 0) this.upcoming.emoji = emoji.shift() ?? undefined;
    this.forcedEmoji.push(...emoji);
  }

  /** Für Tests: welches Bonus-Ereignis als nächstes kommt, und wie weit die Leiste schon ist. */
  forceBonus(kind: BonusKind, count = BONUS_EVERY - 1): void {
    this.forcedBonus.push(kind);
    this.bonusCount = count;
  }

  /** Für Tests: legt fest, ob die nächsten Einwürfe golden sind. */
  forceGold(...gold: boolean[]): void {
    if (this.phase === 'playing' && gold.length > 0) this.upcoming.gold = gold.shift()!;
    this.forcedGold.push(...gold);
  }

  /** Würfelt die nächste Münze aus: ab und zu golden, ab und zu mit Bildchen (nie beides). */
  private rollNext(): void {
    const gold = this.forcedGold.length > 0 ? this.forcedGold.shift()! : this.random(0, GOLD_CHANCE) === 0;
    let emoji: string | undefined;
    if (this.forcedEmoji.length > 0) emoji = this.forcedEmoji.shift() ?? undefined;
    else if (!gold && this.random(0, EMOJI_CHANCE) === EMOJI_CHANCE - 1) emoji = EMOJIS[this.random(0, EMOJIS.length)];
    this.upcoming = { gold, emoji };
  }

  /** Die nächste Münze, wie sie eingeworfen wird (Goldrausch und 🍀 machen sie golden). */
  private nextCoin(): { gold: boolean; emoji: string | null } {
    const gold = this.upcoming.gold || this.goldRush > 0;
    return { gold, emoji: gold ? null : this.upcoming.emoji ?? null };
  }

  /** Für Tests: Münzvorrat eines Platzes setzen. */
  setSupply(seatId: string, coins: number): void {
    const p = this.players.get(seatId);
    if (p) p.coins = coins;
  }

  protected onStart(): void {
    this.players = new Map(this.seats.map((s) => [s.id, { coins: START_COINS, won: 0, refills: 0 }]));
    this.round = 1;
    this.lastDrop = null;
    this.live = null;
    this.busyUntil = 0;
    const mirror = this.random(0, 2) === 1;
    this.coins = startLayout().map(({ x, y, z }) => ({
      id: this.nextId++, x: mirror ? WIDTH - x : x, y, vx: 0, vy: 0, gold: false, z,
    }));
    // Ein paar Goldmünzen liegen schon da – verteilt über die Tiefe
    const byDepth = [...this.coins].sort((a, b) => a.y - b.y);
    for (let g = 0; g < START_GOLD; g++) {
      const band = Math.floor((byDepth.length * (g + 1)) / (START_GOLD + 1));
      byDepth[Math.min(byDepth.length - 1, band + this.random(0, 3))].gold = true;
    }
    // … und ein paar Münzen mit Bildchen
    for (let e = 0; e < START_EMOJIS; e++) {
      const plain = this.coins.filter((c) => !c.gold && !c.emoji);
      if (plain.length === 0) break;
      plain[this.random(0, plain.length)].emoji = EMOJIS[this.random(0, EMOJIS.length)];
    }
    this.bonusCount = 0;
    this.goldRush = 0;
    this.current = 0;
    this.rollNext();
    this.beginTurn();
  }

  override snapshot(): { data: unknown; summary: string } | null {
    if (this.phase !== 'playing') return null;
    const total = this.seats.reduce((sum, s) => sum + this.player(s.id).coins, 0);
    return {
      summary: `${total} ${total === 1 ? 'Münze' : 'Münzen'} · ${this.endless() ? `${this.player(this.seats[0].id).won} gewonnen` : `Runde ${this.round}`}`,
      data: {
        v: 1,
        rounds: this.settings.rounds,
        aim: this.settings.aim,
        rapid: this.settings.rapid,
        round: this.round,
        current: this.current,
        dropsLeft: this.dropsLeft,
        players: this.seats.map((s) => [this.player(s.id).coins, this.player(s.id).won, this.player(s.id).refills]),
        // Nach jedem Einwurf liegt alles still – Ort, Gold und Lage genügen
        coins: this.coins.map((c) => {
          const coin: (number | string)[] = [Math.round(c.x * 1e5) / 1e5, Math.round(c.y * 1e5) / 1e5, c.gold ? 1 : 0, c.z ?? 0];
          if (c.emoji) coin.push(c.emoji);
          return coin;
        }),
        bonus: [this.bonusCount, this.goldRush],
        next: [this.upcoming.gold ? 1 : 0, this.upcoming.emoji ?? ''],
      },
    };
  }

  override restore(raw: unknown): boolean {
    if (this.phase !== 'setup' || !raw || typeof raw !== 'object') return false;
    const d = raw as Record<string, unknown>;
    const whole = (v: unknown, min: number, max: number): v is number =>
      typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
    const within = (v: unknown, min: number, max: number): v is number =>
      typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
    if (d.v !== 1 || !Array.isArray(d.players) || !Array.isArray(d.coins)) return false;
    if (d.players.length !== this.seats.length || d.coins.length > 600) return false;
    if (!whole(d.round, 1, 1e7) || !whole(d.current, 0, this.seats.length - 1) || !whole(d.dropsLeft, 1, DROPS_PER_TURN)) return false;
    if (!d.players.every((p) => Array.isArray(p) && whole(p[0], 0, 1e7) && whole(p[1], 0, 1e9)
      && (p[2] === undefined || whole(p[2], 0, 1e6)))) return false;
    if (!d.coins.every((c) => Array.isArray(c) && within(c[0], 0, WIDTH) && within(c[1], 0, EDGE + 1)
      && (c[2] === 0 || c[2] === 1) && whole(c[3], 0, 2)
      && (c[4] === undefined || (EMOJIS as readonly unknown[]).includes(c[4])))) return false;
    const bonus = d.bonus === undefined ? [0, 0] : d.bonus;
    if (!Array.isArray(bonus) || !whole(bonus[0], 0, BONUS_EVERY - 1) || !whole(bonus[1], 0, 100)) return false;
    const next = d.next === undefined ? null : d.next;
    if (next !== null && !(Array.isArray(next) && (next[0] === 0 || next[0] === 1)
      && (next[1] === '' || (EMOJIS as readonly unknown[]).includes(next[1])))) return false;
    if (typeof d.rounds !== 'number' || this.setSetting('rounds', d.rounds) !== null) return false;
    if (d.aim !== undefined && (typeof d.aim !== 'number' || this.setSetting('aim', d.aim) !== null)) return false;
    if (d.rapid !== undefined && (typeof d.rapid !== 'number' || this.setSetting('rapid', d.rapid) !== null)) return false;
    const players = d.players as [number, number, number?][];
    // Ohne Münzen ist man nur im Endlos-Modus dran (dort gibt es neue)
    if (players[d.current][0] <= 0 && !this.endless()) return false;

    this.players = new Map(this.seats.map((s, i) => [s.id, { coins: players[i][0], won: players[i][1], refills: players[i][2] ?? 0 }]));
    this.coins = (d.coins as [number, number, 0 | 1, number, string?][]).map(([x, y, gold, z, emoji]) => ({
      id: this.nextId++, x, y, vx: 0, vy: 0, gold: gold === 1, z, emoji,
    }));
    this.bonusCount = bonus[0];
    this.goldRush = bonus[1];
    if (next) this.upcoming = { gold: next[0] === 1, emoji: (next[1] as string) || undefined };
    else this.rollNext();
    this.round = d.round;
    this.current = d.current;
    this.dropsLeft = d.dropsLeft;
    this.lastDrop = null;
    this.busyUntil = 0;
    this.live = null;
    this.phase = 'playing';
    return true;
  }

  protected onRestart(): void {
    this.coins = [];
    this.busyUntil = 0;
    this.live = null;
    this.lastDrop = null;
  }

  protected onEnd(): ActionResult {
    this.phase = 'finished';
    return null;
  }

  private player(seatId: string): PlayerState {
    return this.players.get(seatId)!;
  }

  /** Alleine am Automaten ist Endlos-Modus: keine Runden, kein Gewinnen oder Verlieren. */
  private endless(): boolean {
    return this.seats.length === 1;
  }

  /** Endlos-Modus: Münzen alle? Dann gibt es einen neuen Vorrat. */
  private refill(): ActionResult {
    if (!this.endless()) return 'Neue Münzen gibt es nur beim Alleinespielen.';
    const p = this.player(this.seats[0].id);
    if (p.coins > 0) return 'Du hast noch Münzen.';
    p.coins = START_COINS;
    p.refills++;
    return null;
  }

  /** Wer keine Münzen mehr hat, setzt aus; haben alle keine mehr, ist das Spiel vorbei. */
  private beginTurn(): void {
    if (this.endless()) {
      this.dropsLeft = DROPS_PER_TURN;
      return;
    }
    for (let tries = 0; tries < this.seats.length; tries++) {
      const seat = this.seats[this.current];
      if (this.player(seat.id).coins > 0) {
        this.dropsLeft = DROPS_PER_TURN;
        return;
      }
      this.advance();
      if (this.phase !== 'playing') return;
    }
    this.phase = 'finished';
  }

  /** Nächster Platz; nach dem letzten beginnt eine neue Runde (oder das Spiel endet). */
  private advance(): void {
    this.nextTurn();
    if (this.current === 0) {
      this.round++;
      const rounds = this.settings.rounds ?? 5;
      if (!this.endless() && rounds > 0 && this.round > rounds) this.phase = 'finished';
    }
  }

  move(type: unknown, payload: Record<string, unknown>): ActionResult {
    if (this.phase !== 'playing') return 'Das Spiel läuft nicht.';
    if (type === 'refill') return this.refill();
    if (type !== 'drop') return 'Unbekannter Spielzug.';
    let x = payload.x;
    if (this.settings.aim === 1) {
      // Pendel-Modus: Die Stelle ergibt sich aus dem Moment des Einwurfs. Der Client nennt den Moment,
      // den er gezeigt hat (bei langsamer Verbindung ist die Nachricht länger unterwegs) – er darf nur
      // nicht in der Zukunft und nicht zu lange her sein.
      const now = this.now();
      const t = payload.t;
      x = sweepAt(typeof t === 'number' && Number.isFinite(t) && t <= now + 250 && t >= now - SWEEP_SLACK_MS ? t : now);
    }
    if (typeof x !== 'number' || !Number.isFinite(x)) return 'Wohin soll die Münze?';
    // Wiederholter Versuch bei wackeliger Verbindung: Der Client nennt den Einwurf, den er zuletzt
    // gesehen hat. Ist inzwischen ein neuerer da, war der erste Versuch schon angekommen – nichts tun.
    if (typeof payload.seq === 'number' && payload.seq !== this.dropSeq) return null;
    return this.drop(x);
  }

  /** Was die gefallenen Münzen bringen – und wie viele Kleeblätter dabei waren. */
  private tally(falls: { id: number; gold: boolean; side: string }[], emojiOf: Map<number, string>) {
    let gain = 0;
    let lost = 0;
    let clovers = 0;
    const emojis: [number, string][] = [];
    for (const f of falls) {
      if (f.side !== 'front') {
        lost++;
        continue;
      }
      const e = emojiOf.get(f.id);
      gain += f.gold ? GOLD_VALUE : e === '💎' ? DIAMOND_VALUE : 1;
      if (e) emojis.push([f.id, e]);
      if (e === '🍀') clovers++;
    }
    return { gain, lost, clovers, emojis };
  }

  private drop(rawX: number): ActionResult {
    const seat = this.currentSeat()!;
    const p = this.player(seat.id);
    let at = this.now();
    let start = this.clock();
    let cut: LastDrop['cut'] = null;
    let carried: BoostSpan | null = null;
    // Die vorige Münze rollt noch?
    const live = this.live;
    if (live && this.settings.rapid === 1 && at < this.busyUntil) {
      // Schnellfeuer gilt nur im eigenen Zug – sonst bekäme der Nächste, was noch für den Vorigen fällt
      if (live.seatId !== seat.id) return 'Die Münzen rollen noch.';
      if (at - live.at < RAPID_GAP_MS) return 'Nicht so schnell.';
      // ein kleines Stück in der Zukunft: Die Antwort ist dann meist da, bevor die Anzeige den Schnitt erreicht
      const frame = Math.ceil(((at - live.at) / 1000) * FPS) + RAPID_LEAD_FRAMES;
      if (frame < live.frames - 1) {
        // Die laufende Bewegung bis zu diesem Bild nachrechnen; von dort geht es mit der neuen Münze weiter
        const steps = frame * FRAME_STEPS;
        const mid = live.pre.map((c) => ({ ...c }));
        const before = this.tally(simulate(mid, false, live.start, live.boost ?? 1, steps).falls, live.emojiOf);
        // Was erst später gefallen wäre, ist noch nicht gewonnen – das bringt (vielleicht) dieser Einwurf
        const all = this.tally(this.lastDrop!.recording.falls, live.emojiOf);
        if (p.coins - (live.gain - before.gain) <= 0) return 'Keine Münzen mehr.';
        p.coins -= live.gain - before.gain;
        p.won -= live.gain - before.gain;
        this.goldRush = Math.max(0, this.goldRush - (all.clovers - before.clovers));
        this.coins = mid;
        cut = { seq: this.lastDrop!.seq, frame, gain: before.gain };
        at = live.at + (frame * 1000) / FPS;
        start = ((phaseStep(live.start) + steps) * STEP) % PERIOD;
        // Ein laufender Kraftschub läuft weiter
        if (live.boost && live.boost.to > steps) carried = { factor: live.boost.factor, from: live.boost.from - steps, to: live.boost.to - steps };
      }
    }
    if (p.coins <= 0) return 'Keine Münzen mehr.';
    const x = clampDrop(rawX);
    // Die Münze steht schon fest (sie war beim Zielen zu sehen)
    const { gold, emoji: face } = this.nextCoin();
    const emoji = face ?? undefined;
    if (this.goldRush > 0) this.goldRush--;
    this.rollNext();
    p.coins--;
    const onBar = landsOnBar(start);
    this.coins.push({ id: this.nextId++, x, y: DROP_Y, vx: 0, vy: 0, gold, emoji: gold ? undefined : emoji, onBar });

    // Endlos-Modus: Jeder Einwurf füllt die Bonus-Leiste – ist sie voll, passiert etwas
    let bonus: BonusKind | null = null;
    let boost: LastDrop['boost'] = carried ? this.lastDrop!.boost : null;
    let span: BoostSpan | null = carried;
    if (this.endless() && ++this.bonusCount >= BONUS_EVERY) {
      this.bonusCount = 0;
      bonus = this.forcedBonus.shift() ?? BONUS_KINDS[this.random(0, BONUS_KINDS.length)];
      if (bonus === 'gold') this.goldRush += GOLD_RUSH;
      if (bonus === 'rain') {
        // Münzregen: weitere Münzen fallen neben der eingeworfenen hinten auf die Fläche
        const slots = Math.floor((DROP_MAX - DROP_MIN) / (2 * COIN_R + 0.01)) + 1;
        const free = Array.from({ length: slots }, (_, i) => DROP_MIN + (i * (DROP_MAX - DROP_MIN)) / (slots - 1))
          .filter((sx) => Math.abs(sx - x) >= 2 * COIN_R);
        for (let i = 0; i < RAIN_COINS && free.length > 0; i++) {
          const [sx] = free.splice(this.random(0, free.length), 1);
          this.coins.push({ id: this.nextId++, x: sx, y: DROP_Y, vx: 0, vy: 0, gold: false, onBar });
        }
      }
      if (bonus === 'power') {
        const w = boostWindow(start);
        boost = { from: at + w.from * 1000, to: at + w.to * 1000, factor: POWER_BOOST };
        span = boostSpan(start, POWER_BOOST);
      }
    }

    const emojiOf = new Map(this.coins.filter((c) => c.emoji).map((c) => [c.id, c.emoji!]));
    const pre = this.settings.rapid === 1 ? this.coins.map((c) => ({ ...c })) : null;
    const { falls, recording } = simulate(this.coins, true, start, span ?? 1);
    this.busyUntil = at + ((recording!.frames.length - 1) / FPS) * 1000;
    const { gain, lost, clovers, emojis } = this.tally(falls, emojiOf);
    // Kleeblatt: die nächste eingeworfene Münze ist golden
    this.goldRush += clovers;
    p.coins += gain;
    p.won += gain;
    this.live = pre && { seatId: seat.id, at, start, pre, boost: span, frames: recording!.frames.length, gain, emojiOf };
    this.lastDrop = { seq: ++this.dropSeq, seatId: seat.id, x, gold, gain, lost, at, recording: recording!, emojis, bonus, boost, cut };
    this.dropsLeft--;
    if (this.dropsLeft <= 0 || p.coins <= 0) {
      this.advance();
      if (this.phase === 'playing') this.beginTurn();
    }
    return null;
  }

  /** Computer: rechnet einige Einwurfstellen durch und nimmt zufällig eine der besten. */
  botStep(): ActionResult {
    const scores: { x: number; value: number }[] = [];
    const start = this.clock();
    for (let i = 0; i < BOT_CANDIDATES; i++) {
      const x = DROP_MIN + ((DROP_MAX - DROP_MIN) * i) / (BOT_CANDIDATES - 1);
      const trial = this.coins.map((c) => ({ ...c }));
      trial.push({ id: -1, x, y: DROP_Y, vx: 0, vy: 0, gold: false, onBar: landsOnBar(start) });
      const { falls } = simulate(trial, false, start);
      const value = falls.reduce((sum, f) => sum + (f.side === 'front' ? (f.gold ? GOLD_VALUE : 1) : 0), 0);
      scores.push({ x, value });
    }
    scores.sort((a, b) => b.value - a.value);
    const pick = scores[this.random(0, 3)];
    return this.drop(pick.x);
  }

  /** Nach einem Einwurf läuft beim Client die Wiedergabe – so lange wartet der Computer zusätzlich. */
  override botPauseMs(): number {
    return Math.max(0, this.busyUntil - this.now());
  }

  protected gameView(): MuenzschieberView {
    const playing = this.phase !== 'setup';
    const ranking = this.phase === 'finished'
      ? this.seats.map((s) => ({ seatId: s.id, total: this.player(s.id).coins })).sort((a, b) => b.total - a.total)
      : [];
    return {
      board: {
        width: WIDTH, edge: EDGE, coinR: COIN_R, gutter: GUTTER,
        pusherBack: PUSHER_BACK, pusherStroke: PUSHER_STROKE, period: PERIOD, fps: FPS,
        dropMin: DROP_MIN, dropMax: DROP_MAX, dropY: DROP_Y, teeter: TEETER,
      },
      clock: Math.round(this.clock() * 1000) / 1000,
      now: this.now(),
      round: this.round,
      rounds: this.settings.rounds ?? 5,
      endless: this.endless(),
      sweep: this.settings.aim === 1 ? SWEEP_PERIOD : 0,
      rapid: this.settings.rapid === 1,
      perTurn: DROPS_PER_TURN,
      dropsLeft: this.dropsLeft,
      goldValue: GOLD_VALUE,
      diamondValue: DIAMOND_VALUE,
      startCoins: START_COINS,
      coins: playing ? this.coins.map((c) => [c.id, Math.round(c.x * 1000), Math.round(c.y * 1000), c.gold ? 1 : 0, c.z ?? 0]) : [],
      emojis: playing ? Object.fromEntries(this.coins.filter((c) => c.emoji).map((c) => [c.id, c.emoji!])) : {},
      next: this.phase === 'playing' ? this.nextCoin() : null,
      bonus: playing && this.endless() ? { count: this.bonusCount, every: BONUS_EVERY, goldRush: this.goldRush } : null,
      players: Object.fromEntries(this.seats.map((s) => {
        const p = this.players.get(s.id) ?? { coins: START_COINS, won: 0, refills: 0 };
        return [s.id, { ...p, out: playing && p.coins <= 0 && !this.endless() }];
      })),
      lastDrop: this.lastDrop,
      ranking,
    };
  }
}
