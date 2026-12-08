// Kleine 2D-Physik für den Münzschieber: Münzen sind Kreise auf einer Fläche, von hinten schiebt
// eine Platte vor und zurück. Wer über die Vorderkante fällt, ist gewonnen; die Seitenrinnen
// am Rand der Vorderkante schlucken Münzen für den Automaten.
// Alles läuft mit festem Zeitschritt und ohne Zufall – dieselbe Lage ergibt immer dasselbe Ergebnis.

/** Breite der Spielfläche (x von 0 bis 1). */
export const WIDTH = 1;
/** Vorderkante (y wächst von hinten nach vorne). */
export const EDGE = 1.22;
export const COIN_R = 0.05;
/** Seitenrinnen: Münzen, die hier über die Kante fallen, gehören dem Automaten. */
export const GUTTER = 0.1;
/** Schieber: Vorderseite pendelt zwischen PUSHER_BACK und PUSHER_BACK + PUSHER_STROKE. */
export const PUSHER_BACK = 0.16;
export const PUSHER_STROKE = 0.24;
/** Ein Hub (vor und zurück) in Sekunden – so lange läuft ein Einwurf. */
export const PERIOD = 2.4;
export const STEP = 1 / 120;
/** Aufgezeichnete Bilder pro Sekunde für die Wiedergabe beim Client. */
export const FPS = 15;
/** Einwurf-Bereich (Mitte der Münze). */
export const DROP_MIN = COIN_R + 0.01;
export const DROP_MAX = WIDTH - COIN_R - 0.01;

export interface Coin {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  gold: boolean;
}

export type FallSide = 'front' | 'side';

export interface Fall {
  id: number;
  gold: boolean;
  side: FallSide;
  /** Bildnummer der Aufzeichnung, ab der die Münze weg ist. */
  frame: number;
}

export interface Recording {
  /** Münzen in der Reihenfolge der Bilder (nur die, die sich bewegen). */
  ids: number[];
  gold: number[];
  /**
   * Je Bild x,y der Münzen in Tausendsteln (flach: x0,y0,x1,y1,…). Das erste Bild absolut, jedes
   * weitere als Unterschied zum vorigen (meist 0 – spart viel). Gefallene bleiben auf ihrer letzten Lage.
   */
  frames: number[][];
  falls: Fall[];
}

/** Vorderseite des Schiebers zur Zeit t (Sekunden seit Hubbeginn): sanft vor und zurück. */
export function pusherAt(t: number): number {
  return PUSHER_BACK + (PUSHER_STROKE * (1 - Math.cos((2 * Math.PI * t) / PERIOD))) / 2;
}

function pusherSpeed(t: number): number {
  return ((PUSHER_STROKE * Math.PI) / PERIOD) * Math.sin((2 * Math.PI * t) / PERIOD);
}

const FRICTION = 9; // Bremsung pro Sekunde (Münzen gleiten kaum)
const ITERATIONS = 4;

/**
 * Rechnet einen Hub durch. `coins` wird verändert: gefallene Münzen werden entfernt.
 * Mit `record` entsteht die Aufzeichnung für die Wiedergabe.
 */
export function simulate(coins: Coin[], record = false): { falls: Fall[]; recording?: Recording } {
  const steps = Math.round(PERIOD / STEP);
  const every = Math.round(1 / (FPS * STEP)); // 120 / 15 = 8 Schritte je Bild
  const ids = coins.map((c) => c.id);
  const gold = coins.filter((c) => c.gold).map((c) => c.id);
  const frames: number[][] = [];
  const falls: Fall[] = [];
  const last = new Map<number, [number, number]>();
  const snapshot = () => {
    const live = new Map(coins.map((c) => [c.id, c]));
    frames.push(ids.flatMap((id) => {
      const c = live.get(id);
      const pos: [number, number] = c ? [Math.round(c.x * 1000), Math.round(c.y * 1000)] : last.get(id)!;
      last.set(id, pos);
      return pos;
    }));
  };
  if (record) snapshot();

  for (let s = 1; s <= steps; s++) {
    const t = s * STEP;
    const face = pusherAt(t);
    const push = pusherSpeed(t);
    // Gleiten und Bremsen
    const damp = Math.exp(-FRICTION * STEP);
    for (const c of coins) {
      c.x += c.vx * STEP;
      c.y += c.vy * STEP;
      c.vx *= damp;
      c.vy *= damp;
    }
    for (let it = 0; it < ITERATIONS; it++) {
      // Münzen untereinander: Überlappung auflösen, Schwung entlang der Stoßrichtung angleichen
      for (let i = 0; i < coins.length; i++) {
        const a = coins[i];
        for (let j = i + 1; j < coins.length; j++) {
          const b = coins[j];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const d2 = dx * dx + dy * dy;
          const min = 2 * COIN_R;
          if (d2 >= min * min) continue;
          const d = Math.sqrt(d2) || 1e-9;
          const nx = d2 === 0 ? 1 : dx / d;
          const ny = d2 === 0 ? 0 : dy / d;
          const overlap = (min - d) / 2;
          a.x -= nx * overlap;
          a.y -= ny * overlap;
          b.x += nx * overlap;
          b.y += ny * overlap;
          const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
          if (rel < 0) {
            const impulse = (rel * 1.1) / 2;
            a.vx += impulse * nx;
            a.vy += impulse * ny;
            b.vx -= impulse * nx;
            b.vy -= impulse * ny;
          }
        }
      }
      // Seitenwände und Schieber sind hart
      for (const c of coins) {
        if (c.x < COIN_R) { c.x = COIN_R; c.vx = Math.max(0, c.vx); }
        if (c.x > WIDTH - COIN_R) { c.x = WIDTH - COIN_R; c.vx = Math.min(0, c.vx); }
        if (c.y < face + COIN_R) {
          c.y = face + COIN_R;
          c.vy = Math.max(c.vy, push);
        }
      }
    }
    // Über die Vorderkante: Mitte hinter der Kante → fällt
    for (let i = coins.length - 1; i >= 0; i--) {
      const c = coins[i];
      if (c.y <= EDGE) continue;
      const frame = Math.ceil(s / every);
      falls.push({ id: c.id, gold: c.gold, side: c.x < GUTTER || c.x > WIDTH - GUTTER ? 'side' : 'front', frame });
      coins.splice(i, 1);
    }
    if (record && s % every === 0) snapshot();
  }
  for (const c of coins) {
    c.vx = 0;
    c.vy = 0;
  }
  if (!record) return { falls };
  // Nur Münzen aufzeichnen, die sich bewegt haben – die übrigen zeigt der Client an ihrer Stelle
  const moved = ids.map((_, i) => frames.some((f) => f[2 * i] !== frames[0][2 * i] || f[2 * i + 1] !== frames[0][2 * i + 1]));
  const keep = ids.map((_, i) => i).filter((i) => moved[i]);
  return {
    falls,
    recording: {
      ids: keep.map((i) => ids[i]),
      gold: gold.filter((id) => keep.some((i) => ids[i] === id)),
      frames: frames.map((f, k) => keep.flatMap((i) => k === 0
        ? [f[2 * i], f[2 * i + 1]]
        : [f[2 * i] - frames[k - 1][2 * i], f[2 * i + 1] - frames[k - 1][2 * i + 1]])),
      falls,
    },
  };
}

/** Freie Stelle für eine Münze? */
export function isFree(coins: readonly Coin[], x: number, y: number): boolean {
  return coins.every((c) => (c.x - x) ** 2 + (c.y - y) ** 2 >= (2 * COIN_R) ** 2);
}

export function clampDrop(x: number): number {
  return Math.min(DROP_MAX, Math.max(DROP_MIN, x));
}
