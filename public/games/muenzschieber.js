// Spielmodul „Münzschieber“: zeichnet den Automaten auf ein Canvas, lässt zielen und einwerfen und
// spielt die vom Server gerechneten Bewegungen ab. Physik und Regeln stecken in src/games/muenzschieber.

(() => {
  const RULES = `
    <ul>
      <li><b>Ziel:</b> Am Ende die meisten Münzen haben. Alle starten mit 20 Münzen.</li>
      <li><b>Dein Zug:</b> Wirf nacheinander <b>drei Münzen</b> ein. Tippe oder wische über den Automaten, um die Einwurfstelle zu wählen, dann „Einwerfen“.</li>
      <li><b>Einwurf „Pendelt“</b> (in der Lobby einstellbar): Die Einwurfstelle wandert von selbst hin und her – du bestimmst nur den Moment.</li>
      <li><b>Schnellfeuer</b> (in der Lobby einstellbar): Du kannst die nächste Münze schon einwerfen, während die vorige noch rollt – mit mehreren nur innerhalb deines Zugs.</li>
      <li>Hinten fährt der <b>Schieber</b> ständig vor und zurück und drückt die Münzen nach vorne. Was vorne über die Kante fällt, gehört dir.</li>
      <li>Landet deine Münze oben auf dem Balken, fährt sie mit – beim Zurückfahren streift der Abstreifer sie herunter, dann wird sie angeschoben.</li>
      <li><b>Alleine spielen:</b> Endlos-Modus – keine Runden, kein Gewinnen oder Verlieren. Du wirfst eine Münze nach der anderen ein; sind alle weg, holst du dir neue 20. Schluss ist, wenn du „Spiel beenden“ wählst. Dein Stand wird nach jedem Einwurf gespeichert – du kannst später weiterspielen.</li>
      <li>Fällt eine Münze ganz links oder rechts in die <b>rote Rinne</b>, behält sie der Automat.</li>
      <li><b>Goldmünzen</b> zählen 5. Manchmal ist auch deine eingeworfene Münze golden – welche Münze als nächste fällt, siehst du schon beim Zielen.</li>
      <li><b>Münzen mit Bildchen</b> (🎉 🌈 🐸 🚀 👻 💎 🍀) tauchen ab und zu auf. Fällt eine vorne in den Gewinn, gibt es eine kleine Überraschung – 💎 zählt 10, nach 🍀 ist deine nächste Münze golden.</li>
      <li><b>Bonus</b> (alleine): Jeder Einwurf füllt die Bonus-Leiste. Nach 25 Einwürfen passiert etwas: <b>Münzregen</b> (6 Münzen fallen zusätzlich auf die Fläche), <b>Goldrausch</b> (deine nächsten 5 Münzen sind golden) oder <b>Kraftschub</b> (der Schieber fährt einmal viel weiter vor).</li>
      <li>Alle spielen am <b>selben Automaten</b>: Was du nur nach vorne schiebst, räumt vielleicht der Nächste ab.</li>
      <li><b>Spielende</b> (mit mehreren): nach der eingestellten Rundenzahl. Wer keine Münzen mehr hat, setzt aus.</li>
    </ul>`;

  const TEMPLATE = `
    <div class="ms-layout" id="ms-layout">
      <div class="fold-a">
        <div class="ms-players" id="ms-players"></div>
        <div class="ms-cabinet" id="ms-cabinet">
          <canvas class="ms-canvas" id="ms-canvas" aria-label="Münzschieber-Automat"></canvas>
          <div class="ms-pops" id="ms-pops" aria-hidden="true"></div>
          <div class="ms-fxs" id="ms-fxs" aria-hidden="true"></div>
        </div>
      </div>
      <div class="fold-b">
        <div class="ms-controls" id="ms-controls"></div>
        <p class="ms-foot" id="ms-foot"></p>
      </div>
      <div class="sync-veil" role="status">Verbinde …</div>
    </div>`;

  /** Unterhalb der Kante: Schale, in die die Münzen fallen (in Flächeneinheiten). */
  const TRAY = 0.12;
  const LANDSCAPE = '(orientation: landscape) and (max-height: 520px) and (min-width: 560px)';

  let app;
  let room;
  let game;
  let canvas;
  let ctx;
  let size = { w: 0, h: 0, scale: 1, dpr: 1 };
  const aims = {}; // Einwurfstelle je Platz (0–1)
  /** Bildchen je Münze (id → Emoji) – bleibt bekannt, auch wenn die Münze schon gefallen ist. */
  const emojiOf = new Map();
  /** Münzen, die schon auf der Fläche zu sehen waren – alles andere fällt bei der Wiedergabe neu herein. */
  const known = new Set();
  const FX = { '🎉': 'burst', '🌈': 'sweep', '🐸': 'hop', '🚀': 'launch', '👻': 'float', '💎': 'shine', '🍀': 'shine' };
  const BONUS_TEXT = {
    rain: '🌧️ Münzregen! Sechs Münzen extra',
    gold: '✨ Goldrausch! Die nächsten fünf Münzen sind golden',
    power: '💪 Kraftschub! Der Schieber räumt ab',
  };
  /** Abzuspielende Einwürfe: { drop, coins } – coins = Lage nach dem Einwurf (für ruhende Münzen). */
  let queue = [];
  let playing = null; // { drop, coins, start, positions, falls, done }
  let lastSeq = null;
  let raf = 0;
  /**
   * Abstand der eigenen Uhr zur Serverzeit (performance.now() − Serverzeit). Schieber und Wiedergabe
   * hängen an der Serverzeit – so sehen alle Geräte im selben Moment dasselbe Bild.
   */
  let clockOffset = null;
  let idleRaf = 0;
  let tipShown = false;
  /**
   * Eigener Einwurf unterwegs zum Server: { x, seq, tries }. Die Münze liegt so lange schon an der
   * Einwurfstelle – auch wenn die Antwort auf sich warten lässt.
   */
  let sending = null;
  /**
   * Anzeige-Uhr (Serverzeit, ms): an ihr hängen Schieber und Wiedergabe. Meist gleich der Serverzeit;
   * bei langsamer Verbindung läuft sie kurz hinterher, damit nichts springt (siehe displayNow).
   */
  let shown = null;
  let shownAt = 0;
  /** Noch nicht gezeigte Veränderungen je Platz (Gewinne, die erst beim Fallen sichtbar werden). */
  const pending = {};

  const $ = (id) => document.getElementById(id);
  const esc = (s) => app.esc(s);
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---- Zeichnen ---------------------------------------------------------------------------------

  function resize() {
    if (!canvas) return;
    const b = game?.board;
    if (!b) return;
    const cabinet = $('ms-cabinet');
    const pad = parseFloat(getComputedStyle(cabinet).paddingLeft) || 0;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const ratio = (b.edge + TRAY) / b.width;
    let w;
    let h;
    const half = cabinet.parentElement;
    if (document.documentElement.classList.contains('fold') && half.clientHeight > 0) {
      // Klappmodus: Der Automat passt samt Namensleiste in die obere Hälfte
      w = Math.min(560, half.clientWidth - 24) - 2 * pad;
      h = w * ratio;
      const maxH = Math.max(140, half.clientHeight - 20 - $('ms-players').offsetHeight - 10 - 2 * pad);
      if (h > maxH) { h = maxH; w = h / ratio; }
    } else if (matchMedia(LANDSCAPE).matches) {
      // Quer: die Höhe bestimmt die Größe, der Automat steht links
      h = Math.max(120, cabinet.clientHeight - 2 * pad);
      w = h / ratio;
    } else {
      // Hoch: Breite füllen, aber so niedrig, dass Spieler, Automat und Bedienung ohne Scrollen passen
      w = $('ms-layout').clientWidth - 2 * pad;
      h = w * ratio;
      const maxH = Math.max(260, window.innerHeight - 306);
      if (h > maxH) { h = maxH; w = h / ratio; }
    }
    if (Math.abs(w - size.w) < 0.5 && Math.abs(h - size.h) < 0.5 && dpr === size.dpr) return paint();
    size = { w, h, scale: w / b.width, dpr };
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    paint();
  }

  const X = (x) => x * size.scale;
  const Y = (y) => y * size.scale;

  function pusherAt(t) {
    const b = game.board;
    // Kraftschub: einen Hub lang reicht der Schieber weiter (beginnt und endet ganz hinten)
    const boost = (playing?.drop ?? game.lastDrop)?.boost;
    const now = boost ? displayNow() : 0;
    const reach = boost && now >= boost.from && now <= boost.to ? boost.factor : 1;
    return b.pusherBack + (reach * b.pusherStroke * (1 - Math.cos((2 * Math.PI * t) / b.period))) / 2;
  }

  const stamps = new Map();
  /**
   * Bildchen als Prägung: das Emoji einmal klein zeichnen und einfärben – `face` in Lila-Tönen nach
   * Helligkeit (so bleiben Augen, Kanten usw. erkennbar), `light`/`dark` als einfarbige Umrisse für
   * den Rand der Prägung.
   */
  function embossed(emoji, px) {
    const key = `${emoji}:${px}`;
    if (stamps.has(key)) return stamps.get(key);
    const make = () => Object.assign(document.createElement('canvas'), { width: px, height: px });
    const face = make();
    const c = face.getContext('2d', { willReadFrequently: true });
    c.font = `${Math.round(px * 0.8)}px system-ui, "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(emoji, px / 2, px / 2 + px * 0.05);
    const img = c.getImageData(0, 0, px, px);
    const d = img.data;
    // Helligkeit auf den Bereich des Bildchens spreizen, damit jedes genug Zeichnung behält
    let lo = 255;
    let hi = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 40) continue;
      const l = 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2];
      lo = Math.min(lo, l);
      hi = Math.max(hi, l);
    }
    const span = Math.max(1, hi - lo);
    for (let i = 0; i < d.length; i += 4) {
      const k = (0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2] - lo) / span;
      // dunkel (#2c1560) → hell (#b79cf5): bleibt im Ton der Münze
      d[i] = 44 + k * 139;
      d[i + 1] = 21 + k * 135;
      d[i + 2] = 96 + k * 149;
    }
    c.putImageData(img, 0, 0);
    const solid = (color) => {
      const s = make();
      const sc = s.getContext('2d');
      sc.drawImage(face, 0, 0);
      sc.globalCompositeOperation = 'source-in';
      sc.fillStyle = color;
      sc.fillRect(0, 0, px, px);
      return s;
    };
    const stamp = { px, face, light: solid('rgba(214, 196, 255, .75)'), dark: solid('rgba(18, 6, 44, .8)') };
    stamps.set(key, stamp);
    return stamp;
  }

  /** z = Lage: obere Münzen liegen etwas höher (nach oben versetzt, minimal größer) und werfen einen Schatten. */
  function drawCoin(x, y, gold, alpha = 1, scale = 1, z = 0, emoji = null) {
    const r = X(game.board.coinR) * scale * (1 + z * 0.04);
    const cx = X(x);
    const cy = Y(y) - z * r * 0.22;
    ctx.globalAlpha = alpha;
    if (z > 0) {
      ctx.fillStyle = 'rgba(8, 9, 40, .42)';
      ctx.beginPath();
      ctx.arc(cx + r * 0.1, cy + r * (0.3 + z * 0.16), r * 1.04, 0, Math.PI * 2);
      ctx.fill();
    }
    // Kante (etwas dicker nach unten – wirkt wie eine liegende Münze)
    const marked = !!emoji && !gold;
    ctx.fillStyle = gold ? '#9a6a12' : marked ? '#241046' : '#6d7480';
    ctx.beginPath();
    ctx.arc(cx, cy + r * 0.16, r, 0, Math.PI * 2);
    ctx.fill();
    const g = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.1, cx, cy, r);
    if (gold) { g.addColorStop(0, '#fff3b0'); g.addColorStop(0.55, '#f2c14e'); g.addColorStop(1, '#c48a1a'); }
    // Münzen mit Bildchen sind dunkel-lila
    else if (marked) { g.addColorStop(0, '#9a7be0'); g.addColorStop(0.55, '#5b3aa8'); g.addColorStop(1, '#371f72'); }
    else { g.addColorStop(0, '#ffffff'); g.addColorStop(0.55, '#c9ced6'); g.addColorStop(1, '#8b939f'); }
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = gold ? 'rgba(120, 80, 0, .55)' : marked ? 'rgba(22, 8, 52, .6)' : 'rgba(60, 66, 76, .45)';
    ctx.lineWidth = Math.max(1, r * 0.1);
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.72, 0, Math.PI * 2);
    ctx.stroke();
    if (gold && r > 7) {
      ctx.fillStyle = 'rgba(110, 70, 0, .85)';
      ctx.font = `800 ${Math.round(r * 0.95)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(game.goldValue), cx, cy + r * 0.05);
    }
    if (marked && r > 5) {
      // Das Bildchen ist in die Münze geprägt: einfarbig, mit hellem Rand oben links und Schatten unten rechts
      const stamp = embossed(emoji, Math.round(r * 1.2 * size.dpr));
      const w = stamp.px / size.dpr;
      const o = Math.max(0.6, r * 0.05);
      ctx.drawImage(stamp.dark, cx - w / 2 + o, cy - w / 2 + o, w, w);
      ctx.drawImage(stamp.light, cx - w / 2 - o, cy - w / 2 - o, w, w);
      ctx.drawImage(stamp.face, cx - w / 2, cy - w / 2, w, w);
    }
    ctx.globalAlpha = 1;
  }

  function paint() {
    if (!ctx || !game?.board) return;
    const b = game.board;
    ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);

    // Spielfläche
    const felt = ctx.createLinearGradient(0, 0, 0, Y(b.edge));
    felt.addColorStop(0, '#191c5e');
    felt.addColorStop(1, '#2c3394');
    ctx.fillStyle = felt;
    ctx.fillRect(0, 0, X(b.width), Y(b.edge));
    // feine Rillen im Boden
    ctx.strokeStyle = 'rgba(255, 255, 255, .05)';
    ctx.lineWidth = 1;
    for (let y = 0.1; y < b.edge; y += 0.1) {
      ctx.beginPath();
      ctx.moveTo(0, Y(y));
      ctx.lineTo(X(b.width), Y(y));
      ctx.stroke();
    }

    // Schale unter der Kante: Mitte gewinnt, Rinnen links/rechts für den Automaten
    const trayTop = Y(b.edge);
    const trayH = Y(TRAY);
    const win = ctx.createLinearGradient(0, trayTop, 0, trayTop + trayH);
    win.addColorStop(0, '#5a3d0a');
    win.addColorStop(1, '#2b1d05');
    ctx.fillStyle = win;
    ctx.fillRect(X(b.gutter), trayTop, X(b.width - 2 * b.gutter), trayH);
    ctx.fillStyle = '#6e1020';
    ctx.fillRect(0, trayTop, X(b.gutter), trayH);
    ctx.fillRect(X(b.width - b.gutter), trayTop, X(b.gutter), trayH);
    ctx.fillStyle = 'rgba(255, 211, 77, .85)';
    ctx.font = `800 ${Math.max(9, Math.round(trayH * 0.32))}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('GEWINN', X(b.width / 2), trayTop + trayH * 0.55);
    // Vorderkante
    ctx.fillStyle = '#d9a43a';
    ctx.fillRect(0, trayTop - 2, X(b.width), 4);
    // Rinnen auf der Fläche andeuten
    ctx.fillStyle = 'rgba(200, 33, 61, .28)';
    ctx.fillRect(0, Y(b.edge - 0.06), X(b.gutter), Y(0.06));
    ctx.fillRect(X(b.width - b.gutter), Y(b.edge - 0.06), X(b.gutter), Y(0.06));

    // Münzen (die auf dem Balken kommen erst nach dem Schieber dran)
    const t = phase();
    const coins = playing ? playing.view : staticCoins();
    // von unten nach oben; in einer Lage von hinten nach vorne. An der Kante kippeln sie.
    const order = coins.filter((c) => !c.fallen && !c.onBar).sort((p, q) => (p.z - q.z) || (p.y - q.y));
    const wobble = reduced() ? 0 : Math.sin(serverNow() / 55);
    for (const c of order) {
      const teeter = c.y > b.edge - b.teeter;
      drawCoin(c.x + (teeter ? wobble * 0.004 : 0), c.y, c.gold, c.alpha ?? 1, c.scale ?? 1, c.z, emojiOf.get(c.id));
    }
    // Fallende Münzen rutschen in die Schale bzw. Rinne
    if (playing) {
      for (const f of playing.fallen) {
        const k = Math.min(1, (playing.t - f.at) / 0.45);
        if (k >= 1) continue;
        drawCoin(f.x, b.edge + TRAY * 0.15 + k * TRAY * 0.55, f.gold, 1 - k * 0.7, 1 - k * 0.25, 0, f.emoji);
      }
    }

    // Schieber (liegt über den Münzen dahinter)
    const face = pusherAt(t);
    const brass = ctx.createLinearGradient(0, 0, 0, Y(face));
    brass.addColorStop(0, '#6b4a12');
    brass.addColorStop(0.7, '#c9962e');
    brass.addColorStop(1, '#f2c14e');
    ctx.fillStyle = brass;
    ctx.fillRect(0, 0, X(b.width), Y(face));
    ctx.fillStyle = 'rgba(0, 0, 0, .25)';
    ctx.fillRect(0, Y(face) - 3, X(b.width), 3);
    ctx.strokeStyle = 'rgba(255, 255, 255, .25)';
    for (let x = 0.08; x < b.width; x += 0.12) {
      ctx.beginPath();
      ctx.moveTo(X(x), Y(0.02));
      ctx.lineTo(X(x), Y(face) - 6);
      ctx.stroke();
    }

    // Abstreifer: hält Münzen fest, wenn der Balken zurückfährt
    const rail = Y(b.dropY - b.coinR);
    ctx.fillStyle = 'rgba(20, 12, 2, .55)';
    ctx.fillRect(0, rail - 5, X(b.width), 5);
    ctx.fillStyle = 'rgba(255, 236, 170, .55)';
    ctx.fillRect(0, rail - 5, X(b.width), 1.5);
    for (const c of coins) if (c.onBar && !c.fallen) drawCoin(c.x, c.y, c.gold, c.alpha ?? 1, c.scale ?? 1, 0, emojiOf.get(c.id));

    // Zielhilfe: wo die nächste Münze landet
    const aim = currentAim();
    // Eigener Einwurf unterwegs: die Münze liegt schon da und wartet (leichtes Pulsieren = „kommt gleich“)
    if (sending) {
      const wait = (performance.now() - sending.since) / 1000;
      const pulse = reduced() ? 0 : Math.sin(wait * 7) * 0.04;
      const plop = reduced() ? 1 : 1 + 0.35 * Math.max(0, 1 - wait / 0.16);
      drawCoin(sending.x, b.dropY, sending.gold, 1, plop + pulse, 0, sending.emoji);
    } else if (aim !== null && dropReady()) {
      const nextCoin = game.next ?? { gold: false, emoji: null };
      ctx.setLineDash([4, 5]);
      ctx.strokeStyle = 'rgba(255, 211, 77, .7)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(X(aim), Y(b.dropY));
      ctx.lineTo(X(aim), Y(b.pusherBack + b.pusherStroke + 0.3));
      ctx.stroke();
      ctx.setLineDash([]);
      // Die Münze sieht schon so aus, wie sie gleich fällt (golden, mit Bildchen)
      drawCoin(aim, b.dropY, nextCoin.gold, 0.9, 1, 0, nextCoin.emoji);
      ctx.strokeStyle = '#ffd34d';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(X(aim), Y(b.dropY), X(b.coinR) + 3, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  /** Serverzeit jetzt (ms), geschätzt. */
  function serverNow() {
    // Genau: der Uhrenabgleich der App. Bis der steht, die Schätzung aus den Spielnachrichten.
    return app?.serverNow?.() ?? performance.now() - (clockOffset ?? 0);
  }

  /**
   * Zeit, die gerade gezeigt wird (Serverzeit, ms). Normalerweise die Serverzeit selbst. Während ein
   * eigener Einwurf unterwegs ist, läuft sie mit halbem Tempo: Der Server stempelt den Einwurf etwa
   * auf halbem Weg (hin), die Antwort braucht noch einmal so lang (zurück) – so steht die Anzeige bei
   * der Ankunft ziemlich genau am Zeitpunkt des Einwurfs und die Münze rollt von Anfang an los, statt
   * mitten in der Bewegung aufzutauchen. Danach holt die Anzeige unauffällig wieder auf.
   */
  function displayNow() {
    const real = serverNow();
    const now = performance.now();
    if (shown === null || reduced()) shown = real;
    else shown = Math.min(real, shown + Math.max(0, now - shownAt) * (sending ? 0.5 : CATCH_UP));
    shownAt = now;
    // Weit zurück und nichts läuft? Um ganze Hübe vorspringen – der Schieber steht dann gleich, man sieht nichts.
    const periodMs = (game?.board?.period ?? 0) * 1000;
    if (periodMs && !playing && !sending && queue.length === 0 && real - shown > periodMs) shown += Math.floor((real - shown) / periodMs) * periodMs;
    return shown;
  }

  /** Stellung des Schiebers jetzt (Sekunden im Hub). Ohne Bewegung (reduzierte Animation) steht er hinten. */
  function phase() {
    if ((clockOffset === null && app?.serverNow?.() == null) || reduced()) return 0;
    return (displayNow() / 1000) % game.board.period;
  }

  /**
   * Uhr nach dem Server stellen: jede Ansicht trägt die Serverzeit. Unterwegs vergeht etwas Zeit, die
   * Schätzung ist also nie zu klein – die kleinste ist die beste. (Darf langsam wieder wachsen, falls
   * die Uhren auseinanderlaufen.)
   */
  function syncClock(serverTime) {
    const offset = performance.now() - serverTime;
    clockOffset = clockOffset === null ? offset : Math.min(offset, clockOffset + 1);
  }

  /** Läuft, solange der Automat zu sehen ist: der Schieber fährt immer vor und zurück. */
  function idle() {
    cancelAnimationFrame(idleRaf);
    idleRaf = requestAnimationFrame(() => {
      if (!game || room?.game.phase !== 'playing' || reduced()) return;
      if (!playing && canvas?.isConnected) paint();
      idle();
    });
  }

  function staticCoins() {
    return (game.coins ?? []).map(([id, x, y, gold, z]) => ({ id, x: x / 1000, y: y / 1000, gold: gold === 1, z: z ?? 0 }));
  }

  // ---- Wiedergabe ---------------------------------------------------------------------------------

  /** Bilder (erstes absolut, dann Unterschiede) in absolute Lagen umrechnen. */
  function decode(rec) {
    const out = [];
    let prev = null;
    for (const f of rec.frames) {
      const abs = prev ? f.map((d, i) => prev[i] + d) : f.slice();
      out.push(abs);
      prev = abs;
    }
    return out;
  }

  /** Schnellfeuer: Schneidet `drop` den Einwurf `item` ab (weil er fiel, während der noch rollte)? */
  const cuts = (drop, item) => !!drop?.cut && drop.cut.seq === item.drop.seq;

  /**
   * Was die Anzeige dem Vorrat noch vorenthält: Gewinne zählen erst, wenn die Münze sichtbar fällt, und
   * eine wartende Münze gilt erst als eingeworfen, wenn ihre Wiedergabe beginnt. Ein abgeschnittener
   * Einwurf (Schnellfeuer) hat nur gebracht, was bis zum Schnitt gefallen ist.
   */
  function refreshPending() {
    for (const k of Object.keys(pending)) delete pending[k];
    const items = [...(playing ? [playing] : []), ...queue];
    items.forEach((item, i) => {
      const after = items[i + 1]?.drop;
      const gain = cuts(after, item) ? after.cut.gain : item.drop.gain;
      const seat = item.drop.seatId;
      pending[seat] = (pending[seat] ?? 0) + (item.value ?? 0) - gain + (item === playing ? 0 : 1);
    });
  }

  function enqueue(drop, coins) {
    queue.push({ drop, coins });
    // Schnellfeuer: der laufende Einwurf gilt nur noch bis zu diesem Bild – dort setzt der neue an
    if (playing && queue.length === 1 && cuts(drop, playing)) playing.cutFrame = drop.cut.frame;
    refreshPending();
    if (!playing) next();
  }

  /** Was der vorige Einwurf schon gezeigt hat (Schnellfeuer: der nächste setzt mittendrin an). */
  let handover = null;

  function next() {
    const item = queue.shift();
    if (!item) {
      playing = null;
      $('ms-layout')?.removeAttribute('data-busy');
      refreshPending();
      paint();
      drawControls();
      drawPlayers();
      app.finishReady?.();
      return;
    }
    const { drop, coins } = item;
    // Schnellfeuer: setzt nahtlos an der laufenden Bewegung an (nichts verschieben)
    const joins = !!drop.cut && handover?.seq === drop.cut.seq;
    const rec = drop.recording;
    const frames = decode(rec);
    const moving = new Set(rec.ids);
    const gold = new Set(rec.gold);
    const still = coins.filter(([id]) => !moving.has(id)).map(([id, x, y, g, z]) => ({ id, x: x / 1000, y: y / 1000, gold: g === 1, z: z ?? 0 }));
    // Lage je Münze im Lauf der Wiedergabe: Start und Wechsel (hochgeschoben / heruntergerutscht)
    const levels = new Map(rec.ids.map((id, n) => [id, [[0, rec.z[n]]]]));
    for (const [frame, id, z] of rec.lifts) levels.get(id)?.push([frame, z]);
    const fallAt = new Map(rec.falls.map((f) => [f.id, f]));
    // Kommt der Einwurf verspätet an (langsame Verbindung, oder der vorige lief noch), beginnt die
    // Wiedergabe trotzdem vorne: um ganze Schieber-Hübe versetzt – der Schieber steht dann genau wie
    // beim Einwurf, nichts springt. Bis dahin (höchstens ein Hub) liegt die Münze an der Einwurfstelle.
    const periodMs = game.board.period * 1000;
    const late = displayNow() - drop.at;
    // (bis zu 0,8 s Verspätung werden übersprungen – so lange braucht ein ausgelasteter Server schon mal zum
    // Rechnen, und am Anfang liegt die Münze ohnehin nur da)
    // Die Anzeige-Uhr um diese Hübe zurückstellen (sieht man nicht) – sie holt danach zügig wieder auf.
    if (!joins) shown -= Math.ceil((late - LATE_OK) / periodMs) * periodMs;
    const before = new Set(known);
    playing = {
      drop, frames, still, gold, fallAt, levels, ids: rec.ids, bar: new Map(rec.bar),
      fresh: new Set(rec.ids.filter((id) => !before.has(id))),
      t: 0, view: still, fallen: [], counted: new Set(), value: 0,
      cutFrame: cuts(queue[0]?.drop, item) ? queue[0].drop.cut.frame : null,
    };
    if (joins) {
      // War die Anzeige schon über den Schnitt hinaus (späte Antwort), sind dort gefallene Münzen schon gezählt
      for (const id of handover.counted) {
        const fall = fallAt.get(id);
        if (!fall) continue;
        playing.counted.add(id);
        if (fall.side === 'front') playing.value += fallValue(fall);
      }
    }
    handover = null;
    refreshPending();
    // Die eigene Münze (die erste neue) liegt schon da, seit „Einwerfen“ getippt wurde
    if (sending && playing.fresh.size) playing.fresh.delete(Math.min(...playing.fresh));
    sending = null;
    // (für Tests und Styles: solange Münzen rollen)
    $('ms-layout')?.setAttribute('data-busy', '');
    for (const [id] of coins) known.add(id);
    if (drop.bonus) {
      app.toast(BONUS_TEXT[drop.bonus], 'party', 3500);
      if (!reduced()) app.confetti($('ms-cabinet'), { count: 50 });
    }
    if (reduced()) {
      finishPlaying();
      return;
    }
    drawControls();
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
  }

  function tick() {
    if (!playing) return;
    const b = game.board;
    const p = playing;
    // Zeit seit dem Einwurf nach Serveruhr: alle Geräte zeigen im selben Moment dasselbe Bild.
    // Wer die Nachricht später bekommt, steigt entsprechend später ein.
    const t = (displayNow() - p.drop.at) / 1000;
    p.t = Math.max(0, t);
    const pos = p.t * b.fps;
    // Schnellfeuer: am Schnitt übernimmt der nächste Einwurf – was danach käme, gilt nicht mehr
    if (p.cutFrame !== null && pos >= p.cutFrame && queue.length) {
      handover = { seq: p.drop.seq, counted: p.counted };
      playing = null;
      return next();
    }
    // Schnellfeuer: Knopf freigeben, sobald die nächste Münze fallen darf
    const open = dropReady();
    if (open !== p.open) {
      p.open = open;
      drawControls();
    }
    const i = Math.min(p.frames.length - 1, Math.floor(pos));
    const j = Math.min(p.frames.length - 1, i + 1);
    const k = Math.min(1, pos - i);
    const moving = p.ids.map((id, n) => {
      const fall = p.fallAt.get(id);
      const fallen = fall && pos >= fall.frame;
      const x = (p.frames[i][2 * n] * (1 - k) + p.frames[j][2 * n] * k) / 1000;
      const y = (p.frames[i][2 * n + 1] * (1 - k) + p.frames[j][2 * n + 1] * k) / 1000;
      if (fallen && !p.counted.has(id)) {
        p.counted.add(id);
        p.fallen.push({ x, gold: p.gold.has(id), at: p.t, emoji: emojiOf.get(id) });
        celebrate(fall, x);
      }
      let z = 0;
      for (const [frame, level] of p.levels.get(id)) if (pos >= frame) z = level;
      const coin = { id, x, y, z, gold: p.gold.has(id), fallen, onBar: p.bar.has(id) && pos < p.bar.get(id) };
      // Neue Münzen fallen sichtbar herein
      if (p.fresh.has(id)) {
        const k = Math.min(1, Math.max(0, (t + 0.22) / 0.22));
        coin.scale = 1.5 - 0.5 * k;
        coin.alpha = k;
      }
      return coin;
    });
    p.view = [...p.still, ...moving];
    paint();
    const tail = p.fallen.length ? Math.max(...p.fallen.map((f) => f.at)) + 0.45 : 0;
    if (p.t >= Math.max((p.frames.length - 1) / b.fps, tail)) return finishPlaying();
    raf = requestAnimationFrame(tick);
  }

  function finishPlaying() {
    const p = playing;
    // Was noch nicht gezählt wurde (z. B. ohne Animation), jetzt zählen
    // (bei einem abgeschnittenen Einwurf nur, was bis zum Schnitt gefallen ist)
    for (const f of p.drop.recording.falls) {
      if (!p.counted.has(f.id) && (p.cutFrame === null || f.frame <= p.cutFrame)) {
        p.counted.add(f.id);
        celebrate(f, null, true);
      }
    }
    const { drop } = p;
    handover = { seq: drop.seq, counted: p.counted };
    if (p.cutFrame === null && (drop.gain >= game.goldValue || drop.gain >= 4)) {
      app.toast(`🎉 ${app.seatName(drop.seatId)} räumt ab: +${drop.gain}`, 'party', 2600);
      app.confetti($('ms-cabinet'), { count: 40 });
    }
    playing = null;
    next();
  }

  function fallValue(fall) {
    return fall.gold ? game.goldValue : emojiOf.get(fall.id) === '💎' ? game.diamondValue : 1;
  }

  /** Münze ist gefallen: vorne zählt sie für die Person, die eingeworfen hat. */
  function celebrate(fall, x, silent = false) {
    if (fall.side !== 'front') {
      if (!silent && x !== null) pop(x, '✕', 'lost');
      return;
    }
    const emoji = fall.gold ? null : emojiOf.get(fall.id);
    const value = fallValue(fall);
    playing.value += value;
    refreshPending();
    if (!silent && x !== null) pop(x, `+${value}`, fall.gold || emoji === '💎' ? 'gold' : '');
    if (emoji) surprise(emoji, silent);
    drawPlayers();
  }

  /** Eine Münze mit Bildchen ist vorne gefallen: kleine Einlage über dem Automaten. */
  function surprise(emoji, silent) {
    if (emoji === '🍀') app.toast('🍀 Glück gehabt: Deine nächste Münze ist golden');
    if (emoji === '💎') app.toast(`💎 Ein Diamant: +${game.diamondValue}`, 'party', 2600);
    const layer = $('ms-fxs');
    if (silent || reduced() || !layer) return;
    const scene = document.createElement('div');
    scene.className = `ms-scene fx-${FX[emoji] ?? 'shine'}`;
    scene.dataset.emoji = emoji;
    /** Baustein der Einlage: <i class="…"> mit CSS-Variablen (Lage, Verzögerung, Größe …). */
    const part = (cls, vars = {}, text = '') => {
      const el = document.createElement('i');
      el.className = cls;
      el.textContent = text;
      for (const [k, v] of Object.entries(vars)) el.style.setProperty(`--${k}`, v);
      scene.append(el);
      return el;
    };
    const rnd = (min, max) => min + Math.random() * (max - min);
    const sparkles = (count, text = '✦') => {
      for (let n = 0; n < count; n++) {
        part('fx-spark', { x: `${rnd(6, 94)}%`, y: `${rnd(8, 88)}%`, d: `${rnd(0, 1.2)}s`, s: rnd(0.6, 1.5).toFixed(2) }, text);
      }
    };
    if (emoji === '🎉') {
      // Knall: Lichtblitz, Druckwelle und Luftschlangen in alle Richtungen – dazu Konfetti
      app.confetti($('ms-cabinet'), { count: 90 });
      part('fx-flash');
      part('fx-ring');
      part('fx-ring', { d: '.18s' });
      const colors = ['#ff5d73', '#ffd34d', '#4dd6ff', '#8dff7a', '#c79bff', '#ff9f5a'];
      for (let n = 0; n < 18; n++) {
        part('fx-streamer', { a: `${n * 20 + rnd(-8, 8)}deg`, c: colors[n % colors.length], l: `${rnd(28, 46)}%`, d: `${rnd(0, 0.15)}s` });
      }
    } else if (emoji === '🌈') {
      // Ein Regenbogen spannt sich über den Automaten, Farbschimmer und Funkeln
      part('fx-wash');
      part('fx-arc');
      sparkles(14);
    } else if (emoji === '🐸') {
      // Der Frosch hüpft quer durch – wo er aufkommt, schlägt das Wasser Wellen
      part('fx-frog', {}, '🐸');
      [[20, 0.55], [48, 1.1], [76, 1.65]].forEach(([x, d]) => {
        part('fx-ripple', { x: `${x}%`, d: `${d}s` });
        part('fx-ripple', { x: `${x}%`, d: `${d + 0.14}s` });
        for (let n = 0; n < 5; n++) part('fx-drop', { x: `${x}%`, d: `${d}s`, dx: `${rnd(-34, 34)}px`, dy: `${rnd(-70, -30)}px` });
      });
    } else if (emoji === '👻') {
      // Das Licht geht aus, Nebel zieht auf, Geister steigen flackernd nach oben
      part('fx-dark');
      part('fx-fog');
      for (let n = 0; n < 6; n++) {
        part('fx-ghost', { x: `${8 + n * 16 + rnd(-5, 5)}%`, d: `${rnd(0, 0.7)}s`, s: rnd(0.7, 1.5).toFixed(2), w: `${rnd(-26, 26)}px` }, '👻');
      }
    } else if (emoji === '💎') {
      // Lichtstrahlen drehen sich hinter dem Diamanten, ein Glanz zieht über die Scheibe
      part('fx-rays');
      part('fx-gem', {}, '💎');
      part('fx-glint');
      sparkles(16);
    } else if (emoji === '🍀') {
      // Grün-goldener Schein von unten, Kleeblätter wirbeln nach oben
      part('fx-glow');
      part('fx-gem', {}, '🍀');
      for (let n = 0; n < 14; n++) {
        part('fx-leaf', { x: `${rnd(4, 96)}%`, d: `${rnd(0, 0.9)}s`, s: rnd(0.5, 1.1).toFixed(2), w: `${rnd(-40, 40)}px`, r: `${rnd(-360, 360)}deg` }, '🍀');
      }
      sparkles(8);
    } else {
      part('fx-rocket', {}, emoji);
      for (let n = 0; n < 10; n++) part('fx-smoke', { d: `${n * 0.07}s`, dx: `${rnd(-26, 26)}px` });
    }
    layer.append(scene);
    setTimeout(() => scene.remove(), 3000);
  }

  function pop(x, text, kind) {
    const layer = $('ms-pops');
    if (!layer) return;
    const el = document.createElement('span');
    el.className = `ms-pop ${kind}`;
    el.textContent = text;
    el.style.left = `${X(x)}px`;
    el.style.top = `${Y(game.board.edge)}px`;
    layer.append(el);
    setTimeout(() => el.remove(), 1100);
  }

  // ---- Spieler, Bedienung, Fußzeile --------------------------------------------------------------

  /** Anzeige: Vorrat minus das, was die laufende Wiedergabe noch bringt. */
  function shownCoins(seatId) {
    // Die eigene Münze ist schon unterwegs: sie zählt sofort als eingeworfen, nicht erst mit der Antwort
    return game.players[seatId].coins + (pending[seatId] ?? 0) - (sending?.seatId === seatId ? 1 : 0);
  }

  function drawPlayers() {
    const active = room.game.phase === 'playing' ? game.currentSeatId : null;
    const turnSeat = playing ? playing.drop.seatId : active;
    $('ms-players').innerHTML = game.seats.map((seat) => {
      const p = game.players[seat.id];
      const on = seat.id === turnSeat;
      return `<div class="ms-player ${on ? 'active' : ''} ${p.out ? 'out' : ''}" style="--c:${app.seatColor(seat.id)}" data-seat="${seat.id}">
        ${app.avatar(seat, 'sm')}<span class="ms-pname">${esc(seat.name)}</span>
        <span class="ms-pcoins" title="Münzen"><i class="ms-coin" aria-hidden="true"></i><b>${shownCoins(seat.id)}</b></span>
      </div>`;
    }).join('') + bonusBar();
  }

  /** Endlos-Modus: Leiste, die sich mit jedem Einwurf füllt – voll gibt es ein Bonus-Ereignis. */
  function bonusBar() {
    const bonus = game.bonus;
    if (!bonus || room.game.phase !== 'playing') return '';
    const left = bonus.every - bonus.count;
    return `<div class="ms-bonus" role="img" aria-label="Bonus in ${left} Einwürfen">
      <span class="ms-bonus-label">Bonus</span>
      <span class="ms-bonus-track"><i style="width:${Math.round((bonus.count / bonus.every) * 100)}%"></i></span>
      <span class="ms-bonus-left">noch ${left}</span>
      ${bonus.goldRush > 0 ? `<span class="ms-bonus-gold" title="Goldene Einwürfe">✨ ${bonus.goldRush}</span>` : ''}</div>`;
  }

  /** Pendel-Modus: Einwurfstelle zur Zeit `ms` (wie sweepAt auf dem Server). */
  function sweepX(ms) {
    const b = game.board;
    const p = (((ms / 1000) % game.sweep) + game.sweep) % game.sweep / game.sweep;
    return b.dropMin + (p < 0.5 ? 2 * p : 2 - 2 * p) * (b.dropMax - b.dropMin);
  }

  function currentAim() {
    const seatId = game?.currentSeatId;
    if (!seatId) return null;
    if (game.sweep) return sweepX(displayNow());
    return aims[seatId] ?? 0.5;
  }

  /** Schnellfeuer: So lange (ms) nach einem Einwurf ist der Knopf noch gesperrt. */
  const RAPID_WAIT = 500;

  /** Schnellfeuer: Darf die nächste Münze fallen, obwohl die vorige noch rollt? (nur im eigenen Zug) */
  function rapidOpen() {
    return !!game.rapid && !!playing && queue.length === 0 && playing.cutFrame === null
      && playing.drop.seatId === game.currentSeatId && displayNow() - playing.drop.at >= RAPID_WAIT;
  }

  /** Kann jetzt eingeworfen werden? */
  function dropReady() {
    return canDrop() && !sending && (!playing || rapidOpen());
  }

  function canDrop() {
    return room.game.phase === 'playing' && app.canAct() && game.players[game.currentSeatId]?.coins > 0;
  }

  function drawControls() {
    const el = $('ms-controls');
    if (room.game.phase === 'finished') {
      if (playing || queue.length) { el.innerHTML = '<p class="ms-wait">Letzte Münzen rollen …</p>'; return; }
      el.innerHTML = app.isHost()
        ? '<button class="btn primary big" data-again type="button">Nochmal spielen</button>'
        : `<p class="ms-wait">Warte auf ${esc(app.hostName())} …</p>`;
      el.insertAdjacentHTML('beforeend', '<button class="link ms-show-result" data-result type="button">Ergebnis anzeigen</button>');
      return;
    }
    const seat = app.seat(game.currentSeatId);
    if (!seat) { el.innerHTML = ''; return; }
    const left = game.dropsLeft;
    // Alleine gibt es keine Züge zu je drei Münzen – einfach eine nach der anderen
    const pips = game.seats.length === 1 ? ''
      : Array.from({ length: game.perTurn }, (_, i) => `<i class="${i < game.perTurn - left ? 'used' : ''}"></i>`).join('');
    // Endlos-Modus: Münzen alle (und die letzte ist ausgerollt) → neuer Vorrat
    if (game.endless && room.game.phase === 'playing' && app.canAct() && game.players[seat.id].coins <= 0) {
      el.innerHTML = playing || queue.length
        ? '<p class="ms-wait">Letzte Münze rollt …</p>'
        : `<div class="ms-turn"><p class="ms-wait">Deine Münzen sind alle.</p>
          <button class="btn primary big" type="button" data-refill>Neue ${game.startCoins} Münzen holen</button></div>`;
      return;
    }
    if (canDrop()) {
      if (!tipShown) {
        tipShown = true;
        app.toast(game.sweep ? 'Tipp: Die Einwurfstelle pendelt – tippe im richtigen Moment auf „Einwerfen“'
          : 'Tipp: Über den Automaten wischen, um die Einwurfstelle zu wählen');
      }
      el.innerHTML = `
        <div class="ms-turn">
          <div class="ms-turn-head">${app.avatar(seat, 'sm')}<span><b>${esc(seat.name)}</b> wirft ein</span>
            ${pips ? `<span class="ms-pips" aria-label="noch ${left} von ${game.perTurn}">${pips}</span>` : ''}</div>
          <div class="ms-aim-row ${game.sweep ? 'sweep' : ''}">
            <button class="btn ms-nudge" type="button" data-nudge="-1" aria-label="weiter links" ${game.sweep ? 'hidden' : ''}>◀</button>
            <button class="btn primary ms-drop" type="button" data-drop ${dropReady() ? '' : 'disabled'}>${sending?.slow ? 'Verbindung hakt – Münze kommt …' : 'Einwerfen'}</button>
            <button class="btn ms-nudge" type="button" data-nudge="1" aria-label="weiter rechts" ${game.sweep ? 'hidden' : ''}>▶</button>
          </div>
        </div>`;
      return;
    }
    el.innerHTML = `<p class="ms-wait">${app.avatar(seat, 'sm')} <b>${esc(seat.name)}</b> wirft ein … ${pips ? `<span class="ms-pips">${pips}</span>` : ''}</p>`;
  }

  function drawFoot() {
    const parts = [];
    if (room.game.phase === 'playing') {
      if (game.endless) {
        const me = game.players[game.currentSeatId];
        parts.push(`Endlos · ${me?.won ?? 0} gewonnen`);
      } else {
        parts.push(game.rounds > 0 ? `Runde ${Math.min(game.round, game.rounds)} von ${game.rounds}` : `Runde ${game.round} · Spieldauer offen`);
      }
      parts.push(`Gold zählt ${game.goldValue}`);
    }
    let html = parts.join(' · ');
    if (room.game.phase === 'playing' && app.isHost()) html += ' · <button class="link" type="button" data-end>Spiel beenden</button>';
    $('ms-foot').innerHTML = html;
  }

  // ---- Eingaben ----------------------------------------------------------------------------------

  function setAim(clientX) {
    if (!canDrop() || sending || game.sweep || (playing && !game.rapid)) return;
    const rect = canvas.getBoundingClientRect();
    const b = game.board;
    const x = ((clientX - rect.left) / rect.width) * b.width;
    aims[game.currentSeatId] = Math.min(b.dropMax, Math.max(b.dropMin, x));
    paint();
  }

  /** So spät (ms) darf ein Einwurf ankommen, ohne dass die Wiedergabe um einen Hub verschoben wird. */
  const LATE_OK = 800;
  /** So viel schneller läuft die Anzeige, solange sie der Serverzeit hinterherhängt. */
  const CATCH_UP = 1.4;

  /** So oft wird ein Einwurf bei fehlender Antwort wiederholt, bevor aufgegeben wird. */
  const DROP_TRIES = 4;

  async function dropCoin() {
    if (!dropReady()) return;
    const next = game.next ?? { gold: false, emoji: null };
    // Die Münze liegt sofort an der Einwurfstelle – egal, wie lange der Server braucht
    // Pendel-Modus: es zählt der Moment, der gerade zu sehen ist – der Server rechnet daraus dieselbe Stelle
    const t = game.sweep ? displayNow() : undefined;
    const mine = { x: game.sweep ? sweepX(t) : currentAim(), t, seq: lastSeq, seatId: game.currentSeatId, since: performance.now(), gold: next.gold, emoji: next.emoji, slow: false };
    sending = mine;
    drawControls();
    drawPlayers();
    paint();
    const slow = setTimeout(() => { if (sending === mine) { mine.slow = true; drawControls(); } }, 1200);
    let ok = null;
    // Keine Antwort (Funkloch)? Still noch einmal versuchen. Der Server erkennt an `seq`, ob der
    // erste Versuch doch schon angekommen war – doppelt fällt nichts.
    for (let i = 0; i < DROP_TRIES && ok === null && sending === mine; i++) {
      ok = await app.move('drop', { x: mine.x, t: mine.t, seq: mine.seq }, { quiet: true });
    }
    clearTimeout(slow);
    if (sending !== mine) return; // der Einwurf ist angekommen und läuft schon
    if (ok) {
      // angenommen – die Münze rollt los, sobald der neue Stand da ist (Sicherheitsnetz, falls er ausbleibt)
      setTimeout(() => { if (sending === mine) { sending = null; if (game) { drawControls(); drawPlayers(); paint(); } } }, 8000);
      return;
    }
    sending = null;
    if (ok === null) app.toast('Keine Verbindung – die Münze wurde nicht eingeworfen. Bitte nochmal versuchen.', 'error', 4000);
    if (game) { drawControls(); drawPlayers(); paint(); }
  }

  function bind(root) {
    canvas = $('ms-canvas');
    ctx = canvas.getContext('2d');
    let dragging = false;
    canvas.addEventListener('pointerdown', (e) => { dragging = true; setAim(e.clientX); });
    canvas.addEventListener('pointermove', (e) => { if (dragging) setAim(e.clientX); });
    window.addEventListener('pointerup', () => { dragging = false; });
    // Im nächsten Bild messen: Die neue Größe des Automaten ändert seinen Rahmen – sonst meldet Safari eine Schleife
    new ResizeObserver(() => requestAnimationFrame(() => resize())).observe($('ms-cabinet'));
    root.addEventListener('click', (e) => {
      const target = e.target.closest('button');
      if (!target || target.disabled) return;
      if (target.hasAttribute('data-drop')) return dropCoin();
      if (target.hasAttribute('data-refill')) return app.move('refill', {});
      if (target.dataset.nudge) {
        if (sending || game.sweep) return;
        const b = game.board;
        const x = currentAim() + Number(target.dataset.nudge) * 0.05;
        aims[game.currentSeatId] = Math.min(b.dropMax, Math.max(b.dropMin, x));
        return paint();
      }
      if (target.hasAttribute('data-end')) {
        if (confirm('Spiel jetzt beenden? Wer die meisten Münzen hat, gewinnt.')) app.emit('game:end');
        return;
      }
      if (target.hasAttribute('data-again')) return app.restart();
      if (target.hasAttribute('data-result')) return app.showFinish();
    });
    root.addEventListener('keydown', (e) => {
      if (!canDrop() || sending || game.sweep) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const b = game.board;
        aims[game.currentSeatId] = Math.min(b.dropMax, Math.max(b.dropMin, currentAim() + (e.key === 'ArrowLeft' ? -0.03 : 0.03)));
        paint();
        e.preventDefault();
      }
    });
  }

  // Höhe hängt auch am Fenster (Hoch-/Querformat) – dann neu einpassen und zeichnen
  window.addEventListener('resize', () => resize());

  // ---- Modul -------------------------------------------------------------------------------------

  Sammlung.registerGame({
    id: 'muenzschieber',
    title: 'Münzschieber',
    art: '<span class="ms-art"><i></i><i class="g"></i><i></i></span>',
    rules: RULES,
    unit: 'Münzen',
    // Alleine ist Endlos-Modus: die Rundenzahl spielt keine Rolle
    hideSettings: (state) => (state.mode === 'alone' ? ['rounds'] : false),
    soloHint: 'Du allein am Automaten.',
    modeTexts: {
      alone: {
        text: 'Du allein am Automaten – so lange du magst.',
        lobbyLead: 'Du spielst allein am Automaten.',
      },
      solo: {
        text: 'Du und Computer-Gegner am selben Automaten.',
        lobbyLead: 'Du und ein Computer am selben Automaten. Weitere Computer kannst du dazuholen.',
      },
      local: {
        lobbyLead: 'Tragt alle ein, die an diesem Gerät mitspielen – ihr werft reihum am selben Automaten ein.',
      },
      online: {
        lobbyLead: 'Schick den Link oder den Code an deine Freunde. Alle spielen am selben Automaten.',
      },
    },

    mount(root, appRef) {
      app = appRef;
      root.innerHTML = TEMPLATE;
      bind(root);
    },

    render(state, appRef) {
      app = appRef;
      room = state;
      game = state.game;
      if (typeof game.now === 'number') syncClock(game.now);
      for (const [id, emoji] of Object.entries(game.emojis ?? {})) emojiOf.set(Number(id), emoji);
      for (const [id, emoji] of game.lastDrop?.emojis ?? []) emojiOf.set(id, emoji);
      const d = game.lastDrop;
      if (d && lastSeq !== null && d.seq !== lastSeq) enqueue(d, game.coins);
      else if (!playing && queue.length === 0) for (const [id] of game.coins ?? []) known.add(id);
      lastSeq = d ? d.seq : (lastSeq ?? 0);
      if (!size.w) resize();
      if (!playing) paint();
      idle();
      drawPlayers();
      drawControls();
      drawFoot();
    },

    /** Ergebnis erst zeigen, wenn die letzten Münzen gefallen sind. */
    holdFinish() {
      return !!playing || queue.length > 0;
    },

    rankingDetail(seatId, state) {
      const won = state.game.players[seatId]?.won ?? 0;
      const refills = state.game.players[seatId]?.refills ?? 0;
      return `${won} gewonnen${refills ? ` · ${refills}× neue Münzen` : ''}`;
    },

    reset() {
      cancelAnimationFrame(raf);
      cancelAnimationFrame(idleRaf);
      clockOffset = null;
      game = null;
      queue = [];
      playing = null;
      sending = null;
      handover = null;
      shown = null;
      known.clear();
      emojiOf.clear();
      lastSeq = null;
      for (const k of Object.keys(pending)) delete pending[k];
      size = { w: 0, h: 0, scale: 1, dpr: 1 };
    },
  });
})();
