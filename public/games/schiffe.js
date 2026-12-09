/* global Sammlung */
// Spielmodul „Schiffe versenken“: zeichnet die beiden Meere und schickt Aufstellung und Schüsse.
// Aufgestellt wird hier im Browser – frei schieben und drehen, auch über ungültige Lagen hinweg (die
// werden nur rot markiert). Erst „Bereit“ schickt die ganze Aufstellung an den Server, der sie prüft.
// Regeln, Treffer und der Computer-Gegner laufen auf dem Server. Der schickt jedem Gerät nur die
// eigene Aufstellung – die Schiffe des Gegners kennt der Browser erst, wenn sie versenkt sind.

(() => {
  const RULES = `
    <ul>
      <li><b>Ziel:</b> Versenke alle Schiffe deines Gegners, bevor er deine versenkt.</li>
      <li><b>Aufstellen:</b> Beide stellen ihre Flotte verdeckt auf. Du startest mit einer zufälligen Aufstellung:
        „Neu mischen“ würfelt neu. Schiffe kannst du mit dem Finger oder der Maus an ihren Platz ziehen.
        Oder tippe ein Schiff an und dann das Feld, auf das es soll. Ein ausgewähltes Schiff dreht sich,
        wenn du es noch einmal antippst oder „Drehen“ wählst (mit der Tastatur: Pfeiltasten schieben, R dreht).</li>
      <li><b>Abstand:</b> Schiffe dürfen sich nicht berühren, auch nicht über Eck. Beim Aufstellen darfst du sie
        frei übereinander hinwegschieben – was zu dicht liegt, wird rot. „Bereit“ geht erst, wenn nichts mehr rot ist.</li>
      <li><b>Schießen:</b> Wer dran ist, tippt ein Feld im Meer des Gegners an. <b>Treffer:</b> Du darfst gleich noch einmal.
        <b>Wasser:</b> Der Gegner ist dran.</li>
      <li><b>Versenkt:</b> Sind alle Felder eines Schiffs getroffen, geht es unter. Die Felder ringsum werden
        automatisch als Wasser markiert – dort kann nichts mehr liegen.</li>
      <li><b>Flotte:</b> Auf 10 × 10 Feldern fünf Schiffe (5, 4, 3, 3 und 2 Felder lang), auf 8 × 8 Feldern vier (4, 3, 3, 2).</li>
      <li><b>An einem Gerät:</b> Vor jedem Wechsel wird das Spielfeld verdeckt – erst weitergeben, dann aufdecken.</li>
    </ul>`;

  const TEMPLATE = `
    <div class="sv-layout" id="sv-layout">
      <p class="sv-status" id="sv-status" role="status"></p>
      <div class="sv-seas" id="sv-seas"></div>
      <div class="sv-controls" id="sv-controls"></div>
      <div class="sv-pass" id="sv-pass" hidden></div>
      <div class="sync-veil" role="status">Verbinde …</div>
    </div>`;

  const LETTERS = 'ABCDEFGHIJ';
  let app;
  let game;
  /** Partie, zu der die Merker unten gehören. */
  let match = null;
  /** Ausgewähltes Schiff beim Aufstellen. */
  let selected = null;
  /**
   * Aufstellung in Arbeit: { seatId, base, ships }. Sie lebt nur in diesem Browser, bis „Bereit“ sie
   * als Ganzes an den Server schickt – erst der prüft und übernimmt sie. `base` ist die Aufstellung
   * des Servers, von der sie ausging; ändert die sich (neu gemischt, neue Partie), gilt wieder die.
   * Eine Kopie liegt im sessionStorage, damit sie Neuladen und Wiederverbinden übersteht.
   */
  let draft = null;
  /** Schiff, das gerade gezogen wird: { id, index, grid, pitch, startX, startY, fromX, fromY, moved, rx, ry }. */
  let drag = null;
  /** Der Klick, der auf das Loslassen mit der Maus folgt, gehört zum Ablegen – nicht noch einmal auswerten. */
  let swallowClick = false;
  const STORE = 'schiffe-aufstellung';
  /** An einem Gerät zu zweit: Für wen ist das Feld gerade aufgedeckt? */
  let revealed = null;
  let lastSeq = null;
  let freshUntil = 0;
  let finishAt = 0;

  const $ = (id) => document.getElementById(id);
  const esc = (value) => app.esc(value);
  const mine = () => game.seats.filter((s) => !s.bot && s.ownerId === app.clientId);
  const other = (seatId) => game.seats.find((s) => s.id !== seatId);
  const covers = (ship, x, y) => (ship.vertical
    ? x === ship.x && y >= ship.y && y < ship.y + ship.size
    : y === ship.y && x >= ship.x && x < ship.x + ship.size);

  // ---- Aufstellen: lokal schieben und drehen, der Server prüft bei „Bereit“ ----------------------
  const lenX = (ship) => (ship.vertical ? 1 : ship.size);
  const lenY = (ship) => (ship.vertical ? ship.size : 1);
  const between = (value, min, max) => Math.max(min, Math.min(max, value));

  /** Schiebt ein Schiff so weit zurück, dass es ganz im Feld liegt. */
  function clamp(ship) {
    ship.x = between(ship.x, 0, game.size - lenX(ship));
    ship.y = between(ship.y, 0, game.size - lenY(ship));
  }

  /** Je Schiff: Liegt es zu dicht an einem anderen (berührt oder überlappt, auch über Eck)? Nur zur Anzeige. */
  function conflicts(ships) {
    return ships.map((a, i) => ships.some((b, j) => i !== j
      && a.x <= b.x + lenX(b) && b.x <= a.x + lenX(a) && a.y <= b.y + lenY(b) && b.y <= a.y + lenY(a)));
  }

  /** Welches Schiff liegt auf dem Feld? Das ausgewählte hat Vorrang, sonst das oberste. */
  function shipAt(x, y) {
    const ships = draft.ships;
    if (selected !== null && ships[selected] && covers(ships[selected], x, y)) return selected;
    for (let i = ships.length - 1; i >= 0; i--) if (covers(ships[i], x, y)) return i;
    return -1;
  }

  function saveDraft() {
    try {
      sessionStorage.setItem(STORE, JSON.stringify({ room: app.roomCode, match: game.match, seatId: draft.seatId, base: draft.base, ships: draft.ships }));
    } catch { /* dann eben ohne Merker */ }
  }

  function forgetDraft() {
    draft = null;
    drag = null;
    try { sessionStorage.removeItem(STORE); } catch { /* egal */ }
  }

  /** Gemerkte Aufstellung nach dem Neuladen – nur wenn sie zu Raum, Partie, Platz und Server-Stand passt. */
  function storedShips(seatId, base, serverShips) {
    try {
      const saved = JSON.parse(sessionStorage.getItem(STORE));
      if (!saved || saved.room !== app.roomCode || saved.match !== game.match || saved.seatId !== seatId || saved.base !== base) return null;
      if (!Array.isArray(saved.ships) || saved.ships.length !== serverShips.length) return null;
      return saved.ships.map((ship, i) => {
        if (!Number.isInteger(ship.x) || !Number.isInteger(ship.y)) throw new Error('kaputt');
        const copy = { size: serverShips[i].size, x: ship.x, y: ship.y, vertical: ship.vertical === true };
        clamp(copy);
        return copy;
      });
    } catch {
      return null;
    }
  }

  /** Die Aufstellung, an der dieser Platz gerade arbeitet – ausgehend von der des Servers. */
  function draftFor(seatId) {
    const serverShips = game.boards[seatId].ships;
    const base = JSON.stringify(serverShips);
    if (!draft || draft.seatId !== seatId || draft.base !== base) {
      drag = null;
      selected = null;
      draft = { seatId, base, ships: storedShips(seatId, base, serverShips) ?? serverShips.map((ship) => ({ ...ship })) };
    }
    return draft;
  }

  function rotateAround(index, x, y) {
    const ship = draft.ships[index];
    const k = ship.vertical ? y - ship.y : x - ship.x;
    ship.vertical = !ship.vertical;
    ship.x = ship.vertical ? x : x - k;
    ship.y = ship.vertical ? y - k : y;
    clamp(ship);
  }

  /** „Drehen“-Knopf: um die Schiffsmitte. */
  function rotateSelected() {
    const ship = draft?.ships[selected];
    if (!ship) return;
    const k = Math.floor((ship.size - 1) / 2);
    rotateAround(selected, ship.x + (ship.vertical ? 0 : k), ship.y + (ship.vertical ? k : 0));
    changed();
  }

  function changed() {
    saveDraft();
    paintPlacing();
  }

  /** Bringt das Aufstell-Feld auf den Stand von `draft`, ohne es neu aufzubauen (Fokus und Ziehen bleiben). */
  function paintPlacing() {
    const ships = draft.ships;
    const bad = conflicts(ships);
    const n = game.size;
    const seas = $('sv-seas');
    seas.querySelectorAll('.sv-ship').forEach((el, i) => {
      const ship = ships[i];
      const lifted = !!drag && drag.moved && drag.index === i;
      el.className = `sv-ship ${ship.vertical ? 'v' : 'h'}${selected === i ? ' sel' : ''}${bad[i] ? ' bad' : ''}${lifted ? ' drag' : ''}`;
      el.style.gridColumn = `${ship.x + 1} / span ${lenX(ship)}`;
      el.style.gridRow = `${ship.y + 1} / span ${lenY(ship)}`;
      el.style.transform = lifted ? `translate(${drag.rx}px, ${drag.ry}px)` : '';
    });
    seas.querySelectorAll('.sv-cell').forEach((cell, k) => {
      const x = k % n;
      const y = (k - x) / n;
      const index = shipAt(x, y);
      cell.classList.toggle('occ', index >= 0);
      const label = `${LETTERS[x]}${y + 1}${index < 0 ? '' : `, Schiff mit ${ships[index].size} Feldern${index === selected ? ', ausgewählt' : ''}${bad[index] ? ', liegt zu dicht' : ''}`}`;
      if (cell.getAttribute('aria-label') !== label) cell.setAttribute('aria-label', label);
    });
    const blocked = bad.some(Boolean);
    const status = blocked ? 'Rote Schiffe liegen zu dicht – sie dürfen sich nicht berühren, auch nicht über Eck.'
      : selected === null ? 'Stelle deine Flotte auf: Schiffe ziehen – oder antippen und dann das Zielfeld.'
        : 'Zielfeld antippen oder ziehen. Noch einmal antippen dreht das Schiff.';
    if ($('sv-status').textContent !== status) $('sv-status').textContent = status;
    if ($('sv-rotate')) $('sv-rotate').disabled = selected === null;
    if ($('sv-ready')) $('sv-ready').disabled = blocked;
  }

  /** Wer an diesem Gerät gerade handeln muss (nur wichtig, wenn hier zwei Menschen sitzen). */
  function activeSeatId() {
    if (game.phase !== 'playing') return null;
    if (game.stage === 'placing') return mine().find((s) => !game.boards[s.id]?.ready)?.id ?? null;
    return game.currentSeatId;
  }

  /** Aus wessen Sicht dieses Gerät das Spiel zeigt (null = Zuschauer). */
  function viewSeatId() {
    const own = mine();
    if (own.length === 0) return null;
    if (own.length === 1) return own[0].id;
    return revealed;
  }

  function needsPass() {
    if (mine().length < 2) return false;
    const active = activeSeatId();
    return !!active && active !== revealed && mine().some((s) => s.id === active);
  }

  function shotText(shot) {
    const who = esc(app.seatName(shot.by));
    const field = `${LETTERS[shot.x]}${shot.y + 1}`;
    if (shot.result === 'miss') return `${who} schießt auf ${field}: Wasser.`;
    if (shot.result === 'hit') return `${who} schießt auf ${field}: Treffer!`;
    return `${who} versenkt ein Schiff (${shot.size} Felder)!`;
  }

  function fleetPips(board) {
    const afloat = [...board.afloat];
    return game.fleet.map((size) => {
      const index = afloat.indexOf(size);
      if (index >= 0) afloat.splice(index, 1);
      return `<span class="sv-pip ${index >= 0 ? '' : 'sunk'}" style="--len:${size}" title="${size} Felder${index >= 0 ? '' : ' – versenkt'}"></span>`;
    }).join('');
  }

  function sea(seat, { target, small, big, placing }) {
    const board = game.boards[seat.id];
    const n = game.size;
    const shot = game.lastShot;
    const fresh = shot && shot.at === seat.id && Date.now() < freshUntil ? shot.y * n + shot.x : -1;
    // An einem Gerät zu zweit kennt der Browser beide Aufstellungen – gezeigt wird nur die eigene
    const open = game.phase === 'finished' || seat.id === viewSeatId();
    const ships = placing ? draft.ships : (open && board.ships) || board.sunk;
    const sunk = (ship) => board.sunk.some((s) => s.x === ship.x && s.y === ship.y);
    const shipHtml = ships.map((ship, i) => {
      const classes = ['sv-ship', ship.vertical ? 'v' : 'h', sunk(ship) ? 'sunk' : '', placing && selected === i ? 'sel' : ''];
      return `<div class="${classes.join(' ')}" style="grid-column:${ship.x + 1} / span ${ship.vertical ? 1 : ship.size};grid-row:${ship.y + 1} / span ${ship.vertical ? ship.size : 1}"></div>`;
    }).join('');
    let cells = '';
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const state = board.shots[y * n + x];
        const kind = state === '2' ? 'hit' : state === '1' ? 'miss' : state === '3' ? 'auto' : '';
        const label = `${LETTERS[x]}${y + 1}${kind === 'hit' ? ', Treffer' : kind ? ', Wasser' : ''}`;
        const free = target && !kind;
        cells += `<button type="button" class="sv-cell ${kind} ${y * n + x === fresh ? 'fresh' : ''}" data-seat="${seat.id}" data-x="${x}" data-y="${y}"
          aria-label="${label}" ${free || placing ? '' : 'tabindex="-1"'}></button>`;
      }
    }
    const ownSeat = seat.id === viewSeatId();
    // „Meer von “ fällt weg, wo zwei Meere schmal untereinander stehen (siehe CSS) – der Name zählt
    const title = ownSeat && game.phase !== 'finished' ? 'Dein Meer' : `<span class="sv-of">Meer von </span>${esc(seat.name)}`;
    return `
      <section class="sv-sea ${target ? 'target' : ''} ${small ? 'small' : ''} ${big ? 'big' : ''} ${placing ? 'placing' : ''}" data-seat="${seat.id}">
        <header class="sv-sea-head">
          ${app.avatar(seat, 'sm')}<span class="sv-sea-name">${title}</span>
          <span class="sv-fleet" aria-label="${board.afloat.length} von ${game.fleet.length} Schiffen schwimmen noch">${fleetPips(board)}</span>
        </header>
        <div class="sv-grid" style="--n:${n}">
          <div class="sv-ships">${shipHtml}</div>
          <div class="sv-cells">${cells}</div>
        </div>
      </section>`;
  }

  function draw() {
    if (!game || !game.stage) return;
    const pass = needsPass();
    const view = viewSeatId();
    const me = game.seats.find((s) => s.id === view);
    const foe = me && other(me.id);
    const shared = mine().length > 1;
    const over = game.phase === 'finished';
    const passEl = $('sv-pass');
    passEl.hidden = !pass;
    $('sv-seas').hidden = pass;
    $('sv-controls').hidden = pass;
    $('sv-status').hidden = pass;
    const placingNow = !pass && !!me && !over && game.stage === 'placing' && !game.boards[me.id].ready;
    $('sv-layout').className = `sv-layout ${pass ? 'pass' : !me || over ? 'pair' : game.stage}`;
    if (!placingNow) {
      drag = null;
      delete $('sv-seas').dataset.placing;
    }

    if (pass) {
      // Feld leeren, damit beim Weitergeben wirklich nichts zu sehen ist
      $('sv-seas').innerHTML = '';
      $('sv-controls').innerHTML = '';
      const next = app.seat(activeSeatId());
      const shot = game.stage === 'battle' ? game.lastShot : null;
      passEl.innerHTML = `
        ${app.avatar(next, 'lg')}
        ${shot ? `<p class="sv-pass-shot">${shotText(shot)}</p>` : ''}
        <h2>Gerät an ${esc(next.name)} geben</h2>
        <p>${game.stage === 'placing' ? `${esc(next.name)} stellt jetzt verdeckt die Flotte auf.` : `${esc(next.name)} ist dran.`} Alle anderen schauen weg!</p>
        <button class="btn primary big" id="sv-reveal" data-seat="${next.id}">Ich bin ${esc(next.name)}</button>`;
      return;
    }

    let status = '';
    let seas = '';
    let controls = '';
    if (!me || over) {
      // Zuschauer und Spielende: beide Meere nebeneinander
      const [a, b] = me ? [foe, me] : game.seats;
      seas = sea(a, {}) + sea(b, {});
      if (over) {
        const best = game.ranking[0];
        const draw = game.ranking[1] && game.ranking[1].total === best.total;
        status = draw ? 'Unentschieden.' : `${esc(app.seatName(best.seatId))} hat gewonnen.`;
      } else if (game.stage === 'placing') {
        status = 'Die Flotten werden aufgestellt …';
      } else {
        status = `${esc(app.seatName(game.currentSeatId))} ist dran.`;
      }
    } else if (game.stage === 'placing') {
      const board = game.boards[me.id];
      if (board.ready) {
        // Der Server hat die Aufstellung geprüft und übernommen – ab jetzt gilt seine
        if (draft) forgetDraft();
        seas = sea(me, {});
        status = `Bereit! Warte auf ${esc(foe.name)} …`;
        controls = '<button class="btn" id="sv-unready">Aufstellung ändern</button>';
      } else {
        draftFor(me.id);
        // Nur beim ersten Mal aufbauen, danach nachführen: So überlebt ein gezogenes Schiff auch,
        // dass der Server zwischendurch etwas meldet (z. B. „der Gegner ist bereit“).
        const key = `${app.roomCode}:${game.match}:${me.id}:${game.size}`;
        if ($('sv-seas').dataset.placing !== key) {
          $('sv-seas').innerHTML = sea(me, { placing: true });
          $('sv-seas').dataset.placing = key;
          $('sv-controls').innerHTML = `
            <button class="btn" id="sv-shuffle">Neu mischen</button>
            <button class="btn" id="sv-rotate">Drehen</button>
            <button class="btn primary" id="sv-ready">Bereit</button>
            <p class="hint sv-note" id="sv-foe-ready" hidden></p>`;
        }
        const note = $('sv-foe-ready');
        note.hidden = !(game.boards[foe.id]?.ready && !foe.bot);
        note.textContent = `${foe.name} ist schon bereit.`;
        paintPlacing();
        return;
      }
    } else {
      const myTurn = game.currentSeatId === me.id;
      seas = sea(foe, { target: myTurn, big: true }) + sea(me, { small: true });
      const shot = game.lastShot;
      const name = shared ? esc(me.name) : 'Du';
      if (myTurn) {
        const again = shot && shot.by === me.id;
        status = again
          ? `${shot.result === 'sunk' ? 'Versenkt!' : 'Treffer!'} ${shared ? `${name} darf` : 'Du darfst'} noch einmal.`
          : `${shared ? `${name} ist` : 'Du bist'} dran – tippe ein Feld im Meer von ${esc(foe.name)} an.`;
      } else {
        const before = shot && shot.by === me.id ? 'Wasser. ' : shot && shot.by === foe.id ? `${shot.result === 'sunk' ? 'Versenkt!' : 'Treffer!'} ` : '';
        status = `${before}${esc(foe.name)} ist dran.`;
        if (!foe.bot && !foe.ownerConnected) status = `${esc(foe.name)} ist gerade nicht verbunden.`;
      }
    }
    $('sv-status').innerHTML = status;
    $('sv-seas').innerHTML = seas;
    $('sv-controls').innerHTML = controls;
  }

  function onCell(cell) {
    const seatId = cell.dataset.seat;
    const x = Number(cell.dataset.x);
    const y = Number(cell.dataset.y);
    const view = viewSeatId();
    if (!view || game.phase !== 'playing') return;
    if (game.stage === 'placing') {
      if (seatId !== view || game.boards[view].ready || !draft || swallowClick) return;
      const hit = shipAt(x, y);
      if (hit >= 0 && hit !== selected) {
        selected = hit;
      } else if (hit >= 0) {
        rotateAround(hit, x, y);
      } else if (selected !== null) {
        Object.assign(draft.ships[selected], { x, y });
        clamp(draft.ships[selected]);
      } else {
        return;
      }
      changed();
      return;
    }
    if (seatId === view || game.currentSeatId !== view) return;
    if (cell.classList.contains('hit') || cell.classList.contains('miss') || cell.classList.contains('auto')) return;
    app.move('fire', { x, y });
  }

  function bind(root) {
    root.addEventListener('click', (event) => {
      const cell = event.target.closest('.sv-cell');
      if (cell) return onCell(cell);
      const button = event.target.closest('button');
      if (!button) return;
      const seatId = viewSeatId();
      if (button.id === 'sv-reveal') {
        revealed = button.dataset.seat;
        selected = null;
        draw();
      } else if (button.id === 'sv-shuffle') {
        // Der Server lost aus; die eigene Aufstellung in Arbeit ist damit verworfen
        app.move('shuffle', { seatId }).then((ok) => {
          if (!ok || !game) return;
          forgetDraft();
          selected = null;
          draw();
        });
      } else if (button.id === 'sv-rotate') {
        rotateSelected();
      } else if (button.id === 'sv-ready') {
        if (!draft || conflicts(draft.ships).some(Boolean)) return;
        selected = null;
        paintPlacing();
        // Die ganze Aufstellung in einem Zug – der Server prüft sie und lehnt sie sonst ab
        app.move('ready', { seatId, ships: draft.ships.map(({ size, x, y, vertical }) => ({ size, x, y, vertical })) });
      } else if (button.id === 'sv-unready') {
        app.move('unready', { seatId });
      }
    });
  }

  /** Ziehen mit Finger, Maus oder Stift; ein Tippen ohne Ziehen bleibt ein gewöhnlicher Klick. */
  function bindDrag(root) {
    root.addEventListener('pointerdown', (event) => {
      if (!draft || (event.pointerType === 'mouse' && event.button !== 0)) return;
      drag = null;
      const grid = event.target.closest?.('.sv-sea.placing .sv-grid');
      if (!grid) return;
      const rect = grid.getBoundingClientRect();
      // Raster: 2px Rand, 2px Lücke – ein Schritt ist Feld plus Lücke
      const pitch = (rect.width - 2) / game.size;
      const at = (px) => between(Math.floor((px - 1) / pitch), 0, game.size - 1);
      const index = shipAt(at(event.clientX - rect.left), at(event.clientY - rect.top));
      if (index < 0) return;
      const ship = draft.ships[index];
      drag = { id: event.pointerId, index, grid, pitch, startX: event.clientX, startY: event.clientY, fromX: ship.x, fromY: ship.y, moved: false, rx: 0, ry: 0 };
    });
    root.addEventListener('pointermove', (event) => {
      if (!drag || event.pointerId !== drag.id) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (!drag.moved) {
        if (Math.hypot(dx, dy) < 6) return;
        drag.moved = true;
        selected = drag.index;
        try { drag.grid.setPointerCapture(drag.id); } catch { /* geht auch ohne */ }
      }
      event.preventDefault();
      const ship = draft.ships[drag.index];
      const { pitch, fromX, fromY } = drag;
      // Das Schiff folgt dem Finger, bleibt aber im Feld; darunter rastet es schon im Raster ein
      const px = between(dx, -fromX * pitch, (game.size - lenX(ship) - fromX) * pitch);
      const py = between(dy, -fromY * pitch, (game.size - lenY(ship) - fromY) * pitch);
      ship.x = fromX + Math.round(px / pitch);
      ship.y = fromY + Math.round(py / pitch);
      drag.rx = px - (ship.x - fromX) * pitch;
      drag.ry = py - (ship.y - fromY) * pitch;
      paintPlacing();
    });
    const drop = (event) => {
      if (!drag || event.pointerId !== drag.id) return;
      const moved = drag.moved;
      drag = null;
      if (!moved || !draft) return;
      swallowClick = true;
      setTimeout(() => { swallowClick = false; }, 0);
      changed();
    };
    root.addEventListener('pointerup', drop);
    root.addEventListener('pointercancel', drop);

    // Tastatur: Schiff mit Enter auswählen, Pfeiltasten schieben, R dreht, Escape legt es ab
    root.addEventListener('keydown', (event) => {
      const cell = event.target.closest?.('.sv-sea.placing .sv-cell');
      if (!cell || !draft || selected === null || event.ctrlKey || event.metaKey || event.altKey) return;
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
      const ship = draft.ships[selected];
      const x = Number(cell.dataset.x);
      const y = Number(cell.dataset.y);
      if (step) {
        const before = { x: ship.x, y: ship.y };
        ship.x += step[0];
        ship.y += step[1];
        clamp(ship);
        // Der Fokus wandert mit, damit Enter danach wieder das Schiff trifft
        const fx = between(x + ship.x - before.x, 0, game.size - 1);
        const fy = between(y + ship.y - before.y, 0, game.size - 1);
        root.querySelector(`.sv-sea.placing .sv-cell[data-x="${fx}"][data-y="${fy}"]`)?.focus();
      } else if (event.key === 'r' || event.key === 'R') {
        if (covers(ship, x, y)) rotateAround(selected, x, y);
        else return rotateSelected();
      } else if (event.key === 'Escape') {
        selected = null;
      } else {
        return;
      }
      event.preventDefault();
      changed();
    });
  }

  Sammlung.registerGame({
    id: 'schiffe',
    title: 'Schiffe versenken',
    art: '<span class="sv-art"><i class="ship"></i><i class="hit"></i><i class="miss"></i><i class="miss b"></i></span>',
    rules: RULES,
    unit: 'Treffer',
    modeTexts: {
      solo: {
        text: 'Du gegen den Computer – er sucht deine Flotte, du seine.',
        lobbyLead: 'Du trittst gegen einen Computer-Gegner an.',
      },
      local: {
        title: 'Zu zweit an einem Gerät',
        text: 'Ein Handy, zwei Flotten – vor jedem Wechsel wird das Feld verdeckt.',
        lobbyLead: 'Tragt euch beide ein. Beim Weitergeben wird das Spielfeld verdeckt.',
      },
      online: {
        text: 'Jede Person am eigenen Handy – per Link oder Code.',
        lobbyLead: 'Schick den Link oder den Code an deinen Gegner. Gespielt wird zu zweit.',
      },
    },

    mount(root, appRef) {
      app = appRef;
      root.innerHTML = TEMPLATE;
      bind(root);
      bindDrag(root);
    },

    render(state, appRef) {
      app = appRef;
      game = state.game;
      if (game.match !== match) {
        match = game.match;
        selected = null;
        drag = null;
        draft = null;
        revealed = null;
        lastSeq = game.lastShot?.seq ?? null;
      }
      const seq = game.lastShot?.seq ?? null;
      if (seq !== null && seq !== lastSeq) {
        lastSeq = seq;
        freshUntil = Date.now() + 900;
        // Den letzten Schuss noch zeigen, bevor das Ergebnis kommt
        if (game.phase === 'finished') {
          finishAt = Date.now() + 1300;
          setTimeout(() => app.finishReady(), 1350);
        }
      }
      draw();
    },

    holdFinish: () => Date.now() < finishAt,

    rankingDetail(seatId, state) {
      const left = state.game.boards[seatId]?.afloat.length ?? 0;
      return left === 1 ? '1 Schiff schwimmt noch' : `${left} Schiffe schwimmen noch`;
    },

    reset() {
      game = null;
      match = null;
      selected = null;
      draft = null;
      drag = null;
      revealed = null;
      lastSeq = null;
      finishAt = 0;
    },
  });
})();
