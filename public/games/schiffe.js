/* global Sammlung */
// Spielmodul „Schiffe versenken“: zeichnet die beiden Meere und schickt Aufstellung und Schüsse.
// Regeln, Treffer und der Computer-Gegner laufen auf dem Server. Der schickt jedem Gerät nur die
// eigene Aufstellung – die Schiffe des Gegners kennt der Browser erst, wenn sie versenkt sind.

(() => {
  const RULES = `
    <ul>
      <li><b>Ziel:</b> Versenke alle Schiffe deines Gegners, bevor er deine versenkt.</li>
      <li><b>Aufstellen:</b> Beide stellen ihre Flotte verdeckt auf. Du startest mit einer zufälligen Aufstellung:
        „Neu mischen“ würfelt neu. Oder tippe ein Schiff an und dann das Feld, auf das es soll –
        noch einmal antippen dreht es.</li>
      <li><b>Abstand:</b> Schiffe dürfen sich nicht berühren, auch nicht über Eck.</li>
      <li><b>Schießen:</b> Wer dran ist, tippt ein Feld im Meer des Gegners an. <b>Treffer:</b> Du darfst gleich noch einmal.
        <b>Wasser:</b> Der Gegner ist dran.</li>
      <li><b>Versenkt:</b> Sind alle Felder eines Schiffs getroffen, geht es unter. Die Felder ringsum werden
        automatisch als Wasser markiert – dort kann nichts mehr liegen.</li>
      <li><b>Flotte:</b> Auf 10 × 10 Feldern fünf Schiffe (5, 4, 3, 3 und 2 Felder lang), auf 8 × 8 Feldern vier (4, 3, 3, 2).</li>
      <li><b>An einem Gerät:</b> Vor jedem Wechsel wird das Spielfeld verdeckt – erst weitergeben, dann aufdecken.</li>
    </ul>`;

  const TEMPLATE = `
    <div class="sv-layout">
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

  function sea(seat, { target, small, placing }) {
    const board = game.boards[seat.id];
    const n = game.size;
    const shot = game.lastShot;
    const fresh = shot && shot.at === seat.id && Date.now() < freshUntil ? shot.y * n + shot.x : -1;
    // An einem Gerät zu zweit kennt der Browser beide Aufstellungen – gezeigt wird nur die eigene
    const open = game.phase === 'finished' || seat.id === viewSeatId();
    const ships = (open && board.ships) || board.sunk;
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
    const title = game.phase === 'finished' || viewSeatId() === null ? `Meer von ${esc(seat.name)}`
      : ownSeat ? 'Dein Meer' : `Meer von ${esc(seat.name)}`;
    return `
      <section class="sv-sea ${target ? 'target' : ''} ${small ? 'small' : ''} ${placing ? 'placing' : ''}" data-seat="${seat.id}">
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
      seas = sea(me, { placing: !board.ready });
      if (board.ready) {
        status = `Bereit! Warte auf ${esc(foe.name)} …`;
        controls = '<button class="btn" id="sv-unready">Aufstellung ändern</button>';
      } else {
        status = selected === null
          ? 'Stelle deine Flotte auf: Schiff antippen, dann das Zielfeld.'
          : 'Zielfeld antippen – oder das Schiff noch einmal, um es zu drehen.';
        const foeReady = game.boards[foe.id]?.ready && !foe.bot ? `<p class="hint sv-note">${esc(foe.name)} ist schon bereit.</p>` : '';
        controls = `
          <button class="btn" id="sv-shuffle">Neu mischen</button>
          <button class="btn" id="sv-rotate" ${selected === null ? 'disabled' : ''}>Drehen</button>
          <button class="btn primary" id="sv-ready">Bereit</button>${foeReady}`;
      }
    } else {
      const myTurn = game.currentSeatId === me.id;
      seas = sea(foe, { target: myTurn }) + sea(me, { small: true });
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
    $('sv-seas').classList.toggle('pair', !me || over);
    $('sv-controls').innerHTML = controls;
  }

  function place(index, x, y, vertical) {
    const ship = game.boards[viewSeatId()].ships[index];
    const n = game.size;
    app.move('place', {
      seatId: viewSeatId(),
      ship: index,
      x: Math.min(x, n - (vertical ? 1 : ship.size)),
      y: Math.min(y, n - (vertical ? ship.size : 1)),
      vertical,
    });
  }

  function rotate() {
    const ship = game.boards[viewSeatId()]?.ships?.[selected];
    if (ship) place(selected, ship.x, ship.y, !ship.vertical);
  }

  function onCell(cell) {
    const seatId = cell.dataset.seat;
    const x = Number(cell.dataset.x);
    const y = Number(cell.dataset.y);
    const view = viewSeatId();
    if (!view || game.phase !== 'playing') return;
    if (game.stage === 'placing') {
      const board = game.boards[view];
      if (seatId !== view || board.ready) return;
      const hit = board.ships.findIndex((ship) => covers(ship, x, y));
      if (hit >= 0 && hit !== selected) {
        selected = hit;
        draw();
      } else if (selected !== null && hit === selected) {
        rotate();
      } else if (selected !== null) {
        place(selected, x, y, board.ships[selected].vertical);
      }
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
        selected = null;
        app.move('shuffle', { seatId });
      } else if (button.id === 'sv-rotate') {
        rotate();
      } else if (button.id === 'sv-ready') {
        selected = null;
        app.move('ready', { seatId });
      } else if (button.id === 'sv-unready') {
        app.move('unready', { seatId });
      }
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
    },

    render(state, appRef) {
      app = appRef;
      game = state.game;
      if (game.match !== match) {
        match = game.match;
        selected = null;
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
      revealed = null;
      lastSeq = null;
      finishAt = 0;
    },
  });
})();
