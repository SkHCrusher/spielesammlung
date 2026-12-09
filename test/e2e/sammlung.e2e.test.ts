// Browser-Tests für den gemeinsamen Rahmen: Hinweis auf eine neue Version.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { devices, type Page } from 'playwright';
import { env, phone } from './setup.js';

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
