/* global Sammlung */
// Spielmodul „Levelsprung“: zeichnet das Arcade-Brett (Level in Schlangenlinie, Boosts, Glitches, Schild-
// und Blitz-Felder), lässt die Figuren Schritt für Schritt laufen und springen und schickt nur „würfeln“
// an den Server. Regeln, Würfel und Computer laufen dort.

(() => {
  const RULES = `
    <ul>
      <li><b>Ziel:</b> Wer zuerst das letzte Level erreicht, gewinnt. Alle starten unter Level 1.</li>
      <li><b>Würfeln:</b> Wer dran ist, würfelt und läuft so viele Level weiter. Auf einem Level dürfen mehrere stehen.</li>
      <li><b>Boost</b> (grüner Strahl nach oben): Landest du an seinem Anfang, trägt er dich hinauf.</li>
      <li><b>Glitch</b> (pinker Riss nach unten): Landest du an seinem Anfang, wirft er dich zurück.</li>
      <li><b>Schild:</b> Auf einem Schild-Feld sammelst du einen Schild ein (höchstens einen). Er fängt den nächsten Glitch ab – dann ist er verbraucht.</li>
      <li><b>Blitz:</b> Ein Blitz-Feld schenkt dir sofort einen Extrawurf.</li>
      <li><b>Sechs:</b> Nach einer 6 bist du noch einmal dran.</li>
      <li><b>Ins Ziel:</b> Je nach Einstellung reicht es, das letzte Level zu erreichen oder zu überwürfeln – oder du musst es genau treffen
        (ist der Wurf zu hoch, bleibst du stehen).</li>
      <li><b>Neues Brett:</b> In jeder Partie liegen Boosts, Glitches, Schilde und Blitze woanders.</li>
    </ul>`;

  const TEMPLATE = `
    <div class="ls-layout" id="ls-layout">
      <div class="fold-a">
        <div class="ls-players" id="ls-players"></div>
        <div class="ls-board" id="ls-board"></div>
      </div>
      <div class="fold-b">
        <div class="ls-panel">
          <div class="ls-die" id="ls-die" aria-live="polite"></div>
          <div class="ls-side">
            <p class="ls-status" id="ls-status" role="status"></p>
            <button class="btn primary big" id="ls-action" type="button" hidden>Würfeln</button>
          </div>
        </div>
        <p class="ls-legend" aria-hidden="true"><span class="b">▲ Boost</span><span class="g">▼ Glitch</span><span class="s">⛨ Schild</span><span class="e">⚡ Extrawurf</span></p>
      </div>
      <div class="sync-veil" role="status">Verbinde …</div>
    </div>`;

  // ---- Brett: jedes Level ist 50 × 50 groß; darunter liegt der Startstreifen ----------------------
  const U = 50;
  const PAD = 8;
  const START_H = 40;
  /** Höhe eines Levels – niedriger als das Raster, damit zwischen den Reihen Luft bleibt. */
  const CELL_H = 37;
  const STEP_MS = 130;
  const JUMP_MS = 650;

  let app = null;
  let root = null;
  let game = null;
  let match = null;
  let boardKey = '';
  /** Wo die Figuren gerade gezeigt werden (läuft dem Stand des Servers hinterher, solange gelaufen wird). */
  let shown = {};
  let shownSeq = null;
  let walkingUntil = 0;
  let finishAt = 0;
  let timers = [];
  let busy = false;

  const $ = (id) => root.querySelector(`#${id}`);
  const name = (seatId) => `<b>${app.esc(app.seatName(seatId))}</b>`;
  const own = () => game.seats.filter((s) => !s.bot && s.ownerId === app.clientId);
  const mine = (seatId) => own().length === 1 && own()[0].id === seatId;
  const later = (fn, ms) => timers.push(setTimeout(fn, ms));

  /** Mitte eines Levels; die Reihen laufen abwechselnd nach rechts und links, unten beginnt es. */
  function center(level) {
    const { side, size } = game.board;
    const row = Math.floor((level - 1) / side);
    const at = (level - 1) % side;
    const col = row % 2 ? side - 1 - at : at;
    return [PAD + col * U + U / 2, PAD + (size / side - 1 - row) * U + U / 2];
  }
  /** Platz einer Figur: am Start nebeneinander im Startstreifen, sonst im Level – mehrere rücken zusammen. */
  function spotOf(seatId) {
    const level = shown[seatId] ?? 0;
    const index = game.seats.findIndex((s) => s.id === seatId);
    if (level <= 0) return [PAD + 74 + index * 27, PAD + (game.board.size / game.board.side) * U + START_H / 2 + 2];
    const here = game.seats.filter((s) => (shown[s.id] ?? 0) === level);
    const [x, y] = center(level);
    if (here.length === 1) return [x, y + 4];
    const i = here.findIndex((s) => s.id === seatId);
    const angle = (i / here.length) * Math.PI * 2 - Math.PI / 2;
    return [x + Math.cos(angle) * 11, y + 4 + Math.sin(angle) * 10];
  }

  const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
  const dieHtml = (value, cls = '') => `<span class="ls-cube ${cls}${value ? '' : ' blank'}" aria-label="${value ? `Würfel zeigt ${value}` : 'Würfel'}">${
    Array.from({ length: 9 }, (_, i) => `<i class="${value && PIPS[value].includes(i) ? 'on' : ''}"></i>`).join('')}</span>`;

  const SHIELD = 'M0-9 8-6v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10v-6Z';
  const BOLT = 'M2-10-6 2h5l-2 8 8-12H0Z';
  const fix = (n) => Math.round(n * 10) / 10;

  /** Riss eines Glitches: gezackte Linie von oben nach unten. */
  function zigzag([x1, y1], [x2, y2]) {
    const length = Math.hypot(x2 - x1, y2 - y1);
    const parts = Math.max(4, Math.round(length / 16));
    const nx = -(y2 - y1) / length;
    const ny = (x2 - x1) / length;
    const points = [`M${fix(x1)} ${fix(y1)}`];
    for (let i = 1; i < parts; i++) {
      const t = i / parts;
      const off = (i % 2 ? 1 : -1) * 4.5;
      points.push(`L${fix(x1 + (x2 - x1) * t + nx * off)} ${fix(y1 + (y2 - y1) * t + ny * off)}`);
    }
    points.push(`L${fix(x2)} ${fix(y2)}`);
    return points.join('');
  }

  function boardSvg() {
    const { size, side, boosts, glitches, shields, extras } = game.board;
    const rows = size / side;
    const w = side * U + PAD * 2;
    const h = rows * U + PAD * 2 + START_H;
    const kind = new Map();
    for (const [from] of boosts) kind.set(from, 'boost');
    for (const [from] of glitches) kind.set(from, 'glitch');
    for (const level of shields) kind.set(level, 'shield');
    for (const level of extras) kind.set(level, 'extra');
    let cells = '';
    for (let level = 1; level <= size; level++) {
      const [x, y] = center(level);
      const cls = level === size ? 'goal' : kind.get(level) ?? ((level + Math.floor((level - 1) / side)) % 2 ? 'a' : 'b');
      // Die Level einer Reihe stoßen aneinander, zwischen den Reihen bleibt Luft – so liest sich das Brett als Weg
      cells += `<g class="ls-cell ${cls}" data-level="${level}"><rect x="${x - U / 2 + 1.5}" y="${y - CELL_H / 2}" width="${U - 3}" height="${CELL_H}" rx="6"/>
        <text x="${x - U / 2 + 6}" y="${y - CELL_H / 2 + 12}">${level}</text>${
        level === size ? `<path class="ls-crown" transform="translate(${x + 3} ${y + 5}) scale(.82)" d="M-13 8h26l3-17-8 7-8-11-8 11-8-7Z"/>`
        : kind.get(level) === 'shield' ? `<path class="ls-icon" transform="translate(${x + 8} ${y + 3}) scale(.85)" d="${SHIELD}"/>`
        : kind.get(level) === 'extra' ? `<path class="ls-icon" transform="translate(${x + 8} ${y + 3}) scale(.85)" d="${BOLT}"/>` : ''}</g>`;
    }
    // Der Weg: ein Band durch alle Level, an den Reihenenden geht es mit einem Pfeil nach oben; kleine Pfeile zeigen die Laufrichtung
    let track = `M${center(1).join(' ')}`;
    for (let level = 2; level <= size; level++) track += `L${center(level).join(' ')}`;
    let marks = '';
    for (let level = 1; level < size; level++) {
      const [x1, y1] = center(level);
      const [x2, y2] = center(level + 1);
      if (y1 !== y2) marks += `<g class="ls-turn"><rect x="${x1 - 13}" y="${y2 + CELL_H / 2 - 3}" width="26" height="${U - CELL_H + 6}" rx="5"/><path d="M${x1} ${(y1 + y2) / 2 - 5}l6 9h-12Z"/></g>`;
      else marks += `<path class="ls-way" d="M${(x1 + x2) / 2 + (x2 > x1 ? 3 : -3)} ${y1 + CELL_H / 2 - 7}l${x2 > x1 ? -7 : 7} -4.5v9Z"/>`;
    }
    const beam = ([from, to], i) => {
      const [x1, y1] = center(from);
      const [x2, y2] = center(to);
      const angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
      return `<g class="ls-boost" style="--d:${(i % 4) * -0.4}s"><path class="glow" d="M${x1} ${y1}L${x2} ${y2}"/><path class="core" d="M${x1} ${y1}L${x2} ${y2}"/>
        <circle cx="${x1}" cy="${y1}" r="9"/><path class="tip" transform="translate(${x2} ${y2}) rotate(${fix(angle)})" d="M9 0-5-9v18Z"/></g>`;
    };
    const rift = ([from, to], i) => {
      const [x1, y1] = center(from);
      const [x2, y2] = center(to);
      const angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
      return `<g class="ls-glitch" style="--d:${(i % 4) * -0.3}s"><path class="glow" d="${zigzag([x1, y1], [x2, y2])}"/><path class="core" d="${zigzag([x1, y1], [x2, y2])}"/>
        <rect x="${x1 - 9}" y="${y1 - 9}" width="18" height="18" rx="3" transform="rotate(45 ${x1} ${y1})"/><path class="tip" transform="translate(${x2} ${y2}) rotate(${fix(angle)})" d="M9 0-5-9v18Z"/></g>`;
    };
    const startY = PAD + rows * U + 4;
    return `<svg class="ls-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Brett mit ${size} Leveln">
      <rect class="ls-bg" width="${w}" height="${h}" rx="16"/>
      <path class="ls-track" d="${track}"/>
      <g class="ls-cells">${cells}</g>
      <g class="ls-marks">${marks}</g>
      <g class="ls-start"><rect x="${PAD + 2}" y="${startY}" width="${w - PAD * 2 - 4}" height="${START_H - 6}" rx="9"/><text x="${PAD + 12}" y="${startY + 22}">START</text></g>
      <g class="ls-jumps">${boosts.map(beam).join('')}${glitches.map(rift).join('')}</g>
      <g class="ls-pieces" id="ls-pieces"></g>
      <g class="ls-fx" id="ls-fx"></g>
    </svg>`;
  }

  function renderBoard() {
    const key = `${game.match}:${JSON.stringify(game.board)}`;
    if (key !== boardKey) {
      boardKey = key;
      $('ls-board').innerHTML = boardSvg();
    }
    const layer = $('ls-pieces');
    for (const seat of game.seats) {
      let piece = layer.querySelector(`[data-seat="${seat.id}"]`);
      if (!piece) {
        layer.insertAdjacentHTML('beforeend', `<g class="ls-piece" data-seat="${seat.id}" style="--c:${app.seatColor(seat.id)}">
          <circle class="aura" r="15"/><ellipse class="shade" cy="11" rx="9" ry="3"/><circle class="body" r="10.5"/>
          <text y="4">${app.esc(seat.name.slice(0, 1).toUpperCase())}</text></g>`);
        piece = layer.lastElementChild;
      }
      const [x, y] = spotOf(seat.id);
      piece.style.transform = `translate(${fix(x)}px, ${fix(y)}px)`;
      piece.classList.toggle('on', game.phase === 'playing' && seat.id === game.currentSeatId);
      piece.classList.toggle('shielded', !!game.shields[seat.id] && Date.now() >= walkingUntil);
      piece.dataset.level = shown[seat.id] ?? 0;
    }
  }

  /** Kurzer Schriftzug über einem Level: BOOST!, GLITCH! … */
  function flash(level, text, cls) {
    const [x, y] = level > 0 ? center(level) : spotOf(game.currentSeatId);
    $('ls-fx').insertAdjacentHTML('beforeend', `<text class="ls-pop ${cls}" x="${x}" y="${y - 14}">${text}</text>`);
    const el = $('ls-fx').lastElementChild;
    later(() => el.remove(), 1100);
  }

  /** Zeigt den Zug: Würfel, dann Schritt für Schritt bis zum Feld, dann Boost oder Glitch. */
  function play(move) {
    $('ls-die').style.setProperty('--c', app.seatColor(move.seatId));
    $('ls-die').innerHTML = dieHtml(move.roll, 'tumble');
    const steps = move.to - move.from;
    const start = 320;
    for (let i = 1; i <= steps; i++) {
      later(() => {
        shown[move.seatId] = move.from + i;
        renderBoard();
      }, start + i * STEP_MS);
    }
    let end = start + steps * STEP_MS;
    if (move.over) later(() => flash(move.from, 'ZU HOCH', 'bad'), start);
    if (move.blocked) later(() => flash(move.to, 'SCHILD!', 'good'), end + 60);
    if (move.shield) later(() => flash(move.to, '+ SCHILD', 'good'), end + 60);
    if (move.jump) {
      const piece = $('ls-pieces').querySelector(`[data-seat="${move.seatId}"]`);
      later(() => {
        flash(move.to, move.jump.kind === 'boost' ? 'BOOST!' : 'GLITCH!', move.jump.kind === 'boost' ? 'good' : 'bad');
        piece?.classList.add('warp', move.jump.kind);
        shown[move.seatId] = move.jump.to;
        renderBoard();
      }, end + 180);
      end += 180 + JUMP_MS;
      later(() => piece?.classList.remove('warp', 'boost', 'glitch'), end);
    } else if (move.again && move.roll !== 6) later(() => flash(move.to, 'EXTRAWURF!', 'good'), end + 60);
    walkingUntil = Date.now() + end + 80;
    later(() => { if (game) { renderBoard(); renderPlayers(); renderPanel(); } }, end + 100);
    return end;
  }

  function renderPlayers() {
    const lead = Math.max(...game.seats.map((s) => game.positions[s.id] ?? 0));
    $('ls-players').innerHTML = game.seats.map((seat) => {
      const level = shown[seat.id] ?? 0;
      return `<div class="ls-player ${game.phase === 'playing' && seat.id === game.currentSeatId ? 'on' : ''}" data-seat="${seat.id}" style="--c:${app.seatColor(seat.id)}">
        ${app.avatar(seat, 'sm')}<span class="ls-pname">${app.esc(seat.name)}</span>
        <span class="ls-level">${level > 0 ? `Level <b>${level}</b>` : 'Start'}${lead > 0 && (game.positions[seat.id] ?? 0) === lead && Date.now() >= walkingUntil ? ' <i title="vorn">★</i>' : ''}</span>
        ${game.shields[seat.id] && Date.now() >= walkingUntil ? `<svg class="ls-has" viewBox="-10 -11 20 22" role="img" aria-label="trägt einen Schild"><path d="${SHIELD}"/></svg>` : ''}
      </div>`;
    }).join('');
  }

  function describe(move) {
    const who = mine(move.seatId) ? 'Du würfelst' : `${name(move.seatId)} würfelt`;
    let text = `${who} <b>${move.roll}</b>`;
    if (move.over) text += ' – zu hoch, die Figur bleibt stehen.';
    else if (move.jump?.kind === 'boost') text += ` – Boost auf Level <b>${move.jump.to}</b>!`;
    else if (move.jump?.kind === 'glitch') text += ` – Glitch! Zurück auf Level <b>${move.jump.to}</b>.`;
    else if (move.blocked) text += ' – der Schild fängt den Glitch ab.';
    else if (move.shield) text += ' – Schild eingesammelt.';
    else text += '.';
    if (move.again) text += move.roll === 6 ? ' Eine 6 – noch einmal!' : ' Blitz – Extrawurf!';
    return text;
  }

  function renderPanel() {
    const status = $('ls-status');
    const action = $('ls-action');
    const move = game.lastMove;
    const walking = Date.now() < walkingUntil;
    action.hidden = true;
    if (!move) {
      $('ls-die').style.setProperty('--c', app.seatColor(game.currentSeatId ?? game.seats[0]?.id));
      $('ls-die').innerHTML = dieHtml(0);
    } else if (!$('ls-die').firstElementChild) $('ls-die').innerHTML = dieHtml(move.roll);
    const last = move ? `${describe(move)} ` : '';
    if (game.phase === 'finished') {
      const winner = game.ranking[0];
      const top = winner && winner.total >= game.board.size;
      status.innerHTML = `${last}${winner ? `${name(winner.seatId)} ${top ? 'knackt das letzte Level!' : 'liegt vorn.'}` : ''}`;
      return;
    }
    const turn = game.currentSeatId;
    const yours = app.canAct();
    const who = mine(turn) ? 'Du bist' : `${name(turn)} ist`;
    status.innerHTML = yours ? `${last}${who} dran – würfle.` : `${last}${name(turn)} würfelt …`;
    if (yours) {
      action.hidden = false;
      action.disabled = walking || busy;
    }
  }

  async function roll() {
    if (busy || Date.now() < walkingUntil) return;
    busy = true;
    $('ls-action').disabled = true;
    await app.move('roll');
    busy = false;
    if (game && root.isConnected) renderPanel();
  }

  Sammlung.registerGame({
    id: 'levelsprung',
    title: 'Levelsprung',
    // Titelbild: Neon-Raster, ein Boost nach oben, ein Glitch nach unten, Figur und Würfel
    art: `<span class="ls-art"><svg viewBox="0 0 96 72" aria-hidden="true"><rect width="96" height="72" fill="#0d0b26"/>
      <path d="M0 18h96M0 36h96M0 54h96M16 0v72M32 0v72M48 0v72M64 0v72M80 0v72" stroke="#3a2f8f" stroke-width="1"/>
      <rect x="66" y="4" width="26" height="12" rx="3" fill="#ffd23f"/><path d="M72 13h14l1.5-7-4 3-4.500-5-4.500 5-4-3Z" fill="#0d0b26"/>
      <path d="M24 60 40 24" stroke="#39ffb0" stroke-width="9" stroke-linecap="round" opacity=".28"/><path d="M24 60 40 24" stroke="#39ffb0" stroke-width="3.500" stroke-linecap="round"/><path d="M43 17l1 12-9-4Z" fill="#39ffb0"/>
      <path d="M74 24l-7 6 8 5-9 6 8 5-8 7" fill="none" stroke="#ff3ea5" stroke-width="8" stroke-linejoin="round" stroke-linecap="round" opacity=".28"/><path d="M74 24l-7 6 8 5-9 6 8 5-8 7" fill="none" stroke="#ff3ea5" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="24" cy="60" r="8" fill="#38d6ff" stroke="#fff" stroke-width="2"/>
      <g transform="translate(52 52) rotate(-10)"><rect x="-9" y="-9" width="18" height="18" rx="4" fill="#fff" stroke="#0d0b26" stroke-width="1.200"/><circle cx="-4.500" cy="-4.500" r="1.600" fill="#0d0b26"/><circle r="1.600" fill="#0d0b26"/><circle cx="4.500" cy="4.500" r="1.600" fill="#0d0b26"/></g></svg></span>`,
    rules: RULES,
    unit: 'Level',
    modeTexts: {
      solo: {
        text: 'Du gegen Computer-Gegner – jederzeit, ohne zu warten.',
        lobbyLead: 'Gespielt wird zu zweit bis sechst. Wie viele Computer-Gegner sollen mitspielen?',
      },
      local: {
        text: 'Alle an einem Gerät: reihum würfeln.',
        lobbyLead: 'Tragt ein, wer mitspielt – zwei bis sechs. Computer-Gegner füllen auf Wunsch auf.',
      },
      online: {
        text: 'Jede Person am eigenen Handy – alle sehen dasselbe Brett.',
        lobbyLead: 'Schick den Link oder den Code an deine Freunde. Gespielt wird zu zweit bis sechst – Computer-Gegner füllen auf.',
      },
    },

    mount(el, appRef) {
      app = appRef;
      root = el;
      root.innerHTML = TEMPLATE;
      boardKey = '';
      root.addEventListener('click', (event) => {
        const action = event.target.closest('#ls-action');
        if (action && !action.disabled) roll();
      });
    },

    render(state, appRef) {
      app = appRef;
      game = state.game;
      if (!game.board) return;
      const move = game.lastMove;
      if (game.match !== match) {
        match = game.match;
        timers.forEach(clearTimeout);
        timers = [];
        // Was beim Öffnen schon gelaufen war, läuft nicht noch einmal
        shown = { ...game.positions };
        shownSeq = move?.seq ?? null;
        walkingUntil = 0;
        finishAt = 0;
        boardKey = '';
        $('ls-die').innerHTML = '';
      }
      const fresh = move && move.seq !== shownSeq;
      if (!fresh && Date.now() >= walkingUntil) shown = { ...game.positions };
      renderBoard();
      if (fresh) {
        shownSeq = move.seq;
        // Alle anderen stehen, wo der Server sie sieht; nur die Figur am Zug läuft
        shown = { ...game.positions, [move.seatId]: move.from };
        renderBoard();
        const length = play(move);
        if (game.phase === 'finished') {
          finishAt = Date.now() + length + 700;
          later(() => app.finishReady(), length + 750);
        }
      }
      renderPlayers();
      renderPanel();
    },

    holdFinish: () => Date.now() < finishAt,

    rankingDetail(seatId, state) {
      const total = state.game.ranking.find((r) => r.seatId === seatId)?.total ?? 0;
      return total >= (state.game.board?.size ?? Infinity) ? 'letztes Level geknackt' : total > 0 ? 'Level erreicht' : 'noch am Start';
    },

    reset() {
      match = null;
      game = null;
      busy = false;
      boardKey = '';
      shown = {};
      walkingUntil = 0;
      finishAt = 0;
      timers.forEach(clearTimeout);
      timers = [];
    },
  });
})();
