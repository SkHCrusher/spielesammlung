/* global Sammlung */
// Spielmodul „Doppelkopf“: zeigt Tisch, Stich, Parteien und die eigene Hand und schickt die gespielte Karte an den
// Server. Regeln, Abrechnung und Computer-Gegner laufen auf dem Server – der schickt jedem Gerät nur die eigenen
// Handkarten und nur die Parteien, die sich schon gezeigt haben.

(() => {
  const RULES = `
    <ul>
      <li><b>Ziel:</b> Zwei spielen zusammen gegen die anderen zwei. Wer mit seiner Partei mehr als die Hälfte der Augen holt, gewinnt das Spiel.</li>
      <li><b>Karten:</b> Jede Karte gibt es zweimal: Neun, Zehn, Bube, Dame, König und Ass in Kreuz, Pik, Herz und Karo –
        48 Karten, zwölf für jede Person (ohne Neunen: 40 Karten, zehn für jede).</li>
      <li><b>Parteien:</b> Wer eine <b>Kreuz-Dame</b> hält, spielt <b>Re</b>, die anderen <b>Kontra</b>. Niemand sagt es an:
        Wer zu wem gehört, zeigt sich erst, wenn die Kreuz-Damen fallen. Deine eigene Partei siehst du immer.</li>
      <li><b>Trumpf</b> (von oben): die <b>Herz-Zehnen</b>, dann alle <b>Damen</b> und alle <b>Buben</b> (jeweils Kreuz, Pik, Herz, Karo),
        dann <b>Karo</b>: Ass, Zehn, König, Neun. Trümpfe tragen einen goldenen Streifen.</li>
      <li><b>Farben:</b> Kreuz, Pik und Herz – jeweils Ass, Zehn, König, Neun. Damen und Buben gehören nicht dazu, die Herz-Zehn auch nicht.</li>
      <li><b>Bedienen:</b> Wird Trumpf ausgespielt, musst du Trumpf legen; wird eine Farbe ausgespielt, diese Farbe.
        Nur wer nicht bedienen kann, legt, was er will – auch Trumpf.</li>
      <li><b>Stich:</b> Der höchste Trumpf gewinnt, sonst die höchste Karte der ausgespielten Farbe. Liegen zwei gleiche Karten,
        gewinnt die zuerst gelegte (einstellbar: die zweite Herz-Zehn sticht die erste). Wer den Stich gewinnt, spielt aus.</li>
      <li><b>Augen:</b> Ass 11, Zehn 10, König 4, Dame 3, Bube 2, Neun 0 – zusammen 240. <b>Re gewinnt mit 121</b>, Kontra schon mit 120.</li>
      <li><b>Hochzeit:</b> Hält jemand beide Kreuz-Damen, wird das angesagt. Wer als Erste/r einen der ersten drei Stiche gewinnt,
        spielt mit. Gewinnt die Person alle drei selbst, spielt sie allein gegen drei – das zählt dreifach.</li>
      <li><b>Punkte je Spiel:</b> 1 fürs Gewinnen, 1 für Kontra „gegen die Alten“, je 1, wenn die Verlierer unter 90, 60 oder 30 Augen
        bleiben oder keinen Stich machen. <b>Sonderpunkte</b> für jede Partei: ein <b>Fuchs</b> (Karo-Ass) der Gegenseite gefangen,
        ein <b>Doppelkopf</b> (Stich mit 40 Augen oder mehr), <b>Karlchen</b> (Kreuz-Bube gewinnt den letzten Stich) –
        in der Lobby abschaltbar („Ohne (klassisch)“): Dann zählen nur die Punkte davor.
        Die Gewinner bekommen die Punkte gut-, die Verlierer abgeschrieben.</li>
      <li><b>Ende:</b> Nach der eingestellten Zahl von Spielen gewinnt, wer die meisten Punkte hat.</li>
      <li><b>Computer-Spieler:</b> In der Lobby wählbar. <b>Leicht</b> spielt einfach drauflos. <b>Mittel</b> hält sich an die
        gängigen Faustregeln (Asse früh, Re zieht Trumpf, dem Partner schmieren, hoch einstechen) und merkt sich, wer welche Farbe
        nicht mehr hat. <b>Stark</b> rechnet zusätzlich jeden Zug mit vielen denkbaren Kartenverteilungen durch.
        Niemand schaut dabei in fremde Karten.</li>
      <li><b>Noch nicht dabei:</b> Ansagen (Re, Kontra, keine 90 …), Soli und Armut.</li>
    </ul>`;

  const TEMPLATE = `
    <div class="dk-layout" id="dk-layout">
      <div class="fold-a">
        <div class="dk-info" id="dk-info"></div>
        <div class="dk-players" id="dk-players"></div>
        <p class="dk-wedding" id="dk-wedding" role="status" hidden></p>
        <div class="dk-table" id="dk-table">
          <div class="dk-trick" id="dk-trick"></div>
          <p class="dk-status" id="dk-status" role="status"></p>
        </div>
      </div>
      <div class="fold-b">
        <div class="dk-action" id="dk-action"></div>
        <div class="dk-hand" id="dk-hand"></div>
        <details class="dk-board" id="dk-board">
          <summary>Punktetafel</summary>
          <div class="dk-board-body" id="dk-board-body"></div>
        </details>
      </div>
      <div class="sync-veil" role="status">Verbinde …</div>
    </div>`;

  const SUIT_NAMES = { C: 'Kreuz', S: 'Pik', H: 'Herz', D: 'Karo' };
  const RANK_NAMES = { 9: 'Neun', T: 'Zehn', J: 'Bube', Q: 'Dame', K: 'König', A: 'Ass' };
  const RANK_SHORT = { 9: '9', T: '10', J: 'B', Q: 'D', K: 'K', A: 'A' };
  const GLYPHS = {
    C: '<circle cx="12" cy="7" r="4.6"/><circle cx="6.6" cy="14" r="4.6"/><circle cx="17.400" cy="14" r="4.6"/><path d="M10.500 12h3l1.500 10h-6Z"/>',
    S: '<path d="M12 2C9 7 3 10 3 15a4.500 4.500 0 0 0 8 2.800L9.500 22h5L13 17.800A4.500 4.500 0 0 0 21 15c0-5-6-8-9-13Z"/>',
    H: '<path d="M12 21C5 15.500 2 12 2 8.200A5 5 0 0 1 12 6a5 5 0 0 1 10 2.200C22 12 19 15.500 12 21Z"/>',
    D: '<path d="M12 2 20 12 12 22 4 12Z"/>',
  };
  const TRUMPS = ['D9', 'DK', 'DT', 'DA', 'DJ', 'HJ', 'SJ', 'CJ', 'DQ', 'HQ', 'SQ', 'CQ', 'HT'];
  const isTrump = (card) => TRUMPS.includes(card.slice(0, 2));
  const glyph = (suit) => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">${GLYPHS[suit]}</svg>`;
  const cardLabel = (card) => `${SUIT_NAMES[card[0]]}-${RANK_NAMES[card[1]]}${isTrump(card) ? ' (Trumpf)' : ''}`;
  const PARTY = { re: 'Re', kontra: 'Kontra' };

  /** Eine Karte; mit `attrs` als antippbarer Knopf (Hand), sonst als Bild. Trümpfe tragen einen goldenen Streifen. */
  function cardHtml(card, { tag = 'span', cls = '', attrs = '' } = {}) {
    return `<${tag} class="dk-card s-${card[0]} ${isTrump(card) ? 'trump' : ''} ${cls}" data-face="${card.slice(0, 2)}" ${attrs} aria-label="${cardLabel(card)}">
      <b>${RANK_SHORT[card[1]]}</b>${glyph(card[0])}<b class="dk-flip">${RANK_SHORT[card[1]]}</b></${tag}>`;
  }

  let app = null;
  let game = null;
  let root = null;
  let match = null;
  let lastSeq = null;
  let finishAt = 0;
  let weddingKey;

  const $ = (id) => document.getElementById(id);
  const esc = (value) => app.esc(value);
  const mine = () => game.seats.filter((s) => !s.bot && s.ownerId === app.clientId);
  const mySeat = () => mine()[0] ?? null;
  const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');

  function bind(el) {
    el.addEventListener('click', (event) => {
      const target = event.target.closest('[data-card], [data-next]');
      if (!target || target.disabled) return;
      if (target.dataset.card) app.once('play', { card: target.dataset.card });
      else app.once('next', { seatId: mySeat()?.id });
    });
  }

  function renderInfo() {
    $('dk-info').innerHTML = `<span class="dk-round">Spiel <b>${game.game}</b> von ${game.games}</span>${game.specials ? '' : '<span class="dk-plain" title="Fuchs, Doppelkopf und Karlchen zählen nicht">ohne Sonderpunkte</span>'}${game.wedding ? '<span class="dk-note">Hochzeit</span>' : ''}`;
  }

  /** Was die Hochzeit gerade bedeutet – aus der Sicht dieses Geräts. `plain` ohne Auszeichnung (für die Meldung). */
  function weddingText(plain = false) {
    const w = game.wedding;
    if (!w) return '';
    const me = mySeat()?.id;
    const b = (text) => (plain ? text : `<b>${text}</b>`);
    const holder = plain ? app.seatName(w.seatId) : esc(app.seatName(w.seatId));
    const partner = w.partnerSeatId ? (plain ? app.seatName(w.partnerSeatId) : esc(app.seatName(w.partnerSeatId))) : '';
    if (w.open) {
      return w.seatId === me
        ? `${b('Hochzeit:')} Du hältst beide Kreuz-Damen. Wer außer dir als Erste/r einen der ersten drei Stiche gewinnt, spielt mit dir.`
        : `${b('Hochzeit:')} ${holder} hält beide Kreuz-Damen. Wer als Erste/r einen der ersten drei Stiche gewinnt, spielt mit ${holder}.`;
    }
    if (w.solo) {
      return w.seatId === me ? `${b('Hochzeit ohne Partner:')} Du spielst allein gegen alle – das zählt dreifach.`
        : `${b('Hochzeit ohne Partner:')} ${holder} spielt allein gegen alle – das zählt dreifach.`;
    }
    if (w.partnerSeatId === me) return `${b('Hochzeit:')} Du hast den Stich gewonnen – du spielst mit ${holder} (Re).`;
    if (w.seatId === me) return `${b('Hochzeit:')} ${partner} spielt mit dir (Re).`;
    return `${b('Hochzeit:')} ${holder} und ${partner} spielen zusammen (Re).`;
  }

  /** Hochzeit dauerhaft über dem Tisch; jede Wendung (angesagt, Partner gefunden, allein) zusätzlich als Meldung. */
  function renderWedding() {
    const el = $('dk-wedding');
    const w = game.wedding;
    el.hidden = !w || game.stage !== 'play';
    el.innerHTML = weddingText();
    const key = w ? `${game.match}:${game.game}:${w.open ? 'offen' : w.solo ? 'allein' : w.partnerSeatId}` : null;
    if (key !== weddingKey) {
      const first = weddingKey === undefined;
      weddingKey = key;
      // beim Neuladen mitten im Spiel nicht nochmal melden, was längst bekannt ist
      if (key && game.stage === 'play' && !(first && !w.open)) app.toast(weddingText(true), 'info', 6000);
    }
  }

  function renderPlayers() {
    const me = mySeat();
    $('dk-players').innerHTML = game.seats.map((seat) => {
      const party = game.parties[seat.id] ?? null;
      const badge = party ? `<span class="dk-party ${party}" title="${PARTY[party]}">${PARTY[party]}</span>` : '<span class="dk-party unknown" title="Partei noch unbekannt">?</span>';
      const tricks = game.tricks[seat.id];
      return `
        <div class="dk-player ${seat.id === game.currentSeatId ? 'on' : ''} ${me && seat.id === me.id ? 'me' : ''}" data-seat="${seat.id}" data-party="${party ?? ''}" style="--c:${app.seatColor(seat.id)}">
          ${app.avatar(seat, 'sm')}
          <span class="dk-pname">${esc(seat.name)}${seat.id === game.dealerSeatId ? ' <i class="dk-dealer" title="gibt">G</i>' : ''}</span>
          ${badge}
          <span class="dk-tricks" title="Stiche">${tricks} ${tricks === 1 ? 'Stich' : 'Stiche'}</span>
          <span class="dk-score" title="Punkte">${signed(game.scores[seat.id])}</span>
        </div>`;
    }).join('');
  }

  function status(done) {
    const me = mySeat();
    const turn = game.seats.find((s) => s.id === game.currentSeatId);
    const name = (seat) => `<b>${esc(seat.name)}</b>`;
    const winner = done ? game.seats.find((s) => s.id === game.lastTrick.winnerSeatId) : null;
    const took = winner ? `Stich für ${me && winner.id === me.id ? '<b>dich</b>' : name(winner)} (${game.lastTrick.eyes} Augen). ` : '';
    if (game.phase === 'finished') return `${took}Die Partie ist vorbei.`;
    if (game.stage === 'scored') return `${took}Spiel ${game.game} ist abgerechnet.`;
    if (!turn) return took;
    if (app.canAct()) {
      const lead = game.trick[0]?.card;
      const must = !lead ? 'spiel aus' : isTrump(lead) ? 'Trumpf bedienen' : `${SUIT_NAMES[lead[0]]} bedienen`;
      const free = lead && game.playable.length === (game.hands[turn.id]?.cards?.length ?? 0) && !game.playable.some((c) => (isTrump(lead) ? isTrump(c) : !isTrump(c) && c[0] === lead[0]));
      return `${took}Du bist dran – ${free ? 'du kannst nicht bedienen, leg eine beliebige Karte' : must}.`;
    }
    return `${took}${name(turn)} ${game.trick.length ? 'ist dran' : 'spielt aus'} …`;
  }

  function renderTable() {
    const last = game.lastTrick;
    // Liegt gerade nichts, bleibt der letzte Stich sichtbar, bis wieder ausgespielt wird
    const done = game.trick.length === 0 && !!last;
    const plays = done ? last.plays : game.trick;
    $('dk-trick').innerHTML = plays.map((play) => `
      <div class="dk-play ${done && play.seatId === last.winnerSeatId ? 'won' : ''}" data-seat="${play.seatId}" style="--c:${app.seatColor(play.seatId)}">
        ${cardHtml(play.card)}
        <span class="dk-who">${esc(app.seatName(play.seatId))}</span>
      </div>`).join('') || '<span class="dk-empty"></span>';
    $('dk-status').innerHTML = status(done);
  }

  /** Abrechnung eines Spiels: Augen je Partei, wofür es Punkte gab, was jede Person bekommt. */
  function resultHtml(r) {
    if (!r) return '';
    const names = (ids) => ids.map((id) => esc(app.seatName(id))).join(' & ');
    const side = (party) => `
      <div class="dk-side ${party} ${r.winner === party ? 'win' : ''}">
        <span class="dk-party ${party}">${PARTY[party]}</span>
        <span class="dk-side-names">${names(r[party])}</span>
        <b class="dk-eyes">${r.eyes[party]} Augen</b>
      </div>`;
    const lines = r.lines.map((line) => `<li class="${line.party}"><span>${esc(line.text)}</span><span class="dk-party ${line.party}">${PARTY[line.party]}</span><b>${line.party === r.winner ? '+1' : '−1'}</b></li>`).join('');
    const deltas = game.seats.map((seat) => `<span class="dk-delta ${r.delta[seat.id] > 0 ? 'plus' : r.delta[seat.id] < 0 ? 'minus' : ''}">${esc(seat.name)} <b>${signed(r.delta[seat.id])}</b></span>`).join('');
    return `<div class="dk-result" id="dk-result">
      <h3>Spiel ${r.game}: ${PARTY[r.winner]} gewinnt${r.solo ? ' (allein gegen drei)' : r.wedding ? ' (Hochzeit)' : ''}</h3>
      <div class="dk-sides">${side('re')}${side('kontra')}</div>
      <ul class="dk-lines">${lines}<li class="sum"><span>Spielwert</span><span></span><b>${r.value}</b></li></ul>
      <div class="dk-deltas">${deltas}</div>
    </div>`;
  }

  function renderAction() {
    const el = $('dk-action');
    if (game.phase === 'finished') el.innerHTML = resultHtml(game.history.at(-1));
    else if (game.stage === 'scored') {
      el.innerHTML = `${resultHtml(game.history.at(-1))}
        ${mine().length ? '<button class="btn primary big" id="dk-next" data-next type="button">Nächstes Spiel</button>' : '<p class="dk-wait">Gleich geht es weiter …</p>'}`;
    } else el.innerHTML = '';
  }

  function renderHand() {
    const me = mySeat();
    const cards = me ? game.hands[me.id]?.cards : null;
    const el = $('dk-hand');
    if (!cards || game.stage === 'scored' || game.phase === 'finished') {
      el.innerHTML = '';
      return;
    }
    const myTurn = game.stage === 'play' && game.currentSeatId === me.id && app.canAct();
    const allowed = new Set(game.playable);
    el.classList.toggle('turn', myTurn);
    const party = game.parties[me.id];
    const w = game.wedding;
    const why = w?.seatId === me.id ? ' – du hältst beide Kreuz-Damen (Hochzeit).'
      : w?.partnerSeatId === me.id ? ` – mit ${esc(app.seatName(w.seatId))} (Hochzeit).`
      : w?.open ? ` – vorerst: Gewinnst du einen der ersten drei Stiche, spielst du mit ${esc(app.seatName(w.seatId))}.`
      : party === 're' ? ' – du hältst eine Kreuz-Dame.' : ' – ohne Kreuz-Dame.';
    el.innerHTML = `<p class="dk-mine">Du spielst <span class="dk-party ${party}">${PARTY[party] ?? '?'}</span>${why}</p>
      <div class="dk-cards">${cards.map((card) => {
        const ok = myTurn && allowed.has(card);
        return cardHtml(card, { tag: 'button', cls: ok ? 'ok' : myTurn ? 'no' : '', attrs: `type="button" data-card="${card}" ${ok ? '' : 'disabled'}` });
      }).join('')}</div>`;
  }

  function renderBoard() {
    $('dk-board').hidden = game.history.length === 0;
    const head = game.seats.map((seat) => `<th>${esc(seat.name)}</th>`).join('');
    const rows = game.history.map((r) => `<tr><th>${r.game}</th>${game.seats.map((seat) => {
      const d = r.delta[seat.id];
      return `<td class="${d > 0 ? 'plus' : d < 0 ? 'minus' : ''}">${signed(d)}<small>${r.re.includes(seat.id) ? 'Re' : 'Kontra'}</small></td>`;
    }).join('')}</tr>`).join('');
    const totals = game.seats.map((seat) => `<td>${signed(game.scores[seat.id])}</td>`).join('');
    $('dk-board-body').innerHTML = `<table><thead><tr><th>Spiel</th>${head}</tr></thead><tbody>${rows}</tbody>
      <tfoot><tr><th>Gesamt</th>${totals}</tr></tfoot></table>`;
  }

  Sammlung.registerGame({
    id: 'doppelkopf',
    title: 'Doppelkopf',
    art: `<span class="dk-art">${cardHtml('CQa')}${cardHtml('HTa')}${cardHtml('CQb')}</span>`,
    rules: RULES,
    unit: 'Punkte',
    modeTexts: {
      solo: {
        text: 'Du mit drei Computer-Spielern am Tisch – jederzeit, ohne zu warten.',
        lobbyLead: 'Gespielt wird zu viert. Die Computer-Spieler füllen den Tisch auf.',
      },
      online: {
        text: 'Jede Person am eigenen Handy – die Handkarten sieht nur, wem sie gehören.',
        lobbyLead: 'Schick den Link oder den Code an deine Freunde. Gespielt wird zu viert – Computer-Spieler füllen auf.',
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
        finishAt = 0;
      }
      const seq = game.lastTrick?.seq ?? null;
      if (seq !== lastSeq) {
        lastSeq = seq;
        // Den letzten Stich der Partie noch zeigen, bevor die Siegerehrung kommt
        if (game.phase === 'finished') {
          finishAt = Date.now() + 2500;
          setTimeout(() => app.finishReady(), 2550);
        }
      }
      renderInfo();
      renderWedding();
      renderPlayers();
      renderTable();
      renderAction();
      renderHand();
      renderBoard();
    },

    holdFinish: () => Date.now() < finishAt,

    reset() {
      match = null;
      lastSeq = null;
      finishAt = 0;
      weddingKey = undefined;
    },
  });
})();
