// Browser-Tests für den gemeinsamen Rahmen: Hinweis auf eine neue Version.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { devices, type Page } from 'playwright';
import { createRoom, dice, env, phone } from './setup.js';

/** Der Server meldet ab jetzt eine andere Version; die Seite fragt nach, sobald sie wieder sichtbar wird. */
async function deploy(page: Page, build: string) {
  await page.unroute('**/api/version');
  await page.route('**/api/version', (route) => route.fulfill({ json: { build } }));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
}

describe('Neue Version', () => {
  test('Hinweis mit „Aktualisieren“, lässt sich wegklicken und lädt auf Knopfdruck neu', async () => {
    const page = await phone(devices['iPhone 13']);
    await page.goto(env.url);
    await page.locator('#shelf .box').first().waitFor();
    const bar = page.locator('#update-bar');
    assert.equal(await bar.isVisible(), false);
    // Die Seite kennt ihre Version erst nach der Begrüßung des Servers
    await page.waitForFunction(() => (window as unknown as { Sammlung: { clientId?: string } }).Sammlung.clientId);

    await deploy(page, 'neu-1');
    await bar.waitFor();
    assert.match(await bar.textContent() ?? '', /Neue Version/);
    const box = await bar.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= 390, JSON.stringify(box));

    // Wegklicken: Dieselbe Version meldet sich nicht noch einmal …
    await page.click('#update-later');
    assert.equal(await bar.isVisible(), false);
    await deploy(page, 'neu-1');
    await page.waitForTimeout(150);
    assert.equal(await bar.isVisible(), false);
    // … eine noch neuere schon
    await deploy(page, 'neu-2');
    await bar.waitFor();

    // Aktualisieren lädt die Seite neu; danach passt die Version wieder
    await page.unroute('**/api/version');
    await Promise.all([page.waitForEvent('load'), page.click('#update-now')]);
    await page.locator('#shelf .box').first().waitFor();
    assert.equal(await page.locator('#update-bar').isVisible(), false);
    assert.deepEqual(page.errors, []);
  });
});

describe('Jemand ist nicht da', () => {
  /** Die Seite merkt sich ihre Verbindung, damit der Test sie trennen und wieder aufbauen kann. */
  async function hookSocket(page: Page) {
    await page.addInitScript(() => {
      type Io = (...args: unknown[]) => unknown;
      let real: Io | undefined;
      Object.defineProperty(window, 'io', {
        configurable: true,
        set(value: Io) { real = value; },
        get() { return real && ((...args: unknown[]) => ((window as unknown as { testSocket: unknown }).testSocket = real!(...args))); },
      });
    });
  }
  const socket = (page: Page, action: 'disconnect' | 'connect') =>
    page.evaluate((a) => (window as unknown as { testSocket: Record<string, () => void> }).testSocket[a](), action);

  test('wer dran ist, ist weg: die anderen warten und können nicht für ihn spielen; kommt er zurück, geht es weiter', async () => {
    const anna = await phone(devices['iPhone 13']);
    await hookSocket(anna);
    await createRoom(anna, 'Anna', 'online', 'wuerfel');
    const ben = await phone(devices['iPhone 13']);
    await ben.goto(anna.url());
    await ben.fill('#invite-name', 'Ben');
    await ben.press('#invite-name', 'Enter');
    await anna.locator('#seat-list .seat', { hasText: 'Ben' }).waitFor();
    await anna.click('#start');
    await ben.locator('#roll').waitFor();
    assert.equal(await ben.locator('#away-veil').isVisible(), false);

    // Anna ist dran und verliert die Verbindung
    await socket(anna, 'disconnect');
    await ben.locator('#away-veil').waitFor();
    assert.equal(await ben.textContent('#away-title'), 'Anna ist gerade nicht da');
    assert.match(await ben.textContent('#away-text') ?? '', /sobald Anna zurück ist/);
    assert.equal(await ben.locator('#roll').isDisabled(), true, 'Ben würfelt nicht für Anna');
    const box = (await ben.locator('.away-card').boundingBox())!;
    assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.y >= 0, JSON.stringify(box));
    // Die Kopfzeile bleibt erreichbar (Regeln, Verlassen)
    await ben.click('#open-rules');
    await ben.locator('#rules-dialog[open]').waitFor();
    await ben.keyboard.press('Escape');

    // Anna kommt zurück: der Wartebildschirm verschwindet, sie spielt selbst weiter
    await socket(anna, 'connect');
    await ben.locator('#away-veil').waitFor({ state: 'hidden' });
    dice.push(1, 2, 3, 4, 5);
    await anna.click('#roll');
    await ben.waitForFunction(() => document.querySelectorAll('#dice .die .pip').length === 15);
    assert.deepEqual([...anna.errors, ...ben.errors], []);
  });

  test('„Partie beenden“ fragt nach und beendet dann für alle – auch ohne Spielleitung zu sein', async () => {
    const anna = await phone(devices['iPhone 13']);
    await hookSocket(anna);
    await createRoom(anna, 'Anna', 'online', 'wuerfel');
    const ben = await phone(devices['iPhone 13']);
    await ben.goto(anna.url());
    await ben.fill('#invite-name', 'Ben');
    await ben.press('#invite-name', 'Enter');
    await anna.locator('#seat-list .seat', { hasText: 'Ben' }).waitFor();
    await anna.click('#start');
    await ben.locator('#roll').waitFor();
    await socket(anna, 'disconnect');
    await ben.locator('#away-veil').waitFor();
    await ben.click('#away-end');
    assert.equal(await ben.textContent('#away-end'), 'Wirklich für alle beenden?');
    await ben.click('#away-end');
    await ben.locator('#finish-dialog[open]').waitFor();
    assert.equal(await ben.locator('#away-veil').isVisible(), false);
    assert.deepEqual(ben.errors, []);
  });
});

describe('Beitreten per Code', () => {
  test('beide haben einen Raum eröffnet: aus der Lobby direkt in den Raum der anderen', async () => {
    const anna = await phone(devices['iPhone 13']);
    await createRoom(anna, 'Anna', 'online', 'flickenland');
    const code = await anna.textContent('#invite-code-big');
    // Ben geht ebenfalls über das Spiel und „Mit Freunden spielen“ – und hat nun einen eigenen Raum
    const ben = await phone(devices['iPhone 13']);
    await createRoom(ben, 'Ben', 'online', 'flickenland');
    const own = await ben.textContent('#invite-code-big');
    assert.notEqual(own, code);
    await ben.locator('#switch-form').waitFor();
    if (process.env.SHOT) await ben.screenshot({ path: `${process.env.SHOT}/lobby.png`, fullPage: true });
    // Der eigene Code hilft nicht weiter
    await ben.fill('#switch-code', own!);
    await ben.press('#switch-code', 'Enter');
    await ben.locator('.toast', { hasText: 'eigener Raum' }).waitFor();
    await ben.fill('#switch-code', code!.toLowerCase());
    await ben.press('#switch-code', 'Enter');
    // Ohne erneute Namensfrage sitzt Ben bei Anna; sein leerer Raum ist weg
    await ben.locator('#invite-code-big', { hasText: code! }).waitFor();
    await anna.locator('#seat-list .seat', { hasText: 'Ben' }).waitFor();
    assert.equal(await ben.locator('#seat-list .seat').count(), 2);
    // Sobald jemand anderes im Raum ist, verschwindet das Angebot bei beiden
    assert.equal(await anna.locator('#switch-form').isVisible(), false);
    assert.equal(await ben.locator('#switch-form').isVisible(), false);
    // Beim Wechsel baut Ben die Verbindung neu auf – WebKit meldet die abgebrochene alte als Konsolenfehler
    assert.deepEqual(anna.errors, []);
  });

  test('auf der Spielseite steht das Beitreten direkt bei den Spielarten', async () => {
    const anna = await phone(devices['iPhone 13']);
    await createRoom(anna, 'Anna', 'online', 'flickenland');
    const code = await anna.textContent('#invite-code-big');
    const ben = await phone(devices['iPhone 13']);
    await ben.goto(`${env.url}/flickenland`);
    await ben.locator('#game-code-form').waitFor();
    if (process.env.SHOT) await ben.screenshot({ path: `${process.env.SHOT}/spiel.png`, fullPage: true });
    await ben.fill('#game-code', code!);
    await ben.press('#game-code', 'Enter');
    await ben.fill('#name-input', 'Ben');
    await ben.press('#name-input', 'Enter');
    await anna.locator('#seat-list .seat', { hasText: 'Ben' }).waitFor();
    // Auf der Startseite steht das Code-Feld über den Spielen
    const home = await phone(devices['iPhone 13']);
    await home.goto(env.url);
    await home.locator('#shelf .box').first().waitFor();
    const form = (await home.locator('#code-form').boundingBox())!;
    const shelf = (await home.locator('#shelf').boundingBox())!;
    assert.ok(form.y + form.height <= shelf.y, 'Code-Feld über den Spielen');
    if (process.env.SHOT) await home.screenshot({ path: `${process.env.SHOT}/start.png` });
  });
});
