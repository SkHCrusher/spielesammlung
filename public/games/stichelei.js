/* global Sammlung */
// Spielmodul „Stichelei“: zeigt Tisch, Ansagen, Stiche und die eigene Hand und schickt Ansage und
// Karte an den Server. Regeln, Wertung und Computer-Gegner laufen auf dem Server – der schickt
// jedem Gerät nur die eigenen Handkarten.

(() => {
  const RULES = `
    <ul>
      <li><b>Ziel:</b> Sag vor jeder Runde an, wie viele Stiche du machst – und triff es genau.</li>
      <li><b>Karten:</b> Vier Farben (Sonne, Mond, Stern, Blatt) mit den Werten 1 bis 13. Die 13 ist die höchste.</li>
      <li><b>Runden:</b> In der ersten Runde bekommt jede Person eine Karte, in jeder weiteren eine mehr –
        so lange, bis in der letzten Runde der ganze Stapel verteilt ist. Je mehr mitspielen, desto weniger Runden
        (zu viert 14, ohne Sonderkarten 13). Kürzere Partien lassen sich vor dem Start einstellen.
        Danach wird eine Karte aufgedeckt: Ihre Farbe ist <b>Trumpf</b>. Bleibt keine Karte übrig, gibt es keinen Trumpf.</li>
      <li><b>Ansagen:</b> Reihum sagt jede Person, wie viele Stiche sie in dieser Runde macht (auch 0 geht).
        Vor dem Start lässt sich einstellen, ob die Ansagen <b>frei</b> sind, zusammen <b>nie aufgehen</b> dürfen
        (wer zuletzt ansagt, darf die Zahl nicht nennen, mit der genau alle Stiche verteilt wären – dann liegt immer jemand daneben)
        oder <b>aufgehen müssen</b> (für die letzte Ansage bleibt nur der Rest).</li>
      <li><b>Ausspielen:</b> Wer dran ist, legt eine Karte. Die angespielte Farbe muss <b>bedient</b> werden.
        Nur wer sie nicht hat, darf eine beliebige Karte legen – auch Trumpf.</li>
      <li><b>Stich:</b> Der höchste Trumpf gewinnt. Liegt kein Trumpf, gewinnt die höchste Karte der angespielten Farbe.
        Wer den Stich gewinnt, spielt als Nächstes aus.</li>
      <li><b>Sonderkarten</b> (je vier, abschaltbar): Der <b>Komet</b> sticht immer – auch über Trumpf. Der <b>Nebel</b> sticht nie.
        Beide darfst du jederzeit legen, auch wenn du bedienen könntest. Liegen mehrere Kometen im Stich, gewinnt der erste;
        liegen nur Nebel, ebenfalls der erste. Nach einem ausgespielten Nebel bestimmt die nächste Farbkarte die Farbe,
        nach einem ausgespielten Kometen legen alle, was sie wollen. Wird ein Komet als Trumpfkarte aufgedeckt, <b>wählt die Person, die gibt, die Trumpffarbe</b> – oder die Runde läuft ohne Trumpf, je nach Einstellung.</li>
      <li><b>Punkte:</b> Ansage genau getroffen: <b>20 Punkte + 10 je Stich</b>. Daneben: <b>10 Punkte Abzug</b> für jeden Stich zu viel oder zu wenig.</li>
      <li><b>Ende:</b> Nach der letzten Runde gewinnt, wer die meisten Punkte hat.</li>
    </ul>`;

  const TEMPLATE = `
    <div class="st-layout" id="st-layout">
      <div class="fold-a">
        <div class="st-info" id="st-info"></div>
        <div class="st-players" id="st-players"></div>
        <div class="st-table" id="st-table">
          <div class="st-trick" id="st-trick"></div>
          <p class="st-status" id="st-status" role="status"></p>
        </div>
      </div>
      <div class="fold-b">
        <div class="st-action" id="st-action"></div>
        <div class="st-hand" id="st-hand"></div>
        <details class="st-board" id="st-board">
          <summary>Punktetafel</summary>
          <div class="st-board-body" id="st-board-body"></div>
        </details>
      </div>
      <div class="sync-veil" role="status">Verbinde …</div>
    </div>`;

  const SUIT_NAMES = { a: 'Sonne', b: 'Mond', c: 'Stern', d: 'Blatt', k: 'Komet', n: 'Nebel' };
  const GLYPHS = {
    a: '<circle cx="12" cy="12" r="4.6"/><path d="M12 1.8v3.4M12 18.8v3.4M1.8 12h3.4M18.8 12h3.4M4.8 4.8l2.4 2.4M16.8 16.8l2.4 2.4M19.2 4.8l-2.4 2.4M7.2 16.8l-2.4 2.4" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
    b: '<path d="M15.5 2.6a9.6 9.6 0 1 0 6 13.2A7.9 7.9 0 0 1 15.5 2.6Z"/>',
    c: '<path d="M12 1.8l2.9 6.4 7 .8-5.2 4.7 1.5 6.9L12 17.1l-6.2 3.5 1.5-6.9L2.1 9l7-.8Z"/>',
    d: '<path d="M4 20C3 10 9 3.5 20.5 3.5 20.5 15 14 21 4 20Z"/><path d="M5 19 15 9" fill="none" stroke="rgba(255,255,255,.75)" stroke-width="1.6" stroke-linecap="round"/>',
  };

  // ---- Sonderkarten: ganze Kartenbilder (100 × 140), Verläufe einmal für die ganze Seite ----------
  document.body.insertAdjacentHTML('beforeend', `
    <svg class="st-defs" width="0" height="0" aria-hidden="true" focusable="false"><defs>
      <linearGradient id="st-gold" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#fff6c2"/><stop offset=".3" stop-color="#f3c552"/><stop offset=".55" stop-color="#b97a1c"/>
        <stop offset=".78" stop-color="#ffe494"/><stop offset="1" stop-color="#c58a25"/>
      </linearGradient>
      <radialGradient id="st-night" cx=".68" cy=".3" r=".9">
        <stop offset="0" stop-color="#5a46b8"/><stop offset=".45" stop-color="#2c2168"/><stop offset="1" stop-color="#120c2e"/>
      </radialGradient>
      <linearGradient id="st-tail" x1="1" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#fff3b8"/><stop offset=".35" stop-color="#ffc44d" stop-opacity=".85"/><stop offset="1" stop-color="#ff7a3d" stop-opacity="0"/>
      </linearGradient>
      <radialGradient id="st-glow"><stop offset="0" stop-color="#fff8d6" stop-opacity=".95"/><stop offset="1" stop-color="#ffd35c" stop-opacity="0"/></radialGradient>
      <linearGradient id="st-silver" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#ffffff"/><stop offset=".35" stop-color="#b9c3d1"/><stop offset=".6" stop-color="#7c8898"/>
        <stop offset=".8" stop-color="#e6ebf2"/><stop offset="1" stop-color="#8d98a8"/>
      </linearGradient>
      <linearGradient id="st-haze" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#8fa0ba"/><stop offset=".55" stop-color="#c3ccda"/><stop offset="1" stop-color="#eef1f6"/>
      </linearGradient>
    </defs></svg>`);

  /** Rahmen, Eckzier und Schriftband – für beide Sonderkarten gleich, nur das Metall wechselt. */
  const frame = (metal, panel, name, ink) => `
    <rect width="100" height="140" fill="url(#${metal})"/>
    <rect x="5" y="5" width="90" height="130" rx="5" fill="url(#${panel})" stroke="${ink}" stroke-width=".6" stroke-opacity=".5"/>
    <rect x="8.5" y="8.5" width="83" height="123" rx="3" fill="none" stroke="url(#${metal})" stroke-width=".9"/>
    ${[[8.5, 8.5, 1], [91.5, 8.5, -1]].map(([x, y, sx]) => `
      <g transform="translate(${x} ${y}) scale(${sx} 1)" fill="none" stroke="url(#${metal})" stroke-width="1.1" stroke-linecap="round">
        <path d="M3 15C3 8 8 3 15 3M3 22C4 12 12 4 22 3"/>
        <circle cx="8.5" cy="8.5" r="1.6" fill="url(#${metal})" stroke="none"/>
      </g>`).join('')}
    <path d="M9 102h82l-6 10.5 6 10.5H9l6-10.5Z" fill="url(#${metal})" stroke="${ink}" stroke-width=".8" stroke-opacity=".55"/>
    <path d="M17 105h66M17 120h66" fill="none" stroke="${ink}" stroke-width=".5" stroke-opacity=".35"/>
    <text x="50" y="117.4" text-anchor="middle" fill="${ink}">${name}</text>`;
  const star = (cx, cy, r, extra = '') => {
    const points = Array.from({ length: 16 }, (_, i) => {
      const radius = i % 2 ? r * 0.36 : i % 4 === 0 ? r : r * 0.62;
      const angle = (Math.PI * i) / 8 - Math.PI / 2;
      return `${(cx + radius * Math.cos(angle)).toFixed(2)},${(cy + radius * Math.sin(angle)).toFixed(2)}`;
    }).join(' ');
    return `<polygon points="${points}" ${extra}/>`;
  };
  const SPECIAL_ART = {
    // Komet: goldener Stern mit Feuerschweif über dem Nachthimmel
k: `${frame('st-gold', 'st-night', 'KOMET', '#3a2206')}
      <g fill="#fff" opacity=".85">${[[20, 30, 0.9], [34, 17, 0.6], [84, 66, 0.8], [18, 54, 0.6], [78, 90, 0.7], [44, 30, 0.5], [86, 30, 0.6], [70, 78, 0.5], [16, 80, 0.5]]
        .map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}"/>`).join('')}</g>
      <g transform="translate(-4 0)">
      <path d="M60 38C46 52 33 68 19 93c20-11 38-26 52-45Z" fill="url(#st-tail)"/>
      <path d="M58 38C48 48 38 60 27 76M65 45C55 57 44 68 32 83" fill="none" stroke="#fff6cf" stroke-width=".9" stroke-linecap="round" opacity=".7"/>
      <circle cx="62" cy="40" r="24" fill="url(#st-glow)"/>
      <g stroke="url(#st-gold)" stroke-width=".8" stroke-linecap="round" opacity=".9">
        <path d="M62 12v6M34 40h6M84 40h6M42 20l4 4M82 20l-4 4M82 60l-4-4"/></g>
      ${star(62, 40, 18, 'fill="url(#st-gold)" stroke="#7a4a0c" stroke-width=".7" stroke-linejoin="round"')}
      ${star(62, 40, 7.5, 'fill="#fffbe6"')}</g>
      ${star(27, 34, 3.6, 'fill="url(#st-gold)"')}${star(78, 84, 3.2, 'fill="url(#st-gold)"')}`,
    // Nebel: blasser Mond hinter ziehenden Schwaden
    n: `${frame('st-silver', 'st-haze', 'NEBEL', '#2f3948')}
      <circle cx="64" cy="36" r="15" fill="#f7f9fc" opacity=".75"/>
      <circle cx="58" cy="32" r="13" fill="#9fb0c8" opacity=".55"/>
      <g fill="none" stroke-linecap="round">
        <path d="M17 52c9-7 17 5 26-1s15-6 23 0 13 3 17-2" stroke="#fff" stroke-width="5.5" opacity=".85"/>
        <path d="M17 66c8 6 15-6 25 0s17 6 25-1 12-2 16 2" stroke="#f3f6fa" stroke-width="7" opacity=".9"/>
        <path d="M17 81c11-6 18 6 28 0s14-7 22-1 11 4 16-1" stroke="#fff" stroke-width="6" opacity=".95"/>
        <path d="M17 94c7 5 14-4 24 1s19 3 26-2 12 0 16 3" stroke="#f7f9fc" stroke-width="5" opacity=".9"/>
        <path d="M22 59h18M52 74h22M26 88h14M60 60h16" stroke="#7f8da3" stroke-width=".9" opacity=".7"/>
      </g>
      <g fill="#fff" opacity=".9"><circle cx="24" cy="26" r=".9"/><circle cx="38" cy="20" r=".6"/><circle cx="82" cy="24" r=".7"/><circle cx="30" cy="38" r=".5"/></g>`,
  };
  const isSpecial = (card) => card[0] === 'k' || card[0] === 'n';
  const glyph = (suit) => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">${GLYPHS[suit]}</svg>`;
  const suitOf = (card) => card[0];
  const rankOf = (card) => Number(card.slice(1));
  const cardLabel = (card) => (isSpecial(card) ? SUIT_NAMES[suitOf(card)] : `${SUIT_NAMES[suitOf(card)]} ${rankOf(card)}`);

  /** Eine Karte; mit `attrs` als antippbarer Knopf (Hand), sonst als Bild. */
  function cardHtml(card, { tag = 'span', cls = '', attrs = '' } = {}) {
    const suit = suitOf(card);
    if (isSpecial(card)) {
      return `<${tag} class="st-card st-special s-${suit} ${cls}" ${attrs} aria-label="${cardLabel(card)}">
        <svg class="st-full" viewBox="0 0 100 140" aria-hidden="true">${SPECIAL_ART[suit]}</svg></${tag}>`;
    }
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
  /** Stich (seq), der schon abgeräumt ist bzw. gerade wegfliegt oder darauf wartet. */
  let clearedSeq = null;
  let flyingSeq = null;
  let pendingSeq = null;
  let clearTimer = 0;
  /** Runde, deren Austeilen schon gezeigt wurde, und wann das Austeilen begann. */
  let dealtKey = null;
  let dealAt = 0;
  /** So lange bleibt ein fertiger Stich liegen, bevor er zur Person fliegt, die ihn gewonnen hat. */
  const CLEAR_AFTER = 1100;
  const FLY_MS = 380;
  const DEAL_STEP = 55;
  const DEAL_MS = 340;

  /** Setzt das HTML nur, wenn sich etwas geändert hat – sonst würden laufende Animationen neu starten. */
  function setHtml(el, html, key = html) {
    if (el.stKey === key) return false;
    el.stKey = key;
    el.innerHTML = html;
    return true;
  }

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
      const target = event.target.closest('[data-bid], [data-card], [data-next], [data-suit]');
      if (!target || target.disabled) return;
      if (target.dataset.suit) send('trump', { suit: target.dataset.suit });
      else if (target.dataset.bid !== undefined) send('bid', { value: Number(target.dataset.bid) });
      else if (target.dataset.card) send('play', { card: target.dataset.card });
      else if (target.dataset.next !== undefined) send('next', { seatId: mine()[0]?.id });
    });
  }

  // ---- Zeichnen --------------------------------------------------------------------------------

  function renderInfo() {
    // Alles, was fürs Trumpf-Bestimmen aufgedeckt wurde, bleibt sichtbar – auch ein Komet
    const shown = game.turned.map((card) => cardHtml(card, { cls: 'mini' })).join('');
    const suit = game.trumpSuit;
    let trump;
    if (game.trump) trump = `<span class="st-trump s-${suit}">Trumpf ${shown}<b>${SUIT_NAMES[suit]}</b></span>`;
    else if (suit) trump = `<span class="st-trump chosen s-${suit}">Trumpf ${shown}<i class="st-suit s-${suit}">${glyph(suit)}</i><b>${SUIT_NAMES[suit]}</b></span>`;
    else if (game.stage === 'trump') trump = `<span class="st-trump none">${shown}Trumpf wird gewählt</span>`;
    else trump = `<span class="st-trump none">${shown}${shown ? 'Ohne Trumpf' : 'Ohne Trumpf · Stapel leer'}</span>`;
    const html = `
      <span class="st-round">Runde <b>${game.round}</b> von ${game.rounds} · ${game.cards} ${game.cards === 1 ? 'Karte' : 'Karten'}</span>${trump}`;
    // Neue Runde: Die Trumpfkarte wird aufgedeckt, sobald die Hand ausgeteilt ist
    const el = $('st-info');
    if (setHtml(el, html) && Date.now() - dealAt < 200) {
      el.querySelectorAll('.st-trump .st-card').forEach((card, i) => {
        card.classList.add('turn');
        card.style.animationDelay = `${game.cards * DEAL_STEP + 120 + i * 160}ms`;
      });
    }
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
    const last = game.lastTrick;
    // Wird neu ausgespielt, ist der alte Stich weg – auch wenn er noch nicht abgeräumt war
    if (last && game.trick.length > 0 && clearedSeq !== last.seq) settle(last.seq);
    // Liegt gerade nichts, bleibt der letzte Stich kurz sichtbar und fliegt dann zur Person, die ihn gewonnen hat
    const done = game.trick.length === 0 && last && clearedSeq !== last.seq;
    $('st-status').innerHTML = status(game.trick.length === 0 && last);
    if (done && flyingSeq === last.seq) return;
    const plays = done ? last.plays : game.trick;
    const fresh = plays.length > shownTrick ? plays.length - 1 : -1;
    shownTrick = plays.length;
    const html = (mark) => plays.map((play, i) => `
      <div class="st-play ${done && play.seatId === last.winnerSeatId ? 'won' : ''} ${i === mark ? 'new' : ''}" style="--c:${app.seatColor(play.seatId)}">
        ${cardHtml(play.card)}
        <span class="st-who">${app.esc(app.seatName(play.seatId))}</span>
      </div>`).join('') || '<span class="st-empty"></span>';
    setHtml($('st-trick'), html(fresh), html(-1));
    if (done && pendingSeq !== last.seq) {
      pendingSeq = last.seq;
      clearTimeout(clearTimer);
      clearTimer = setTimeout(() => sweep(last.seq, last.winnerSeatId), CLEAR_AFTER);
    }
  }

  /** Der Stich ist erledigt: nichts mehr abzuräumen. */
  function settle(seq) {
    clearTimeout(clearTimer);
    clearedSeq = seq;
    flyingSeq = null;
    pendingSeq = null;
  }

  /** Räumt den Stich ab: Die Karten fliegen zur Person, die ihn gewonnen hat – danach ist der Tisch frei. */
  function sweep(seq, winnerSeatId) {
    if (!game || game.lastTrick?.seq !== seq || clearedSeq === seq) return;
    const target = root.querySelector(`.st-player[data-seat="${winnerSeatId}"]`);
    const to = target?.getBoundingClientRect();
    flyingSeq = seq;
    $('st-trick').querySelectorAll('.st-play').forEach((el, i) => {
      const from = el.getBoundingClientRect();
      if (to) {
        el.style.setProperty('--dx', `${to.left + to.width / 2 - (from.left + from.width / 2)}px`);
        el.style.setProperty('--dy', `${to.top + to.height / 2 - (from.top + from.height / 2)}px`);
      }
      el.style.animationDelay = `${i * 30}ms`;
      el.classList.add('out');
    });
    clearTimer = setTimeout(() => {
      settle(seq);
      const chip = root.querySelector(`.st-player[data-seat="${winnerSeatId}"]`);
      chip?.classList.add('took');
      if (game) renderTable();
    }, FLY_MS + 90);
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
    if (game.stage === 'trump') {
      return yours ? 'Ein Komet liegt als Trumpfkarte – du gibst und wählst den Trumpf.' : `Ein Komet liegt als Trumpfkarte – ${name(turn)} wählt den Trumpf …`;
    }
    if (game.stage === 'bid') return yours ? 'Du sagst an: Wie viele Stiche machst du?' : `${name(turn)} sagt an …`;
    if (yours) return `${took}Du bist dran – ${game.trick.length ? 'leg eine Karte' : 'spiel aus'}.`;
    return `${took}${name(turn)} ${game.trick.length ? 'ist dran' : 'spielt aus'} …`;
  }

  function renderAction() {
    const el = $('st-action');
    if (game.phase === 'finished') {
      setHtml(el, roundTable(game.history.at(-1)));
      return;
    }
    if (game.stage === 'scored') {
      const own = mine().length > 0;
      setHtml(el, `${roundTable(game.history.at(-1))}
        ${own ? '<button class="btn primary big" id="st-next" data-next type="button">Nächste Runde</button>' : '<p class="st-wait">Gleich geht es weiter …</p>'}`);
      return;
    }
    if (game.stage === 'trump' && app.canAct()) {
      setHtml(el, `
        <div class="st-bid" id="st-suits">
          <div class="st-bidrow">${['a', 'b', 'c', 'd'].map((suit) => `
            <button class="st-suitbtn s-${suit}" data-suit="${suit}" type="button">${glyph(suit)}<span>${SUIT_NAMES[suit]}</span></button>`).join('')}</div>
          <small>Welche Farbe soll in dieser Runde Trumpf sein?</small>
        </div>`);
      return;
    }
    if (game.stage === 'bid' && app.canAct()) {
      const said = Object.values(game.bids).filter((b) => b !== null);
      const sum = said.reduce((a, b) => a + b, 0);
      const allowed = new Set(game.bidOptions);
      const blocked = game.bidOptions.length <= game.cards;
      const buttons = Array.from({ length: game.cards + 1 }, (_, n) => `<button class="st-bidbtn" data-bid="${n}" type="button" ${allowed.has(n) ? '' : 'disabled'}>${n}</button>`).join('');
      const rule = !blocked ? ''
        : game.bidRule === 1 ? `<small class="st-rule" id="st-rule">Die Ansagen dürfen nicht aufgehen – ${game.cards - sum} geht für dich nicht.</small>`
          : `<small class="st-rule" id="st-rule">Die Ansagen müssen aufgehen – für dich bleibt ${game.bidOptions[0]}.</small>`;
      setHtml(el, `
        <div class="st-bid" id="st-bid">
          <div class="st-bidrow">${buttons}</div>
          <small>${said.length ? `Bisher angesagt: ${sum} von ${game.cards} ${game.cards === 1 ? 'Stich' : 'Stichen'}` : 'Du sagst als Erste/r an.'}</small>
          ${rule}
        </div>`);
      return;
    }
    setHtml(el, '');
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
      <thead><tr><th>Runde ${result.round}</th><th>Stiche</th><th>Punkte</th><th>Gesamt</th></tr></thead>
      <tbody>${rows}</tbody></table>`;
  }

  function renderHand() {
    const me = mySeat();
    const cards = me ? game.hands[me.id]?.cards : null;
    const el = $('st-hand');
    if (!cards) {
      setHtml(el, '');
      return;
    }
    const myTurn = game.stage === 'play' && game.currentSeatId === me.id && app.canAct();
    const allowed = new Set(game.playable);
    el.classList.toggle('turn', myTurn);
    // Frisch ausgeteilt: Die Karten fliegen nacheinander in die Hand (auch wenn zwischendurch neu gezeichnet wird)
    const since = Date.now() - dealAt;
    const dealing = since < cards.length * DEAL_STEP + DEAL_MS;
    const html = (deal) => cards.map((card, i) => {
      const ok = myTurn && allowed.has(card);
      const cls = `${ok ? 'ok' : myTurn ? 'no' : ''} ${deal ? 'deal' : ''}`;
      const delay = deal ? `style="animation-delay:${i * DEAL_STEP - since}ms"` : '';
      return cardHtml(card, { tag: 'button', cls, attrs: `type="button" data-card="${card}" ${delay} ${ok ? '' : 'disabled'}` });
    }).join('') || (game.stage === 'scored' || game.phase === 'finished' ? '' : '<span class="st-nohand">Keine Karten mehr</span>');
    setHtml(el, html(dealing), html(false));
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
    art: `<span class="st-art">${cardHtml('b7')}${cardHtml('k1')}${cardHtml('c4')}</span>`,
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
        // Neue Partie am offenen Tisch (nicht: Seite frisch geladen) – dann wird sichtbar ausgeteilt
        const fresh = match !== null || game.round <= 1 && game.stage !== 'scored' && Object.values(game.bids).every((b) => b === null) && !game.lastTrick;
        match = game.match;
        lastSeq = game.lastTrick?.seq ?? null;
        shownTrick = 0;
        finishAt = 0;
        // Was beim Öffnen schon lag, wird nicht noch einmal abgeräumt oder ausgeteilt
        settle(game.trick.length === 0 ? lastSeq : null);
        dealtKey = fresh ? null : `${game.match}:${game.round}`;
      }
      const dealKey = `${game.match}:${game.round}`;
      if (dealKey !== dealtKey) {
        dealtKey = dealKey;
        if (game.phase === 'playing' && game.stage !== 'scored') dealAt = Date.now();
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
      clearTimeout(clearTimer);
      clearedSeq = flyingSeq = pendingSeq = dealtKey = null;
      dealAt = 0;
    },
  });
})();
