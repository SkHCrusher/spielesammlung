// „Münzschieber“: alle spielen reihum am selben Automaten. Pro Zug drei Münzen einwerfen; was
// der Schieber vorne über die Kante drückt, gehört dir. Was du nur nach vorne schiebst, räumt
// vielleicht der Nächste ab. Goldmünzen zählen 5. Die Physik rechnet der Server (physics.ts),
// der Client spielt die aufgezeichneten Bilder nur ab.

import type { ActionResult, Random, SettingSpec } from '../table.js';
import { TableGame } from '../table.js';
import {
  clampDrop, COIN_R, DROP_MAX, DROP_MIN, DROP_Y, EDGE, FPS, GUTTER, isFree, landsOnBar, PERIOD, PUSHER_BACK,
  PUSHER_STROKE, simulate, TEETER, WIDTH, type Coin, type Recording,
} from './physics.js';

export const START_COINS = 20;
export const DROPS_PER_TURN = 3;
export const GOLD_VALUE = 5;
/** Chance (1 zu …), dass die eingeworfene Münze golden ist. */
export const GOLD_CHANCE = 6;
const START_GOLD = 4;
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
];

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
  perTurn: number;
  dropsLeft: number;
  goldValue: number;
  startCoins: number;
  /** Münzen auf der Fläche: [id, x, y, gold, Lage] mit x/y in Tausendsteln; Lage 0 = unten. */
  coins: [number, number, number, 0 | 1, number][];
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
  /** Uhr des Schiebers (Millisekunden) – in Tests ersetzbar. */
  now: () => number = Date.now;
  /** Bis dahin (Uhrzeit) läuft die Wiedergabe des letzten Einwurfs beim Client. */
  private busyUntil = 0;

  /** Stellung des Schiebers (Sekunden im Hub). */
  private clock(): number {
    return ((this.now() / 1000) % PERIOD + PERIOD) % PERIOD;
  }

  constructor(random?: Random) {
    super({ minSeats: 1, maxSeats: MAX_SEATS }, random, SETTINGS);
  }

  /** Für Tests: Lage der Münzen setzen (x/y in Flächeneinheiten). */
  setCoins(coins: { x: number; y: number; gold?: boolean; z?: number }[]): void {
    this.coins = coins.map((c) => ({ id: this.nextId++, x: c.x, y: c.y, vx: 0, vy: 0, gold: c.gold ?? false, z: c.z ?? 0 }));
  }

  /** Für Tests: legt fest, ob die nächsten Einwürfe golden sind. */
  forceGold(...gold: boolean[]): void {
    this.forcedGold.push(...gold);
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
    this.current = 0;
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
        round: this.round,
        current: this.current,
        dropsLeft: this.dropsLeft,
        players: this.seats.map((s) => [this.player(s.id).coins, this.player(s.id).won, this.player(s.id).refills]),
        // Nach jedem Einwurf liegt alles still – Ort, Gold und Lage genügen
        coins: this.coins.map((c) => [Math.round(c.x * 1e5) / 1e5, Math.round(c.y * 1e5) / 1e5, c.gold ? 1 : 0, c.z ?? 0]),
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
      && (c[2] === 0 || c[2] === 1) && whole(c[3], 0, 2))) return false;
    if (typeof d.rounds !== 'number' || this.setSetting('rounds', d.rounds) !== null) return false;
    const players = d.players as [number, number, number?][];
    // Ohne Münzen ist man nur im Endlos-Modus dran (dort gibt es neue)
    if (players[d.current][0] <= 0 && !this.endless()) return false;

    this.players = new Map(this.seats.map((s, i) => [s.id, { coins: players[i][0], won: players[i][1], refills: players[i][2] ?? 0 }]));
    this.coins = (d.coins as [number, number, 0 | 1, number][]).map(([x, y, gold, z]) => ({
      id: this.nextId++, x, y, vx: 0, vy: 0, gold: gold === 1, z,
    }));
    this.round = d.round;
    this.current = d.current;
    this.dropsLeft = d.dropsLeft;
    this.lastDrop = null;
    this.busyUntil = 0;
    this.phase = 'playing';
    return true;
  }

  protected onRestart(): void {
    this.coins = [];
    this.busyUntil = 0;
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
    const x = payload.x;
    if (typeof x !== 'number' || !Number.isFinite(x)) return 'Wohin soll die Münze?';
    return this.drop(x);
  }

  private drop(rawX: number): ActionResult {
    const seat = this.currentSeat()!;
    const p = this.player(seat.id);
    if (p.coins <= 0) return 'Keine Münzen mehr.';
    const x = clampDrop(rawX);
    const gold = this.forcedGold.length > 0 ? this.forcedGold.shift()! : this.random(0, GOLD_CHANCE) === 0;
    p.coins--;
    const at = this.now();
    const start = this.clock();
    this.coins.push({ id: this.nextId++, x, y: DROP_Y, vx: 0, vy: 0, gold, onBar: landsOnBar(start) });
    const { falls, recording } = simulate(this.coins, true, start);
    this.busyUntil = at + ((recording!.frames.length - 1) / FPS) * 1000;
    let gain = 0;
    let lost = 0;
    for (const f of falls) {
      if (f.side === 'front') gain += f.gold ? GOLD_VALUE : 1;
      else lost++;
    }
    p.coins += gain;
    p.won += gain;
    this.lastDrop = { seq: ++this.dropSeq, seatId: seat.id, x, gold, gain, lost, at, recording: recording! };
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
      perTurn: DROPS_PER_TURN,
      dropsLeft: this.dropsLeft,
      goldValue: GOLD_VALUE,
      startCoins: START_COINS,
      coins: playing ? this.coins.map((c) => [c.id, Math.round(c.x * 1000), Math.round(c.y * 1000), c.gold ? 1 : 0, c.z ?? 0]) : [],
      players: Object.fromEntries(this.seats.map((s) => {
        const p = this.players.get(s.id) ?? { coins: START_COINS, won: 0, refills: 0 };
        return [s.id, { ...p, out: playing && p.coins <= 0 && !this.endless() }];
      })),
      lastDrop: this.lastDrop,
      ranking,
    };
  }
}
