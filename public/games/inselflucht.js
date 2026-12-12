/* global Sammlung */
// Spielmodul „Inselflucht“: zeichnet die Insel (Rundweg, Lager am Strand, Stege, Floß im Teich), zeigt
// Würfel und Figuren und schickt Würfeln und Ziehen an den Server. Regeln und Computer laufen dort.

(() => {
  const RULES = `
    <ul>
      <li><b>Ziel:</b> Bring deine vier Schildkröten einmal rund um die Insel und über deinen Steg aufs Rettungsfloß. Wer zuerst alle vier dort hat, gewinnt.</li>
      <li><b>Würfeln:</b> Wer dran ist, würfelt und zieht eine eigene Figur um die Augenzahl im Uhrzeigersinn weiter.</li>
      <li><b>Raus aus dem Lager:</b> Nur mit einer <b>6</b> kommt eine Figur aus dem Lager auf dein Startfeld – und dann muss sie auch.
        Das Startfeld muss wieder frei werden, solange noch Figuren im Lager warten.</li>
      <li><b>Nach einer 6</b> bist du noch einmal dran.</li>
      <li><b>Drei Würfe:</b> Kann keine deiner Figuren ziehen (alle im Lager oder schon ganz vorn am Floß), darfst du bis zu dreimal würfeln.</li>
      <li><b>Schlagen:</b> Landest du auf einem Feld mit einer fremden Figur, muss sie zurück in ihr Lager. Auf ein Feld mit einer eigenen Figur darfst du nicht.
        Mit <b>Schlagzwang</b> (einstellbar) muss geschlagen werden, wenn es geht.</li>
      <li><b>Steg und Floß:</b> Nach einer ganzen Runde biegt die Figur auf deinen Steg ab. Dort ist sie sicher, die Plätze zählen genau:
        Du brauchst die passende Augenzahl und kannst eigene Figuren auf dem Steg nicht überspringen.</li>
      <li><b>Kein Zug möglich?</b> Dann ist die nächste Person dran.</li>
    </ul>`;

  const TEMPLATE = `
    <div class="if-layout" id="if-layout">
      <div class="fold-a">
        <div class="if-players" id="if-players"></div>
        <div class="if-board" id="if-board"></div>
      </div>
      <div class="fold-b">
        <div class="if-panel">
          <div class="if-die" id="if-die" aria-live="polite"></div>
          <div class="if-side">
            <p class="if-status" id="if-status" role="status"></p>
            <button class="btn primary big" id="if-action" type="button" hidden></button>
            <div class="if-choices" id="if-choices"></div>
          </div>
        </div>
      </div>
      <div class="sync-veil" role="status">Verbinde …</div>
    </div>`;

  // ---- Insel: alle Maße im Raster 400 × 400 -------------------------------------------------------
  const TRACK = 40;
  /** Letzter Platz auf dem Steg. */
  const LAST = TRACK + 3;
  const C = 200;
  const rad = (deg) => (deg * Math.PI) / 180;
  const polar = (r, deg) => [C + r * Math.cos(rad(deg)), C + r * Math.sin(rad(deg))];
  const wave = (deg, parts) => parts.reduce((sum, [amp, freq, shift]) => sum + amp * Math.sin(freq * rad(deg) + shift), 0);
  /** Der Rundweg schlängelt sich: Abstand zur Mitte je Richtung. Jede Gruppe hat trotzdem genau zehn Felder je Viertel. */
  const trackR = (deg) => 151 - 11 * Math.sin(2 * rad(deg)) ** 4 + wave(deg, [[3, 3, 0.6], [2.5, 5, 2.1], [1.5, 2, 4]]);
  /** Küste: rundlich, leicht unregelmäßig – mit einer kleinen Bucht, wo der Bach mündet. */
  const MOUTH = 89;
  const coastR = (deg) => 188 + wave(deg, [[3, 3, 1], [2, 7, 2], [1.5, 4, 5]]) - 22 * Math.exp(-((((((deg - MOUTH) % 360) + 540) % 360 - 180) / 5) ** 2));
  /** Das Innere der Insel ist grün; in der Mitte liegt der Teich mit dem Floß. */
  const greenR = (deg) => trackR(deg) - 17 + wave(deg, [[2, 6, 1.3], [1.5, 9, 0.4]]);
  const pondR = (deg) => 41 + wave(deg, [[2, 3, 0.4], [1.5, 5, 2]]);
  /** Der Bach vom Teich zum Meer: [Abstand zur Mitte, Richtung]. Den Rundweg kreuzt er zwischen Feld 24 und 25. */
  const CREEK = [[30, 84], [68, 97], [112, 79], [150, 85.5], [160, 89], [185, MOUTH]];
  const BRIDGE = [24, 25];
  /** Winkel eines Feldes auf dem Strandweg; Feld 0 liegt oben links, weiter im Uhrzeigersinn. */
  const fieldAngle = (index) => -135 + index * (360 / TRACK);
  const fieldSpot = (index) => polar(trackR(fieldAngle(index)), fieldAngle(index));
  const slotAngle = (slot) => -135 + slot * 90;
  const laneAngle = (slot) => slotAngle(slot) - 360 / TRACK / 2;
  /** Die vier Plätze eines Stegs: vom Rundweg bis kurz vors Floß. */
  const laneSpot = (slot, step) => {
    const from = trackR(laneAngle(slot)) - 23;
    return polar(from - (step * (from - 62)) / 3, laneAngle(slot));
  };
  /** Lager: vier Plätze im Bogen am Strand, außen neben dem Startfeld. */
  const campSpot = (slot, piece) => polar(171, slotAngle(slot) + (piece - 1.5) * 7.5);
  /** Wo steht eine Figur der Gruppe im Viertel `slot` mit Position `pos`? */
  function spot(slot, pos, piece) {
    if (pos < 0) return campSpot(slot, piece);
    if (pos < TRACK) return fieldSpot((slot * 10 + pos) % TRACK);
    return laneSpot(slot, pos - TRACK);
  }

  const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
  const dieHtml = (value, cls = '') => `<span class="if-cube ${cls}${value ? '' : ' blank'}" aria-label="${value ? `Würfel zeigt ${value}` : 'Würfel'}">${
    Array.from({ length: 9 }, (_, i) => `<i class="${value && PIPS[value].includes(i) ? 'on' : ''}"></i>`).join('')}</span>`;

  const fix = (n) => Math.round(n * 10) / 10;
  /** Geschlossene Linie um die Mitte mit Abstand `r(winkel)`. */
  const blob = (r) => `M${Array.from({ length: 240 }, (_, i) => polar(r(i * 1.5), i * 1.5).map(fix).join(' ')).join('L')}Z`;
  const ring = ([x, y], r) => `M${fix(x - r)} ${fix(y)}a${r} ${r} 0 1 1 ${2 * r} 0a${r} ${r} 0 1 1 ${-2 * r} 0Z`;

  const MONKEY = `<g class="if-monkey"><circle cx="-3.6" cy="-.6" r="1.7" fill="#6b4226"/><circle cx="3.6" cy="-.6" r="1.7" fill="#6b4226"/>
    <circle r="3.9" fill="#7a4b2a"/><ellipse cy="1" rx="2.7" ry="2.3" fill="#e9c9a0"/>
    <circle cx="-1.1" cy=".2" r=".55" fill="#1d1a16"/><circle cx="1.1" cy=".2" r=".55" fill="#1d1a16"/><path d="M-1 1.9q1 .8 2 0" fill="none" stroke="#1d1a16" stroke-width=".45" stroke-linecap="round"/></g>`;
  /** Palme mit Fuß bei (x, y); wiegt sich im Wind. `monkey`: Aus der Krone guckt ab und zu ein Äffchen. */
  const palm = ([x, y], s = 1, delay = 0, monkey = false) => `<g transform="translate(${fix(x)} ${fix(y)}) scale(${s})" class="if-palm">
    <ellipse cx="2" cy="1" rx="9" ry="2.6" class="if-ground-shade"/>
    <g class="if-sway" style="animation-delay:${delay}s">
      <path d="M0 0C1-8 0-14-1-20" fill="none" stroke="#8a5a2b" stroke-width="3.2" stroke-linecap="round"/>
      ${monkey ? `<g transform="translate(7 -25)">${MONKEY}</g>` : ''}
      <path d="M-1-20C-8-26-15-23-18-17-11-21-6-20-1-20ZM-1-20C6-27 14-25 17-19 10-22 5-21-1-20ZM-1-20C-5-29-1-35 5-36 1-31 0-26-1-20ZM-1-20C-10-22-13-16-12-10-9-15-6-18-1-20ZM-1-20C8-22 12-16 11-10 8-15 4-18-1-20Z" fill="#2f9e5b"/>
      <circle cx="-2" cy="-18.5" r="1.5" fill="#6b4420"/><circle cx="1" cy="-18" r="1.4" fill="#5c3a18"/>
    </g></g>`;
  const rock = ([x, y], s = 1, turn = 0) => `<g transform="translate(${fix(x)} ${fix(y)}) rotate(${turn}) scale(${s})" class="if-rock">
    <path d="M-9 4C-10-2-6-7-1-7 4-8 9-4 9 1 10 5 6 6 0 6-4 6-8 6-9 4Z" fill="#8d949b"/>
    <path d="M-6-1C-5-5-2-6 1-6 4-6 6-4 7-2 3-4-2-4-6-1Z" fill="#b9c0c6"/><path d="M-9 4C-6 5 4 6 9 3 9 5 6 6 0 6-4 6-8 6-9 4Z" fill="#6c737a"/></g>`;
  /** Krabbe: wandert auf ihrem Strandstück hin und her. */
  const crab = ([x, y], seconds, delay, flip = 1) => `<g transform="translate(${fix(x)} ${fix(y)}) scale(${flip} 1)"><g class="if-crab" style="animation-duration:${seconds}s;animation-delay:${delay}s">
    <g class="if-crab-body"><path d="M-3.4.6l-2.6 1.8M-3.2-.6l-3-.2M3.4.6l2.6 1.8M3.2-.6l3-.2M-2.6 1.6l-1.6 2.4M2.6 1.6l1.6 2.4" stroke="#b8402f" stroke-width=".8" stroke-linecap="round" fill="none"/>
    <ellipse rx="3.7" ry="2.6" fill="#e8573f"/><circle cx="-4.6" cy="-2.8" r="1.5" fill="#e8573f"/><circle cx="4.6" cy="-2.8" r="1.5" fill="#e8573f"/>
    <circle cx="-1.2" cy="-2.6" r=".6" fill="#1d1a16"/><circle cx="1.2" cy="-2.6" r=".6" fill="#1d1a16"/></g></g></g>`;

  /** Die Insel ohne Figuren; `owners[slot]` = Farbe der Gruppe in diesem Viertel (oder undefined). */
  function boardSvg(owners) {
    const tint = (slot) => owners[slot] ?? '#cdbf9c';
    const used = (slot) => owners[slot] !== undefined;
    const land = blob(coastR);
    const camps = [0, 1, 2, 3].map((slot) => {
      const arc = `M${[0, 1, 2, 3].map((p) => campSpot(slot, p).map(fix).join(' ')).join('L')}`;
      return `<g class="if-camp ${used(slot) ? '' : 'off'}" style="--c:${tint(slot)}">
        <path d="${arc}" class="if-camp-edge"/><path d="${arc}" class="if-camp-arc"/>
        ${[0, 1, 2, 3].map((p) => { const [sx, sy] = campSpot(slot, p); return `<circle cx="${fix(sx)}" cy="${fix(sy)}" r="9.3" class="if-camp-spot"/>`; }).join('')}
      </g>`;
    }).join('');
    const lanes = [0, 1, 2, 3].map((slot) => {
      const a = laneAngle(slot);
      const [x1, y1] = polar(trackR(a) - 8, a);
      const [x2, y2] = polar(40, a);
      const planks = [0, 1, 2, 3].map((i) => { const [x, y] = laneSpot(slot, i); return `<circle cx="${fix(x)}" cy="${fix(y)}" r="10" class="if-goal" data-goal="${slot}-${i}"/>`; }).join('');
      return `<g class="if-lane ${used(slot) ? '' : 'off'}" style="--c:${tint(slot)}">
        <line x1="${fix(x1)}" y1="${fix(y1)}" x2="${fix(x2)}" y2="${fix(y2)}" class="if-jetty"/>
        <line x1="${fix(x1)}" y1="${fix(y1)}" x2="${fix(x2)}" y2="${fix(y2)}" class="if-jetty-grain"/>
        ${planks}</g>`;
    }).join('');
    const trail = `M${Array.from({ length: TRACK }, (_, i) => fieldSpot(i).map(fix).join(' ')).join('L')}Z`;
    const fields = Array.from({ length: TRACK }, (_, i) => {
      const [x, y] = fieldSpot(i);
      const start = i % 10 === 0;
      const slot = i / 10;
      return `<circle cx="${fix(x)}" cy="${fix(y)}" r="9.3" class="if-field ${start ? `start ${used(slot) ? '' : 'off'}` : ''}" ${start ? `style="--c:${tint(slot)}"` : ''} data-field="${i}"/>`;
    }).join('');
    const logs = [-18, -9, 0, 9, 18].map((dx) => `<rect x="${C + dx - 4}" y="${C - 24}" width="8" height="48" rx="4" class="if-log"/>`).join('');
    const shore = (deg, off) => polar(coastR(deg) + off, deg);
    const beach = (deg, part = 0.5) => polar(trackR(deg) + 10 + (coastR(deg) - trackR(deg) - 10) * part, deg);
    const inland = (r, deg) => polar(r, deg);
    // Bach als weiche Linie durch die Punkte
    const pts = CREEK.map(([r, deg]) => polar(r, deg).map(fix));
    const mid = (a, b) => [fix((a[0] + b[0]) / 2), fix((a[1] + b[1]) / 2)];
    const creek = `M${pts[0].join(' ')}Q${pts[1].join(' ')} ${mid(pts[1], pts[2]).join(' ')}${pts.slice(2, -1).map((p, i) => `T${mid(p, pts[i + 3]).join(' ')}`).join('')}T${pts.at(-1).join(' ')}`;
    const [b1, b2] = BRIDGE.map(fieldSpot);
    const stretch = (from, to, by) => { const len = Math.hypot(to[0] - from[0], to[1] - from[1]); return [fix(to[0] + ((to[0] - from[0]) / len) * by), fix(to[1] + ((to[1] - from[1]) / len) * by)]; };
    const bridge = `M${stretch(b2, b1, 7).join(' ')}L${stretch(b1, b2, 7).join(' ')}`;
    const bush = ([x, y], s = 1) => `<g transform="translate(${fix(x)} ${fix(y)}) scale(${s})"><ellipse cx="1" cy="5" rx="11" ry="3" class="if-ground-shade"/>
      <circle cx="-6" cy="0" r="6" fill="#3f9c57"/><circle cx="5" cy="1" r="6.5" fill="#37894c"/><circle cx="0" cy="-4" r="6.5" fill="#4bb167"/><circle cx="-2" cy="-5" r="1.1" fill="#ffd166"/><circle cx="5" cy="-1" r="1" fill="#ff8fa3"/></g>`;
    return `<svg viewBox="0 0 400 400" class="if-svg" role="img" aria-label="Insel mit Rundweg, vier Lagern am Strand und dem Floß im Teich in der Mitte">
      <defs>
        <radialGradient id="if-sea" cx=".5" cy=".5" r=".75"><stop offset=".55" stop-color="#2bb6c9"/><stop offset="1" stop-color="#136f93"/></radialGradient>
        <clipPath id="if-land"><path d="${land}"/></clipPath>
        <linearGradient id="if-flow" gradientUnits="userSpaceOnUse" x1="0" y1="240" x2="0" y2="362"><stop offset="0" stop-color="#5fd3d6"/><stop offset="1" stop-color="#2bb6c9"/></linearGradient>
      </defs>
      <rect width="400" height="400" rx="26" fill="url(#if-sea)"/>
      <g class="if-deco" aria-hidden="true">
        <path d="${land}" class="if-wave"/><path d="${land}" class="if-wave late"/>
        ${rock(polar(232, -47), 1.2, 12)}${rock(polar(246, -40), .7, 80)}${rock(polar(236, 133), 1.1, 160)}${rock(polar(226, 142), .6, 40)}${rock(shore(-171, 8), .8, 75)}${rock(polar(240, 40), .9, -30)}${rock(polar(238, -128), .8, 30)}
      </g>
      <path d="${land}" class="if-surf"/>
      <path d="${land}" class="if-sand"/>
      <path d="${blob(greenR)}" class="if-green"/>
      <path d="${trail}" class="if-trail"/>
      <g clip-path="url(#if-land)"><path d="${creek}" class="if-creek-bank"/></g>
      <path d="${blob(pondR)}" class="if-creek-bank pond"/>
      <g clip-path="url(#if-land)"><path d="${creek}" class="if-creek" stroke="url(#if-flow)"/></g>
      <path d="${blob(pondR)}" class="if-pond"/>
      <path d="${bridge}" class="if-jetty"/><path d="${bridge}" class="if-jetty-grain"/>
      ${camps}
      <g class="if-deco" aria-hidden="true">
        ${bush(inland(104, -8), 1)}${bush(inland(84, 12), .8)}${bush(inland(96, 172), 1)}${bush(inland(112, -168), .75)}${bush(inland(110, -80), .8)}${bush(inland(96, 62), .8)}${bush(inland(100, 112), .9)}
        ${rock(inland(72, -100), .7, 20)}${rock(inland(118, 8), .6, -50)}${rock(inland(74, 158), .7, 110)}${rock(inland(58, 68), .5, 30)}
        ${rock(beach(-112, .55), .55, 30)}${rock(beach(-20, .6), .5, 80)}
        ${crab(beach(-78, .5), 13, 0)}${crab(beach(160, .5), 17, -6, -1)}${crab(beach(104, .55), 15, -3)}${crab(beach(8, .5), 19, -11, -1)}
      </g>
      ${lanes}
      <g class="if-raft"><circle cx="${C}" cy="${C}" r="33" class="if-raft-shadow"/>${logs}
        <rect x="${C - 24}" y="${C - 15}" width="48" height="4" rx="2" class="if-rope"/><rect x="${C - 24}" y="${C + 11}" width="48" height="4" rx="2" class="if-rope"/>
        <path d="M${C} ${C + 4}V${C - 30}" class="if-mast"/><path d="M${C + 1.5} ${C - 29}l17 8-17 8Z" class="if-flag"/></g>
      ${fields}
      <g class="if-deco" aria-hidden="true">
        ${palm(inland(78, -92), .95, 0, true)}${palm(inland(92, 178), .9, -1.4)}${palm(inland(80, -2), .8, -3)}
        ${palm(shore(-12, -4), .75, -2.2)}${palm(shore(168, -4), .8, -3.6)}${palm(shore(70, -3), .7, -.6)}${palm(shore(-100, -8), .55, -1.9)}
      </g>
      <g id="if-pieces"></g>
    </svg>`;
  }

  let app = null;
  let game = null;
  let root = null;
  let match = null;
  let busy = false;
  let boardKey = '';
  let shownMove = null;
  let shownRoll = null;
  let finishAt = 0;
  /** Figuren, die gerade Schritt für Schritt laufen: „platz:figur“ → bis wann. */
  const walking = new Map();
  let timers = [];
  const STEP_MS = 120;

  const $ = (id) => document.getElementById(id);
  const name = (seatId) => `<b>${app.esc(app.seatName(seatId))}</b>`;
  const own = () => game.seats.filter((s) => !s.bot && s.ownerId === app.clientId);
  /** „Du“ nur, wenn an diesem Gerät genau eine Person sitzt – sonst steht der Name da. */
  const mine = (seatId) => own().length === 1 && own()[0].id === seatId;

  async function send(type, payload) {
    if (busy) return;
    busy = true;
    try {
      await app.move(type, payload);
    } finally {
      busy = false;
    }
  }

  function bind(el) {
    el.addEventListener('click', (event) => {
      const piece = event.target.closest('.if-piece.can');
      if (piece) return void send('step', { piece: Number(piece.dataset.piece) });
      const choice = event.target.closest('.if-choice');
      if (choice) return void send('step', { piece: Number(choice.dataset.piece) });
      const action = event.target.closest('#if-action');
      if (!action || action.disabled) return;
      if (action.dataset.do === 'roll') send('roll', {});
      else if (action.dataset.do === 'step') send('step', { piece: Number(action.dataset.piece) });
    });
    el.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const piece = event.target.closest('.if-piece.can');
      if (!piece) return;
      event.preventDefault();
      send('step', { piece: Number(piece.dataset.piece) });
    });
  }

  // ---- Zeichnen --------------------------------------------------------------------------------

  function renderPlayers() {
    $('if-players').innerHTML = game.seats.map((seat) => {
      const group = game.groups[seat.id];
      const home = group ? group.pieces.filter((pos) => pos >= TRACK).length : 0;
      const dots = Array.from({ length: 4 }, (_, i) => `<i class="${i < home ? 'in' : ''}"></i>`).join('');
      return `<div class="if-player ${seat.id === game.currentSeatId ? 'on' : ''}" data-seat="${seat.id}" style="--c:${app.seatColor(seat.id)}">
        ${app.avatar(seat, 'sm')}<span class="if-pname">${app.esc(seat.name)}</span>
        <span class="if-home" title="${home} von 4 auf dem Floß-Steg">${dots}</span></div>`;
    }).join('');
  }

  /** Wohin die Figur als Nächstes läuft: aus dem Lager zum Startfeld, am Ende des Stegs zum Floß. */
  function ahead(slot, pos, piece) {
    if (pos < 0) return spot(slot, 0, piece);
    return pos >= LAST ? [C, C] : spot(slot, pos + 1, piece);
  }

  /** Stellt die Figur auf ihren Platz und dreht sie in Laufrichtung (auf dem kürzesten Weg). */
  function stand(el, slot, pos, piece) {
    const [x, y] = spot(slot, pos, piece);
    const [nx, ny] = ahead(slot, pos, piece);
    place(el, [x, y]);
    const turn = el.querySelector('.if-turn');
    const want = (Math.atan2(ny - y, nx - x) * 180) / Math.PI + 90;
    const now = Number(turn.dataset.angle ?? want);
    const angle = now + ((((want - now) % 360) + 540) % 360) - 180;
    turn.dataset.angle = angle;
    turn.style.transform = `rotate(${angle.toFixed(1)}deg)`;
  }

  function place(el, [x, y]) {
    el.style.transform = `translate(${x}px, ${y}px)`;
  }

  function renderBoard() {
    const owners = [];
    for (const seat of game.seats) if (game.groups[seat.id]) owners[game.groups[seat.id].slot] = app.seatColor(seat.id);
    const key = `${game.match}|${owners.join(',')}|${game.seats.map((s) => s.id).join(',')}`;
    const layer = () => $('if-pieces');
    if (key !== boardKey) {
      boardKey = key;
      $('if-board').innerHTML = boardSvg(owners);
      layer().innerHTML = game.seats.map((seat) => (game.groups[seat.id]?.pieces ?? []).map((_, piece) => `
        <g class="if-piece" data-seat="${seat.id}" data-piece="${piece}" style="--c:${app.seatColor(seat.id)}">
          <circle cy="-1" r="15" class="if-hit"/><circle r="12.5" class="if-glow"/>
          <ellipse cx="1.5" cy="3.5" rx="10" ry="7.5" class="if-shade"/>
          <g class="if-fig"><g class="if-turn"><g transform="translate(0 3) scale(1.15)">
            <ellipse cx="-6.5" cy="2.5" rx="3" ry="2" class="if-skin"/><ellipse cx="6.5" cy="2.5" rx="3" ry="2" class="if-skin"/>
            <ellipse cx="-6" cy="-5" rx="2.6" ry="1.9" class="if-skin"/><ellipse cx="6" cy="-5" rx="2.6" ry="1.9" class="if-skin"/>
            <circle cy="-10.5" r="4.2" class="if-skin"/><circle cx="-1.6" cy="-11.2" r=".7" class="if-eye"/><circle cx="1.6" cy="-11.2" r=".7" class="if-eye"/>
            <ellipse cy="-1.5" rx="7.8" ry="7" class="if-body"/>
            <path d="M0-6.2l4 2.4v4.6l-4 2.4-4-2.4v-4.6Z" class="if-plate"/>
            <path d="M0-6.2V-8.4M4-3.8l3-1.6M4 .8l3 1.6M0 3.2V5.4M-4 .8l-3 1.6M-4-3.8l-3-1.6" class="if-seam"/></g></g></g>
          <g class="if-num" aria-hidden="true"><circle cx="10" cy="-12" r="6.5"/><text x="10" y="-9.2" text-anchor="middle">${piece + 1}</text></g></g>`).join('')).join('');
      for (const el of layer().children) el.classList.add('still');
    }
    const turn = game.currentSeatId;
    const can = new Set(game.stage === 'move' && app.canAct() ? game.options.map((o) => o.piece) : []);
    const now = Date.now();
    for (const el of layer().children) {
      const group = game.groups[el.dataset.seat];
      const piece = Number(el.dataset.piece);
      const movable = el.dataset.seat === turn && can.has(piece);
      el.classList.toggle('can', movable);
      if (movable) {
        el.setAttribute('tabindex', '0');
        el.setAttribute('role', 'button');
        el.setAttribute('aria-label', `Figur ${piece + 1} ziehen`);
      } else {
        el.removeAttribute('tabindex');
        el.removeAttribute('role');
        el.removeAttribute('aria-label');
      }
      el.dataset.pos = group.pieces[piece];
      if ((walking.get(`${el.dataset.seat}:${piece}`) ?? 0) > now) continue;
      stand(el, group.slot, group.pieces[piece], piece);
    }
    stack();
    // Erst nach dem ersten Hinstellen gleiten die Figuren
    requestAnimationFrame(() => { for (const el of layer()?.children ?? []) el.classList.remove('still'); });
  }

  /**
   * Reihenfolge der Figuren übereinander: Wer hinter einer anderen herläuft, liegt über ihr – so ist der Kopf
   * immer zu sehen. Unten die Lager, dann die Stege (vorn am Floß zuunterst), oben der Rundweg.
   */
  function stack() {
    const layer = $('if-pieces');
    const now = Date.now();
    if (!layer || !game || [...walking.values()].some((until) => until > now)) return;
    const field = (el) => (game.groups[el.dataset.seat].slot * 10 + Number(el.dataset.pos)) % TRACK;
    const kids = [...layer.children];
    const onTrack = kids.filter((el) => Number(el.dataset.pos) >= 0 && Number(el.dataset.pos) < TRACK);
    // Der Rundweg ist ein Kreis: an einem freien Feld aufschneiden, von dort im Uhrzeigersinn zählen
    const taken = new Set(onTrack.map(field));
    let cut = 0;
    while (taken.has(cut)) cut++;
    const rank = (el) => {
      const pos = Number(el.dataset.pos);
      if (pos < 0) return 0;
      if (pos >= TRACK) return 1 + LAST - pos;
      return 10 + TRACK - ((field(el) - cut + TRACK) % TRACK);
    };
    const order = kids.slice().sort((p, q) => rank(p) - rank(q));
    if (order.some((el, i) => el !== kids[i])) layer.append(...order);
  }

  /** Lässt die gezogene Figur Feld für Feld laufen; eine geschlagene fliegt danach zurück ins Lager. */
  function walk(move) {
    const find = (seatId, piece) => root.querySelector(`.if-piece[data-seat="${seatId}"][data-piece="${piece}"]`);
    const el = find(move.seatId, move.piece);
    const group = game.groups[move.seatId];
    if (!el || !group) return;
    const path = [];
    if (move.from < 0) path.push(move.to);
    else for (let pos = move.from + 1; pos <= move.to; pos++) path.push(pos);
    const total = path.length * STEP_MS;
    walking.set(`${move.seatId}:${move.piece}`, Date.now() + total);
    stand(el, group.slot, move.from, move.piece);
    el.classList.add('walk');
    el.parentNode.append(el); // nach oben, über die anderen
    path.forEach((pos, i) => timers.push(setTimeout(() => stand(el, group.slot, pos, move.piece), i * STEP_MS + 20)));
    timers.push(setTimeout(() => el.classList.remove('walk'), total + 200));
    // Nach dem Laufen (und einem Wurf ins Lager) wieder richtig übereinanderlegen
    timers.push(setTimeout(stack, total + (move.hit ? 650 : 220)));
    if (move.hit) {
      const victim = find(move.hit.seatId, move.hit.piece);
      const other = game.groups[move.hit.seatId];
      if (victim && other) {
        walking.set(`${move.hit.seatId}:${move.hit.piece}`, Date.now() + total);
        stand(victim, other.slot, move.hit.from, move.hit.piece);
        timers.push(setTimeout(() => {
          victim.classList.add('thrown');
          stand(victim, other.slot, -1, move.hit.piece);
          timers.push(setTimeout(() => victim.classList.remove('thrown'), 600));
        }, total));
      }
    }
  }

  function renderPanel() {
    const roll = game.lastRoll;
    const fresh = roll && roll.seq !== shownRoll;
    if (roll) shownRoll = roll.seq;
    $('if-die').innerHTML = dieHtml(roll?.value ?? 0, fresh ? 'tumble' : '');
    $('if-die').style.setProperty('--c', roll ? app.seatColor(roll.seatId) : 'transparent');

    const status = $('if-status');
    const action = $('if-action');
    action.hidden = true;
    const choices = $('if-choices');
    choices.innerHTML = '';
    if (game.phase !== 'playing') {
      const winner = game.ranking[0];
      status.innerHTML = winner ? `${name(winner.seatId)} ${winner.home === 4 ? 'hat alle vier am Floß!' : 'liegt vorn.'}` : '';
      return;
    }
    const turn = game.currentSeatId;
    const yours = app.canAct();
    const who = mine(turn) ? 'Du' : name(turn);
    // Der letzte Wurf brachte nichts – kurz sagen, warum es weitergeht
    const missed = roll && !roll.playable ? `${mine(roll.seatId) ? 'Du würfelst' : `${name(roll.seatId)} würfelt`} ${roll.value} – kein Zug möglich. ` : '';
    if (game.stage === 'roll') {
      const tries = game.triesLeft > 1 ? ` (noch ${game.triesLeft} Würfe)` : '';
      const again = game.lastMove && game.lastMove.seatId === turn && roll?.seatId === turn && roll.value === 6 && roll.playable ? 'Eine 6 – noch einmal! ' : '';
      status.innerHTML = yours ? `${missed}${again}${who === 'Du' ? 'Du bist dran' : `${who} ist dran`} – würfle${tries}.` : `${missed}${who} würfelt …`;
      if (yours) {
        action.hidden = false;
        action.textContent = 'Würfeln';
        action.dataset.do = 'roll';
      }
      return;
    }
    const count = game.options.length;
    const hits = game.options.some((o) => o.hits);
    if (!yours) {
      status.innerHTML = `${who} würfelt <b>${game.die}</b> und zieht …`;
      return;
    }
    status.innerHTML = count === 1
      ? `Eine <b>${game.die}</b> – nur eine Figur kann ziehen${hits ? ' und schlägt' : ''}.`
      : `Eine <b>${game.die}</b> – tippe die Figur an, die ziehen soll${game.mustHit && hits ? ' (Schlagzwang)' : ''}.`;
    // Im Klappmodus wird unten getippt: ein Knopf je Figur, die ziehen kann – die Nummer steht auch an der Figur
    if (count > 1) {
      choices.innerHTML = game.options.map((o) => `<button class="btn if-choice" type="button" data-piece="${o.piece}">
        <b>${o.piece + 1}</b><span>${o.from < 0 ? 'raus aus dem Lager' : o.to >= LAST ? 'ans Floß' : o.to >= TRACK ? 'auf den Steg' : `${o.to - o.from} vor`}${o.hits ? ' · schlägt' : ''}</span></button>`).join('');
    }
    if (count === 1) {
      action.hidden = false;
      action.textContent = game.options[0].from < 0 ? 'Raus aus dem Lager' : 'Ziehen';
      action.dataset.do = 'step';
      action.dataset.piece = game.options[0].piece;
    }
  }

  Sammlung.registerGame({
    id: 'inselflucht',
    title: 'Inselflucht',
    // Titelbild: der Rundweg schräg gesehen, Schildkröten unterwegs, Floß im Teich, Würfel
    art: `<span class="if-art"><svg viewBox="0 0 96 72" aria-hidden="true"><rect width="96" height="72" fill="#2bb6c9"/><ellipse cx="48" cy="38" rx="50" ry="35" fill="rgba(255,255,255,.28)"/><ellipse cx="48" cy="38" rx="47" ry="32" fill="#f2d79b"/><ellipse cx="48" cy="37" rx="38" ry="24" fill="none" stroke="#e4c583" stroke-width="9.5"/><ellipse cx="48" cy="37" rx="27" ry="15" fill="#bfdc8e"/><ellipse cx="48" cy="37" rx="15" ry="9" fill="#5fd3d6"/><circle cx="86" cy="37" r="3.6" fill="#fff8e6" stroke="#b98f4d" stroke-width=".9"/><circle cx="82.23" cy="47.41" r="3.91" fill="#5bc4f0" stroke="#b98f4d" stroke-width=".9"/><circle cx="71.69" cy="55.76" r="4.16" fill="#fff8e6" stroke="#b98f4d" stroke-width=".9"/><circle cx="56.45" cy="60.39" r="4.30" fill="#fff8e6" stroke="#b98f4d" stroke-width=".9"/><circle cx="39.54" cy="60.39" r="4.30" fill="#fff8e6" stroke="#b98f4d" stroke-width=".9"/><circle cx="24.30" cy="55.76" r="4.16" fill="#fff8e6" stroke="#b98f4d" stroke-width=".9"/><circle cx="13.76" cy="47.41" r="3.91" fill="#fff8e6" stroke="#b98f4d" stroke-width=".9"/><circle cx="10" cy="37" r="3.6" fill="#fff8e6" stroke="#b98f4d" stroke-width=".9"/><circle cx="13.76" cy="26.58" r="3.28" fill="#7fdc9a" stroke="#b98f4d" stroke-width=".9"/><circle cx="24.30" cy="18.23" r="3.03" fill="#fff8e6" stroke="#b98f4d" stroke-width=".9"/><circle cx="39.54" cy="13.60" r="2.89" fill="#fff8e6" stroke="#b98f4d" stroke-width=".9"/><circle cx="56.45" cy="13.60" r="2.89" fill="#fff8e6" stroke="#b98f4d" stroke-width=".9"/><circle cx="71.69" cy="18.23" r="3.03" fill="#fff8e6" stroke="#b98f4d" stroke-width=".9"/><circle cx="82.23" cy="26.58" r="3.28" fill="#fff8e6" stroke="#b98f4d" stroke-width=".9"/><g transform="translate(48 35) scale(0.95)"><rect x="-10" y="-9" width="4" height="18" rx="2" fill="#b07a3c" stroke="#7a4f22" stroke-width=".6"/><rect x="-6" y="-9" width="4" height="18" rx="2" fill="#b07a3c" stroke="#7a4f22" stroke-width=".6"/><rect x="-2" y="-9" width="4" height="18" rx="2" fill="#b07a3c" stroke="#7a4f22" stroke-width=".6"/><rect x="2" y="-9" width="4" height="18" rx="2" fill="#b07a3c" stroke="#7a4f22" stroke-width=".6"/><rect x="6" y="-9" width="4" height="18" rx="2" fill="#b07a3c" stroke="#7a4f22" stroke-width=".6"/><rect x="-10.5" y="-6" width="21" height="2" rx="1" fill="#e9d9b0"/><rect x="-10.5" y="4" width="21" height="2" rx="1" fill="#e9d9b0"/><path d="M0 1V-15" stroke="#5c3a18" stroke-width="1.4" stroke-linecap="round"/><path d="M.7-14.5l8 3.6-8 3.6Z" fill="#ff6b5e" stroke="#14212b" stroke-width=".6"/></g><g transform="translate(39.54 59.39) rotate(-95) scale(1)" stroke="#14212b" stroke-width="1.2"><ellipse cx="-6.5" cy="4" rx="3" ry="2" fill="#9ad08a"/><ellipse cx="6.5" cy="4" rx="3" ry="2" fill="#9ad08a"/><ellipse cx="-6" cy="-3.5" rx="2.6" ry="1.9" fill="#9ad08a"/><ellipse cx="6" cy="-3.5" rx="2.6" ry="1.9" fill="#9ad08a"/><circle cy="-9" r="4.2" fill="#9ad08a"/><circle cx="-1.6" cy="-9.7" r=".7" fill="#14212b" stroke="none"/><circle cx="1.6" cy="-9.7" r=".7" fill="#14212b" stroke="none"/><ellipse cy="0" rx="7.8" ry="7" fill="#f07090"/><path d="M0-4.7l4 2.4v4.6l-4 2.4-4-2.4v-4.6Z" fill="rgba(255,255,255,.35)" stroke-width=".7"/><path d="M0-4.7V-6.9M4-2.3l3-1.6M4 2.3l3 1.6M0 4.7V6.9M-4 2.3l-3 1.6M-4-2.3l-3-1.6" fill="none" stroke-width=".7"/></g><g transform="translate(39.54 13.60) rotate(85) scale(0.75)" stroke="#14212b" stroke-width="1.2"><ellipse cx="-6.5" cy="4" rx="3" ry="2" fill="#9ad08a"/><ellipse cx="6.5" cy="4" rx="3" ry="2" fill="#9ad08a"/><ellipse cx="-6" cy="-3.5" rx="2.6" ry="1.9" fill="#9ad08a"/><ellipse cx="6" cy="-3.5" rx="2.6" ry="1.9" fill="#9ad08a"/><circle cy="-9" r="4.2" fill="#9ad08a"/><circle cx="-1.6" cy="-9.7" r=".7" fill="#14212b" stroke="none"/><circle cx="1.6" cy="-9.7" r=".7" fill="#14212b" stroke="none"/><ellipse cy="0" rx="7.8" ry="7" fill="#f6c044"/><path d="M0-4.7l4 2.4v4.6l-4 2.4-4-2.4v-4.6Z" fill="rgba(255,255,255,.35)" stroke-width=".7"/><path d="M0-4.7V-6.9M4-2.3l3-1.6M4 2.3l3 1.6M0 4.7V6.9M-4 2.3l-3 1.6M-4-2.3l-3-1.6" fill="none" stroke-width=".7"/></g><g transform="translate(13.76 46.41) rotate(-140) scale(0.95)" stroke="#14212b" stroke-width="1.2"><ellipse cx="-6.5" cy="4" rx="3" ry="2" fill="#9ad08a"/><ellipse cx="6.5" cy="4" rx="3" ry="2" fill="#9ad08a"/><ellipse cx="-6" cy="-3.5" rx="2.6" ry="1.9" fill="#9ad08a"/><ellipse cx="6" cy="-3.5" rx="2.6" ry="1.9" fill="#9ad08a"/><circle cy="-9" r="4.2" fill="#9ad08a"/><circle cx="-1.6" cy="-9.7" r=".7" fill="#14212b" stroke="none"/><circle cx="1.6" cy="-9.7" r=".7" fill="#14212b" stroke="none"/><ellipse cy="0" rx="7.8" ry="7" fill="#5bc4f0"/><path d="M0-4.7l4 2.4v4.6l-4 2.4-4-2.4v-4.6Z" fill="rgba(255,255,255,.35)" stroke-width=".7"/><path d="M0-4.7V-6.9M4-2.3l3-1.6M4 2.3l3 1.6M0 4.7V6.9M-4 2.3l-3 1.6M-4-2.3l-3-1.6" fill="none" stroke-width=".7"/></g><g transform="translate(82 56) rotate(10)"><rect x="-8.5" y="-7.5" width="19" height="19" rx="4.18" fill="rgba(0,0,0,.3)"/><rect x="-9.5" y="-9.5" width="19" height="19" rx="4.18" fill="#fffaf0" stroke="#14212b" stroke-width="1.2"/><circle cx="-4.75" cy="-4.75" r="1.61" fill="#14212b"/><circle cx="4.75" cy="-4.75" r="1.61" fill="#14212b"/><circle cx="-4.75" cy="0" r="1.61" fill="#14212b"/><circle cx="4.75" cy="0" r="1.61" fill="#14212b"/><circle cx="-4.75" cy="4.75" r="1.61" fill="#14212b"/><circle cx="4.75" cy="4.75" r="1.61" fill="#14212b"/></g><g transform="translate(13 25) scale(0.55)"><path d="M0 0C1-8 0-14-1-20" fill="none" stroke="#8a5a2b" stroke-width="3.2" stroke-linecap="round"/><path d="M-1-20C-8-26-15-23-18-17-11-21-6-20-1-20ZM-1-20C6-27 14-25 17-19 10-22 5-21-1-20ZM-1-20C-5-29-1-35 5-36 1-31 0-26-1-20ZM-1-20C-10-22-13-16-12-10-9-15-6-18-1-20ZM-1-20C8-22 12-16 11-10 8-15 4-18-1-20Z" fill="#2f9e5b"/></g></svg></span>`,
    rules: RULES,
    unit: 'am Floß',
    modeTexts: {
      solo: {
        text: 'Du gegen Computer-Gegner – jederzeit, ohne zu warten.',
        lobbyLead: 'Gespielt wird zu zweit bis viert. Wie viele Computer-Gegner sollen mitspielen?',
      },
      local: {
        text: 'Alle an einem Gerät: reihum würfeln und ziehen.',
        lobbyLead: 'Tragt ein, wer mitspielt – zwei bis vier. Computer-Gegner füllen auf Wunsch auf.',
      },
      online: {
        text: 'Jede Person am eigenen Handy – alle sehen dieselbe Insel.',
        lobbyLead: 'Schick den Link oder den Code an deine Freunde. Gespielt wird zu zweit bis viert – Computer-Gegner füllen auf.',
      },
    },

    mount(el, appRef) {
      app = appRef;
      root = el;
      root.innerHTML = TEMPLATE;
      boardKey = '';
      bind(root);
    },

    render(state, appRef) {
      app = appRef;
      game = state.game;
      const move = game.lastMove;
      if (game.match !== match) {
        match = game.match;
        // Was beim Öffnen schon gezogen war, läuft nicht noch einmal
        shownMove = move?.seq ?? null;
        shownRoll = game.lastRoll?.seq ?? null;
        finishAt = 0;
        walking.clear();
        timers.forEach(clearTimeout);
        timers = [];
      }
      renderPlayers();
      renderBoard();
      if (move && move.seq !== shownMove) {
        shownMove = move.seq;
        walk(move);
        // Den letzten Zug der Partie noch zeigen, bevor das Ergebnis kommt
        if (game.phase === 'finished') {
          finishAt = Date.now() + 1500;
          setTimeout(() => app.finishReady(), 1550);
        }
      }
      renderPanel();
    },

    holdFinish: () => Date.now() < finishAt,

    // Siegerehrung: groß die Figuren am Floß, klein daneben die gelaufenen Felder (total = Floß × 1000 + Felder)
    formatTotal: (total) => String(Math.floor(total / 1000)),
    rankingDetail(seatId, state) {
      const entry = state.game.ranking.find((r) => r.seatId === seatId);
      return entry ? `${entry.progress} Felder gelaufen` : '';
    },

    reset() {
      match = null;
      busy = false;
      boardKey = '';
      walking.clear();
      timers.forEach(clearTimeout);
      timers = [];
    },
  });
})();
