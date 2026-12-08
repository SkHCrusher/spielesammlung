/* global Sammlung */
// Spielmodul „Flickenland“: zeichnet Landschaft und Hand und schickt das gelegte Plättchen.
// Welche Felder erlaubt sind und was sie bringen, rechnet der Server (game.options).

(() => {
  const RULES = `
    <ul>
      <li><b>Ziel:</b> Gemeinsam wächst eine Landschaft – wer dabei die meisten Punkte sammelt, gewinnt.</li>
      <li><b>Plättchen:</b> Jede Kante zeigt <b>Wiese</b>, <b>Wald</b>, <b>Wasser</b> oder <b>Dorf</b>. Du hast immer drei auf der Hand.</li>
      <li><b>Legen:</b> Wähle ein Plättchen, drehe es und lege es neben ein liegendes. Alle Kanten, die sich berühren, müssen dasselbe zeigen.</li>
      <li><b>Punkte:</b> Für jedes Gebiet, das dein Plättchen vergrößert, bekommst du so viele Punkte, wie es jetzt Plättchen hat.
        <b>Dörfer zählen doppelt.</b></li>
      <li><b>Abschließen:</b> Hat ein Gebiet danach keine offene Kante mehr, zählt es noch einmal doppelt. Der Spielfeldrand schließt ab.</li>
      <li><b>Zusammenhang:</b> Das Gelände in der Mitte verbindet seine Kanten. Anderes Gelände hängt nur über Eck zusammen –
        gegenüberliegende Kanten sind dann zwei getrennte Gebiete.</li>
      <li><b>Nichts passt?</b> Dann wird deine Hand automatisch getauscht.</li>
      <li><b>Ende:</b> Wenn alle ihre Plättchen gelegt haben oder das Feld voll ist.</li>
    </ul>`;

  const TEMPLATE = `
    <div class="fl-layout">
      <div class="fl-players" id="fl-players"></div>
      <p class="fl-status" id="fl-status" role="status"></p>
      <div class="fl-board" id="fl-board"></div>
      <div class="fl-hand" id="fl-hand"></div>
      <div class="sync-veil" role="status">Verbinde …</div>
    </div>`;

  const NAMES = ['Wiese', 'Wald', 'Wasser', 'Dorf'];
  let app;
  let game;
  /** Auswahl für den laufenden Zug */
  let turnKey = null;
  let selected = 0;
  let turns = [0, 0, 0];
  let target = null;
  let lastSeq = null;
  let freshUntil = 0;
  let finishAt = 0;

  const $ = (id) => document.getElementById(id);
  const esc = (value) => app.esc(value);

  /** Dreht die Kanten eines Plättchens (fünf Ziffern: vier Kanten + Mitte) im Uhrzeigersinn. */
  const turned = (code, n) => [0, 1, 2, 3].map((i) => code[(i - n + 8) % 4]).join('') + code[4];

  function tile(code, extra = '') {
    const label = `Oben ${NAMES[code[0]]}, rechts ${NAMES[code[1]]}, unten ${NAMES[code[2]]}, links ${NAMES[code[3]]}`;
    return `<span class="fl-tile ${extra}" role="img" aria-label="${label}"
      style="--n:var(--fl-${code[0]});--e:var(--fl-${code[1]});--s:var(--fl-${code[2]});--w:var(--fl-${code[3]});--m:var(--fl-${code[4]})"><i class="t${code[4]}"></i></span>`;
  }

  /** Wessen Hand dieses Gerät zeigt: wer dran ist (falls er hier sitzt), sonst der eigene Platz. */
  function handSeat() {
    const own = game.seats.filter((s) => !s.bot && s.ownerId === app.clientId);
    return own.find((s) => s.id === game.currentSeatId) ?? own[0] ?? null;
  }

  const myTurn = () => game.phase === 'playing' && app.canAct();
  const options = () => (myTurn() ? game.options?.[selected]?.[turns[selected]] ?? {} : {});

  function draw() {
    if (!game?.board.length) return;
    const over = game.phase === 'finished';
    const act = myTurn();
    const open = options();
    if (target !== null && !(target in open)) target = null;
    const hand = handSeat();
    const move = game.lastMove;
    const fresh = move && Date.now() < freshUntil ? move.cell : null;

    $('fl-players').innerHTML = game.seats.map((seat) => `
      <div class="fl-player ${seat.id === game.currentSeatId ? 'on' : ''}" data-seat="${seat.id}">
        ${app.avatar(seat, 'sm')}<span class="fl-pname">${esc(seat.name)}</span>
        <b>${game.scores[seat.id]}</b><small title="Plättchen übrig">${game.turnsLeft[seat.id]}×</small>
      </div>`).join('');

    let status = '';
    if (move) {
      const who = esc(app.seatName(move.seatId));
      status = move.cell === null ? `${who} setzt aus – nichts passte. `
        : `${who}: +${move.points} ${move.points === 1 ? 'Punkt' : 'Punkte'}${move.closed ? ' – Gebiet abgeschlossen!' : ''} · `;
    }
    if (over) status = 'Die Landschaft ist fertig.';
    else if (act) status += app.sharedDevice() ? `${esc(app.seatName(game.currentSeatId))} ist dran.` : 'Du bist dran.';
    else status += `${esc(app.seatName(game.currentSeatId))} ist dran.`;
    $('fl-status').innerHTML = status;

    const chosen = act && hand ? turned(game.hands[hand.id][selected], turns[selected]) : null;
    $('fl-board').style.setProperty('--size', game.size);
    $('fl-board').innerHTML = game.board.map((code, cell) => {
      const x = cell % game.size;
      const y = Math.floor(cell / game.size);
      const place = `${'ABCDEFGHI'[x]}${y + 1}`;
      if (code) {
        const plus = cell === fresh ? `<em class="fl-plus">+${move.points}</em>` : '';
        return `<div class="fl-cell full ${cell === fresh ? 'fresh' : ''}" data-cell="${cell}">${tile(code)}${plus}</div>`;
      }
      if (cell in open) {
        const ghost = cell === target ? tile(chosen, 'ghost') : '';
        return `<button type="button" class="fl-cell ok ${cell === target ? 'target' : ''}" data-cell="${cell}" aria-label="${place}: hier anlegen">${ghost}</button>`;
      }
      return `<div class="fl-cell" data-cell="${cell}"></div>`;
    }).join('');

    if (!hand || over) {
      $('fl-hand').innerHTML = '';
      return;
    }
    const codes = game.hands[hand.id];
    const anywhere = act && game.options[selected].some((cells) => Object.keys(cells).length);
    const hint = !act ? 'Deine Plättchen für den nächsten Zug.'
      : target !== null ? ''
      : Object.keys(open).length ? 'Tippe ein leuchtendes Feld an.'
      : anywhere ? 'So passt es nirgends – dreh das Plättchen.'
      : 'Dieses Plättchen passt gerade nirgends – nimm ein anderes.';
    $('fl-hand').innerHTML = `
      <div class="fl-tiles ${act ? '' : 'waiting'}">
        ${codes.map((code, i) => `<button type="button" class="fl-pick ${act && i === selected ? 'sel' : ''}" data-pick="${i}" ${act ? '' : 'disabled'}
          aria-label="Plättchen ${i + 1}${act && i === selected ? ' (gewählt – antippen dreht)' : ''}">${tile(turned(code, act ? turns[i] : 0))}</button>`).join('')}
      </div>
      <div class="fl-buttons">
        <button class="btn" id="fl-rotate" ${act ? '' : 'disabled'}>Drehen ↻</button>
        <button class="btn primary" id="fl-place" ${target === null ? 'disabled' : ''}>${target === null ? 'Legen' : `Legen · +${open[target]}`}</button>
      </div>
      <p class="hint fl-hint">${hint}</p>`;
  }

  function rotate() {
    turns[selected] = (turns[selected] + 1) % 4;
    draw();
  }

  function bind(root) {
    root.addEventListener('click', (event) => {
      if (!game) return;
      const cell = event.target.closest('.fl-cell.ok');
      if (cell) {
        target = Number(cell.dataset.cell);
        return draw();
      }
      const pick = event.target.closest('.fl-pick');
      if (pick) {
        const index = Number(pick.dataset.pick);
        if (index === selected) return rotate();
        selected = index;
        return draw();
      }
      if (event.target.closest('#fl-rotate')) return rotate();
      if (event.target.closest('#fl-place') && target !== null) {
        app.move('place', { tile: selected, rotation: turns[selected], cell: target });
      }
    });
  }

  Sammlung.registerGame({
    id: 'flickenland',
    title: 'Flickenland',
    art: '<span class="fl-art"><i class="a"></i><i class="b"></i><i class="c"></i><i class="d"></i></span>',
    rules: RULES,
    unit: 'Punkte',
    soloHint: 'Du allein – wie viele Punkte holst du aus der Landschaft?',
    modeTexts: {
      alone: { text: 'Du allein auf Punktejagd – in aller Ruhe.' },
      solo: { text: 'Du gegen Computer-Gegner, die jeden Punkt mitnehmen.' },
    },

    mount(root, appRef) {
      app = appRef;
      root.innerHTML = TEMPLATE;
      bind(root);
    },

    render(state, appRef) {
      app = appRef;
      game = state.game;
      const seq = game.lastMove?.seq ?? null;
      const key = `${seq}:${game.currentSeatId}`;
      if (key !== turnKey) {
        turnKey = key;
        selected = 0;
        turns = [0, 0, 0];
        target = null;
      }
      if (seq !== lastSeq) {
        if (seq !== null && lastSeq !== undefined) freshUntil = Date.now() + 1300;
        lastSeq = seq;
        if (game.phase === 'finished' && seq !== null) {
          finishAt = Date.now() + 1300;
          setTimeout(() => app.finishReady(), 1350);
        }
      }
      draw();
    },

    holdFinish: () => Date.now() < finishAt,

    reset() {
      game = null;
      turnKey = null;
      lastSeq = null;
      target = null;
      finishAt = 0;
    },
  });
})();
