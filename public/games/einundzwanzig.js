/* global Sammlung */
// Spielmodul „Einundzwanzig“: zeichnet den Tisch (Geber, Plätze, Karten) und schickt Züge.
// Regeln, Mischen und Geber rechnet der Server; Lobby, Räume und Ergebnis kommen aus app.js.

(() => {
  const RULES = `
    <ul>
      <li><b>Ziel:</b> Mit deinen Karten näher an <b>21</b> kommen als der Geber – ohne darüber zu gehen.</li>
      <li><b>Kartenwerte:</b> 2–10 zählen ihre Zahl, Bube, Dame und König zählen 10, das Ass 1 oder 11 (was besser passt).</li>
      <li><b>Einsatz:</b> Jede Runde setzen alle gleichzeitig (mindestens 3 €, in ganzen Euro). Alle starten mit 75 €.</li>
      <li>Du bekommst zwei Karten, der Geber eine offene und eine verdeckte. Dann bist du reihum dran:</li>
    </ul>
    <dl class="rules-table">
      <dt>Karte</dt><dd>Noch eine Karte nehmen. Über 21 hast du verloren („überkauft“).</dd>
      <dt>Halten</dt><dd>Keine Karte mehr – der Nächste ist dran.</dd>
      <dt>Verdoppeln</dt><dd>Nur mit den ersten zwei Karten: Einsatz verdoppeln, genau eine Karte bekommen.</dd>
      <dt>Aufgeben</dt><dd>Nur als allererste Entscheidung: Die Hand ist vorbei, du bekommst den halben Einsatz zurück.</dd>
      <dt>Teilen</dt><dd>Zwei gleichwertige Karten (z. B. 8 und 8) auf zwei Hände aufteilen, mit gleichem Einsatz für die zweite. Bis zu vier Hände. Geteilte Asse bekommen nur je eine Karte. Eine 21 nach dem Teilen ist kein Blackjack und zahlt 1:1.</dd>
    </dl>
    <ul>
      <li><b>Geber:</b> Deckt zum Schluss auf und zieht, bis er mindestens 17 hat – bei 17 bleibt er immer stehen.</li>
      <li><b>Auszahlung:</b> Gewonnen zahlt 1:1, Gleichstand gibt den Einsatz zurück. <b>Blackjack</b> (Ass + Zehnerkarte als erste zwei Karten) zahlt 3:2. Hat der Geber Blackjack, ist die Runde sofort vorbei.</li>
      <li><b>Versicherung:</b> Zeigt der Geber ein Ass, darfst du dich für den halben Einsatz versichern. Hat er Blackjack, zahlt die Versicherung 2:1 – sonst ist sie weg und die Runde läuft normal weiter.</li>
      <li><b>Seitenwetten:</b> Jede Runde wird zufällig eine angeboten (welche erlaubt sind, stellt die Spielleitung in der Lobby ein). Du kannst beim Setzen zusätzlich darauf wetten – in ganzen Euro, höchstens so viel wie dein Einsatz. Sie zählt unabhängig davon, wie deine Hand ausgeht.</li>
    </ul>
    <dl class="rules-table">
      <dt>Paarwette</dt><dd>Deine ersten zwei Karten haben denselben Rang: gemischtes Paar 6:1, Paar in einer Farbe (beide rot oder beide schwarz) 12:1, zweimal dieselbe Karte 25:1. Wird gleich ausgezahlt.</dd>
      <dt>Dreierwette</dt><dd>Deine ersten zwei Karten und die offene Karte des Gebers: drei in einer Farbe 5:1, Straße 10:1, Drilling 30:1, Straße in einer Farbe 40:1, dreimal dieselbe Karte 100:1. Wird gleich ausgezahlt.</dd>
      <dt>Geber platzt</dt><dd>Der Geber überkauft sich: mit 3 oder 4 Karten 2:1, mit 5 Karten 4:1, mit 6 oder mehr 12:1. Der Geber zieht dafür auch dann, wenn alle anderen schon überkauft sind.</dd>
    </dl>
    <ul>
      <li><b>Offline:</b> Für jemanden, der gerade nicht verbunden ist, kann niemand setzen, versichern oder Karten ziehen – die anderen können die Person nur eine Runde aussetzen lassen und, wenn sie mitten in der Hand fehlt, nach kurzer Wartezeit ihre Hand halten.</li>
      <li><b>Alleine und pleite?</b> Dann holst du dir neue 75 € und spielst am selben Stand weiter – es wird mitgezählt.</li>
      <li><b>Nächste Runde:</b> Karten und Ergebnis bleiben kurz liegen, dann geht es von selbst weiter – oder sofort mit „Nächste Runde“. „Anhalten“ lässt das Ergebnis stehen.</li>
      <li><b>Verlauf:</b> „Verlauf“ beim Geber blendet ein, was er in den letzten Runden hatte.</li>
      <li><b>Spielende:</b> nach der eingestellten Rundenzahl – oder bei „offen“, wenn die Spielleitung beendet. Wer unter 3 € fällt, setzt aus. Wer am meisten Geld hat, gewinnt.</li>
      <li><b>Karten:</b> Gespielt wird mit 6 Decks (312 Karten). Gezogene Karten bleiben draußen, bis weniger als 78 übrig sind – erst dann wird neu gemischt.</li>
      <li><b>Spielstand:</b> Beim Alleinespielen wird zwischen den Runden gespeichert – du kannst später weiterspielen. Eine begonnene Hand zählt dabei als verloren.</li>
      <li><b>★ Tipp:</b> Der Stern zeigt, was die bewährte Grundstrategie in deiner Lage empfiehlt.</li>
    </ul>`;

  const TEMPLATE = `
    <div class="ez-layout">
      <div class="ez-table" id="ez-table">
        <div class="ez-dealer">
          <div class="ez-dealer-head"><span class="ez-dealer-name">Geber</span><span class="ez-value" id="ez-dealer-value"></span>
            <button class="ez-hist-toggle" id="ez-hist-toggle" type="button" aria-expanded="false" aria-controls="ez-history" hidden>Verlauf</button></div>
          <div class="ez-cards" id="ez-dealer-cards"></div>
          <ol class="ez-history" id="ez-history" aria-label="Was der Geber in den letzten Runden hatte" hidden></ol>
        </div>
        <div class="ez-banner" id="ez-banner"></div>
        <div class="ez-spots" id="ez-spots"></div>
      </div>
      <div class="ez-controls" id="ez-controls"></div>
      <p class="ez-foot" id="ez-foot"></p>
      <!-- über dem ganzen Spiel, auch über Bedienleiste und Fußzeile -->
      <div class="sync-veil" role="status">Verbinde …</div>
    </div>`;

  const ACTIONS = [
    { type: 'hit', label: 'Karte' },
    { type: 'stand', label: 'Halten' },
    { type: 'double', label: 'Verdoppeln' },
    { type: 'split', label: 'Teilen' },
    { type: 'surrender', label: 'Aufgeben' },
  ];
  const ACTION_TEXT = { double: 'verdoppelt', split: 'teilt', surrender: 'gibt auf', sitout: 'setzt diese Runde aus' };
  const CHIPS = [1, 2, 5, 10];
  const SIDE_HINTS = {
    pair: 'Deine zwei Karten sind ein Paar · bis 25:1',
    trio: 'Mit der Geberkarte: Farbe, Straße, Drilling · bis 100:1',
    bust: 'Der Geber überkauft sich · bis 12:1',
  };

  const $ = (id) => document.getElementById(id);
  let app;
  let room;
  let game;
  let seen = new Set(); // bereits gezeigte Karten (für die Austeil-Animation)
  let lastSeq = null;
  let lastActive = null;
  let lastBetting = null;
  let lastStage = null;
  let nextReadyAt = 0; // „Nächste Runde“ ist erst kurz nach dem Ergebnis tippbar (kein Durchtippen)
  let nextTimer = null;
  /** Die nächste Runde beginnt von selbst – wann (performance.now), oder null = angehalten. */
  let autoNextAt = null;
  // Letzte Runde: erst das Ergebnis am Tisch zeigen, dann die Siegerehrung (bis zu diesem Zeitpunkt)
  let finalHoldUntil = null;
  let lastPhase = null;
  let finalTimer = null;
  const AUTO_NEXT_MS = 8000;
  const FINAL_HOLD_MS = 8000;
  let showHistory = false;
  /** Nach einem Zug sind die Zugknöpfe kurz gesperrt – ein Doppeltipp zieht sonst eine Karte zu viel. */
  let moveLockUntil = 0;
  let moveTimer = null;
  /** Seit wann der Platz, der dran ist, offline ist – erst nach einer Weile dürfen andere seine Hand halten. */
  let awayKey = null;
  let awaySince = 0;
  let awayTimer = null;
  const AWAY_MS = 15000;
  const MOVE_LOCK_MS = 700;
  let sending = false; // ein Einsatz ist unterwegs
  let scrollToSpot = null;
  let dropFor = null; // Platz, auf dessen Stapel gerade ein Chip fällt
  const drafts = {}; // Einsatz in Arbeit je Platz
  const lastBets = {}; // zuletzt gesetzter Einsatz je Platz
  let sideDrafts = {}; // Seitenwette in Arbeit je Platz – gilt nur für die laufende Runde
  let sideRound = null;
  const sideToasted = new Set();

  const esc = (s) => app.esc(s);
  const isRed = (card) => card && (card.endsWith('♥') || card.endsWith('♦'));
  /** Betrag in Euro: „75 €“, „4,50 €“. */
  const euro = (n) => `${Number.isInteger(n) ? n : n.toFixed(2).replace('.', ',')} €`;
  /** Einsatz als Chipstapel (größter Chip unten), so wie er auf dem Tisch liegt. */
  const STACK_CHIPS = [10, 5, 2, 1];
  const MAX_STACK = 8;
  function chipStack(amount, { drop = null, small = false } = {}) {
    // Ein Türmchen je Chipwert, nebeneinander – so sieht man, was liegt
    let rest = Math.floor(amount);
    const towers = [];
    for (const v of STACK_CHIPS) {
      const n = Math.floor(rest / v);
      rest -= n * v;
      if (n > 0) towers.push([v, Math.min(n, MAX_STACK)]);
    }
    towers.reverse(); // kleinster Wert unten links, größter obenauf (Wert lesbar)
    return `<span class="ez-stack ${small ? 'small' : ''}" aria-hidden="true">${towers.map(([v, n]) =>
      `<span class="ez-tower" style="--n:${n}">${Array.from({ length: n }, (_, i) =>
        `<i class="ez-mini c${v} ${drop === v && i === n - 1 ? 'drop' : ''}" style="--i:${i}">${i === n - 1 ? v : ''}</i>`).join('')}</span>`).join('')}</span>`;
  }

  /** Guthaben in der Bedienleiste – dort, wo man sein Geld erwartet. */
  const purse = (chips) => `<span class="ez-purse" title="Guthaben"><i class="ez-coin" aria-hidden="true"></i><b>${euro(chips)}</b></span>`;
  const signed = (n) => (n > 0 ? `+${euro(n)}` : n < 0 ? `−${euro(-n)}` : '±0 €');

  /** Darf dieses Gerät für den Platz handeln? (eigener Platz oder Besitzer offline – wie der Server) */
  const mine = (seat) => !!seat && !seat.bot && (seat.ownerId === app.clientId || !seat.ownerConnected);

  /** Gehört der Platz diesem Gerät? Geld setzt nur, wem der Platz gehört – auch wenn jemand offline ist. */
  const own = (seat) => !!seat && !seat.bot && seat.ownerId === app.clientId;
  /** Kartenfarben selbst gezeichnet – Schriftzeichen sehen je nach Gerät sehr unterschiedlich aus. */
  const SUITS = {
    '♥': '<path d="M12 21C5.5 15.5 2 12 2 8.2a5 5 0 0 1 10-1.6A5 5 0 0 1 22 8.2C22 12 18.5 15.5 12 21z"/>',
    '♦': '<path d="M12 2l7.5 10L12 22 4.5 12z"/>',
    '♠': '<path d="M12 2C8.5 6.5 3 9.5 3 14.2a4.4 4.4 0 0 0 7.9 2.7C10.7 19.3 10 20.8 8.4 22h7.2c-1.6-1.2-2.3-2.7-2.5-5.1A4.4 4.4 0 0 0 21 14.2C21 9.5 15.500 6.5 12 2z"/>',
    '♣': '<circle cx="12" cy="6.8" r="4.6"/><circle cx="6.4" cy="14" r="4.6"/><circle cx="17.600" cy="14" r="4.6"/><path d="M12 9.500l2.200 4-1.100 0c.1 3.700.9 6.600 2.500 8.500H8.400c1.600-1.900 2.400-4.800 2.500-8.500l-1.100 0z"/>',
  };
  const suitSvg = (suit, cls) => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${SUITS[suit] ?? ''}</svg>`;

  /** Eine Karte; neue fliegen herein, eine eben aufgedeckte dreht sich um (flipped). */
  function cardHtml(card, key, order, flipped) {
    const fresh = !seen.has(key);
    const anim = !fresh ? '' : flipped ? ' flip' : ` deal" style="--d:${order.n++ * 110}ms`;
    if (!card) return `<span class="ez-card back${anim}" aria-label="verdeckte Karte"></span>`;
    const rank = card.slice(0, -1);
    const suit = card.slice(-1);
    return `<span class="ez-card ${isRed(card) ? 'red' : ''}${anim}" aria-label="${rank} ${suit}">
      <span class="ez-corner">${rank}${suitSvg(suit, 'ez-suit')}</span>${suitSvg(suit, 'ez-pip')}</span>`;
  }

  /** Karten zeichnen und merken, welche neu sind. */
  function cardsHtml(cards, prefix, order, next) {
    return cards.map((card, i) => {
      const key = `${prefix}:${i}:${card ?? 'back'}`;
      next.add(key);
      return cardHtml(card, key, order, !!card && seen.has(`${prefix}:${i}:back`));
    }).join('');
  }

  function resultBadge(hand) {
    if (!hand.result) return '';
    const net = hand.payout - hand.bet;
    const text = hand.result === 'blackjack' ? `Blackjack ${signed(net)}` : hand.result === 'push' ? 'Unentschieden'
      : hand.result === 'surrender' ? `Aufgegeben ${signed(net)}` : signed(net);
    return `<span class="ez-result ${hand.result}">${text}</span>`;
  }

  function valueBadge(hand) {
    if (hand.status === 'blackjack' && !hand.result) return '<span class="ez-value bj">Blackjack!</span>';
    if (hand.status === 'surrender' && !hand.result) return `<span class="ez-value bust">${hand.value} · aufgegeben</span>`;
    if (hand.status === 'bust') return `<span class="ez-value bust">${hand.value} · überkauft</span>`;
    return `<span class="ez-value">${hand.soft && hand.value < 21 ? `${hand.value - 10}/${hand.value}` : hand.value}</span>`;
  }

  // ---- Tisch -------------------------------------------------------------------------------------

  function draw() {
    const next = new Set();
    const order = { n: 0 };

    // Geber
    const d = game.dealer;
    $('ez-dealer-cards').innerHTML = d.cards.length
      ? cardsHtml(d.cards, 'dealer', order, next)
      : '<span class="ez-card ghost"></span><span class="ez-card ghost"></span>';
    $('ez-dealer-value').innerHTML = d.value === null ? ''
      : d.blackjack ? '<b class="bj">Blackjack</b>'
      : d.bust ? `<b class="bust">${d.value} · überkauft</b>`
      : `<b>${d.value}</b>`;

    // Verlauf des Gebers: letzte Runden, neueste rechts – nur wenn eingeblendet
    const history = game.dealerHistory ?? [];
    $('ez-hist-toggle').hidden = history.length === 0;
    $('ez-hist-toggle').setAttribute('aria-expanded', String(showHistory));
    $('ez-history').hidden = !showHistory || history.length === 0;
    $('ez-history').innerHTML = history.slice(-10).map((h) => `<li class="${h.blackjack ? 'bj' : h.bust ? 'bust' : ''}"
      title="Runde ${h.round}: ${h.cards.join(' ')}" aria-label="Runde ${h.round}: ${h.blackjack ? 'Blackjack' : h.bust ? `${h.value}, überkauft` : h.value}">${h.blackjack ? 'BJ' : h.value}</li>`).join('');

    // Mehrere am Tisch: auf dem Handy rücken die Plätze zusammen, damit alle Hände ohne Scrollen zu sehen sind
    document.querySelector('.ez-layout').classList.toggle('many', game.seats.length > 1);
    // Plätze
    $('ez-spots').innerHTML = game.seats.map((seat) => {
      const p = game.players[seat.id];
      const active = game.active?.seatId === seat.id;
      const waiting = game.waitingFor.includes(seat.id);
      let status = '';
      // Beim Setzen liegt der Einsatz als Chipstapel im Setzfeld – live, während getippt wird
      let betspot = '';
      if (game.stage === 'betting' && !p.broke && room.game.phase === 'playing') {
        const amount = p.bet ?? (waiting && bettingSeat()?.id === seat.id ? draftFor(seat.id) : 0);
        // Solange nicht gesetzt ist, liegt der Stapel nur als Vorschlag da (blass)
        betspot = `<div class="ez-betspot ${p.bet !== null ? 'set' : 'draft'}">
          ${amount > 0 ? chipStack(amount, { drop: dropFor?.seatId === seat.id ? dropFor.value : null }) : '<span class="ez-betspot-empty">Einsatz</span>'}
          ${amount > 0 ? `<b class="ez-betspot-amount">${euro(amount)}</b>` : ''}</div>`;
      }
      if (game.stage === 'betting') {
        status = p.broke ? '<span class="ez-tag out">pleite · setzt aus</span>'
          : p.out ? '<span class="ez-tag out">setzt aus</span>'
          : waiting ? '<span class="ez-tag">setzt …</span>'
          : '<span class="ez-tag set">✓ gesetzt</span>';
      }
      if (game.stage === 'insurance' && p.hands.length) {
        status = waiting ? '<span class="ez-tag">Versichern?</span>' : p.insurance > 0 ? '<span class="ez-tag set">versichert</span>' : '';
      } else if (p.insurance > 0 && p.hands.length) status = `<span class="ez-tag set">versichert ${euro(p.insurance)}</span>`;
      // Runde abgerechnet: Gewinn/Verlust der Runde steht am Platz
      if (shownResult() && p.lastNet !== null && p.hands.length) {
        status = `<span class="ez-tag net ${p.lastNet > 0 ? 'win' : p.lastNet < 0 ? 'lose' : ''}">${signed(p.lastNet)}</span>`;
      }
      const hands = p.hands.map((hand, h) => `
        <div class="ez-hand ${active && game.active.hand === h ? 'active' : ''} ${hand.result ?? ''}">
          <div class="ez-cards">${cardsHtml(hand.cards, `${seat.id}:${h}`, order, next)}</div>
          <div class="ez-hand-meta">${valueBadge(hand)}<span class="ez-stake">${chipStack(hand.bet, { small: true })}${euro(hand.bet)}${hand.doubled ? ' (2×)' : ''}</span>${resultBadge(hand)}</div>
        </div>`).join('');
      return `<div class="ez-spot ${active ? 'active' : ''} ${p.broke ? 'out' : ''}" style="--c:${app.seatColor(seat.id)}" data-seat="${seat.id}">
        <div class="ez-spot-head">${app.avatar(seat)}<span class="ez-name">${esc(seat.name)}</span>
          <span class="ez-chips" title="Guthaben"><i class="ez-coin" aria-hidden="true"></i>${euro(p.chips)}</span>${status}</div>
        ${betspot || hands ? `<div class="ez-spot-body">${betspot}${hands ? `<div class="ez-hands">${hands}</div>` : ''}</div>` : ''}
        ${sideLine(p)}
      </div>`;
    }).join('');
    seen = next;
    dropFor = null;

    drawBanner();
    drawControls();
    drawFoot();
  }

  /** Liegt gerade das Ergebnis einer Runde auf dem Tisch? (auch nach der letzten Runde) */
  const shownResult = () => game.stage === 'result' || (room.game.phase === 'finished' && game.dealer.cards.length > 0);

  /** Wird die Siegerehrung noch zurückgehalten, damit man die letzte Runde sehen kann? */
  const holding = () => finalHoldUntil !== null && performance.now() < finalHoldUntil;

  function endHold() {
    if (finalHoldUntil === null) return;
    finalHoldUntil = null;
    clearTimeout(finalTimer);
    if (!game) return;
    drawBanner();
    drawControls();
    app.finishReady();
  }

  /** Seitenwette am Platz: was gesetzt ist und – sobald es feststeht – was daraus wurde. */
  function sideLine(p) {
    if (!game.sideBet || !p.side || (p.bet === null && !p.hands.length)) return '';
    const r = p.sideResult;
    const text = !r ? `${euro(p.side)}` : r.payout > 0 ? `${esc(r.label)} <b>${signed(r.payout - p.side)}</b>` : `<b>${signed(-p.side)}</b>`;
    return `<div class="ez-sideline ${!r ? 'open' : r.payout > 0 ? 'win' : 'lose'}"><span>${esc(game.sideBet.name)}</span>${text}</div>`;
  }

  /** Seitenwette in Arbeit: höchstens der Einsatz und was danach noch übrig ist. */
  function sideDraftFor(seatId) {
    const draft = draftFor(seatId);
    const side = Math.max(0, Math.min(sideDrafts[seatId] ?? 0, draft, Math.floor(game.players[seatId].chips) - draft));
    sideDrafts[seatId] = side;
    return side;
  }

  /** Was der Geber am Ende hatte. */
  function dealerText() {
    const d = game.dealer;
    return d.blackjack ? 'Geber hat Blackjack' : d.bust ? `Geber überkauft sich (${d.value})` : `Geber hat ${d.value}`;
  }

  /** Ergebnis der Runde für die eigenen Plätze, z. B. „Du verlierst 5 €“ oder „Anna +5 € · Ben −3 €“. */
  function ownResultText() {
    const own = game.seats.filter((s) => mine(s) && game.players[s.id].lastNet !== null && game.players[s.id].hands.length);
    if (own.length === 0) return '';
    if (own.length > 1 || own[0].ownerId !== app.clientId) return own.map((s) => `${esc(s.name)} ${signed(game.players[s.id].lastNet)}`).join(' · ');
    const net = game.players[own[0].id].lastNet;
    return net > 0 ? `Du gewinnst ${euro(net)}` : net < 0 ? `Du verlierst ${euro(-net)}` : 'Unentschieden – Einsatz zurück';
  }

  function roundText() {
    return game.rounds ? `Runde ${Math.min(game.round, game.rounds)} von ${game.rounds}` : `Runde ${game.round}`;
  }

  function drawBanner() {
    let main = '';
    let sub = roundText();
    if (holding()) {
      main = dealerText();
      sub = 'Letzte Runde – das Spiel ist vorbei';
    } else if (room.game.phase === 'finished') {
      const best = room.game.ranking[0];
      main = best ? `🏆 ${esc(app.seatName(best.seatId))} gewinnt mit ${euro(best.total)}` : 'Spiel beendet';
      sub = '';
    } else if (game.stage === 'result') {
      main = dealerText();
      sub = `${roundText()} ist vorbei`;
    } else if (game.stage === 'betting') {
      main = 'Einsätze bitte';
    } else if (game.stage === 'insurance') {
      main = 'Geber zeigt ein Ass';
      sub = 'Versichern gegen Blackjack?';
    } else if (game.stage === 'turns' && game.active) {
      const seat = app.seat(game.active.seatId);
      const hands = game.players[seat.id].hands.length;
      main = `${app.avatar(seat)}<b>${esc(seat.name)}</b> ist dran`;
      if (hands > 1) sub = `Hand ${game.active.hand + 1} von ${hands}`;
      if (app.sharedDevice() && mine(seat)) sub = 'Handy weitergeben 📱';
      if (seat.bot) sub = 'überlegt …';
    } else if (game.stage === 'dealer') {
      main = game.dealer.revealed ? 'Geber zieht …' : 'Geber deckt auf …';
    }
    $('ez-banner').innerHTML = `<span class="ez-banner-main">${main}</span>${sub ? `<span class="ez-banner-sub">${sub}</span>` : ''}`;
  }

  /** Erster Platz, für den dieses Gerät gerade setzen kann. */
  function bettingSeat() {
    if (game.stage !== 'betting') return null;
    return game.waitingFor.map((id) => app.seat(id)).find(own) ?? null;
  }

  /** „Warte auf …“ – und für alle, die offline sind, ein Knopf, damit die Runde nicht hängt. */
  function waitHtml(attr, label) {
    const seats = game.waitingFor.map((id) => app.seat(id));
    const names = seats.map((s) => esc(s.name));
    const away = seats.filter((s) => !s.bot && !s.ownerConnected);
    return `<div class="ez-waitbar"><p class="ez-wait">${names.length ? `Warte auf ${names.join(', ')} …` : 'Gleich geht es weiter …'}</p>
      ${away.map((s) => `<button class="btn ghost ez-away" type="button" ${attr}="${s.id}">${esc(s.name)} ist offline – ${label}</button>`).join('')}</div>`;
  }

  /** Einsatz in Arbeit: zuletzt gesetzt oder 5 €, höchstens das Guthaben. */
  function draftFor(seatId) {
    const draft = Math.min(drafts[seatId] ?? lastBets[seatId] ?? 5, Math.floor(game.players[seatId].chips));
    drafts[seatId] = draft;
    return draft;
  }

  function drawControls() {
    const el = $('ez-controls');
    if (holding()) {
      el.innerHTML = `<div class="ez-resultbar">
        <p class="ez-round-result"><b>${ownResultText() || dealerText()}</b></p>
        <button class="btn primary big" type="button" data-final>Zum Endergebnis</button></div>`;
      return;
    }
    if (room.game.phase === 'finished') {
      el.innerHTML = app.isHost()
        ? '<button class="btn primary big" data-again type="button">Nochmal spielen</button>'
        : `<p class="ez-wait">Warte auf ${esc(app.hostName())} …</p>`;
      el.insertAdjacentHTML('beforeend', '<button class="link ez-show-result" data-result type="button">Ergebnis anzeigen</button>');
      return;
    }
    if (game.stage === 'result') {
      const seat = game.seats.find(mine);
      const now = performance.now();
      const wait = Math.max(0, nextReadyAt - now);
      const left = seat && autoNextAt !== null ? Math.max(0, autoNextAt - now) : null;
      clearTimeout(nextTimer);
      // Die Zeit ist um: weiter – einmal; kommt die Antwort nicht, bleibt der Knopf
      if (left === 0) {
        autoNextAt = null;
        app.move('next', { seatId: seat.id });
      }
      // neu zeichnen, sobald der Knopf frei wird bzw. der Countdown eine Sekunde weiter ist
      const tick = wait > 0 ? wait + 20 : left ? (left % 1000 || 1000) + 20 : 0;
      if (tick) nextTimer = setTimeout(() => { if (game?.stage === 'result') drawControls(); }, tick);
      const result = ownResultText();
      const auto = left ? `<button class="link ez-hold" type="button" data-hold>weiter in ${Math.ceil(left / 1000)} s · anhalten</button>` : '';
      el.innerHTML = `<div class="ez-resultbar">
        <p class="ez-round-result"><b>${result || dealerText()}</b>${auto}</p>
        ${seat ? `<button class="btn primary big" type="button" data-next="${seat.id}" ${wait > 0 ? 'disabled' : ''}>Nächste Runde</button>`
          : '<p class="ez-wait">Gleich geht es weiter …</p>'}</div>`;
      return;
    }
    if (game.stage === 'betting') {
      const seat = bettingSeat();
      // Alleine und pleite: neues Startgeld statt Spielende
      const broke = game.seats.length === 1 && own(game.seats[0]) && game.players[game.seats[0].id].broke ? game.seats[0] : null;
      if (broke) {
        el.innerHTML = `<div class="ez-waitbar"><p class="ez-wait">Dein Geld ist weg.</p>
          <button class="btn primary big" type="button" data-rebuy="${broke.id}">Neue ${euro(game.startChips)} holen</button></div>`;
        return;
      }
      if (!seat) {
        el.innerHTML = waitHtml('data-sitout', 'aussetzen lassen');
        return;
      }
      const p = game.players[seat.id];
      const draft = draftFor(seat.id);
      const side = game.sideBet ? sideDraftFor(seat.id) : 0;
      const sideMax = Math.min(draft, Math.floor(p.chips) - draft);
      const sideRow = !game.sideBet ? '' : `
          <div class="ez-side-row" data-kind="${game.sideBet.kind}">
            <span class="ez-side-name"><span>Seitenwette</span><b>${esc(game.sideBet.name)}</b><small>${SIDE_HINTS[game.sideBet.kind]}</small></span>
            <button class="ez-step" type="button" data-side="-1" ${side <= 0 ? 'disabled' : ''} aria-label="Seitenwette 1 € weniger">−</button>
            <b class="ez-side-amount" id="ez-side" aria-live="polite">${euro(side)}</b>
            <button class="ez-step" type="button" data-side="1" ${side >= sideMax ? 'disabled' : ''} aria-label="Seitenwette 1 € mehr">+</button>
          </div>`;
      el.innerHTML = `
        <div class="ez-betbar" style="--c:${app.seatColor(seat.id)}" data-seat="${seat.id}">
          <div class="ez-bet-head">${app.avatar(seat, 'sm')}<span class="ez-bet-who"><span><b>${esc(seat.name)}</b> setzt</span>${purse(p.chips)}</span>
            <span class="ez-bet-amount" aria-live="polite"><span>Einsatz</span><b id="ez-draft">${euro(draft)}</b></span></div>
          <div class="ez-chip-row">
            ${CHIPS.map((v) => `<button class="ez-chip c${v}" type="button" data-add="${v}" ${draft + v > p.chips ? 'disabled' : ''} aria-label="${v} € dazu">${v}</button>`).join('')}
            <button class="ez-chip all" type="button" data-all aria-label="Alles setzen">Alles</button>
          </div>${sideRow}
          <div class="ez-bet-actions">
            <button class="btn ghost" type="button" data-clear>Löschen</button>
            <button class="btn primary" type="button" data-bet ${draft < game.minBet ? 'disabled' : ''}>Setzen</button>
          </div>
        </div>`;
      return;
    }
    if (game.stage === 'insurance') {
      const seat = game.waitingFor.map((id) => app.seat(id)).find(own);
      if (!seat) {
        el.innerHTML = waitHtml('data-noins', 'ohne Versicherung weiter');
        return;
      }
      const p = game.players[seat.id];
      el.innerHTML = `<div class="ez-insbar" style="--c:${app.seatColor(seat.id)}">
        <div class="ez-turn-head">${app.avatar(seat, 'sm')}<b class="ez-turn-name">${esc(seat.name)}</b>${purse(p.chips)}
          <span class="ez-turn-stake">Der Geber zeigt ein Ass. Die Versicherung kostet ${euro(p.bet / 2)} und zahlt 2:1, wenn er Blackjack hat.</span></div>
        <div class="ez-bet-actions">
          <button class="btn ghost" type="button" data-insure="${seat.id}" data-take="0">Nein danke</button>
          <button class="btn primary" type="button" data-insure="${seat.id}" data-take="1">Versichern (${euro(p.bet / 2)})</button>
        </div></div>`;
      return;
    }
    if (game.stage === 'turns' && game.active && own(app.seat(game.active.seatId))) {
      const seat = app.seat(game.active.seatId);
      const stake = game.players[seat.id].hands.reduce((sum, h) => sum + h.bet, 0);
      const locked = performance.now() < moveLockUntil;
      clearTimeout(moveTimer);
      if (locked) moveTimer = setTimeout(() => { if (game?.stage === 'turns') drawControls(); }, Math.min(moveLockUntil - performance.now(), MOVE_LOCK_MS) + 20);
      el.innerHTML = `<div class="ez-turnbar ${locked ? 'locked' : ''}">
        <div class="ez-turn-head">${app.avatar(seat, 'sm')}<b class="ez-turn-name">${esc(seat.name)}</b>${purse(game.players[seat.id].chips)}<span class="ez-turn-stake">im Spiel ${euro(stake)}</span></div>
        <div class="ez-actions">${ACTIONS.map((a) => {
        const allowed = game.options?.[a.type] && !locked;
        const tip = game.hint === a.type;
        return `<button class="btn ez-action ${a.type} ${tip ? 'tip' : ''}" type="button" data-move="${a.type}" ${allowed ? '' : 'disabled'}>
          ${tip ? '<span class="star" title="Tipp: Grundstrategie">★</span>' : ''}${a.label}</button>`;
      }).join('')}</div></div>`;
      return;
    }
    const who = game.active ? app.seatName(game.active.seatId) : 'Der Geber';
    // Wer dran ist, ist offline: Niemand spielt für ihn – nach einer Weile dürfen die anderen nur seine Hand halten
    const seat = game.stage === 'turns' && game.active ? app.seat(game.active.seatId) : null;
    const away = seat && !seat.bot && !seat.ownerConnected ? `${seat.id}:${game.active.hand}` : null;
    clearTimeout(awayTimer);
    if (away !== awayKey) {
      awayKey = away;
      awaySince = performance.now();
    }
    const waited = away ? performance.now() - awaySince : 0;
    if (away && waited < AWAY_MS) awayTimer = setTimeout(() => { if (game) drawControls(); }, AWAY_MS - waited + 20);
    el.innerHTML = `<div class="ez-waitbar"><p class="ez-wait">${esc(who)} ist am Zug …${away ? ' (offline)' : ''}</p>
      ${away && waited >= AWAY_MS ? `<button class="btn ghost ez-away" type="button" data-move="stand">${esc(who)} ist offline – Hand halten</button>` : ''}</div>`;
  }

  function drawFoot() {
    const parts = [];
    if (room.game.phase === 'playing') {
      parts.push(game.rounds ? `${roundText()}` : `${roundText()} · Spieldauer offen`);
      parts.push(`Mindesteinsatz ${euro(game.minBet)}`);
    }
    let html = parts.join(' · ');
    if (room.game.phase === 'playing' && (game.stage === 'betting' || game.stage === 'result') && app.isHost()) {
      html += ' · <button class="link" type="button" data-end>Spiel beenden</button>';
    }
    $('ez-foot').innerHTML = html;
  }

  // ---- Ereignisse --------------------------------------------------------------------------------

  function handleEvents() {
    const a = game.lastAction;
    if (a && lastSeq !== null && a.seq !== lastSeq) {
      if (a.type === 'shuffle') app.toast('Neue Karten – der Schlitten wurde gemischt');
      if (ACTION_TEXT[a.type] && a.seatId && !mine(app.seat(a.seatId))) app.toast(`${app.seatName(a.seatId)} ${ACTION_TEXT[a.type]}`);
      // Geteilte Asse: Es gibt nur je eine Karte – sonst sieht es aus, als ginge „Karte“ nicht
      if (a.type === 'split' && a.seatId && game.players[a.seatId].hands.every((h) => h.cards[0]?.startsWith('A') && h.cards.length === 2)) {
        app.toast('Geteilte Asse bekommen nur je eine Karte.', 'info', 4000);
      }
      if (a.type === 'deal') {
        // Blackjack direkt beim Austeilen: kleine Feier
        for (const seat of game.seats) {
          if (game.players[seat.id].hands[0]?.status === 'blackjack') {
            setTimeout(() => {
              const spot = document.querySelector(`.ez-spot[data-seat="${seat.id}"]`);
              if (spot) app.confetti(spot, { count: 50 });
            }, 600);
            app.toast(`🎉 Blackjack für ${app.seatName(seat.id)}!`, 'party', 3000);
          }
        }
      }
    }
    lastSeq = a ? a.seq : (lastSeq ?? 0);

    // Ergebnis liegt neu auf dem Tisch: „Nächste Runde“ erst nach einem Moment freigeben – sonst
    // räumt ein Doppeltipp auf „Setzen“ (z. B. bei Geber-Blackjack) das Ergebnis sofort wieder ab.
    if (game.stage === 'result' && lastStage !== 'result') {
      nextReadyAt = lastStage === null ? 0 : performance.now() + 700;
      // … und die nächste Runde beginnt nach einer Weile von selbst (anhaltbar)
      autoNextAt = room.game.phase === 'playing' ? performance.now() + AUTO_NEXT_MS : null;
    }
    if (game.stage !== 'result') autoNextAt = null;
    // Seitenwette: jede Runde eine neue – der Entwurf gilt nur für diese Runde
    if (sideRound !== game.round) {
      sideRound = game.round;
      sideDrafts = {};
    }
    for (const seat of game.seats) {
      const p = game.players[seat.id];
      const key = `${game.round}:${seat.id}`;
      if (!game.sideBet || !p.sideResult || p.sideResult.payout <= 0 || sideToasted.has(key)) continue;
      sideToasted.add(key);
      if (lastStage !== null) app.toast(`🎉 ${game.sideBet.name}: ${p.sideResult.label} – ${app.seatName(seat.id)} ${signed(p.sideResult.payout - p.side)}`, 'party', 3500);
    }
    // Das Spiel endet mit dieser Runde: Geber und Ergebnis bleiben erst einmal stehen
    if (room.game.phase === 'finished' && lastPhase === 'playing' && shownResult()) {
      finalHoldUntil = performance.now() + FINAL_HOLD_MS;
      clearTimeout(finalTimer);
      finalTimer = setTimeout(endHold, FINAL_HOLD_MS + 20);
    }
    if (room.game.phase !== 'finished') finalHoldUntil = null;
    lastPhase = room.game.phase;
    lastStage = game.stage;

    // Dieses Gerät ist neu dran → eigenen Platz in den Blick holen (nach dem Zeichnen)
    const active = game.active?.seatId ?? null;
    if (active && active !== lastActive && own(app.seat(active))) {
      scrollToSpot = active;
      if (room.mode === 'online' && lastActive !== null) navigator.vibrate?.(60);
    }
    lastActive = active;
    // Beim Setzen: wer als Nächstes setzt, dessen Setzfeld kommt ins Bild (nicht unter die Bedienleiste)
    const betting = game.stage === 'betting' && room.game.phase === 'playing' ? bettingSeat()?.id ?? null : null;
    if (betting && betting !== lastBetting && game.seats.length > 1) scrollToSpot = betting;
    lastBetting = betting;
  }

  function bind(root) {
    root.addEventListener('click', async (e) => {
      const target = e.target.closest('button');
      if (!target || target.disabled) return;
      const bar = target.closest('.ez-betbar');
      const seatId = bar?.dataset.seat;
      if (seatId) {
        const chips = game.players[seatId].chips;
        if (target.dataset.add) drafts[seatId] = Math.min(Math.floor(chips), (drafts[seatId] ?? 0) + Number(target.dataset.add));
        if (target.hasAttribute('data-all')) drafts[seatId] = Math.floor(chips);
        if (target.hasAttribute('data-clear')) drafts[seatId] = 0;
        if (target.dataset.side) sideDrafts[seatId] = (sideDrafts[seatId] ?? 0) + Number(target.dataset.side);
        if (target.hasAttribute('data-bet')) {
          const amount = drafts[seatId];
          const side = game.sideBet ? sideDraftFor(seatId) : 0;
          // Doppeltipp: der erste Einsatz ist noch unterwegs
          if (sending || !Number.isInteger(amount)) return;
          sending = true;
          target.disabled = true;
          const ok = await app.move('bet', { seatId, amount, side });
          sending = false;
          if (ok) {
            lastBets[seatId] = amount;
            if (drafts[seatId] === amount) delete drafts[seatId];
          } else if (game?.stage === 'betting') draw();
          return;
        }
        if (target.dataset.add) dropFor = { seatId, value: Number(target.dataset.add) };
        return draw();
      }
      if (target.hasAttribute('data-hold')) {
        autoNextAt = null;
        return drawControls();
      }
      if (target.id === 'ez-hist-toggle') {
        showHistory = !showHistory;
        return draw();
      }
      if (target.dataset.rebuy) return app.move('rebuy', { seatId: target.dataset.rebuy });
      if (target.dataset.sitout) return app.move('sitout', { seatId: target.dataset.sitout });
      if (target.dataset.noins) return app.move('insure', { seatId: target.dataset.noins, take: false });
      if (target.dataset.insure) return app.move('insure', { seatId: target.dataset.insure, take: target.dataset.take === '1' });
      if (target.dataset.move) {
        if (performance.now() < moveLockUntil) return;
        // gesperrt, bis die Antwort da ist – und danach noch einen Moment
        moveLockUntil = performance.now() + 8000;
        drawControls();
        await app.move(target.dataset.move);
        moveLockUntil = performance.now() + MOVE_LOCK_MS;
        if (game?.stage === 'turns') drawControls();
        return;
      }
      if (target.dataset.next) return app.move('next', { seatId: target.dataset.next });
      if (target.hasAttribute('data-end')) {
        if (confirm('Spiel jetzt beenden? Wer am meisten Geld hat, gewinnt.')) app.emit('game:end');
        return;
      }
      if (target.hasAttribute('data-final')) return endHold();
      if (target.hasAttribute('data-again')) return app.restart();
      if (target.hasAttribute('data-result')) return app.showFinish();
    });
  }

  Sammlung.registerGame({
    id: 'einundzwanzig',
    title: 'Einundzwanzig',
    art: '<span class="mini-card">A<i>♠</i></span><span class="mini-card red tilt">K<i>♥</i></span>',
    rules: RULES,
    unit: '€',
    formatTotal: euro,
    soloHint: 'Du allein gegen den Geber.',
    modeTexts: {
      alone: {
        text: 'Du allein gegen den Kartengeber.',
        lobbyLead: 'Du spielst allein gegen den Geber.',
      },
      solo: {
        title: 'Mit Computer-Mitspielern',
        lobbyTitle: 'Mit Computer-Mitspielern',
        text: 'Computer sitzen mit am Tisch – alle spielen gegen den Geber.',
        lobbyLead: 'Wie viele Computer sollen mit am Tisch sitzen? Gespielt wird gegen den Geber.',
      },
      local: {
        lobbyLead: 'Tragt alle ein, die an diesem Gerät mitspielen. Computer-Mitspieler gehen auch – gespielt wird gegen den Geber.',
      },
      online: {
        lobbyLead: 'Schick den Link oder den Code an deine Freunde. Ihr spielt alle zusammen gegen den Geber.',
      },
    },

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
      if (scrollToSpot) {
        const spot = document.querySelector(`.ez-spot[data-seat="${scrollToSpot}"]`);
        scrollToSpot = null;
        // Platz mittig zwischen Kopfzeile und Bedienleiste
        spot?.scrollIntoView({ block: 'center', inline: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      }
    },

    holdFinish: () => holding(),

    rankingDetail(seatId, state) {
      const total = state.game.ranking.find((r) => r.seatId === seatId)?.total ?? 0;
      const rebuys = state.game.players[seatId]?.rebuys ?? 0;
      return `${signed(total - state.game.startChips * (1 + rebuys))} seit Start${rebuys ? ` · ${rebuys}× neues Startgeld` : ''}`;
    },

    reset() {
      game = null;
      seen = new Set();
      lastSeq = null;
      lastActive = null;
      lastBetting = null;
      lastStage = null;
      nextReadyAt = 0;
      autoNextAt = null;
      sideDrafts = {};
      sideRound = null;
      sideToasted.clear();
      finalHoldUntil = null;
      lastPhase = null;
      clearTimeout(finalTimer);
      moveLockUntil = 0;
      awayKey = null;
      clearTimeout(awayTimer);
      clearTimeout(moveTimer);
      clearTimeout(nextTimer);
      sending = false;
    },
  });
})();
