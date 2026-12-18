// „Flurfunk“: Rätsel-Generator. Aus einer Startzahl entsteht ein Büro-Grundriss (unregelmäßiger Umriss, Räume in
// freien Formen, Möbel), eine Lösung (eine Person je Zeile und Spalte) und Hinweise, die genau diese Lösung
// übrig lassen. Die Schwierigkeit steckt in der Art der Hinweise und in den Schlüssen, die man braucht:
//   1 Leicht  – direkte Hinweise (Raum, Möbel, Ecke …)
//   2 Mittel  – dazu Verneinungen, Entweder-oder, Zeilen und Spalten
//   3 Schwer  – dazu Bezüge zwischen Personen (westlich von …, allein im Raum …)
//   4 Profi   – dazu Verschränkungen (genau eine Person …, allein mit …); braucht auch mal eine Fallunterscheidung
// Alles hier ist deterministisch: dieselbe Startzahl ergibt dasselbe Rätsel (so genügt sie als Spielstand).

/**
 * Stand des Generators. Jeder Fall merkt sich, mit welchem Stand er gebaut wurde, und wird genauso wieder gebaut.
 * 2: „Leicht“ geht Schritt für Schritt auf – immer hat eine Person nur noch genau ein mögliches Feld.
 * 3: Fenster nur dort, wo nichts davorsteht (kein Regal, keine Pflanze …).
 * 4: „im Raum, aber nicht neben …“ nur mit Möbeln, die es in diesem Raum auch gibt.
 * 5: Möbel stehen sinnvoll (Stühle am Tisch, Regale an der Wand, alles erreichbar).
 * 6: Die Geschichte des Falls wird aus Bausteinen zusammengesetzt (`storyOf`) – statt neun festen Texten.
 * 7: Hinweise einer Person ergänzen sich: Keiner wiederholt nur, was die anderen schon sagen, und bei „entweder – oder“
 *    bleiben beide Möglichkeiten offen.
 */
export const VERSION = 7;
export const SIZES = [6, 7, 8, 9, 10, 11, 12] as const;
export const LEVELS = ['Leicht', 'Mittel', 'Schwer', 'Profi'] as const;
/** Kleinste und größte Rastergröße je Stufe – die Stufe bestimmt, wie groß ein Fall wird. */
export const LEVEL_SIZES = [[6, 7], [7, 9], [9, 11], [10, 12]] as const;

export type ThingType = 'chair' | 'sofa' | 'bench' | 'table' | 'plant' | 'shelf' | 'printer' | 'coffee' | 'car';
/** Möbel: Wortform für die Hinweise („neben …“) und ob man darauf sitzen kann (sonst ist das Feld gesperrt). */
export const THINGS: Record<ThingType, { dat: string; name: string; sit: boolean }> = {
  chair: { dat: 'einem Stuhl', name: 'Stuhl', sit: true },
  sofa: { dat: 'einem Sofa', name: 'Sofa', sit: true },
  bench: { dat: 'einer Bank', name: 'Bank', sit: true },
  table: { dat: 'einem Tisch', name: 'Tisch', sit: false },
  plant: { dat: 'einer Pflanze', name: 'Pflanze', sit: false },
  shelf: { dat: 'einem Regal', name: 'Regal', sit: false },
  printer: { dat: 'einem Drucker', name: 'Drucker', sit: false },
  coffee: { dat: 'einer Kaffeemaschine', name: 'Kaffeemaschine', sit: false },
  car: { dat: 'einem Auto', name: 'Auto', sit: false },
};

export interface Person {
  name: string;
  short: string;
  g: 'f' | 'm';
  /** „die Chefin“, „der Chefin“ (wessen), „der Chefin“ (wem). */
  nom: string;
  gen: string;
  dat: string;
}
const person = (name: string, short: string, g: 'f' | 'm', gen = g === 'f' ? name : `${name}s`): Person => ({
  name, short, g,
  nom: `${g === 'f' ? 'die' : 'der'} ${name}`,
  gen: `${g === 'f' ? 'der' : 'des'} ${gen}`,
  dat: `${g === 'f' ? 'der' : 'dem'} ${name}`,
});
export const PEOPLE: readonly Person[] = [
  person('Chefin', 'Ch', 'f'), person('Buchhalter', 'Bu', 'm'), person('Praktikantin', 'Pr', 'f'), person('Azubi', 'Az', 'm'),
  person('Sekretärin', 'Se', 'f'), person('Hausmeister', 'Ha', 'm'), person('Anwältin', 'An', 'f'), person('Verkäufer', 'Ve', 'm'),
  person('Designerin', 'De', 'f'), person('Techniker', 'Te', 'm'), person('Köchin', 'Kö', 'f'), person('Kurier', 'Ku', 'm'),
  person('Pförtner', 'Pf', 'm'),
];

interface RoomKind { name: string; in: string; palette: [ThingType, number][] }
const OFFICE: [ThingType, number][] = [['chair', 3], ['table', 2], ['plant', 2], ['shelf', 1.5], ['printer', 0.7], ['sofa', 0.7], ['coffee', 0.3]];
const INSIDE: readonly RoomKind[] = [
  { name: 'Großraumbüro', in: 'im Großraumbüro', palette: OFFICE },
  { name: 'Teeküche', in: 'in der Teeküche', palette: [['coffee', 2], ['table', 2], ['chair', 2], ['plant', 1]] },
  { name: 'Besprechung', in: 'im Besprechungsraum', palette: [['table', 3], ['chair', 4], ['plant', 1]] },
  { name: 'Empfang', in: 'am Empfang', palette: [['table', 2], ['sofa', 2], ['plant', 2], ['chair', 1]] },
  { name: 'Kopierraum', in: 'im Kopierraum', palette: [['printer', 3], ['shelf', 2], ['plant', 1]] },
  { name: 'Chefbüro', in: 'im Chefbüro', palette: [['table', 2], ['chair', 2], ['sofa', 1], ['plant', 2], ['shelf', 1]] },
  { name: 'Lager', in: 'im Lager', palette: [['shelf', 4], ['table', 1], ['chair', 1]] },
  { name: 'Archiv', in: 'im Archiv', palette: [['shelf', 4], ['chair', 1], ['plant', 1]] },
  { name: 'Kantine', in: 'in der Kantine', palette: [['table', 3], ['chair', 4], ['coffee', 1], ['plant', 1]] },
  { name: 'Flur', in: 'im Flur', palette: [['plant', 2], ['sofa', 1], ['printer', 1], ['shelf', 1]] },
  { name: 'Werkstatt', in: 'in der Werkstatt', palette: [['table', 2], ['shelf', 3], ['chair', 1]] },
];
const OUTSIDE: readonly RoomKind[] = [
  { name: 'Parkplatz', in: 'auf dem Parkplatz', palette: [['car', 5], ['plant', 1]] },
  { name: 'Innenhof', in: 'im Innenhof', palette: [['bench', 3], ['plant', 3], ['table', 1]] },
  { name: 'Terrasse', in: 'auf der Terrasse', palette: [['bench', 2], ['table', 2], ['plant', 2], ['chair', 2]] },
  { name: 'Raucherecke', in: 'in der Raucherecke', palette: [['bench', 3], ['plant', 2]] },
];

/** Die festen Fälle bis Stand 5: Was ist passiert (mit „wessen“), und der Satz zur Auflösung. */
const STORIES: readonly { title: string; text: string; tip: string }[] = [
  { title: 'Der Joghurt-Fall', text: 'Der Joghurt {gen} ist weg – dabei stand der Name groß auf dem Deckel, und die Mittagspause ist damit gelaufen. Wer hat ihn aus dem Kühlschrank gegessen?', tip: 'Der leere Becher lag im Papierkorb.' },
  { title: 'Der Stick-Fall', text: 'Im ganzen Büro geht nichts mehr: Ein Virus hat das Netz lahmgelegt. Er kam von einem gefundenen USB-Stick, der im Rechner {gen} steckte. Wer hat ihn dort eingesteckt?', tip: 'Fremde Sticks gehören nicht in den Rechner.' },
  { title: 'Der Tassen-Fall', text: 'Die Lieblingstasse {gen} ist zerbrochen – ein Erbstück, nicht zu ersetzen. Und statt es zuzugeben, hat jemand die Scherben versteckt. Wer war das?', tip: 'Die Scherben lagen unter der Spüle.' },
  { title: 'Der Paketmail-Fall', text: 'Am Rechner {gen} hat jemand auf den Link in einer gefälschten Paketmail geklickt – jetzt sind alle Dateien gesperrt, und Fremde verlangen Lösegeld. Wer hat geklickt?', tip: 'Erst den Absender prüfen, dann klicken.' },
  { title: 'Der Kuchen-Fall', text: 'Der Geburtstagskuchen {gen} war als Überraschung für die Feier am Nachmittag gedacht – jetzt fehlt ein großes Stück, und die Überraschung ist dahin. Wer hat ihn heimlich angeschnitten?', tip: 'Die Krümel führten bis zum Schreibtisch.' },
  { title: 'Der Zettel-Fall', text: 'Das Passwort {gen} klebte auf einem Zettel am Bildschirm, für jeden Besucher lesbar – nun müssen alle Zugänge gesperrt und neu vergeben werden. Wer hat den Zettel geschrieben und aufgehängt?', tip: 'Passwörter gehören nicht an den Bildschirm.' },
  { title: 'Der Pflanzen-Fall', text: 'Die Zimmerpflanze {gen}, seit Jahren liebevoll gepflegt, lässt alle Blätter hängen: Jemand hat sie mit kaltem Kaffee gegossen. Wer war das?', tip: 'Die Pflanze hat es überlebt.' },
  { title: 'Der Stuhl-Fall', text: 'Der Bürostuhl {gen} war heimlich ganz nach unten gestellt – beim Hinsetzen gab es einen bösen Schreck, der Kaffee landete auf den Unterlagen, und der Rücken zwickt bis heute. Wer hat den Stuhl verstellt?', tip: 'Der Hebel ist rechts unter dem Sitz.' },
  { title: 'Der Rundmail-Fall', text: 'Vom Rechner {gen} aus ging eine peinliche Antwort „an alle“ – die ganze Firma hat mitgelesen, was nur für eine Person bestimmt war. Wer hat sie abgeschickt?', tip: '„Allen antworten“ ist selten nötig.' },
];

export interface Clue {
  /** Zu welcher Person gehört der Hinweis (null: gilt für den ganzen Fall)? */
  who: number | null;
  /** Mit *…* ist hervorgehoben, worauf es ankommt. */
  text: string;
  tier: number;
}

export interface Puzzle {
  n: number;
  level: number;
  /** n×n Felder, zeilenweise: Raum des Felds, −1 = gehört nicht zum Grundriss. */
  room: number[];
  rooms: { name: string; outside: boolean }[];
  things: { type: ThingType; cells: number[] }[];
  windows: { cell: number; side: 'n' | 'e' | 's' | 'w' }[];
  people: Person[];
  victim: number;
  title: string;
  story: string;
  tip: string;
  clues: Clue[];
  /** Feld je Person – bleibt auf dem Server. */
  solution: number[];
  culprit: number;
}

// ---- Zufall ----------------------------------------------------------------------------------------------------

type Rnd = () => number;
const mulberry = (seed: number): Rnd => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const int = (rnd: Rnd, min: number, max: number) => min + Math.floor(rnd() * (max - min));
const pick = <T>(rnd: Rnd, list: readonly T[]): T => list[int(rnd, 0, list.length)];
const shuffle = <T>(rnd: Rnd, list: T[]): T[] => {
  for (let i = list.length - 1; i > 0; i--) {
    const j = int(rnd, 0, i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
};
const weighted = <T>(rnd: Rnd, list: readonly (readonly [T, number])[]): T => {
  let at = rnd() * list.reduce((sum, [, w]) => sum + w, 0);
  for (const [value, w] of list) {
    at -= w;
    if (at < 0) return value;
  }
  return list[list.length - 1][0];
};

// ---- Fall-Geschichten ------------------------------------------------------------------------------------------
// Ab Stand 6 entsteht die Geschichte aus Bausteinen: ein Thema (Essen weg, etwas zerbrochen, ein Streich …), dazu
// ein Gegenstand, was genau passiert ist, die Frage und der Satz zur Auflösung. Die Bausteine eines Themas passen
// alle zueinander – so kommen aus wenigen Zeilen ein paar tausend Fälle, die trotzdem Sinn ergeben.

type Gender = 'm' | 'f' | 'n';
interface Theme {
  /** Gegenstände: Wort (steht auch im Titel) und Geschlecht. */
  items: readonly (readonly [string, Gender])[];
  /** Anfang des Texts. Platzhalter: {Der} {ihn} {er} {Er} {Wort} – und {gen} für die betroffene Person. */
  open: string;
  /** Wie es weitergeht (schließt direkt an). */
  more: readonly string[];
  ask: readonly string[];
  tip: readonly string[];
}
const LOCK = 'Wer den Platz verlässt, sperrt den Bildschirm.';
const THEMES: readonly Theme[] = [
  {
    items: [['Joghurt', 'm'], ['Nudelsalat', 'm'], ['Schokoriegel', 'm'], ['Pudding', 'm'], ['Obstsalat', 'm'], ['Pausenbrot', 'n'], ['Müsli', 'n'], ['Käsebrötchen', 'n'], ['Lasagne', 'f']],
    open: '{Der} {Wort} {gen} ist weg',
    more: [
      ' – dabei stand der Name groß drauf, und die Mittagspause ist damit gelaufen.',
      ' – obwohl ein Zettel „Finger weg“ daran klebte. Bis zum Feierabend gibt es jetzt nur trockene Kekse.',
      ' – dabei war {er} ganz hinten im Kühlschrank versteckt. Der Magen knurrt bis in den Nachmittag.',
      ' – extra für heute mitgebracht, und die Kantine hat schon zu.',
    ],
    ask: ['Wer hat {ihn} aus dem Kühlschrank gegessen?', 'Wer hat {ihn} heimlich gegessen?', 'Wer hat sich bedient?'],
    tip: ['Die Reste lagen im Papierkorb.', 'Fremdes Essen bleibt im Kühlschrank.', 'Wer Hunger hat, fragt vorher.'],
  },
  {
    items: [['Lieblingstasse', 'f'], ['Blumenvase', 'f'], ['Teekanne', 'f'], ['Müslischale', 'f'], ['Kaffeebecher', 'm'], ['Glaskrug', 'm'], ['Bilderrahmen', 'm']],
    open: '{Der} {Wort} {gen} ist zerbrochen',
    more: [
      ' – ein Erbstück, nicht zu ersetzen. Und statt es zuzugeben, hat jemand die Scherben versteckt.',
      ' – ein Geschenk zum Jubiläum. Jemand hat die Scherben einfach unter den Schrank gekehrt.',
      ' – seit Jahren jeden Tag in Gebrauch. Gemeldet hat sich niemand, nur ein Rest Kleber klebt noch am Tisch.',
    ],
    ask: ['Wer war das?', 'Wer hat {ihn} fallen lassen?'],
    tip: ['Die Scherben lagen unter der Spüle.', 'Scherben bringen Glück – Zugeben auch.', 'Ein ehrliches „Tut mir leid“ hätte gereicht.'],
  },
  {
    items: [['Tacker', 'm'], ['Locher', 'm'], ['Regenschirm', 'm'], ['Taschenrechner', 'm'], ['Lieblingsstift', 'm'], ['Kopfhörer', 'm'], ['Ladekabel', 'n'], ['Sitzkissen', 'n'], ['Schere', 'f']],
    open: '{Der} {Wort} {gen} ist verschwunden',
    more: [
      ' – ausgerechnet heute, wo {er} dringend gebraucht wird. Jemand hat {ihn} „nur kurz“ ausgeliehen und nie zurückgebracht.',
      ' – schon zum dritten Mal in diesem Monat. Diesmal lag nicht einmal ein Zettel da.',
      ' – dabei stand der Name mit dickem Filzstift drauf. Die halbe Abteilung hat schon mitgesucht.',
    ],
    ask: ['Wer hat {ihn} genommen?', 'Wer hat {ihn} mitgehen lassen?'],
    tip: ['{Er} lag in einer fremden Schublade.', 'Ausleihen ist erlaubt – Zurückbringen auch.', 'Ein Zettel „Bin gleich wieder da“ hätte geholfen.'],
  },
  {
    items: [['Geburtstagskuchen', 'm'], ['Marmorkuchen', 'm'], ['Abschiedstorte', 'f'], ['Pralinenschachtel', 'f'], ['Keksdose', 'f']],
    open: '{Der} {Wort} {gen} war als Überraschung für',
    more: [
      ' die Feier am Nachmittag gedacht – jetzt fehlt die Hälfte, und die Überraschung ist dahin.',
      ' das Jubiläum der Abteilung gedacht – jetzt fehlt gut ein Drittel, und für alle reicht es nicht mehr.',
      ' den Abschied einer Kollegin gedacht – jetzt hat schon jemand zugegriffen, und neu besorgen geht nicht mehr.',
    ],
    ask: ['Wer hat heimlich genascht?', 'Wer konnte nicht warten?'],
    tip: ['Die Krümel führten bis zum Schreibtisch.', 'Vorfreude ist die schönste Freude.', 'Geteilt schmeckt es besser – aber erst zur Feier.'],
  },
  {
    items: [['Zimmerpflanze', 'f'], ['Orchidee', 'f'], ['Kaktus', 'm'], ['Bonsai', 'm'], ['Gummibaum', 'm'], ['Basilikum', 'n']],
    open: '{Der} {Wort} {gen}, seit Jahren liebevoll gepflegt, lässt alles hängen: Jemand hat {ihn}',
    more: [' mit kaltem Kaffee gegossen.', ' mit dem Rest aus der Colaflasche gegossen.', ' als Ablage für den nassen Regenschirm benutzt.', ' über das Wochenende auf die heiße Heizung gestellt.'],
    ask: ['Wer war das?'],
    tip: ['{Er} hat es überlebt.', 'Pflanzen trinken Wasser – sonst nichts.'],
  },
  {
    items: [['Paketmail', 'f'], ['Bankmail', 'f'], ['Gewinnmail', 'f'], ['Rechnungsmail', 'f']],
    open: 'Am Rechner {gen} hat jemand auf den Link in einer gefälschten {Wort} geklickt',
    more: [
      ' – jetzt sind alle Dateien gesperrt, und Fremde verlangen Lösegeld.',
      ' – jetzt muss die IT den Rechner neu aufsetzen, und die Arbeit einer Woche ist weg.',
      ' – jetzt verschickt das Postfach von selbst Werbung an alle Kunden.',
    ],
    ask: ['Wer hat geklickt?'],
    tip: ['Erst den Absender prüfen, dann klicken.', 'Im Zweifel lieber bei der IT nachfragen.', 'Echte Absender drängeln nicht.'],
  },
  {
    items: [['Stick', 'm']],
    open: 'Im ganzen Büro geht nichts mehr: Ein Virus hat das Netz lahmgelegt. Er kam von einem fremden USB-Stick, der im Rechner {gen} steckte',
    more: [' – gefunden auf dem Parkplatz.', ' – ein Werbegeschenk von der Messe.', ' – er lag herrenlos im Aufzug.'],
    ask: ['Wer hat ihn dort eingesteckt?'],
    tip: ['Fremde Sticks gehören nicht in den Rechner.', 'Fundsachen gehen zur IT, nicht in den Rechner.'],
  },
  {
    items: [['Passwort', 'n']],
    open: 'Das Passwort {gen}',
    more: [
      ' klebte auf einem Zettel am Bildschirm, für jeden Besucher lesbar – nun müssen alle Zugänge gesperrt und neu vergeben werden.',
      ' hing an der Pinnwand in der Teeküche – nun kennt es auch der Getränkelieferant, und alle Zugänge werden neu vergeben.',
      ' stand groß auf dem Whiteboard im Besprechungsraum – mitten im Kundentermin.',
    ],
    ask: ['Wer hat es dort hingeschrieben?'],
    tip: ['Passwörter gehören in den Kopf, nicht an die Wand.', 'Ein Passwort, das alle kennen, ist keins.'],
  },
  {
    items: [['Rundmail', 'f']],
    open: 'Vom Rechner {gen} aus ging',
    more: [
      ' eine peinliche Antwort „an alle“ – die ganze Firma hat mitgelesen, was nur für eine Person bestimmt war.',
      ' eine Einladung zur „Pflicht-Polonaise um 15 Uhr“ an die ganze Firma – und zwölf Leute haben schon zugesagt.',
      ' eine Kündigung des Kaffee-Abos an den Lieferanten – seit heute Morgen ist die Maschine leer.',
    ],
    ask: ['Wer hat sie abgeschickt?'],
    tip: ['„Allen antworten“ ist selten nötig.', LOCK],
  },
  {
    items: [['Kalender', 'm']],
    open: 'Im Kalender {gen} stand plötzlich',
    more: [
      ' ein Termin „Tanzkurs mit der Geschäftsführung“ – und er war schon bestätigt.',
      ' eine Besprechung um sechs Uhr früh – und alle Eingeladenen kamen pünktlich.',
      ' „ganztägig Urlaub“ – dabei war heute die Abgabe.',
    ],
    ask: ['Wer hat das eingetragen?'],
    tip: [LOCK, 'Windows-Taste und L – mehr braucht es nicht.'],
  },
  {
    items: [['Stuhl', 'm']],
    open: 'Der Bürostuhl {gen} war heimlich ganz nach unten gestellt',
    more: [
      ' – beim Hinsetzen gab es einen bösen Schreck, und der Kaffee landete auf den Unterlagen.',
      ' – ausgerechnet kurz vor der wichtigen Besprechung.',
      ' – und der Rücken zwickt bis heute.',
    ],
    ask: ['Wer hat den Stuhl verstellt?'],
    tip: ['Der Hebel ist rechts unter dem Sitz.'],
  },
  {
    items: [['Bildschirm', 'm']],
    open: 'Der Bildschirm {gen} stand plötzlich auf dem Kopf',
    more: [
      ' – eine halbe Stunde hat es gedauert, bis die IT die richtige Tastenkombination fand.',
      ' – mitten in der Videokonferenz mit dem wichtigsten Kunden.',
      ' – und jeder Versuch, ihn zurückzudrehen, machte es nur schlimmer.',
    ],
    ask: ['Wer hat ihn gedreht?'],
    tip: ['Strg, Alt und Pfeil nach oben.', LOCK],
  },
  {
    items: [['Maus', 'f']],
    open: 'Die Maus {gen} wollte nicht mehr: Jemand hatte den Sensor mit einem Klebezettel zugeklebt',
    more: [' – die IT hat schon eine neue bestellt.', ' – eine Stunde lang wurde der Rechner neu gestartet, bis es jemand merkte.', ' – auf dem Zettel war ein Smiley.'],
    ask: ['Wer hat den Zettel aufgeklebt?'],
    tip: ['Erst unter die Maus schauen, dann die IT rufen.'],
  },
  {
    items: [['Tastatur', 'f']],
    open: 'Auf der Tastatur {gen} waren Tasten vertauscht',
    more: [
      ' – nach drei falschen Passwörtern war das Konto gesperrt.',
      ' – der Brief an den Kunden begann mit „Sehr geehrte Damen und Herrem“.',
      ' – es fiel erst auf, als gar nichts mehr stimmte.',
    ],
    ask: ['Wer hat die Tasten umgesteckt?'],
    tip: ['Tasten lassen sich einfach abziehen – und wieder aufstecken.'],
  },
  {
    items: [['Parkplatz', 'm']],
    open: 'Auf dem Parkplatz {gen} stand heute Morgen ein fremdes Auto',
    more: [
      ' – der eigene Wagen musste drei Straßen weiter parken, und der erste Termin war geplatzt.',
      ' – quer über zwei Plätze, den ganzen Vormittag.',
      ' – trotz des Schilds mit dem Namen.',
    ],
    ask: ['Wer hat dort geparkt?'],
    tip: ['Das Schild mit dem Namen hängt nicht zum Spaß da.'],
  },
  {
    items: [['Fenster', 'n']],
    open: 'Das Fenster am Platz {gen} stand die ganze Nacht offen',
    more: [
      ' – der Regen hat die Unterlagen durchnässt.',
      ' – die Heizung lief dagegen an, und morgens war es trotzdem eiskalt.',
      ' – morgens saß eine Taube auf dem Schreibtisch.',
    ],
    ask: ['Wer hat es offen gelassen?'],
    tip: ['Wer zuletzt geht, schließt die Fenster.'],
  },
];
const FORMS: Record<Gender, Record<string, string>> = {
  m: { Der: 'Der', ihn: 'ihn', er: 'er', Er: 'Er' },
  f: { Der: 'Die', ihn: 'sie', er: 'sie', Er: 'Sie' },
  n: { Der: 'Das', ihn: 'es', er: 'es', Er: 'Es' },
};

/** Die Geschichte zur Startzahl: Titel, Text (mit {gen} für die betroffene Person, die Frage am Schluss) und Auflösung. */
export function storyOf(seed: number, v: number = VERSION): { title: string; text: string; tip: string } {
  if (v < 6) return STORIES[seed % STORIES.length];
  // eigener Zufall – der Titel steht so auch ohne das Rätsel fest (Schreibtisch)
  const rnd = mulberry((seed ^ 0x5f3759df) >>> 0);
  // Themen mit vielen Gegenständen kommen öfter, die anderen aber nicht zu selten
  const theme = weighted(rnd, THEMES.map((t) => [t, Math.max(2, t.items.length)] as const));
  const [word, g] = pick(rnd, theme.items);
  const fill = (text: string) => text.replace(/\{(Der|ihn|er|Er|Wort)\}/g, (_, key: string) => (key === 'Wort' ? word : FORMS[g][key]));
  return {
    title: `Der ${word}-Fall`,
    text: fill(`${theme.open}${pick(rnd, theme.more)} ${pick(rnd, theme.ask)}`),
    tip: fill(pick(rnd, theme.tip)),
  };
}
export const storyTitle = (seed: number, v: number = VERSION): string => storyOf(seed, v).title;

// ---- Grundriss -------------------------------------------------------------------------------------------------

interface Layout {
  n: number;
  room: number[];
  rooms: { name: string; in: string; outside: boolean }[];
  things: { type: ThingType; cells: number[] }[];
  thingAt: (ThingType | null)[];
  windows: { cell: number; side: 'n' | 'e' | 's' | 'w' }[];
}

const STEPS = [[-1, 0, 'n'], [0, 1, 'e'], [1, 0, 's'], [0, -1, 'w']] as const;

function layout(rnd: Rnd, n: number, v: number): Layout | null {
  const at = (r: number, c: number) => r * n + c;
  const room = new Array<number>(n * n).fill(0);

  // Räume: das Quadrat immer wieder teilen …
  const count = Math.round(n * 0.72) + int(rnd, 0, 2);
  const rects = [{ r: 0, c: 0, h: n, w: n }];
  while (rects.length < count) {
    const open = rects.filter((q) => q.w >= 4 || q.h >= 4);
    if (open.length === 0) break;
    const q = weighted(rnd, open.map((o) => [o, (o.w * o.h) ** 2] as const));
    const wide = q.w >= 4 && (q.h < 4 || (q.w === q.h ? rnd() < 0.5 : (q.w > q.h) === (rnd() < 0.75)));
    if (wide) {
      const cut = int(rnd, 2, q.w - 1);
      rects.push({ r: q.r, c: q.c + cut, h: q.h, w: q.w - cut });
      q.w = cut;
    } else {
      const cut = int(rnd, 2, q.h - 1);
      rects.push({ r: q.r + cut, c: q.c, h: q.h - cut, w: q.w });
      q.h = cut;
    }
  }
  rects.forEach((q, i) => {
    for (let r = q.r; r < q.r + q.h; r++) for (let c = q.c; c < q.c + q.w; c++) room[at(r, c)] = i;
  });

  const connected = (id: number): boolean => {
    const cells = room.flatMap((v, i) => (v === id ? [i] : []));
    if (cells.length === 0) return true;
    const seen = new Set([cells[0]]);
    const todo = [cells[0]];
    while (todo.length) {
      const cell = todo.pop()!;
      for (const [dr, dc] of STEPS) {
        const r = Math.floor(cell / n) + dr;
        const c = (cell % n) + dc;
        if (r < 0 || c < 0 || r >= n || c >= n || room[at(r, c)] !== id || seen.has(at(r, c))) continue;
        seen.add(at(r, c));
        todo.push(at(r, c));
      }
    }
    return seen.size === cells.length;
  };
  const size = (id: number) => room.reduce((sum, v) => sum + (v === id ? 1 : 0), 0);

  // … und dann Ecken an den Nachbarraum abgeben: so entstehen L-Formen statt lauter Rechtecken
  for (const [i, q] of shuffle(rnd, rects.map((q, i) => [i, q] as const))) {
    if (rnd() < 0.35 || q.w < 2 || q.h < 2) continue;
    const side = int(rnd, 0, 4); // 0 oben, 1 rechts, 2 unten, 3 links
    const along = side % 2 === 0 ? q.w : q.h;
    const deep = side % 2 === 0 ? q.h : q.w;
    const len = int(rnd, 1, along);
    const depth = int(rnd, 1, Math.min(3, deep));
    const from = rnd() < 0.5 ? 0 : along - len;
    const block: number[] = [];
    let into = -2;
    for (let k = from; k < from + len && into !== -1; k++) {
      const [r0, c0, dr, dc] = side === 0 ? [q.r, q.c + k, 1, 0] : side === 2 ? [q.r + q.h - 1, q.c + k, -1, 0]
        : side === 3 ? [q.r + k, q.c, 0, 1] : [q.r + k, q.c + q.w - 1, 0, -1];
      const [br, bc] = [r0 - dr, c0 - dc];
      const beyond = br < 0 || bc < 0 || br >= n || bc >= n ? -1 : room[at(br, bc)];
      if (beyond < 0 || beyond === i || (into !== -2 && beyond !== into)) into = -1;
      else into = beyond;
      for (let d = 0; d < depth; d++) block.push(at(r0 + dr * d, c0 + dc * d));
    }
    if (into < 0 || block.some((cell) => room[cell] !== i)) continue;
    for (const cell of block) room[cell] = into;
    if (size(i) < 3 || !connected(i)) for (const cell of block) room[cell] = i;
  }

  // Umriss: an bis zu drei Ecken fehlt ein Stück
  const notches = n <= 6 ? int(rnd, 0, 2) : n <= 9 ? int(rnd, 1, 3) : int(rnd, 1, 4);
  const most = Math.max(1, Math.floor(n / 3));
  for (const corner of shuffle(rnd, [0, 1, 2, 3]).slice(0, notches)) {
    const h = int(rnd, 1, most + 1);
    const w = int(rnd, 1, most + 1);
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) room[at(corner < 2 ? r : n - 1 - r, corner % 2 ? n - 1 - c : c)] = -1;
  }

  // Zu kleine Reste gehen im Nachbarraum auf; jeder Raum muss zusammenhängen
  for (let i = 0; i < rects.length; i++) {
    if (size(i) === 0 || size(i) >= 2) continue;
    const cell = room.indexOf(i);
    const next = STEPS.map(([dr, dc]) => [Math.floor(cell / n) + dr, (cell % n) + dc])
      .filter(([r, c]) => r >= 0 && c >= 0 && r < n && c < n && room[at(r, c)] >= 0 && room[at(r, c)] !== i);
    if (next.length === 0) return null;
    room[cell] = room[at(next[0][0], next[0][1])];
  }
  const ids = [...new Set(room.filter((v) => v >= 0))];
  if (ids.length < 3 || ids.some((id) => !connected(id))) return null;
  for (let i = 0; i < room.length; i++) if (room[i] >= 0) room[i] = ids.indexOf(room[i]);

  // Draußen: ein paar Räume am Rand (nie der größte)
  const sizes = ids.map((_, id) => size(id));
  const biggest = sizes.indexOf(Math.max(...sizes));
  const edge = (id: number) => room.some((v, cell) => v === id && STEPS.some(([dr, dc]) => {
    const r = Math.floor(cell / n) + dr;
    const c = (cell % n) + dc;
    return r < 0 || c < 0 || r >= n || c >= n || room[at(r, c)] < 0;
  }));
  const outsideCount = n <= 6 ? int(rnd, 0, 2) : n <= 9 ? int(rnd, 1, 3) : int(rnd, 2, 4);
  const outside = new Set(shuffle(rnd, ids.map((_, id) => id).filter((id) => id !== biggest && edge(id))).slice(0, outsideCount));
  const inNames = shuffle(rnd, INSIDE.slice(1));
  const outNames = shuffle(rnd, [...OUTSIDE]);
  const kinds = ids.map((_, id) => (outside.has(id) ? outNames.pop()! : id === biggest ? INSIDE[0] : inNames.pop()!));
  if (kinds.some((kind) => !kind)) return null;

  // Möbel
  const thingAt = new Array<ThingType | null>(n * n).fill(null);
  const things: Layout['things'] = [];
  // Nachbarfelder im selben Raum; `wall`: das Feld liegt an einer Wand (oder am Rand) seines Raums
  const around = (cell: number, id: number) => STEPS.flatMap(([dr, dc]) => {
    const r = Math.floor(cell / n) + dr;
    const c = (cell % n) + dc;
    return r >= 0 && c >= 0 && r < n && c < n && room[at(r, c)] === id ? [at(r, c)] : [];
  });
  const wall = (cell: number, id: number) => around(cell, id).length < 4;
  const open = (cell: number) => !thingAt[cell] || THINGS[thingAt[cell]!].sit;
  /**
   * Ist der Raum so eingerichtet benutzbar? Alle begehbaren Felder hängen zusammen (keine abgeschnittene Nische), an
   * alles kommt man heran: Jedes Möbelstück hat ein freies Feld neben sich, ein Tisch an fast jedem seiner Felder
   * (bei einem Ecktisch darf das Eckstück an der Wand liegen).
   */
  const usable = (id: number, cells: number[]): boolean => {
    const walk = cells.filter(open);
    if (walk.length === 0) return false;
    const seen = new Set([walk[0]]);
    const todo = [walk[0]];
    while (todo.length) for (const o of around(todo.pop()!, id)) if (open(o) && !seen.has(o)) { seen.add(o); todo.push(o); }
    if (seen.size !== walk.length) return false;
    const reach = (cell: number) => around(cell, id).some(open);
    const grouped = new Set<number>();
    for (const cell of cells) {
      const type = thingAt[cell];
      if (!type || THINGS[type].sit) continue;
      if (type === 'car') continue; // Autos unten: je Auto
      if (type !== 'table') { if (!reach(cell)) return false; continue; }
      if (grouped.has(cell)) continue;
      const group = [cell];
      grouped.add(cell);
      for (let k = 0; k < group.length; k++) for (const o of around(group[k], id)) if (thingAt[o] === 'table' && !grouped.has(o)) { grouped.add(o); group.push(o); }
      if (group.filter((c) => !reach(c)).length > Math.floor(group.length / 3)) return false;
    }
    return things.every((thing) => thing.type !== 'car' || room[thing.cells[0]] !== id || thing.cells.some(reach));
  };
  kinds.forEach((kind, id) => {
    if (v < 5) return;
    const cells = room.flatMap((value, i) => (value === id ? [i] : []));
    const want = Math.round(cells.length * (0.26 + rnd() * 0.14));
    // Erst die Tische, zuletzt die Stühle – die stellen sich an einen Tisch
    const order: ThingType[] = ['table', 'car', 'shelf', 'printer', 'coffee', 'sofa', 'bench', 'plant', 'chair'];
    const wanted = Array.from({ length: want * 2 }, () => weighted(rnd, kind.palette));
    // Was den Raum ausmacht, steht auf jeden Fall drin: der Drucker im Kopierraum, das Auto auf dem Parkplatz, Tische im Büro
    const mark = kind.palette === OFFICE ? 'table' : kind.palette[0][0];
    if (want > 0 && !wanted.slice(0, want).includes(mark)) wanted[0] = mark;
    const types = [...wanted.slice(0, want).sort((a, b) => order.indexOf(a) - order.indexOf(b)), ...wanted.slice(want).filter((type) => type !== 'table')];
    let placed = 0;
    for (const type of types) {
      if (placed >= want) break;
      const empty = cells.filter((cell) => !thingAt[cell]);
      const atWall = empty.filter((cell) => wall(cell, id));
      const atTable = empty.filter((cell) => around(cell, id).some((o) => thingAt[o] === 'table'));
      // Stühle an den Tisch; Regal, Drucker, Kaffeemaschine, Sofa, Bank und drinnen die Pflanze an die Wand
      const spots = type === 'table' || type === 'car' || (type === 'plant' && outside.has(id)) ? empty
        : type === 'chair' && atTable.length > 0 ? atTable : atWall;
      for (const cell of shuffle(rnd, [...spots]).slice(0, 4)) {
        const own = [cell];
        const longer = type === 'car' ? 1 : type === 'table' ? int(rnd, 0, 3) : 0;
        const [dr, dc] = type === 'car' || rnd() < 0.5 ? [0, 1] : [1, 0];
        for (let k = 1; k <= longer; k++) {
          const r = Math.floor(cell / n) + dr * k;
          const c = (cell % n) + dc * k;
          if (r >= n || c >= n || room[at(r, c)] !== id || thingAt[at(r, c)]) break;
          own.push(at(r, c));
        }
        if (type === 'car' && own.length < 2) continue;
        for (const c of own) thingAt[c] = type;
        things.push({ type, cells: own });
        if (usable(id, cells)) { placed += own.length; break; }
        things.pop();
        for (const c of own) thingAt[c] = null;
      }
    }
    // An jeden Tisch gehört eine Sitzgelegenheit, wenn es in diesem Raum welche gibt
    const seat = (['chair', 'bench'] as const).find((type) => kind.palette.some(([t]) => t === type));
    const done = new Set<number>();
    for (const start of seat ? cells : []) {
      if (thingAt[start] !== 'table' || done.has(start)) continue;
      const group = [start];
      done.add(start);
      for (let k = 0; k < group.length; k++) for (const o of around(group[k], id)) if (thingAt[o] === 'table' && !done.has(o)) { done.add(o); group.push(o); }
      const beside = [...new Set(group.flatMap((cell) => around(cell, id)))].filter((cell) => thingAt[cell] !== 'table');
      if (beside.some((cell) => thingAt[cell] && THINGS[thingAt[cell]!].sit)) continue;
      for (const cell of shuffle(rnd, beside.filter((c) => !thingAt[c]))) {
        thingAt[cell] = seat!;
        things.push({ type: seat!, cells: [cell] });
        if (usable(id, cells)) break;
        things.pop();
        thingAt[cell] = null;
      }
    }
  });
  kinds.forEach((kind, id) => {
    if (v >= 5) return;
    const cells = room.flatMap((v, i) => (v === id ? [i] : []));
    const want = Math.round(cells.length * (0.26 + rnd() * 0.14));
    let placed = 0;
    for (let tries = 0; placed < want && tries < want * 4; tries++) {
      const type = weighted(rnd, kind.palette);
      const cell = pick(rnd, cells);
      if (thingAt[cell]) continue;
      const own = [cell];
      // Tische können lang sein, Autos belegen zwei Felder nebeneinander
      const longer = type === 'car' ? 1 : type === 'table' ? int(rnd, 0, 3) : 0;
      const [dr, dc] = type === 'car' || rnd() < 0.5 ? [0, 1] : [1, 0];
      for (let k = 1; k <= longer; k++) {
        const r = Math.floor(cell / n) + dr * k;
        const c = (cell % n) + dc * k;
        if (r >= n || c >= n || room[at(r, c)] !== id || thingAt[at(r, c)]) break;
        own.push(at(r, c));
      }
      if (type === 'car' && own.length < 2) continue;
      for (const c of own) thingAt[c] = type;
      things.push({ type, cells: own });
      placed += own.length;
    }
  });
  const free = (cell: number) => room[cell] >= 0 && (!thingAt[cell] || THINGS[thingAt[cell]!].sit);
  for (let k = 0; k < n; k++) {
    let row = 0;
    let col = 0;
    for (let j = 0; j < n; j++) {
      if (free(at(k, j))) row++;
      if (free(at(j, k))) col++;
    }
    if (row < 2 || col < 2) return null;
  }

  // Fenster: an Außenwänden der Innenräume
  const windows: Layout['windows'] = [];
  room.forEach((id, cell) => {
    if (id < 0 || outside.has(id)) return;
    // Vor einem Fenster steht nichts, was das Feld sperrt
    if (v >= 3 && thingAt[cell] && !THINGS[thingAt[cell]!].sit) return;
    const sides = STEPS.filter(([dr, dc]) => {
      const r = Math.floor(cell / n) + dr;
      const c = (cell % n) + dc;
      return r < 0 || c < 0 || r >= n || c >= n || room[at(r, c)] < 0;
    });
    if (sides.length > 0 && rnd() < 0.3) windows.push({ cell, side: pick(rnd, sides)[2] });
  });

  return { n, room, rooms: kinds.map((kind, id) => ({ name: kind.name, in: kind.in, outside: outside.has(id) })), things, thingAt, windows };
}

// ---- Bedingungen und Löser -------------------------------------------------------------------------------------

type Rel = 'dcol' | 'drow' | 'north' | 'west' | 'same' | 'diff' | 'xor';
type Con =
  | { k: 'cells'; who: number; cells: Uint8Array }
  | { k: 'pair'; a: number; b: number; rel: Rel; d: number }
  /** In wessen Raum ist sonst niemand (außer `except`)? */
  | { k: 'alone'; who: number; except: number }
  /** In wessen Raum ist mindestens eine Person aus der Gruppe? */
  | { k: 'company'; who: number; group: number[] }
  /** Genau so viele Personen stehen auf diesen Feldern. */
  | { k: 'count'; cells: Uint8Array; n: number };

export interface World {
  n: number;
  room: number[];
  outside: boolean[];
  /** Felder, auf denen jemand stehen kann. */
  free: Uint8Array;
  /** Rechenschritte – begrenzt, damit der Server nie hängt (und trotzdem immer dasselbe herauskommt). */
  ops: number;
}

const related = (w: World, rel: Rel, d: number, a: number, b: number): boolean => {
  const n = w.n;
  switch (rel) {
    case 'dcol': return (a % n) - (b % n) === d;
    case 'drow': return Math.floor(a / n) - Math.floor(b / n) === d;
    case 'north': return Math.floor(a / n) < Math.floor(b / n);
    case 'west': return a % n < b % n;
    case 'same': return w.room[a] === w.room[b];
    case 'diff': return w.room[a] !== w.room[b];
    default: return w.outside[w.room[a]] !== w.outside[w.room[b]];
  }
};

/** Gilt die Bedingung in dieser vollständigen Aufstellung? (Unabhängig vom Löser – auch für Tests.) */
export function holds(w: World, con: Con, pos: readonly number[]): boolean {
  switch (con.k) {
    case 'cells': return con.cells[pos[con.who]] === 1;
    case 'pair': return related(w, con.rel, con.d, pos[con.a], pos[con.b]);
    case 'alone': return pos.every((cell, e) => e === con.who || e === con.except || w.room[cell] !== w.room[pos[con.who]]);
    case 'company': return con.group.some((e) => w.room[pos[e]] === w.room[pos[con.who]]);
    default: return pos.filter((cell) => con.cells[cell] === 1).length === con.n;
  }
}

/** Ausgangslage: Jede Person kann auf jedem freien Feld stehen – abzüglich dessen, was ihre eigenen Hinweise sagen. */
function start(w: World, people: number, cons: readonly Con[]): Uint8Array[] {
  const cand = Array.from({ length: people }, () => Uint8Array.from(w.free));
  for (const con of cons) {
    if (con.k !== 'cells') continue;
    const own = cand[con.who];
    for (let c = 0; c < own.length; c++) if (!con.cells[c]) own[c] = 0;
  }
  return cand;
}

/**
 * Zieht Schlüsse, bis sich nichts mehr tut. `tech`: 0 = nur „diese Person hat genau ein Feld – ihre Zeile und Spalte
 * sind für die anderen gesperrt“, 1 = dazu Festlegen (eine Person hat ein Feld, eine Zeile hat
 * eine Person), 2 = dazu Zeilen-/Spaltenschlüsse, 3 = dazu die Bezüge zwischen Personen.
 * Ergebnis: false bei Widerspruch.
 */
function settle(w: World, cand: Uint8Array[], cons: readonly Con[], tech: number): boolean {
  const n = w.n;
  const E = cand.length;
  const C = n * n;
  const rows = new Int32Array(E);
  const cols = new Int32Array(E);
  const rooms = new Int32Array(E);
  const cnt = new Int32Array(E);
  for (;;) {
    w.ops++;
    let changed = false;
    for (let e = 0; e < E; e++) {
      let r = 0;
      let c = 0;
      let m = 0;
      let k = 0;
      const own = cand[e];
      for (let i = 0; i < C; i++) {
        if (!own[i]) continue;
        k++;
        r |= 1 << Math.floor(i / n);
        c |= 1 << (i % n);
        m |= 1 << w.room[i];
      }
      if (k === 0) return false;
      rows[e] = r;
      cols[e] = c;
      rooms[e] = m;
      cnt[e] = k;
    }
    const single = (mask: number) => (mask & (mask - 1)) === 0;
    // Wer auf eine Zeile/Spalte festgelegt ist, sperrt sie für alle anderen (tech 1: nur bei festem Feld)
    for (let e = 0; e < E; e++) {
      const rowFixed = single(rows[e]) && (tech >= 2 || cnt[e] === 1);
      const colFixed = single(cols[e]) && (tech >= 2 || cnt[e] === 1);
      if (!rowFixed && !colFixed) continue;
      for (let x = 0; x < E; x++) {
        if (x === e) continue;
        const other = cand[x];
        if (rowFixed && (rows[x] & rows[e])) {
          const r = 31 - Math.clz32(rows[e]);
          for (let c = 0; c < n; c++) if (other[r * n + c]) { other[r * n + c] = 0; changed = true; }
        }
        if (colFixed && (cols[x] & cols[e])) {
          const c = 31 - Math.clz32(cols[e]);
          for (let r = 0; r < n; r++) if (other[r * n + c]) { other[r * n + c] = 0; changed = true; }
        }
      }
    }
    if (changed) continue;
    if (tech < 1) return true;
    // Kann in einer Zeile/Spalte nur eine Person stehen, dann steht sie dort
    for (let line = 0; line < n; line++) {
      for (const byRow of [true, false]) {
        const masks = byRow ? rows : cols;
        let who = -1;
        let many = false;
        for (let e = 0; e < E; e++) {
          if (!(masks[e] & (1 << line))) continue;
          if (who >= 0) many = true;
          who = e;
        }
        if (who < 0) return false;
        if (many || single(masks[who])) continue;
        const own = cand[who];
        for (let i = 0; i < C; i++) if (own[i] && (byRow ? Math.floor(i / n) : i % n) !== line) { own[i] = 0; changed = true; }
      }
    }
    if (changed || tech < 3) {
      if (changed) continue;
      return true;
    }
    for (const con of cons) {
      if (con.k === 'pair') {
        for (const [a, b, flip] of [[con.a, con.b, false], [con.b, con.a, true]] as const) {
          const own = cand[a];
          const other = cand[b];
          for (let i = 0; i < C; i++) {
            if (!own[i]) continue;
            let ok = false;
            for (let j = 0; j < C && !ok; j++) {
              if (!other[j] || Math.floor(i / n) === Math.floor(j / n) || i % n === j % n) continue;
              ok = flip ? related(w, con.rel, con.d, j, i) : related(w, con.rel, con.d, i, j);
            }
            if (!ok) { own[i] = 0; changed = true; }
          }
        }
      } else if (con.k === 'alone') {
        // Kein Raum, auf den jemand anderes festgelegt ist – und der eigene Raum ist für andere tabu
        let taken = 0;
        for (let x = 0; x < E; x++) if (x !== con.who && x !== con.except && single(rooms[x])) taken |= rooms[x];
        const own = cand[con.who];
        if (rooms[con.who] & taken) for (let i = 0; i < C; i++) if (own[i] && (taken & (1 << w.room[i]))) { own[i] = 0; changed = true; }
        if (single(rooms[con.who])) {
          for (let x = 0; x < E; x++) {
            if (x === con.who || x === con.except || !(rooms[x] & rooms[con.who])) continue;
            const other = cand[x];
            for (let i = 0; i < C; i++) if (other[i] && (rooms[con.who] & (1 << w.room[i]))) { other[i] = 0; changed = true; }
          }
        }
      } else if (con.k === 'company') {
        let reach = 0;
        for (const x of con.group) reach |= rooms[x];
        const own = cand[con.who];
        if (rooms[con.who] & ~reach) for (let i = 0; i < C; i++) if (own[i] && !(reach & (1 << w.room[i]))) { own[i] = 0; changed = true; }
        if (single(rooms[con.who])) {
          const able = con.group.filter((x) => rooms[x] & rooms[con.who]);
          if (able.length === 1 && !single(rooms[able[0]])) {
            const other = cand[able[0]];
            for (let i = 0; i < C; i++) if (other[i] && !(rooms[con.who] & (1 << w.room[i]))) { other[i] = 0; changed = true; }
          }
        }
      } else if (con.k === 'count') {
        let must = 0;
        let may = 0;
        const state = new Int8Array(E); // 0 nie, 1 vielleicht, 2 sicher
        for (let e = 0; e < E; e++) {
          let inside = 0;
          const own = cand[e];
          for (let i = 0; i < C; i++) if (own[i] && con.cells[i]) inside++;
          state[e] = inside === 0 ? 0 : inside === cnt[e] ? 2 : 1;
          if (state[e] === 2) must++;
          if (state[e] > 0) may++;
        }
        if (must > con.n || may < con.n) return false;
        if (must === con.n || may === con.n) {
          for (let e = 0; e < E; e++) {
            if (state[e] !== 1) continue;
            const own = cand[e];
            const keep = may === con.n ? 1 : 0;
            for (let i = 0; i < C; i++) if (own[i] && con.cells[i] !== keep) { own[i] = 0; changed = true; }
          }
        }
      }
      if (changed) break;
    }
    if (!changed) return true;
  }
}

const solved = (cand: Uint8Array[]) => cand.every((own) => own.reduce((sum, v) => sum + v, 0) === 1);
const total = (cand: Uint8Array[]) => cand.reduce((sum, own) => sum + own.reduce((s, v) => s + v, 0), 0);

/**
 * Löst mit den Schlüssen der Stufe; `tech` 4 probiert zusätzlich aus: „Angenommen, sie stünde hier – geht das
 * auf?“ Führt die Annahme in einen Widerspruch, ist das Feld gestrichen. Ergebnis: die Lage am Ende (oder null
 * bei Widerspruch).
 */
function solve(w: World, people: number, cons: readonly Con[], tech: number, budget = Infinity): Uint8Array[] | null {
  const cand = start(w, people, cons);
  if (!settle(w, cand, cons, Math.min(tech, 3))) return null;
  if (tech < 4) return cand;
  const limit = w.ops + budget;
  for (let again = true; again && !solved(cand) && w.ops < limit;) {
    again = false;
    const order = cand.map((own, e) => [e, own.reduce((s, v) => s + v, 0)] as const).filter(([, k]) => k > 1).sort((a, b) => a[1] - b[1]);
    for (const [e] of order) {
      for (let i = 0; i < cand[e].length && w.ops < limit; i++) {
        if (!cand[e][i]) continue;
        const trial = cand.map((own) => Uint8Array.from(own));
        trial[e].fill(0);
        trial[e][i] = 1;
        if (settle(w, trial, cons, 3)) continue;
        cand[e][i] = 0;
        again = true;
      }
      if (again) {
        if (!settle(w, cand, cons, 3)) return null;
        break;
      }
    }
  }
  return cand;
}

/** Zählt Lösungen durch stures Ausprobieren (höchstens `max`) – langsam, aber unabhängig vom Löser. Für Tests. */
export function countSolutions(full: Generated, max = 2): number {
  const { world: w, cons, puzzle } = full;
  const n = w.n;
  const E = puzzle.people.length;
  const own = Array.from({ length: E }, () => Uint8Array.from(w.free));
  for (const con of cons) if (con.k === 'cells') for (let c = 0; c < n * n; c++) if (!con.cells[c]) own[con.who][c] = 0;
  const pos = new Array<number>(E).fill(-1);
  const usedCol = new Array<boolean>(n).fill(false);
  const byRow = new Array<number>(n).fill(-1);
  let found = 0;
  const place = (r: number): void => {
    if (found >= max) return;
    if (r === n) {
      if (cons.every((con) => holds(w, con, pos))) found++;
      return;
    }
    for (let e = 0; e < E; e++) {
      if (pos[e] >= 0) continue;
      for (let c = 0; c < n; c++) {
        if (usedCol[c] || !own[e][r * n + c]) continue;
        pos[e] = r * n + c;
        usedCol[c] = true;
        byRow[r] = e;
        place(r + 1);
        pos[e] = -1;
        usedCol[c] = false;
      }
    }
  };
  place(0);
  return found;
}

// ---- Hinweise --------------------------------------------------------------------------------------------------

interface Option { key: string; who: number | null; tier: number; text: string; cons: Con[]; /** „Entweder – oder“: die beiden Möglichkeiten. */ alts?: Uint8Array[] }

const ORD = ['ersten', 'zweiten', 'dritten', 'vierten', 'fünften', 'sechsten', 'siebten', 'achten', 'neunten', 'zehnten', 'elften', 'zwölften'];
const NUM = ['null', 'eine', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun', 'zehn', 'elf'];
const von = (p: Person) => (p.g === 'f' ? `von ${p.dat}` : `vom ${p.name}`);

/** Alles Wahre, was sich über die Aufstellung sagen lässt – sortiert nach Hinweis-Stufe. */
function options(rnd: Rnd, w: World, lay: Layout, people: Person[], victim: number, pos: number[], v: number): Option[] {
  const n = w.n;
  const C = n * n;
  const E = people.length;
  const list: Option[] = [];
  const cellsWhere = (test: (cell: number) => boolean) => Uint8Array.from({ length: C }, (_, cell) => (w.free[cell] && test(cell) ? 1 : 0));
  const not = (cells: Uint8Array) => Uint8Array.from(cells, (v, cell) => (w.free[cell] && !v ? 1 : 0));
  const both = (a: Uint8Array, b: Uint8Array) => Uint8Array.from(a, (v, cell) => (v && b[cell] ? 1 : 0));
  const either = (a: Uint8Array, b: Uint8Array) => Uint8Array.from(a, (v, cell) => (v || b[cell] ? 1 : 0));
  const size = (cells: Uint8Array) => cells.reduce((s, v) => s + v, 0);
  const neighbours = (cell: number) => STEPS.map(([dr, dc]) => [Math.floor(cell / n) + dr, (cell % n) + dc])
    .filter(([r, c]) => r >= 0 && c >= 0 && r < n && c < n).map(([r, c]) => r * n + c);

  const inRoom = lay.rooms.map((_, id) => cellsWhere((cell) => lay.room[cell] === id));
  const types = [...new Set(lay.things.map((t) => t.type))];
  const on = new Map(types.filter((t) => THINGS[t].sit).map((t) => [t, cellsWhere((cell) => lay.thingAt[cell] === t)]));
  // „Neben“ heißt: waagerecht oder senkrecht benachbart, im selben Raum
  const next = new Map(types.map((t) => [t, cellsWhere((cell) => neighbours(cell).some((o) => lay.room[o] === lay.room[cell] && lay.thingAt[o] === t))]));
  const wall = (cell: number, dr: number, dc: number) => {
    const r = Math.floor(cell / n) + dr;
    const c = (cell % n) + dc;
    return r < 0 || c < 0 || r >= n || c >= n || lay.room[r * n + c] !== lay.room[cell];
  };
  const corner = cellsWhere((cell) => (wall(cell, -1, 0) || wall(cell, 1, 0)) && (wall(cell, 0, -1) || wall(cell, 0, 1)));
  const windowCells = new Set(lay.windows.map((win) => win.cell));
  const atWindow = cellsWhere((cell) => windowCells.has(cell));
  const out = cellsWhere((cell) => lay.rooms[lay.room[cell]].outside);
  const anyOut = lay.rooms.some((room) => room.outside);

  const unary = (who: number, tier: number, key: string, text: string, cells: Uint8Array, alts?: Uint8Array[]) => {
    // Hinweise, die nichts oder fast alles ausschließen, sind keine
    if (size(cells) > 0 && size(cells) < size(w.free) * 0.9) list.push({ key: `${who}:${key}`, who, tier, text, cons: [{ k: 'cells', who, cells }], alts });
  };

  for (let e = 0; e < E; e++) {
    if (e === victim) continue;
    const p = people[e];
    const P = p.g === 'f' ? 'Sie' : 'Er';
    const cell = pos[e];
    const room = lay.room[cell];
    const R = lay.rooms[room];
    const thing = lay.thingAt[cell];
    const near = types.filter((t) => next.get(t)![cell]);
    const far = types.filter((t) => !next.get(t)![cell]);

    // Stufe 1: direkt
    unary(e, 1, `room${room}`, `${P} war *${R.in}*.`, inRoom[room]);
    if (thing) {
      unary(e, 1, `on${thing}`, `${P} saß auf *${THINGS[thing].dat}*.`, on.get(thing)!);
      unary(e, 1, `room${room}on`, `${P} saß *${R.in}* auf *${THINGS[thing].dat}*.`, both(inRoom[room], on.get(thing)!));
    }
    for (const t of near) {
      unary(e, 1, `next${t}`, `${P} war *neben ${THINGS[t].dat}*.`, next.get(t)!);
      unary(e, 1, `room${room}next${t}`, `${P} war *${R.in}* neben *${THINGS[t].dat}*.`, both(inRoom[room], next.get(t)!));
    }
    if (corner[cell]) {
      unary(e, 1, 'corner', `${P} war in einer *Ecke* des Raums.`, corner);
      unary(e, 1, `room${room}corner`, `${P} war *${R.in}* in einer *Ecke*.`, both(inRoom[room], corner));
    }
    if (atWindow[cell]) unary(e, 1, 'window', `${P} war an einem *Fenster*.`, atWindow);
    if (anyOut) unary(e, 1, 'out', `${P} war *${out[cell] ? 'draußen' : 'drinnen'}*.`, out[cell] ? out : not(out));

    // Stufe 2: Verneinungen, Entweder-oder, Zeilen und Spalten
    for (const other of shuffle(rnd, lay.rooms.map((_, id) => id).filter((id) => id !== room)).slice(0, 3)) {
      unary(e, 2, `notroom${other}`, `${P} war *nicht ${lay.rooms[other].in}*.`, not(inRoom[other]));
      unary(e, 2, `room${Math.min(room, other)}or${Math.max(room, other)}`,
        `${P} war entweder *${lay.rooms[Math.min(room, other)].in}* oder *${lay.rooms[Math.max(room, other)].in}*.`, either(inRoom[room], inRoom[other]), [inRoom[room], inRoom[other]]);
    }
    for (const t of shuffle(rnd, [...far]).slice(0, 3)) {
      unary(e, 2, `notnext${t}`, `${P} war *nicht neben ${THINGS[t].dat}*.`, not(next.get(t)!));
      // „Im Raum, aber nicht neben …“ sagt nur etwas, wenn man in diesem Raum überhaupt neben so etwas stehen könnte
      if (v < 4 || size(both(inRoom[room], next.get(t)!)) > 0) {
        unary(e, 2, `room${room}notnext${t}`, `${P} war *${R.in}*, aber *nicht neben ${THINGS[t].dat}*.`, both(inRoom[room], not(next.get(t)!)));
      }
      if (near.length > 0) {
        const [a, b] = [near[0], t].sort();
        unary(e, 2, `next${a}or${b}`, `${P} war entweder neben *${THINGS[a].dat}* oder neben *${THINGS[b].dat}*.`, either(next.get(a)!, next.get(b)!), [next.get(a)!, next.get(b)!]);
      }
    }
    if (thing) {
      for (const t of [...on.keys()].filter((o) => o !== thing)) {
        const [a, b] = [thing, t].sort();
        unary(e, 2, `on${a}or${b}`, `${P} saß entweder auf *${THINGS[a].dat}* oder auf *${THINGS[b].dat}*.`, either(on.get(a)!, on.get(b)!), [on.get(a)!, on.get(b)!]);
      }
    } else if (on.size > 0) {
      const seats = [...on.values()].reduce((a, b) => either(a, b));
      unary(e, 2, 'stood', `${P} saß *nicht* – ${p.g === 'f' ? 'sie' : 'er'} stand.`, not(seats));
    }
    const [row, col] = [Math.floor(cell / n), cell % n];
    unary(e, 2, `col${col}`, `${P} war in der *${ORD[col]} Spalte*.`, cellsWhere((c) => c % n === col));
    unary(e, 2, `row${row}`, `${P} war in der *${ORD[row]} Zeile*.`, cellsWhere((c) => Math.floor(c / n) === row));
    if (col === 0 || col === n - 1) unary(e, 2, 'coledge', `${P} war entweder in der *ersten* oder in der *letzten Spalte*.`, cellsWhere((c) => c % n === 0 || c % n === n - 1), [cellsWhere((c) => c % n === 0), cellsWhere((c) => c % n === n - 1)]);
    if (row === 0 || row === n - 1) unary(e, 2, 'rowedge', `${P} war entweder in der *obersten* oder in der *untersten Zeile*.`, cellsWhere((c) => Math.floor(c / n) === 0 || Math.floor(c / n) === n - 1), [cellsWhere((c) => Math.floor(c / n) === 0), cellsWhere((c) => Math.floor(c / n) === n - 1)]);

    // Stufe 3: Bezüge zu anderen
    const mates = pos.map((c, x) => (x !== e && lay.room[c] === room ? x : -1)).filter((x) => x >= 0);
    for (const b of shuffle(rnd, people.map((_, x) => x).filter((x) => x !== e)).slice(0, 4)) {
      const q = people[b];
      const [dr, dc] = [row - Math.floor(pos[b] / n), col - (pos[b] % n)];
      if (Math.abs(dc) <= 3) {
        list.push({ key: `${e}:dcol${b}`, who: e, tier: 3, cons: [{ k: 'pair', a: e, b, rel: 'dcol', d: dc }],
          text: `${P} war *${NUM[Math.abs(dc)]} ${Math.abs(dc) === 1 ? 'Spalte' : 'Spalten'} ${dc < 0 ? 'westlich' : 'östlich'}* ${von(q)}.` });
      }
      if (Math.abs(dr) <= 3) {
        list.push({ key: `${e}:drow${b}`, who: e, tier: 3, cons: [{ k: 'pair', a: e, b, rel: 'drow', d: dr }],
          text: `${P} war *${NUM[Math.abs(dr)]} ${Math.abs(dr) === 1 ? 'Zeile' : 'Zeilen'} ${dr < 0 ? 'nördlich' : 'südlich'}* ${von(q)}.` });
      }
      list.push({ key: `${e}:ns${b}`, who: e, tier: 3, cons: [dr < 0 ? { k: 'pair', a: e, b, rel: 'north', d: 0 } : { k: 'pair', a: b, b: e, rel: 'north', d: 0 }],
        text: `${P} war *weiter ${dr < 0 ? 'nördlich' : 'südlich'}* als ${q.nom}.` });
      list.push({ key: `${e}:we${b}`, who: e, tier: 3, cons: [dc < 0 ? { k: 'pair', a: e, b, rel: 'west', d: 0 } : { k: 'pair', a: b, b: e, rel: 'west', d: 0 }],
        text: `${P} war *weiter ${dc < 0 ? 'westlich' : 'östlich'}* als ${q.nom}.` });
      // Wer mit der betroffenen Person im Raum war, soll man selbst herausfinden
      if (b === victim) continue;
      const same = lay.room[pos[b]] === room;
      list.push({ key: `${e}:room${b}`, who: e, tier: 3, cons: [{ k: 'pair', a: e, b, rel: same ? 'same' : 'diff', d: 0 }],
        text: `${P} war *${same ? '' : 'nicht '}im selben Raum* wie ${q.nom}.` });
      if (anyOut && out[cell] !== out[pos[b]]) {
        list.push({ key: `${e}:xor${b}`, who: e, tier: 4, cons: [{ k: 'pair', a: e, b, rel: 'xor', d: 0 }],
          text: `${P} und ${q.nom} waren *weder beide drinnen noch beide draußen*.` });
      }
      if (same && mates.length === 1) {
        list.push({ key: `${e}:with${b}`, who: e, tier: 4, cons: [{ k: 'pair', a: e, b, rel: 'same', d: 0 }, { k: 'alone', who: e, except: b }],
          text: `${P} war *allein mit* ${q.dat} im Raum.` });
      }
    }
    if (mates.length === 0) list.push({ key: `${e}:alone`, who: e, tier: 3, cons: [{ k: 'alone', who: e, except: -1 }], text: `${P} war *allein* im Raum.` });
    else if (!mates.includes(victim)) {
      list.push({ key: `${e}:company`, who: e, tier: 3, cons: [{ k: 'company', who: e, group: people.map((_, x) => x).filter((x) => x !== e) }],
        text: `${P} war *nicht allein* im Raum.` });
      for (const g of ['f', 'm'] as const) {
        if (!mates.some((x) => people[x].g === g)) continue;
        list.push({ key: `${e}:company${g}`, who: e, tier: 3, cons: [{ k: 'company', who: e, group: people.map((_, x) => x).filter((x) => x !== e && people[x].g === g) }],
          text: `In ${p.g === 'f' ? 'ihrem' : 'seinem'} Raum war auch *${g === 'f' ? 'eine Frau' : 'ein Mann'}*.` });
      }
    }
    for (const t of near) {
      if (pos.some((c, x) => x !== e && next.get(t)![c])) continue;
      list.push({ key: `${e}:only${t}`, who: e, tier: 3, text: `${P} war die *einzige* Person neben *${THINGS[t].dat}*.`,
        cons: people.map((_, x) => ({ k: 'cells' as const, who: x, cells: x === e ? next.get(t)! : not(next.get(t)!) })) });
    }
  }

  // Stufe 4: Aussagen über alle
  const counted = (key: string, cells: Uint8Array, one: string, many: string) => {
    const k = pos.filter((c) => cells[c]).length;
    if (k < 1 || k > 3 || size(cells) < 3) return;
    list.push({ key: `all:${key}`, who: null, tier: 4, cons: [{ k: 'count', cells, n: k }],
      text: `*Genau ${NUM[k]} ${k === 1 ? 'Person' : 'Personen'}* ${k === 1 ? one : many}.` });
  };
  for (const [t, cells] of on) counted(`on${t}`, cells, `saß auf ${THINGS[t].dat}`, `saßen auf ${THINGS[t].dat}`);
  for (const [t, cells] of next) counted(`next${t}`, cells, `war neben ${THINGS[t].dat}`, `waren neben ${THINGS[t].dat}`);
  if (anyOut) counted('out', out, 'war draußen', 'waren draußen');
  counted('window', atWindow, 'war an einem Fenster', 'waren an einem Fenster');
  counted('corner', corner, 'war in einer Ecke', 'waren in einer Ecke');
  return list;
}

// ---- Zusammenbau -----------------------------------------------------------------------------------------------

/** Ein Hinweis, der nur die Felder einer Person eingrenzt – mit den beiden Möglichkeiten bei „entweder – oder“. */
export interface Narrowing { who: number; cells: Uint8Array; alts: Uint8Array[] }
export interface Generated { puzzle: Puzzle; world: World; cons: Con[]; narrowings: Narrowing[] }

const narrowingsOf = (list: readonly Option[]): Narrowing[] => list.flatMap((o) =>
  (o.who !== null && o.cons.length === 1 && o.cons[0].k === 'cells' ? [{ who: o.who, cells: o.cons[0].cells, alts: o.alts ?? [] }] : []));

/**
 * Ergänzen sich die Hinweise einer Person? Jeder muss von dem, was die anderen übrig lassen, noch etwas ausschließen –
 * und bei „entweder – oder“ müssen beide Möglichkeiten übrig sein (sonst wäre es keins).
 */
export function sensible(narrowings: readonly Narrowing[], who: number): boolean {
  const own = narrowings.filter((o) => o.who === who);
  if (own.length < 2) return true;
  return own.every((o) => {
    let rest = 0;
    let kept = 0;
    const alive = o.alts.map(() => false);
    for (let cell = 0; cell < o.cells.length; cell++) {
      if (!own.every((x) => x === o || x.cells[cell])) continue;
      rest++;
      if (o.cells[cell]) kept++;
      o.alts.forEach((alt, i) => { if (alt[cell]) alive[i] = true; });
    }
    return kept < rest && alive.every(Boolean);
  });
}

/** So werden die Hinweis-Stufen je Schwierigkeit gemischt. */
const MIX: readonly (readonly [number, number])[][] = [
  [[1, 1]],
  [[1, 0.35], [2, 0.65]],
  [[1, 0.15], [2, 0.3], [3, 0.55]],
  [[1, 0.1], [2, 0.2], [3, 0.35], [4, 0.35]],
];

export const stats: Record<string, number> = {};
const fail = (why: string): null => { stats[why] = (stats[why] ?? 0) + 1; return null; };

function attempt(rnd: Rnd, n: number, level: number, seed: number, v: number): Generated | null {
  const lay = layout(rnd, n, v);
  if (!lay) return fail('layout');
  const C = n * n;
  const free = Uint8Array.from({ length: C }, (_, cell) => (lay.room[cell] >= 0 && (!lay.thingAt[cell] || THINGS[lay.thingAt[cell]!].sit) ? 1 : 0));
  const w: World = { n, room: lay.room, outside: lay.rooms.map((room) => room.outside), free, ops: 0 };

  // Lösung: eine Person je Zeile und Spalte – und ein Raum, in dem genau zwei stehen (betroffen + schuldig)
  let pos: number[] | null = null;
  let pairs: number[][] = [];
  for (let tries = 0; tries < 60 && pairs.length === 0; tries++) {
    const cols = new Array<number>(n).fill(-1);
    const used = new Array<boolean>(n).fill(false);
    const fill = (r: number): boolean => {
      if (r === n) return true;
      for (const c of shuffle(rnd, Array.from({ length: n }, (_, i) => i))) {
        if (used[c] || !free[r * n + c]) continue;
        used[c] = true;
        cols[r] = c;
        if (fill(r + 1)) return true;
        used[c] = false;
      }
      return false;
    };
    if (!fill(0)) return fail('fill');
    pos = shuffle(rnd, cols.map((c, r) => r * n + c));
    const inRoom = lay.rooms.map((_, id) => pos!.flatMap((cell, e) => (lay.room[cell] === id ? [e] : [])));
    pairs = inRoom.filter((list) => list.length === 2);
  }
  if (!pos || pairs.length === 0) return fail('pairs');
  const pair = pick(rnd, pairs);
  const victim = pair[int(rnd, 0, 2)];
  const culprit = pair[0] === victim ? pair[1] : pair[0];
  const people = shuffle(rnd, [...PEOPLE]).slice(0, n);

  const everything = options(rnd, w, lay, people, victim, pos, v);
  const pool = everything.filter((o) => o.tier <= level);
  // Reichen die Hinweise der Stufe einmal nicht, hilft ausnahmsweise einer von der nächsten (z. B. eine Zeile)
  const rescue = everything.filter((o) => o.tier === level + 1 && o.tier <= 2);
  // Zeilen- und Spaltenschlüsse gehören von Anfang an dazu, Bezüge zwischen Personen ab „Schwer“
  // „Leicht“ geht Schritt für Schritt auf: Immer hat eine Person nur noch genau ein mögliches Feld
  const easy = level === 1 && v >= 2;
  const tech = level >= 3 ? 3 : easy ? 0 : 2;
  const chosen: Option[] = [];
  const consOf = (list: readonly Option[]) => list.flatMap((o) => o.cons);
  const perPerson = (who: number | null) => chosen.filter((o) => o.who === who).length;

  // Hinweise dazunehmen, bis das Rätsel mit den Schlüssen der Stufe aufgeht
  for (let round = 0; round < n * 4; round++) {
    const state = solve(w, n, consOf(chosen), tech);
    if (!state) return fail('contradiction');
    if (solved(state)) break;
    const before = total(state);
    const open = state.map((own, e) => [e, own.reduce((s, v) => s + v, 0)] as const).filter(([e, k]) => k > 1 && e !== victim);
    const light = open.filter(([e]) => perPerson(e) < (easy ? 3 : 2));
    const who = (light.length > 0 ? light : open).length > 0 ? weighted(rnd, (light.length > 0 ? light : open).map(([e, k]) => [e, k] as const)) : null;
    const tier = weighted(rnd, MIX[level - 1]);
    // Zeile und Spalte derselben Person zusammen wären die Lösung auf dem Silbertablett
    const line = (o: Option) => /^\d+:(row|col)\d+$/.test(o.key);
    const fits = (o: Option) => !chosen.some((c) => c.key === o.key || (line(o) && line(c) && c.who === o.who))
      && (v < 7 || o.who === null || sensible(narrowingsOf([...chosen, o]), o.who));
    const mine = pool.filter((o) => fits(o) && (o.who === who || (o.who === null && perPerson(null) < 2)));
    const sample = [
      ...shuffle(rnd, mine.filter((o) => o.tier === tier)).slice(0, 5),
      ...shuffle(rnd, mine.filter((o) => o.tier !== tier)).slice(0, 3),
    ];
    let best = null as Option | null;
    let bestGain = 0;
    const tryAll = (list: readonly Option[]) => {
      for (const option of list) {
        const after = solve(w, n, consOf([...chosen, option]), tech);
        if (!after) continue;
        // Hinweise der gewünschten Stufe dürfen etwas schwächer sein als die anderen
        const gain = (before - total(after)) * (option.tier === tier ? 1.6 : 1);
        if (gain > bestGain) [best, bestGain] = [option, gain];
      }
    };
    tryAll(sample);
    if (!best) tryAll(shuffle(rnd, pool.filter(fits)).slice(0, 10));
    if (!best) tryAll(shuffle(rnd, rescue.filter((o) => fits(o) && o.who === who)));
    if (!best) return fail('stuck');
    chosen.push(best);
  }
  if (!solved(solve(w, n, consOf(chosen), tech) ?? [])) return fail('unsolved');

  // Jede Person bekommt mindestens einen Hinweis
  for (let e = 0; e < n; e++) {
    if (e === victim || perPerson(e) > 0) continue;
    const own = pool.filter((o) => o.who === e && !chosen.some((c) => c.key === o.key));
    const top = own.filter((o) => o.tier === Math.max(...own.map((x) => x.tier)));
    if (top.length === 0) return fail('noclue');
    chosen.push(pick(rnd, top));
  }

  // Überflüssiges streichen – auf „Profi“ darf dabei auch ausprobiert werden müssen
  const trialUntil = w.ops + 2500;
  const needs = () => (level === 4 && w.ops < trialUntil ? 4 : tech);
  for (const option of shuffle(rnd, [...chosen])) {
    if (option.who !== null && perPerson(option.who) < 2) continue;
    const rest = chosen.filter((o) => o !== option);
    const state = solve(w, n, consOf(rest), needs(), 600);
    if (state && solved(state)) chosen.splice(chosen.indexOf(option), 1);
  }
  // Ein leichter Hinweis, der einen schwereren nur wiederholt, darf einem anspruchsvolleren weichen
  for (const option of shuffle(rnd, chosen.filter((o) => o.tier < Math.min(level, 3) && o.who !== null))) {
    const swaps = shuffle(rnd, pool.filter((o) => o.who === option.who && o.tier > option.tier && o.tier >= 3 - (level < 3 ? 1 : 0) && !chosen.some((c) => c.key === o.key))).slice(0, 4);
    for (const swap of swaps) {
      const rest = chosen.map((o) => (o === option ? swap : o));
      if (v >= 7 && !sensible(narrowingsOf(rest), option.who!)) continue;
      const state = solve(w, n, consOf(rest), needs(), 600);
      if (!state || !solved(state)) continue;
      chosen[chosen.indexOf(option)] = swap;
      break;
    }
  }

  const story = storyOf(seed, v);
  const order = (o: Option) => (o.who === null ? n : o.who);
  chosen.sort((a, b) => order(a) - order(b) || a.tier - b.tier);
  const puzzle: Puzzle = {
    n, level,
    room: lay.room,
    rooms: lay.rooms.map(({ name, outside }) => ({ name, outside })),
    things: lay.things,
    windows: lay.windows,
    people,
    victim,
    title: story.title,
    story: story.text.replace('{gen}', people[victim].gen),
    tip: story.tip,
    clues: chosen.map(({ who, text, tier }) => ({ who, text, tier })),
    solution: pos,
    culprit,
  };
  return { puzzle, world: w, cons: consOf(chosen), narrowings: narrowingsOf(chosen) };
}

/** Wie gut trifft das Rätsel die Stufe? Es soll Hinweise der Stufe enthalten, nicht nur leichtere. */
function fits(full: Generated, level: number): boolean {
  if (level === 1) return true;
  const top = full.puzzle.clues.filter((c) => c.tier === level).length;
  return top >= (level === 4 ? 1 : 2) && full.puzzle.clues.filter((c) => c.tier >= Math.min(level, 3)).length >= 2;
}

/** Baut das Rätsel zur Startzahl (mit den Bedingungen, wie der Löser sie sieht – für Tests). */
export function generateFull(seed: number, n: number, level: number, v: number = VERSION): Generated {
  const rnd = mulberry((seed ^ Math.imul(n, 7919) ^ Math.imul(level, 104729)) >>> 0);
  let fallback: Generated | null = null;
  for (let tries = 0; tries < 400; tries++) {
    const full = attempt(rnd, n, level, seed, v);
    if (!full) continue;
    if (fits(full, level) || tries >= 12) return full;
    fallback ??= full;
    if (fallback && tries >= 8) return fallback;
  }
  if (fallback) return fallback;
  throw new Error(`Kein Rätsel für ${seed}/${n}/${level} gefunden.`);
}

export const generate = (seed: number, n: number, level: number, v: number = VERSION): Puzzle => generateFull(seed, n, level, v).puzzle;
