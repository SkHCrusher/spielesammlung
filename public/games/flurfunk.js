/* global Sammlung */
// Spielmodul „Flurfunk“: zeigt den Schreibtisch (angefangene Fälle, neuer Fall) und den offenen Fall mit Grundriss,
// Personen und Hinweisen. Eingetragen wird hier nur zum Mitdenken – ob es aufgeht, prüft der Server, der auch
// die Rätsel baut und die Lösung für sich behält.

(() => {
  const RULES = `
    <ul>
      <li><b>Der Fall:</b> Im Büro ist etwas vorgefallen. Finde heraus, wer zur fraglichen Zeit wo war.</li>
      <li><b>Eine Person je Zeile und Spalte:</b> In jeder Zeile und in jeder Spalte des Grundrisses steht genau eine Person.</li>
      <li><b>Hinweise:</b> Zu jeder Person gibt es Hinweise – alle sind wahr. Zusammen lassen sie genau eine Aufstellung übrig.</li>
      <li><b>Wer war's?</b> Die betroffene Person war mit genau einer anderen allein in einem Raum. Die war's.</li>
      <li><b>Möbel:</b> Auf Stuhl, Sofa und Bank kann jemand sitzen. Alle anderen Möbel sperren ihr Feld.</li>
      <li><b>„Neben“</b> heißt: waagerecht oder senkrecht benachbart, im selben Raum. Eine <b>Ecke</b> ist ein Feld mit zwei Wänden über Eck.
        <b>Norden</b> ist oben, Zeilen zählen von oben, Spalten von links.</li>
      <li><b>Eintragen:</b> Wähle unten eine Person und tippe ihr Feld an. Mit ✕ markierst du Felder, auf denen niemand war. Hinweise kannst du abhaken.</li>
      <li><b>Hilfen:</b> „Prüfen“ sagt, wie viele Personen falsch stehen. „Tipp“ setzt eine Person an ihren Platz.</li>
      <li><b>Später weiter:</b> Angefangene Fälle bleiben auf dem Schreibtisch liegen – auf diesem Gerät, auch nach Tagen.</li>
    </ul>`;

  const TEMPLATE = `
    <div class="ff-layout" id="ff-layout">
      <div class="fold-a"><div class="ff-top" id="ff-top"></div></div>
      <div class="fold-b"><div class="ff-bottom" id="ff-bottom"></div></div>
      <div class="ff-intro" id="ff-intro" hidden></div>
      <div class="sync-veil" role="status">Verbinde …</div>
    </div>`;

  /** Böden der Räume (drinnen) und draußen. */
  const FLOORS = ['#f3e3c8', '#dfe9f6', '#f1dbe4', '#e2efd9', '#efe6f8', '#f7ecc6', '#d9eef0', '#f4ddd0', '#e6e6ee', '#e9f3c9', '#f0e0f0'];
  const YARDS = ['#bcd8a6', '#c9ccd4', '#cfe0b4', '#c2cfc0'];
  const TOKENS = ['#e4572e', '#2e86ab', '#8e5572', '#3a9d5d', '#c98a00', '#5b5fc7', '#c2417c', '#1f8a8a', '#7a6a53', '#b04a2f', '#4f7cac', '#6b8e23'];
  const WORDS = { chair: 'Stuhl', sofa: 'Sofa', bench: 'Bank', table: 'Tisch', plant: 'Pflanze', shelf: 'Regal', printer: 'Drucker', coffee: 'Kaffeemaschine', car: 'Auto' };

  /** Möbel von oben – schlichte eigene Zeichnungen (Feld 40×40). */
  const ICONS = {
    // Bürostuhl von oben: Armlehnen, gepolsterte Sitzfläche, Rückenlehne
    chair: '<rect x="4.5" y="16" width="6" height="13" rx="3" fill="#39435c"/><rect x="29.5" y="16" width="6" height="13" rx="3" fill="#39435c"/><rect x="8.5" y="12" width="23" height="22" rx="7" fill="#6f8fc9" stroke="#2c3650" stroke-width="2"/><rect x="13" y="18" width="14" height="11" rx="4" fill="#84a2d8"/><path d="M8 12q12-9 24 0v3q-12-6-24 0z" fill="#3f5a94" stroke="#2c3650" stroke-width="2" stroke-linejoin="round"/>',
    sofa: '<rect x="6" y="12" width="28" height="21" rx="3" fill="#b9a6e2" stroke="#3d3460" stroke-width="2"/><path d="M20 15v18" stroke="#3d3460" stroke-width="1.5"/><rect x="2" y="11" width="7" height="23" rx="3.5" fill="#7d62b3" stroke="#3d3460" stroke-width="2"/><rect x="31" y="11" width="7" height="23" rx="3.5" fill="#7d62b3" stroke="#3d3460" stroke-width="2"/><rect x="3" y="5" width="34" height="10" rx="4.5" fill="#7d62b3" stroke="#3d3460" stroke-width="2"/>',
    // Parkbank von vorn: Lehne aus zwei Latten, Sitzfläche, Gestell mit Armlehnen
    bench: '<path d="M8 10v24M32 10v24" stroke="#3a4150" stroke-width="3" stroke-linecap="round"/><rect x="5" y="8" width="30" height="5" rx="1.5" fill="#c98f52" stroke="#5a3a1c" stroke-width="1.6"/><rect x="5" y="15" width="30" height="5" rx="1.5" fill="#c98f52" stroke="#5a3a1c" stroke-width="1.6"/><path d="M4 21h5M31 21h5" stroke="#3a4150" stroke-width="3" stroke-linecap="round"/><rect x="3" y="24" width="34" height="6" rx="2" fill="#dba469" stroke="#5a3a1c" stroke-width="1.6"/><path d="M6 34h4M30 34h4" stroke="#3a4150" stroke-width="3" stroke-linecap="round"/>',
    // Topfpflanze von oben: Topfrand, darüber ein Blätterkranz
    plant: '<circle cx="20" cy="20" r="11" fill="#b9683a" stroke="#6e3a1d" stroke-width="1.6"/><ellipse cx="20" cy="10.5" rx="5.2" ry="8.5" transform="rotate(0 20 20)" fill="#3f9b57" stroke="#1f5a30" stroke-width="1.3"/><path d="M20 18V6" transform="rotate(0 20 20)" stroke="#1f5a30" stroke-width=".9" opacity=".6"/><ellipse cx="20" cy="10.5" rx="4.4" ry="7.5" transform="rotate(45 20 20)" fill="#58b56c" stroke="#1f5a30" stroke-width="1.3"/><path d="M20 18V6" transform="rotate(45 20 20)" stroke="#1f5a30" stroke-width=".9" opacity=".6"/><ellipse cx="20" cy="10.5" rx="5.2" ry="8.5" transform="rotate(90 20 20)" fill="#3f9b57" stroke="#1f5a30" stroke-width="1.3"/><path d="M20 18V6" transform="rotate(90 20 20)" stroke="#1f5a30" stroke-width=".9" opacity=".6"/><ellipse cx="20" cy="10.5" rx="4.4" ry="7.5" transform="rotate(135 20 20)" fill="#58b56c" stroke="#1f5a30" stroke-width="1.3"/><path d="M20 18V6" transform="rotate(135 20 20)" stroke="#1f5a30" stroke-width=".9" opacity=".6"/><ellipse cx="20" cy="10.5" rx="5.2" ry="8.5" transform="rotate(180 20 20)" fill="#3f9b57" stroke="#1f5a30" stroke-width="1.3"/><path d="M20 18V6" transform="rotate(180 20 20)" stroke="#1f5a30" stroke-width=".9" opacity=".6"/><ellipse cx="20" cy="10.5" rx="4.4" ry="7.5" transform="rotate(225 20 20)" fill="#58b56c" stroke="#1f5a30" stroke-width="1.3"/><path d="M20 18V6" transform="rotate(225 20 20)" stroke="#1f5a30" stroke-width=".9" opacity=".6"/><ellipse cx="20" cy="10.5" rx="5.2" ry="8.5" transform="rotate(270 20 20)" fill="#3f9b57" stroke="#1f5a30" stroke-width="1.3"/><path d="M20 18V6" transform="rotate(270 20 20)" stroke="#1f5a30" stroke-width=".9" opacity=".6"/><ellipse cx="20" cy="10.5" rx="4.4" ry="7.5" transform="rotate(315 20 20)" fill="#58b56c" stroke="#1f5a30" stroke-width="1.3"/><path d="M20 18V6" transform="rotate(315 20 20)" stroke="#1f5a30" stroke-width=".9" opacity=".6"/><circle cx="20" cy="20" r="3" fill="#2c7a41" stroke="#1f5a30" stroke-width="1"/>',
    // Bücherregal von vorn: drei Böden mit bunten Buchrücken
    shelf: '<rect x="4" y="4" width="32" height="32" rx="2" fill="#6b4b2a" stroke="#3f2c16" stroke-width="2"/><rect x="6" y="6" width="28" height="28" fill="#3f2c16"/><rect x="6.5" y="7" width="3" height="8" rx=".6" fill="#d9534f"/><rect x="10.1" y="8.5" width="2.5" height="6.5" rx=".6" fill="#f0c05a"/><rect x="13.2" y="7" width="3" height="8" rx=".6" fill="#4f8fd0"/><rect x="16.8" y="8" width="2.5" height="7" rx=".6" fill="#e8e2d0"/><rect x="19.900000000000002" y="7" width="3" height="8" rx=".6" fill="#5fae6b"/><rect x="27.100000000000005" y="8" width="3" height="7" rx=".6" fill="#b06fc4"/><rect x="30.700000000000006" y="7" width="2.5" height="8" rx=".6" fill="#f0c05a"/><rect x="6.5" y="17" width="2.5" height="7" rx=".6" fill="#4f8fd0"/><rect x="9.6" y="18" width="3" height="6" rx=".6" fill="#e8e2d0"/><rect x="16.8" y="17" width="3" height="7" rx=".6" fill="#d9534f"/><rect x="20.400000000000002" y="18.5" width="2.5" height="5.5" rx=".6" fill="#5fae6b"/><rect x="23.500000000000004" y="17" width="3" height="7" rx=".6" fill="#f0c05a"/><rect x="27.100000000000005" y="18" width="3" height="6" rx=".6" fill="#4f8fd0"/><rect x="30.700000000000006" y="17" width="2.5" height="7" rx=".6" fill="#b06fc4"/><rect x="6.5" y="26" width="3" height="7" rx=".6" fill="#5fae6b"/><rect x="10.1" y="27" width="3" height="6" rx=".6" fill="#d9534f"/><rect x="13.7" y="26" width="2.5" height="7" rx=".6" fill="#e8e2d0"/><rect x="16.8" y="27.5" width="3" height="5.5" rx=".6" fill="#b06fc4"/><rect x="24.000000000000004" y="26" width="2.5" height="7" rx=".6" fill="#f0c05a"/><rect x="27.100000000000005" y="27" width="3" height="6" rx=".6" fill="#4f8fd0"/><path d="M5 15.6h30M5 24.6h30" stroke="#8a6a45" stroke-width="1.8"/>',
    printer: '<rect x="5" y="13" width="30" height="18" rx="3" fill="#aab2c2" stroke="#3d4458" stroke-width="2"/><rect x="11" y="6" width="18" height="10" fill="#fff" stroke="#3d4458" stroke-width="1.6"/><rect x="11" y="24" width="18" height="10" fill="#fff" stroke="#3d4458" stroke-width="1.6"/><circle cx="30" cy="18" r="1.6" fill="#3fbf6a"/>',
    // Kaffeemaschine von vorn: Gehäuse mit Tasten, darunter die Glaskanne mit Kaffee
    coffee: '<rect x="6" y="4" width="28" height="32" rx="3" fill="#596178" stroke="#1d2230" stroke-width="2"/><rect x="7" y="5" width="26" height="8" rx="2" fill="#3a4154"/><circle cx="12.5" cy="9" r="1.8" fill="#ff6b5e"/><circle cx="18" cy="9" r="1.8" fill="#5fd68a"/><rect x="22.5" y="7" width="8" height="4" rx="1" fill="#9fd3ff"/><rect x="10" y="15" width="20" height="18" rx="2" fill="#262b38"/><path d="M19 15v3" stroke="#6b4226" stroke-width="2"/><path d="M14.5 19h11l1.5 11a2 2 0 0 1-2 2h-10a2 2 0 0 1-2-2z" fill="#e6f3fc" stroke="#8fa3b8" stroke-width="1"/><path d="M13.6 25h12.8l.6 5a2 2 0 0 1-2 2h-10a2 2 0 0 1-2-2z" fill="#6b4226"/><path d="M26 21h2.5a2.5 2.5 0 0 1 0 6H27" fill="none" stroke="#e6f3fc" stroke-width="1.6"/>',
  };
  /** Auto von oben, über zwei Felder (80×40): Räder, Karosserie, Scheiben, Dach, Lichter – die Front zeigt nach rechts. */
  const CAR = '<g fill="#1d2230"><rect x="15" y="4" width="12" height="6" rx="2"/><rect x="53" y="4" width="12" height="6" rx="2"/><rect x="15" y="30" width="12" height="6" rx="2"/><rect x="53" y="30" width="12" height="6" rx="2"/></g>'
    + '<rect x="5" y="7" width="70" height="26" rx="10" fill="#d1493f" stroke="#6e1f1a" stroke-width="2"/>'
    + '<path d="M50 11h6q5 9 0 18h-6z" fill="#a9d4f2" stroke="#6e1f1a" stroke-width="1.4"/><path d="M26 11h-5q-4 9 0 18h5z" fill="#a9d4f2" stroke="#6e1f1a" stroke-width="1.4"/>'
    + '<rect x="27" y="10.5" width="22" height="19" rx="3" fill="#e2675d" stroke="#6e1f1a" stroke-width="1.4"/>'
    + '<rect x="70" y="11" width="4" height="5" rx="1.5" fill="#ffe08a"/><rect x="70" y="24" width="4" height="5" rx="1.5" fill="#ffe08a"/><rect x="6" y="11" width="3" height="5" rx="1.5" fill="#8f1d18"/><rect x="6" y="24" width="3" height="5" rx="1.5" fill="#8f1d18"/>';

  let app = null;
  let root = null;
  let game = null;
  /** Werkzeug: null = Kreuz, sonst die Person, die gesetzt wird. */
  let tool = null;
  let toolCase = 0;
  let zoom = false;
  /** Fall, dessen Weglegen gerade bestätigt werden soll. */
  let asking = 0;
  /** Geschichte von Hand auf- oder zugeklappt (je Fall) und was zuletzt gezeigt wurde (für die Blätterstellung). */
  /** Fall, dessen Beschreibung zum Einstieg schon weggeklickt wurde. */
  let introSeen = 0;
  let shown = { id: 0, tool: null };
  let level = 1;

  const $ = (id) => root.querySelector(`#${id}`);
  const esc = (text) => app.esc(text);
  const rich = (text) => esc(text).replace(/\*(.+?)\*/g, '<b>$1</b>');
  const day = (at) => new Date(at).toLocaleDateString('de-DE', { day: 'numeric', month: 'long' });
  const token = (c, e, cls = '') => `<span class="ff-token ${cls} ${e === c.victim ? 'victim' : ''}" style="--t:${TOKENS[e % TOKENS.length]}" aria-hidden="true">${esc(c.people[e].short)}</span>`;
  const article = (p) => (p.g === 'f' ? 'Die' : 'Der');

  function renderDesk() {
    const open = game.cases.filter((c) => !c.solved);
    const item = (c) => `<li class="ff-case" data-case="${c.id}">
        <div class="ff-case-text"><b>${esc(c.title)}</b>
          <span>${c.n}×${c.n} · ${esc(game.levels[c.level - 1])} · ${c.placed} von ${c.n} gesetzt · begonnen am ${day(c.startedAt)}</span></div>
        <button type="button" class="btn primary" data-open="${c.id}">${c.placed ? 'Weiter' : 'Anfangen'}</button>
        <button type="button" class="btn ${asking === c.id ? 'danger' : 'ghost'} ff-drop" data-drop="${c.id}" aria-label="${esc(c.title)} weglegen">${asking === c.id ? 'Wirklich weg?' : '✕'}</button>
      </li>`;
    $('ff-top').innerHTML = `<header class="ff-name" id="ff-name"><h1>Flurfunk</h1><p>Wer war’s im Büro? Lies die Hinweise und finde heraus, wer wo war.</p></header>
      <div class="ff-desk">
        <h2>Dein Schreibtisch</h2>
        ${open.length ? `<ul class="ff-cases" id="ff-open">${open.map(item).join('')}</ul>`
          : '<p class="ff-empty" id="ff-empty">Noch kein offener Fall. Leg unten einen an – du kannst jederzeit aufhören und später weitermachen.</p>'}
        ${game.solvedTotal ? `<p class="ff-solved-total" id="ff-done">${game.solvedTotal === 1 ? 'Ein Fall' : `${game.solvedTotal} Fälle`} gelöst.</p>` : ''}
      </div>`;
    const full = open.length >= game.maxOpen;
    $('ff-bottom').innerHTML = `<div class="ff-new">
        <h2>Neuer Fall</h2>
        <p class="ff-label">Schwierigkeit</p>
        <div class="ff-chips" role="group" aria-label="Schwierigkeit">${game.levels.map((name, i) => `<button type="button" class="ff-chip ${i + 1 === level ? 'on' : ''}" data-level="${i + 1}" aria-pressed="${i + 1 === level}">${esc(name)}</button>`).join('')}</div>
        <p class="ff-hint">${['Direkte Hinweise: Raum, Möbel, Ecke. Schritt für Schritt lösbar – immer bleibt für eine Person nur ein Feld.', 'Dazu „nicht“, „entweder – oder“, Zeilen und Spalten.', 'Dazu Bezüge zwischen den Personen.', 'Dazu Aussagen über alle – hier muss man auch mal einen Fall durchdenken.'][level - 1]}
          <span id="ff-size">Grundriss ${game.levelSizes[level - 1].map((n) => `${n}×${n}`).join(' bis ')}.</span></p>
        <button type="button" class="btn primary big" id="ff-create" ${full || app.sending ? 'disabled' : ''}>${full ? 'Schreibtisch voll' : 'Fall anlegen'}</button>
      </div>`;
  }

  /** Trennstellen in Raumnamen: Wo ein Raum schmal ist, bricht der Name an einer Silbe um, statt in den Nachbarraum zu ragen. */
  const SYLLABLES = { Großraumbüro: 'Groß|raum|büro', Teeküche: 'Tee|küche', Besprechung: 'Be|spre|chung', Empfang: 'Emp|fang', Kopierraum: 'Ko|pier|raum', Chefbüro: 'Chef|büro',
    Lager: 'La|ger', Archiv: 'Ar|chiv', Kantine: 'Kan|ti|ne', Werkstatt: 'Werk|statt', Parkplatz: 'Park|platz', Innenhof: 'Innen|hof', Terrasse: 'Ter|ras|se', Raucherecke: 'Rau|cher|ecke' };
  const broken = (name, slim) => esc(SYLLABLES[name] ?? name).replaceAll('|', slim ? '-\n' : '\u00AD');

  /** Was auf dem Tisch liegt – daran erkennt man ihn: Laptop oder Papier mit Tasse, draußen zwei Tassen. */
  const DESK = [
    '<rect x="11" y="9" width="18" height="12" rx="1.5" fill="#2f3646" stroke="#1d2230" stroke-width="1"/><rect x="13" y="11" width="14" height="8" fill="#9fd3ff"/><path d="M9 23h22l2 8H7z" fill="#c9cfdb" stroke="#1d2230" stroke-width="1"/><path d="M11 26h18M10.5 28.5h19" stroke="#8791a6" stroke-width="1"/>',
    '<rect x="9" y="12" width="14" height="18" fill="#fff" stroke="#8a7a5c" stroke-width="1" transform="rotate(-10 16 21)"/><path d="M12 18h8M12 21h8M12 24h5" stroke="#9aa3b5" stroke-width="1" transform="rotate(-10 16 21)"/><circle cx="28" cy="13" r="4.5" fill="#fff" stroke="#4d5670" stroke-width="1.4"/><circle cx="28" cy="13" r="2.4" fill="#6b4226"/>',
    '<circle cx="14" cy="15" r="5" fill="#fff" stroke="#4d5670" stroke-width="1.4"/><circle cx="14" cy="15" r="2.7" fill="#6b4226"/><circle cx="26" cy="26" r="5" fill="#fff" stroke="#4d5670" stroke-width="1.4"/><circle cx="26" cy="26" r="2.7" fill="#6b4226"/>',
  ];

  /**
   * Ein Feld Tischplatte. `joined` (oben, rechts, unten, links): dort geht die Platte weiter; `corners` (oben links,
   * oben rechts, unten rechts, unten links): dort ist auch das Feld über Eck Tisch – die Platte füllt die Ecke.
   * Gezeichnet wird ein Mittelstück mit gleich breiten Armen zu den Nachbarn, damit Ecken und Enden zusammenpassen.
   */
  function table(joined, look, corners = [false, false, false, false]) {
    const [up, right, down, left] = joined;
    const [A, B, O] = [12, 88, 2.6]; // Rand der Platte im Feld (von 100) und Breite der Kante
    // Rechtecke [x1, y1, x2, y2]: außen die dunkle Kante, innen das Holz
    const dark = [[A, A, B, B]];
    const wood = [[A + O, A + O, B - O, B - O]];
    const arm = (on, d, w) => { if (on) { dark.push(d); wood.push(w); } };
    arm(up, [A, -2, B, A + O + 4], [A + O, -2, B - O, A + O + 4]);
    arm(down, [A, B - O - 4, B, 102], [A + O, B - O - 4, B - O, 102]);
    arm(left, [-2, A, A + O + 4, B], [-2, A + O, A + O + 4, B - O]);
    arm(right, [B - O - 4, A, 102, B], [B - O - 4, A + O, 102, B - O]);
    const fill = (on, x, y) => { if (on) { dark.push([x, y, x + A + O + 2, y + A + O + 2]); wood.push([x, y, x + A + O + 2, y + A + O + 2]); } };
    fill(up && left && corners[0], -2, -2);
    fill(up && right && corners[1], B - O, -2);
    fill(down && right && corners[2], B - O, B - O);
    fill(down && left && corners[3], -2, B - O);
    const rect = ([x1, y1, x2, y2], color, rx = 0) => `<rect x="${x1}" y="${y1}" width="${x2 - x1}" height="${y2 - y1}" rx="${rx}" fill="${color}"/>`;
    // Maserung: senkrechte Linien an festen Stellen, damit sie über Feldgrenzen durchlaufen
    const grain = wood.map(([x1, y1, x2, y2]) => [26, 50, 74].filter((x) => x > x1 + 1 && x < x2 - 1).map((x) => `M${x} ${y1}V${y2}`).join('')).join('');
    return `<svg class="ff-table" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" data-joined="${joined.filter(Boolean).length}">${
      dark.map((r, i) => rect(r, '#5a3a1c', i || dark.length > 1 ? 0 : 6)).join('')}${wood.map((r, i) => rect(r, '#d39a5c', i || dark.length > 1 ? 0 : 4)).join('')}<path d="${grain}" stroke="#c0864a" stroke-width="1.2"/></svg><svg class="ff-thing ff-desk-top" viewBox="0 0 40 40" aria-hidden="true">${DESK[look]}</svg>`;
  }

  /** Der Grundriss: Felder mit Wänden, Möbeln, Fenstern – und dem, was man eingetragen hat. */
  function board(c) {
    const n = c.n;
    const thingAt = new Map();
    for (const thing of c.things) thing.cells.forEach((cell, part) => thingAt.set(cell, { ...thing, part }));
    const windows = new Map(c.windows.map((w) => [w.cell, w.side]));
    const who = new Map(c.place.map((cell, e) => [cell, e]).filter(([cell]) => cell >= 0));
    const rows = new Set([...who.keys()].map((cell) => Math.floor(cell / n)));
    const cols = new Set([...who.keys()].map((cell) => cell % n));
    const inside = c.rooms.map((room, id) => c.rooms.slice(0, id).filter((r) => r.outside === room.outside).length);
    const floor = (id) => (c.rooms[id].outside ? YARDS[inside[id] % YARDS.length] : FLOORS[inside[id] % FLOORS.length]);
    const roomAt = (r, col) => (r < 0 || col < 0 || r >= n || col >= n ? -1 : c.room[r * n + col]);
    // Der Raumname steht dort, wo der Raum breit ist und möglichst kein Möbel verdeckt wird – und wird höchstens so
    // breit wie der Raum an dieser Stelle
    const labels = new Map();
    const widest = new Map();
    const best = new Map();
    for (let r = 0; r < n; r++) {
      for (let col = 0; col < n; col++) {
        const id = c.room[r * n + col];
        if (id < 0 || (col > 0 && c.room[r * n + col - 1] === id)) continue;
        let run = 1;
        while (col + run < n && c.room[r * n + col + run] === id) run++;
        const reach = Math.min(run, 3);
        let covered = 0;
        for (let k = 0; k < reach; k++) if (thingAt.has(r * n + col + k)) covered++;
        const score = covered * 10 - reach;
        if (score < (best.get(id) ?? Infinity)) {
          best.set(id, score);
          widest.set(id, run);
          labels.set(id, r * n + col);
        }
      }
    }
    let html = '<span class="ff-axis corner" aria-hidden="true">N↑</span>';
    for (let col = 0; col < n; col++) html += `<span class="ff-axis top" aria-hidden="true">${col + 1}</span>`;
    for (let r = 0; r < n; r++) {
      html += `<span class="ff-axis left" aria-hidden="true">${r + 1}</span>`;
      for (let col = 0; col < n; col++) {
        const cell = r * n + col;
        const id = c.room[cell];
        if (id < 0) {
          html += '<span class="ff-void"></span>';
          continue;
        }
        const thing = thingAt.get(cell);
        const sit = thing && c.seats.includes(thing.type);
        const blocked = thing && !sit;
        const e = who.get(cell);
        const walls = [[-1, 0, 'wn'], [0, 1, 'we'], [1, 0, 'ws'], [0, -1, 'ww']].filter(([dr, dc]) => roomAt(r + dr, col + dc) !== id).map(([, , cls]) => cls);
        let art = '';
        if (thing?.type === 'table') {
          // Tische, die im selben Raum aneinanderstoßen, werden zu einer Platte
          const joined = (dr, dc) => col + dc >= 0 && col + dc < n && roomAt(r + dr, col + dc) === id && thingAt.get((r + dr) * n + col + dc)?.type === 'table';
          art = table([joined(-1, 0), joined(0, 1), joined(1, 0), joined(0, -1)], c.rooms[id].outside ? 2 : (r + col) % 2, [joined(-1, -1), joined(-1, 1), joined(1, 1), joined(1, -1)]);
        } else if (thing?.type === 'car') art = `<svg class="ff-wide" viewBox="${thing.part * 40} 0 40 40" preserveAspectRatio="none" aria-hidden="true">${CAR}</svg>`;
        else if (thing) art = `<svg class="ff-thing" viewBox="0 0 40 40" aria-hidden="true">${ICONS[thing.type]}</svg>`;
        const label = labels.get(id) === cell ? `<span class="ff-room ${widest.get(id) === 1 ? 'slim' : ''}" aria-hidden="true" style="max-width:calc(${widest.get(id)} * 100% - 5px)">${broken(c.rooms[id].name, widest.get(id) === 1)}</span>` : '';
        const name = `Zeile ${r + 1}, Spalte ${col + 1}, ${c.rooms[id].name}${thing ? `, ${WORDS[thing.type]}` : ''}${e !== undefined ? `: ${c.people[e].name}` : c.cross.includes(cell) ? ': niemand' : ''}`;
        const dim = e === undefined && !blocked && (rows.has(r) || cols.has(col));
        html += `<button type="button" class="ff-cell ${walls.join(' ')} ${blocked ? 'blocked' : ''} ${dim ? 'dim' : ''} ${c.culprit === e && e !== undefined ? 'culprit' : ''}" data-cell="${cell}"
          style="--f:${floor(id)}" ${blocked || c.solved ? 'disabled' : ''} aria-label="${esc(name)}">${art}${windows.has(cell) ? `<i class="ff-win ${windows.get(cell)}"></i>` : ''}${label}${
          e !== undefined ? token(c, e, 'placed') : c.cross.includes(cell) ? '<span class="ff-x" aria-hidden="true">✕</span>' : ''}</button>`;
      }
    }
    return `<div class="ff-scroll ${zoom ? 'zoomed' : ''}" id="ff-scroll"><div class="ff-board" id="ff-board" style="--n:${n}">${html}</div></div>`;
  }

  /** Zeichenerklärung: jedes Möbel, das in diesem Fall vorkommt, mit Bild und Namen. */
  function legend(c) {
    const used = Object.keys(WORDS).filter((type) => c.things.some((thing) => thing.type === type));
    const picture = (type) => (type === 'table' ? table([false, false, false, false], 0)
      : `<svg viewBox="0 0 ${type === 'car' ? 80 : 40} 40" aria-hidden="true">${type === 'car' ? CAR : ICONS[type]}</svg>`);
    const item = (type) => `<li class="ff-key ${type === 'car' ? 'wide' : ''}" data-key="${type}"><span class="ff-key-pic">${picture(type)}</span>${WORDS[type]}</li>`;
    const group = (title, types, id) => (types.length ? `<p class="ff-key-title">${title}</p><ul class="ff-keys" id="${id}">${types.map(item).join('')}</ul>` : '');
    return `<div class="ff-legend" id="ff-legend">
        <b>Zeichenerklärung</b>
        ${group('Hier kann jemand sitzen', used.filter((t) => c.seats.includes(t)), 'ff-keys-sit')}
        ${group('Hier kann niemand stehen', used.filter((t) => !c.seats.includes(t)), 'ff-keys-block')}
        ${c.windows.length ? '<p class="ff-key-title">Außerdem</p><ul class="ff-keys"><li class="ff-key" data-key="window"><span class="ff-key-pic"><i class="ff-key-win"></i></span>Fenster</li></ul>' : ''}
        <p class="ff-key-note">„Neben“ gilt waagerecht und senkrecht im selben Raum.</p>
      </div>`;
  }

  function renderCase(c) {
    if (toolCase !== c.id) {
      toolCase = c.id;
      tool = c.place.findIndex((cell) => cell < 0);
      if (tool < 0) tool = null;
    }
    const placed = c.place.filter((cell) => cell >= 0).length;
    $('ff-top').innerHTML = `<div class="ff-head">
        <button type="button" class="btn ghost" id="ff-desk" aria-label="Zurück zum Schreibtisch">‹ Schreibtisch</button>
        <span class="ff-title"><span><b>${esc(c.title)}</b> · ${c.n}×${c.n} · ${esc(game.levels[c.level - 1])}</span>
          <span class="ff-progress" id="ff-progress">${placed} von ${c.n} gesetzt${c.helps ? ` · ${c.helps}× Hilfe` : ''}</span></span>
        <button type="button" class="btn ghost" id="ff-zoom" aria-pressed="${zoom}">${zoom ? 'Ganz zeigen' : 'Größer'}</button>
      </div>${board(c)}`;

    const victim = c.people[c.victim];
    let status;
    if (c.solved) {
      const p = c.people[c.culprit];
      status = `<p class="ff-status solved" id="ff-solved"><b>Gelöst!</b> ${article(p)} ${esc(p.name)} war's: ${p.g === 'f' ? 'Sie' : 'Er'} war allein mit ${victim.g === 'f' ? 'der' : 'dem'} ${esc(victim.name)} im Raum.
        ${esc(c.tip)}${c.helps ? ` <span class="ff-helps">(${c.helps}× Hilfe)</span>` : ' <span class="ff-helps">(ohne Hilfe)</span>'}</p>`;
    } else if (c.wrong !== null) {
      status = `<p class="ff-status ${c.wrong ? 'bad' : 'good'}" id="ff-check">${c.wrong === 0 ? 'Alles, was steht, steht richtig.' : c.wrong === 1 ? '<b>Eine</b> Person steht falsch.' : `<b>${c.wrong}</b> Personen stehen falsch.`}</p>`;
    } else status = '';

    const tray = c.solved ? '' : `<div class="ff-tray" role="group" aria-label="Werkzeug">
        <button type="button" class="ff-tool ${tool === null ? 'on' : ''}" data-tool="x" aria-pressed="${tool === null}" aria-label="Kreuz: hier war niemand"><span class="ff-x">✕</span></button>
        ${c.people.map((p, e) => `<button type="button" class="ff-tool ${tool === e ? 'on' : ''} ${c.place[e] >= 0 ? 'set' : ''}" data-tool="${e}" aria-pressed="${tool === e}" aria-label="${esc(p.name)} ${c.place[e] >= 0 ? 'umsetzen (steht schon)' : 'setzen'}">${token(c, e)}</button>`).join('')}
      </div>`;
    const clueLines = (who) => c.clues.map((clue, i) => (clue.who === who
      ? `<button type="button" class="ff-clue ${c.ticks.includes(i) ? 'ticked' : ''}" data-clue="${i}" aria-pressed="${c.ticks.includes(i)}">${rich(clue.text)}</button>` : '')).join('');
    const general = clueLines(null);
    // Die Geschichte steht nur am Anfang ausgeklappt da – danach genügt die Frage
    const fresh = placed === 0 && c.cross.length === 0 && c.ticks.length === 0;
    const [, text, ask] = /^(.*?)\s*([^.!?]+\?)$/s.exec(c.story) ?? [null, c.story, ''];
    // Wer gerade ausgewählt ist, steht mit seinen Hinweisen oben
    const order = c.people.map((_, e) => e).sort((a, b) => (b === tool) - (a === tool));
    const file = root.querySelector('.ff-file');
    const keep = file && shown.id === c.id && shown.tool === tool ? file.scrollTop : 0;
    shown = { id: c.id, tool };
    $('ff-bottom').innerHTML = `${tray}${status}
      <div class="ff-actions">${c.solved ? '<button type="button" class="btn primary" id="ff-back">Zurück zum Schreibtisch</button>' : `
        <button type="button" class="btn" id="ff-checkbtn" ${app.sending ? 'disabled' : ''}>Prüfen</button>
        <button type="button" class="btn" id="ff-hintbtn" ${app.sending ? 'disabled' : ''}>Tipp</button>
        <button type="button" class="btn primary" id="ff-close" ${placed === c.n && !app.sending ? '' : 'disabled'}>Fall abschließen</button>`}
      </div>
      <div class="ff-file">
        <ul class="ff-people">${order.map((e) => [c.people[e], e]).map(([p, e]) => `<li class="ff-person ${e === c.victim ? 'victim' : ''} ${c.place[e] >= 0 ? 'set' : ''}" data-person="${e}">
            <button type="button" class="ff-who" data-tool="${e}" ${c.solved ? 'disabled' : ''} aria-label="${esc(p.name)} auswählen${c.place[e] >= 0 ? ' (steht schon)' : ''}">${token(c, e)}<b>${esc(p.name)}</b></button>
            <div class="ff-clues">${e === c.victim ? `<p class="ff-rule"><b>Betroffen.</b> ${p.g === 'f' ? 'Sie' : 'Er'} war mit genau <b>einer</b> Person allein im Raum – die war's.</p>` : ''}${clueLines(e)}</div>
          </li>`).join('')}</ul>
        ${general ? `<div class="ff-general"><b>Außerdem:</b>${general}</div>` : ''}
        <div class="ff-story" id="ff-story"><b>Worum es geht</b><p class="ff-story-text">${esc(text)}</p><p class="ff-ask">${esc(ask)}</p></div>
        ${legend(c)}
      </div>`;
    // Zum Einstieg steht die Fallbeschreibung groß da – danach liegt sie unten bei den Hinweisen
    const intro = fresh && !c.solved && introSeen !== c.id;
    $('ff-intro').hidden = !intro;
    $('ff-intro').innerHTML = intro ? `<div class="ff-intro-card" role="dialog" aria-modal="true" aria-labelledby="ff-intro-title">
        <p class="ff-intro-kind">${c.n}×${c.n} · ${esc(game.levels[c.level - 1])}</p>
        <h2 id="ff-intro-title">${esc(c.title)}</h2>
        <p class="ff-story-text">${esc(text)}</p>
        <p class="ff-ask">${esc(ask)}</p>
        <button type="button" class="btn primary" id="ff-intro-go">Los geht's</button>
      </div>` : '';
    if (intro) $('ff-intro-go').focus({ preventScroll: true });
    root.querySelector('.ff-file').scrollTop = keep;
    // In der Leiste bleibt die ausgewählte Person sichtbar
    root.querySelector('.ff-tray .ff-tool.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function draw() {
    const c = game.active;
    $('ff-layout').classList.toggle('case', !!c);
    if (c) renderCase(c);
    else {
      $('ff-intro').hidden = true;
      renderDesk();
    }
    measure();
  }

  /** Wie weit oben der Fall beginnt – daraus ergibt sich auf breiten Bildschirmen die Höhe der Hinweisspalte. */
  function measure() {
    const layout = root?.querySelector('#ff-layout');
    if (layout?.isConnected) layout.style.setProperty('--ff-head', `${Math.round(layout.getBoundingClientRect().top + window.scrollY)}px`);
  }
  window.addEventListener('resize', measure);

  // ---- Sofort eintragen, im Hintergrund senden -----------------------------------------------------
  // Setzen, Kreuzen und Abhaken erscheinen sofort; der Server bekommt die Züge der Reihe nach hinterher.
  // Solange noch Züge unterwegs sind, gilt die eigene Anzeige – danach wieder der Stand des Servers.
  /** Letzter Stand vom Server. */
  let server = null;
  /** Züge, die noch nicht bestätigt sind (der erste ist gerade unterwegs). */
  const queue = [];
  let pump = null;

  const adopt = () => {
    game = server ? structuredClone(server) : null;
  };

  /** Derselbe Zug wie auf dem Server – nur in der eigenen Anzeige. */
  function apply(c, type, { person, cell, clue }) {
    if (type === 'place') {
      const was = c.place[person];
      c.place = c.place.map((at) => (at === cell ? -1 : at));
      c.place[person] = was === cell ? -1 : cell;
      c.cross = c.cross.filter((x) => x !== cell);
      c.wrong = null;
    } else if (type === 'cross') c.cross = c.cross.includes(cell) ? c.cross.filter((x) => x !== cell) : [...c.cross, cell];
    else if (type === 'tick') c.ticks = c.ticks.includes(clue) ? c.ticks.filter((x) => x !== clue) : [...c.ticks, clue];
  }

  async function drain() {
    while (queue.length > 0) {
      const ok = await app.move(queue[0].type, queue[0].payload);
      queue.shift();
      // Abgelehnt oder keine Antwort: Was danach kam, baute darauf auf – zurück zum Stand des Servers
      if (!ok) queue.length = 0;
    }
    pump = null;
    adopt();
    if (game && root.isConnected) draw();
  }

  /** Zug sofort anzeigen und hinterherschicken. */
  function quick(type, payload) {
    apply(game.active, type, payload);
    queue.push({ type, payload });
    draw();
    pump ??= drain();
  }

  async function send(type, payload = {}) {
    // Erst müssen die eigenen Eintragungen angekommen sein, sonst überholt z. B. „Abschließen“ das letzte Setzen
    if (pump) await pump;
    await app.once(type, payload);
    if (game && root.isConnected) draw();
  }

  function bind(el) {
    el.addEventListener('click', (event) => {
      const at = (selector) => event.target.closest(selector);
      const c = game?.active;
      if (!game) return;
      if (!c) {
        const drop = at('[data-drop]');
        if (drop) {
          const id = Number(drop.dataset.drop);
          if (asking !== id) {
            asking = id;
            return draw();
          }
          asking = 0;
          return void send('drop', { id });
        }
        if (asking) asking = 0;
        if (at('[data-open]')) return void send('open', { id: Number(at('[data-open]').dataset.open) });
        if (at('[data-level]')) level = Number(at('[data-level]').dataset.level);
        else if (at('#ff-create:not(:disabled)')) return void send('new', { level });
        return draw();
      }
      if (at('#ff-desk') || at('#ff-back')) return void send('desk');
      if (at('#ff-intro-go')) {
        introSeen = c.id;
        return draw();
      }
      // Solange die Fallbeschreibung offen ist, geht nichts anderes
      if (at('#ff-intro')) return;
      if (at('#ff-zoom')) {
        zoom = !zoom;
        return draw();
      }
      const picked = at('[data-tool]');
      if (picked && !picked.disabled) {
        tool = picked.dataset.tool === 'x' ? null : Number(picked.dataset.tool);
        return draw();
      }
      const clue = at('[data-clue]');
      if (clue) return quick('tick', { clue: Number(clue.dataset.clue) });
      const field = at('[data-cell]');
      if (field && !field.disabled) {
        const cell = Number(field.dataset.cell);
        const there = c.place.indexOf(cell);
        // Mit dem Kreuz nimmt man auch eine Person wieder herunter
        if (tool === null) return quick(there >= 0 ? 'place' : 'cross', there >= 0 ? { person: there, cell } : { cell });
        const person = tool;
        const fresh = c.place[person] !== cell;
        quick('place', { person, cell });
        // Gesetzt: gleich mit der nächsten Person weiter, die noch fehlt
        if (fresh) {
          const next = c.place.findIndex((x) => x < 0);
          tool = next < 0 ? person : next;
          draw();
        }
        return;
      }
      if (at('#ff-checkbtn:not(:disabled)')) return void send('check');
      if (at('#ff-hintbtn:not(:disabled)')) return void send('hint');
      if (at('#ff-close:not(:disabled)')) return void send('close');
    });
  }

  Sammlung.registerGame({
    id: 'flurfunk',
    title: 'Flurfunk',
    // Titelbild: ein kleiner Grundriss mit drei Figuren, darüber eine Lupe mit Fragezeichen
    art: `<span class="ff-art">
      <svg aria-hidden="true" viewBox="0 0 96 72">
      <rect width="96" height="72" fill="#24314a"/>
      <g stroke="#101826" stroke-width="2.5" stroke-linejoin="round">
      <path d="M10 12h46v22H34v26H10z" fill="#f3e3c8"/><path d="M56 12h30v30H56z" fill="#dfe9f6"/><path d="M34 34h22v8h30v18H34z" fill="#e2efd9"/>
      </g>
      <path d="M10 28h24M22 12v48M45 12v22M70 12v30M56 50h30M48 42v18M66 42v18" stroke="#101826" stroke-width=".8" opacity=".35"/>
      <circle cx="18" cy="20" r="5" fill="#e4572e"/><circle cx="64" cy="22" r="5" fill="#2e86ab"/><circle cx="42" cy="52" r="5" fill="#3a9d5d"/>
      <rect x="24" y="40" width="8" height="12" rx="2" fill="#8a6a45"/><circle cx="78" cy="34" r="4" fill="#3f9b57"/>
      <g transform="translate(58 34)"><circle cx="12" cy="12" r="11" fill="#ffc857" stroke="#101826" stroke-width="2.5"/><path d="M20 20l11 11" stroke="#101826" stroke-width="5" stroke-linecap="round"/>
      <text x="12" y="17" text-anchor="middle" font-size="15" font-weight="800" fill="#101826" font-family="sans-serif">?</text></g>
      </svg></span>`,
    rules: RULES,
    unit: '',
    /** Angefangene Fälle sollen nie verloren gehen: Ein gespeicherter Stand wird ohne Rückfrage fortgesetzt. */
    alwaysContinue: true,
    modeTexts: {
      alone: {
        title: 'Fälle lösen',
        text: 'Logikrätsel für dich allein – jederzeit unterbrechen und später weitermachen.',
        lobbyLead: 'Du löst die Fälle allein. Angefangene Fälle bleiben auf deinem Schreibtisch liegen.',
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
      server = state.game;
      // Sind noch eigene Züge unterwegs, bleibt die eigene Anzeige stehen – der Stand kommt nach dem letzten wieder
      if (queue.length > 0 && game?.active && server.active?.id === game.active.id) return;
      queue.length = 0;
      adopt();
      draw();
    },

    reset() {
      game = null;
      server = null;
      queue.length = 0;
      asking = 0;
      toolCase = 0;
      tool = null;
      introSeen = 0;
      shown = { id: 0, tool: null };
    },
  });
})();
