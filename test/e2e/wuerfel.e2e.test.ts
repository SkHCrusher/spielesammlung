// Browser-Tests der Oberfläche: echter Server (mit vorgegebenen Würfeln) + Chromium über Playwright.
// Start: npm run test:e2e   (braucht einen installierten Chromium: npx playwright install chromium)

import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { chromium, devices, type Browser, type BrowserContext, type Page } from 'playwright';
import { createGameServer } from '../../src/app.js';
import { scriptedDice } from '../helpers.js';

const dice = scriptedDice();
const server = createGameServer({ random: dice });
let url = '';
let browser: Browser;
const contexts: BrowserContext[] = [];

before(async () => {
  await new Promise<void>((resolve) => server.httpServer.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.httpServer.address() as AddressInfo).port}`;
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  server.io.close();
  await new Promise((resolve) => server.httpServer.close(resolve));
});

/** Neues „Handy“ mit eigener Geräte-ID; JS-Fehler lassen den Test scheitern. */
async function phone(options: Parameters<Browser['newContext']>[0] = devices['iPhone 13']) {
  const context = await browser.newContext(options);
  contexts.push(context);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as Page & { errors: string[] }).errors = errors;
  return page as Page & { errors: string[] };
}

async function createRoom(page: Page, name: string) {
  await page.goto(url);
  await page.fill('#name', name);
  await page.click('[data-create="wuerfel"]');
  await page.locator('#setup .seat', { hasText: name }).waitFor();
}

async function roll(page: Page, values: number[]) {
  dice.push(...values);
  await page.click('#roll');
  // Erst muss die Würfelanimation beginnen (= neuer Wurf ist da), dann abwarten, bis sie endet.
  await page.locator('#dice .die.rolling').first().waitFor({ state: 'attached' });
  await page.waitForFunction(() => !document.querySelector('#dice .die.rolling'));
}

const pipCounts = (page: Page) =>
  page.$$eval('#dice .die', (els) => els.map((el) => el.querySelectorAll('.pip').length));

async function scoreVia(page: Page, category: string) {
  await page.click(`#sheet [data-pick="${category}"]`);
  await page.click('#confirm-ok');
  await page.locator('#confirm-bar').waitFor({ state: 'hidden' });
}

describe('Würfelglück im Browser', () => {
  test('Startseite: Name ist Pflicht', async () => {
    const page = await phone();
    await page.goto(url);
    await page.fill('#name', '');
    await page.click('[data-create="wuerfel"]');
    await assert.doesNotReject(page.locator('#error', { hasText: 'Namen' }).waitFor());
    assert.equal(await page.isVisible('#home'), true);
  });

  test('Solo: würfeln, halten, Tipp wählen, bestätigen, Bogen und Bonus', async () => {
    const page = await phone();
    await createRoom(page, 'Anna');
    assert.match(await page.textContent('#setup-hint') ?? '', /allein/);
    await page.click('#start');
    await page.locator('#game').waitFor();
    assert.match(await page.textContent('#turn-banner') ?? '', /Anna ist dran/);
    assert.equal(await page.isDisabled('#dice .die >> nth=0'), true, 'vor dem Wurf nicht haltbar');

    // 1. Wurf: Würfel zeigen genau die Augen vom Server
    await roll(page, [6, 6, 1, 2, 3]);
    assert.deepEqual(await pipCounts(page), [6, 6, 1, 2, 3]);
    assert.match(await page.textContent('#rolls-left') ?? '', /2 Würfe/);

    // Halten per Antippen
    await page.click('#dice [data-die="0"]');
    await page.locator('#dice [data-die="0"].held').waitFor();
    await page.click('#dice [data-die="1"]');
    await page.locator('#dice [data-die="1"].held').waitFor();

    // 2. Wurf: gehaltene Würfel bleiben
    await roll(page, [6, 6, 6]);
    assert.deepEqual(await pipCounts(page), [6, 6, 6, 6, 6]);
    assert.match(await page.textContent('#rolls-left') ?? '', /1 Wurf/);

    // Mögliche Punkte im Bogen und Tipp (★) in der Schnellwahl
    assert.equal(await page.textContent('#sheet [data-pick="fuenferpasch"]'), '50');
    assert.equal(await page.textContent('#sheet [data-pick="sechser"]'), '30');
    assert.equal(await page.textContent('#sheet [data-pick="fullHouse"]'), '0');
    const tip = page.locator('#option-chips .opt.tip');
    assert.match(await tip.textContent() ?? '', /Fünferpasch\s*50/);

    // Auswahl → Bestätigungsleiste → eintragen
    await tip.click();
    assert.match(await page.textContent('#confirm-text') ?? '', /50 Punkte bei Fünferpasch/);
    await page.click('#confirm-cancel');
    assert.equal(await page.isHidden('#confirm-bar'), true, 'Abbrechen schließt die Leiste');
    await page.click('#sheet [data-pick="sechser"]');
    await page.click('#confirm-ok');
    await page.locator('#sheet td.val', { hasText: '30' }).waitFor();
    assert.match(await page.textContent('#toast') ?? '', /Anna: 30 bei Sechser/);

    // Bonus-Fortschritt: 30 von 63 → noch 33, 12 über dem Soll
    assert.match(await page.textContent('.bonus-row') ?? '', /noch\s*33/);
    assert.equal(await page.textContent('.pace'), '+12');
    assert.match(await page.textContent('#turn-banner') ?? '', /Runde 2 von 13/);

    // Streichen: 0 Punkte werden als Streichen bestätigt und mit „–“ eingetragen
    await roll(page, [1, 2, 3, 5, 6]);
    await page.click('#sheet [data-pick="fuenferpasch"]');
    assert.match(await page.textContent('#confirm-text') ?? '', /Fünferpasch streichen/);
    assert.equal(await page.textContent('#confirm-ok'), 'Streichen');
    await page.click('#confirm-ok');
    await page.locator('#sheet td.val.zero').waitFor();
    assert.deepEqual(page.errors, []);
  });

  test('Erklärung per Tipp auf den Feldnamen und Regeln-Dialog', async () => {
    const page = await phone();
    await createRoom(page, 'Lisa');
    await page.click('#start');
    await page.click('#sheet th[data-help="fullHouse"]');
    assert.match(await page.textContent('#toast') ?? '', /Full House: Drei gleiche und zwei gleiche/);
    await page.click('#sheet th[data-help="bonus"]');
    assert.match(await page.textContent('#toast') ?? '', /63 Punkte/);
    await page.click('#open-rules');
    assert.equal(await page.isVisible('#rules-dialog'), true);
    assert.equal(await page.locator('#rules-table dt').count(), 13);
  });

  test('zwei Geräte über den Link: live mitsehen, nur wer dran ist, darf würfeln', async () => {
    const anna = await phone();
    await createRoom(anna, 'Anna');
    await anna.fill('#seat-name', 'Oma');
    await anna.click('#add-seat button');
    await anna.locator('#setup .seat', { hasText: 'Oma' }).waitFor();

    const ben = await phone(devices['Pixel 7']);
    await ben.goto(anna.url());
    assert.equal(await ben.isVisible('#invite-panel'), true);
    await ben.fill('#name', 'Ben');
    await ben.click('#join-invite');
    await ben.locator('#setup .seat', { hasText: 'Ben' }).waitFor();
    await anna.locator('#setup .seat', { hasText: 'Ben' }).waitFor();
    assert.match(await anna.textContent('#seat-list') ?? '', /Handy von Ben/);
    assert.equal(await anna.locator('#setup .seat').count(), 3);

    await ben.click('#start');
    await anna.locator('#game').waitFor();
    assert.equal(await ben.isDisabled('#roll'), true, 'Ben ist nicht dran');
    assert.match(await ben.textContent('#table-hint') ?? '', /Anna ist am Zug/);

    await roll(anna, [2, 2, 3, 3, 3]);
    await ben.waitForFunction(() => document.querySelectorAll('#dice .pip').length === 13);
    assert.deepEqual(await pipCounts(ben), [2, 2, 3, 3, 3]);
    assert.equal(await ben.locator('#sheet [data-pick]:not([disabled])').count(), 0, 'Ben kann nichts eintragen');

    await scoreVia(anna, 'fullHouse');
    await ben.locator('#toast', { hasText: 'Anna: 25 bei Full House' }).waitFor();
    // Oma sitzt an Annas Handy → Anna darf weiter, mit Hinweis zum Weitergeben
    assert.match(await anna.textContent('#turn-banner') ?? '', /Oma ist dran.*Handy weitergeben/s);
    assert.equal(await anna.isEnabled('#roll'), true);
    await roll(anna, [1, 1, 1, 1, 2]);
    await scoreVia(anna, 'einser');

    // Jetzt Ben
    await ben.waitForFunction(() => !(document.getElementById('roll') as HTMLButtonElement).disabled);
    assert.equal(await anna.isDisabled('#roll'), true);
    assert.match(await anna.textContent('#players-strip') ?? '', /Anna\s*25.*Oma\s*4.*Ben\s*0/s);
    assert.deepEqual([...anna.errors, ...ben.errors], []);
  });

  test('Neu laden mitten im Zug: Zustand bleibt erhalten', async () => {
    const page = await phone();
    await createRoom(page, 'Rita');
    await page.click('#start');
    await roll(page, [4, 4, 4, 1, 2]);
    await page.click('#dice [data-die="2"]');
    await page.locator('#dice [data-die="2"].held').waitFor();
    await page.reload();
    await page.locator('#game:not([hidden])').waitFor();
    await page.locator('#dice [data-die="2"].held').waitFor();
    assert.deepEqual(await pipCounts(page), [4, 4, 4, 1, 2]);
    assert.match(await page.textContent('#rolls-left') ?? '', /2 Würfe/);
  });

  test('komplette Partie bis zur Siegerehrung, dann nochmal spielen', async () => {
    const page = await phone();
    await createRoom(page, 'Max');
    await page.click('#start');
    for (let round = 0; round < 13; round++) {
      await roll(page, [5, 5, 5, 5, 5]);
      await page.click('#sheet [data-pick] >> nth=0');
      await page.click('#confirm-ok');
      if (round < 12) await page.locator('#turn-banner', { hasText: `Runde ${round + 2} von 13` }).waitFor();
    }
    await page.locator('#finish-dialog[open]').waitFor();
    assert.match(await page.textContent('#podium') ?? '', /Max/);
    await page.click('#view-sheet');
    assert.match(await page.textContent('#turn-banner') ?? '', /Max gewinnt/);
    await page.click('#roll'); // „Nochmal spielen“
    await page.locator('#setup:not([hidden])').waitFor();
    assert.equal(await page.locator('#setup .seat').count(), 1);
    assert.deepEqual(page.errors, []);
  });

  test('kleines Handy mit 6 Personen: nichts läuft seitlich über', async () => {
    const page = await phone({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true });
    await createRoom(page, 'Maximilian');
    for (const name of ['Ben', 'Charlotte', 'Dieter', 'Eva', 'Friedrich']) {
      await page.fill('#seat-name', name);
      await page.click('#add-seat button');
      await page.locator('#setup .seat', { hasText: name }).waitFor();
    }
    assert.equal(await page.isHidden('#add-seat'), true, 'bei 6 Personen ist Schluss');
    await page.click('#start');
    await page.locator('#game').waitFor();
    await roll(page, [3, 3, 3, 1, 2]);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 0, `seitlicher Überlauf von ${overflow}px`);
    assert.equal(await page.locator('#sheet thead th').count(), 7);
  });

  test('Namen werden nicht als HTML ausgeführt', async () => {
    const page = await phone();
    await createRoom(page, '<img src=x>');
    assert.equal(await page.locator('#seat-list img').count(), 0);
    await page.click('#start');
    await page.locator('#game').waitFor();
    assert.equal(await page.locator('#turn-banner img, #sheet img, #players-strip img').count(), 0);
    assert.match(await page.textContent('#turn-banner') ?? '', /<img src=x> ist dran/);
  });
});
