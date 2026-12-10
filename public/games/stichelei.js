/* global Sammlung */
// Spielmodul „Stichelei“: zeigt Tisch, Ansagen, Stiche und die eigene Hand und schickt Ansage und
// Karte an den Server. Regeln, Wertung und Computer-Gegner laufen auf dem Server – der schickt
// jedem Gerät nur die eigenen Handkarten.

(() => {
  const RULES = `
    <ul>
      <li><b>Ziel:</b> Sag vor jeder Runde an, wie viele Stiche du machst – und triff es genau.</li>
      <li><b>Karten:</b> Vier Farben (Sonne, Mond, Stern, Blatt) mit den Werten 1 bis 13. Die 13 ist die höchste.</li>
      <li><b>Runden:</b> In der ersten Runde bekommt jede Person eine Karte, in jeder weiteren eine mehr.
        Danach wird eine Karte aufgedeckt: Ihre Farbe ist <b>Trumpf</b>. Bleibt keine Karte übrig, gibt es keinen Trumpf.</li>
      <li><b>Ansagen:</b> Reihum sagt jede Person, wie viele Stiche sie in dieser Runde macht (auch 0 geht).</li>
      <li><b>Ausspielen:</b> Wer dran ist, legt eine Karte. Die angespielte Farbe muss <b>bedient</b> werden.
        Nur wer sie nicht hat, darf eine beliebige Karte legen – auch Trumpf.</li>
      <li><b>Stich:</b> Der höchste Trumpf gewinnt. Liegt kein Trumpf, gewinnt die höchste Karte der angespielten Farbe.
        Wer den Stich gewinnt, spielt als Nächstes aus.</li>
      <li><b>Punkte:</b> Ansage genau getroffen: <b>10 Punkte + 5 je Stich</b>. Daneben: <b>5 Punkte Abzug</b> für jeden Stich zu viel oder zu wenig.</li>
      <li><b>Ende:</b> Nach der letzten Runde gewinnt, wer die meisten Punkte hat.</li>
    </ul>`;

  const TEMPLATE = `
    <div class="st-layout" id="st-layout">
      <div class="st-info" id="st-info"></div>
      <div class="st-players" id="st-players"></div>
      <div class="st-table" id="st-table">
        <div class="st-trick" id="st-trick"></div>
        <p class="st-status" id="st-status" role="status"></p>
      </div>
      <div class="st-action" id="st-action"></div>
      <div class="st-hand" id="st-hand"></div>
      <details class="st-board" id="st-board">
        <summary>Punktetafel</summary>
        <div class="st-board-body" id="st-board-body"></div>
      </details>
      <div class="sync-veil" role="status">Verbinde …</div>
    </div>`;

  const SUIT_NAMES = { a: 'Sonne', b: 'Mond', c: 'Stern', d: 'Blatt' };
  const GLYPHS = {
    a: '<circle cx="12" cy="12" r="4.6"/><path d="M12 1.8v3.4M12 18.8v3.4M1.8 12h3.4M18.8 12h3.4M4.8 4.8l2.4 2.4M16.8 16.8l2.4 2.4M19.2 4.8l-2.4 2.4M7.2 16.8l-2.4 2.4" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
    b: '<path d="M15.5 2.6a9.6 9.6 0 1 0 6 13.2A7.9 7.9 0 0 1 15.5 2.6Z"/>',
    c: '<path d="M12 1.8l2.9 6.4 7 .8-5.2 4.7 1.5 6.9L12 17.1l-6.2 3.5 1.5-6.9L2.1 9l7-.8Z"/>',
    d: '<path d="M4 20C3 10 9 3.5 20.5 3.5 20.5 15 14 21 4 20Z"/><path d="M5 19 15 9" fill="none" stroke="rgba(255,255,255,.75)" stroke-width="1.6" stroke-linecap="round"/>',
  };
  const glyph = (suit) => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">${GLYPHS[suit]}</svg>`;
  const suitOf = (card) => card[0];
  const rankOf = (card) => Number(card.slice(1));
  const cardLabel = (card) => `${SUIT_NAMES[suitOf(card)]} ${rankOf(card)}`;

  /** Eine Karte; mit `attrs` als antippbarer Knopf (Hand), sonst als Bild. */
  function cardHtml(card, { tag = 'span', cls = '', attrs = '' } = {}) {
    const suit = suitOf(card);
    return `<${tag} class="st-card s-${suit} ${cls}" ${attrs} aria-label="${cardLabel(card)}">
      <b>${rankOf(card)}</b>${glyph(suit)}<b class="st-flip">${rankOf(card)}</b></${tag}>`;
  }

  let app = null;
  let game = null;
  let root = null;
  let match = null;
  let busy = false;
  let lastSeq = null;
  let finishAt = 0;
  let shownTrick = 0;

  const $ = (id) => document.getElementById(id);
  const mine = () => game.seats.filter((s) => !s.bot && s.ownerId === app.clientId);
  /** Der eigene Platz, dessen Hand gezeigt wird: der, der dran ist – sonst der erste eigene. */
  function mySeat() {
    const own = mine();
    return own.find((s) => s.id === game.currentSeatId) ?? own[0] ?? null;
  }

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
      const target = event.target.closest('[data-bid], [data-card], [data-next]');
      if (!target || target.disabled) return;
      if (target.dataset.bid !== undefined) send('bid', { value: Number(target.dataset.bid) });
      else if (target.dataset.card) send('play', { card: target.dataset.card });
      else if (target.dataset.next !== undefined) send('next', { seatId: mine()[0]?.id });
    });
  }

  // ---- Zeichnen --------------------------------------------------------------------------------

  function renderInfo() {
    const trump = game.trump
      ? `<span class="st-trump s-${suitOf(game.trump)}">Trumpf ${cardHtml(game.trump, { cls: 'mini' })}<b>${SUIT_NAMES[suitOf(game.trump)]}</b></span>`
      : '<span class="st-trump none">Ohne Trumpf</span>';
    $('st-info').innerHTML = `
      <span class="st-round">Runde <b>${game.round}</b> von ${game.rounds} · ${game.cards} ${game.cards === 1 ? 'Karte' : 'Karten'}</span>${trump}`;
  }

  function renderPlayers() {
    $('st-players').innerHTML = game.seats.map((seat) => {
      const bid = game.bids[seat.id];
      const won = game.tricks[seat.id];
      const state = bid === null ? '' : won === bid ? 'hit' : won > bid ? 'over' : '';
      const tally = bid === null
        ? '<span class="st-tally wait">sagt noch an</span>'
        : `<span class="st-tally ${state}" title="Stiche / Ansage"><b>${won}</b> / ${bid}</span>`;
      return `
        <div class="st-player ${seat.id === game.currentSeatId ? 'on' : ''}" data-seat="${seat.id}" style="--c:${app.seatColor(seat.id)}">
          ${app.avatar(seat, 'sm')}
          <span class="st-pname">${app.esc(seat.name)}${seat.id === game.dealerSeatId ? ' <i class="st-dealer" title="gibt">G</i>' : ''}</span>
          ${tally}
          <span class="st-score">${game.scores[seat.id]}</span>
        </div>`;
    }).join('');
  }

  function renderTable() {
    // Liegt gerade nichts, bleibt der letzte Stich sichtbar – bis jemand neu ausspielt
    const done = game.trick.length === 0 && game.lastTrick;
    const plays = done ? game.lastTrick.plays : game.trick;
    const fresh = plays.length > shownTrick ? plays.length - 1 : -1;
    shownTrick = plays.length;
    $('st-trick').innerHTML = plays.map((play, i) => `
      <div class="st-play ${done && play.seatId === game.lastTrick.winnerSeatId ? 'won' : ''} ${i === fresh ? 'new' : ''}" style="--c:${app.seatColor(play.seatId)}">
        ${cardHtml(play.card)}
        <span class="st-who">${app.esc(app.seatName(play.seatId))}</span>
      </div>`).join('') || '<span class="st-empty"></span>';
    $('st-status').innerHTML = status(done);
  }

  function status(done) {
    const me = mySeat();
    const turn = game.seats.find((s) => s.id === game.currentSeatId);
    const name = (seat) => `<b>${app.esc(seat.name)}</b>`;
    const yours = turn && app.canAct();
    const winner = done ? game.seats.find((s) => s.id === game.lastTrick.winnerSeatId) : null;
    const took = winner ? `Stich für ${me && winner.id === me.id ? '<b>dich</b>' : name(winner)}. ` : '';
    if (game.phase === 'finished') return `${took}Das Spiel ist vorbei.`;
    if (game.stage === 'scored') return `${took}Runde ${game.round} ist gewertet.`;
    if (game.stage === 'bid') return yours ? 'Du sagst an: Wie viele Stiche machst du?' : `${name(turn)} sagt an …`;
    if (yours) return `${took}Du bist dran – ${game.trick.length ? 'leg eine Karte' : 'spiel aus'}.`;
    return `${took}${name(turn)} ${game.trick.length ? 'ist dran' : 'spielt aus'} …`;
  }

  function renderAction() {
    const el = $('st-action');
    if (game.phase === 'finished') {
      el.innerHTML = roundTable(game.history.at(-1));
      return;
    }
    if (game.stage === 'scored') {
      const own = mine().length > 0;
      el.innerHTML = `${roundTable(game.history.at(-1))}
        ${own ? '<button class="btn primary big" id="st-next" data-next type="button">Nächste Runde</button>' : '<p class="st-wait">Gleich geht es weiter …</p>'}`;
      return;
    }
    if (game.stage === 'bid' && app.canAct()) {
      const said = Object.values(game.bids).filter((b) => b !== null);
      const sum = said.reduce((a, b) => a + b, 0);
      const buttons = Array.from({ length: game.cards + 1 }, (_, n) => `<button class="st-bidbtn" data-bid="${n}" type="button">${n}</button>`).join('');
      el.innerHTML = `
        <div class="st-bid" id="st-bid">
          <div class="st-bidrow">${buttons}</div>
          <small>${said.length ? `Bisher angesagt: ${sum} von ${game.cards} ${game.cards === 1 ? 'Stich' : 'Stichen'}` : 'Du sagst als Erste/r an.'}</small>
        </div>`;
      return;
    }
    el.innerHTML = '';
  }

  /** Ergebnis einer Runde: Ansage, Stiche, Punkte. */
  function roundTable(result) {
    if (!result) return '';
    const rows = game.seats.map((seat) => {
      const r = result.results[seat.id];
      return `<tr class="${r.points > 0 ? 'hit' : 'miss'}">
        <th>${app.avatar(seat, 'sm')} ${app.esc(seat.name)}</th>
        <td>${r.won} / ${r.bid}</td>
        <td class="st-pts">${r.points > 0 ? '+' : ''}${r.points}</td>
        <td class="st-sum">${game.scores[seat.id]}</td></tr>`;
    }).join('');
    return `<table class="st-result" id="st-result">
      <thead><tr><th>Runde ${result.round}</th><th>Stiche / Ansage</th><th>Punkte</th><th>Gesamt</th></tr></thead>
      <tbody>${rows}</tbody></table>`;
  }

  function renderHand() {
    const me = mySeat();
    const cards = me ? game.hands[me.id]?.cards : null;
    const el = $('st-hand');
    if (!cards) {
      el.innerHTML = '';
      return;
    }
    const myTurn = game.stage === 'play' && game.currentSeatId === me.id && app.canAct();
    const allowed = new Set(game.playable);
    el.classList.toggle('turn', myTurn);
    el.innerHTML = cards.map((card) => {
      const ok = myTurn && allowed.has(card);
      return cardHtml(card, { tag: 'button', cls: ok ? 'ok' : myTurn ? 'no' : '', attrs: `type="button" data-card="${card}" ${ok ? '' : 'disabled'}` });
    }).join('') || (game.stage === 'scored' || game.phase === 'finished' ? '' : '<span class="st-nohand">Keine Karten mehr</span>');
  }

  function renderBoard() {
    $('st-board').hidden = game.history.length === 0;
    const head = game.seats.map((seat) => `<th>${app.esc(seat.name)}</th>`).join('');
    const rows = game.history.map((round) => `<tr><th>${round.round}</th>${game.seats.map((seat) => {
      const r = round.results[seat.id];
      return `<td class="${r.points > 0 ? 'hit' : 'miss'}">${r.points > 0 ? '+' : ''}${r.points}<small>${r.won}/${r.bid}</small></td>`;
    }).join('')}</tr>`).join('');
    const totals = game.seats.map((seat) => `<td>${game.scores[seat.id]}</td>`).join('');
    $('st-board-body').innerHTML = `<table><thead><tr><th>Runde</th>${head}</tr></thead><tbody>${rows}</tbody>
      <tfoot><tr><th>Gesamt</th>${totals}</tr></tfoot></table>`;
  }

  Sammlung.registerGame({
    id: 'stichelei',
    title: 'Stichelei',
    art: `<span class="st-art">${cardHtml('b7')}${cardHtml('a13')}${cardHtml('c4')}</span>`,
    rules: RULES,
    unit: 'Punkte',
    modeTexts: {
      solo: {
        text: 'Du gegen drei Computer-Gegner – jederzeit, ohne zu warten.',
        lobbyLead: 'Gespielt wird zu dritt bis sechst. Wie viele Computer-Gegner sollen mitspielen?',
      },
      online: {
        text: 'Jede Person am eigenen Handy – die Handkarten sieht nur, wem sie gehören.',
        lobbyLead: 'Schick den Link oder den Code an deine Freunde. Gespielt wird zu dritt bis sechst – Computer-Gegner füllen auf.',
      },
    },

    mount(el, appRef) {
      app = appRef;
      root = el;
      root.innerHTML = TEMPLATE;
      bind(root);
    },

    render(state, appRef) {
      app = appRef;
      game = state.game;
      if (game.match !== match) {
        match = game.match;
        lastSeq = game.lastTrick?.seq ?? null;
        shownTrick = 0;
        finishAt = 0;
      }
      const seq = game.lastTrick?.seq ?? null;
      if (seq !== lastSeq) {
        lastSeq = seq;
        // Den letzten Stich der Partie noch zeigen, bevor das Ergebnis kommt
        if (game.phase === 'finished') {
          finishAt = Date.now() + 1800;
          setTimeout(() => app.finishReady(), 1850);
        }
      }
      renderInfo();
      renderPlayers();
      renderTable();
      renderAction();
      renderHand();
      renderBoard();
    },

    holdFinish: () => Date.now() < finishAt,

    reset() {
      match = null;
      busy = false;
    },
  });
})();
