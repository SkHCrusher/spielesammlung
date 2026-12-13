# CLAUDE.md

Spielesammlung: kleine Multiplayer-Browserspiele (Node.js 22, TypeScript, Express, Socket.IO).
Antworten und UI-Texte auf Deutsch.

- Spiellogik gehört auf den Server (`src/`); der Client in `public/` zeigt nur an und sendet Aktionen.
- Neue Spiele bauen auf der Raumverwaltung in `src/rooms.ts` auf.
- Gemeinsames gehört an eine Stelle: Server-Helfer in `src/games/table.ts` (`shuffle`, `rollDie`, `standings`, `isWhole` …),
  Client-Helfer im `app`-Objekt von `public/app.js` (`once`, `seatLabel`, `mySeatId`, `dieFace` …), Test-Helfer in
  `test/e2e/setup.ts` (`createRoom`, `joinRoom` …). Vor neuem Code dort nachsehen; was ein zweites Spiel braucht, dorthin ziehen.
- Styles zentral in `public/style.css`; `public/games/<spiel>.css` nur für Spieleigenes und bewusste Abweichungen.
- Eigene Spielnamen und eigenes Design verwenden: keine geschützten Markennamen oder Originalgestaltung
  bekannter Spiele (z. B. das Würfelspiel als eigenes „Würfelspiel“ mit eigenem Namen, nicht „Kniffel“).
- Vor dem Commit: `npm run typecheck` und `npm test` (schnell). Browser-Tests nur gezielt für das Geänderte
  (`npm run test:e2e:geaendert` oder `npx tsx --test --test-name-pattern="…" test/e2e/…`).
- Browser-Tests eines Spiels heißen `test/e2e/<spiel>.e2e.test.ts` bzw. `<spiel>-….e2e.test.ts`; die CI
  startet bei Änderungen nur an einem Spiel nur dessen Tests (`scripts/e2e-auswahl.ts`).
- Schnell umsetzen: Änderungen auf einem Branch/PR sammeln, nicht auf CI warten und nicht mergen.
  Erst wenn der Nutzer „deployen“ sagt: komplette `npm run test:e2e`, CI abwarten, dann Squash-Merge.
- Neue Regeln und Spielfunktionen immer mit Tests absichern (Würfel über `random` steuerbar).
- Push auf `main` deployt automatisch über Coolify – Änderungen also über Pull Requests einbringen.
