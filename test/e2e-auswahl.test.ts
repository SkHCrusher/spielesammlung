import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { gameOf, selectE2E } from '../scripts/e2e-auswahl.js';

const all = [
  'test/e2e/wuerfel.e2e.test.ts',
  'test/e2e/wuerfel-geraete.e2e.test.ts',
  'test/e2e/karten.e2e.test.ts',
];

describe('Auswahl der Browser-Tests', () => {
  test('Dateien einem Spiel zuordnen', () => {
    assert.equal(gameOf('src/games/wuerfel/game.ts'), 'wuerfel');
    assert.equal(gameOf('public/games/wuerfel.css'), 'wuerfel');
    assert.equal(gameOf('public/games/karten/bild.svg'), 'karten');
    assert.equal(gameOf('test/e2e/wuerfel-geraete.e2e.test.ts'), 'wuerfel');
    assert.equal(gameOf('src/games/table.ts'), null);
    assert.equal(gameOf('public/app.js'), null);
    assert.equal(gameOf('test/e2e/wuerfel-geraete.ts'), 'wuerfel');
    assert.equal(gameOf('test/e2e/setup.ts'), null);
  });

  test('nur ein Spiel geändert → nur dessen Tests', () => {
    assert.deepEqual(selectE2E(['src/games/wuerfel/game.ts', 'public/games/wuerfel.js'], all),
      ['test/e2e/wuerfel-geraete.e2e.test.ts', 'test/e2e/wuerfel.e2e.test.ts']);
    assert.deepEqual(selectE2E(['public/games/karten.css'], all), ['test/e2e/karten.e2e.test.ts']);
    assert.deepEqual(selectE2E(['test/e2e/karten.e2e.test.ts'], all), ['test/e2e/karten.e2e.test.ts']);
  });

  test('zwei Spiele geändert → beide', () => {
    assert.equal(selectE2E(['src/games/wuerfel/game.ts', 'src/games/karten/game.ts'], all).length, 3);
  });

  test('Gemeinsames geändert → alles', () => {
    for (const shared of ['public/app.js', 'public/style.css', 'src/lobby.ts', 'src/games/table.ts', 'test/e2e/setup.ts', 'package.json', '.github/workflows/ci.yml']) {
      assert.deepEqual(selectE2E(['src/games/wuerfel/game.ts', shared], all), [...all].sort(), shared);
    }
  });

  test('nur Doku → nichts; unbekannte Änderungen → alles', () => {
    assert.deepEqual(selectE2E(['README.md', 'CLAUDE.md'], all), []);
    assert.deepEqual(selectE2E([], all), [...all].sort());
  });
});
