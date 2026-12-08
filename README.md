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
    npm test           # Regeltests (Wertung, Joker, Bonus, Spielablauf)

## Deploy
Push auf `main` → GitHub-Webhook (`https://coolify.hallow-tech.de/webhooks/…`) → Coolify
(Projekt „Spielesammlung“) baut das Dockerfile und startet den Container neu, sobald `/health` antwortet.
Domain und HTTPS verwaltet Coolify. Öffentlich ist nur der Webhook-Pfad, die Coolify-Oberfläche
ist nur über Tailscale erreichbar.

## Aufbau
- `src/server.ts` – HTTP-Server, Socket.IO-Events
- `src/rooms.ts` – Raumverwaltung, gemeinsam für alle Spiele
- `src/games/wuerfel/` – Würfelglück: `scoring.ts` (Wertung, reine Funktionen), `game.ts` (Spielablauf)
- `test/` – Tests (`node:test`)
- `public/` – Client (HTML/CSS/JS ohne Build-Schritt): `app.js` (Räume), `wuerfel.js` (Spiel)
