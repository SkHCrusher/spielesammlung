# Spielesammlung

Kleine Multiplayer-Spiele im Browser, live unter https://spiele.hallow-tech.de.

## Technik
- Node.js 22 + TypeScript, Express für die Seiten, Socket.IO für Echtzeit.
- Der Server ist die einzige Quelle der Wahrheit: Räume, Spieler und Spielzustand leben serverseitig,
  Clients schicken nur Aktionen (so kann niemand schummeln).
- Spieleregal: kleine Kacheln mit Filter nach Personenzahl, Art (`kind` im Verzeichnis `src/games/registry.ts`)
  und „an einem Gerät“; der Filter bleibt für die Sitzung erhalten.
- Ablauf: Spieleregal → Spielseite → Spielart wählen (gegen den Computer, zusammen an einem Gerät,
  online mit Freunden) → gemeinsame Einrichtung → Spieltisch.
  Spiele für genau eine Person (Flurfunk) fragen weder nach dem Namen noch nach der Einrichtung – sie beginnen sofort.
- Räume: 4-stelliger Code, Einladung per Link `/<spiel>?raum=CODE`, max. 8 Geräte. Räume „gegen den
  Computer“ und „an einem Gerät“ nehmen keine fremden Geräte auf.
- Computer-Gegner zieht der Server Schritt für Schritt (sichtbar für alle); er pausiert, solange niemand verbunden ist.
- Nach einem Update meldet der Server seine Version (`app:hello`, `/api/version`): Im Regal erscheint ein
  Hinweis „Neue Version da“. Im Raum wird das Weiterspielen gesperrt, bis die Seite aktualisiert ist (oder man
  geht zurück zum Regal) – der Server lehnt Züge einer veralteten Seite ab, damit für alle dieselben Regeln gelten.
- Ist die Person, die dran ist, nicht verbunden, spielt niemand für sie: Alle sehen einen Wartebildschirm und
  können die Partie gemeinsam beenden.
- Klappmodus (Gerät in der Mitte geknickt): oben Spielfeld und Stand, unten Karten, Würfel und Knöpfe, nichts
  auf dem Knick. Schaltet sich ein, wenn der Browser den Knick meldet (Device Posture / Viewport Segments),
  wenn das Gerät nach einem aufgeklappten Faltgerät aussieht (hochkant, fast quadratisch, schmaler als ein Tablet),
  sonst über den Knopf in der Kopfzeile. Spiele teilen ihren Tisch dafür in `.fold-a` und `.fold-b`.
- Reihenfolge: Wird bei jedem Start neu ausgelost (Vorgabe) und beim Start allen kurz gezeigt (ohne das Spiel aufzuhalten). Wer am Tisch in
  fester Reihenfolge sitzt, stellt in der Einrichtung auf „Fest“ und ordnet die Liste mit den Pfeilen.
- Siegerehrung: „Nochmal spielen“, „Ergebnis ansehen“ (von dort führt „Zur Siegerehrung“ zurück) und
  „Zurück zum Regal“.
- Geräte werden über eine feste ID (localStorage) erkannt: Wer kurz die Verbindung verliert oder neu lädt,
  kommt automatisch an seinen Platz zurück. Leere Räume werden nach 2 Stunden aufgeräumt.

## Spiele
### Würfelglück
Fünf Würfel, drei Würfe, 13 Felder (Einser–Sechser, Dreier-/Viererpasch, Full House, kleine/große Straße,
Fünferpasch, Chance). Bonus 35 ab 63 Punkten oben. Joker-Regel für weitere Fünferpasche (wie im
amerikanischen Original): erst ins passende obere Feld, sonst unten frei – Full House und Straßen zählen dann voll;
dazu 100 Punkte extra je weiterem Fünferpasch, wenn im Feld schon 50 stehen.
- 1–6 Plätze, Menschen beliebig verteilt auf Geräte (mehrere Personen an einem Handy möglich) und Computer-Gegner.
- Hilfen: mögliche Punkte direkt im Bogen, „Passt“-Schnellwahl mit Tipp (★), Bonus-Fortschritt
  mit Plus/Minus zum Soll, Erklärung per Tipp auf den Feldnamen.

### Einundzwanzig
Alle gegen den Kartengeber: näher an 21 als der Geber, ohne darüber. Start mit 75 €,
Mindesteinsatz 3 € (Einsätze in ganzen Euro, Chips zu 1/2/5/10 €).
- Gespielt wird aus einem Schlitten mit 6 Decks (312 Karten); gemischt wird erst neu, wenn weniger als 78 Karten
  übrig sind – gezogene Karten kommen bis dahin nicht zurück.
- Einsätze setzen alle gleichzeitig; dann reihum Karte, Halten, Verdoppeln, Teilen (bis 4 Hände, geteilte Asse je eine Karte).
- Aufgeben als erste Entscheidung (halber Einsatz zurück); zeigt der Geber ein Ass, gibt es eine Versicherung
  (halber Einsatz, zahlt 2:1 bei Geber-Blackjack).
- Die nächste Runde beginnt nach ein paar Sekunden von selbst (anhaltbar); „Verlauf“ zeigt die letzten Geber-Ergebnisse.
- Geber zieht bis 16 und bleibt ab 17 stehen (auch weiche 17), schaut bei Ass/Zehn nach Blackjack. Blackjack zahlt 3:2 (bei 3 € also 4,50 €).
- Spieldauer stellt die Spielleitung in der Lobby ein: 5/10/20 Runden oder offen (Spielleitung beendet).
  Wer unter 3 € fällt, setzt aus. Wer am meisten Geld hat, gewinnt.
- Seitenwetten (in der Lobby einzeln erlaubt, jede Runde wird zufällig eine angeboten; höchstens so hoch wie der
  Einsatz): Paarwette (6:1 / 12:1 / 25:1), Dreierwette mit der offenen Geberkarte (5:1 bis 100:1), Geber platzt
  (2:1, mit 5 Karten 4:1, ab 6 Karten 12:1).
- Computer-Mitspieler und ★ Tipp nach der Grundstrategie.

### Münzschieber
Alle spielen reihum am selben Automaten: Münze einwerfen, der Schieber drückt das Feld nach vorne,
was über die Kante fällt, gehört dir. Was du nur nach vorne schiebst, räumt vielleicht der Nächste ab.
- Start mit 20 Münzen (ohne Geldwert), pro Zug drei Einwürfe; Einwurfstelle per Tippen/Wischen oder ◀ ▶.
- Goldmünzen zählen 5 (4 liegen zu Beginn auf der Fläche, jede eingeworfene Münze ist mit 1 zu 6 golden).
  Seitenrinnen links/rechts gehen an den Automaten.
- Spieldauer 5/10/15 Runden oder „Offen“ (bis die Münzen alle sind bzw. die Spielleitung beendet); wer keine
  Münzen mehr hat, setzt aus. Die meisten Münzen gewinnen. Jedes Spiel bietet „Alleine spielen“ (ohne Mitspieler) und „Gegen den Computer“ (ein Computer sitzt schon da,
  weitere lassen sich dazuholen).
- „Alleine spielen“ ist ein Endlos-Modus: keine Runden und keine Dreier-Züge, kein Gewinnen oder Verlieren.
  Sind die Münzen alle, gibt es neue 20 (wird mitgezählt); Schluss ist erst mit „Spiel beenden“.
- Bonus-Leiste im Endlos-Modus: nach je 25 Einwürfen zufällig Münzregen (6 Münzen fallen zusätzlich auf die
  Fläche), Goldrausch (die nächsten 5 Einwürfe sind golden) oder Kraftschub (ein Hub des Schiebers reicht 1,5-mal
  so weit – beginnt und endet ganz hinten, damit nichts springt).
- Münzen mit Bildchen (🎉 🌈 🐸 🚀 👻 💎 🍀; 1 zu 15 je Einwurf, 3 liegen zu Beginn da): Fällt eine vorne, gibt es
  eine Einlage über dem Automaten (Knall mit Luftschlangen, Regenbogen, Frosch mit Wasserringen, Spuk, Strahlenkranz,
  Kleeblatt-Wirbel, Rakete). 💎 zählt 10, nach 🍀 ist die nächste eingeworfene Münze golden.
- Einwurf (Lobby-Einstellung, auch alleine): „Selbst zielen“ oder „Pendelt“ – dann wandert die Einwurfstelle von selbst
  hin und her (3,4 s je Runde) und man bestimmt nur den Moment. Der Client nennt den gezeigten Moment (`t`), der Server
  rechnet daraus die Stelle (`sweepAt`); zu alte oder künftige Momente zählen nicht.
- Schnellfeuer (Lobby-Einstellung, auch alleine): Die nächste Münze darf fallen, während die vorige noch rollt – mit
  mehreren nur im eigenen Zug, frühestens 0,35 s nach der vorigen. Der Server rechnet die laufende Bewegung bis zum
  Einwurf nach (`simulate(…, stop)`), legt die Münze dazu und rechnet weiter; die neue Aufzeichnung setzt an Bild
  `cut.frame` der alten an. Was die alte danach noch gebracht hätte, wird ihr wieder abgezogen (`cut.gain` = bis dahin
  gewonnen) – jede gefallene Münze zählt genau einmal. Bei langsamer Verbindung kann der Übergang kurz ruckeln.
- Die nächste Münze steht vorher fest (`next` in der Ansicht) und ist schon beim Zielen so zu sehen, wie sie fällt.
- Gleiches Ergebnis und gleiches Bild auf allen Geräten: gerechnet wird nur auf dem Server, alle spielen
  dieselbe Aufzeichnung ab. Schieber und Wiedergabe hängen an der Serverzeit (`now` in der Ansicht, `at` am
  Einwurf).
- Langsame Verbindung: Die eigene Münze liegt sofort an der Einwurfstelle. Bleibt die Antwort aus, wird der Einwurf
  still wiederholt (der Server erkennt an `seq`, ob der erste Versuch schon ankam – doppelt fällt nichts). Kommt ein
  Einwurf mehr als 0,8 s verspätet an, beginnt die Wiedergabe trotzdem vorne: um ganze Schieber-Hübe versetzt, damit
  weder Münzen noch Schieber springen.
- Der Schieber läuft ununterbrochen (Uhr auf dem Server, der Client läuft synchron mit). Steht er beim
  Einwurf vorne, landet die Münze auf dem Balken, fährt mit und wird beim Zurückfahren vom Abstreifer
  heruntergestreift; der nächste Hub schiebt sie an.
- Physik auf dem Server (`physics.ts`), fester Zeitschritt, ohne Zufall – gleiche Lage, gleiches Ergebnis:
  - Münzen liegen in bis zu drei Lagen. Müsste eine geschobene Münze zu viel auf einmal bewegen
    (`PUSH_LIMIT`), schiebt sie sich auf die Münzen vor ihr. Obere Münzen fahren auf den unteren mit und
    rutschen herunter, sobald unter ihnen nichts mehr liegt.
  - Knapp vor der Kante (`TEETER`) kippeln Münzen und fallen erst etwas später.
  - Ein Einwurf wird gerechnet, bis alles ruht (meist 1,5–3,5 s, höchstens etwa zwei Hübe länger); die Bilder
    (15 je Sekunde, als Unterschiede, samt Lagenwechseln) gehen mit, der Client spielt sie auf einem Canvas ab.
- Computer-Mitspieler rechnen 9 Einwurfstellen durch und nehmen eine der besten.

**Spielstand („Alleine spielen“):** Der Server sichert nach jedem Einwurf Münzen, Vorrat, Runde und
Spieldauer je Gerät (`snapshot()`/`restore()` im Spielkern, Ablage in `src/saves.ts`). Wer später
wieder „Alleine spielen“ wählt, wird gefragt: weiterspielen oder neu anfangen. Mit dem Spielende ist
der Stand erledigt; unbenutzte Stände werden nach 180 Tagen gelöscht.

### Schiffe versenken

Duell zu zweit: gegen den Computer, online am eigenen Handy oder zu zweit an einem Gerät.

- Feld 10 × 10 mit fünf Schiffen (5, 4, 3, 3, 2) oder 8 × 8 mit vier Schiffen (4, 3, 3, 2).
- Aufstellen: zufällige Aufstellung, „Neu mischen“ – oder selbst umbauen: Schiffe mit Finger oder Maus
  ziehen (rasten im Raster ein), alternativ antippen und das Zielfeld antippen; ein ausgewähltes Schiff
  dreht sich durch erneutes Antippen oder „Drehen“ (Tastatur: Enter wählt, Pfeiltasten schieben, R dreht).
- Schiffe berühren sich nicht, auch nicht über Eck. Beim Umbauen ist trotzdem jede Zwischenlage erlaubt:
  Was zu dicht liegt, wird nur rot markiert, „Bereit“ ist so lange gesperrt.
- Aufgestellt wird im Browser; erst „Bereit“ schickt die ganze Aufstellung in einem Zug an den Server.
  Der prüft sie vollständig (Anzahl und Längen passend zur Feldgröße, im Feld, kein Berühren) und
  übernimmt sie nur dann – sonst bleibt die alte. „Aufstellung ändern“ nimmt „Bereit“ zurück.
  Die Aufstellung in Arbeit merkt sich der Browser (`sessionStorage`), sie übersteht Neuladen und
  Wiederverbinden; „Neu mischen“ verwirft sie.
- In der Schlacht passen Status, Zielfeld und das eigene Meer (als kleine Übersicht) ohne Scrollen auf
  den Bildschirm: Die Meere richten sich nach Breite und Höhe (`svh`), quer steht die Übersicht daneben.
- Wer trifft, schießt noch einmal. Um versenkte Schiffe wird das Wasser automatisch markiert.
- Die Aufstellung bleibt geheim: Der Server schickt jedem Gerät eine eigene Ansicht (`privateViews`
  im Spielkern) – die Schiffe des Gegners erreichen den Browser erst, wenn sie versenkt sind.
  An einem Gerät wird das Feld vor jedem Wechsel verdeckt.
- Ist der Gegner nicht verbunden, wartet das Spiel; die Spielleitung kann es beenden.

### Rostland

Eigenes Legespiel für 1–6 Personen in allen Spielarten – eine Steampunk-Landschaft, die Plättchen
sind wie alte Stiche gezeichnet (Tuschelinien, Schraffur, wenige Druckfarben).

- Plättchen mit vier Kanten (Ödland, Stadt, Pfad), manche mit Uhrturm oder Ruine; drei auf der Hand.
- Reihum ein Plättchen drehen und anlegen – alle berührenden Kanten müssen passen. Die Landschaft
  wächst frei in alle Richtungen.
- Bedienung: Es leuchten alle Felder, auf die das gewählte Plättchen in irgendeiner Drehung passt. Ein Tipp
  legt es passend gedreht hin; ein weiterer Tipp oder „Drehen“ dreht es dort weiter.
- Danach darf eine eigene Figur auf das gelegte Plättchen (Stadt, Pfad, Ödland, Ruine),
  wenn in dem Gebiet noch keine steht.
- Einwohner: Jede Person hat vier Figuren. Jede offene Stadt mit eigener Figur lockt eine weitere an
  (Zuwanderung, höchstens zwei – also bis zu sechs). Wird die Stadt gewertet, verfällt der Anspruch.
  Stehen dann mehr Figuren in der Landschaft, als der Person zustehen, bleiben alle stehen; erst die
  nächste, die zurückkommt, zieht fort.
- An einer Kreuzung (drei oder vier Pfade) endet jeder Pfad; Pfade und Städte teilen das Ödland in einzelne
  Flächen, die jede für sich besetzt werden.
- Sofort gewertet: geschlossener Pfad 1 Punkt je Plättchen; geschlossene Stadt 2 je Plättchen (getrennte Stadtteile eines Plättchens zählen einzeln) und 2 je
  Uhrturm; rundum umbaute Ruine 9. Die Figur kommt zurück; bei mehreren Figuren zählt die Mehrheit.
- Schlusswertung: Pfad 1 je Plättchen, offene Stadt 1 je Plättchen und Uhrturm, Ruine 1 + Nachbarn,
  Ödland 3 je fertiger Stadt, die daran grenzt.
- Die Schlusswertung wird Posten für Posten gezählt (Pfade, Städte, Ruinen, zuletzt Ödland); die Siegerehrung
  zeigt je Person, woher die Punkte kommen (`parts`).
- Fester Stapel: Es gibt einen Satz von 77 Plättchen (`DECK`) – Pfade auf knapp zwei Dritteln der Plättchen,
  viele kleine Stadtstücke, große Stadtstücke eher selten, dazu acht Plättchen mit getrennten Städten
  (Zusatz `S`: zwei, drei oder vier Städte an den Kanten, sie hängen nicht zusammen); reines Ödland gibt es nicht. Für die Partie wird daraus ein Stapel
  gemischt – eines für den Start und je Person 8, 12, 16, 20 oder 24 (Vorgabe 16); reicht ein Satz nicht,
  kommt ein weiterer dazu. Die Anzeige nennt, wie viele Plättchen noch kommen und wie viele davon
  Stadt, Pfad oder Ruine zeigen. Ist der Stapel leer, wird die Hand kleiner.
  Das zuletzt gelegte Plättchen jeder Person trägt einen Rand in ihrer Farbe (`lastCells`). In der Schlusswertung
  bleiben die Figuren stehen; die des laufenden Postens leuchtet auf und verschwindet danach (`finaleFigures`).
  Am Ende zeigt ein Streifen je Person auf gemeinsamer Skala, woher die Punkte kommen (Ödland, Stadt, Pfad, Ruine):
  unter der Landschaft wächst er mit jedem Posten der Schlusswertung, in der Siegerehrung baut er sich Art für Art auf
  (`rankingExtra` – eigene Zeile eines Spiels unter dem Namen).
  Ein Tipp auf „Stapel“ klappt die Liste der Sorten mit ihrer Anzahl auf (`stack.kinds`, in der Reihenfolge des
  Satzes, nicht des Stapels); im Klappmodus steht diese Liste dauerhaft in der oberen Hälfte.
- Passt kein Handplättchen, geht die Hand zurück in den Stapel und wird neu gezogen.
- Am Ende lässt sich unter den Punktestreifen eine **Einzelwertung** aufklappen: jede Wertung der Partie mit Punkten,
  Größe und – bei mehreren Beteiligten – den Figuren je Person (`details`). Antippen markiert das Gebiet auf dem Brett.
- Der Server liefert für die Person am Zug alle erlaubten Felder samt freien Figurenplätzen
  (`options`); der Client rechnet keine Regeln.

### Stichelei
Stichspiel mit Ansage für drei bis sechs (gegen den Computer oder online, jede Person am eigenen Handy).

- **Karten:** vier Farben (Sonne, Mond, Stern, Blatt) mit den Werten 1 bis 13; die 13 ist die höchste.
- **Runden:** in Runde 1 eine Karte je Person, jede Runde eine mehr – bis der ganze Stapel verteilt ist
  (zu viert 15 Runden, ohne Sonderkarten 13; wahlweise kurz mit 5 oder 8 Runden). Nach dem Austeilen
  wird eine Karte aufgedeckt – ihre Farbe ist Trumpf. Bleibt keine übrig, gibt es keinen Trumpf.
- **Ansage:** reihum sagt jede Person, wie viele Stiche sie macht. Einstellbar: frei, „gehen nie auf“ (die letzte
  Ansage darf die Summe nicht genau auf die Stichzahl bringen) oder „gehen auf“ (für die letzte bleibt nur der Rest).
- **Ausspielen:** Farbe bedienen ist Pflicht; wer nicht kann, legt beliebig. Höchster Trumpf sticht, sonst die
  höchste Karte der angespielten Farbe. Wer sticht, spielt aus.
- **Sonderkarten** (in der Lobby abschaltbar, je vier): Der **Komet** sticht immer, auch über Trumpf; der **Nebel**
  sticht nie. Beide dürfen jederzeit gelegt werden. Von mehreren Kometen gewinnt der erste; liegen nur Nebel, ebenfalls
  der erste. Nach einem ausgespielten Nebel bestimmt die nächste Farbkarte die Farbe, nach einem Kometen legen alle frei.
  Als Trumpf aufgedeckt: Nebel = ohne Trumpf; beim Kometen wählt, wer gibt, die Trumpffarbe (einstellbar: ohne Trumpf).
- **Ablauf am Bildschirm:** Karten werden sichtbar ausgeteilt, die Trumpfkarte aufgedeckt, und ein fertiger Stich
  fliegt nach kurzer Zeit zur Person, die ihn gewonnen hat – der Tisch ist dann frei.
- **Punkte:** genau getroffen 20 + 10 je Stich, sonst 10 Abzug je Stich daneben.
- Die Handkarten bleiben auf dem Server; jedes Gerät bekommt nur die eigenen.
- **Computer-Gegner** rechnen durch statt zu schätzen: Sie merken sich gespielte Karten und wer eine Farbe nicht
  mehr bedient hat, verteilen die übrigen Karten viele Male zufällig und wählen Ansage und Karte mit dem besten
  Schnitt (`src/games/stichelei/bot.ts`). In fremde Hände schauen sie nicht.

### Doppelkopf
Kartenspiel für vier: zwei gegen zwei – nur weiß am Anfang niemand, wer zu wem gehört (gegen drei Computer-Spieler
oder online, jede Person am eigenen Handy; freie Plätze füllen Computer-Spieler auf).

- **Karten:** jede Karte doppelt – Neun, Zehn, Bube, Dame, König, Ass in Kreuz, Pik, Herz, Karo (48 Karten,
  zwölf je Person; einstellbar ohne Neunen mit 40 Karten).
- **Parteien:** Wer eine Kreuz-Dame hält, spielt Re, die anderen Kontra. Die eigene Partei sieht man immer, die der
  anderen erst, wenn die Kreuz-Damen gefallen sind.
- **Trumpf** (von oben): Herz-Zehnen, Damen, Buben (je Kreuz, Pik, Herz, Karo), dann Karo-Ass, -Zehn, -König, -Neun.
  Liegen zwei gleiche Karten, gewinnt die erste (einstellbar: die zweite Herz-Zehn sticht die erste).
- **Bedienen** ist Pflicht: Trumpf auf Trumpf, Farbe auf Farbe; wer nicht kann, legt beliebig. Das Handy sperrt
  Karten, die nicht erlaubt sind.
- **Augen:** Ass 11, Zehn 10, König 4, Dame 3, Bube 2 – zusammen 240. Re gewinnt mit 121, Kontra mit 120.
- **Hochzeit:** Wer beide Kreuz-Damen hält, spielt mit der Person, die als erste einen der ersten drei Stiche gewinnt.
  Gewinnt er alle drei selbst, spielt er allein gegen drei (zählt dreifach).
- **Punkte je Spiel:** Gewonnen, „gegen die Alten“, keine 90/60/30, schwarz, dazu (abschaltbar: „Ohne (klassisch)“) Sonderpunkte für gefangenen Fuchs
  (Karo-Ass), Doppelkopf (Stich ab 40 Augen) und Karlchen (Kreuz-Bube macht den letzten Stich). Gewinner bekommen
  den Spielwert gut-, Verlierer abgeschrieben. Nach 4, 8, 12 oder 16 Spielen gewinnt der höchste Stand.
- **Computer-Spieler** in drei Stufen (`src/games/doppelkopf/bot.ts`, Einstellung „Computer-Spieler“): Leicht spielt
  einfach; Mittel folgt den gängigen Faustregeln (frische Asse, Re zieht Trumpf, schmieren, hoch einstechen) und merkt
  sich Fehlfarben und Anspiel-Hinweise; Stark verteilt die unbekannten Karten 40-mal passend zum Wissen am Tisch,
  spielt jede Verteilung zu Ende und nimmt die im Schnitt beste Karte. Keine Stufe sieht fremde Karten.
- Noch nicht dabei: Ansagen, Soli und Armut.
- Die Handkarten bleiben auf dem Server; jedes Gerät bekommt nur die eigenen und nur die Parteien, die sich gezeigt haben.

### Inselflucht
Würfel-Laufspiel für zwei bis vier (gegen den Computer, zusammen an einem Gerät oder online): vier Schildkröten je
Gruppe sollen einmal rund um die Insel und über den eigenen Steg aufs Rettungsfloß in der Mitte.

- **Insel:** ein geschwungener Rundweg mit 40 Feldern (je Gruppe genau zehn Felder bis zum
  nächsten Startfeld – die Form ist unregelmäßig, die Wege sind gleich lang), zwei Felder liegen auf einer Brücke
  über den Bach vom Teich zum Meer. Vier Lager als Bögen am Strand, vier Stege mit je vier
  Plätzen zum Floß. Zu zweit sitzen die Gruppen gegenüber.
- **Raus aus dem Lager:** nur mit einer 6 – dann aber Pflicht. Das Startfeld muss geräumt werden, solange noch
  Figuren im Lager warten. Nach einer 6 wird noch einmal gewürfelt.
- **Drei Würfe** hat, wer keine Figur bewegen könnte (alle im Lager oder schon ganz vorn auf dem Steg).
- **Schlagen:** Wer auf einer fremden Figur landet, schickt sie ins Lager; auf eigene Figuren darf man nicht.
  Schlagzwang ist in der Lobby einstellbar (Standard: aus).
- **Steg:** sicher vor Schlägen, genaue Augenzahl nötig, eigene Figuren werden dort nicht übersprungen.
- Der Server liefert die ziehbaren Figuren (`options`); der Client zeigt sie an und lässt die Figur Feld für Feld laufen.

### Levelsprung

Leiterspiel im Arcade-Gewand für 2–6 (`src/games/levelsprung/game.ts`, `public/games/levelsprung.js`).

- Alle starten unter Level 1 und würfeln sich nach oben; wer zuerst das letzte Level erreicht, gewinnt.
- Boost (Anfang → weiter oben) trägt hinauf, Glitch (Anfang → weiter unten) wirft zurück.
- Schild-Feld: ein Schild (höchstens einer) fängt den nächsten Glitch ab. Blitz-Feld und eine 6: noch einmal würfeln.
- Einstellungen: 36, 64 oder 100 Level; ins Ziel „drüber reicht“ oder „genau treffen“ (zu hoch = stehen bleiben).
- Jede Partie bekommt ein neu ausgelostes Brett (`makeBoard`): kein Feld doppelt belegt, Sprünge über eine bis
  drei Reihen und höchstens zwei Spalten, in der obersten Reihe lauert immer ein Glitch.
- Der Client zeigt Würfel, Schritte und Sprung als Animation; der Computer wartet so lange (`botPauseMs`).

### Störfall

Ermittlungsspiel auf einer Raumstation für 2–6, nach den klassischen Detektivspiel-Regeln – mit eigenem Plan,
eigenen Figuren und Namen (`src/games/stoerfall/game.ts`, `public/games/stoerfall.js`).

- Gesucht sind drei Karten: wer aus der Crew (6), in welchem Modul (9) und mit welchem Werkzeug (6).
  Die übrigen 18 Karten werden reihum verteilt. Jede Person spielt eine Crew-Figur; alle sechs stehen auf dem Plan.
- Plan: acht Module außen am Ringflur (32 Felder), die Lazarett in der Mitte (vier Speichen). Wartungsschächte
  verbinden Brücke ↔ Kombüse und Labor ↔ Sternwarte.
- Zug: mit zwei Würfeln würfeln und ziehen – in ein Modul in Reichweite oder genau so weit auf ein freies Flurfeld –
  oder statt zu würfeln durch den Schacht. Durch Module läuft man nicht hindurch.
- Verdacht nur im gerade betretenen Modul (Crew-Mitglied + Werkzeug); die verdächtigte Figur wird dorthin geholt und
  darf im eigenen nächsten Zug bleiben und gleich dort verdächtigen. Reihum zeigt die erste Person mit einer
  passenden Karte genau eine – nur der fragenden Person.
- Anklage im eigenen Zug (auch direkt nach dem Verdacht): richtig = Sieg, falsch = ausgeschieden (zeigt weiter Karten).
  Bleibt nur eine Person übrig, gewinnt sie.
- Jedes Gerät bekommt nur die eigenen Karten und Notizen (`privateViews`); die gezeigte Karte sehen nur die Beteiligten.
- Der Notizblock trägt eigene und gezeigte Karten selbst ein; eigene Markierungen bleiben im Browser.
- Der Computer merkt sich, was er gesehen hat, und klagt erst an, wenn je Art nur eine Karte übrig ist.

### Flunkerbecher

Bluff-Würfelspiel für 2–6 (`src/games/flunkerbecher/game.ts`, `public/games/flunkerbecher.js`).

- Alle würfeln verdeckt (5 oder 3 Würfel); jedes Gerät bekommt nur die eigenen Würfel (`privateViews`).
- Reihum wird angesagt, wie viele Würfel am ganzen Tisch mindestens eine Augenzahl zeigen. Die Ansagen wandern
  über eine Leiste (`fieldOf`): Zahlenfelder, nach je zweien ein Joker-Feld (1, 2, J1, 3, 4, J2 …). Überbieten heißt:
  ein Feld weiter – oder dasselbe Zahlenfeld mit höherer Augenzahl. Auf einem Joker-Feld zählen nur die Einsen.
  Die Leiste reicht immer bis 20 (`TRACK`, Joker-Felder bis 10) – auch über die Würfelzahl am Tisch hinaus. Sie ist
  einreihig, lässt sich zur Seite schieben und läuft auf jedem Gerät zur aktuellen Ansage mit.
- Statt zu überbieten, kann man anzweifeln: Alle decken auf. Stimmt die Ansage, gibt die zweifelnde Person einen
  Würfel ab, sonst die ansagende. Wer abgibt, beginnt die nächste Runde.
- Herauslegen (abschaltbar) gehört zur Ansage und ist ein Zug: `bid` nimmt mit `out` die Würfel mit, die offen
  herausgelegt werden; erst nach der Ansage würfelt der Server den Rest neu. Die herausgelegten sehen alle (`open`), sie
  zählen bis zum Aufdecken mit; mindestens ein Würfel bleibt im Becher. Das geht in jedem eigenen Zug wieder.
- Einsen sind Joker (abschaltbar; dann hat die Leiste nur Zahlenfelder und die Eins ist eine Augenzahl wie jede andere).
- Wer keinen Würfel mehr hat, scheidet aus; der letzte Becher gewinnt.
- Der Computer rechnet mit der Erwartung (eigene Würfel plus Anteil der anderen) und zweifelt an, wenn die Ansage
  deutlich darüber liegt. Wackelt seine eigene Ansage, legt er passende Würfel heraus und würfelt den Rest neu. Nach dem Aufdecken wartet er, bis alle geschaut haben (`botPauseMs`).

## Entwickeln
    npm install
    npm run dev        # http://localhost:3000, lädt bei Änderungen neu
    npm run typecheck
    npm test           # Unit- und Servertests (Regeln, Räume, Socket-Verbindungen)
    npm run test:e2e   # Browser-Tests mit Playwright (einmalig: npx playwright install chromium)

## Tests
- `test/scoring.test.ts` – Wertung aller Felder, Bonus, Joker-Regel, Tipp
- `test/game.test.ts` – Spielablauf mit vorgegebenen Würfeln (Halten, drei Würfe, Eintragen, Spielende)
- `test/bot.test.ts` – Computer-Gegner: Entscheidungen, nur erlaubte Züge, ganze Partien, Spielstärke
- `test/rooms.test.ts` – Raumverwaltung, Wiederverbinden, Aufräumen, Eingaben säubern
- `test/server.test.ts` – echter Server mit Socket.IO-Clients: Spieleregal, Räume, Spielarten, Computer-Züge,
  Rechte („wer ist dran“), Offline/Rückkehr
- `test/e2e/wuerfel.e2e.test.ts` – Oberfläche: Regal und Spielseite, alle drei Spielarten, zwei Geräte,
  Einladungslink und Code, komplette Partie, Neuladen
- `test/e2e/wuerfel-geraete-hoch.e2e.test.ts` / `wuerfel-geraete-quer.e2e.test.ts` – Layout auf 18 Geräten (iPhone SE bis Pro Max, Querformat, Galaxy Z Fold/Flip, Pixel; Prüfschritte in `wuerfel-geraete.ts`):
  kein seitlicher Überlauf, Würfeln-Knopf ohne Scrollen sichtbar, Antippen, Bestätigungsleiste, Ergebnis-Dialog
- Browser wählen mit `E2E_BROWSER=webkit` (Safari-Engine), Bildschirmfotos mit `E2E_SCREENSHOTS=ordner`
- GitHub Actions (`.github/workflows/ci.yml`) führt alles bei jedem Pull Request aus – Browser-Tests in
  Chromium und WebKit, die Bildschirmfotos liegen danach als Download am Lauf.
- Würfel sind in Tests über `createGameServer({ random })` bzw. `new WuerfelGame(random)` steuerbar.

## Deploy
Push auf `main` → GitHub-Webhook (`https://coolify.hallow-tech.de/webhooks/…`) → Coolify
(Projekt „Spielesammlung“) baut das Dockerfile und startet den Container neu, sobald `/health` antwortet.
Domain und HTTPS verwaltet Coolify. Öffentlich ist nur der Webhook-Pfad, die Coolify-Oberfläche
ist nur über Tailscale erreichbar.

**Dauerhafter Speicher:** Spielstände liegen im Ordner `DATA_DIR` (im Container `/data`). Damit sie
ein Deployment überstehen, in Coolify unter „Persistent Storage“ ein Volume mit Zielpfad `/data`
einhängen. Ohne `DATA_DIR` (z. B. lokal) wird nichts gespeichert.

**Laufende Partien überstehen Updates:** Der Server sichert alle offenen Räume (Plätze, Einstellungen, Spielstand
aller Spiele) alle paar Sekunden und beim Beenden in `DATA_DIR/raeume.bin` und lädt sie beim Start wieder. Die Geräte
verbinden sich von selbst neu und sitzen wieder an ihrem Platz. Ohne eingehängten Datenordner gehen offene Räume
bei einem Neustart verloren.

## Aufbau
Alles rund um Mehrspieler ist zentral; ein Spiel liefert nur Regeln, Computer-Gegner, Spieltisch und Farben.

- `src/app.ts` – HTTP-Server und Socket.IO (`createGameServer`, ohne zu lauschen)
- `src/server.ts` – Startpunkt: lauscht auf `PORT`
- `src/saves.ts` – gespeicherte Spielstände je Gerät und Spiel (Dateien in `DATA_DIR`)
- `src/lobby.ts` – gemeinsame Lobby: Räume erstellen/beitreten, Plätze, Start, Spielzüge mit Rechteprüfung,
  Computer-Züge (unabhängig von Socket.IO, dadurch gut testbar)
- `src/rooms.ts` – Raumverwaltung (Codes, Geräte, Aufräumen)
- `src/games/table.ts` – gemeinsamer Spielkern `TableGame`: Plätze (Mensch/Computer), Reihenfolge, wer dran ist, wer ziehen darf
- `src/games/registry.ts` – Spieleregal: Name, Beschreibung, Personenzahl, erlaubte Spielarten
- `src/games/wuerfel/` – Würfelglück: `scoring.ts` (Wertung), `game.ts` (Spielablauf), `bot.ts` (Computer-Gegner)
- `src/games/einundzwanzig/` – Einundzwanzig: `cards.ts` (Karten, Handwerte), `strategy.ts` (Grundstrategie), `game.ts`
- `src/games/muenzschieber/` – Münzschieber: `physics.ts` (2D-Physik, Aufzeichnung), `game.ts`
- `src/games/schiffe/` – Schiffe versenken: Aufstellung, Schüsse, Computer-Gegner, Ansicht je Gerät.
- `src/games/doppelkopf/` – Doppelkopf: Karten, Trumpf, Parteien, Hochzeit, Abrechnung, Computer-Spieler, Ansicht je Gerät.
- `src/games/stichelei/` – Stichelei: Karten, Ansage, Stiche, Wertung, Computer-Gegner, Ansicht je Gerät.
- `src/games/inselflucht/` – Inselflucht: Würfeln, Zugregeln, Schlagen, Steg und Floß, Computer-Gegner.
- `src/games/flickenland/` – Rostland (hieß zuerst „Flickenland“, daher die Ordner- und Adressnamen): Plättchen, Gebiete, Wertung, Computer-Gegner.
- `public/app.js` – Client-Rahmen `Sammlung`: Regal, Spielseite, Spielarten, Lobby, Einladen, Ergebnis
- `public/games/<spiel>.js|.css` – Spieltisch und Design eines Spiels (meldet sich mit `Sammlung.registerGame` an)

### Neues Spiel hinzufügen
1. `src/games/<spiel>/game.ts`: von `TableGame` erben (`move`, `botStep`, `gameView`, `onStart`, `onRestart`).
2. In `src/games/registry.ts` eintragen (Titel, Personenzahl, Spielarten, `soloBots`).
   Optional: Einstellungen für die Lobby (`SettingSpec`), vorzeitiges Ende (`onEnd`), gleichzeitige Züge (`actingSeat`).
3. `public/games/<spiel>.js` mit `Sammlung.registerGame({ id, title, art, rules, mount, render })` und
   `public/games/<spiel>.css` mit den Farben unter `[data-game="<spiel>"]`; beides in `index.html` einbinden.
   Gemeinsames (Knöpfe, Dialoge, „Verbinde …“-Schleier, Kopfzeile) steht zentral in `public/style.css`;
   in die Spiel-CSS kommt nur, was es dort so nicht gibt oder bewusst abweicht.
   Optional im Modul: `modeTexts`, `soloHint`, `unit` (z. B. „Punkte“), `formatTotal` (Beträge formatieren, z. B. Euro), `rankingDetail`,
   `holdFinish` (Ergebnis zurückhalten, solange eine Animation läuft; danach `app.finishReady()`).
   Im Spielkern optional `botPauseMs()`: zusätzliche Pause vor dem nächsten Computer-Zug (z. B. für Animationen).
4. Tests für Regeln und Computer-Gegner schreiben; Browser-Tests als `test/e2e/<spiel>….e2e.test.ts`.

## Sicherheit und Fairness

- **Server entscheidet alles:** Würfel, Karten und Münzen entstehen auf dem Server (kryptografischer Zufall);
  Clients schicken nur Züge, die der Server prüft (wer ist dran, gültige Werte). Verdeckte Karten und der
  Kartenstapel verlassen den Server nicht.
- **Geräte-ID bleibt geheim:** Sie ist das „Passwort“ eines Geräts (Wiederverbinden). Im Raumzustand steht nur
  eine abgeleitete öffentliche Kennung (`publicId`) – niemand kann sich als Spielleitung oder Mitspieler ausgeben.
- **Eingaben:** Texte aus Nachrichten laufen durch `text()`/`sanitizeName()`; Fehler in einer Nachricht werden
  abgefangen und beenden nie den Server. Pakete über 16 KB werden abgewiesen.
- **Verbindungen:** je Adresse höchstens 60 gleichzeitig und 300 neue pro Minute – sonst ließe sich die
  Nachrichten-Bremse mit vielen Verbindungen umgehen. Gespeicherte Stände sind auf 20 000 begrenzt (älteste weichen).
- **Grenzen:** Nachrichten je Verbindung (Bremse), Fehlversuche beim Beitreten je Adresse (Raumcodes raten),
  neue Räume je Adresse (30 pro Minute, 50 gleichzeitig – darüber weicht ihr eigener ältester verlassener Raum) und
  insgesamt (`MAX_ROOMS`, verlassene Räume werden zuerst geräumt). Bei IPv6 zählt das /64-Netz als eine Adresse.
- **Rechenzeit:** Teure Züge (`effort` in `src/games/table.ts`: neue Flurfunk-Rätsel, Münzeinwürfe) gehen von einem
  Budget je Adresse ab; Computer-Spieler bekommen zusammen höchstens die halbe Rechenzeit. Neue Spiele mit teuren
  Zügen geben dort ihren Aufwand an.
- **Browser:** Content-Security-Policy (nur eigene Skripte, kein Inline-Skript), nicht einbettbar, `nosniff`;
  Namen werden im Client immer maskiert ausgegeben.
- Bewusst einfach gehalten (Plattform für Freunde): kein Login; wer den Raumcode kennt, kann einem Online-Raum
  beitreten – die Spielleitung kann Geräte entfernen (nur sie selbst, nicht die Vertretung, solange sie offline ist).

### Flurfunk

Logikrätsel für eine Person (`src/games/flurfunk/puzzle.ts`, `src/games/flurfunk/game.ts`, `public/games/flurfunk.js`).

- Im Büro ist etwas vorgefallen (Joghurt gegessen, fremder USB-Stick eingesteckt …). In jeder Zeile und Spalte des
  Grundrisses steht genau eine Person; die Hinweise lassen genau eine Aufstellung übrig. Schuldig ist, wer allein mit
  der betroffenen Person in einem Raum war.
- Der Generator (`generate(seed, n, level)`) baut aus einer Startzahl immer dasselbe Rätsel: Grundriss von 6×6 bis 12×12
  mit ausgeschnittenen Ecken, Räumen in freien Formen (drinnen und draußen), Möbeln (auch über mehrere Felder) und
  Fenstern; dann die Lösung und die Hinweise.
- Man wählt nur die Stufe; sie bestimmt Hinweise und Größe (`LEVEL_SIZES`: Leicht 6–7, Mittel 7–9, Schwer 9–11,
  Profi 10–12, daraus wird gelost). Hinweise je Stufe: 1 direkt (Raum, Möbel, Ecke), 2 dazu Verneinung,
  Entweder-oder, Zeile/Spalte, 3 dazu Bezüge zwischen Personen (westlich von …, allein im Raum, einzige Person neben …),
  4 dazu Aussagen über alle („genau eine Person …“, „allein mit …“, „weder beide drinnen noch beide draußen“).
  Ein Löser mit den Schlüssen der Stufe prüft, dass das Rätsel aufgeht; Überflüssiges wird gestrichen.
- Die Geschichte eines Falls setzt `storyOf` aus Bausteinen zusammen (Thema, Gegenstand, Hergang, Frage, Auflösung –
  16 Themen, rund 50 Titel, einige hundert Texte); bis Stand 5 waren es neun feste Texte.
- Ab Stand 7 ergänzen sich die Hinweise einer Person (`sensible`): Keiner wiederholt nur, was die anderen schon sagen,
  und bei „entweder – oder“ bleiben beide Möglichkeiten offen.
- Schreibtisch (mit Spielname im Kopf): bis zu 12 offene Fälle nebeneinander; gelöste bleiben nicht liegen, es zählt nur ihre Zahl.
  Setzen, Kreuzen und Abhaken zeigt der Client sofort an und sendet sie der Reihe nach hinterher. Gespeichert werden je Fall nur Startzahl, Größe, Stufe und die
  eigenen Eintragungen (`snapshot`/`restore`); der Stand wird ohne Rückfrage fortgesetzt (`alwaysContinue`).
  Ändert sich der Generator, steigt `VERSION`; jeder Fall merkt sich seinen Stand und wird damit wieder gebaut
  (Änderungen im Generator also an `v` binden, damit ältere Fälle bleiben, wie sie waren).
- Ab Stand 3 stehen Fenster nur an Feldern, die nichts sperrt. Ab Stand 4 nennt „im Raum, aber nicht neben …“ nur Möbel,
  die in diesem Raum stehen.
- Ansicht auf dem Handy (hochkant): Im offenen Fall blättert die Seite nicht. Die Kopfzeile der Sammlung macht Platz, oben
  steht der Grundriss, darunter die Personen in einer Zeile, die Hinweise in einem eigenen Bereich, der allein blättert,
  und ganz unten die Knöpfe. Die Hinweise der ausgewählten Person stehen oben. Raumnamen brechen nur an Silben um.
- Die Fallbeschreibung wird beim ersten Öffnen eines Falls groß eingeblendet („Los geht's“) und steht danach unten bei
  den Hinweisen – auf allen Geräten.
- Ab Stand 5 werden die Räume nach Regeln eingerichtet: Regal, Drucker, Kaffeemaschine, Sofa, Bank und drinnen die
  Pflanze stehen an der Wand, Stühle an einem Tisch, an jedem Tisch steht eine Sitzgelegenheit; vor jedem Möbelstück
  bleibt ein Feld frei, kein begehbares Feld wird abgeschnitten, und jeder Raum bekommt, was ihn ausmacht (Drucker im
  Kopierraum, Auto auf dem Parkplatz, Tische im Büro).
- „Leicht“ (ab Stand 2) geht Schritt für Schritt auf: Immer hat eine Person nur noch genau ein mögliches Feld.
- Spiele für genau eine Person fragen nicht nach dem Namen (gemerkter Name oder „Du“).
- Hilfen: „Prüfen“ zählt falsch stehende Personen, „Tipp“ setzt eine Person; beides wird mitgezählt.
