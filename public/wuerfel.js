// Anzeige für „Würfelglück“: Einrichtung, Spieltisch und Bogen.
// Die Regeln rechnet der Server; hier wird nur gezeichnet und es werden Aktionen geschickt.

window.Wuerfel = (() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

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
  const COLORS = ['#f6c453', '#5ec8f2', '#f2708a', '#7ee0a1', '#b892ff', '#ff9f5a'];

  // Pips im 3×3-Raster (1 = oben links … 9 = unten rechts)
  const PIPS = { 1: [5], 2: [3, 7], 3: [3, 5, 7], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };

  let app;
  let game;
  let selected = null;
  let selectionKey = '';
  let lastRollSeq = null;
  let lastActionSeq = null;
  let rollingUntil = 0;
  let rollTimer = null;
  let finishDismissed = false;
  let lastTurnSeat = null;

  // ---- Hilfen ------------------------------------------------------------------------------------

  function seatColor(seatId) {
    const index = game.seats.findIndex((s) => s.id === seatId);
    return COLORS[(index < 0 ? 0 : index) % COLORS.length];
  }

  function avatar(seat, size = '') {
    return `<span class="avatar ${size}" style="--c:${seatColor(seat.id)}">${esc(seat.name.slice(0, 1).toUpperCase())}</span>`;
  }

  function seatName(seatId) {
    return game.seats.find((s) => s.id === seatId)?.name ?? '';
  }

  function canAct() {
    const t = game.turn;
    return !!t && (t.ownerId === app.clientId || !t.ownerConnected);
  }

  function dieHtml(value, { held = false, blank = false, disabled = true, index = 0, rolling = false } = {}) {
    const pips = blank ? '' : PIPS[value].map((p) => `<i class="pip p${p}"></i>`).join('');
    const cls = ['die', held && 'held', blank && 'blank', rolling && 'rolling'].filter(Boolean).join(' ');
    const label = blank ? 'Würfel' : `Würfel ${value}${held ? ', gehalten' : ''}`;
    return `<button class="${cls}" data-die="${index}" ${disabled ? 'disabled' : ''} aria-label="${label}" style="--r:${(index * 37) % 9 - 4}deg">
      <span class="face">${pips}</span>${held ? '<span class="held-tag">gehalten</span>' : ''}</button>`;
  }

  // ---- Einrichtung -------------------------------------------------------------------------------

  function renderSetup() {
    const mine = game.seats.filter((s) => s.ownerId === app.clientId).length;
    $('seat-list').innerHTML = game.seats.map((seat, i) => {
      const own = seat.ownerId === app.clientId;
      const device = own ? 'an diesem Gerät' : `Handy von ${esc(app.playerName(seat.ownerId))}`;
      return `<li class="seat" style="--c:${seatColor(seat.id)}">
        <span class="seat-no">${i + 1}</span>
        ${avatar(seat, 'lg')}
        <div class="seat-text"><strong>${esc(seat.name)}</strong>
          <span class="seat-device ${seat.ownerConnected ? '' : 'offline'}">${device}${seat.ownerConnected ? '' : ' · offline'}</span></div>
        <button class="icon-btn subtle" data-rename="${seat.id}" title="Namen ändern" aria-label="${esc(seat.name)} umbenennen">✎</button>
        <button class="icon-btn subtle" data-remove="${seat.id}" title="Entfernen" aria-label="${esc(seat.name)} entfernen">✕</button>
      </li>`;
    }).join('') || '<li class="seat empty">Noch niemand dabei – füge unten jemanden hinzu.</li>';

    const n = game.seats.length;
    $('start').disabled = n === 0;
    $('shuffle').hidden = n < 2;
    $('seat-name').placeholder = mine === 0 ? (localStorage.getItem('spieler-name') || 'Name') : 'Name';
    $('add-seat').hidden = n >= game.maxSeats;
    $('invite-link').textContent = app.inviteLink().replace(/^https?:\/\//, '');
    $('setup-hint').textContent = n === 0 ? ''
      : n === 1 ? 'Eine Person – du spielst allein auf Rekordjagd.'
      : `${n} Personen · ${n * 13} Züge insgesamt`;
  }

  // ---- Spieltisch --------------------------------------------------------------------------------

  function renderTable() {
    const t = game.turn;
    const felt = $('felt');
    felt.classList.toggle('finished', game.phase === 'finished');

    if (game.phase === 'finished') {
      const best = game.ranking[0];
      const winners = game.ranking.filter((r) => r.total === best.total).map((r) => seatName(r.seatId));
      $('turn-banner').innerHTML = `<span class="banner-main">🏆 ${esc(winners.join(' & '))} ${winners.length > 1 ? 'gewinnen' : 'gewinnt'} mit ${best.total} Punkten</span>`;
      $('dice').innerHTML = [5, 5, 5, 5, 5].map((v, i) => dieHtml(v, { index: i })).join('');
      $('roll').textContent = 'Nochmal spielen';
      $('roll').disabled = false;
      $('roll').dataset.mode = 'again';
      $('rolls-left').innerHTML = '';
      $('table-hint').innerHTML = '<button class="link" id="show-result">Ergebnis anzeigen</button>';
      $('option-chips').innerHTML = '';
      return;
    }
    $('roll').dataset.mode = 'roll';

    const seat = game.seats.find((s) => s.id === t.seatId);
    const act = canAct();
    const devicesSeats = game.seats.filter((s) => s.ownerId === app.clientId).length;
    let sub = `Runde ${Math.min(t.round, 13)} von 13`;
    if (act && t.ownerId === app.clientId && devicesSeats > 1 && t.rollsUsed === 0) sub = 'Handy weitergeben 📱';
    $('turn-banner').innerHTML = `${avatar(seat)}<span class="banner-main"><b>${esc(seat.name)}</b> ist dran</span><span class="banner-sub">${sub}</span>`;
    $('felt').style.setProperty('--turn', seatColor(seat.id));

    // Würfel
    const rolling = Date.now() < rollingUntil;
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
    if (!act) hint = `${esc(seat.name)} ${t.rollsUsed === 0 ? 'ist am Zug …' : 'überlegt …'}`;
    else if (t.rollsUsed === 0) hint = !seat.ownerConnected && seat.ownerId !== app.clientId
      ? `${esc(seat.name)} ist offline – du kannst für ${esc(seat.name)} weiterspielen.`
      : 'Los geht’s – würfle!';
    else if (rolling) hint = '…';
    else if (t.joker) hint = '<b>Fünferpasch-Joker!</b> Das Feld ist schon belegt – siehe Regeln (?).';
    else if (t.rollsLeft === 0) hint = 'Wähle ein Feld im Bogen.';
    else hint = 'Tippe Würfel an, um sie zu halten – oder trag direkt ein.';
    $('table-hint').innerHTML = hint;

    // Was passt? – die besten Möglichkeiten als Schnellwahl
    if (t.rollsUsed > 0 && !rolling) {
      const entries = Object.entries(t.options).sort((a, b) =>
        (b[0] === t.suggestion) - (a[0] === t.suggestion) || b[1] - a[1]);
      const useful = entries.filter(([, p]) => p > 0).slice(0, 4);
      const chips = useful.map(([cat, points]) =>
        `<button class="opt ${cat === t.suggestion ? 'tip' : ''} ${cat === selected ? 'sel' : ''}" data-pick="${cat}" ${act ? '' : 'disabled'}>
          ${cat === t.suggestion ? '<span class="star" title="Tipp">★</span>' : ''}${LABEL[cat]} <b>${points}</b></button>`);
      if (useful.length === 0) chips.push(`<span class="opt none">Nichts passt – ${t.rollsLeft > 0 ? 'nochmal würfeln oder ' : ''}ein Feld streichen${t.suggestion ? ` (Tipp: ${LABEL[t.suggestion]})` : ''}</span>`);
      $('option-chips').innerHTML = `<span class="opt-label">Passt:</span>${chips.join('')}`;
    } else {
      $('option-chips').innerHTML = '';
    }
  }

  function renderStrip() {
    const currentId = game.turn?.seatId;
    $('players-strip').innerHTML = game.seats.map((seat) => `
      <div class="strip-item ${seat.id === currentId ? 'current' : ''}" style="--c:${seatColor(seat.id)}">
        ${avatar(seat)}<span class="strip-name">${esc(seat.name)}${seat.ownerConnected ? '' : ' <em>offline</em>'}</span>
        <span class="strip-total">${seat.totals.total}</span>
      </div>`).join('');
  }

  // ---- Bogen -------------------------------------------------------------------------------------

  function cell(seat, cat) {
    const value = seat.sheet[cat];
    const t = game.turn;
    if (value !== undefined) {
      const fresh = game.lastAction && game.lastAction.seatId === seat.id && game.lastAction.category === cat;
      return `<td class="val ${value === 0 ? 'zero' : ''} ${fresh ? 'fresh' : ''}">${value === 0 ? '–' : value}</td>`;
    }
    const isCurrent = t && t.seatId === seat.id && t.rollsUsed > 0 && Date.now() >= rollingUntil;
    if (isCurrent && t.options[cat] !== undefined) {
      const points = t.options[cat];
      const cls = ['opt-cell', points === 0 && 'zero', cat === t.suggestion && 'tip', cat === selected && 'sel'].filter(Boolean).join(' ');
      return `<td class="${cls}"><button data-pick="${cat}" ${canAct() ? '' : 'disabled'} aria-label="${LABEL[cat]}: ${points} Punkte">${points}</button></td>`;
    }
    if (isCurrent) return '<td class="blocked"></td>';
    return '<td></td>';
  }

  function bonusCell(seat) {
    const s = seat.totals;
    if (s.bonus > 0) return '<td class="bonus ok"><span>+35</span></td>';
    if (!s.bonusReachable) return '<td class="bonus lost" title="Nicht mehr erreichbar">✗</td>';
    const pct = Math.min(100, Math.round((s.upper / 63) * 100));
    return `<td class="bonus"><span class="need"><small>noch </small>${s.bonusMissing}</span><span class="bar"><i style="width:${pct}%"></i></span></td>`;
  }

  function paceTag(seat) {
    const s = seat.totals;
    const anyUpper = UPPER.some((c) => seat.sheet[c.id] !== undefined);
    if (!anyUpper || s.bonus > 0 || !s.bonusReachable) return '';
    const cls = s.bonusPace > 0 ? 'plus' : s.bonusPace < 0 ? 'minus' : 'even';
    const text = s.bonusPace > 0 ? `+${s.bonusPace}` : s.bonusPace < 0 ? `−${-s.bonusPace}` : '±0';
    return `<sup class="pace ${cls}" title="Abstand zum Bonus-Soll (dreimal jede Augenzahl)">${text}</sup>`;
  }

  function renderSheet() {
    const seats = game.seats;
    const currentId = game.turn?.seatId;
    const colClass = (seat) => (seat.id === currentId ? 'cur' : '');
    const head = `<thead><tr><th class="corner"></th>${seats.map((seat) =>
      `<th class="${colClass(seat)}" style="--c:${seatColor(seat.id)}">${avatar(seat, 'sm')}<span class="th-name">${esc(seat.name)}</span></th>`).join('')}</tr></thead>`;
    const row = (cat) => `<tr><th class="cat" data-help="${cat.id}" tabindex="0"><span>${cat.label}</span></th>${seats.map((seat) => cell(seat, cat.id).replace('<td', `<td data-col="${colClass(seat)}"`)).join('')}</tr>`;
    const sumRow = (label, fn, cls = '') => `<tr class="sum ${cls}"><th>${label}</th>${seats.map((seat) => `<td data-col="${colClass(seat)}">${fn(seat)}</td>`).join('')}</tr>`;

    $('sheet').innerHTML = `<table class="${seats.length > 4 ? 'compact' : ''}">${head}<tbody>
      <tr class="section"><th colspan="${seats.length + 1}">Oberer Teil</th></tr>
      ${UPPER.map(row).join('')}
      ${sumRow('Summe', (s) => `${s.totals.upper}${paceTag(s)}`)}
      <tr class="sum bonus-row"><th data-help="bonus" tabindex="0"><span>Bonus <small>${seats.length > 4 ? 'fehlt' : 'ab 63'}</small></span></th>${seats.map((seat) => bonusCell(seat).replace('<td', `<td data-col="${colClass(seat)}"`)).join('')}</tr>
      <tr class="section"><th colspan="${seats.length + 1}">Unterer Teil</th></tr>
      ${LOWER.map(row).join('')}
      ${sumRow('Summe', (s) => s.totals.lower)}
      ${sumRow('Oben + Bonus', (s) => s.totals.upperTotal, 'minor')}
      ${sumRow('Gesamt', (s) => `<b>${s.totals.total}</b>`, 'grand')}
    </tbody></table>`;
  }

  // ---- Auswahl & Bestätigen ----------------------------------------------------------------------

  function renderConfirm() {
    const t = game.turn;
    const show = selected && t && canAct() && t.options[selected] !== undefined;
    $('confirm-bar').hidden = !show;
    document.body.classList.toggle('has-confirm', !!show);
    if (!show) return;
    const points = t.options[selected];
    const name = seatName(t.seatId);
    $('confirm-text').innerHTML = points === 0
      ? `<b>${LABEL[selected]}</b> streichen?<small>${esc(name)} bekommt hier 0 Punkte.</small>`
      : `<b>${points} Punkte</b> bei ${LABEL[selected]}<small>für ${esc(name)}${selected === t.suggestion ? ' · ★ Tipp' : ''}</small>`;
    $('confirm-ok').textContent = points === 0 ? 'Streichen' : 'Eintragen';
    $('confirm-ok').classList.toggle('danger', points === 0);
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
        if (Date.now() >= rollingUntil) {
          clearInterval(rollTimer);
          rollTimer = null;
          if (t.dice.every((d) => d === t.dice[0]) && game.turn === t) {
            app.toast(`🎉 Fünferpasch für ${seatName(t.seatId)}!`, 'party', 3200);
          }
        }
        drawGame();
      }, 80);
    }
    lastRollSeq = t ? t.rollSeq : lastRollSeq;

    // Wer hat was eingetragen?
    const a = game.lastAction;
    if (a && lastActionSeq !== null && a.seq !== lastActionSeq) {
      const who = seatName(a.seatId);
      app.toast(a.points === 0
        ? `${who} streicht ${LABEL[a.category]}`
        : `${who}: ${a.points} bei ${LABEL[a.category]}${a.joker ? ' (Joker)' : ''}`);
    }
    lastActionSeq = a ? a.seq : (lastActionSeq ?? 0);

    // Du bist dran (wenn mehrere Geräte mitspielen)
    if (t && t.seatId !== lastTurnSeat) {
      const multiDevice = new Set(game.seats.map((s) => s.ownerId)).size > 1;
      if (lastTurnSeat !== null && multiDevice && t.ownerId === app.clientId) {
        navigator.vibrate?.(60);
      }
      lastTurnSeat = t.seatId;
    }

    if (game.phase === 'finished' && !finishDismissed && !$('finish-dialog').open) showFinish();
    if (game.phase !== 'finished') {
      finishDismissed = false;
      if ($('finish-dialog').open) $('finish-dialog').close();
    }
  }

  function showFinish() {
    const best = game.ranking[0]?.total;
    const winners = game.ranking.filter((r) => r.total === best).map((r) => seatName(r.seatId));
    $('winner-line').textContent = game.seats.length === 1
      ? `${best} Punkte!`
      : `${winners.join(' & ')} ${winners.length > 1 ? 'gewinnen' : 'gewinnt'}!`;
    const medals = ['🥇', '🥈', '🥉'];
    let place = 0;
    $('podium').innerHTML = game.ranking.map((r, i) => {
      if (i === 0 || r.total !== game.ranking[i - 1].total) place = i;
      const seat = game.seats.find((s) => s.id === r.seatId);
      return `<li style="--c:${seatColor(seat.id)}"><span class="place">${medals[place] ?? `${place + 1}.`}</span>${avatar(seat)}<span class="pname">${esc(seat.name)}</span>
        <span class="pdetail">${seat.totals.bonus ? 'mit Bonus' : ''}</span><b>${r.total}</b></li>`;
    }).join('');
    $('finish-dialog').showModal();
  }

  function drawGame() {
    renderTable();
    renderStrip();
    renderSheet();
    renderConfirm();
  }

  // ---- Eingaben ----------------------------------------------------------------------------------

  function select(cat) {
    if (!game.turn || !canAct() || game.turn.options[cat] === undefined) return;
    selected = selected === cat ? null : cat;
    drawGame();
  }

  function bind() {
    $('add-seat').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = $('seat-name');
      const name = input.value.trim() || (game.seats.some((s) => s.ownerId === app.clientId) ? '' : localStorage.getItem('spieler-name') || '');
      if (!name) return input.focus();
      if (await app.emit('game:addSeat', { name })) input.value = '';
      input.focus();
    });

    $('seat-list').addEventListener('click', (e) => {
      const remove = e.target.closest('[data-remove]');
      if (remove) return app.emit('game:removeSeat', { seatId: remove.dataset.remove });
      const rename = e.target.closest('[data-rename]');
      if (rename) {
        const seatId = rename.dataset.rename;
        $('rename-input').value = seatName(seatId);
        $('rename-dialog').dataset.seat = seatId;
        $('rename-dialog').showModal();
        $('rename-input').select();
      }
    });
    $('rename-dialog').addEventListener('close', () => {
      const dialog = $('rename-dialog');
      const name = $('rename-input').value.trim();
      if (dialog.returnValue === 'ok' && name) app.emit('game:renameSeat', { seatId: dialog.dataset.seat, name });
    });

    $('shuffle').addEventListener('click', async () => {
      if (await app.emit('game:shuffle')) app.toast('Reihenfolge ausgelost 🎲');
    });
    $('start').addEventListener('click', () => app.emit('game:start'));
    $('share-setup').addEventListener('click', () => app.share());

    $('roll').addEventListener('click', () => {
      if ($('roll').dataset.mode === 'again') return app.emit('game:restart');
      app.emit('game:roll');
    });
    $('dice').addEventListener('click', (e) => {
      const die = e.target.closest('[data-die]');
      if (die && !die.disabled) app.emit('game:hold', { index: Number(die.dataset.die) });
    });

    const onPick = (e) => {
      const pick = e.target.closest('[data-pick]');
      if (pick && !pick.disabled) return select(pick.dataset.pick);
      const help = e.target.closest('[data-help]');
      if (help) showHelp(help.dataset.help);
    };
    $('sheet').addEventListener('click', onPick);
    $('option-chips').addEventListener('click', onPick);
    $('sheet').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.dataset.help) showHelp(e.target.dataset.help);
    });

    $('confirm-cancel').addEventListener('click', () => { selected = null; drawGame(); });
    $('confirm-ok').addEventListener('click', async () => {
      const cat = selected;
      selected = null;
      renderConfirm();
      await app.emit('game:score', { category: cat });
    });

    $('felt').addEventListener('click', (e) => {
      if (e.target.closest('#show-result')) showFinish();
    });
    $('view-sheet').addEventListener('click', () => { finishDismissed = true; $('finish-dialog').close(); });
    $('finish-dialog').addEventListener('cancel', () => { finishDismissed = true; });
    $('play-again').addEventListener('click', () => {
      finishDismissed = true;
      $('finish-dialog').close();
      app.emit('game:restart');
    });

    $('rules-table').innerHTML = ALL.map((c) => `<dt>${c.label}</dt><dd>${c.help}</dd>`).join('');
  }

  function showHelp(id) {
    if (id === 'bonus') {
      return app.toast('Bonus: Mindestens 63 Punkte im oberen Teil bringen 35 Extrapunkte. Die kleine Zahl an der oberen Summe zeigt, ob du über (+) oder unter (−) dem Soll von dreimal jeder Augenzahl liegst.', 'help', 7000);
    }
    const cat = ALL.find((c) => c.id === id);
    if (cat) app.toast(`${cat.label}: ${cat.help}`, 'help', 5000);
  }

  bind();

  return {
    render(state, appRef) {
      app = appRef;
      game = state.game;
      if (game.phase === 'setup') {
        renderSetup();
        lastRollSeq = null;
        lastActionSeq = null;
        lastTurnSeat = null;
        selected = null;
        renderConfirm();
        if ($('finish-dialog').open) $('finish-dialog').close();
        return;
      }
      handleEvents();
      drawGame();
    },
    reset() {
      game = null;
      selected = null;
      lastRollSeq = null;
      lastActionSeq = null;
      lastTurnSeat = null;
      $('confirm-bar').hidden = true;
      document.body.classList.remove('has-confirm');
    },
  };
})();
