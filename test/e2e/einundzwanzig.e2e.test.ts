// Browser-Tests für „Einundzwanzig“: Lobby-Einstellungen, Setzen, Ziehen, Teilen, Geber, Ergebnis.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { devices, type Page } from 'playwright';
import type { EinundzwanzigGame } from '../../src/games/einundzwanzig/game.js';
import { addSeat, createRoom, env, phone as newPhone, serverRoom, startGame } from './setup.js';

const phone = (options: Parameters<typeof newPhone>[0] = devices['iPhone 13']) => newPhone(options);

/** Legt Karten oben auf den Schlitten (Reihenfolge wie beim Austeilen). */
async function stack(page: Page, cards: string[]) {
  ((await serverRoom(page)).game as EinundzwanzigGame).stackShoe(cards);
}

const spot = (page: Page, name: string) => page.locator('.ez-spot', { hasText: name });

async function noHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `${overflow}px seitlicher Überlauf`);
}

describe('Einundzwanzig im Browser', () => {
  test('Regal → Spielseite → Lobby mit Spieldauer; gegen den Computer ohne Mitspieler', async () => {
    const page = await phone();
    await page.goto(env.url);
    await page.click('#shelf .box[data-game="einundzwanzig"]');
    await page.locator('#game-page:not([hidden])').waitFor();
    assert.match(await page.textContent('#game-title') ?? '', /Einundzwanzig/);
    assert.match(await page.textContent('#modes') ?? '', /gegen den Kartengeber/);
    await page.click('#modes [data-mode="solo"]');
    await page.fill('#name-input', 'Anna');
    await page.press('#name-input', 'Enter');
    await page.locator('#lobby:not([hidden])').waitFor();
    assert.equal(await page.locator('#seat-list .seat').count(), 1, 'kein Computer-Mitspieler');
    assert.match(await page.textContent('#lobby-hint') ?? '', /gegen den Geber/);
    // Spieldauer: 10 Runden vorausgewählt, umstellbar
    assert.equal(await page.textContent('#lobby-settings .on'), '10 Runden');
    await page.click('[data-setting="rounds"][data-value="0"]');
    await page.locator('#lobby-settings .on', { hasText: 'Offen' }).waitFor();
    await startGame(page);
    await page.locator('.ez-betbar').waitFor();
    assert.match(await page.textContent('#ez-foot') ?? '', /Spieldauer offen/);
    assert.deepEqual(page.errors, []);
  });

  test('setzen, Karte nehmen, überkaufen; Geber deckt auf; Ergebnis und nächste Runde', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'local', 'einundzwanzig');
    await startGame(page);
    await page.locator('.ez-betbar').waitFor();
    // Einsatz: löschen, 25 + 25 + 10 = 60
    await page.click('[data-clear]');
    assert.equal(await page.locator('[data-bet]').isDisabled(), true, 'unter dem Mindesteinsatz');
    for (const chip of ['25', '25', '10']) await page.click(`[data-add="${chip}"]`);
    assert.equal(await page.textContent('#ez-draft'), '60');
    await stack(page, ['10♠', '7♥', '6♦', 'K♣', '9♠']); // Anna 16, Geber 7 + verdeckt
    await page.click('[data-bet]');
    await page.locator('.ez-actions').waitFor();
    assert.equal(await page.locator('#ez-dealer-cards .ez-card.back').count(), 1, 'Geberkarte verdeckt');
    assert.match(await spot(page, 'Anna').textContent() ?? '', /16/);
    assert.match(await page.textContent('.ez-action.tip') ?? '', /Karte/, '★ Tipp: Karte nehmen');
    assert.equal(await page.isDisabled('[data-move="split"]'), true);
    await page.click('[data-move="hit"]');
    await spot(page, 'Anna').locator('.ez-value.bust').waitFor();
    // Geber deckt auf, Runde wird abgerechnet, es geht mit Runde 2 weiter
    await spot(page, 'Anna').locator('.ez-result.lose').waitFor();
    assert.equal(await page.locator('#ez-dealer-cards .ez-card.back').count(), 0);
    assert.match(await spot(page, 'Anna').locator('.ez-chips').textContent() ?? '', /940/);
    await page.locator('.ez-banner', { hasText: 'Runde 2' }).waitFor();
    assert.equal(await page.textContent('#ez-draft'), '60', 'Einsatz wie zuletzt vorgeschlagen');
    assert.deepEqual(page.errors, []);
  });

  test('Teilen und Verdoppeln mit zwei Händen, Gewinn bei überkauftem Geber', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'local', 'einundzwanzig');
    await startGame(page);
    await page.locator('.ez-betbar').waitFor();
    await page.click('[data-clear]');
    await page.click('[data-add="100"]');
    // Anna 8+8, Geber 6 + 10; nach dem Teilen 3 und 10, Verdoppeln bringt K, Geber zieht 9
    await stack(page, ['8♠', '6♥', '8♦', '10♣', '3♠', '10♦', 'K♥', '9♣']);
    await page.click('[data-bet]');
    await page.locator('.ez-action.tip', { hasText: 'Teilen' }).waitFor();
    await page.click('[data-move="split"]');
    await page.locator('.ez-spot .ez-hand >> nth=1').waitFor();
    assert.match(await page.textContent('.ez-banner') ?? '', /Hand 1 von 2/);
    await page.click('[data-move="double"]');
    await page.locator('.ez-banner', { hasText: 'Hand 2 von 2' }).waitFor();
    await page.click('[data-move="stand"]');
    await page.locator('.ez-result.win >> nth=1').waitFor();
    assert.match(await page.textContent('#ez-dealer-value') ?? '', /überkauft/);
    assert.match(await spot(page, 'Anna').locator('.ez-chips').textContent() ?? '', /1300/);
    assert.deepEqual(page.errors, []);
  });

  test('Blackjack wird gefeiert und zahlt 3:2', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'local', 'einundzwanzig');
    await startGame(page);
    await page.locator('.ez-betbar').waitFor();
    await page.click('[data-clear]');
    await page.click('[data-add="100"]');
    await stack(page, ['A♠', '9♥', 'K♦', '8♣']);
    await page.click('[data-bet]');
    await page.locator('.toast', { hasText: 'Blackjack für Anna' }).waitFor();
    await spot(page, 'Anna').locator('.ez-result.blackjack').waitFor();
    assert.match(await spot(page, 'Anna').locator('.ez-chips').textContent() ?? '', /1150/);
    assert.deepEqual(page.errors, []);
  });

  test('online: alle setzen gleichzeitig, nur wer dran ist, sieht die Knöpfe; Spielleitung beendet', async () => {
    const anna = await phone();
    await createRoom(anna, 'Anna', 'online', 'einundzwanzig');
    await anna.click('[data-setting="rounds"][data-value="0"]');
    const ben = await phone(devices['Pixel 7']);
    await ben.goto(anna.url());
    await ben.fill('#invite-name', 'Ben');
    await ben.press('#invite-name', 'Enter');
    await anna.locator('#seat-list .seat', { hasText: 'Ben' }).waitFor();
    assert.equal(await ben.locator('#lobby-settings button:not([disabled])').count(), 0, 'nur die Spielleitung stellt ein');
    await anna.click('#start');

    // Ben setzt zuerst – Anna sieht das sofort
    await ben.locator('.ez-betbar', { hasText: 'Ben' }).waitFor();
    await ben.click('[data-bet]');
    await anna.locator('.ez-spot', { hasText: 'Ben' }).locator('.ez-tag.set').waitFor();
    assert.match(await ben.textContent('#ez-controls') ?? '', /Warte auf Anna/);
    await stack(anna, ['10♠', '10♥', '9♦', '7♣', '9♥', '8♠']); // Anna 17, Ben 19, Geber 9+8
    await anna.click('[data-bet]');

    await anna.locator('.ez-actions').waitFor();
    assert.equal(await ben.locator('.ez-actions').count(), 0);
    assert.match(await ben.textContent('#ez-controls') ?? '', /Anna ist am Zug/);
    await anna.click('[data-move="stand"]');
    await ben.locator('.ez-actions').waitFor();
    await ben.click('[data-move="stand"]');
    await anna.locator('.ez-banner', { hasText: 'Runde 2' }).waitFor();
    // Geber 17: Anna unentschieden, Ben gewinnt
    await anna.locator('.ez-spot', { hasText: 'Ben' }).locator('.ez-result.win').waitFor();

    assert.equal(await ben.locator('[data-end]').count(), 0, 'nur die Spielleitung beendet');
    anna.once('dialog', (d) => d.accept());
    await anna.click('[data-end]');
    await ben.locator('#finish-dialog[open]').waitFor();
    assert.match(await ben.textContent('#winner-line') ?? '', /Ben gewinnt/);
    assert.match(await ben.textContent('#podium') ?? '', /\+50 seit Start/);
    assert.deepEqual([...anna.errors, ...ben.errors], []);
  });

  for (const name of ['iPhone SE', 'iPhone 17 Pro landscape'] as const) {
    test(`Layout ${name}: kein Überlauf, Knöpfe groß genug und sichtbar`, async () => {
      const page = await phone(devices[name]);
      await createRoom(page, 'Maximilian', 'local', 'einundzwanzig');
      for (const n of ['Bea', 'Carla']) await addSeat(page, n);
      await page.click('#add-bot');
      await page.locator('#seat-list .seat', { hasText: 'Computer' }).waitFor();
      await noHorizontalOverflow(page);
      await startGame(page);
      await page.locator('.ez-betbar').waitFor();
      await noHorizontalOverflow(page);
      for (const chip of await page.locator('.ez-chip').all()) {
        const box = (await chip.boundingBox())!;
        assert.ok(box.width >= 44 && box.height >= 44, `Chip ${Math.round(box.width)}px`);
      }
      await stack(page, ['8♠', '8♥', '8♦', '9♣', '6♠', '6♥', '6♦', '10♣', '10♠']);
      for (let i = 0; i < 3; i++) {
        await page.locator('.ez-betbar').waitFor();
        await page.click('[data-bet]');
      }
      await page.locator('.ez-actions').waitFor();
      await noHorizontalOverflow(page);
      const view = page.viewportSize()!;
      for (const button of await page.locator('.ez-action').all()) {
        const box = (await button.boundingBox())!;
        assert.ok(box.height >= 44, 'Aktionsknopf hoch genug');
        assert.ok(box.y + box.height <= view.height && box.y >= 0, 'Aktionsknöpfe sichtbar');
      }
      // Wer dran ist, ist im Blick
      const active = (await page.locator('.ez-spot.active').boundingBox())!;
      assert.ok(active.y < view.height, 'aktiver Platz sichtbar');
      assert.deepEqual(page.errors, []);
    });
  }
});
