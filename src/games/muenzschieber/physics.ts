// Kleine Physik für den Münzschieber: Münzen sind Kreise auf einer Fläche, von hinten schiebt
// ununterbrochen ein Balken vor und zurück. Wer über die Vorderkante fällt, ist gewonnen; die
// Seitenrinnen am Rand der Vorderkante schlucken Münzen für den Automaten.
//
// Die Münzen liegen nicht nur flach nebeneinander:
// - Druck: Muss eine geschobene Münze zu viele andere auf einmal bewegen (volle Bahn, oder sie
//   klemmt zwischen zwei Bahnen), schiebt sie sich auf die Münzen vor ihr – eine Lage höher.
// - Obere Münzen fahren auf den unteren mit, werden vom Balken und von Münzen ihrer Lage
//   geschoben und rutschen herunter, sobald unter ihnen Platz ist.
// - Kante: Wer mit der Mitte knapp vor der Kante hängt, kippelt langsam nach vorne und fällt
//   erst etwas später – manchmal erst ein, zwei Hübe nach dem Einwurf.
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
/** Ein Hub (vor und zurück) in Sekunden. Der Schieber läuft ununterbrochen. */
export const PERIOD = 2.4;
/**
 * Hier fällt die eingeworfene Münze herunter – direkt vor dem Abstreifer. Steht der Schieber
 * gerade weiter vorne, landet sie oben auf dem Balken, fährt mit und wird beim Zurückfahren vom
 * Abstreifer heruntergestreift; dann schiebt der nächste Hub sie an.
 */
export const DROP_Y = PUSHER_BACK + 0.08;
export const STEP = 1 / 120;
/** Aufgezeichnete Bilder pro Sekunde für die Wiedergabe beim Client. */
export const FPS = 15;
/** Einwurf-Bereich (Mitte der Münze). */
export const DROP_MIN = COIN_R + 0.01;
export const DROP_MAX = WIDTH - COIN_R - 0.01;
/** Höchste Lage (0 = auf der Fläche): höchstens drei Münzen übereinander. */
export const MAX_Z = 2;
/**
 * So viel Last schiebt eine Münze vor sich her (alle Münzen, die sich mitbewegen müssten, anteilig
 * gezählt) – ist es mehr, schiebt sie sich obendrauf. So gewählt, dass das im vollen Automaten
 * etwa bei jedem vierten bis fünften Einwurf passiert.
 */
export const PUSH_LIMIT = 32;
/** Mitte so knapp vor der Kante → die Münze kippelt und rutscht langsam weiter. */
export const TEETER = 0.01;
const TEETER_SPEED = 0.005;
/** Eine obere Münze liegt auf, solange sie eine untere um mindestens so viel überdeckt. */
const LEAN = 0.01;

export interface Coin {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  gold: boolean;
  /** Münze mit Bildchen (z. B. „🚀“): fällt sie vorne, gibt es eine kleine Überraschung. */
  emoji?: string;
  /** Lage: 0 = auf der Fläche, 1 und 2 = auf anderen Münzen. */
  z?: number;
  /** Liegt oben auf dem Schieber (noch nicht auf der Fläche). */
  onBar?: boolean;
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
  /** Stellung des Schiebers (Sekunden im Hub) beim ersten Bild. */
  start: number;
  /** Münzen, die zuerst oben auf dem Balken liegen: [id, Bildnummer, ab der sie auf der Fläche sind]. */
  bar: [number, number][];
  /** Lage der Münzen (wie `ids`) im ersten Bild. */
  z: number[];
  /** Lagenwechsel: [Bildnummer, id, neue Lage] – hochgeschoben oder heruntergerutscht. */
  lifts: [number, number, number][];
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

/** Vorderseite des Schiebers zur Zeit t (Sekunden; 0 = ganz hinten): sanft vor und zurück. */
export function pusherAt(t: number): number {
  return PUSHER_BACK + (PUSHER_STROKE * (1 - Math.cos((2 * Math.PI * t) / PERIOD))) / 2;
}

function pusherSpeed(t: number): number {
  return ((PUSHER_STROKE * Math.PI) / PERIOD) * Math.sin((2 * Math.PI * t) / PERIOD);
}

/** Landet die Münze bei dieser Schieberstellung oben auf dem Balken? */
export function landsOnBar(t: number): boolean {
  return pusherAt(t) > DROP_Y;
}

const FRICTION = 9; // Bremsung pro Sekunde (Münzen gleiten kaum)
const ITERATIONS = 4;
const HUB = Math.round(PERIOD / STEP);
/** So lange nach dem vordersten Punkt des Schiebers rollen die Münzen noch aus. */
const SETTLE = 0.4;
/** Vorderster Punkt des Schiebers: was dahinter liegt, erwischt der nächste Hub. */
const REACH = PUSHER_BACK + PUSHER_STROKE + COIN_R;

/**
 * Frühestes Ende der Rechnung (in Schritten): nachdem die letzte Münze auf der Fläche liegt
 * (Schritt `landed`), fährt der Schieber noch einmal ganz vor – kurz danach ruht meist alles.
 */
function endAfter(landed: number): number {
  const k = Math.floor(landed / HUB);
  const peak = landed - k * HUB < HUB / 2 ? k * HUB + HUB / 2 : (k + 1) * HUB + HUB / 2;
  return peak + Math.round(SETTLE / STEP);
}

const dist2 = (a: Coin, b: Coin) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

/** Ruht alles? Nichts mehr in Reichweite des Schiebers, nichts kippelt, nichts rutscht. */
function atRest(coins: readonly Coin[]): boolean {
  return coins.every((c) => !c.onBar && c.y >= REACH - 0.006 && c.y <= EDGE - TEETER
    && Math.abs(c.vx) < 0.02 && Math.abs(c.vy) < 0.02);
}

/**
 * Druck in einer Lage, während der Schieber vorfährt: wer zu viel vor sich herschieben müsste,
 * schiebt sich stattdessen obendrauf (eine Lage höher, ein Stück auf die Münzen vor ihm).
 * Liefert die hochgeschobenen Münzen, jeweils mit der Münze, auf die sie sich schieben (die mit
 * der größten Last vor ihnen). Wo schon eine Münze darüberliegt, ist kein Platz – dort wird geschoben.
 */
function climbers(layer: Coin[], above: Coin[], face: number): [Coin, Coin][] {
  const sorted = [...layer].sort((a, b) => a.y - b.y);
  const ahead = new Map<Coin, Coin[]>(sorted.map((c) => [c, []]));
  const behind = new Map<Coin, number>();
  const touch = (2 * COIN_R + 0.004) ** 2;
  for (let i = 0; i < sorted.length; i++) {
    const lo = sorted[i];
    for (let j = i + 1; j < sorted.length; j++) {
      const hi = sorted[j];
      if (hi.y - lo.y > 2 * COIN_R + 0.004) break;
      const d2 = dist2(lo, hi);
      if (d2 >= touch) continue;
      // Kontakt nach vorne (nicht bloß seitlich daneben)
      if (hi.y - lo.y <= 0.25 * Math.sqrt(d2)) continue;
      ahead.get(lo)!.push(hi);
      behind.set(hi, (behind.get(hi) ?? 0) + 1);
    }
  }
  // Last von vorne nach hinten: jede Münze trägt sich selbst und anteilig alle, die sie schiebt
  const load = new Map<Coin, number>();
  const resist = new Map<Coin, number>();
  for (let i = sorted.length - 1; i >= 0; i--) {
    const c = sorted[i];
    let r = 0;
    for (const d of ahead.get(c)!) r += load.get(d)! / behind.get(d)!;
    resist.set(c, r);
    load.set(c, 1 + r);
  }
  // Wer wird gerade vom Schieber getrieben (direkt oder über andere Münzen)?
  const driven = new Set<Coin>();
  const up: [Coin, Coin][] = [];
  for (const c of sorted) {
    if (c.y <= face + COIN_R + 0.002) driven.add(c);
    if (!driven.has(c)) continue;
    const free = above.every((a) => dist2(a, c) >= (2 * COIN_R - 0.002) ** 2)
      && up.every(([a]) => dist2(a, c) >= (2 * COIN_R) ** 2);
    if (resist.get(c)! > PUSH_LIMIT && free) {
      // schiebt nicht weiter – die Münzen vor ihr bleiben liegen
      const onto = ahead.get(c)!.reduce((m, d) => (load.get(d)! / behind.get(d)! > load.get(m)! / behind.get(m)! ? d : m));
      up.push([c, onto]);
      continue;
    }
    for (const d of ahead.get(c)!) driven.add(d);
  }
  return up;
}

/**
 * Rechnet ab der Schieberstellung `start` (Sekunden im Hub), bis alles wieder ruht: Münzen auf dem
 * Balken werden abgestreift, der Schieber fährt danach mindestens einmal ganz vor. `coins` wird
 * verändert: gefallene Münzen werden entfernt. Mit `record` entsteht die Aufzeichnung für die Wiedergabe.
 */
/**
 * Kraftschub: Ein ganzer Hub des Schiebers reicht um den Faktor `boost` weiter. Er beginnt und endet
 * ganz hinten (dort steht der Schieber mit und ohne Schub gleich – kein Sprung): Schritte [von, bis].
 */
export function boostWindow(start: number): { from: number; to: number } {
  const first = Math.round((((start % PERIOD) + PERIOD) % PERIOD) / STEP);
  const from = Math.ceil(first / HUB) * HUB;
  return { from: (from - first) * STEP, to: (from - first + HUB) * STEP };
}

/** Schritte je aufgezeichnetem Bild. */
export const FRAME_STEPS = Math.round(1 / (FPS * STEP));

/** Stellung des Schiebers als Schrittnummer im Hub. */
export function phaseStep(start: number): number {
  return Math.round((((start % PERIOD) + PERIOD) % PERIOD) / STEP);
}

/** Kraftschub in Schritten ab Beginn der Rechnung (kann schon laufen: `from` negativ). */
export interface BoostSpan { factor: number; from: number; to: number }

/** Der Kraftschub-Hub, der zu einem Einwurf bei Schieberstellung `start` gehört. */
export function boostSpan(start: number, factor: number): BoostSpan {
  const first = phaseStep(start);
  const from = Math.ceil(first / HUB) * HUB - first;
  return { factor, from, to: from + HUB };
}

/**
 * `stop`: nach so vielen Schritten abbrechen (Schnellfeuer: die laufende Bewegung bis zum nächsten
 * Einwurf nachrechnen) – die Münzen behalten dann ihren Schwung.
 */
export function simulate(
  coins: Coin[], record = false, start = 0, boost: number | BoostSpan = 1, stop?: number,
): { falls: Fall[]; recording?: Recording } {
  for (const c of coins) c.z ??= 0;
  const first = phaseStep(start);
  const span = typeof boost === 'number' ? (boost === 1 ? null : boostSpan(start, boost)) : boost;
  const every = FRAME_STEPS; // 120 / 15 = 8 Schritte je Bild
  /** Ende auf ein volles Bild legen – das letzte Bild zeigt die Endlage. */
  const whole = (end: number) => first + Math.ceil((end - first) / every) * every;
  // Frühestes Ende; kippelt oder rutscht dann noch etwas, läuft es weiter (höchstens zwei Hübe länger)
  let earliest = whole(coins.some((c) => c.onBar) ? first + 3 * HUB : endAfter(first));
  // Kraftschub: genau ein Hub (von hinten bis wieder hinten) reicht weiter
  const reachAt = (step: number) => (span && step >= first + span.from && step <= first + span.to ? span.factor : 1);
  const faceAt = (step: number) => PUSHER_BACK + (pusherAt(step * STEP) - PUSHER_BACK) * reachAt(step);
  /** Mit Kraftschub läuft die Rechnung mindestens, bis der starke Hub vorbei ist. */
  const minEnd = span && span.to > 0 ? whole(first + span.to + Math.round(SETTLE / STEP)) : 0;
  const bar = new Map<number, number>(coins.filter((c) => c.onBar).map((c) => [c.id, 0]));
  const ids = coins.map((c) => c.id);
  const gold = coins.filter((c) => c.gold).map((c) => c.id);
  const z0 = coins.map((c) => c.z!);
  const lifts: [number, number, number][] = [];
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
  const damp = Math.exp(-FRICTION * STEP);
  const from = new Map<Coin, [number, number]>();
  /** Ruht gerade alles? Dann wird erst wieder gerechnet, wenn der Schieber eine Münze erreicht. */
  let calm = false;
  let nearest = 0;
  /** Münzpaare in der Nähe – nur alle paar Schritte neu gesucht (spart die meiste Rechenzeit). */
  let close: [Coin, Coin][] = [];
  let closeAge = Infinity;
  const supportR2 = (2 * COIN_R - LEAN) ** 2;

  for (let s = 1; ; s++) {
    if (stop !== undefined && s > stop) return { falls };
    const t = (first + s) * STEP;
    const face = faceAt(first + s);
    const push = pusherSpeed(t) * reachAt(first + s);
    const frame = Math.ceil(s / every);
    // Oben auf dem Balken: fährt mit, der Abstreifer hält sie hinten fest. Ist der Balken unter ihr
    // weggefahren, liegt sie auf der Fläche.
    if (coins.some((c) => c.onBar)) {
      const moved = face - faceAt(first + s - 1);
      for (const c of coins) {
        if (!c.onBar) continue;
        c.y = Math.max(DROP_Y, c.y + moved);
        if (c.y - COIN_R >= face) {
          c.onBar = false;
          c.vx = 0;
          c.vy = 0;
          calm = false;
          closeAge = Infinity;
          bar.set(c.id, frame);
        }
      }
      if (!coins.some((c) => c.onBar)) earliest = Math.min(earliest, whole(endAfter(first + s)));
    }
    if (calm && nearest >= face + COIN_R) {
      if (s % every !== 0) continue;
      if (record) snapshot();
      if (first + s >= Math.max(earliest, minEnd) && (atRest(coins) || first + s >= Math.max(earliest, minEnd) + 2 * HUB)) break;
      continue;
    }
    let changed = false;
    const layers: Coin[][] = Array.from({ length: MAX_Z + 1 }, () => []);
    for (const c of coins) if (!c.onBar) layers[c.z!].push(c);
    if (closeAge >= 6) {
      close = [];
      const reach = (2 * COIN_R + 0.06) ** 2;
      for (let i = 0; i < coins.length; i++) {
        if (coins[i].onBar) continue;
        for (let j = i + 1; j < coins.length; j++) if (!coins[j].onBar && dist2(coins[i], coins[j]) < reach) close.push([coins[i], coins[j]]);
      }
      closeAge = 0;
    }
    closeAge++;
    const same: [Coin, Coin][][] = layers.map(() => []);
    /** Paare aus oberer und der Münze eine Lage darunter. */
    const stacked: [Coin, Coin][] = [];
    for (const pair of close) {
      const dz = pair[0].z! - pair[1].z!;
      if (dz === 0) same[pair[0].z!].push(pair);
      else if (dz === 1) stacked.push(pair);
      else if (dz === -1) stacked.push([pair[1], pair[0]]);
    }
    // Worauf liegt jede obere Münze? (Stand zu Beginn des Schritts)
    const rests = new Map<Coin, Coin[]>();
    for (const [top, low] of stacked) {
      if (dist2(top, low) >= supportR2) continue;
      from.set(low, [low.x, low.y]);
      const list = rests.get(top);
      if (list) list.push(low);
      else rests.set(top, [low]);
    }

    for (let z = 0; z <= MAX_Z; z++) {
      const layer = layers[z];
      if (layer.length === 0) continue;
      // Gleiten und Bremsen; obere Münzen fahren zusätzlich auf ihrer Unterlage mit
      for (const c of layer) {
        c.x += c.vx * STEP;
        c.y += c.vy * STEP;
        c.vx *= damp;
        c.vy *= damp;
        if (Math.abs(c.vx) < 1e-4) c.vx = 0;
        if (Math.abs(c.vy) < 1e-4) c.vy = 0;
        // Kippelt an der Kante: rutscht langsam weiter nach vorne
        if (c.y > EDGE - TEETER) c.vy = Math.max(c.vy, TEETER_SPEED);
        const under = rests.get(c);
        if (under?.length) {
          let mx = 0;
          let my = 0;
          for (const d of under) {
            const [fx, fy] = from.get(d)!;
            mx += d.x - fx;
            my += d.y - fy;
          }
          c.x += mx / under.length;
          c.y += my / under.length;
        }
        if (c.vx !== 0 || c.vy !== 0) changed = true;
      }
      const pairs = same[z];
      for (let it = 0; it < ITERATIONS; it++) {
        // Münzen untereinander: Überlappung auflösen, Schwung entlang der Stoßrichtung angleichen
        for (const [a, b] of pairs) {
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const d2 = dx * dx + dy * dy;
          const min = 2 * COIN_R;
          if (d2 >= min * min) continue;
          const d = Math.sqrt(d2) || 1e-9;
          const nx = d2 === 0 ? 1 : dx / d;
          const ny = d2 === 0 ? 0 : dy / d;
          const overlap = (min - d) / 2;
          if (overlap > 1e-7) changed = true;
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
        // Seitenwände und Schieber sind hart (der Balken ist hoch genug für alle Lagen)
        for (const c of layer) {
          if (c.x < COIN_R) { c.x = COIN_R; c.vx = Math.max(0, c.vx); }
          if (c.x > WIDTH - COIN_R) { c.x = WIDTH - COIN_R; c.vx = Math.min(0, c.vx); }
          if (c.y < face + COIN_R) {
            c.y = face + COIN_R;
            c.vy = Math.max(c.vy, push);
            changed = true;
          }
        }
      }
    }

    // Über die Vorderkante: Mitte hinter der Kante → fällt
    for (let i = coins.length - 1; i >= 0; i--) {
      const c = coins[i];
      if (c.y <= EDGE) continue;
      falls.push({ id: c.id, gold: c.gold, side: c.x < GUTTER || c.x > WIDTH - GUTTER ? 'side' : 'front', frame });
      coins.splice(i, 1);
      layers[c.z!].splice(layers[c.z!].indexOf(c), 1);
      changed = true;
      closeAge = Infinity;
    }

    // Herunterrutschen: obere Münzen, unter denen nichts mehr liegt (von unten nach oben)
    const held = new Set<Coin>();
    if (closeAge !== Infinity) for (const [top, low] of stacked) if (dist2(top, low) < supportR2) held.add(top);
    for (let z = 1; z <= MAX_Z; z++) {
      for (const c of [...layers[z]]) {
        if (closeAge === Infinity ? layers[z - 1].some((d) => dist2(c, d) < supportR2) : held.has(c)) continue;
        c.z = z - 1;
        layers[z].splice(layers[z].indexOf(c), 1);
        layers[z - 1].push(c);
        lifts.push([frame, c.id, c.z]);
        changed = true;
      }
    }
    // Druck: wer beim Vorfahren zu viel schieben müsste, schiebt sich obendrauf
    if (push > 0 && s % 3 === 0) {
      for (let z = MAX_Z - 1; z >= 0; z--) {
        for (const [c, onto] of climbers(layers[z], layers[z + 1], face)) {
          c.z = z + 1;
          // ein Stück auf die Münze vor ihr
          const d = Math.sqrt(dist2(c, onto)) || 1;
          c.x += ((onto.x - c.x) / d) * 2 * LEAN;
          c.y += ((onto.y - c.y) / d) * 2 * LEAN;
          layers[z].splice(layers[z].indexOf(c), 1);
          layers[z + 1].push(c);
          lifts.push([frame, c.id, c.z]);
        changed = true;
        }
      }
    }

    calm = !changed;
    if (calm) nearest = coins.reduce((m, c) => (c.onBar ? m : Math.min(m, c.y)), Infinity);
    if (s % every !== 0) continue;
    if (record) snapshot();
    if (first + s >= Math.max(earliest, minEnd) && (atRest(coins) || first + s >= Math.max(earliest, minEnd) + 2 * HUB)) break;
  }
  for (const c of coins) {
    c.vx = 0;
    c.vy = 0;
  }
  if (!record) return { falls };
  // Nur Münzen aufzeichnen, die sich bewegt oder die Lage gewechselt haben – die übrigen zeigt der Client an ihrer Stelle
  const lifted = new Set(lifts.map(([, id]) => id));
  const keep = ids.map((_, i) => i).filter((i) => lifted.has(ids[i])
    || frames.some((f) => f[2 * i] !== frames[0][2 * i] || f[2 * i + 1] !== frames[0][2 * i + 1]));
  return {
    falls,
    recording: {
      start: first * STEP,
      bar: [...bar],
      ids: keep.map((i) => ids[i]),
      gold: gold.filter((id) => keep.some((i) => ids[i] === id)),
      z: keep.map((i) => z0[i]),
      lifts,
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

/** Pendel-Modus: So lange (Sekunden) braucht die Einwurfstelle einmal hin und zurück. */
export const SWEEP_PERIOD = 3.4;

/** Pendel-Modus: Einwurfstelle zur Zeit `ms` – wandert gleichmäßig von links nach rechts und zurück. */
export function sweepAt(ms: number): number {
  const p = (((ms / 1000) % SWEEP_PERIOD) + SWEEP_PERIOD) % SWEEP_PERIOD / SWEEP_PERIOD;
  const k = p < 0.5 ? 2 * p : 2 - 2 * p;
  return DROP_MIN + k * (DROP_MAX - DROP_MIN);
}

export function clampDrop(x: number): number {
  return Math.min(DROP_MAX, Math.max(DROP_MIN, x));
}
