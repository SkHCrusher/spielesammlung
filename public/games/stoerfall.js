/* global Sammlung */
// Spielmodul „Störfall“: zeigt den Stationsplan (Ringflur, acht Module außen, Krankenstation in der Mitte),
// die Crew-Figuren, den Verlauf der Verdächtigungen und den eigenen Notizblock – und schickt Würfeln, Ziehen,
// Verdacht, gezeigte Karte und Anklage an den Server. Regeln, Karten und Computer laufen dort; dieses Gerät
// bekommt nur die eigenen Karten.

(() => {
  const RULES = `
    <ul>
      <li><b>Der Fall:</b> Jemand aus der Crew hat in einem Modul der Station mit einem Werkzeug sabotiert. Diese drei Karten liegen verdeckt beiseite –
        alle anderen werden reihum verteilt.</li>
      <li><b>Figuren:</b> Jede Person spielt ein Crew-Mitglied. Auch die übrigen Crew-Figuren stehen auf der Station.</li>
      <li><b>Ziehen:</b> Wer dran ist, würfelt mit zwei Würfeln und zieht über die Flure: in ein Modul in Reichweite (der Rest des Wurfs verfällt)
        oder genau so weit auf ein freies Flurfeld. Durch Module läuft man nicht hindurch, und ins selbe Modul geht es im selben Zug nicht zurück.</li>
      <li><b>Wartungsschacht:</b> Brücke ↔ Kombüse und Labor ↔ Sternwarte sind verbunden – statt zu würfeln, kriechst du hindurch.</li>
      <li><b>Verdacht:</b> Im Modul, das du gerade betreten hast, äußerst du einen Verdacht: ein Crew-Mitglied und ein Werkzeug – das Modul ist das, in dem du stehst.
        Die verdächtigte Figur wird zu dir geholt. Wer so geholt wurde, darf im eigenen nächsten Zug bleiben und gleich dort verdächtigen.</li>
      <li><b>Zeigen:</b> Reihum zeigt dir die erste Person, die eine der drei Karten hat, verdeckt eine davon. Hat sie mehrere, sucht sie eine aus.
        Die anderen sehen nur, <i>dass</i> gezeigt wurde. Kann niemand zeigen, sehen das alle.</li>
      <li><b>Notizblock:</b> Eigene und dir gezeigte Karten werden von selbst eingetragen – sie gehören nicht zur Lösung.
        Tippe eine Karte an, um sie für dich zu streichen oder mit Fragezeichen zu merken.</li>
      <li><b>Anklage:</b> In deinem Zug kannst du anklagen – mit allen drei Karten und egal, wo du stehst. Stimmt alles, hast du gewonnen.
        Stimmt etwas nicht, scheidest du aus: Du zeigst weiter Karten, bist aber nicht mehr dran.</li>
      <li><b>Ende:</b> Wer richtig anklagt, gewinnt. Bleibt nur eine Person übrig, hat sie den Fall.</li>
    </ul>`;

  const TEMPLATE = `
    <div class="sf-layout" id="sf-layout">
      <div class="fold-a">
        <div class="sf-players" id="sf-players"></div>
        <div class="sf-station" id="sf-station"></div>
        <ol class="sf-log" id="sf-log" aria-label="Verlauf"></ol>
      </div>
      <div class="fold-b">
        <div class="sf-panel" id="sf-panel"></div>
        <div class="sf-notes" id="sf-notes"></div>
      </div>
      <div class="sync-veil" role="status">Verbinde …</div>
    </div>`;

  const CREW = [['Vega', 'Pilotin', '🧭'], ['Bolt', 'Mechaniker', '⚙️'], ['Lumen', 'Ärztin', '💊'], ['Echo', 'Funker', '📡'], ['Zimt', 'Köchin', '🍳'], ['Quark', 'Forscher', '🔬']];
  const CREW_COLORS = ['#ff6b5e', '#ffb341', '#7fdc9a', '#5bc4f0', '#c58bff', '#ff8fc7'];
  const TOOLS = [['Magnet', '🧲'], ['Kabelschere', '✂️'], ['Kühlmittel', '🧊'], ['Störsender', '📻'], ['Laserbrenner', '🔥'], ['Kaugummi', '🍬']];
  const MODULES = [['Brücke', '🎛️'], ['Reaktor', '⚛️'], ['Labor', '🧪'], ['Gewächshaus', '🌱'], ['Kombüse', '🍲'], ['Frachtraum', '📦'], ['Sternwarte', '🔭'], ['Schleuse', '🚪'], ['Krankenstation', '🩺']];
  const SHAFTS = { 0: 4, 4: 0, 2: 6, 6: 2 };
  const KINDS = [['w', 'Wer?', CREW.map(([name, , icon]) => [name, icon])], ['m', 'Wo?', MODULES], ['t', 'Womit?', TOOLS]];
  const label = (card) => (card[0] === 'w' ? CREW[card.slice(1)][0] : card[0] === 'm' ? MODULES[card.slice(1)][0] : TOOLS[card.slice(1)][0]);
  const icon = (card) => (card[0] === 'w' ? CREW[card.slice(1)][2] : card[0] === 'm' ? MODULES[card.slice(1)][1] : TOOLS[card.slice(1)][1]);
  const tripleText = (t) => `${CREW[t.who][0]} · ${MODULES[t.module][0]} · ${TOOLS[t.tool][0]}`;

  let app = null;
  let root = null;
  let game = null;
  let match = null;
  /** Auswahl für den eigenen Zug. */
  let pick = { who: null, module: null, tool: null };
  let accusing = false;
  /** Hergeholt: hier bleiben und gleich verdächtigen. */
  let staying = false;
  let sure = false;
  let busy = false;
  /** Eigene Markierungen im Notizblock: Karte → 'x' (gestrichen) oder '?' (merken). */
  let marks = {};
  let finishAt = 0;
  let lastSeq = null;

  const $ = (id) => root.querySelector(`#${id}`);
  const esc = (text) => app.esc(text);
  const name = (seatId) => `<b>${esc(app.seatName(seatId))}</b>`;
  const me = () => game.seats.find((s) => !s.bot && s.ownerId === app.clientId)?.id ?? null;
  const marksKey = () => `stoerfall:${app.roomCode}:${game.match}`;
  function loadMarks() {
    try { marks = JSON.parse(localStorage.getItem(marksKey()) ?? '{}') ?? {}; } catch { marks = {}; }
  }
  function saveMarks() {
    try { localStorage.setItem(marksKey(), JSON.stringify(marks)); } catch { /* voll oder gesperrt: dann eben nur bis zum Neuladen */ }
  }

  // ---- Stationsplan: Felder 0–8 Module, 9–40 Ringflur, 41–48 Speichen (wie auf dem Server) -----------
  const C = 190;
  const fix = (n) => Math.round(n * 10) / 10;
  const polar = (deg, r) => [fix(C + r * Math.cos(((deg - 90) * Math.PI) / 180)), fix(C + r * Math.sin(((deg - 90) * Math.PI) / 180))];
  function spot(node) {
    if (node === 8) return [C, C];
    if (node < 8) return polar(node * 45, 150);
    if (node < 41) return polar((node - 9) * 11.25, 100);
    const j = (node - 41) >> 1;
    return polar((8 * j + 2) * 11.25, (node - 41) % 2 ? 76 : 53);
  }
  const CORRIDOR = Array.from({ length: 40 }, (_, i) => i + 9);
  const myCrew = () => (me() ? game.crew[me()] : null);
  const seatOfCrew = (crew) => game.seats.find((seat) => game.crew[seat.id] === crew) ?? null;

  function token(crew, x, y) {
    const seat = seatOfCrew(crew);
    const out = seat && game.out.includes(seat.id);
    return `<g class="sf-token ${seat ? '' : 'npc'} ${out ? 'out' : ''} ${crew === myCrew() ? 'me' : ''}" data-crew="${crew}" transform="translate(${fix(x)} ${fix(y)})" style="--c:${seat ? app.seatColor(seat.id) : '#8b97ad'}">
      <title>${CREW[crew][0]}${seat ? ` (${esc(seat.name)})` : ''}</title><circle r="8.5"/><text y="3.4">${CREW[crew][2]}</text></g>`;
  }

  function renderStation() {
    const mine = app.canAct() && game.stage === 'move';
    const targets = mine ? game.targets : [];
    const choosing = app.canAct() && accusing;
    const stars = Array.from({ length: 30 }, (_, i) => `<circle cx="${(i * 73) % 380}" cy="${(i * 131) % 380}" r="${i % 3 ? 0.8 : 1.3}" style="animation-delay:${-(i % 7) * 0.6}s"/>`).join('');
    const line = (a, b, cls) => { const [x1, y1] = spot(a); const [x2, y2] = spot(b); return `<line class="${cls}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`; };
    const ways = [
      ...Array.from({ length: 8 }, (_, i) => line(i, 9 + 4 * i, 'sf-way')),
      ...Array.from({ length: 4 }, (_, j) => line(8, 41 + 2 * j, 'sf-way') + line(41 + 2 * j, 42 + 2 * j, 'sf-way') + line(42 + 2 * j, 9 + 8 * j + 2, 'sf-way')),
    ].join('');
    const inModule = (i) => game.figures.map((node, crew) => (node === i ? crew : -1)).filter((crew) => crew >= 0);
    $('sf-station').innerHTML = `<svg class="sf-svg" viewBox="0 0 380 380" role="group" aria-label="Stationsplan">
      <g class="sf-stars">${stars}</g>
      <circle class="sf-ring" cx="${C}" cy="${C}" r="100"/>${ways}
      <line class="sf-shaft" x1="${spot(0)[0]}" y1="${spot(0)[1]}" x2="${spot(4)[0]}" y2="${spot(4)[1]}"/><line class="sf-shaft" x1="${spot(2)[0]}" y1="${spot(2)[1]}" x2="${spot(6)[0]}" y2="${spot(6)[1]}"/>
      ${CORRIDOR.map((node) => {
        const [x, y] = spot(node);
        const can = targets.includes(node);
        return `<circle class="sf-field ${can ? 'can' : ''}" data-node="${node}" cx="${x}" cy="${y}" r="7.5" ${can ? 'tabindex="0" role="button" aria-label="Flurfeld"' : ''}/>`;
      }).join('')}
      ${MODULES.map(([title, glyph], i) => {
        const [x, y] = spot(i);
        const can = targets.includes(i) || choosing;
        const crime = game.solution?.module === i;
        const crew = inModule(i);
        const w = i === 8 ? 76 : 68;
        return `<g class="sf-module ${can ? 'can' : ''} ${choosing && pick.module === i ? 'sel' : ''} ${crime ? 'crime' : ''}" data-module="${i}" transform="translate(${x} ${y})"
            ${can ? `tabindex="0" role="button" aria-label="${title}"` : `aria-label="${title}"`}>
          <rect x="${-w / 2}" y="-25" width="${w}" height="50" rx="14"/>
          <text class="g" y="-5">${glyph}</text><text class="n" y="9">${title}</text>
          ${SHAFTS[i] !== undefined ? `<text class="s" x="${w / 2 - 9}" y="-13">🕳️</text>` : ''}
          ${crew.map((c, k) => token(c, (k - (crew.length - 1) / 2) * 13, 21)).join('')}
        </g>`;
      }).join('')}
      ${game.figures.map((node, crew) => (node > 8 ? token(crew, ...spot(node)) : '')).join('')}
    </svg>`;
  }

  function renderPlayers() {
    $('sf-players').innerHTML = game.seats.map((seat) => {
      const out = game.out.includes(seat.id);
      const on = game.phase === 'playing' && (game.pending ? game.pending.seatId === seat.id : seat.id === game.currentSeatId);
      const crew = CREW[game.crew[seat.id]];
      return `<div class="sf-player ${on ? 'on' : ''} ${out ? 'out' : ''}" data-seat="${seat.id}" style="--c:${app.seatColor(seat.id)}">
        ${app.avatar(seat, 'sm')}<span class="sf-pname">${esc(seat.name)}</span>
        <span class="sf-pinfo">${out ? 'ausgeschieden' : `${crew?.[2] ?? ''} ${crew?.[0] ?? ''} · ${game.counts[seat.id]} Karten`}</span>
      </div>`;
    }).join('');
  }

  /** Ein Eintrag im Verlauf – was alle wissen, plus die Karte, wenn dieses Gerät sie sehen darf. */
  function entryText(entry) {
    const mine = entry.seatId === me();
    const who = mine ? '<b>Du</b>' : name(entry.seatId);
    if (entry.kind === 'accuse') {
      return `${who} ${mine ? 'klagst' : 'klagt'} an: ${tripleText(entry.triple)} – ${entry.right ? '<b class="good">richtig!</b>' : `<b class="bad">falsch.</b> ${mine ? 'Du scheidest' : `${name(entry.seatId)} scheidet`} aus.`}`;
    }
    const asked = `${who} ${mine ? 'verdächtigst' : 'verdächtigt'}: ${tripleText(entry.triple)}`;
    if (!entry.shownBy) return `${asked} – <b class="bad">niemand kann eine Karte zeigen.</b>`;
    const shower = entry.shownBy === me() ? 'Du zeigst' : `${name(entry.shownBy)} zeigt`;
    const to = mine ? ' dir' : entry.shownBy === me() ? '' : ` ${esc(app.seatName(entry.seatId))}`;
    return `${asked} – ${shower}${to} ${entry.card ? `<b class="card">${icon(entry.card)} ${label(entry.card)}</b>` : 'eine Karte'}.`;
  }

  function renderLog() {
    const entries = game.log.slice(-3).reverse();
    $('sf-log').innerHTML = entries.map((entry, i) => `<li class="${i === 0 ? 'new' : ''}">${entryText(entry)}</li>`).join('')
      || '<li class="empty">Noch kein Verdacht. Wer war es – wo und womit?</li>';
  }

  const chip = (kind, index, [title, glyph], { on = false, off = false, color = '' } = {}) =>
    `<button type="button" class="sf-chip ${on ? 'on' : ''}" data-pick="${kind}" data-index="${index}" ${off ? 'disabled' : ''} aria-pressed="${on}" ${color ? `style="--c:${color}"` : ''}>
      <span aria-hidden="true">${glyph}</span>${title}</button>`;

  function renderPanel() {
    const panel = $('sf-panel');
    const mine = me();
    if (game.phase === 'finished') {
      const winner = game.ranking.find((r) => r.total > 0);
      panel.innerHTML = `<p class="sf-status">${winner ? `${winner.seatId === mine ? '<b>Du</b> hast' : `${name(winner.seatId)} hat`} den Fall gelöst!` : 'Der Fall bleibt ungelöst.'}</p>
        ${game.solution ? `<p class="sf-solution">Es war <b>${CREW[game.solution.who][1]} ${CREW[game.solution.who][0]}</b> ${MODULES[game.solution.module][1]} in: <b>${MODULES[game.solution.module][0]}</b> ${TOOLS[game.solution.tool][1]} mit: <b>${TOOLS[game.solution.tool][0]}</b>.</p>` : ''}`;
      return;
    }
    const pending = game.pending;
    if (pending) {
      if (pending.seatId === mine && pending.cards.length) {
        panel.innerHTML = `<p class="sf-status">${name(pending.askerId)} verdächtigt: <b>${tripleText(pending.triple)}</b>.<br>Zeige eine deiner Karten – nur ${esc(app.seatName(pending.askerId))} sieht sie:</p>
          <div class="sf-row">${pending.cards.map((card) => `<button type="button" class="sf-chip show" data-show="${card}"><span aria-hidden="true">${icon(card)}</span>${label(card)}</button>`).join('')}</div>`;
      } else {
        panel.innerHTML = `<p class="sf-status">${pending.askerId === mine ? 'Du verdächtigst' : `${name(pending.askerId)} verdächtigt`}: <b>${tripleText(pending.triple)}</b>.<br>${name(pending.seatId)} sucht eine Karte aus …</p>`;
      }
      return;
    }
    const dice = game.dice ? `<span class="sf-dice" role="img" aria-label="Wurf: ${game.dice[0]} und ${game.dice[1]}">${game.dice.map((d) => String.fromCodePoint(0x267f + d)).join(' ')}</span>` : '';
    if (!app.canAct()) {
      const doing = game.stage === 'move' ? `hat ${game.dice[0] + game.dice[1]} gewürfelt ${dice} und zieht …`
        : game.stage === 'suspect' ? 'überlegt einen Verdacht …' : game.stage === 'after' ? 'beendet den Zug …' : 'ist dran …';
      panel.innerHTML = `<p class="sf-status">${name(game.currentSeatId)} ${doing}${mine && game.out.includes(mine) ? '<br>Du bist ausgeschieden und zeigst nur noch Karten.' : ''}</p>`;
      return;
    }
    const here = game.figures[myCrew()];
    const whoRow = `<div class="sf-pick"><span>Wer?</span><div class="sf-row">${CREW.map(([title, , glyph], i) => chip('who', i, [title, glyph], { on: pick.who === i, color: CREW_COLORS[i] })).join('')}</div></div>`;
    const toolRow = `<div class="sf-pick"><span>Womit?</span><div class="sf-row">${TOOLS.map((entry, i) => chip('tool', i, entry, { on: pick.tool === i })).join('')}</div></div>`;
    const accuseBtn = '<button type="button" class="btn ghost" id="sf-mode">Anklagen …</button>';
    if (accusing) {
      const ready = pick.who !== null && pick.module !== null && pick.tool !== null;
      panel.innerHTML = `<p class="sf-status"><b>Anklage:</b> Stimmt alles, gewinnst du – sonst scheidest du aus.</p>
        ${whoRow}
        <div class="sf-pick"><span>Wo?</span><div class="sf-row">${MODULES.map((entry, i) => chip('module', i, entry, { on: pick.module === i })).join('')}</div></div>
        ${toolRow}
        <div class="sf-actions"><button type="button" class="btn ghost" id="sf-mode">Doch nicht</button>
          <button type="button" class="btn primary" id="sf-go" ${ready && !busy ? '' : 'disabled'}>${sure ? 'Wirklich anklagen?' : 'Anklage erheben'}</button></div>`;
      return;
    }
    if (game.stage === 'suspect' || (game.stage === 'turn' && game.stay && staying)) {
      const ready = pick.who !== null && pick.tool !== null;
      panel.innerHTML = `<p class="sf-status"><b>Verdacht</b> ${MODULES[here][1]} in: <b>${MODULES[here][0]}</b> – wer war es, und womit?</p>
        ${whoRow}${toolRow}
        <div class="sf-actions">${accuseBtn}
          <button type="button" class="btn ghost" id="${game.stage === 'suspect' ? 'sf-pass' : 'sf-stay'}">${game.stage === 'suspect' ? 'Kein Verdacht' : 'Doch würfeln'}</button>
          <button type="button" class="btn primary" id="sf-go" ${ready && !busy ? '' : 'disabled'}>Verdacht äußern</button></div>`;
      return;
    }
    if (game.stage === 'move') {
      const modules = game.targets.filter((node) => node < 9);
      panel.innerHTML = `<p class="sf-status">Du hast <b>${game.dice[0] + game.dice[1]}</b> gewürfelt ${dice} – tippe ein leuchtendes Feld oder Modul an${modules.length ? ':' : '. Kein Modul in Reichweite.'}</p>
        <div class="sf-row">${modules.map((node) => `<button type="button" class="sf-chip go" data-go="${node}"><span aria-hidden="true">${MODULES[node][1]}</span>${MODULES[node][0]}</button>`).join('')}</div>`;
      return;
    }
    if (game.stage === 'after') {
      panel.innerHTML = `<p class="sf-status">Dein Verdacht ist geklärt. Zug beenden – oder anklagen?</p>
        <div class="sf-actions">${accuseBtn}<button type="button" class="btn primary" id="sf-pass">Zug beenden</button></div>`;
      return;
    }
    panel.innerHTML = `<p class="sf-status"><b>Du bist dran</b> (${CREW[myCrew()][2]} ${CREW[myCrew()][0]})${here < 9 ? ` – du stehst in: <b>${MODULES[here][0]}</b>` : ''}.</p>
      <div class="sf-actions">
        <button type="button" class="btn primary" id="sf-roll">🎲 Würfeln</button>
        ${game.shaft !== null ? `<button type="button" class="btn" id="sf-shaft">🕳️ Schacht: ${MODULES[game.shaft][0]}</button>` : ''}
        ${game.stay ? '<button type="button" class="btn" id="sf-stay">Hier bleiben &amp; verdächtigen</button>' : ''}
        ${accuseBtn}
      </div>`;
  }

  function renderNotes() {
    const mine = me();
    const box = $('sf-notes');
    if (!mine || !game.notes[mine]) {
      box.innerHTML = '';
      return;
    }
    const notes = game.notes[mine];
    const solution = game.solution ? [`w${game.solution.who}`, `m${game.solution.module}`, `t${game.solution.tool}`] : [];
    box.innerHTML = `<h3>Notizblock <small>eingetragen ist, was nicht zur Lösung gehört – antippen streicht selbst</small></h3>
      <div class="sf-cols">${KINDS.map(([kind, title, list]) => `<div class="sf-col"><h4>${title}</h4>${list.map(([text, glyph], i) => {
        const card = `${kind}${i}`;
        const holder = notes[card];
        const known = holder === mine ? 'du' : holder ? esc(app.seatName(holder)) : '';
        const mark = !holder ? marks[card] ?? '' : '';
        return `<button type="button" class="sf-note ${holder ? 'known' : ''} ${holder === mine ? 'own' : ''} ${mark === 'x' ? 'crossed' : ''} ${solution.includes(card) ? 'solution' : ''}"
          data-note="${card}" ${holder ? 'disabled' : ''} aria-label="${text}${known ? ` – ${known}` : mark === 'x' ? ' – gestrichen' : mark === '?' ? ' – gemerkt' : ' – offen'}">
          <span class="g" aria-hidden="true">${glyph}</span><span class="t">${text}</span><span class="m">${known || (mark === 'x' ? '✕' : mark)}</span></button>`;
      }).join('')}</div>`).join('')}</div>`;
  }

  function draw() {
    renderPlayers();
    renderStation();
    renderLog();
    renderPanel();
    renderNotes();
  }

  async function send(type, payload = {}) {
    if (busy) return;
    busy = true;
    const ok = await app.move(type, payload);
    busy = false;
    if (ok && (type === 'suspect' || type === 'accuse')) {
      pick = { who: null, module: null, tool: null };
      accusing = false;
      staying = false;
    }
    sure = false;
    if (game && root.isConnected) draw();
  }

  function bind(el) {
    const choose = (kind, index) => {
      pick[kind] = pick[kind] === index ? null : index;
      sure = false;
      draw();
    };
    const onMap = (target) => {
      const field = target.closest('.sf-field.can');
      if (field) return send('go', { node: Number(field.dataset.node) }), true;
      const module = target.closest('.sf-module.can');
      if (!module) return false;
      if (accusing) choose('module', Number(module.dataset.module));
      else send('go', { node: Number(module.dataset.module) });
      return true;
    };
    el.addEventListener('click', (event) => {
      if (onMap(event.target)) return;
      const picked = event.target.closest('[data-pick]');
      if (picked && !picked.disabled) return choose(picked.dataset.pick, Number(picked.dataset.index));
      const go = event.target.closest('[data-go]');
      if (go) return void send('go', { node: Number(go.dataset.go) });
      const shown = event.target.closest('[data-show]');
      if (shown) return void send('show', { card: shown.dataset.show });
      const note = event.target.closest('[data-note]');
      if (note && !note.disabled) {
        const card = note.dataset.note;
        marks[card] = marks[card] === 'x' ? '?' : marks[card] === '?' ? undefined : 'x';
        if (!marks[card]) delete marks[card];
        saveMarks();
        return renderNotes();
      }
      if (event.target.closest('#sf-roll')) return void send('roll');
      if (event.target.closest('#sf-shaft')) return void send('shaft');
      if (event.target.closest('#sf-pass')) return void send('pass');
      if (event.target.closest('#sf-stay')) {
        staying = !staying;
        return draw();
      }
      if (event.target.closest('#sf-mode')) {
        accusing = !accusing;
        sure = false;
        return draw();
      }
      const button = event.target.closest('#sf-go');
      if (!button || button.disabled) return;
      if (accusing && !sure) {
        sure = true;
        return renderPanel();
      }
      send(accusing ? 'accuse' : 'suspect', { ...pick });
    });
    el.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      if (onMap(event.target)) event.preventDefault();
    });
  }

  Sammlung.registerGame({
    id: 'stoerfall',
    title: 'Störfall',
    // Titelbild: Station im All – Ring aus Modulen, in der Mitte das Fragezeichen, daneben eine Lupe
    art: `<span class="sf-art"><svg viewBox="0 0 96 72" aria-hidden="true"><rect width="96" height="72" fill="#0a1024"/>
      <g fill="#fff"><circle cx="8" cy="9" r=".9"/><circle cx="24" cy="60" r=".7"/><circle cx="86" cy="14" r="1"/><circle cx="70" cy="64" r=".8"/><circle cx="90" cy="46" r=".6"/><circle cx="14" cy="38" r=".6"/><circle cx="52" cy="6" r=".7"/></g>
      <circle cx="42" cy="36" r="22" fill="none" stroke="#3d5a80" stroke-width="5"/>
      <g fill="#1b2a4a" stroke="#7fd4ff" stroke-width="1.400"><rect x="33" y="6" width="18" height="14" rx="4"/><rect x="33" y="52" width="18" height="14" rx="4"/><rect x="12" y="29" width="16" height="14" rx="4"/><rect x="56" y="29" width="16" height="14" rx="4"/></g>
      <rect x="56" y="29" width="16" height="14" rx="4" fill="#5c1830" stroke="#ff5e7a" stroke-width="1.600"/>
      <circle cx="42" cy="36" r="10" fill="#14203c" stroke="#ffd166" stroke-width="1.800"/><text x="42" y="41" text-anchor="middle" font-size="13" font-weight="800" fill="#ffd166" font-family="sans-serif">?</text>
      <g transform="translate(76 54) rotate(-20)"><circle r="9" fill="rgba(127,212,255,.18)" stroke="#fff" stroke-width="2.400"/><path d="M6.500 6.500l8 8" stroke="#fff" stroke-width="3.400" stroke-linecap="round"/></g></svg></span>`,
    rules: RULES,
    unit: '',
    modeTexts: {
      solo: {
        text: 'Du gegen Computer-Ermittler – jederzeit, ohne zu warten.',
        lobbyLead: 'Gespielt wird zu zweit bis sechst. Jede Person spielt ein Crew-Mitglied. Wie viele Computer-Ermittler sollen mitspielen?',
      },
      online: {
        text: 'Jede Person am eigenen Handy – nur du siehst deine Karten und Notizen.',
        lobbyLead: 'Schick den Link oder den Code an deine Freunde. Gespielt wird zu zweit bis sechst – Computer-Ermittler füllen auf.',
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
      const seq = game.log.at(-1)?.seq ?? null;
      if (game.match !== match) {
        match = game.match;
        pick = { who: null, module: null, tool: null };
        accusing = false;
        staying = false;
        sure = false;
        lastSeq = seq;
        finishAt = 0;
        loadMarks();
      }
      if (!app.canAct() || game.stage !== 'turn') staying = false;
      // Die letzte Anklage noch lesen lassen, bevor das Ergebnis kommt
      if (seq !== lastSeq) {
        lastSeq = seq;
        if (game.phase === 'finished') {
          finishAt = Date.now() + 1800;
          setTimeout(() => app.finishReady(), 1850);
        }
      }
      draw();
    },

    holdFinish: () => Date.now() < finishAt,

    formatTotal: (total) => (total > 0 ? '🏆' : '–'),
    rankingDetail(seatId, state) {
      const g = state.game;
      const won = g.ranking.find((r) => r.seatId === seatId)?.total > 0;
      return won ? 'Fall gelöst' : g.out.includes(seatId) ? 'falsch angeklagt' : 'noch am Ermitteln';
    },

    reset() {
      match = null;
      game = null;
      busy = false;
      accusing = false;
      staying = false;
      sure = false;
      finishAt = 0;
    },
  });
})();
