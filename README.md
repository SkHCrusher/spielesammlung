# Spielesammlung

Kleine Multiplayer-Spiele im Browser, live unter https://spiele.hallow-tech.de.

## Technik
- Node.js 22 + TypeScript, Express für die Seiten, Socket.IO für Echtzeit.
- Der Server ist die einzige Quelle der Wahrheit: Räume, Spieler und Spielzustand leben serverseitig,
  Clients schicken nur Aktionen (so kann niemand schummeln).
- Räume: 4-stelliger Code, Einladung per Link `/?raum=CODE`, max. 8 Spieler.

## Entwickeln
    npm install
    npm run dev        # http://localhost:3000, lädt bei Änderungen neu
    npm run typecheck

## Deploy
Push auf `main` → GitHub-Webhook (`https://coolify.hallow-tech.de/webhooks/…`) → Coolify
(Projekt „Spielesammlung“) baut das Dockerfile und startet den Container neu, sobald `/health` antwortet.
Domain und HTTPS verwaltet Coolify. Öffentlich ist nur der Webhook-Pfad, die Coolify-Oberfläche
ist nur über Tailscale erreichbar.

## Aufbau
- `src/server.ts` – HTTP-Server, Socket.IO-Events
- `src/rooms.ts` – Raumverwaltung, gemeinsam für alle Spiele
- `public/` – Client (HTML/CSS/JS ohne Build-Schritt)
