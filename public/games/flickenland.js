/* global Sammlung */
// Spielmodul „Rostland“ (im Code: flickenland): zeichnet Landschaft und Hand und schickt das gelegte Plättchen.
// Welche Felder erlaubt sind und was sie bringen, rechnet der Server (game.options).

(() => {
  const RULES = `
    <ul>
      <li><b>Ziel:</b> Gemeinsam wächst eine Landschaft aus Dampf und Messing – wer mit seinen Figuren die meisten Punkte holt, gewinnt.</li>
      <li><b>Plättchen:</b> Jede Kante zeigt <b>Ödland</b>, <b>Stadt</b> oder einen <b>Pfad</b>. Du hast drei auf der Hand und ziehst nach jedem Zug eines nach.
        Dürre Bäume, Felsen, Schrott und Öllachen sind nur Verzierung.</li>
      <li><b>Legen:</b> Wähle ein Plättchen – alle Felder, auf die es passt, leuchten. Tippe eines an: Das Plättchen legt sich gleich passend gedreht hin, ein weiterer Tipp (oder „Drehen“) dreht es dort weiter. Alle Kanten, die sich berühren, müssen dasselbe zeigen.</li>
      <li><b>Figur:</b> Danach darfst du <b>eine</b> deiner Figuren auf das gelegte Plättchen stellen – in die Stadt, auf den Pfad,
        ins Ödland oder in die Ruine: Nach „Legen“ zeigt die Landschaft es groß – tippe auf die Stelle (nochmal tippen nimmt die Figur weg) und bestätige mit dem Häkchen an der Ecke – mit oder ohne Figur. Das geht nur, wenn in diesem Gebiet noch keine Figur steht.</li>
      <li><b>Einwohner:</b> Du beginnst mit <b>vier</b> Figuren. Jede <b>offene Stadt</b>, in der eine Figur von dir steht, lockt einen weiteren
        Einwohner an – höchstens zwei, also bis zu sechs Figuren. Wird die Stadt gewertet, verfällt der Anspruch wieder. Niemand muss
        deshalb die Landschaft verlassen: Hast du mehr Figuren gesetzt, als dir noch zustehen, bleiben alle stehen – erst die nächste, die zurückkommt, zieht fort.</li>
      <li><b>Pfad:</b> Hat ein Pfad zwei Enden, bringt er <b>1 Punkt je Plättchen</b>. An einer <b>Kreuzung</b> endet jeder Pfad – du setzt auf einen der Pfade, nicht auf die Kreuzung.</li>
      <li><b>Ödland:</b> Pfade und Städte teilen das Ödland. Jede Ödlandfläche eines Plättchens ist eine eigene Stelle – etwa links und rechts vom Pfad.</li>
      <li><b>Stadt:</b> Ist eine Stadt rundum geschlossen, bringt sie <b>2 Punkte je Plättchen</b> und <b>2 für jeden Uhrturm</b> darin.
        Manche Plättchen zeigen <b>getrennte Städte</b> (zwei, drei oder vier an den Kanten, dazwischen Ödland): Sie gehören nicht zusammen – jede wird für sich fertig, und auf jede passt eine eigene Figur. Wachsen sie später doch in dieselbe Stadt, zählt <b>jeder Teil einzeln</b>.</li>
      <li><b>Ruine:</b> Ist sie rundum von acht Plättchen umgeben, bringt sie <b>9 Punkte</b>.</li>
      <li><b>Zurück:</b> Nach einer Wertung kommt die Figur zurück zu dir. Stehen mehrere Figuren im selben Gebiet,
        bekommt die Punkte, wer dort die meisten hat – bei Gleichstand alle.</li>
      <li><b>Am Schluss</b> zählt auch Unfertiges: Pfade 1 Punkt je Plättchen, offene Städte nur 1 Punkt je Plättchen und Uhrturm,
        Ruinen 1 Punkt für sich und jedes Plättchen drumherum, Ödland <b>3 Punkte für jede fertige Stadt</b>, die daran grenzt (unfertige Städte bringen dem Ödland nichts).</li>
      <li><b>Stapel:</b> Gespielt wird mit einem festen Satz von 77 Plättchen. Für die Partie wird daraus ein Stapel gemischt – ein Plättchen
        für den Start und für jede Person so viele, wie sie legt. Oben siehst du, wie viele noch kommen und wie viele davon Stadt, Pfad oder Ruine zeigen. Tippe auf „Stapel“, um jede Sorte mit ihrer Anzahl zu sehen.
        Ist der Stapel leer, wird deine Hand kleiner.</li>
      <li><b>Nichts passt?</b> Dann geht deine Hand zurück in den Stapel, er wird gemischt und du ziehst neu.</li>
      <li><b>Ende:</b> Wenn alle ihre Plättchen gelegt haben.</li>
    </ul>`;

  const TEMPLATE = `
    <div class="fl-layout">
      <div class="fold-a">
        <div class="fl-players" id="fl-players"></div>
        <div class="fl-rest" id="fl-rest" hidden></div>
        <p class="fl-status" id="fl-status" role="status"></p>
        <!-- Klappmodus: oben, was noch im Stapel liegt – unten wird gelegt -->
        <div class="fl-over" id="fl-over"></div>
      </div>
      <div class="fold-b">
        <div class="fl-frame">
          <div class="fl-board" id="fl-board"><div class="fl-map" id="fl-map"></div></div>
          <button type="button" class="chip fl-zoom" id="fl-zoom" hidden></button>
          <div class="fl-zoomed" id="fl-zoomed" role="group" aria-label="Figur setzen" hidden></div>
        </div>
        <div class="fl-hand" id="fl-hand"></div>
      </div>
      <div class="sync-veil" role="status">Verbinde …</div>
    </div>`;

  const NAMES = ['Ödland', 'Stadt', 'Pfad', 'Ruine'];
  /** Wohin die Figur kommt bzw. wo sie steht – je Gelände. */
  const ONTO = ['ins Ödland', 'in die Stadt', 'auf den Pfad', 'in die Ruine'];
  const AT = ['im Ödland', 'in der Stadt', 'auf dem Pfad', 'in der Ruine'];
  const FROM = ['aus dem Ödland', 'aus der Stadt', 'vom Pfad', 'aus der Ruine'];
  /** Kleinste Feldgröße (px) in der Nahansicht – darunter wird gescrollt. */
  const NEAR = 46;
  let overview = false;
  // Einzelwertung am Ende: aufgeklappt? Und welcher Posten ist auf dem Brett markiert?
  let detailOpen = false;
  let detailPick = null;
  /** Liste der Sorten im Stapel aufgeklappt (Tipp auf „Stapel“). */
  let restOpen = false;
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
  /** Vorläufig gesetzte Figur (Kantengruppe, -1 = Ruine) oder null = ohne Figur; gilt erst mit dem Bestätigen. */
  let figure = null;
  /** Hinweis nach einem Dreh-Versuch, wenn das Plättchen nur so herum passt (Text) – sonst null */
  let oneWay = null;
  /** Ab wann Bestätigen/„Zurück“ reagieren – ein Doppeltipp auf „Legen“ soll nicht gleich weiterschalten. */
  let armedAt = 0;
  const ARM_MS = 300;
  /** Der Zug ist unterwegs zum Server (Objekt) – bis der neue Stand da ist oder es aufgegeben wird. */
  let sending = null;
  /** So oft wird ein Zug bei fehlender Antwort still wiederholt. */
  const SEND_TRIES = 4;
  /** Letzte Drehung des gewählten Plättchens: welches, um wie viele Vierteldrehungen, wann – für die Animation */
  let spun = { index: -1, steps: 0, at: 0 };
  const SPIN_MS = 240;
  let lastSeq = null;
  let freshUntil = 0;
  let finishAt = 0;
  /** Schlusswertung: seit wann gezählt wird, wie lange ein Schritt dauert – und die Zeitgeber dazu. */
  let countFrom = 0;
  let countStep = 0;
  let countTimers = [];
  let lastPhase = null;

  /** Wie viele Posten der Schlusswertung schon gezählt sind (alle, wenn nicht mitgezählt wird). */
  function counted() {
    const all = game.finale.length;
    if (game.phase !== 'finished' || !countStep) return all;
    return Math.max(0, Math.min(all, Math.floor((Date.now() - countFrom) / countStep) + 1));
  }

  /** Startet das Mitzählen: nach `delay` ms kommt Posten für Posten dazu, danach die Siegerehrung. */
  function startCount(delay) {
    countTimers.forEach(clearTimeout);
    countTimers = [];
    const all = game.finale.length;
    countStep = all ? Math.max(450, Math.min(1100, 12000 / all)) : 0;
    countFrom = Date.now() + delay + (all ? countStep : 0);
    finishAt = countFrom + all * countStep + (all ? 500 : 0);
    for (let i = 0; i <= all; i++) countTimers.push(setTimeout(() => { if (game) draw(); }, countFrom + i * countStep - Date.now() + 20));
    countTimers.push(setTimeout(() => { if (game) draw(); app.finishReady(); }, finishAt - Date.now() + 50));
  }

  const $ = (id) => document.getElementById(id);
  const esc = (value) => app.esc(value);

  /** Dreht die Kanten eines Plättchens (vier Kanten + Mitte + Zusatz) im Uhrzeigersinn. */
  const turned = (code, n) => [0, 1, 2, 3].map((i) => code[(i - n + 8) % 4]).join('') + code.slice(4);

  /** Punkt aus der Sicht der oberen Kante auf die Kante `side` drehen (0 oben, 1 rechts, 2 unten, 3 links). */
  const spin = (x, y, side) => [[x, y], [100 - y, x], [100 - x, 100 - y], [y, 100 - x]][side];
  // ---- Bildteile der Plättchen: gezeichnet wie ein alter Stich – Tuschelinien, Schraffur, wenige Druckfarben ----
  /** Muster und Verläufe, die alle Plättchen teilen – einmal im Dokument. */
  const DEFS = `<svg class="fl-defs" width="0" height="0" aria-hidden="true" focusable="false"><defs>
    <pattern id="fl-sand" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(-24)">
      <path d="M0,2 H4.5 M3.5,6.5 H9" fill="none" stroke="#8a5f2c" stroke-width=".7" stroke-linecap="round" opacity=".38"/></pattern>
    <pattern id="fl-brick" width="14" height="10" patternUnits="userSpaceOnUse">
      <path d="M0,.5 H14 M0,5.5 H14 M3.5,.5 V5.5 M10.5,5.5 V10.5" fill="none" stroke="#5a2417" stroke-width=".8" opacity=".38"/></pattern>
    <pattern id="fl-grain" width="17" height="13" patternUnits="userSpaceOnUse">
      <path d="M2,3 h.1 M9,1.5 h.1 M13.5,6 h.1 M5.5,8.5 h.1 M11,11 h.1 M15.5,11.5 h.1 M1,11.5 h.1" fill="none" stroke="#2a1c12" stroke-width="1" stroke-linecap="round" opacity=".3"/>
      <path d="M7,5 h.1 M15,2.5 h.1 M3,6.5 h.1" fill="none" stroke="#fff6dc" stroke-width="1.1" stroke-linecap="round" opacity=".45"/></pattern>
    <radialGradient id="fl-age" cx="50%" cy="46%" r="72%">
      <stop offset="55%" stop-color="#3a2010" stop-opacity="0"/><stop offset="100%" stop-color="#3a2010" stop-opacity=".3"/></radialGradient>
  </defs></svg>`;
  if (!document.querySelector('.fl-defs')) document.body.insertAdjacentHTML('beforeend', DEFS);

  /** Zahnrad: Zähne als gestrichelter Ring, davor die Scheibe mit Nabe. */
  const cog = ([x, y], r, extra = '') => {
    const ring = r + 1.2;
    const dash = (Math.PI * 2 * ring) / Math.max(6, Math.round(r * 1.2)) / 2;
    return `<g class="cog ${extra}"><circle class="cog-out" cx="${x}" cy="${y}" r="${ring}" stroke-dasharray="${(dash * 1.2).toFixed(2)} ${(dash * 0.8).toFixed(2)}" stroke-dashoffset="${(dash * 0.1).toFixed(2)}"/>`
      + `<circle class="cog-teeth" cx="${x}" cy="${y}" r="${ring}" stroke-dasharray="${dash.toFixed(2)} ${dash.toFixed(2)}"/>`
      + `<circle class="cog-body" cx="${x}" cy="${y}" r="${r}"/><circle class="cog-ring" cx="${x}" cy="${y}" r="${(r * 0.55).toFixed(1)}"/><circle class="cog-hub" cx="${x}" cy="${y}" r="${(r * 0.2).toFixed(1)}"/></g>`;
  };
  // Ödland: dürrer Baum, Felsbrocken, Schrott-Zahnrad, Öllache, Risse im Boden
  const snag = ([x, y]) => `<ellipse class="shade" cx="${x + 1}" cy="${y + 7.5}" rx="6" ry="1.8"/>`
    + `<path class="snag" d="M${x},${y + 7.5} V${y - 2} l-1.5,-6 M${x},${y + 2} l-5.5,-5.5 l-.5,-3.5 M${x - 3},${y - 1} l-3.5,.5 M${x},${y - .5} l5.5,-4.5 l.5,-3.5 M${x + 3.5},${y - 3.5} l3.5,0"/>`;
  const rocks = ([x, y]) => `<ellipse class="shade" cx="${x + 1}" cy="${y + 5.5}" rx="10" ry="2.2"/>`
    + `<path class="rock" d="M${x - 9},${y + 5} l2.5,-7.5 l5.5,-3 l4.5,4 l1.5,6.5Z"/><path class="rock" d="M${x + 2},${y + 5.5} l1.5,-4.5 l4,-1 l2.5,5.5Z"/>`
    + `<path class="ink-thin" d="M${x - 5},${y + 2} l2.5,-4 M${x - 2.5},${y + 3} l2.5,-5 M${x + 5.5},${y + 3.5} l1.5,-2"/>`;
  const scrap = ([x, y], r = 5.6) => `<ellipse class="shade" cx="${x + 1.5}" cy="${y + r + .5}" rx="${r * 1.6}" ry="2.4"/>${cog([x, y], r)}`
    + `<path class="sandfill" d="M${x - r * 1.8},${y + r + 3.5} q${r * .7},-6 ${r * 1.6},-3.5 q${r * .9},-3 ${r * 2},3.5Z"/>`;
  const oil = ([x, y], k = 1) => `<path class="oil" d="M${x - 10 * k},${y + k} q${-1 * k},${-6 * k} ${7 * k},${-6 * k} q${4 * k},${-3 * k} ${8 * k},${k} q${7 * k},${k} ${5 * k},${6 * k} q${-3 * k},${5 * k} ${-10 * k},${3.5 * k} q${-9 * k},${2 * k} ${-10 * k},${-5.5 * k}Z"/>`
    + `<path class="sheen" d="M${x - 5 * k},${y - k} q${3 * k},${-2.5 * k} ${7 * k},${-1.5 * k} M${x + 1.5 * k},${y + 3 * k} q${3 * k},${k} ${5 * k},${-1 * k}"/>`;
  const cracks = ([x, y]) => `<path class="crack" d="M${x - 9},${y - 3} l5,3.5 l3.5,-4 l5,2.5 l4,-2 M${x - 4},${y + .5} l-1.5,6 l-3,2.5 M${x - .5},${y - 3.5} l2,-5.5 M${x + 4.5},${y - 1} l1.5,5"/>`;
  // Stadt: bunt gemischte Bauten – Giebelhaus, Kuppel, Kesselturm, Werkhalle, Funkenturm, Luftschiff-Anleger – und der Uhrturm
  const smoke = (x, y, k = 1) => `<circle class="smoke" cx="${x}" cy="${y}" r="${2.4 * k}"/><circle class="smoke" cx="${x + 2.6 * k}" cy="${y - 3.4 * k}" r="${1.7 * k}"/>`;
  /** Giebelhaus mit Kupferdach und rauchendem Schlot. */
  const cottage = ([x, y], k = 1) => smoke(x + 6 * k, y - 13.5 * k, k)
    + `<rect class="flue" x="${x + 2.6 * k}" y="${y - 10.5 * k}" width="${3.2 * k}" height="${6.5 * k}"/>`
    + `<rect class="wall" x="${x - 6 * k}" y="${y - 2 * k}" width="${12 * k}" height="${8 * k}"/>`
    + `<path class="roof" d="M${x - 8.5 * k},${y - 1.5 * k} L${x},${y - 9.5 * k} L${x + 8.5 * k},${y - 1.5 * k}Z"/>`
    + `<path class="ink-thin" d="M${x - 5 * k},${y - 3 * k} L${x - .5 * k},${y - 7.2 * k} M${x - 2 * k},${y - 2.2 * k} L${x + 1.5 * k},${y - 5.6 * k}"/>`
    + `<rect class="lit" x="${x - 3.6 * k}" y="${y + .6 * k}" width="${2.6 * k}" height="${3 * k}"/><rect class="gate" x="${x + 1.2 * k}" y="${y + 1.2 * k}" width="${2.8 * k}" height="${4.8 * k}"/>`;
  /** Kuppelbau mit Bullauge und Funkmast. */
  const dome = ([x, y]) => `<path class="pole" d="M${x},${y - 8} v-5.5"/><circle class="spark" cx="${x}" cy="${y - 14.5}" r="1.7"/>`
    + `<rect class="wall" x="${x - 6.5}" y="${y - 1.5}" width="13" height="7.5"/>`
    + `<path class="roof" d="M${x - 7.5},${y - 1.5} A7.5,7.5 0 0 1 ${x + 7.5},${y - 1.5}Z"/>`
    + `<path class="ink-thin" d="M${x - 3.2},${y - 1.8} Q${x - 3.4},${y - 6.5} ${x},${y - 8.6} M${x + 3.2},${y - 1.8} Q${x + 3.4},${y - 6.5} ${x},${y - 8.6}"/>`
    + `<circle class="lit" cx="${x - 2.6}" cy="${y + 2.2}" r="1.9"/><rect class="gate" x="${x + 1.6}" y="${y + 1.3}" width="2.8" height="4.7" rx="1.4"/>`;
  /** Kesselturm: Messingtank mit Nietbändern und Dampfrohr. */
  const boiler = ([x, y]) => smoke(x + 8.6, y - 9.5, 0.9)
    + `<path class="pipe" d="M${x + 4},${y + 3} h4.6 v-10"/><path class="pipe-in" d="M${x + 4},${y + 3} h4.6 v-10"/>`
    + `<path class="tank" d="M${x - 4.8},${y + 6} V${y - 8} a4.8,4.8 0 0 1 9.6,0 V${y + 6}Z"/>`
    + `<path class="ink-thin" d="M${x - 4.8},${y - 6} h9.6 M${x - 4.8},${y + 1.5} h9.6 M${x + 2.6},${y - 11} V${y + 5.5}"/>`
    + `<circle class="lit" cx="${x - .6}" cy="${y - 2.3}" r="1.9"/>`;
  /** Werkhalle mit Sägezahndach und Schlot. */
  const works = ([x, y]) => smoke(x + 6.6, y - 14, 0.9)
    + `<rect class="flue" x="${x + 4.6}" y="${y - 11.5}" width="3" height="9"/>`
    + `<rect class="wall" x="${x - 8}" y="${y - 1.5}" width="16" height="7.5"/>`
    + `<path class="roof" d="M${x - 8},${y - 1.5} v-4.6 l5.3,4.6 v-4.6 l5.3,4.6 v-4.6 l5.4,4.6Z"/>`
    + `<rect class="lit" x="${x - 6.2}" y="${y + .6}" width="2.4" height="2.6"/><rect class="lit" x="${x - 2.6}" y="${y + .6}" width="2.4" height="2.6"/><rect class="gate" x="${x + 2.2}" y="${y + .8}" width="3.6" height="5.2"/>`;
  /** Funkenturm: schlanker Mast mit Messingringen und leuchtender Kugel. */
  const spire = ([x, y]) => `<path class="ink-thin" d="M${x - 4.6},${y - 15.5} l1.8,1 M${x + 4.6},${y - 15.5} l-1.8,1 M${x},${y - 18.6} v1.6"/>`
    + `<path class="stone" d="M${x - 3.8},${y + 6} L${x - 1.6},${y - 9} h3.2 L${x + 3.8},${y + 6}Z"/>`
    + `<ellipse class="ring" cx="${x}" cy="${y + 1.6}" rx="5.4" ry="1.5"/><ellipse class="ring" cx="${x}" cy="${y - 3.6}" rx="4.4" ry="1.3"/>`
    + `<path class="pole" d="M${x},${y - 9} v-2.6"/><circle class="spark" cx="${x}" cy="${y - 13.4}" r="2.4"/>`;
  /** Luftschiff-Anleger: kleines Haus, darüber ein vertäutes Luftschiff. */
  const dock = ([x, y]) => `<path class="ink-thin" d="M${x - 2},${y - 8.5} L${x - 1},${y - 2.5} M${x + 2.5},${y - 8.5} L${x + 1},${y - 2.5}"/>`
    + `<path class="balloon" d="M${x + 6.5},${y - 12} l3,-2.4 v4.8Z"/><ellipse class="balloon" cx="${x}" cy="${y - 12}" rx="7.4" ry="3.5"/>`
    + `<path class="ink-thin" d="M${x - 3},${y - 15.2} Q${x - 4.4},${y - 12} ${x - 3},${y - 8.8} M${x + 2},${y - 15.4} Q${x + 3.6},${y - 12} ${x + 2},${y - 8.6}"/>`
    + `<rect class="gate" x="${x - 2}" y="${y - 8.6}" width="4" height="1.7"/>`
    + `<rect class="wall" x="${x - 5}" y="${y}" width="10" height="6"/><path class="roof" d="M${x - 6.5},${y + .3} L${x},${y - 4} L${x + 6.5},${y + .3}Z"/>`
    + `<rect class="lit" x="${x - 3}" y="${y + 2}" width="2.2" height="2.4"/><rect class="gate" x="${x + .8}" y="${y + 2}" width="2.4" height="4"/>`;
  /** Alle Bauten zur Auswahl – das Luftschiff etwas tiefer, damit es am Plättchenrand nicht abgeschnitten wird. */
  const HOUSES = [cottage, dome, boiler, works, spire, ([x, y]) => dock([x, y + 2]), dome, boiler];
  const tower = ([x, y]) => `<ellipse class="shade" cx="${x + 2}" cy="${y + 10}" rx="11" ry="2.6"/>`
    + `<path class="stone" d="M${x - 7},${y + 10} V${y - 10} H${x + 7} V${y + 10}Z"/><path class="ink-thin" d="M${x + 3.5},${y - 9} V${y + 9} M${x + 5.2},${y - 9} V${y + 9}"/>`
    + `<path class="stone" d="M${x - 9},${y - 9.5} h18 v-3 h-18Z"/><path class="roof" d="M${x - 8},${y - 12.5} L${x},${y - 24} L${x + 8},${y - 12.5}Z"/>`
    + `<path class="pole" d="M${x},${y - 24} v-6"/><path class="banner" d="M${x},${y - 30} l8,2.2 l-8,2.2Z"/>`
    + `<circle class="dial" cx="${x}" cy="${y - 2.5}" r="4.6"/><path class="hands" d="M${x},${y - 2.5} v-3 M${x},${y - 2.5} l2.2,1.2"/>`
    + `<rect class="gate" x="${x - 2.2}" y="${y + 4.5}" width="4.4" height="5.5" rx="2.2"/>`;
  // Ruine: geborstene Säulen mit Bogenrest, ein halb versunkenes Zahnrad, Trümmer
  const ruin = ([x, y]) => `<ellipse class="shade" cx="${x}" cy="${y + 12.5}" rx="23" ry="4.2"/>${cog([x + 11, y - 2], 8.2, 'old')}`
    + `<path class="arch-rim" d="M${x - 14.5},${y - 11} Q${x - 14.5},${y - 24} ${x - 2},${y - 22}"/><path class="arch" d="M${x - 14.5},${y - 11} Q${x - 14.5},${y - 24} ${x - 2},${y - 22}"/>`
    + `<path class="stone" d="M${x - 19},${y + 12.5} V${y - 10} l2.5,-3 l2,2.5 l2.5,-3.5 l2,2 V${y + 12.5}Z"/>`
    + `<path class="stone" d="M${x - 6},${y + 12.5} V${y - 24} l3,2.5 l1.5,-4.5 l3.5,3.5 V${y + 12.5}Z"/>`
    + `<path class="ink-thin" d="M${x - 16},${y - 7} V${y + 11} M${x - 13},${y - 8} V${y + 11} M${x - 3.2},${y - 20} V${y + 11} M${x - .6},${y - 21} V${y + 11} M${x - 19},${y + 7} h9 M${x - 6},${y + 6} h8"/>`
    + `<path class="moss" d="M${x - 19},${y - 9} l2.5,-4 l2,2.5 l2.5,-3.5 l2,2 v3.5 q-4.5,-3 -9,1Z M${x - 6},${y - 22.5} l3,1 l1.5,-4.5 l3.5,3.5 v3.5 q-4,-3 -8,0Z"/>`
    + `<path class="stone" d="M${x + 3},${y + 12.5} v-6.5 q0,-1.5 1.5,-1.5 h12 q1.5,0 1.5,1.5 v6.5Z"/><path class="ink-thin" d="M${x + 7},${y + 5} v7 M${x + 14},${y + 5} v7"/>`
    + `<path class="rock" d="M${x - 11},${y + 13} l1.5,-3.5 l3.5,-.5 l1.5,4Z M${x + 18},${y + 13.5} l1,-3 l3,.5 l.5,2.5Z"/>`;
  /** Ende eines Pfades und Kreuzung: eine Messingscheibe mit Nieten. */
  const hub = ([x, y], r) => `<circle class="plaza" cx="${x}" cy="${y}" r="${r}"/><circle class="plaza-in" cx="${x}" cy="${y}" r="${(r * 0.58).toFixed(1)}"/><circle class="cog-hub" cx="${x}" cy="${y}" r="${(r * 0.2).toFixed(1)}"/>`;
  /** Spielfigur in der Farbe ihres Platzes. */
  const pawn = ([x, y], color, extra = '') => `<g class="pawn ${extra}" style="--c:${color}"><path d="M${x - 9},${y + 11} Q${x - 9},${y - 1} ${x - 3.5},${y - 3} `
    + `A6.5,6.5 0 1 1 ${x + 3.5},${y - 3} Q${x + 9},${y - 1} ${x + 9},${y + 11}Z"/></g>`;
  /** Dieselbe Figur als kleines Symbol (Vorrat, Markierung in der Großansicht). */
  const pawnIcon = (extra = '') => `<svg class="fl-pawn ${extra}" viewBox="0 -6 24 30" aria-hidden="true"><path d="M3,22 Q3,10 8.5,8 A6.5,6.5 0 1 1 15.5,8 Q21,10 21,22Z"/></svg>`;
  /**
   * Wo eine Figur auf dem Plättchen steht – mitten auf ihrem Gelände.
   * `kind`: 0 Ödland, 1 Stadt, 2 Pfad, 3 Ruine; `at`: Kanten (Pfad, Stadt) bzw. halbe Kanten (Ödland, im
   * Uhrzeigersinn ab oben links).
   */
  function stand(kind, at, code) {
    const edges = [...(code || '0000').slice(0, 4)].map(Number);
    const ruined = code?.[5] === 'K';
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
    // Ödland: am liebsten an einer ganzen Ödlandkante, sonst in einer Ecke, sonst im schmalen Streifen
    const has = (slot) => at.includes((slot + 8) % 8);
    const full = [0, 1, 2, 3].filter((i) => edges[i] === 0 && has(2 * i) && has(2 * i + 1));
    if (full.length === 4) return ruined ? [20, 80] : [50, 50];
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
    let out = '<rect class="t0" width="100" height="100"/><rect width="100" height="100" fill="url(#fl-sand)"/>';

    // Stadt: von jeder Stadtkante wölbt sich die Mauer ins Plättchen; über Eck und durch die Mitte verbunden
    const castle = [0, 1, 2, 3].filter((i) => edges[i] === 1);
    if (castle.length) {
      const deep = center === 1;
      let shapes = '';
      if (castle.length === 4 && code[5] !== 'S') shapes = '<rect x="-6" y="-6" width="112" height="112"/>';
      else {
        for (const i of castle) {
          shapes += `<path transform="rotate(${90 * i} 50 50)" d="M0,-6 L100,-6 L100,0 Q50,${deep ? 108 : code[5] === 'S' ? 52 : 66} 0,0Z"/>`;
          // getrennte Städte (S) bleiben auch über Eck zwei Bögen
          if (edges[(i + 1) % 4] === 1 && code[5] !== 'S') shapes += `<path transform="rotate(${90 * i} 50 50)" d="M0,-6 L106,-6 L106,100 L100,100 Q${deep ? '38,62' : '58,42'} 0,0Z"/>`;
        }
        if (deep) shapes += '<circle cx="50" cy="50" r="24"/>';
      }
      // erst die Mauer (dicker Rand), darüber die Fläche – so bleibt nur der äußere Umriss als Mauer stehen
      out += `<g class="rampart">${shapes}</g><g class="plate">${shapes}</g><g class="seam">${shapes}</g><g class="t1-edge">${shapes}</g><g class="t1">${shapes}</g><g fill="url(#fl-brick)">${shapes}</g>`;
    }

    // Pfade: von der Kantenmitte zur Mitte; über Eck als Bogen; sonst endet der Pfad auf einer Scheibe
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
      if (roads.length > 2) ends += hub([50, 50], 9.5);
    } else {
      for (const i of roads) {
        if (edges[(i + 1) % 4] === 2) bend(i);
        else if (edges[(i + 3) % 4] !== 2) {
          line(i, code[5] === 'K' ? 40 : 30);
          if (center === 0 && code[5] !== 'K') ends += hub(spin(50, 31, i), 7);
        }
      }
    }
    if (road) out += `<path class="road-rim" d="${road}"/><path class="road" d="${road}"/><path class="road-tie" d="${road}"/>${ends}`;

    // Häuser und Uhrturm in der Stadt
    // Verzierung im Ödland: in den Ecken zwischen zwei Ödlandkanten, je Plättchen immer gleich
    const turnsOf = [0, 1, 2, 3].map((n) => [0, 1, 2, 3].map((i) => edges[(i + n) % 4]).join(''));
    const base = Math.min(...turnsOf.map(Number));
    const shift = turnsOf.findIndex((t) => Number(t) === base);
    // Bauten der Stadt: je Plättchen immer dieselben, egal wie es gedreht ist
    for (const i of castle) {
      const pick = hash(`${base}:h${(i - shift + 4) % 4}`);
      out += HOUSES[pick % HOUSES.length](spin(34, 15, i)) + HOUSES[(pick >> 3) % HOUSES.length](spin(66, 14, i));
    }
    if (code[5] === 'T') out += tower([50, 54]);
    for (let i = 0; i < 4; i++) {
      if (edges[i] !== 0 || edges[(i + 3) % 4] !== 0) continue;
      const roll = hash(`${base}:${(i - shift + 4) % 4}`) % 10;
      const spot = spin(15, 15, i);
      out += roll < 2 ? snag(spot) : roll < 4 ? rocks(spot) : roll === 4 ? scrap(spot) : roll === 5 ? oil(spot, 0.8) : roll < 8 ? cracks(spot) : '';
    }
    if (code[5] === 'K') out += ruin([50, 52]);
    else if (center === 0 && !roads.length && castle.length < 2) out += [() => oil([50, 53], 1.25), () => rocks([45, 56]) + snag([58, 47]), () => cracks([50, 46]) + scrap([50, 54], 8)][hash(`${base}:m`) % 3]();
    // Druckbild: gealterter Rand und Papierkorn – ohne Rahmenlinie, damit Stadt und Pfad über die Kanten durchlaufen
    out += '<rect width="100" height="100" fill="url(#fl-age)"/><rect width="100" height="100" fill="url(#fl-grain)"/>';
    return `<svg class="fl-svg" viewBox="0 0 100 100" aria-hidden="true">${out}${over}</svg>`;
  }

  /** `style` z. B. für die Dreh-Animation (siehe whirl). */
  function tile(code, extra = '', over = '', style = '') {
    const label = `Oben ${NAMES[code[0]]}, rechts ${NAMES[code[1]]}, unten ${NAMES[code[2]]}, links ${NAMES[code[3]]}`
      + (code[5] === 'K' ? ', mit Ruine' : code[5] === 'T' ? ', mit Uhrturm' : '');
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
  /** Wertungen als Text: „Anna +6 (Stadt)“ */
  const gainsText = (gains) => gains.map((g) => `${esc(app.seatName(g.seatId))} +${g.points} (${NAMES[g.kind]})`).join(', ');
  /** Zusatz für eine Stelle, wenn es das Gelände auf dem Plättchen mehrfach gibt: „ (oben)“. */
  function sideNote(spot, all, code) {
    const twice = all.filter((other) => other[1] === spot[1]).length > 1;
    return twice ? ` (${placeName(stand(spot[1], spot[2], code))})` : '';
  }

  /** Figuren eines Platzes: freie voll, gesetzte nur als Umriss; `going` = eine ist für diesen Zug vorgemerkt. `extra` = Zugewanderte dank offener Städte. */
  function pawnRow(seatId, going = false) {
    const free = game.figuresLeft[seatId];
    const placed = game.figures.filter((f) => f[2] === seatId).length;
    let out = '';
    for (let i = 0; i < free + placed; i++) out += pawnIcon(i >= free ? 'out' : going && i === free - 1 ? 'free going' : 'free');
    const extra = game.figureSlots[seatId] - game.figureBase;
    return { free, placed, extra, icons: out, label: `${free} ${free === 1 ? 'Figur' : 'Figuren'} frei, ${placed} gesetzt${extra ? `, ${extra} zugewandert` : ''}` };
  }

  /** Der Stapel: wie viele Plättchen noch kommen – und wie viele davon Stadt, Pfad oder Ruine zeigen. Ein Tipp zeigt die Sorten. */
  function stackChip() {
    const { total, town, path, ruin } = game.stack;
    const parts = total ? `Stadt ${town} · Pfad ${path} · Ruine ${ruin}` : 'leer';
    return `<button type="button" class="fl-player fl-stack" id="fl-stack" aria-expanded="${restOpen}" aria-controls="fl-rest" aria-label="Stapel: ${total === 1 ? 'noch 1 Plättchen' : `noch ${total} Plättchen`}${total ? ` – ${town} mit Stadt, ${path} mit Pfad, ${ruin} mit Ruine` : ''}">
      <i class="fl-stack-icon" aria-hidden="true"></i><span>Stapel</span> <b>${total}</b><small>${parts}</small></button>`;
  }

  /** Was noch im Stapel liegt: jede Sorte einmal, mit ihrer Anzahl. */
  function restList() {
    const { total, kinds } = game.stack;
    if (!total) return '<p class="fl-rest-title">Der Stapel ist leer.</p>';
    return `<p class="fl-rest-title">Noch im Stapel: <b>${total}</b></p><ul class="fl-rest-list">${kinds.map(([code, n]) => `<li class="fl-rest-item" data-kind="${code}">${tile(code)}<b>×${n}</b></li>`).join('')}</ul>`;
  }

  /** Aufgeklappt unter den Namen (Tipp auf „Stapel“); im Klappmodus steht die Liste dauerhaft in der oberen Hälfte. */
  function rest() {
    const fold = document.documentElement.classList.contains('fold');
    const panel = $('fl-rest');
    panel.hidden = fold || !restOpen;
    panel.innerHTML = panel.hidden ? '' : restList();
    const over = $('fl-over');
    if (!fold) return void over.replaceChildren();
    over.innerHTML = restList();
    // So groß wie möglich: die größte Plättchengröße, bei der alle Sorten in die Fläche passen
    const count = game.stack.kinds.length;
    const [w, h] = [over.clientWidth - 24, over.clientHeight - 24 - (over.querySelector('.fl-rest-title')?.offsetHeight ?? 0)];
    let size = 30;
    for (let s = 84; s >= 30; s -= 2) {
      const perRow = Math.max(1, Math.floor((w + 8) / (s + 8)));
      if (Math.ceil(count / perRow) * (s + 26) <= h) { size = s; break; }
    }
    over.style.setProperty('--fl-rest', `${size}px`);
  }

  function draw() {
    if (!game?.board.length) return;
    const over = game.phase === 'finished';
    const act = myTurn();
    // Das Zielfeld bleibt, solange das gewählte Plättchen dort in irgendeiner Drehung passt – notfalls dreht es sich passend
    if (target !== null && !turnTo(target)) target = null;
    const open = options();
    /** Alle Felder, auf die das gewählte Plättchen passt – egal in welcher Drehung */
    const reach = act ? reachable() : [];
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
    const hand = handSeat();
    const move = game.lastMove;
    const fresh = move && Date.now() < freshUntil ? move.cell : null;

    // Schlusswertung: Die Punkte kommen Posten für Posten dazu
    const done = counted();
    // Solange gezählt wird, stehen die Figuren noch: Die des laufenden Postens leuchten, mit dem nächsten sind sie fort
    const tallying = over && countStep && Date.now() < finishAt;
    const waiting = tallying ? game.finaleFigures.slice(Math.max(0, done - 1)).flatMap((list, i) => list.map((f) => [f, i === 0 && done > 0])) : [];
    const figureAt = new Map();
    const scoring = new Set();
    for (const [[x, y, seatId, kind, at], lit] of [...waiting].reverse().concat(game.figures.map((f) => [f, false]))) {
      const key = `${x},${y}`;
      figureAt.set(key, pawn(stand(kind, at, lying.get(key)), app.seatColor(seatId), lit ? 'scoring' : ''));
      if (lit) scoring.add(key); else scoring.delete(key);
    }
    // Wer hat zuletzt wo gelegt? Ein Rand in der Farbe der Person, der jüngste Zug kräftiger
    const lastBy = new Map();
    if (!over) for (const seat of game.seats) if (game.lastCells[seat.id]) lastBy.set(game.lastCells[seat.id], seat.id);
    const shown = { ...game.scores };
    for (const gain of game.finale.slice(done)) shown[gain.seatId] -= gain.points;
    const counting = over && done < game.finale.length;

    $('fl-players').innerHTML = game.seats.map((seat) => `
      <div class="fl-player ${seat.id === game.currentSeatId ? 'on' : ''}" data-seat="${seat.id}" style="--c:${app.seatColor(seat.id)}">
        ${app.avatar(seat, 'sm')}<span class="fl-pname">${esc(seat.name)}</span>
        <b>${shown[seat.id]}</b>
        <small title="Plättchen übrig">${game.turnsLeft[seat.id]}×</small>
        <span class="fl-figs" role="img" title="${pawnRow(seat.id).label}" aria-label="${pawnRow(seat.id).label}">${pawnRow(seat.id).icons}</span>
      </div>`).join('') + stackChip();

    // Groß: wer jetzt dran ist. Klein darunter: was zuletzt passiert ist.
    let status = '';
    let before = '';
    if (move) {
      const self = !app.sharedDevice() && move.seatId === app.mySeatId();
      const who = self ? 'Du hast' : `${esc(app.seatName(move.seatId))} hat`;
      before = move.cell === null ? `${who} ausgesetzt – nichts passte.`
        : `${who} gelegt${move.figure ? ' und eine Figur gesetzt' : ''}.${move.gains.length ? ` Gewertet: ${gainsText(move.gains)}` : ''}`;
    }
    const turnLine = (text) => `<b class="fl-turn">${text}</b>${before ? `<small class="fl-before">Zuletzt: ${before}</small>` : ''}`;
    const mineNow = !counting && !tallying && !over && act && !app.sharedDevice();
    $('fl-status').classList.toggle('mine', mineNow);
    if (counting || tallying) {
      status = done ? `Schlusswertung ${done}/${game.finale.length}: <b class="fl-count">${gainsText([game.finale[done - 1]])}</b>` : 'Schlusswertung …';
    } else if (over) status = game.finale.length ? `Schlusswertung: ${gainsText(game.finale)}` : 'Die Landschaft ist fertig.';
    else status = turnLine(mineNow ? 'Du bist dran.' : `${esc(app.seatName(game.currentSeatId))} ist dran.`);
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
    // Einzelwertung: Das angetippte Gebiet bleibt hell, der Rest tritt zurück
    if (!over) {
      detailOpen = false;
      detailPick = null;
    }
    const picked = over && detailPick !== null && game.details[detailPick] ? new Set(game.details[detailPick].cells) : null;
    map.classList.toggle('picking', !!picked);
    map.innerHTML = game.board.map(([x, y, code]) => {
      const cell = `${x},${y}`;
      const sum = cell === fresh ? move.gains.reduce((total, g) => total + g.points, 0) : 0;
      const plus = sum ? `<em class="fl-plus">+${sum}</em>` : '';
      const by = lastBy.get(cell);
      const mark = by ? `<i class="fl-last ${cell === move?.cell ? 'newest' : ''}" data-seat="${by}" style="--c:${app.seatColor(by)}" title="Zuletzt gelegt von ${esc(app.seatName(by))}"></i>` : '';
      return `<div class="fl-cell full ${cell === fresh ? 'fresh' : ''} ${scoring.has(cell) ? 'scoring' : ''} ${picked?.has(cell) ? 'picked' : ''}" data-cell="${cell}" style="${where(x, y)}">${tile(code, '', figureAt.get(cell) ?? '')}${mark}${plus}</div>`;
    }).join('') + reach.map((cell) => {
      const [x, y] = cell.split(',').map(Number);
      const ghost = cell === target ? tile(chosen, `ghost ${spinClass}`, '', whirl) : '';
      const label = cell !== target ? 'Hier anlegen' : canTurn ? 'Plättchen liegt hier – antippen dreht es' : 'Plättchen liegt hier';
      return `<button type="button" class="fl-cell ok ${cell === target ? 'target' : ''}" data-cell="${cell}" style="${where(x, y)}" aria-label="${label}">${ghost}</button>`;
    }).join('');
    rest();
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
        + `<button type="button" class="fl-corner fl-confirm ${set ? 'with' : ''} ${sending ? 'busy' : ''}" id="fl-confirm" ${armed && !sending ? '' : 'disabled'}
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
      const key = JSON.stringify([target, chosen, spots, figure, canTurn, armed, size, game.board.length, game.figures.length, Boolean(sending)]);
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

    if (over) return tally(done);
    if (!hand) {
      delete $('fl-hand').dataset.tally;
      $('fl-hand').innerHTML = '';
      return;
    }
    delete $('fl-hand').dataset.tally;
    const codes = game.hands[hand.id];
    const hint = !act ? 'Deine Plättchen für den nächsten Zug.'
      : oneWay ? oneWay
      : set ? 'Passt so? Dann aufs Häkchen. Nochmal antippen nimmt die Figur weg.'
      : choosing ? (spots.length ? 'Tippe auf eine Stelle für eine Figur – oder gleich aufs Häkchen: ohne Figur.' : 'Hier ist kein Platz für eine Figur frei – das Häkchen legt.')
      : target !== null ? (canTurn ? 'Antippen dreht das Plättchen. ' : '') + (spots.length ? 'Nach „Legen“ kannst du eine Figur setzen.'
        : game.figuresLeft[game.currentSeatId] ? 'Hier ist kein Platz für eine Figur frei.' : 'Alle deine Figuren stehen schon in der Landschaft.')
      : reach.length ? 'Tippe ein leuchtendes Feld an – das Plättchen dreht sich passend.'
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
          set ? `Figur steht ${AT[set[1]]}${sideNote(set, spots, chosen)}` : spots.length ? 'Noch keine Figur' : game.figuresLeft[game.currentSeatId] > 0 ? 'Keine Figur möglich – in jedem Gebiet dieses Plättchens steht schon eine' : 'Keine Figur frei'}</span></p>`
        : `<button class="btn" id="fl-rotate" ${act ? '' : 'disabled'}>Drehen ↻</button>
        <button class="btn primary" id="fl-place" ${target === null || sending ? 'disabled' : ''}>${sending ? 'Wird gelegt …' : 'Legen'}</button>`}
      </div>
      <p class="hint fl-hint">${hint}</p>
      <div class="fl-reserve">
        <span class="fl-res own" data-seat="${hand.id}" style="--c:${app.seatColor(hand.id)}">
          <span class="fl-res-icons" role="img" aria-label="${app.sharedDevice() ? esc(hand.name) : 'Deine Figuren'}: ${own.label}">${own.icons}</span>
          <span class="fl-res-text" aria-hidden="true"><b>${own.free} frei</b> · ${own.placed} gesetzt${own.extra ? ` · <i class="fl-influx">+${own.extra} Zuzug</i>` : ''}</span>
        </span>
        ${others}
      </div>`;
  }

  /** Reihenfolge der Streifen: Ödland, Stadt, Pfad, Ruine (wie `parts`). */
  const KINDS = ['land', 'town', 'path', 'ruin'];
  /** Obere Grenze der gemeinsamen Skala: die beste Punktzahl, auf volle Zehner aufgerundet. */
  const scaleOf = (state) => Math.max(10, Math.ceil(Math.max(...state.seats.map((seat) => state.scores[seat.id])) / 10) * 10);

  /**
   * Ein Punktestreifen: Abschnitte je Wertungsart auf der gemeinsamen Skala, darunter die genauen Werte.
   * `grow` lässt die Abschnitte nacheinander aufbauen (Siegerehrung).
   */
  function strip(parts, scale, grow = false) {
    const segs = parts.map((points, kind) => `<i class="fl-seg ${KINDS[kind]} ${grow ? 'grow' : ''}" data-kind="${kind}" style="width:${points / scale * 100}%;--n:${kind}"></i>`).join('');
    const chips = parts.map((points, kind) => `<span class="fl-chip ${KINDS[kind]}" data-kind="${kind}" ${points ? '' : 'hidden'}>${NAMES[kind]} <b>${points}</b></span>`).join('');
    return `<span class="fl-track" style="--ticks:5">${segs}</span><span class="fl-chips">${chips}</span>`;
  }

  /**
   * Punkteansicht am Ende: ein Streifen je Person auf gemeinsamer Skala. Während der Schlusswertung wächst er
   * mit jedem gezählten Posten (`done` = schon gezählte Posten).
   */
  function tally(done) {
    const box = $('fl-hand');
    const scale = scaleOf(game);
    const key = `${game.seats.map((seat) => seat.id).join()}|${scale}`;
    if (box.dataset.tally !== key) {
      box.dataset.tally = key;
      box.innerHTML = `<div class="fl-tally" id="fl-tally" role="group" aria-label="Punkte nach Wertungsart">
        <div class="fl-ticks" aria-hidden="true">${Array.from({ length: 6 }, (_, i) => `<span>${scale / 5 * i}</span>`).join('')}</div>
        ${game.seats.map((seat) => `<div class="fl-trow" data-seat="${seat.id}">${app.avatar(seat, 'sm')}${strip([0, 0, 0, 0], scale)}<b class="fl-ttotal"></b></div>`).join('')}
      </div>`;
    }
    for (const seat of game.seats) {
      const parts = [...game.parts[seat.id]];
      for (const gain of game.finale.slice(done)) if (gain.seatId === seat.id) parts[gain.kind] -= gain.points;
      const row = box.querySelector(`.fl-trow[data-seat="${seat.id}"]`);
      parts.forEach((points, kind) => {
        row.querySelector(`.fl-seg[data-kind="${kind}"]`).style.width = `${points / scale * 100}%`;
        const chip = row.querySelector(`.fl-chip[data-kind="${kind}"]`);
        chip.hidden = !points;
        chip.querySelector('b').textContent = points;
      });
      row.querySelector('.fl-ttotal').textContent = parts.reduce((sum, points) => sum + points, 0);
      row.setAttribute('aria-label', `${seat.name}: ${parts.map((points, kind) => `${NAMES[kind]} ${points}`).join(', ')}`);
    }
    details(done >= game.finale.length);
  }

  /**
   * Einzelwertung zum Aufklappen: jede Wertung der Partie als Zeile. Antippen zeigt das Gebiet auf dem Brett,
   * nochmal antippen hebt die Markierung auf.
   */
  function details(ready) {
    const box = $('fl-hand');
    let el = $('fl-detail');
    const list = ready ? game.details ?? [] : [];
    if (!list.length) {
      el?.remove();
      detailPick = null;
      return;
    }
    if (!el) {
      el = document.createElement('div');
      el.className = 'fl-detail';
      el.id = 'fl-detail';
      box.append(el);
    }
    const key = `${list.length}|${detailOpen}|${detailPick}`;
    if (el.dataset.key === key) return;
    el.dataset.key = key;
    const names = (ids) => ids.map((id) => esc(app.seatName(id))).join(' & ');
    const rows = !detailOpen ? '' : `<ol class="fl-dlist">${list.map((d, i) => {
      const seats = Object.keys(d.counts);
      const contest = seats.length > 1 ? `<small class="fl-dnote">Figuren: ${seats.map((id) => `${esc(app.seatName(id))} ${d.counts[id]}`).join(', ')}</small>` : '';
      // Ödland zählt nach fertigen Städten am Rand, nicht nach Größe
      const size = d.kind === 3 ? '' : d.kind === 0 ? `${d.towns === 1 ? '1 fertige Stadt' : `${d.towns ?? 0} fertige Städte`} am Rand · ` : `${d.cells.length} Plättchen · `;
      return `<li><button type="button" class="fl-ditem ${i === detailPick ? 'on' : ''}" data-detail="${i}" aria-pressed="${i === detailPick}" style="--c:${app.seatColor(d.winners[0])}">
        <span class="fl-chip ${KINDS[d.kind]}">${NAMES[d.kind]}</span>
        <span class="fl-dwho">${names(d.winners)} <b>+${d.points}</b></span>
        <small class="fl-dwhen">${size}${d.final ? 'Schlusswertung' : 'fertig gebaut'}</small>${contest}
      </button></li>`;
    }).join('')}</ol>`;
    el.innerHTML = `<button type="button" class="fl-dtoggle" id="fl-detail-toggle" aria-expanded="${detailOpen}">Einzelwertung <b>${list.length}</b><span aria-hidden="true">${detailOpen ? '▴' : '▾'}</span></button>
      ${detailOpen ? '<p class="fl-dhint">Tippe eine Wertung an – das Gebiet leuchtet auf dem Brett.</p>' : ''}${rows}`;
  }

  /** Holt das markierte Gebiet in den Blick. */
  function showPicked() {
    const cells = [...document.querySelectorAll('#fl-map .fl-cell.picked')];
    if (!cells.length) return;
    const map = $('fl-map');
    const board = $('fl-board');
    const mid = (from, size) => (Math.min(...cells.map((c) => c[from])) + Math.max(...cells.map((c) => c[from] + c[size]))) / 2;
    board.scrollLeft = map.offsetLeft + mid('offsetLeft', 'offsetWidth') - board.clientWidth / 2;
    board.scrollTop = map.offsetTop + mid('offsetTop', 'offsetHeight') - board.clientHeight / 2;
    board.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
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

  /** Drehungen, in denen das gewählte Plättchen auf dieses Feld passt. */
  const turnsAt = (cell) => (myTurn() ? [0, 1, 2, 3].filter((turn) => cell in (game.options?.[selected]?.[turn] ?? {})) : []);

  /** Alle Felder, auf die das gewählte Plättchen in irgendeiner Drehung passt. */
  function reachable() {
    const cells = new Set();
    for (const byTurn of game.options?.[selected] ?? []) for (const cell of Object.keys(byTurn)) cells.add(cell);
    return [...cells];
  }

  /**
   * Bringt das gewählte Plättchen in eine Drehung, die auf dieses Feld passt – die jetzige, sonst die
   * nächste im Uhrzeigersinn. `false`, wenn es dort gar nicht passt.
   */
  function turnTo(cell) {
    const fitting = turnsAt(cell);
    if (!fitting.length) return false;
    const now = turns[selected];
    if (!fitting.includes(now)) {
      turns[selected] = [1, 2, 3].map((n) => (now + n) % 4).find((turn) => fitting.includes(turn));
      whirlFrom(now);
    }
    return true;
  }

  /**
   * Dreht das gewählte Handplättchen weiter; Drehungen, die nirgends passen, werden übersprungen.
   * Liegt es schon auf einem Feld, dreht es sich dort weiter.
   */
  function rotate() {
    if (target !== null) return rotateInPlace();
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

  /**
   * Schickt den Zug: gewähltes Plättchen aufs Zielfeld, mit der vorgemerkten Figur oder ohne (null).
   * Der Knopf zeigt sofort, dass der Zug unterwegs ist. Kommt keine Antwort (Funkloch), wird still
   * wiederholt – der Server erkennt an `seq`, ob der erste Versuch doch schon angekommen war.
   */
  async function send() {
    if (sending) return;
    const mine = { tile: selected, rotation: turns[selected], cell: target, figure, seq: game.lastMove?.seq ?? 0 };
    sending = mine;
    draw();
    let ok = null;
    for (let i = 0; i < SEND_TRIES && ok === null && sending === mine; i++) ok = await app.move('place', mine, { quiet: true });
    if (sending !== mine) return; // der neue Stand ist schon da
    if (ok) {
      // angenommen – der neue Stand räumt auf (Sicherheitsnetz, falls er ausbleibt)
      setTimeout(() => { if (sending === mine) { sending = null; if (game) draw(); } }, 8000);
      return;
    }
    sending = null;
    if (ok === null) app.toast('Keine Verbindung – das Plättchen wurde nicht gelegt. Bitte nochmal versuchen.', 'error', 4000);
    if (game && document.body.contains($('fl-map'))) draw();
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
      if (event.target.closest('#fl-stack')) {
        restOpen = !restOpen;
        return draw();
      }
      if (event.target.closest('#fl-detail-toggle')) {
        detailOpen = !detailOpen;
        if (!detailOpen) detailPick = null;
        draw();
        return $('fl-detail-toggle')?.focus();
      }
      const item = event.target.closest('[data-detail]');
      if (item) {
        const index = Number(item.dataset.detail);
        detailPick = detailPick === index ? null : index;
        draw();
        return showPicked();
      }
      oneWay = null;
      if (sending) return;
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
        // ein anderes Feld: dort liegt das Plättchen gleich passend gedreht
        target = cell.dataset.cell;
        turnTo(target);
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
    title: 'Rostland',
    // Titelbild: vier passende Plättchen (Stadt mit Uhrturm, Ruine, Pfad) und ein Zahnrad obenauf
    art: `<span class="fl-art">${['01101T', '00010K', '12000-', '00020-'].map((code) => `<i>${picture(code)}</i>`).join('')}`
      + `<svg class="fl-svg fl-art-cog" viewBox="-13 -13 26 26" aria-hidden="true">${cog([0, 0], 9)}</svg></span>`,
    rules: RULES,
    unit: 'Punkte',
    soloHint: 'Du allein – wie viele Punkte holst du aus der Landschaft?',
    modeTexts: {
      alone: { text: 'Du allein auf Punktejagd – in aller Ruhe.' },
      solo: { text: 'Du gegen Computer-Gegner, die dir Städte und Pfade streitig machen.' },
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
        sending = null;
        if (myTurn()) preselect();
      }
      if (seq !== lastSeq) {
        if (seq !== null && lastSeq !== undefined) freshUntil = Date.now() + 1300;
        lastSeq = seq;
      }
      // Gerade zu Ende gegangen (letztes Plättchen oder „Partie beenden“): erst das Plättchen zeigen, dann mitzählen
      if (game.phase === 'finished' && lastPhase === 'playing') startCount(freshUntil > Date.now() ? 1300 : 300);
      if (game.phase !== 'finished' && countStep) {
        countTimers.forEach(clearTimeout);
        countStep = 0;
      }
      lastPhase = game.phase;
      draw();
    },

    holdFinish: () => Date.now() < finishAt,

    /** Siegerehrung: woher die Punkte kommen – als Streifen auf gemeinsamer Skala, der sich Art für Art aufbaut. */
    rankingExtra(seatId, state) {
      const parts = state.game.parts?.[seatId];
      return parts ? `<span class="fl-trow">${strip(parts, scaleOf(state.game), true)}</span>` : '';
    },

    reset() {
      game = null;
      sending = null;
      turnKey = null;
      revealKey = null;
      overview = false;
      detailOpen = false;
      detailPick = null;
      lastSeq = null;
      target = null;
      choosing = false;
      finishAt = 0;
      countTimers.forEach(clearTimeout);
      countTimers = [];
      countStep = 0;
      lastPhase = null;
    },
  });
})();
