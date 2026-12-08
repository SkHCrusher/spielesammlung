// Wählt aus, welche Browser-Tests nach einer Änderung laufen müssen.
//
// Regel: Ändert sich nur ein Spiel, laufen nur dessen Browser-Tests. Dateien eines Spiels:
//   src/games/<spiel>/…   public/games/<spiel>.js|.css   public/games/<spiel>/…   test/e2e/<spiel>[-…].e2e.test.ts
//   und Hilfsdateien test/e2e/<spiel>-….ts
// Alles Gemeinsame (Lobby, Rahmen, Server, test/e2e/setup.ts, package.json …) → alle Browser-Tests.
// Reine Doku (*.md) → keine.
//
// Aufruf:
//   tsx scripts/e2e-auswahl.ts < geaenderte-dateien.txt   → JSON-Liste der Testdateien (für die CI)
//   tsx scripts/e2e-auswahl.ts --geaendert [--run]        → Änderungen gegenüber origin/main (+ lokale), optional gleich ausführen

import { execFileSync, spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';

const E2E_DIR = 'test/e2e';

/** Zu welchem Spiel gehört die Datei? null = gemeinsam genutzt. */
export function gameOf(file: string): string | null {
  const patterns = [
    /^src\/games\/([a-z0-9-]+)\//,
    /^public\/games\/([a-z0-9-]+)\//,
    /^public\/games\/([a-z0-9-]+)\.(js|css)$/,
    /^test\/e2e\/([a-z0-9]+)(?:-[a-z0-9-]+)?\.e2e\.test\.ts$/,
    // gemeinsame Hilfsdateien eines Spiels, z. B. test/e2e/wuerfel-geraete.ts (setup.ts bleibt gemeinsam)
    /^test\/e2e\/([a-z0-9]+)-[a-z0-9-]+\.ts$/,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(file);
    if (match) return match[1];
  }
  return null;
}

const isDoc = (file: string) => /\.md$/i.test(file) || /^LICENSE/i.test(file);

/** Testdateien eines Spiels: test/e2e/<spiel>.e2e.test.ts und test/e2e/<spiel>-….e2e.test.ts */
const testsOf = (game: string, allTests: string[]) =>
  allTests.filter((test) => basename(test).startsWith(`${game}.`) || basename(test).startsWith(`${game}-`));

export function selectE2E(changed: string[], allTests: string[]): string[] {
  const files = changed.map((f) => f.trim()).filter(Boolean);
  // Nichts bekannt (z. B. Push auf main) → sicherheitshalber alles
  if (files.length === 0) return [...allTests].sort();
  const selected = new Set<string>();
  for (const file of files) {
    if (isDoc(file)) continue;
    const game = gameOf(file);
    if (!game) return [...allTests].sort();
    for (const test of testsOf(game, allTests)) selected.add(test);
  }
  return [...selected].sort();
}

function allE2ETests(): string[] {
  return readdirSync(E2E_DIR).filter((f) => f.endsWith('.e2e.test.ts')).map((f) => `${E2E_DIR}/${f}`);
}

function changedAgainstMain(): string[] {
  const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).split('\n');
  const base = git('merge-base', 'origin/main', 'HEAD')[0];
  return [...new Set([
    ...git('diff', '--name-only', base),
    ...git('ls-files', '--others', '--exclude-standard'),
  ])].filter(Boolean);
}

if (process.argv[1] && import.meta.url.endsWith(basename(process.argv[1]))) {
  const args = process.argv.slice(2);
  const changed = args.includes('--geaendert') ? changedAgainstMain() : readFileSync(0, 'utf8').split('\n').filter(Boolean);
  // Lokal ohne Änderungen: nichts zu tun (in der CI dagegen alles, siehe selectE2E)
  const tests = args.includes('--geaendert') && changed.length === 0 ? [] : selectE2E(changed, allE2ETests());
  if (!args.includes('--run')) {
    console.log(JSON.stringify(tests));
  } else if (tests.length === 0) {
    console.log('Keine Browser-Tests betroffen.');
  } else {
    console.log(`Browser-Tests: ${tests.join(', ')}`);
    process.exit(spawnSync('npx', ['tsx', '--test', ...tests], { stdio: 'inherit' }).status ?? 1);
  }
}
