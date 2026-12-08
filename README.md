# Spielesammlung

Kleine Multiplayer-Spiele im Browser, live unter https://spiele.hallow-tech.de.

## Technik
- Node.js 22 + TypeScript, Express für die Seiten, Socket.IO für Echtzeit.
- Der Server ist die einzige Quelle der Wahrheit: Räume, Spieler und Spielzustand leben serverseitig,
  Clients schicken nur Aktionen (so kann niemand schummeln).
- Räume: 4-stelliger Code, Einladung per Link `/?raum=CODE`, max. 8 Geräte.
- Geräte werden über eine feste ID (localStorage) erkannt: Wer kurz die Verbindung verliert oder neu lädt,
  kommt automatisch an seinen Platz zurück. Leere Räume werden nach 2 Stunden aufgeräumt.

## Spiele
### Würfelglück
Fünf Würfel, drei Würfe, 13 Felder (Einser–Sechser, Dreier-/Viererpasch, Full House, kleine/große Straße,
Fünferpasch, Chance). Bonus 35 ab 63 Punkten oben. Joker-Regel für weitere Fünferpasche.
- 1–6 Personen, beliebig verteilt auf Geräte (mehrere Personen an einem Handy möglich).
- Hilfen: mögliche Punkte direkt im Bogen, „Passt“-Schnellwahl mit Tipp (★), Bonus-Fortschritt
  mit Plus/Minus zum Soll, Erklärung per Tipp auf den Feldnamen.
- Ist ein Gerät offline, dürfen die anderen dessen Züge übernehmen, damit das Spiel nicht hängt.

## Entwickeln
    npm install
    npm run dev        # http://localhost:3000, lädt bei Änderungen neu
    npm run typecheck
    npm test           # Unit- und Servertests (Regeln, Räume, Socket-Verbindungen)
    npm run test:e2e   # Browser-Tests mit Playwright (einmalig: npx playwright install chromium)

## Tests
- `test/scoring.test.ts` – Wertung aller Felder, Bonus, Joker-Regel, Tipp
- `test/game.test.ts` – Spielablauf mit vorgegebenen Würfeln (Halten, drei Würfe, Eintragen, Spielende)
- `test/rooms.test.ts` – Raumverwaltung, Wiederverbinden, Aufräumen, Eingaben säubern
- `test/server.test.ts` – echter Server mit Socket.IO-Clients: Räume, Rechte („wer ist dran“), Offline/Rückkehr
- `test/e2e/wuerfel.e2e.test.ts` – Oberfläche: zwei Geräte, komplette Partie, Neuladen
- `test/e2e/geraete.e2e.test.ts` – Layout auf 15 Geräten (iPhone SE bis Pro Max, Querformat, Galaxy Z Fold/Flip):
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

## Aufbau
- `src/app.ts` – HTTP-Server, Socket.IO-Events (`createGameServer`, ohne zu lauschen)
- `src/server.ts` – Startpunkt: lauscht auf `PORT`
- `src/rooms.ts` – Raumverwaltung, gemeinsam für alle Spiele
- `src/games/wuerfel/` – Würfelglück: `scoring.ts` (Wertung, reine Funktionen), `game.ts` (Spielablauf)
- `public/` – Client (HTML/CSS/JS ohne Build-Schritt): `app.js` (Räume), `wuerfel.js` (Spiel)
