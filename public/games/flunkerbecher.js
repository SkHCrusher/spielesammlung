/* global Sammlung */
// Spielmodul „Flunkerbecher“: zeigt die Becher am Tisch, die eigenen Würfel, die Ansagen und – nach dem
// Anzweifeln – alle aufgedeckten Würfel. Schickt nur „ansagen“, „anzweifeln“ und „herauslegen“ an den Server; Würfel,
// Regeln und Computer laufen dort, und dieses Gerät bekommt nur die eigenen Würfel.

(() => {
  const RULES = `
    <ul>
      <li><b>Verdeckt würfeln:</b> Alle würfeln unter ihrem Becher. Du siehst nur deine eigenen Würfel.</li>
      <li><b>Ansagen:</b> Wer dran ist, sagt an, wie viele Würfel <i>am ganzen Tisch</i> mindestens eine Augenzahl zeigen – zum Beispiel „vier Fünfen“.
        Ob das stimmt, weiß niemand genau: Flunkern ist erlaubt.</li>
      <li><b>Leiste:</b> Die Ansagen wandern über die Leiste. Jede Ansage muss höher sein als die vorige: ein Feld weiter –
        oder dasselbe Zahlenfeld mit höherer Augenzahl. Tippe ein Feld an und wähle die Augenzahl.
        Die Leiste reicht bis 20, lässt sich zur Seite schieben und läuft mit der Ansage mit.</li>
      <li><b>Anzweifeln:</b> Statt zu überbieten, zweifelst du die letzte Ansage an. Dann decken alle auf.
        Stimmt die Ansage (oder liegen sogar mehr), gibst <i>du</i> einen Würfel ab – sonst die Person, die angesagt hat.</li>
      <li><b>Herauslegen:</b> Bevor du überbietest, darfst du eigene Würfel antippen und offen herauslegen – den Rest würfelst du neu.
        Die herausgelegten sehen alle, und sie zählen bis zum Aufdecken weiter mit. Mindestens ein Würfel bleibt unter dem Becher.
        Danach musst du überbieten; anzweifeln geht in diesem Zug nicht mehr (in der Lobby abschaltbar).</li>
      <li><b>Joker:</b> Einsen zählen für jede Augenzahl mit (in der Lobby abschaltbar). Zwischen den Zahlenfeldern liegen Joker-Felder:
        Dort sagst du an, wie viele <i>Einsen</i> es mindestens sind – dann zählen nur die Einsen. Ein Joker-Feld ist so viel wert wie
        doppelt so viele Zahlen: „zwei Joker“ überbietet „vier Sechsen“, danach geht es mit „fünf“ weiter.</li>
      <li><b>Nächste Runde:</b> Alle würfeln neu; wer den Würfel abgegeben hat, beginnt.</li>
      <li><b>Ende:</b> Wer keinen Würfel mehr hat, scheidet aus. Der letzte Becher gewinnt.</li>
    </ul>`;

  const TEMPLATE = `
    <div class="fb-layout" id="fb-layout">
      <div class="fold-a">
        <div class="fb-table" id="fb-table"></div>
      </div>
      <div class="fold-b">
        <div class="fb-board" id="fb-board" role="group" aria-label="Ansage-Leiste"></div>
        <div class="fb-panel" id="fb-panel"></div>
      </div>
      <div class="sync-veil" role="status">Verbinde …</div>
    </div>`;

  const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
  const NAMES = ['', 'Einsen', 'Zweien', 'Dreien', 'Vieren', 'Fünfen', 'Sechsen'];
  const ONE = ['', 'Eins', 'Zwei', 'Drei', 'Vier', 'Fünf', 'Sechs'];
  /** Wie lange das Aufdecken stehen bleibt, bevor die neue Runde zu sehen ist. */
  const REVEAL_MS = 5000;
  /** Die Leiste hat Zahlenfelder bis 20 (und Joker-Felder bis 10). */
  const TRACK = 20;

  let app = null;
  let root = null;
  let game = null;
  let match = null;
  /** Auswahl für die eigene Ansage. */
  let pick = { count: 1, face: 2 };
  let turnKey = '';
  /** Eigene Würfel (Stellen im Becher), die herausgelegt werden sollen. */
  let chosen = new Set();
  let outKey = '';
  let boardKey = '';
  /** Wohin die Leiste gerade gleitet. */
  let goal = null;
  let busy = false;
  /** Das Aufdecken, das gerade gezeigt wird (seq) – und bis wann. */
  let showing = 0;
  let seen = 0;
  let timer = null;
  let finishAt = 0;

  const $ = (id) => root.querySelector(`#${id}`);
  const esc = (text) => app.esc(text);
  const name = (seatId) => `<b>${esc(app.seatName(seatId))}</b>`;
  const me = () => game.seats.find((s) => !s.bot && s.ownerId === app.clientId)?.id ?? null;
  const total = () => Object.values(game.counts).reduce((a, b) => a + b, 0);

  const die = (value, cls = '') => `<span class="fb-die ${cls}" data-value="${value}" role="img" aria-label="${value ? ONE[value] : 'verdeckter Würfel'}">${
    value ? PIPS[value].map((at) => `<i style="grid-area:${Math.floor(at / 3) + 1}/${(at % 3) + 1}"></i>`).join('') : '<b>?</b>'}</span>`;
  const bidText = (bid) => `<span class="fb-bid"><b>${bid.count}</b> × ${die(bid.face, 'sm')}</span>`;
  const isJoker = (bid) => game.jokers && bid.face === 1;
  const bidWords = (bid) => `${bid.count} × ${isJoker(bid) ? 'Joker' : bid.count === 1 ? ONE[bid.face] : NAMES[bid.face]}`;
  /** Augenzahlen für die Zahlenfelder (mit Jokern ohne die Eins). */
  const numberFaces = () => Object.keys(game.lowest).map(Number).filter((face) => !(game.jokers && face === 1));
  /** Kleinste Anzahl, die auf einem Zahlenfeld noch geht – und auf einem Joker-Feld. */
  const lowNumber = () => Math.min(...numberFaces().map((face) => game.lowest[face]), Infinity);
  const lowJoker = () => (game.jokers ? game.lowest[1] ?? Infinity : Infinity);

  /** Darf die Person am Zug jetzt herauslegen? Mindestens ein Würfel muss im Becher bleiben. */
  const canSetOut = () => game.phase === 'playing' && !showing && app.canAct() && game.setOut && !game.rolled
    && Object.keys(game.lowest).length > 0 && (game.dice[game.currentSeatId]?.length ?? 0) >= 2;

  /** Die Leiste: Zahlenfelder, nach je zweien ein Joker-Feld. Die letzte Ansage liegt als Würfel auf ihrem Feld. */
  function renderBoard() {
    const board = $('fb-board');
    if (game.phase !== 'playing' || showing) {
      board.innerHTML = '';
      return;
    }
    const last = game.bids.at(-1) ?? null;
    const mine = app.canAct();
    const fields = [];
    for (let count = 1; count <= TRACK; count++) {
      fields.push({ joker: false, count });
      if (game.jokers && count % 2 === 0) fields.push({ joker: true, count: count / 2 });
    }
    board.innerHTML = fields.map(({ joker, count }) => {
      const open = count >= (joker ? lowJoker() : lowNumber());
      const now = last && isJoker(last) === joker && last.count === count;
      const sel = mine && open && pick.count === count && isJoker(pick) === joker;
      const label = joker ? `${count} Joker` : `${count} Würfel`;
      return `<button type="button" class="fb-field ${joker ? 'jok' : 'num'} ${open ? '' : 'past'} ${now ? 'now' : ''} ${sel ? 'sel' : ''}" data-field="${joker ? 'j' : 'n'}${count}"
        ${mine && open ? '' : 'disabled'} aria-pressed="${sel}" aria-label="${label}${now ? ' – aktuelle Ansage' : ''}" ${now ? `style="--c:${app.seatColor(last.seatId)}"` : ''}>
        <span class="fb-num">${count}</span>${joker ? '<span class="fb-star" aria-hidden="true"></span>' : ''}${now ? die(last.face, 'sm mark') : ''}</button>`;
    }).join('');
    // Mitlaufen: Nach jeder neuen Ansage rückt ihr Feld nach vorn (das Feld davor bleibt zu sehen) (wer selbst scrollt, wird nicht gestört)
    const key = `${game.match}:${game.round}:${game.bids.length}`;
    if (key !== boardKey) {
      const smooth = boardKey !== '';
      boardKey = key;
      const at = board.querySelector('.fb-field.now') ?? board.firstElementChild;
      goal = at ? { left: Math.max(0, at.offsetLeft - board.offsetLeft - 62), smooth, until: Date.now() + 800 } : null;
    }
    // Neu gezeichnet wird öfter als einmal je Ansage – das würde ein laufendes Gleiten abbrechen, also noch einmal anstoßen
    if (goal && Date.now() < goal.until) board.scrollTo({ left: goal.left, behavior: goal.smooth ? 'smooth' : 'auto' });
  }

  /** Der Tisch: ein Becher je Person – verdeckt oder, beim Aufdecken, mit allen Würfeln. */
  function renderTable() {
    const reveal = showing ? game.reveal : null;
    const last = game.bids.at(-1) ?? null;
    const mine = me();
    $('fb-table').innerHTML = game.seats.map((seat) => {
      const gone = reveal ? reveal.dice[seat.id].length === 0 : game.counts[seat.id] === 0;
      const on = !reveal && game.phase === 'playing' && seat.id === game.currentSeatId;
      const own = !reveal ? game.dice[seat.id] : null;
      const lying = game.open[seat.id] ?? [];
      const choose = own && seat.id === game.currentSeatId && canSetOut();
      let dice;
      if (reveal) dice = reveal.dice[seat.id].map((d) => die(d, d === reveal.bid.face || (game.jokers && d === 1) ? 'hit' : 'miss')).join('');
      else {
        // Erst die offen herausgelegten, dann der Becher: eigene Würfel sichtbar (am Zug antippbar), fremde verdeckt
        const open = lying.length ? `<span class="fb-open" aria-label="herausgelegt">${lying.map((d) => die(d, 'lying')).join('')}</span>` : '';
        let cup;
        if (choose) cup = own.map((d, i) => `<button type="button" class="fb-pick ${chosen.has(i) ? 'on' : ''}" data-own="${i}" aria-pressed="${chosen.has(i)}" aria-label="${ONE[d]} herauslegen">${die(d)}</button>`).join('');
        else if (own) cup = own.map((d) => die(d)).join('');
        else cup = Array.from({ length: game.counts[seat.id] - lying.length }, () => die(0, 'hidden')).join('');
        dice = open + cup;
      }
      const bubble = reveal
        ? (seat.id === reveal.bid.seatId ? `<span class="fb-bubble">${bidText(reveal.bid)}</span>` : seat.id === reveal.challengerId ? '<span class="fb-bubble doubt">Geflunkert!</span>' : '')
        : (last && last.seatId === seat.id ? `<span class="fb-bubble">${bidText(last)}</span>` : '');
      const tag = reveal && seat.id === reveal.loserId ? `<span class="fb-loss">${reveal.out ? 'raus!' : '−1 Würfel'}</span>` : '';
      return `<div class="fb-player ${on ? 'on' : ''} ${gone ? 'out' : ''} ${seat.id === mine ? 'me' : ''} ${reveal && seat.id === reveal.loserId ? 'loser' : ''}" data-seat="${seat.id}" style="--c:${app.seatColor(seat.id)}">
        <div class="fb-head">${app.avatar(seat, 'sm')}<span class="fb-name">${esc(seat.name)}</span>${bubble}${tag}</div>
        <div class="fb-dice">${gone && !reveal ? '<span class="fb-gone">ausgeschieden</span>' : dice}</div>
      </div>`;
    }).join('');
  }

  function renderPanel() {
    const panel = $('fb-panel');
    const mine = me();
    if (showing && game.reveal) {
      const r = game.reveal;
      const right = r.actual >= r.bid.count;
      const loser = r.loserId === mine ? 'Du gibst' : `${name(r.loserId)} gibt`;
      panel.innerHTML = `<p class="fb-status" id="fb-reveal">${r.challengerId === mine ? '<b>Du</b> zweifelst' : `${name(r.challengerId)} zweifelt`} an: ${bidText(r.bid)}
          von ${r.bid.seatId === mine ? '<b>dir</b>' : name(r.bid.seatId)}.<br>
          Am Tisch liegen <b class="${right ? 'good' : 'bad'}">${r.actual}</b>${!game.jokers ? '' : r.bid.face === 1 ? ' Joker' : ' (Einsen zählen mit)'} – die Ansage ${right ? '<b class="good">stimmt</b>' : 'war <b class="bad">geflunkert</b>'}.
          ${loser} einen Würfel ab${r.out ? (r.loserId === mine ? ' und bist raus' : ' und ist raus') : ''}.</p>
        <div class="fb-actions"><button type="button" class="btn primary" id="fb-next">${game.phase === 'finished' ? 'Zur Siegerehrung' : 'Nächste Runde'}</button></div>`;
      return;
    }
    if (game.phase === 'finished') {
      const winner = game.ranking[0];
      panel.innerHTML = `<p class="fb-status">${winner?.seatId === mine ? '<b>Du</b> hast' : `${name(winner?.seatId)} hat`} den letzten Becher – gewonnen!</p>`;
      return;
    }
    const last = game.bids.at(-1) ?? null;
    const round = `<span class="fb-round">Runde ${game.round} · ${total()} Würfel am Tisch${game.jokers ? ' · Einsen sind Joker' : ''}</span>`;
    const said = last ? `Ansage: ${bidText(last)} von ${last.seatId === mine ? '<b>dir</b>' : name(last.seatId)}.` : 'Noch keine Ansage.';
    if (!app.canAct()) {
      panel.innerHTML = `${round}<p class="fb-status">${said}<br>${name(game.currentSeatId)} ${game.rolled ? 'hat herausgelegt und neu gewürfelt' : 'ist dran'} …${mine && game.counts[mine] === 0 ? '<br>Du bist ausgeschieden und schaust zu.' : ''}</p>`;
      return;
    }
    const faces = numberFaces();
    const any = Object.keys(game.lowest).length > 0;
    // Neuer Zug: mit der kleinsten erlaubten Ansage anfangen (die zuletzt gewählte Augenzahl bleibt, wenn sie geht)
    const key = `${game.match}:${game.round}:${game.bids.length}`;
    if (key !== turnKey) {
      turnKey = key;
      const face = faces.includes(pick.face) ? pick.face : faces[0] ?? 1;
      pick = { face, count: game.lowest[face] ?? 0 };
    }
    const joker = isJoker(pick);
    const setOut = canSetOut();
    const cup = game.dice[game.currentSeatId]?.length ?? 0;
    const lead = game.rolled ? `${said} Du hast neu gewürfelt – jetzt musst du <b>überbieten</b>.`
      : last ? `${said} <b>Überbiete</b> – oder zweifle an.` : '<b>Du beginnst:</b> Tippe ein Feld auf der Leiste an und wähle die Augenzahl.';
    panel.innerHTML = `${round}
      <p class="fb-status">${lead}</p>
      ${!setOut ? '' : chosen.size === 0 ? '<p class="fb-hint" id="fb-hint">Tipp: Tippe eigene Würfel an, um sie herauszulegen und den Rest neu zu würfeln.</p>'
        : `<div class="fb-setout"><button type="button" class="btn" id="fb-reroll" ${chosen.size < cup && !busy ? '' : 'disabled'}>${
          chosen.size < cup ? `${chosen.size} herauslegen, ${cup - chosen.size} neu würfeln` : 'Ein Würfel muss im Becher bleiben'}</button></div>`}
      ${any ? `<div class="fb-picker">
        <output id="fb-count" aria-label="Anzahl">${pick.count}</output><span class="fb-times">×</span>
        ${joker ? `<span class="fb-jokerpick">${die(1)} Joker</span>` : `<div class="fb-faces">${faces.map((face) => `<button type="button" class="fb-face ${face === pick.face ? 'on' : ''}" data-face="${face}"
          ${game.lowest[face] > pick.count ? 'disabled' : ''} aria-pressed="${face === pick.face}" aria-label="${NAMES[face]}">${die(face)}</button>`).join('')}</div>`}
      </div>` : '<p class="fb-status">Höher geht es nicht mehr – du kannst nur noch anzweifeln.</p>'}
      <div class="fb-actions">
        <button type="button" class="btn danger" id="fb-doubt" ${last && !busy && !game.rolled ? '' : 'disabled'}>Geflunkert!</button>
        <button type="button" class="btn primary" id="fb-bid" ${any && !busy ? '' : 'disabled'}>Ansagen: ${any ? bidWords(pick) : '–'}</button>
      </div>`;
  }

  function draw() {
    $('fb-layout').classList.toggle('revealing', !!showing);
    // Neuer Zug oder neu gewürfelt: Die Auswahl zum Herauslegen gilt nicht mehr
    const key = `${game.match}:${game.round}:${game.bids.length}:${game.currentSeatId}:${game.rolled}`;
    if (key !== outKey) {
      outKey = key;
      chosen = new Set();
    }
    renderTable();
    renderPanel();
    renderBoard();
  }

  /** Aufdecken beenden: die neue Runde (oder das Ergebnis) zeigen. */
  function closeReveal() {
    if (!showing) return;
    clearTimeout(timer);
    showing = 0;
    finishAt = 0;
    if (game.phase === 'finished') app.finishReady();
    if (root.isConnected) draw();
  }

  async function send(type, payload = {}) {
    if (busy) return;
    busy = true;
    await app.move(type, payload);
    busy = false;
    if (game && root.isConnected) draw();
  }

  function bind(el) {
    el.addEventListener('click', (event) => {
      if (event.target.closest('#fb-next')) return closeReveal();
      const field = event.target.closest('[data-field]');
      if (field && !field.disabled) {
        const count = Number(field.dataset.field.slice(1));
        if (field.dataset.field[0] === 'j') pick = { face: 1, count };
        else {
          // Die gewählte Augenzahl bleibt, wenn sie auf diesem Feld noch geht – sonst die kleinste, die geht
          const ok = numberFaces().filter((face) => game.lowest[face] <= count);
          pick = { face: ok.includes(pick.face) ? pick.face : ok[0], count };
        }
        renderPanel();
        return renderBoard();
      }
      const face = event.target.closest('[data-face]');
      if (face && !face.disabled) {
        pick = { face: Number(face.dataset.face), count: pick.count };
        renderPanel();
        return renderBoard();
      }
      const own = event.target.closest('[data-own]');
      if (own) {
        const at = Number(own.dataset.own);
        if (chosen.has(at)) chosen.delete(at);
        else chosen.add(at);
        return draw();
      }
      if (event.target.closest('#fb-reroll:not(:disabled)')) {
        const cup = game.dice[game.currentSeatId] ?? [];
        return void send('reroll', { out: [...chosen].map((at) => cup[at]) });
      }
      if (event.target.closest('#fb-bid:not(:disabled)')) return void send('bid', { ...pick });
      if (event.target.closest('#fb-doubt:not(:disabled)')) return void send('doubt');
    });
  }

  Sammlung.registerGame({
    id: 'flunkerbecher',
    title: 'Flunkerbecher',
    // Titelbild: der Becher wird gelüftet, zwei Würfel lugen hervor (eine Fünf und ein Joker), daneben eine Sprechblase „?!“
    art: `<span class="fb-art">
      <svg aria-hidden="true" viewBox="0 0 96 72">
      <defs>
      <radialGradient id="fb-ga" cx="50%" cy="35%" r="75%"><stop offset="0" stop-color="#8a2f4a"/><stop offset="1" stop-color="#2a0d18"/></radialGradient>
      <linearGradient id="fb-la" x1="0" x2="1"><stop offset="0" stop-color="#8f5a22"/><stop offset=".45" stop-color="#e0a45a"/><stop offset="1" stop-color="#7a4a1c"/></linearGradient>
      </defs>
      <rect width="96" height="72" fill="url(#fb-ga)"/>
      <ellipse cx="48" cy="64" rx="44" ry="7" fill="#1a060d" opacity=".7"/>
      <g transform="rotate(-16 44 34)">
      <path d="M26 16h36l7 40H19z" fill="url(#fb-la)" stroke="#4a2a0c" stroke-width="2" stroke-linejoin="round"/>
      <path d="M25 23h38M23 34h42M21 45h46" stroke="#4a2a0c" stroke-width="1.6" opacity=".55"/>
      <rect x="23" y="11" width="42" height="8" rx="4" fill="#f0bd72" stroke="#4a2a0c" stroke-width="2"/>
      </g>
      <g transform="translate(56 44) rotate(10)"><rect width="19" height="19" rx="4.5" fill="#fff8e8" stroke="#2a0d18" stroke-width="1.5"/>
      <g fill="#2a0d18"><circle cx="5.5" cy="5.5" r="1.8"/><circle cx="13.5" cy="5.5" r="1.8"/><circle cx="9.5" cy="9.5" r="1.8"/><circle cx="5.5" cy="13.5" r="1.8"/><circle cx="13.5" cy="13.5" r="1.8"/></g></g>
      <g transform="translate(74 50) rotate(-14)"><rect width="15" height="15" rx="3.5" fill="#fff8e8" stroke="#2a0d18" stroke-width="1.5"/><circle cx="7.5" cy="7.5" r="2.4" fill="#c8283c"/></g>
      <g transform="translate(62 6)"><path d="M0 7a7 7 0 0 1 7-7h16a7 7 0 0 1 7 7v8a7 7 0 0 1-7 7h-9l-7 7v-7a7 7 0 0 1-7-7z" fill="#ffc857" stroke="#2a0d18" stroke-width="1.5"/>
      <text x="15" y="17" text-anchor="middle" font-size="15" font-weight="800" fill="#2a0d18" font-family="sans-serif">?!</text></g>
      </svg></span>`,
    rules: RULES,
    unit: '',
    modeTexts: {
      solo: {
        text: 'Du gegen Computer – sie rechnen mit, aber flunkern können sie auch.',
        lobbyLead: 'Gespielt wird zu zweit bis sechst. Wie viele Computer sollen mitwürfeln?',
      },
      online: {
        text: 'Jede Person am eigenen Handy – nur du siehst deine Würfel.',
        lobbyLead: 'Schick den Link oder den Code an deine Freunde. Gespielt wird zu zweit bis sechst – Computer füllen auf.',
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
      const seq = game.reveal?.seq ?? 0;
      if (game.match !== match) {
        match = game.match;
        turnKey = '';
        boardKey = '';
        // Beim Dazukommen oder Neuladen nichts nachspielen, was schon vorbei ist
        seen = seq;
        showing = 0;
        finishAt = 0;
        clearTimeout(timer);
      }
      if (seq > seen) {
        seen = seq;
        showing = seq;
        clearTimeout(timer);
        timer = setTimeout(closeReveal, REVEAL_MS);
        if (game.phase === 'finished') finishAt = Date.now() + REVEAL_MS;
      }
      draw();
    },

    holdFinish: () => Date.now() < finishAt,

    formatTotal: (total) => (total > 0 ? `${total} 🎲` : '–'),
    rankingDetail(seatId, state) {
      const g = state.game;
      const at = g.out.indexOf(seatId);
      if (at < 0) return g.ranking[0]?.seatId === seatId ? 'letzter Becher' : 'noch im Spiel';
      return `als ${at + 1}. ausgeschieden`;
    },

    reset() {
      clearTimeout(timer);
      match = null;
      game = null;
      busy = false;
      showing = 0;
      seen = 0;
      finishAt = 0;
      turnKey = '';
      outKey = '';
      chosen = new Set();
    },
  });
})();
