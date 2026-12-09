/* global Sammlung */
// Spielmodul „Flickenland“: zeichnet Landschaft und Hand und schickt das gelegte Plättchen.
// Welche Felder erlaubt sind und was sie bringen, rechnet der Server (game.options).

(() => {
  const RULES = `
    <ul>
      <li><b>Ziel:</b> Gemeinsam wächst eine Landschaft – wer mit seinen Figuren die meisten Punkte holt, gewinnt.</li>
      <li><b>Plättchen:</b> Jede Kante zeigt <b>Wiese</b>, <b>Burg</b> oder einen <b>Weg</b>. Du hast immer drei auf der Hand.
        Bäume, Teiche und Blumen sind nur Verzierung.</li>
      <li><b>Legen:</b> Wähle ein Plättchen, drehe es und lege es neben ein liegendes – auch dort dreht ein Tipp es weiter. Alle Kanten, die sich berühren, müssen dasselbe zeigen.</li>
      <li><b>Figur:</b> Danach darfst du <b>eine</b> deiner fünf Figuren auf das gelegte Plättchen stellen – in die Burg, auf den Weg,
        auf die Wiese oder ins Kloster: Nach „Legen“ zeigt die Landschaft es groß – tippe auf die Stelle (nochmal tippen nimmt die Figur weg) und bestätige mit dem Häkchen an der Ecke – mit oder ohne Figur. Das geht nur, wenn in diesem Gebiet noch keine Figur steht.</li>
      <li><b>Weg:</b> Hat ein Weg zwei Enden, bringt er <b>1 Punkt je Plättchen</b>. An einer <b>Kreuzung</b> endet jeder Weg – du setzt auf einen der Wege, nicht auf die Kreuzung.</li>
      <li><b>Wiese:</b> Wege und Burgen teilen die Wiese. Jede Wiesenfläche eines Plättchens ist eine eigene Stelle – etwa links und rechts vom Weg.</li>
      <li><b>Burg:</b> Ist eine Burg rundum geschlossen, bringt sie <b>2 Punkte je Plättchen</b> und <b>2 für jeden Turm</b> darin.</li>
      <li><b>Kloster:</b> Ist es rundum von acht Plättchen umgeben, bringt es <b>9 Punkte</b>.</li>
      <li><b>Zurück:</b> Nach einer Wertung kommt die Figur zurück zu dir. Stehen mehrere Figuren im selben Gebiet,
        bekommt die Punkte, wer dort die meisten hat – bei Gleichstand alle.</li>
      <li><b>Am Schluss</b> zählt auch Unfertiges: Wege 1 Punkt je Plättchen, offene Burgen nur 1 Punkt je Plättchen und Turm,
        Klöster 1 Punkt für sich und jedes Plättchen drumherum, Wiesen 1 Punkt je zwei Plättchen.</li>
      <li><b>Nichts passt?</b> Dann wird deine Hand automatisch getauscht.</li>
      <li><b>Ende:</b> Wenn alle ihre Plättchen gelegt haben.</li>
    </ul>`;

  const TEMPLATE = `
    <div class="fl-layout">
      <div class="fl-players" id="fl-players"></div>
      <p class="fl-status" id="fl-status" role="status"></p>
      <div class="fl-frame">
        <div class="fl-board" id="fl-board"><div class="fl-map" id="fl-map"></div></div>
        <button type="button" class="chip fl-zoom" id="fl-zoom" hidden></button>
        <div class="fl-zoomed" id="fl-zoomed" role="group" aria-label="Figur setzen" hidden></div>
      </div>
      <div class="fl-hand" id="fl-hand"></div>
      <div class="sync-veil" role="status">Verbinde …</div>
    </div>`;

  const NAMES = ['Wiese', 'Burg', 'Weg', 'Kloster'];
  /** Wohin die Figur kommt bzw. wo sie steht – je Gelände. */
  const ONTO = ['auf die Wiese', 'in die Burg', 'auf den Weg', 'ins Kloster'];
  const AT = ['auf der Wiese', 'in der Burg', 'auf dem Weg', 'im Kloster'];
  const FROM = ['von der Wiese', 'aus der Burg', 'vom Weg', 'aus dem Kloster'];
  /** Kleinste Feldgröße (px) in der Nahansicht – darunter wird gescrollt. */
  const NEAR = 46;
  let overview = false;
  let revealKey = null;
  let app;
  let game;
  /** Auswahl für den laufenden Zug */
  let turnKey = null;
  let selected = 0;
  let turns = [0, 0, 0];
  let target = null;
  /** Figurenwahl: Das Plättchen liegt schon auf dem Zielfeld, die Landschaft zeigt es groß mit den freien Stellen. */
  let choosing = false;
  /** Die Figurenwahl wurde gerade geöffnet: einmal heranzoomen */
  let zoomIn = false;
  /** Vorläufig gesetzte Figur (Kantengruppe, -1 = Kloster) oder null = ohne Figur; gilt erst mit dem Bestätigen. */
  let figure = null;
  /** Hinweis nach einem Dreh-Versuch, wenn das Plättchen nur so herum passt (Text) – sonst null */
  let oneWay = null;
  /** Ab wann Bestätigen/„Zurück“ reagieren – ein Doppeltipp auf „Legen“ soll nicht gleich weiterschalten. */
  let armedAt = 0;
  const ARM_MS = 300;
  let sentAt = 0;
  /** Letzte Drehung des gewählten Plättchens: welches, um wie viele Vierteldrehungen, wann – für die Animation */
  let spun = { index: -1, steps: 0, at: 0 };
  const SPIN_MS = 240;
  let lastSeq = null;
  let freshUntil = 0;
  let finishAt = 0;

  const $ = (id) => document.getElementById(id);
  const esc = (value) => app.esc(value);

  /** Dreht die Kanten eines Plättchens (vier Kanten + Mitte + Zusatz) im Uhrzeigersinn. */
  const turned = (code, n) => [0, 1, 2, 3].map((i) => code[(i - n + 8) % 4]).join('') + code.slice(4);

  /** Punkt aus der Sicht der oberen Kante auf die Kante `side` drehen (0 oben, 1 rechts, 2 unten, 3 links). */
  const spin = (x, y, side) => [[x, y], [100 - y, x], [100 - x, 100 - y], [y, 100 - x]][side];
  const tree = ([x, y]) => `<circle class="tree" cx="${x}" cy="${y}" r="7"/><circle class="tree-hi" cx="${x - 2}" cy="${y - 2.5}" r="2.8"/>`;
  const pond = ([x, y]) => `<ellipse class="pond" cx="${x}" cy="${y}" rx="10" ry="6.5"/><path class="wave" d="M${x - 5},${y} q2.5,-3 5,0 t5,0"/>`;
  const flowers = ([x, y]) => [[-5, 2], [1, -4], [6, 3]].map(([dx, dy], n) => `<circle class="bloom b${n}" cx="${x + dx}" cy="${y + dy}" r="2.2"/>`).join('');
  const house = ([x, y], k = 1) => `<rect class="wall" x="${x - 6 * k}" y="${y - 2 * k}" width="${12 * k}" height="${8 * k}"/>`
    + `<path class="roof" d="M${x - 8.5 * k},${y - 1.5 * k} L${x},${y - 9.5 * k} L${x + 8.5 * k},${y - 1.5 * k}Z"/>`;
  const tower = ([x, y]) => `<path class="stone" d="M${x - 8},${y + 10} V${y - 9} h4 v3.5 h4 v-3.5 h4 v3.5 h4 V${y + 10}Z"/>`
    + `<rect class="gate" x="${x - 2.5}" y="${y + 2}" width="5" height="8" rx="2.5"/>`
    + `<path class="pole" d="M${x},${y - 9} V${y - 22}"/><path class="banner" d="M${x},${y - 22} l11,3.5 l-11,3.5Z"/>`;
  const cloister = ([x, y]) => `<rect class="wall" x="${x - 17}" y="${y - 4}" width="24" height="17"/>`
    + `<path class="abbey" d="M${x - 20},${y - 3} L${x - 5},${y - 15} L${x + 10},${y - 3}Z"/>`
    + `<rect class="wall" x="${x + 5}" y="${y - 14}" width="12" height="27"/><path class="abbey" d="M${x + 3},${y - 13} L${x + 11},${y - 25} L${x + 19},${y - 13}Z"/>`
    + `<path class="pole" d="M${x + 11},${y - 25} v-7 m-3,2.5 h6"/><rect class="gate" x="${x - 8}" y="${y + 4}" width="6" height="9" rx="3"/>`;
  /** Spielfigur in der Farbe ihres Platzes. */
  const pawn = ([x, y], color, extra = '') => `<g class="pawn ${extra}" style="--c:${color}"><path d="M${x - 9},${y + 11} Q${x - 9},${y - 1} ${x - 3.5},${y - 3} `
    + `A6.5,6.5 0 1 1 ${x + 3.5},${y - 3} Q${x + 9},${y - 1} ${x + 9},${y + 11}Z"/></g>`;
  /** Dieselbe Figur als kleines Symbol (Vorrat, Markierung in der Großansicht). */
  const pawnIcon = (extra = '') => `<svg class="fl-pawn ${extra}" viewBox="0 -6 24 30" aria-hidden="true"><path d="M3,22 Q3,10 8.5,8 A6.5,6.5 0 1 1 15.5,8 Q21,10 21,22Z"/></svg>`;
  /**
   * Wo eine Figur auf dem Plättchen steht – mitten auf ihrem Gelände.
   * `kind`: 0 Wiese, 1 Burg, 2 Weg, 3 Kloster; `at`: Kanten (Weg, Burg) bzw. halbe Kanten (Wiese, im
   * Uhrzeigersinn ab oben links).
   */
  function stand(kind, at, code) {
    const edges = [...(code || '0000').slice(0, 4)].map(Number);
    const cloister = code?.[5] === 'K';
    /** Erste von zwei Kanten über Eck (im Uhrzeigersinn). */
    const corner = (a, b) => ((a + 1) % 4 === b ? a : b);
    if (kind === 3) return [50, 52];
    if (kind === 2) {
      if (at.length === 1) return spin(50, 20, at[0]);
      return (at[1] - at[0]) % 2 === 0 ? [50, 50] : spin(64, 36, corner(at[0], at[1]));
    }
    if (kind === 1) {
      if (at.length === 1) return spin(50, 17, at[0]);
      if (at.length === 2 && (at[1] - at[0]) % 2 === 1) return spin(76, 24, corner(at[0], at[1]));
      // der Turm steht in der Mitte – die Figur daneben
      return code?.[5] === 'T' ? spin(50, 22, at[0]) : [50, 50];
    }
    // Wiese: am liebsten an einer ganzen Wiesenkante, sonst in einer Ecke, sonst im schmalen Streifen
    const has = (slot) => at.includes((slot + 8) % 8);
    const full = [0, 1, 2, 3].filter((i) => edges[i] === 0 && has(2 * i) && has(2 * i + 1));
    if (full.length === 4) return cloister ? [20, 80] : [50, 50];
    if (full.length === 2 && (full[1] - full[0]) % 2 === 1) return spin(80, 20, corner(full[0], full[1]));
    if (full.length) return spin(50, 17, full.find((i) => full.includes((i + 1) % 4) && full.includes((i + 3) % 4)) ?? full[0]);
    const nook = [0, 1, 2, 3].find((i) => has(2 * i + 1) && has(2 * i + 2));
    if (nook !== undefined) return spin(79, 21, nook);
    return spin(at[0] % 2 ? 75 : 25, 17, at[0] >> 1);
  }
  /** Die Lage in Worten: „oben links“, „Mitte“ … */
  function placeName([x, y]) {
    const words = [y < 38 ? 'oben' : y > 62 ? 'unten' : '', x < 38 ? 'links' : x > 62 ? 'rechts' : ''].filter(Boolean);
    return words.join(' ') || 'Mitte';
  }

  /** Kleine Zufallszahl aus einem Text – dieselbe Verzierung für dasselbe Plättchen, egal wie es gedreht ist. */
  function hash(text) {
    let h = 7;
    for (const ch of text) h = (h * 31 + ch.charCodeAt(0)) % 9973;
    return h;
  }

  /** Zeichnet ein Plättchen (vier Kanten + Mitte + Zusatz) als kleines Landschaftsbild; `over` kommt obendrauf. */
  function picture(code, over = '') {
    const edges = [...code.slice(0, 4)].map(Number);
    const center = Number(code[4]);
    let out = '<rect class="t0" width="100" height="100"/>';

    // Burg: von jeder Burgkante wölbt sich die Mauer ins Plättchen; über Eck und durch die Mitte verbunden
    const castle = [0, 1, 2, 3].filter((i) => edges[i] === 1);
    if (castle.length) {
      const deep = center === 1;
      let shapes = '';
      if (castle.length === 4) shapes = '<rect x="-6" y="-6" width="112" height="112"/>';
      else {
        for (const i of castle) {
          shapes += `<path transform="rotate(${90 * i} 50 50)" d="M0,-6 L100,-6 L100,0 Q50,${deep ? 108 : 66} 0,0Z"/>`;
          if (edges[(i + 1) % 4] === 1) shapes += `<path transform="rotate(${90 * i} 50 50)" d="M0,-6 L106,-6 L106,100 L100,100 Q${deep ? '38,62' : '58,42'} 0,0Z"/>`;
        }
        if (deep) shapes += '<circle cx="50" cy="50" r="24"/>';
      }
      // erst die Mauer (dicker Rand), darüber die Fläche – so bleibt nur der äußere Umriss als Mauer stehen
      out += `<g class="rampart">${shapes}</g><g class="t1">${shapes}</g>`;
    }

    // Wege: von der Kantenmitte zur Mitte; über Eck als Bogen; sonst endet der Weg auf einem Platz
    const roads = [0, 1, 2, 3].filter((i) => edges[i] === 2);
    let road = '';
    let ends = '';
    const line = (i, to) => {
      const [x1, y1] = spin(50, 0, i);
      const [x2, y2] = spin(50, to, i);
      road += `M${x1},${y1} L${x2},${y2}`;
    };
    const bend = (i) => {
      const [x1, y1] = spin(50, 0, i);
      const [x2, y2] = spin(100, 50, i);
      const [cx, cy] = spin(54, 46, i);
      road += `M${x1},${y1} Q${cx},${cy} ${x2},${y2}`;
    };
    if (roads.length === 2 && (roads[1] - roads[0]) % 2 === 1) bend(roads[0] === 0 && roads[1] === 3 ? 3 : roads[0]);
    else if (center === 2) {
      for (const i of roads) line(i, 50);
      if (roads.length > 2) ends += '<circle class="plaza" cx="50" cy="50" r="9"/>';
    } else {
      for (const i of roads) {
        if (edges[(i + 1) % 4] === 2) bend(i);
        else if (edges[(i + 3) % 4] !== 2) {
          line(i, code[5] === 'K' ? 40 : 30);
          if (center === 0 && code[5] !== 'K') ends += `<circle class="plaza" cx="${spin(50, 31, i)[0]}" cy="${spin(50, 31, i)[1]}" r="7"/>`;
        }
      }
    }
    if (road) out += `<path class="road-rim" d="${road}"/><path class="road" d="${road}"/>${ends}`;

    // Häuser und Turm in der Burg
    for (const i of castle) out += house(spin(34, 15, i)) + house(spin(66, 14, i));
    if (code[5] === 'T') out += tower([50, 54]);

    // Verzierung der Wiese: in den Ecken zwischen zwei Wiesenkanten, je Plättchen immer gleich
    const turnsOf = [0, 1, 2, 3].map((n) => [0, 1, 2, 3].map((i) => edges[(i + n) % 4]).join(''));
    const base = Math.min(...turnsOf.map(Number));
    const shift = turnsOf.findIndex((t) => Number(t) === base);
    for (let i = 0; i < 4; i++) {
      if (edges[i] !== 0 || edges[(i + 3) % 4] !== 0) continue;
      const roll = hash(`${base}:${(i - shift + 4) % 4}`) % 10;
      const spot = spin(15, 15, i);
      out += roll < 3 ? tree(spot) : roll < 5 ? tree(spin(11, 17, i)) + tree(spin(22, 11, i)) : roll === 5 ? pond(spot) : roll === 6 ? flowers(spot) : '';
    }
    if (code[5] === 'K') out += cloister([50, 52]);
    else if (center === 0 && !roads.length && castle.length < 2) out += hash(`${base}:m`) % 2 ? pond([50, 54]) : tree([44, 52]) + tree([57, 56]) + tree([50, 44]);
    return `<svg class="fl-svg" viewBox="0 0 100 100" aria-hidden="true">${out}${over}</svg>`;
  }

  /** `style` z. B. für die Dreh-Animation (siehe whirl). */
  function tile(code, extra = '', over = '', style = '') {
    const label = `Oben ${NAMES[code[0]]}, rechts ${NAMES[code[1]]}, unten ${NAMES[code[2]]}, links ${NAMES[code[3]]}`
      + (code[5] === 'K' ? ', mit Kloster' : code[5] === 'T' ? ', mit Turm' : '');
    return `<span class="fl-tile ${extra}" role="img" aria-label="${label}" data-code="${code}"${style ? ` style="${style}"` : ''}>${picture(code, over)}</span>`;
  }

  /** Wessen Hand dieses Gerät zeigt: wer dran ist (falls er hier sitzt), sonst der eigene Platz. */
  function handSeat() {
    const own = game.seats.filter((s) => !s.bot && s.ownerId === app.clientId);
    return own.find((s) => s.id === game.currentSeatId) ?? own[0] ?? null;
  }

  const myTurn = () => game.phase === 'playing' && app.canAct();
  const options = () => (myTurn() ? game.options?.[selected]?.[turns[selected]] ?? {} : {});

  /** „3 Punkte“ */
  const pts = (n) => `${n} ${n === 1 ? 'Punkt' : 'Punkte'}`;
  /** Wertungen als Text: „Anna +6 (Burg)“ */
  const gainsText = (gains) => gains.map((g) => `${esc(app.seatName(g.seatId))} +${g.points} (${NAMES[g.kind]})`).join(', ');
  /** Zusatz für eine Stelle, wenn es das Gelände auf dem Plättchen mehrfach gibt: „ (oben)“. */
  function sideNote(spot, all, code) {
    const twice = all.filter((other) => other[1] === spot[1]).length > 1;
    return twice ? ` (${placeName(stand(spot[1], spot[2], code))})` : '';
  }

  /** Fünf Figuren eines Platzes: freie voll, gesetzte nur als Umriss; `going` = eine ist für diesen Zug vorgemerkt. */
  function pawnRow(seatId, going = false) {
    const free = game.figuresLeft[seatId];
    const placed = game.figures.filter((f) => f[2] === seatId).length;
    let out = '';
    for (let i = 0; i < free + placed; i++) out += pawnIcon(i >= free ? 'out' : going && i === free - 1 ? 'free going' : 'free');
    return { free, placed, icons: out, label: `${free} ${free === 1 ? 'Figur' : 'Figuren'} frei, ${placed} gesetzt` };
  }

  function draw() {
    if (!game?.board.length) return;
    const over = game.phase === 'finished';
    const act = myTurn();
    const open = options();
    if (target !== null && !(target in open)) target = null;
    const spots = target === null ? [] : open[target];
    if (target === null) choosing = false;
    if (!choosing || !spots.some((spot) => spot[0] === figure)) figure = null;
    const set = figure === null ? null : spots.find((spot) => spot[0] === figure);
    const canTurn = target !== null && nextFit() !== null;
    // Läuft gerade eine Drehung? Dann dreht sich das gewählte Plättchen überall (Hand, Vorschau, groß) aus der alten Lage herein.
    // Wird mittendrin neu gezeichnet, setzt die negative Verzögerung die Animation an derselben Stelle fort – nichts springt.
    const spinFor = Date.now() - spun.at;
    const whirl = act && spun.index === selected && spinFor < SPIN_MS ? `--spin:${-90 * spun.steps}deg;animation-delay:${-spinFor}ms` : '';
    const spinClass = whirl ? 'spin' : '';
    const lying = new Map(game.board.map(([x, y, code]) => [`${x},${y}`, code]));
    const figureAt = new Map(game.figures.map(([x, y, seatId, kind, at]) => [`${x},${y}`, pawn(stand(kind, at, lying.get(`${x},${y}`)), app.seatColor(seatId))]));
    const hand = handSeat();
    const move = game.lastMove;
    const fresh = move && Date.now() < freshUntil ? move.cell : null;

    $('fl-players').innerHTML = game.seats.map((seat) => `
      <div class="fl-player ${seat.id === game.currentSeatId ? 'on' : ''}" data-seat="${seat.id}" style="--c:${app.seatColor(seat.id)}">
        ${app.avatar(seat, 'sm')}<span class="fl-pname">${esc(seat.name)}</span>
        <b>${game.scores[seat.id]}</b>
        <small title="Plättchen übrig">${game.turnsLeft[seat.id]}×</small>
        <span class="fl-figs" role="img" title="${pawnRow(seat.id).label}" aria-label="${pawnRow(seat.id).label}">${pawnRow(seat.id).icons}</span>
      </div>`).join('');

    let status = '';
    if (move) {
      const who = esc(app.seatName(move.seatId));
      status = move.cell === null ? `${who} setzt aus – nichts passte. `
        : move.gains.length ? `Gewertet: ${gainsText(move.gains)} · `
        : `${who} legt${move.figure ? ' und setzt eine Figur' : ''}. `;
    }
    if (over) status = game.finale.length ? `Schlusswertung: ${gainsText(game.finale)}` : 'Die Landschaft ist fertig.';
    else if (act) status += app.sharedDevice() ? `${esc(app.seatName(game.currentSeatId))} ist dran.` : 'Du bist dran.';
    else status += `${esc(app.seatName(game.currentSeatId))} ist dran.`;
    $('fl-status').innerHTML = status;

    const chosen = act && hand ? turned(game.hands[hand.id][selected], turns[selected]) : null;
    // Ausschnitt: alle Plättchen plus ein Feld Rand ringsum
    const xs = game.board.map((t) => t[0]);
    const ys = game.board.map((t) => t[1]);
    const minX = Math.min(...xs) - 1;
    const minY = Math.min(...ys) - 1;
    const cols = Math.max(...xs) + 1 - minX + 1;
    const rows = Math.max(...ys) + 1 - minY + 1;
    const board = $('fl-board');
    const room = (board.clientWidth || 340) - 16;
    const fit = Math.floor(Math.min(room / cols, ((board.clientHeight || 340) - 16) / rows)) - 2;
    const cellSize = Math.min(72, overview ? Math.max(12, fit) : Math.max(NEAR, fit));
    $('fl-zoom').hidden = fit >= NEAR || choosing;
    $('fl-zoom').textContent = overview ? 'Nah ran' : 'Übersicht';
    const where = (x, y) => `grid-column:${x - minX + 1};grid-row:${y - minY + 1}`;
    const map = $('fl-map');
    map.style.setProperty('--cell', `${cellSize}px`);
    map.style.gridTemplateColumns = `repeat(${cols}, var(--cell))`;
    map.style.gridTemplateRows = `repeat(${rows}, var(--cell))`;
    map.innerHTML = game.board.map(([x, y, code]) => {
      const cell = `${x},${y}`;
      const sum = cell === fresh ? move.gains.reduce((total, g) => total + g.points, 0) : 0;
      const plus = sum ? `<em class="fl-plus">+${sum}</em>` : '';
      return `<div class="fl-cell full ${cell === fresh ? 'fresh' : ''}" data-cell="${cell}" style="${where(x, y)}">${tile(code, '', figureAt.get(cell) ?? '')}${plus}</div>`;
    }).join('') + Object.keys(open).map((cell) => {
      const [x, y] = cell.split(',').map(Number);
      const ghost = cell === target ? tile(chosen, `ghost ${spinClass}`, '', whirl) : '';
      const label = cell !== target ? 'Hier anlegen' : canTurn ? 'Plättchen liegt hier – antippen dreht es' : 'Plättchen liegt hier';
      return `<button type="button" class="fl-cell ok ${cell === target ? 'target' : ''}" data-cell="${cell}" style="${where(x, y)}" aria-label="${label}">${ghost}</button>`;
    }).join('');
    // Nach einem Zug das neue Plättchen in den Blick holen (nicht bei jedem Drehen – wer scrollt, behält seinen Ausschnitt)
    const key = `${turnKey}:${overview}`;
    if (key !== revealKey) {
      revealKey = key;
      const focus = map.querySelector('.fl-cell.fresh') ?? map.querySelector('.fl-cell.ok') ?? map.querySelector('.fl-cell.full');
      if (focus) {
        board.scrollLeft = map.offsetLeft + focus.offsetLeft + focus.offsetWidth / 2 - board.clientWidth / 2;
        board.scrollTop = map.offsetTop + focus.offsetTop + focus.offsetHeight / 2 - board.clientHeight / 2;
      }
    }

    // Figurenwahl: Ausschnitt der Landschaft um das abgelegte Plättchen, groß über der Landschaft.
    // Die freien Stellen sind Knöpfe direkt auf dem Bild; die Nachbarn bleiben angeschnitten sichtbar.
    const armed = Date.now() >= armedAt;
    const zoom = $('fl-zoomed');
    zoom.hidden = !choosing;
    board.inert = choosing;
    if (choosing) {
      const [tx, ty] = target.split(',').map(Number);
      const codeAt = new Map(game.board.map(([x, y, code]) => [`${x},${y}`, code]));
      const size = Math.round(Math.min(board.clientWidth * 0.56, board.clientHeight * 0.62));
      const marks = spots.map((spot) => {
        const on = spot === set;
        const [x, y] = stand(spot[1], spot[2], chosen);
        const label = on ? `Figur ${FROM[spot[1]]}${sideNote(spot, spots, chosen)} nehmen` : `Figur ${ONTO[spot[1]]}${sideNote(spot, spots, chosen)}`;
        return `<button type="button" class="fl-spot ${on ? 'on' : set ? 'off' : ''}" data-spot="${spot[0]}" data-kind="${NAMES[spot[1]]}" style="left:${x}%;top:${y}%"
          aria-pressed="${on}" aria-label="${label}" title="${label}">${pawnIcon()}</button>`;
      }).join('') + (canTurn ? '<button type="button" class="fl-corner fl-zturn" id="fl-zturn" aria-label="Plättchen drehen" title="Plättchen drehen">↻</button>' : '')
        // Bestätigen als Häkchen an der Ecke; das Abzeichen zeigt die Figur – durchgestrichen = ohne Figur
        + `<button type="button" class="fl-corner fl-confirm ${set ? 'with' : ''}" id="fl-confirm" ${armed ? '' : 'disabled'}
          aria-label="${set ? 'Mit Figur legen' : 'Ohne Figur legen'}" title="${set ? 'Mit Figur legen' : 'Ohne Figur legen'}">
          <svg class="fl-check" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg><span class="fl-cbadge ${set ? '' : 'none'}">${pawnIcon()}</span></button>`;
      let cells = '';
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const key = `${tx + dx},${ty + dy}`;
          cells += !dx && !dy ? `<div class="fl-zcell main ${whirl ? 'turning' : ''}" id="fl-big" style="--left:${Math.max(0, SPIN_MS - spinFor)}ms">${tile(chosen, spinClass, '', whirl)}${marks}</div>`
            : `<div class="fl-zcell">${codeAt.has(key) ? tile(codeAt.get(key), '', figureAt.get(key) ?? '') : ''}</div>`;
        }
      }
      // Heranzoomen: Start ist das Zielfeld in der Landschaft (Lage und Größe), Ende die Mitte des Rahmens
      let from = '--dx:0px;--dy:0px;--k:1;';
      const cellEl = map.querySelector('.fl-cell.target');
      if (zoomIn && cellEl) {
        const a = cellEl.getBoundingClientRect();
        const b = board.getBoundingClientRect();
        from = `--dx:${Math.round(a.left + a.width / 2 - b.left - b.width / 2)}px;--dy:${Math.round(a.top + a.height / 2 - b.top - b.height / 2)}px;--k:${(a.width / size).toFixed(3)};`;
      }
      const html = `<div class="fl-zgrid in" style="--z:${size}px;--c:${app.seatColor(game.currentSeatId)};${from}">${cells}</div>`;
      // Nur neu aufbauen, wenn sich etwas geändert hat – sonst finge das Heranzoomen von vorn an
      const key = JSON.stringify([target, chosen, spots, figure, canTurn, armed, size, game.board.length, game.figures.length]);
      if (zoomIn || zoom.dataset.key !== key) {
        // der Fokus bleibt auf demselben Knopf (Tastatur, Screenreader)
        const active = zoom.contains(document.activeElement) ? document.activeElement : null;
        const again = !active ? null : active.id ? `#${active.id}` : `.fl-spot[data-spot="${active.dataset.spot}"]`;
        zoom.innerHTML = html;
        if (again) zoom.querySelector(`${again}:not([disabled])`)?.focus();
      }
      zoom.dataset.key = key;
      zoomIn = false;
    } else {
      zoom.innerHTML = '';
      zoom.dataset.key = '';
    }

    if (!hand || over) {
      $('fl-hand').innerHTML = '';
      return;
    }
    const codes = game.hands[hand.id];
    const anywhere = act && game.options[selected].some((cells) => Object.keys(cells).length);
    const hint = !act ? 'Deine Plättchen für den nächsten Zug.'
      : oneWay ? oneWay
      : set ? 'Passt so? Dann aufs Häkchen. Nochmal antippen nimmt die Figur weg.'
      : choosing ? (spots.length ? 'Tippe auf eine Stelle für eine Figur – oder gleich aufs Häkchen: ohne Figur.' : 'Hier ist kein Platz für eine Figur frei – das Häkchen legt.')
      : target !== null ? (canTurn ? 'Antippen dreht das Plättchen. ' : '') + (spots.length ? 'Nach „Legen“ kannst du eine Figur setzen.'
        : game.figuresLeft[game.currentSeatId] ? 'Hier ist kein Platz für eine Figur frei.' : 'Alle deine Figuren stehen schon in der Landschaft.')
      : Object.keys(open).length ? 'Tippe ein leuchtendes Feld an.'
      : anywhere ? 'So passt es nirgends – dreh das Plättchen.'
      : 'Dieses Plättchen passt gerade nirgends – nimm ein anderes.';
    // Vorrat: die eigene Reihe groß mit Zahlen, die der anderen klein daneben
    const own = pawnRow(hand.id, set !== null && hand.id === game.currentSeatId);
    const others = game.seats.filter((seat) => seat.id !== hand.id).map((seat) => {
      const row = pawnRow(seat.id);
      return `<span class="fl-res" data-seat="${seat.id}" role="img" style="--c:${app.seatColor(seat.id)}" title="${esc(seat.name)}: ${row.label}"
        aria-label="${esc(seat.name)}: ${row.label}">${app.avatar(seat, 'sm')}${row.icons}</span>`;
    }).join('');
    const free = act && !choosing;
    $('fl-hand').innerHTML = `
      <div class="fl-tiles ${free ? '' : 'waiting'}">
        ${codes.map((code, i) => {
          const dead = act && fitTurn(i, 0) === null;
          return `<button type="button" class="fl-pick ${act && i === selected ? 'sel' : ''} ${dead ? 'dead' : ''}" data-pick="${i}" ${free ? '' : 'disabled'}
            aria-label="Plättchen ${i + 1}${dead ? ' – passt gerade nirgends' : ''}${free && i === selected && !dead ? ' (gewählt – antippen dreht)' : ''}">${
            tile(turned(code, act ? turns[i] : 0), i === selected ? spinClass : '', '', i === selected ? whirl : '')}${dead ? '<span class="fl-dead" aria-hidden="true" title="Passt gerade nirgends">✕</span>' : ''}</button>`;
        }).join('')}
      </div>
      <div class="fl-buttons">
        ${choosing ? `<button class="btn fl-back" id="fl-back" ${armed ? '' : 'disabled'}>Zurück</button>
        <p class="fl-zask ${set ? 'set' : ''}" id="fl-zask" style="--c:${app.seatColor(game.currentSeatId)}">${set ? pawnIcon() : ''}<span>${
          set ? `Figur steht ${AT[set[1]]}${sideNote(set, spots, chosen)}` : spots.length ? 'Noch keine Figur' : 'Hier ist keine Stelle frei'}</span></p>`
        : `<button class="btn" id="fl-rotate" ${act ? '' : 'disabled'}>Drehen ↻</button>
        <button class="btn primary" id="fl-place" ${target === null ? 'disabled' : ''}>Legen</button>`}
      </div>
      <p class="hint fl-hint">${hint}</p>
      <div class="fl-reserve">
        <span class="fl-res own" data-seat="${hand.id}" style="--c:${app.seatColor(hand.id)}">
          <span class="fl-res-icons" role="img" aria-label="${app.sharedDevice() ? esc(hand.name) : 'Deine Figuren'}: ${own.label}">${own.icons}</span>
          <span class="fl-res-text" aria-hidden="true"><b>${own.free} frei</b> · ${own.placed} gesetzt</span>
        </span>
        ${others}
      </div>`;
  }

  /** Erste Drehung ab `from`, in der Handplättchen `index` irgendwo passt – oder null, wenn es nirgends passt. */
  function fitTurn(index, from) {
    for (let n = 0; n < 4; n++) {
      const turn = (from + n) % 4;
      if (Object.keys(game.options?.[index]?.[turn] ?? {}).length) return turn;
    }
    return null;
  }

  /** Zugbeginn: das erste Plättchen wählen, das irgendwo passt – alle gleich so gedreht, dass sie passen. */
  function preselect() {
    turns = [0, 1, 2].map((i) => fitTurn(i, 0) ?? 0);
    selected = Math.max(0, [0, 1, 2].findIndex((i) => fitTurn(i, 0) !== null));
  }

  /** Merkt für die Animation, dass das gewählte Plättchen eben von der Drehung `from` weitergedreht wurde. */
  function whirlFrom(from) {
    const steps = (turns[selected] - from + 4) % 4;
    if (steps) spun = { index: selected, steps, at: Date.now() };
  }

  /** Dreht das gewählte Handplättchen weiter; Drehungen, die nirgends passen, werden übersprungen. */
  function rotate() {
    const code = game.hands[game.currentSeatId]?.[selected] ?? '';
    const now = turns[selected];
    if (fitTurn(selected, 0) === null) turns[selected] = (now + 1) % 4;
    else {
      const next = [1, 2, 3].map((n) => (now + n) % 4).find((turn) => fitTurn(selected, turn) === turn && turned(code, turn) !== turned(code, now));
      if (next === undefined) oneWay = 'Das Plättchen passt nur so herum.';
      else turns[selected] = next;
    }
    whirlFrom(now);
    draw();
  }

  /** Nächste Drehung, mit der das gewählte Plättchen auf das Zielfeld passt und anders aussieht – oder null. */
  function nextFit() {
    const code = game.hands[game.currentSeatId]?.[selected];
    if (!code || target === null) return null;
    for (let n = 1; n < 4; n++) {
      const turn = (turns[selected] + n) % 4;
      if (target in (game.options?.[selected]?.[turn] ?? {}) && turned(code, turn) !== turned(code, turns[selected])) return turn;
    }
    return null;
  }

  /** Dreht das abgelegte Plättchen auf seinem Feld weiter; Drehungen, die dort nicht passen, werden übersprungen. */
  function rotateInPlace() {
    const turn = nextFit();
    const now = turns[selected];
    oneWay = turn === null ? 'Hier passt das Plättchen nur so herum.' : null;
    if (turn !== null) {
      turns[selected] = turn;
      figure = null;
    }
    whirlFrom(now);
    draw();
  }

  /** Schickt den Zug: gewähltes Plättchen aufs Zielfeld, mit der vorgemerkten Figur oder ohne (null). */
  function send() {
    // nicht doppelt schicken, falls zweimal getippt wird, bevor die Antwort da ist
    if (Date.now() < sentAt + 1000) return;
    sentAt = Date.now();
    app.move('place', { tile: selected, rotation: turns[selected], cell: target, figure });
  }

  /** Figurenwahl verlassen: Das Plättchen ist wieder in der Hand, Feld und Drehung lassen sich ändern. */
  function back() {
    choosing = false;
    draw();
    $('fl-place')?.focus();
  }

  function bind(root) {
    root.addEventListener('click', (event) => {
      if (!game) return;
      oneWay = null;
      if (choosing) {
        // Ein Tipp auf eine Stelle setzt die Figur nur vorläufig: andere Stelle = versetzen, dieselbe = wegnehmen
        const mark = event.target.closest('.fl-spot');
        if (mark) {
          const group = Number(mark.dataset.spot);
          figure = figure === group ? null : group;
          draw();
          // neu gezeichnet – der Fokus bleibt auf derselben Stelle (Tastatur, Screenreader)
          return root.querySelector(`.fl-spot[data-spot="${group}"]`)?.focus();
        }
        if (event.target.closest('#fl-zturn')) {
          rotateInPlace();
          return ($('fl-zturn') ?? $('fl-confirm'))?.focus();
        }
        if (event.target.closest('#fl-confirm')) return send();
        if (event.target.closest('#fl-back')) back();
        return;
      }
      const cell = event.target.closest('.fl-cell.ok');
      if (cell) {
        // Das abgelegte Plättchen antippen dreht es an Ort und Stelle
        if (cell.dataset.cell === target) {
          rotateInPlace();
          return root.querySelector('.fl-cell.target')?.focus();
        }
        target = cell.dataset.cell;
        return draw();
      }
      const pick = event.target.closest('.fl-pick');
      if (pick) {
        const index = Number(pick.dataset.pick);
        if (index === selected) return rotate();
        selected = index;
        // steht es so, dass es nirgends passt, gleich in eine passende Drehung bringen
        turns[index] = fitTurn(index, turns[index]) ?? turns[index];
        return draw();
      }
      if (event.target.closest('#fl-rotate')) return rotate();
      if (event.target.closest('#fl-zoom')) {
        overview = !overview;
        return draw();
      }
      if (event.target.closest('#fl-place') && target !== null) {
        // Nichts frei für eine Figur: gleich legen. Sonst erst groß zeigen und fragen
        if (!options()[target]?.length) return send();
        choosing = true;
        zoomIn = true;
        armedAt = Date.now() + ARM_MS;
        setTimeout(() => game && choosing && document.body.contains($('fl-map')) && draw(), ARM_MS + 20);
        draw();
        root.querySelector('.fl-spot')?.focus();
      }
    });
    root.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !choosing) return;
      event.preventDefault();
      back();
    });
  }

  Sammlung.registerGame({
    id: 'flickenland',
    title: 'Flickenland',
    art: `<span class="fl-art">${['02202-', '11001T', '00000K', '00210-'].map((code) => `<i>${picture(code)}</i>`).join('')}</span>`,
    rules: RULES,
    unit: 'Punkte',
    soloHint: 'Du allein – wie viele Punkte holst du aus der Landschaft?',
    modeTexts: {
      alone: { text: 'Du allein auf Punktejagd – in aller Ruhe.' },
      solo: { text: 'Du gegen Computer-Gegner, die dir Burgen und Wege streitig machen.' },
    },

    mount(root, appRef) {
      app = appRef;
      root.innerHTML = TEMPLATE;
      bind(root);
      window.addEventListener('resize', () => game && document.body.contains($('fl-map')) && draw());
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
        choosing = false;
        figure = null;
        oneWay = null;
        spun = { index: -1, steps: 0, at: 0 };
        sentAt = 0;
        if (myTurn()) preselect();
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
      revealKey = null;
      overview = false;
      lastSeq = null;
      target = null;
      choosing = false;
      finishAt = 0;
    },
  });
})();
