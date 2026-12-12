/* global Sammlung */
// Spielmodul „Würfelglück“: zeichnet Spieltisch und Bogen und schickt Spielzüge.
// Regeln rechnet der Server; Lobby, Räume, Ergebnis und Verbindung kommen aus app.js.

(() => {
  const UPPER = [
    { id: 'einser', label: 'Einser', help: 'Zählt nur die Einsen. Beispiel: 1-1-1-4-5 → 3 Punkte.' },
    { id: 'zweier', label: 'Zweier', help: 'Zählt nur die Zweien. Beispiel: 2-2-2-4-5 → 6 Punkte.' },
    { id: 'dreier', label: 'Dreier', help: 'Zählt nur die Dreien. Beispiel: 3-3-3-1-5 → 9 Punkte.' },
    { id: 'vierer', label: 'Vierer', help: 'Zählt nur die Vieren. Beispiel: 4-4-4-1-5 → 12 Punkte.' },
    { id: 'fuenfer', label: 'Fünfer', help: 'Zählt nur die Fünfen. Beispiel: 5-5-5-1-2 → 15 Punkte.' },
    { id: 'sechser', label: 'Sechser', help: 'Zählt nur die Sechsen. Beispiel: 6-6-6-1-2 → 18 Punkte.' },
  ];
  const LOWER = [
    { id: 'dreierpasch', label: 'Dreierpasch', help: 'Mindestens drei gleiche Würfel. Es zählt die Summe aller fünf Würfel.' },
    { id: 'viererpasch', label: 'Viererpasch', help: 'Mindestens vier gleiche Würfel. Es zählt die Summe aller fünf Würfel.' },
    { id: 'fullHouse', label: 'Full House', help: 'Drei gleiche und zwei gleiche, z. B. 2-2-5-5-5. Immer 25 Punkte.' },
    { id: 'kleineStrasse', label: 'Kleine Straße', help: 'Vier Zahlen in Folge: 1-2-3-4, 2-3-4-5 oder 3-4-5-6. Immer 30 Punkte.' },
    { id: 'grosseStrasse', label: 'Große Straße', help: 'Fünf Zahlen in Folge: 1-2-3-4-5 oder 2-3-4-5-6. Immer 40 Punkte.' },
    { id: 'fuenferpasch', label: 'Fünferpasch', help: 'Fünf gleiche Würfel. 50 Punkte!' },
    { id: 'chance', label: 'Chance', help: 'Passt immer: Es zählt die Summe aller Würfel. Gut als Rettung für einen schlechten Wurf.' },
  ];
  const ALL = [...UPPER, ...LOWER];
  const LABEL = Object.fromEntries(ALL.map((c) => [c.id, c.label]));
  // Pips im 3×3-Raster (1 = oben links … 9 = unten rechts)
  const PIPS = { 1: [5], 2: [3, 7], 3: [3, 5, 7], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };

  const RULES = `
    <ul>
      <li>Wer dran ist, hat bis zu <b>drei Würfe</b>. Nach jedem Wurf kannst du Würfel antippen, um sie zu <b>halten</b>.</li>
      <li>Danach trägst du den Wurf in <b>ein freies Feld</b> deines Bogens ein. Passt nichts, streichst du ein Feld (0 Punkte).</li>
      <li><b>Schnell eintragen:</b> Ein Feld kurz antippen und dann bestätigen – oder das Feld <b>3 Sekunden gedrückt halten</b>, dann wird es sofort eingetragen.</li>
      <li>Nach 13 Runden ist der Bogen voll. Die meisten Punkte gewinnen.</li>
      <li><b>Bonus:</b> Mit mindestens 63 Punkten oben (Einser bis Sechser) gibt es 35 Punkte extra. Faustregel: in jedem Feld dreimal die Augenzahl – die Plus/Minus-Zahl im Bogen zeigt, wo du stehst.</li>
      <li><b>Joker:</b> Ein weiterer Fünferpasch, obwohl das Feld schon belegt ist, muss ins passende obere Feld. Ist das voll, darfst du ihn unten beliebig nutzen – Full House und Straßen zählen dann voll. Stehen im Fünferpasch-Feld schon die 50, gibt es für jeden weiteren Fünferpasch außerdem <b>100 Punkte extra</b> (nicht, wenn das Feld gestrichen wurde).</li>
    </ul>
    <dl class="rules-table">${ALL.map((c) => `<dt>${c.label}</dt><dd>${c.help}</dd>`).join('')}</dl>`;

  const TEMPLATE = `
    <div class="game-layout">
      <div class="table-wrap fold-b fold-own">
        <div class="felt" id="felt">
          <div class="turn-banner" id="turn-banner"></div>
          <div class="dice-row" id="dice"></div>
          <div class="roll-row">
            <button class="btn roll" id="roll" type="button">Würfeln</button>
            <div class="rolls-left" id="rolls-left" aria-label="Verbleibende Würfe"></div>
          </div>
          <p class="table-hint" id="table-hint"></p>
          <div class="option-chips" id="option-chips"></div>
          <div class="sync-veil" role="status">Verbinde …</div>
        </div>
        <div class="players-strip" id="players-strip"></div>
      </div>
      <div class="sheet-wrap fold-a fold-own">
        <div class="sheet" id="sheet"></div>
        <p class="sheet-hint">Tippe auf einen Feldnamen für eine Erklärung.</p>
        <details class="history" id="history">
          <summary>Würfelverlauf <span class="history-count" id="history-count"></span></summary>
          <ol class="history-list" id="history-list"></ol>
        </details>
      </div>
    </div>
    <div class="confirm-bar" id="confirm-bar" hidden>
      <div class="confirm-text" id="confirm-text"></div>
      <button class="btn ghost" id="confirm-cancel" type="button">Abbrechen</button>
      <button class="btn primary" id="confirm-ok" type="button">Eintragen</button>
    </div>`;

  const $ = (id) => document.getElementById(id);
  let app;
  let room;
  let game;
  let selected = null;
  const HOLD_MS = 3000;
  let hold = null; // { cat, button, timer, x, y } solange ein Feld gedrückt gehalten wird
  let swallowClick = false;
  let selectionKey = '';
  let lastRollSeq = null;
  let lastActionSeq = null;
  let lastTurnSeat = null;
  let rollingUntil = 0;
  let rollTimer = null;
  let scrollUp = false;

  const esc = (s) => app.esc(s);
  const isRolling = () => Date.now() < rollingUntil;

  function dieHtml(value, { held = false, blank = false, disabled = true, index = 0, rolling = false } = {}) {
    const pips = blank ? '' : PIPS[value].map((p) => `<i class="pip p${p}"></i>`).join('');
    const cls = ['die', held && 'held', blank && 'blank', rolling && 'rolling'].filter(Boolean).join(' ');
    const label = blank ? 'Würfel' : `Würfel ${value}${held ? ', gehalten' : ''}`;
    return `<button class="${cls}" type="button" data-die="${index}" ${disabled ? 'disabled' : ''} aria-label="${label}" style="--r:${(index * 37) % 9 - 4}deg">
      <span class="face">${pips}</span>${held ? '<span class="held-tag">gehalten</span>' : ''}</button>`;
  }

  // ---- Spieltisch --------------------------------------------------------------------------------

  function renderTable() {
    const t = game.turn;
    const felt = $('felt');
    felt.classList.toggle('finished', game.phase === 'finished');

    if (game.phase === 'finished') {
      const best = game.ranking[0];
      const winners = game.ranking.filter((r) => r.total === best.total).map((r) => app.seatName(r.seatId));
      $('turn-banner').innerHTML = `<span class="banner-main">🏆 ${esc(winners.join(' & '))} ${winners.length > 1 ? 'gewinnen' : 'gewinnt'} mit ${best.total} Punkten</span>`;
      $('dice').innerHTML = [5, 5, 5, 5, 5].map((v, i) => dieHtml(v, { index: i })).join('');
      $('roll').textContent = app.isHost() ? 'Nochmal spielen' : `Warte auf ${app.hostName()} …`;
      $('roll').disabled = !app.isHost();
      $('roll').dataset.mode = 'again';
      $('rolls-left').innerHTML = '';
      $('table-hint').innerHTML = '<button class="link" id="show-result" type="button">Ergebnis anzeigen</button>';
      $('option-chips').innerHTML = '';
      return;
    }
    $('roll').dataset.mode = 'roll';

    const seat = app.seat(t.seatId);
    const act = app.canAct();
    let sub = `Runde ${Math.min(t.round, 13)} von 13`;
    if (seat.bot) sub = 'Computer';
    else if (act && seat.ownerId === app.clientId && app.sharedDevice() && t.rollsUsed === 0) sub = 'Handy weitergeben 📱';
    $('turn-banner').innerHTML = `${app.avatar(seat)}<span class="banner-main"><b>${esc(seat.name)}</b> ist dran</span><span class="banner-sub">${sub}</span>`;
    felt.style.setProperty('--turn', app.seatColor(seat.id));

    // Würfel
    const rolling = isRolling();
    $('dice').innerHTML = t.dice.map((value, i) => {
      const animate = rolling && !t.held[i];
      return dieHtml(animate ? 1 + Math.floor(Math.random() * 6) : value, {
        index: i,
        held: t.held[i],
        blank: t.rollsUsed === 0,
        rolling: animate,
        disabled: !act || t.rollsUsed === 0 || t.rollsLeft === 0 || rolling,
      });
    }).join('');

    const allHeld = t.rollsUsed > 0 && t.held.every(Boolean);
    $('roll').disabled = !act || t.rollsLeft === 0 || allHeld || rolling;
    $('roll').textContent = t.rollsUsed === 0 ? 'Würfeln' : t.rollsLeft === 0 ? 'Keine Würfe mehr' : 'Nochmal würfeln';
    $('rolls-left').innerHTML = [0, 1, 2].map((i) => `<i class="${i < t.rollsLeft ? 'on' : ''}"></i>`).join('')
      + `<span>${t.rollsLeft} ${t.rollsLeft === 1 ? 'Wurf' : 'Würfe'}</span>`;

    // Hinweistext
    let hint;
    if (seat.bot) hint = rolling ? '…' : `${esc(seat.name)} überlegt …`;
    else if (!act) hint = `${esc(seat.name)} ${t.rollsUsed === 0 ? 'ist am Zug …' : 'überlegt …'}`;
    else if (t.rollsUsed === 0) hint = 'Los geht’s – würfle!';
    else if (rolling) hint = '…';
    else if (t.joker) hint = t.extra
      ? '<b>Fünferpasch-Joker: +100 Punkte extra!</b> Das Feld ist schon belegt – siehe Regeln (?).'
      : '<b>Fünferpasch-Joker!</b> Das Feld ist schon belegt – siehe Regeln (?).';
    else if (t.rollsLeft === 0) hint = 'Wähle ein Feld im Bogen – oder halte es 3 Sekunden gedrückt.';
    else hint = 'Tippe Würfel an, um sie zu halten – oder trag direkt ein.';
    $('table-hint').innerHTML = hint;

    // Was passt? – die besten Möglichkeiten als Schnellwahl (nicht beim Computer)
    if (t.rollsUsed > 0 && !rolling && !seat.bot) {
      const entries = Object.entries(t.options).sort((a, b) =>
        (b[0] === t.suggestion) - (a[0] === t.suggestion) || b[1] - a[1]);
      // Klappmodus: unten wird getippt – dort stehen alle offenen Felder, auch die zum Streichen
      const fold = document.documentElement.classList.contains('fold');
      const useful = fold ? entries : entries.filter(([, p]) => p > 0).slice(0, 4);
      const chips = useful.map(([cat, points]) =>
        `<button class="opt ${cat === t.suggestion ? 'tip' : ''} ${cat === selected ? 'sel' : ''} ${points > 0 ? '' : 'zero'}" type="button" data-pick="${cat}" ${act ? '' : 'disabled'}>
          ${cat === t.suggestion ? '<span class="star" title="Tipp">★</span>' : ''}${LABEL[cat]} <b>${points}</b></button>`);
      if (useful.length === 0) chips.push(`<span class="opt none">Nichts passt – ${t.rollsLeft > 0 ? 'nochmal würfeln oder ' : ''}ein Feld streichen${t.suggestion ? ` (Tipp: ${LABEL[t.suggestion]})` : ''}</span>`);
      $('option-chips').innerHTML = `<span class="opt-label">${fold ? 'Eintragen:' : 'Passt:'}</span>${chips.join('')}`;
    } else {
      $('option-chips').innerHTML = '';
    }
  }

  function renderStrip() {
    $('players-strip').innerHTML = game.seats.map((seat) => `
      <div class="strip-item ${seat.id === game.currentSeatId ? 'current' : ''}" style="--c:${app.seatColor(seat.id)}">
        ${app.avatar(seat)}<span class="strip-name">${esc(seat.name)}${seat.ownerConnected ? '' : ' <em>offline</em>'}</span>
        <span class="strip-total">${game.sheets[seat.id].totals.total}</span>
      </div>`).join('');
  }

  // ---- Bogen -------------------------------------------------------------------------------------

  function cell(seat, cat) {
    const value = game.sheets[seat.id].sheet[cat];
    const t = game.turn;
    if (value !== undefined) {
      const fresh = game.lastAction && game.lastAction.seatId === seat.id && game.lastAction.category === cat;
      return `<td class="val ${value === 0 ? 'zero' : ''} ${fresh ? 'fresh' : ''}">${value === 0 ? '–' : value}</td>`;
    }
    const isCurrent = t && t.seatId === seat.id && t.rollsUsed > 0 && !isRolling();
    if (isCurrent && t.options[cat] !== undefined) {
      const points = t.options[cat];
      const cls = ['opt-cell', points === 0 && 'zero', cat === t.suggestion && !seat.bot && 'tip', cat === selected && 'sel'].filter(Boolean).join(' ');
      return `<td class="${cls}"><button type="button" data-pick="${cat}" ${app.canAct() ? '' : 'disabled'} aria-label="${LABEL[cat]}: ${points} Punkte">${points}</button></td>`;
    }
    if (isCurrent) return '<td class="blocked"></td>';
    return '<td></td>';
  }

  function bonusCell(seat) {
    const s = game.sheets[seat.id].totals;
    if (s.bonus > 0) return '<td class="bonus ok"><span>+35</span></td>';
    if (!s.bonusReachable) return '<td class="bonus lost" title="Nicht mehr erreichbar">✗</td>';
    const pct = Math.min(100, Math.round((s.upper / 63) * 100));
    return `<td class="bonus"><span class="need"><small>noch </small>${s.bonusMissing}</span><span class="bar"><i style="width:${pct}%"></i></span></td>`;
  }

  function paceTag(seat) {
    const { sheet, totals: s } = game.sheets[seat.id];
    const anyUpper = UPPER.some((c) => sheet[c.id] !== undefined);
    if (!anyUpper || s.bonus > 0 || !s.bonusReachable) return '';
    const cls = s.bonusPace > 0 ? 'plus' : s.bonusPace < 0 ? 'minus' : 'even';
    const text = s.bonusPace > 0 ? `+${s.bonusPace}` : s.bonusPace < 0 ? `−${-s.bonusPace}` : '±0';
    return `<sup class="pace ${cls}" title="Abstand zum Bonus-Soll (dreimal jede Augenzahl)">${text}</sup>`;
  }

  function renderSheet() {
    const seats = game.seats;
    const compact = seats.length > 4;
    const col = (seat) => (seat.id === game.currentSeatId ? 'cur' : '');
    const td = (seat, html) => html.replace('<td', `<td data-col="${col(seat)}"`);
    const head = `<thead><tr><th class="corner"></th>${seats.map((seat) =>
      `<th class="${col(seat)}" style="--c:${app.seatColor(seat.id)}">${app.avatar(seat, 'sm')}<span class="th-name">${esc(seat.name)}</span></th>`).join('')}</tr></thead>`;
    const row = (cat) => `<tr><th class="cat" data-help="${cat.id}" tabindex="0"><span>${cat.label}</span></th>${seats.map((seat) => td(seat, cell(seat, cat.id))).join('')}</tr>`;
    const sumRow = (label, fn, cls = '') => `<tr class="sum ${cls}"><th>${label}</th>${seats.map((seat) => `<td data-col="${col(seat)}">${fn(seat)}</td>`).join('')}</tr>`;
    const totalsOf = (seat) => game.sheets[seat.id].totals;

    $('sheet').innerHTML = `<table class="${compact ? 'compact' : ''}">${head}<tbody>
      <tr class="section"><th colspan="${seats.length + 1}">Oberer Teil</th></tr>
      ${UPPER.map(row).join('')}
      ${sumRow('Summe', (s) => `${totalsOf(s).upper}${paceTag(s)}`)}
      <tr class="sum bonus-row"><th data-help="bonus" tabindex="0"><span>Bonus <small>${compact ? 'fehlt' : 'ab 63'}</small></span></th>${seats.map((seat) => td(seat, bonusCell(seat))).join('')}</tr>
      <tr class="section"><th colspan="${seats.length + 1}">Unterer Teil</th></tr>
      ${LOWER.map(row).join('')}
      ${sumRow('Summe', (s) => `${totalsOf(s).lower}${totalsOf(s).extra ? `<sup class="pace plus extra" title="Bonus für weitere Fünferpasche (je 100) – schon mitgezählt">+${totalsOf(s).extra}</sup>` : ''}`)}
      ${sumRow('Oben + Bonus', (s) => totalsOf(s).upperTotal, 'minor')}
      ${sumRow('Gesamt', (s) => `<b>${totalsOf(s).total}</b>`, 'grand')}
    </tbody></table>`;
  }

  // ---- Auswahl & Bestätigen ----------------------------------------------------------------------

  function renderConfirm() {
    const t = game?.turn;
    const show = !!(selected && t && app.canAct() && t.options[selected] !== undefined);
    $('confirm-bar').hidden = !show;
    document.body.classList.toggle('has-confirm', show);
    if (!show) return;
    const points = t.options[selected];
    const name = app.seatName(t.seatId);
    $('confirm-text').innerHTML = points === 0
      ? `<b>${LABEL[selected]} streichen?</b><small>${esc(name)} bekommt hier 0 Punkte.</small>`
      : `<b>${points} Punkte bei ${LABEL[selected]}</b><small>für ${esc(name)}${selected === t.suggestion ? ' · ★ Tipp' : ''}</small>`;
    $('confirm-ok').textContent = points === 0 ? 'Streichen' : 'Eintragen';
    $('confirm-ok').classList.toggle('danger', points === 0);
  }

  // ---- Würfelverlauf (eingeklappt; nur gezeichnet, wenn offen) ----------------------------------

  function miniDie(value, kept) {
    return `<span class="hist-die ${kept ? 'kept' : ''}" aria-label="${value}${kept ? ' (gehalten)' : ''}">${PIPS[value].map((p) => `<i class="pip p${p}"></i>`).join('')}</span>`;
  }

  function renderHistory() {
    const history = game.history ?? [];
    $('history-count').textContent = history.length ? `(${history.length})` : '';
    if (!$('history').open) return;
    if (!history.length) {
      $('history-list').innerHTML = '<li class="history-empty">Noch keine Würfe.</li>';
      return;
    }
    $('history-list').innerHTML = [...history].reverse().map((turn) => {
      const seat = app.seat(turn.seatId);
      const rolls = turn.rolls.map((roll, i) => `
        <div class="hist-roll"><span class="hist-no">${i + 1}.</span>${roll.dice.map((d, j) => miniDie(d, roll.kept[j])).join('')}</div>`).join('');
      const r = turn.result;
      const result = !r ? '<span class="hist-result open">läuft …</span>'
        : r.points === 0 ? `<span class="hist-result zero">streicht ${LABEL[r.category]}</span>`
          : `<span class="hist-result">${LABEL[r.category]} <b>${r.points}</b>${r.joker ? ' (Joker)' : ''}${r.bonus ? ` <b class="hist-bonus">+${r.bonus}</b>` : ''}</span>`;
      return `<li class="hist-turn" style="--c:${app.seatColor(turn.seatId)}">
        <div class="hist-head">${seat ? app.avatar(seat, 'sm') : ''}<b>${esc(seat?.name ?? '?')}</b><span class="hist-round">Runde ${turn.round}</span>${result}</div>
        ${rolls}</li>`;
    }).join('');
  }

  function draw() {
    renderTable();
    renderStrip();
    renderSheet();
    renderConfirm();
    renderHistory();
  }

  // ---- Ereignisse aus dem Zustand ----------------------------------------------------------------

  function handleEvents() {
    const t = game.turn;
    const key = t ? `${t.seatId}:${t.rollSeq}` : '';
    if (key !== selectionKey) {
      selected = null;
      selectionKey = key;
    }

    // Würfelanimation bei neuem Wurf
    if (t && lastRollSeq !== null && t.rollSeq !== lastRollSeq) {
      rollingUntil = Date.now() + 650;
      clearInterval(rollTimer);
      rollTimer = setInterval(() => {
        if (!isRolling()) {
          clearInterval(rollTimer);
          rollTimer = null;
          if (t.dice.every((d) => d === t.dice[0]) && game.turn?.rollSeq === t.rollSeq) celebrate(t.seatId);
        }
        if (game) draw();
      }, 80);
    }
    lastRollSeq = t ? t.rollSeq : lastRollSeq;

    // Wer hat was eingetragen?
    const a = game.lastAction;
    if (a && lastActionSeq !== null && a.seq !== lastActionSeq) {
      const who = app.seatName(a.seatId);
      app.toast(a.points === 0
        ? `${who} streicht ${LABEL[a.category]}`
        : `${who}: ${a.points} bei ${LABEL[a.category]}${a.joker ? ' (Joker)' : ''}${a.bonus ? ` – dazu ${a.bonus} Punkte Bonus` : ''}`);
    }
    lastActionSeq = a ? a.seq : (lastActionSeq ?? 0);

    // Neuer Zug, den dieses Gerät spielt → zurück zu den Würfeln (man steht oft noch unten am Bogen)
    if (t && t.seatId !== lastTurnSeat) {
      const seat = app.seat(t.seatId);
      if (lastTurnSeat !== null && seat && app.canAct()) {
        scrollUp = true;
        if (room.mode === 'online') navigator.vibrate?.(60);
      }
      lastTurnSeat = t.seatId;
    }
  }

  // ---- Fünferpasch-Feier: Würfel hüpfen, großer Schriftzug, Konfetti --------------------------

  function celebrate(seatId) {
    app.toast(`🎉 Fünferpasch für ${app.seatName(seatId)}!`, 'party', 3200);
    navigator.vibrate?.([40, 60, 40, 60, 120]);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const dice = $('dice');
    dice.classList.remove('cheer');
    void dice.offsetWidth; // Animation neu starten
    dice.classList.add('cheer');
    setTimeout(() => dice.classList.remove('cheer'), 1400);

    const felt = $('felt');
    felt.querySelector('.jackpot')?.remove();
    const banner = document.createElement('div');
    banner.className = 'jackpot';
    banner.setAttribute('aria-hidden', 'true');
    banner.innerHTML = '<span>Fünferpasch!</span>';
    felt.append(banner);
    setTimeout(() => banner.remove(), 2200);

    app.confetti(felt, { count: 60 });
  }

  // ---- Eingaben ----------------------------------------------------------------------------------

  function select(cat) {
    if (!game.turn || !app.canAct() || game.turn.options[cat] === undefined) return;
    selected = selected === cat ? null : cat;
    draw();
  }

  // ---- Gedrückt halten: nach 3 Sekunden direkt eintragen, ohne Bestätigen -----------------------

  function cancelHold() {
    if (!hold) return;
    clearTimeout(hold.timer);
    hold.button.classList.remove('holding');
    hold = null;
  }

  function bindHold(container) {
    container.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const button = e.target.closest('[data-pick]');
      if (!button || button.disabled) return;
      const cat = button.dataset.pick;
      if (!game?.turn || !app.canAct() || game.turn.options[cat] === undefined) return;
      cancelHold();
      swallowClick = false;
      button.classList.add('holding');
      hold = {
        cat, button, x: e.clientX, y: e.clientY,
        timer: setTimeout(() => {
          cancelHold();
          if (!game?.turn || !app.canAct() || game.turn.options[cat] === undefined) return;
          swallowClick = true; // das Loslassen danach soll das Feld nicht noch einmal auswählen
          setTimeout(() => { swallowClick = false; }, 1500);
          navigator.vibrate?.(30);
          selected = null;
          renderConfirm();
          app.move('score', { category: cat });
        }, HOLD_MS),
      };
    });
    container.addEventListener('pointermove', (e) => {
      if (hold && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > 12) cancelHold();
    });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave']) container.addEventListener(type, cancelHold);
    // Langes Drücken soll kein Kontextmenü und keine Textauswahl öffnen
    container.addEventListener('contextmenu', (e) => { if (e.target.closest('[data-pick]')) e.preventDefault(); });
  }

  function showHelp(id) {
    if (id === 'bonus') {
      return app.toast('Bonus: Mindestens 63 Punkte im oberen Teil bringen 35 Extrapunkte. Die kleine Zahl an der oberen Summe zeigt, ob du über (+) oder unter (−) dem Soll von dreimal jeder Augenzahl liegst.', 'help', 7000);
    }
    const cat = ALL.find((c) => c.id === id);
    if (cat) app.toast(`${cat.label}: ${cat.help}`, 'help', 5000);
  }

  function bind(root) {
    $('roll').addEventListener('click', () => {
      if ($('roll').dataset.mode === 'again') return app.restart();
      app.move('roll');
    });
    $('dice').addEventListener('click', (e) => {
      const die = e.target.closest('[data-die]');
      if (die && !die.disabled) app.move('hold', { index: Number(die.dataset.die) });
    });

    const onPick = (e) => {
      if (swallowClick) { swallowClick = false; return; }
      const pick = e.target.closest('[data-pick]');
      if (pick && !pick.disabled) return select(pick.dataset.pick);
      const help = e.target.closest('[data-help]');
      if (help) showHelp(help.dataset.help);
    };
    $('sheet').addEventListener('click', onPick);
    $('option-chips').addEventListener('click', onPick);
    for (const id of ['sheet', 'option-chips']) bindHold($(id));
    $('sheet').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.dataset.help) showHelp(e.target.dataset.help);
    });

    $('confirm-cancel').addEventListener('click', () => { selected = null; draw(); });
    $('confirm-ok').addEventListener('click', async () => {
      const cat = selected;
      selected = null;
      renderConfirm();
      await app.move('score', { category: cat });
    });
    $('history').addEventListener('toggle', () => { if (game) renderHistory(); });
    root.addEventListener('click', (e) => {
      if (e.target.closest('#show-result')) app.showFinish();
    });
  }

  Sammlung.registerGame({
    id: 'wuerfel',
    title: 'Würfelglück',
    art: '<span class="mini-die d5"></span><span class="mini-die d3 tilt"></span><span class="mini-die d6"></span>',
    rules: RULES,

    mount(root, appRef) {
      app = appRef;
      root.innerHTML = TEMPLATE;
      bind(root);
    },

    render(state, appRef) {
      app = appRef;
      room = state;
      game = state.game;
      handleEvents();
      draw();
      // Erst nach dem Zeichnen scrollen – sonst bricht Safari das Scrollen beim Umbau ab.
      if (scrollUp) {
        scrollUp = false;
        app.scrollToTop();
      }
    },

    rankingDetail(seatId, state) {
      return state.game.sheets[seatId]?.totals.bonus ? 'mit Bonus' : '';
    },

    reset() {
      game = null;
      selected = null;
      cancelHold();
      lastRollSeq = null;
      lastActionSeq = null;
      lastTurnSeat = null;
      const bar = document.getElementById('confirm-bar');
      if (bar) bar.hidden = true;
      document.body.classList.remove('has-confirm');
    },
  });
})();
