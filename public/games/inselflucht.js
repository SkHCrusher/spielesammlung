/* global Sammlung */
// Spielmodul „Inselflucht“: zeichnet die Insel (Strandweg um die Lagune, Lager, Stege, Floß), zeigt
// Würfel und Figuren und schickt Würfeln und Ziehen an den Server. Regeln und Computer laufen dort.

(() => {
  const RULES = `
    <ul>
      <li><b>Ziel:</b> Bring deine vier Gestrandeten einmal um die Lagune und über deinen Steg aufs Rettungsfloß. Wer zuerst alle vier dort hat, gewinnt.</li>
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
      <div class="if-players" id="if-players"></div>
      <div class="if-board" id="if-board"></div>
      <div class="if-panel">
        <div class="if-die" id="if-die" aria-live="polite"></div>
        <div class="if-side">
          <p class="if-status" id="if-status" role="status"></p>
          <button class="btn primary big" id="if-action" type="button" hidden></button>
        </div>
      </div>
      <div class="sync-veil" role="status">Verbinde …</div>
    </div>`;

  // ---- Insel: alle Maße im Raster 400 × 400 -------------------------------------------------------
  const TRACK = 40;
  const C = 200;
  const RING = 150;
  const LANE = [124, 101, 78, 55];
  const rad = (deg) => (deg * Math.PI) / 180;
  const polar = (r, deg) => [C + r * Math.cos(rad(deg)), C + r * Math.sin(rad(deg))];
  /** Winkel eines Feldes auf dem Strandweg; Feld 0 liegt oben links, weiter im Uhrzeigersinn. */
  const fieldAngle = (index) => -135 + index * (360 / TRACK);
  const slotAngle = (slot) => -135 + slot * 90;
  const laneAngle = (slot) => slotAngle(slot) - 360 / TRACK / 2;
  const campSpot = (slot, piece) => {
    const [x, y] = polar(222, slotAngle(slot));
    return [x + (piece % 2 ? 13 : -13), y + (piece < 2 ? -13 : 13)];
  };
  /** Wo steht eine Figur der Gruppe im Viertel `slot` mit Position `pos`? */
  function spot(slot, pos, piece) {
    if (pos < 0) return campSpot(slot, piece);
    if (pos < TRACK) return polar(RING, fieldAngle((slot * 10 + pos) % TRACK));
    return polar(LANE[pos - TRACK], laneAngle(slot));
  }

  const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
  const dieHtml = (value, cls = '') => `<span class="if-cube ${cls}${value ? '' : ' blank'}" aria-label="${value ? `Würfel zeigt ${value}` : 'Würfel'}">${
    Array.from({ length: 9 }, (_, i) => `<i class="${value && PIPS[value].includes(i) ? 'on' : ''}"></i>`).join('')}</span>`;

  const palm = (x, y, s = 1) => `<g transform="translate(${x} ${y}) scale(${s})" class="if-palm">
    <path d="M0 14C1 6 0 0-1-6" fill="none" stroke="#8a5a2b" stroke-width="3.2" stroke-linecap="round"/>
    <path d="M-1-6C-8-12-15-9-18-3-11-7-6-6-1-6ZM-1-6C6-13 14-11 17-5 10-8 5-7-1-6ZM-1-6C-5-15-1-21 5-22 1-17 0-12-1-6ZM-1-6C-10-8-13-2-12 4-9-1-6-4-1-6ZM-1-6C8-8 12-2 11 4 8-1 4-4-1-6Z" fill="#2f9e5b"/></g>`;

  /** Die Insel ohne Figuren; `owners[slot]` = Farbe der Gruppe in diesem Viertel (oder undefined). */
  function boardSvg(owners) {
    const tint = (slot) => owners[slot] ?? '#cdbf9c';
    const used = (slot) => owners[slot] !== undefined;
    const camps = [0, 1, 2, 3].map((slot) => {
      const [x, y] = polar(222, slotAngle(slot));
      return `<g class="if-camp ${used(slot) ? '' : 'off'}" style="--c:${tint(slot)}">
        <circle cx="${x}" cy="${y}" r="38" class="if-camp-sand"/>
        <circle cx="${x}" cy="${y}" r="30" class="if-camp-ring"/>
        ${[0, 1, 2, 3].map((p) => { const [sx, sy] = campSpot(slot, p); return `<circle cx="${sx}" cy="${sy}" r="9.5" class="if-camp-spot"/>`; }).join('')}
      </g>`;
    }).join('');
    const lanes = [0, 1, 2, 3].map((slot) => {
      const a = laneAngle(slot);
      const [x1, y1] = polar(140, a);
      const [x2, y2] = polar(38, a);
      const planks = LANE.map((r, i) => { const [x, y] = polar(r, a); return `<circle cx="${x}" cy="${y}" r="10" class="if-goal" data-goal="${slot}-${i}"/>`; }).join('');
      return `<g class="if-lane ${used(slot) ? '' : 'off'}" style="--c:${tint(slot)}">
        <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="if-jetty"/>
        <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="if-jetty-grain"/>
        ${planks}</g>`;
    }).join('');
    const fields = Array.from({ length: TRACK }, (_, i) => {
      const [x, y] = polar(RING, fieldAngle(i));
      const start = i % 10 === 0;
      const slot = i / 10;
      return `<circle cx="${x}" cy="${y}" r="10.2" class="if-field ${start ? `start ${used(slot) ? '' : 'off'}` : ''}" ${start ? `style="--c:${tint(slot)}"` : ''} data-field="${i}"/>`;
    }).join('');
    const logs = [-18, -9, 0, 9, 18].map((dx) => `<rect x="${C + dx - 4}" y="${C - 24}" width="8" height="48" rx="4" class="if-log"/>`).join('');
    return `<svg viewBox="0 0 400 400" class="if-svg" role="img" aria-label="Insel mit Strandweg, vier Lagern und dem Floß in der Lagune">
      <defs>
        <radialGradient id="if-sea" cx=".5" cy=".5" r=".75"><stop offset=".55" stop-color="#2bb6c9"/><stop offset="1" stop-color="#136f93"/></radialGradient>
        <radialGradient id="if-lagoon" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#7fe3e0"/><stop offset="1" stop-color="#31b9c7"/></radialGradient>
      </defs>
      <rect width="400" height="400" rx="26" fill="url(#if-sea)"/>
      <circle cx="${C}" cy="${C}" r="196" class="if-surf"/>
      <circle cx="${C}" cy="${C}" r="190" class="if-sand"/>
      ${camps}
      <circle cx="${C}" cy="${C}" r="135" fill="url(#if-lagoon)" class="if-water"/>
      <circle cx="${C}" cy="${C}" r="135" class="if-shore"/>
      ${palm(200, 22)}${palm(378, 204, .95)}${palm(200, 384, .9)}${palm(22, 204)}
      ${lanes}
      <g class="if-raft"><circle cx="${C}" cy="${C}" r="36" class="if-raft-shadow"/>${logs}
        <rect x="${C - 24}" y="${C - 15}" width="48" height="4" rx="2" class="if-rope"/><rect x="${C - 24}" y="${C + 11}" width="48" height="4" rx="2" class="if-rope"/>
        <path d="M${C} ${C + 4}V${C - 30}" class="if-mast"/><path d="M${C + 1.5} ${C - 29}l17 8-17 8Z" class="if-flag"/></g>
      ${fields}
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
          <circle r="14" class="if-hit"/><circle r="12.5" class="if-glow"/>
          <ellipse cx="0" cy="6.5" rx="7.5" ry="2.6" class="if-shade"/>
          <circle r="8.6" class="if-body"/><circle cx="-2.6" cy="-2.8" r="2.6" class="if-shine"/></g>`).join('')).join('');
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
      place(el, spot(group.slot, group.pieces[piece], piece));
    }
    // Erst nach dem ersten Hinstellen gleiten die Figuren
    requestAnimationFrame(() => { for (const el of layer()?.children ?? []) el.classList.remove('still'); });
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
    place(el, spot(group.slot, move.from, move.piece));
    el.classList.add('walk');
    el.parentNode.append(el); // nach oben, über die anderen
    path.forEach((pos, i) => timers.push(setTimeout(() => place(el, spot(group.slot, pos, move.piece)), i * STEP_MS + 20)));
    timers.push(setTimeout(() => el.classList.remove('walk'), total + 200));
    if (move.hit) {
      const victim = find(move.hit.seatId, move.hit.piece);
      const other = game.groups[move.hit.seatId];
      if (victim && other) {
        walking.set(`${move.hit.seatId}:${move.hit.piece}`, Date.now() + total);
        place(victim, spot(other.slot, move.hit.from, move.hit.piece));
        timers.push(setTimeout(() => {
          victim.classList.add('thrown');
          place(victim, spot(other.slot, -1, move.hit.piece));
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
    art: `<span class="if-art"><svg viewBox="0 0 96 72" aria-hidden="true">
      <ellipse cx="48" cy="52" rx="44" ry="14" fill="#2bb6c9"/><ellipse cx="48" cy="50" rx="30" ry="9" fill="#f2d79b"/>
      <path d="M40 50C41 38 40 30 38 22" fill="none" stroke="#8a5a2b" stroke-width="3.4" stroke-linecap="round"/>
      <path d="M38 22C28 14 18 18 14 26 24 20 31 21 38 22ZM38 22C48 12 60 15 64 23 54 19 46 20 38 22ZM38 22C32 9 38 2 46 0 41 7 39 14 38 22Z" fill="#2f9e5b"/>
      <g transform="translate(60 44)"><rect x="-13" y="-3" width="26" height="6" rx="3" fill="#b07a3c"/><rect x="-13" y="3" width="26" height="6" rx="3" fill="#9a6830"/>
        <path d="M0 -3V-22" stroke="#6b4420" stroke-width="2"/><path d="M1-21l12 6-12 6Z" fill="#ff6b5e"/></g></svg></span>`,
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
