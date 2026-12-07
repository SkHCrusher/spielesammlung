# CLAUDE.md

Spielesammlung: kleine Multiplayer-Browserspiele (Node.js 22, TypeScript, Express, Socket.IO).
Antworten und UI-Texte auf Deutsch.

- Spiellogik gehört auf den Server (`src/`); der Client in `public/` zeigt nur an und sendet Aktionen.
- Neue Spiele bauen auf der Raumverwaltung in `src/rooms.ts` auf.
- Eigene Spielnamen und eigenes Design verwenden: keine geschützten Markennamen oder Originalgestaltung
  bekannter Spiele (z. B. das Würfelspiel als eigenes „Würfelspiel“ mit eigenem Namen, nicht „Kniffel“).
- Vor dem Commit: `npm run typecheck`.
- Push auf `main` deployt automatisch über Coolify – Änderungen also über Pull Requests einbringen.
