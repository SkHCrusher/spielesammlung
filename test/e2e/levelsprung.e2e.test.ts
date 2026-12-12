// Browser-Tests für „Levelsprung“: Brett, Würfeln, Laufen, Boost, Glitch, Schild, Extrawurf und Ziel.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { devices, type Page } from 'playwright';
import type { Board, LevelsprungGame } from '../../src/games/levelsprung/game.js';
import { addSeat, broadcast, createRoom, dice, env, phone as newPhone, serverRoom, startGame } from './setup.js';

const phone = (options: Parameters<typeof newPhone>[0] = devices['iPhone 13']) => newPhone(options);
const status = (page: Page) => page.locator('#ls-status');
const action = (page: Page) => page.locator('#ls-action');
/** Level, auf dem die Figur gerade gezeigt wird. */
const levelOf = (page: Page, index: number) => page.locator('#ls-pieces .ls-piece').nth(index).getAttribute('data-level');

/** Legt das Brett fest, stellt die Figuren hin und zeigt es allen. */
async function arrange(page: Page, board: Partial<Board>, levels: [number, boolean?][] = []) {
  const room = await serverRoom(page);
  const g = room.game as LevelsprungGame;
  g.setBoard(board);
  levels.forEach(([level, shield], i) => g.place(g.seats[i].id, level, shield));
  broadcast(room);
  return g;
}

/** Würfelt und wartet, bis die Figur angekommen und der nächste Wurf möglich ist. */
async function roll(page: Page, value: number) {
  dice.push(value);
  await action(page).click();
  await page.locator(`#ls-die .ls-cube[aria-label="Würfel zeigt ${value}"]`).waitFor();
}

/** Zwei an einem Gerät – ohne Computer, also ohne fremde Würfe. */
async function duo(page: Page) {
  await createRoom(page, 'Anna', 'local', 'levelsprung');
  await addSeat(page, 'Ben');
  await startGame(page);
  await page.locator('#ls-pieces .ls-piece').nth(1).waitFor();
}

describe('Levelsprung im Browser', () => {
  test('Regal → Spielseite: drei Spielarten, die Regeln erklären Boost, Glitch, Schild und Blitz', async () => {
    const page = await phone();
    await page.goto(env.url);
    const box = page.locator('#shelf .box[data-game="levelsprung"]');
    assert.match(await box.textContent() ?? '', /Levelsprung.*2–6 Personen/s);
    await box.click();
    await page.locator('#modes .mode').first().waitFor();
    assert.deepEqual(await page.$$eval('#modes [data-mode]', (els) => els.map((el) => (el as HTMLElement).dataset.mode)), ['solo', 'local', 'online']);
    await createRoom(page, 'Anna', 'solo', 'levelsprung');
    // Einstellungen: Größe des Bretts und wie man ins Ziel kommt
    assert.deepEqual(await page.locator('#lobby-settings .setting-label').allTextContents(), ['Level', 'Ins Ziel']);
    await page.click('#lobby-settings [data-setting="level"][data-value="36"]');
    await page.locator('#lobby-settings [data-setting="level"][data-value="36"].on').waitFor();
    await startGame(page);
    await page.locator('.ls-svg').waitFor();
    assert.equal(await page.locator('.ls-cell').count(), 36);
    assert.equal(await page.locator('.ls-cell.goal').getAttribute('data-level'), '36');
    // Der Weg ist zu erkennen: an jedem Reihenende ein Pfeil nach oben, dazwischen Pfeile in Laufrichtung
    assert.equal(await page.locator('.ls-turn').count(), 5);
    assert.equal(await page.locator('.ls-way').count(), 30);
    // Auf dem Handy bekommt das Brett die ganze Breite
    const board = (await page.locator('.ls-svg').boundingBox())!;
    assert.ok(board.width >= 340, `Brett ${board.width}px breit`);
    await page.click('#open-rules');
    const rules = await page.textContent('#rules-dialog-body') ?? '';
    for (const word of ['Boost', 'Glitch', 'Schild', 'Blitz', 'Sechs']) assert.match(rules, new RegExp(word));
    assert.deepEqual(page.errors, []);
  });

  test('würfeln: die Figur läuft Schritt für Schritt, Boost trägt hinauf, Glitch wirft zurück', async () => {
    const page = await phone();
    await duo(page);
    await arrange(page, { boosts: [[3, 22]], glitches: [[14, 4]] }, [[0], [10]]);
    await page.waitForFunction(() => document.querySelectorAll('.ls-boost').length === 1);
    assert.equal(await page.locator('.ls-boost').count(), 1);
    assert.equal(await page.locator('.ls-glitch').count(), 1);
    assert.deepEqual([await levelOf(page, 0), await levelOf(page, 1)], ['0', '10']);
    assert.match(await status(page).textContent() ?? '', /Anna ist dran – würfle/);
    await roll(page, 3);
    // unterwegs ist der Knopf gesperrt; danach steht die Figur oben
    await page.waitForFunction(() => document.querySelector('#ls-pieces .ls-piece')?.getAttribute('data-level') === '22');
    assert.match(await status(page).textContent() ?? '', /Anna würfelt 3 – Boost auf Level 22!.*Ben ist dran/);
    await page.locator('#ls-action:not([disabled])').waitFor();
    assert.match(await page.locator('.ls-player').first().textContent() ?? '', /Level 22/);
    await roll(page, 4);
    await page.waitForFunction(() => document.querySelectorAll('#ls-pieces .ls-piece')[1]?.getAttribute('data-level') === '4');
    assert.match(await status(page).textContent() ?? '', /Ben würfelt 4 – Glitch! Zurück auf Level 4/);
    assert.deepEqual(page.errors, []);
  });

  test('Schild fängt den Glitch ab, Blitz und Sechs schenken einen weiteren Wurf', async () => {
    const page = await phone();
    await duo(page);
    await arrange(page, { shields: [2], glitches: [[5, 1]], extras: [7] }, [[0], [0]]);
    await roll(page, 2);
    await page.locator('.ls-player .ls-has').waitFor();
    assert.match(await status(page).textContent() ?? '', /Schild eingesammelt.*Ben ist dran/);
    await page.locator('#ls-action:not([disabled])').waitFor();
    await roll(page, 1);
    await page.locator('#ls-action:not([disabled])').waitFor();
    // Anna landet auf dem Glitch – der Schild hält
    await roll(page, 3);
    await page.waitForFunction(() => /Schild fängt den Glitch ab/.test(document.querySelector('#ls-status')?.textContent ?? ''));
    await page.locator('#ls-action:not([disabled])').waitFor();
    assert.equal(await levelOf(page, 0), '5');
    assert.equal(await page.locator('.ls-player .ls-has').count(), 0, 'verbraucht');
    // Ben: Sechs – noch einmal; dann aufs Blitz-Feld – Extrawurf
    await roll(page, 6);
    await page.waitForFunction(() => /Eine 6 – noch einmal!.*Ben ist dran/.test(document.querySelector('#ls-status')?.textContent ?? ''));
    await page.locator('#ls-action:not([disabled])').waitFor();
    assert.equal(await levelOf(page, 1), '7');
    assert.deepEqual(page.errors, []);
  });

  test('ins Ziel: wer das letzte Level erreicht, gewinnt – Siegerehrung mit Leveln', async () => {
    const page = await phone();
    await duo(page);
    await arrange(page, {}, [[61], [30]]);
    await roll(page, 5);
    await page.locator('#finish-dialog[open]').waitFor();
    assert.match(await page.textContent('#winner-line') ?? '', /Anna gewinnt!/);
    assert.match(await page.locator('#podium li').first().textContent() ?? '', /letztes Level geknackt/);
    assert.equal(await page.locator('#podium li b').first().getAttribute('data-total'), '64');
    assert.match(await status(page).textContent() ?? '', /knackt das letzte Level/);
    assert.deepEqual(page.errors, []);
  });

  test('gegen den Computer: er würfelt selbst; nichts ragt seitlich heraus (auch quer)', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'solo', 'levelsprung');
    await startGame(page);
    await arrange(page, { boosts: [[9, 24]] });
    await roll(page, 2);
    // Der Computer ist dran und zieht von selbst
    await page.waitForFunction(() => document.querySelectorAll('#ls-pieces .ls-piece')[1]?.getAttribute('data-level') !== '0', null, { timeout: 15000 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 0, `${overflow}px seitlicher Überlauf`);
    const wide = await phone(devices['iPhone 13 landscape']);
    await createRoom(wide, 'Anna', 'solo', 'levelsprung');
    await startGame(wide);
    await wide.locator('.ls-svg').waitFor();
    assert.ok(await wide.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'quer: kein seitlicher Überlauf');
    assert.deepEqual([...page.errors, ...wide.errors], []);
  });
});
