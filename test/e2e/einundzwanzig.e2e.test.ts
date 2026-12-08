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
    assert.match(await page.textContent('#modes [data-mode="alone"]') ?? '', /Alleine spielen/);
    assert.match(await page.textContent('#modes [data-mode="solo"]') ?? '', /Mit Computer-Mitspielern/);
    await page.click('#modes [data-mode="alone"]');
    await page.fill('#name-input', 'Anna');
    await page.press('#name-input', 'Enter');
    await page.locator('#lobby:not([hidden])').waitFor();
    assert.equal(await page.textContent('#lobby-title'), 'Alleine spielen');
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
    // Einsatz: löschen, 2 + 2 + 1 = 5 €
    await page.click('[data-clear]');
    assert.equal(await page.locator('[data-bet]').isDisabled(), true, 'unter dem Mindesteinsatz');
    for (const chip of ['2', '2', '1']) await page.click(`[data-add="${chip}"]`);
    assert.equal(await page.textContent('#ez-draft'), '5 €');
    // Der Einsatz liegt als Chipstapel im Setzfeld am Platz (5 € = ein Fünfer), das Guthaben steht in der Leiste
    const betspot = spot(page, 'Anna').locator('.ez-betspot');
    assert.equal(await betspot.locator('.ez-betspot-amount').textContent(), '5 €');
    assert.deepEqual(await betspot.locator('.ez-mini').evaluateAll((els) => els.map((el) => el.className.split(' ')[1])), ['c5']);
    await page.click('[data-add="10"]');
    assert.deepEqual(await betspot.locator('.ez-mini').evaluateAll((els) => els.map((el) => el.className.split(' ')[1])), ['c5', 'c10'], 'größter Chip obenauf');
    await page.click('[data-clear]');
    for (const chip of ['2', '2', '1']) await page.click(`[data-add="${chip}"]`);
    assert.match(await page.textContent('.ez-betbar .ez-purse') ?? '', /75 €/);
    await stack(page, ['10♠', '7♥', '6♦', 'K♣', '9♠']); // Anna 16, Geber 7 + verdeckt
    await page.click('[data-bet]');
    await page.locator('.ez-actions').waitFor();
    assert.equal(await page.locator('#ez-dealer-cards .ez-card.back').count(), 1, 'Geberkarte verdeckt');
    assert.match(await spot(page, 'Anna').textContent() ?? '', /16/);
    assert.match(await page.textContent('.ez-action.tip') ?? '', /Karte/, '★ Tipp: Karte nehmen');
    assert.match(await page.textContent('.ez-turn-head') ?? '', /Anna\s*70 €\s*im Spiel 5 €/);
    assert.equal(await spot(page, 'Anna').locator('.ez-hand-meta .ez-mini').count(), 1, 'Einsatz-Chip neben den Karten');
    assert.equal(await page.isDisabled('[data-move="split"]'), true);
    await page.click('[data-move="hit"]');
    await spot(page, 'Anna').locator('.ez-value.bust').waitFor();
    // Geber deckt auf, Runde wird abgerechnet, es geht mit Runde 2 weiter
    await spot(page, 'Anna').locator('.ez-result.lose').waitFor();
    assert.equal(await page.locator('#ez-dealer-cards .ez-card.back').count(), 0);
    assert.match(await spot(page, 'Anna').locator('.ez-chips').textContent() ?? '', /70 €/);
    await page.locator('.ez-banner', { hasText: 'Runde 2' }).waitFor();
    assert.equal(await page.textContent('#ez-draft'), '5 €', 'Einsatz wie zuletzt vorgeschlagen');
    // „Verbinde …“ liegt über allem – auch über der Bedienleiste
    await page.evaluate(() => document.body.classList.add('syncing'));
    const hit = await page.evaluate(() => {
      const box = document.querySelector('#ez-controls')!.getBoundingClientRect();
      return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.className;
    });
    assert.equal(hit, 'sync-veil');
    assert.deepEqual(page.errors, []);
  });

  test('Teilen und Verdoppeln mit zwei Händen, Gewinn bei überkauftem Geber', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'local', 'einundzwanzig');
    await startGame(page);
    await page.locator('.ez-betbar').waitFor();
    await page.click('[data-clear]');
    await page.click('[data-add="10"]');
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
    assert.match(await spot(page, 'Anna').locator('.ez-chips').textContent() ?? '', /105 €/);
    assert.deepEqual(page.errors, []);
  });

  test('Blackjack wird gefeiert und zahlt 3:2 – bei 3 € also 4,50 €', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'local', 'einundzwanzig');
    await startGame(page);
    await page.locator('.ez-betbar').waitFor();
    await page.click('[data-clear]');
    await page.click('[data-add="2"]');
    await page.click('[data-add="1"]');
    await stack(page, ['A♠', '9♥', 'K♦', '8♣']);
    await page.click('[data-bet]');
    await page.locator('.toast', { hasText: 'Blackjack für Anna' }).waitFor();
    await spot(page, 'Anna').locator('.ez-result.blackjack').waitFor();
    assert.match(await spot(page, 'Anna').locator('.ez-chips').textContent() ?? '', /79,50 €/);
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
    await ben.locator('#ez-controls', { hasText: 'Warte auf Anna' }).waitFor();
    await stack(anna, ['10♠', '10♥', '9♦', '7♣', '9♥', '8♠']); // Anna 17, Ben 19, Geber 9+8
    await anna.click('[data-bet]');

    await anna.locator('.ez-actions').waitFor();
    assert.equal(await ben.locator('.ez-actions').count(), 0);
    await ben.locator('#ez-controls', { hasText: 'Anna ist am Zug' }).waitFor();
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
    assert.match(await ben.textContent('#podium') ?? '', /\+5 € seit Start/);
    assert.deepEqual([...anna.errors, ...ben.errors], []);
  });

  for (const name of ['iPhone SE', 'iPhone SE landscape', 'iPhone 17 Pro landscape'] as const) {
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
      // In einem einzigen Schritt im Browser messen – $$eval sucht und misst getrennt, und ein
      // Computer-Einsatz kann die Leiste genau dazwischen neu zeichnen
      const chips = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.ez-chip')].map((el) => [el.offsetWidth, el.offsetHeight]));
      assert.equal(chips.length, 5);
      for (const [w, h] of chips) assert.ok(w >= 44 && h >= 44, `Chip ${w}px`);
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
      if (name.endsWith('landscape')) {
        // Quer: alles auf einen Blick – die Seite scrollt nicht, Geber/Ansage/Fußzeile überlappen nicht
        const scroll = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
        assert.ok(scroll <= 0, `${scroll}px senkrechter Überlauf`);
        const boxes = [];
        for (const part of ['.ez-dealer', '.ez-banner', '#ez-foot', '#ez-controls']) {
          const box = (await page.locator(part).boundingBox())!;
          assert.ok(box.y >= 0 && box.y + box.height <= view.height, `${part} sichtbar`);
          boxes.push(box);
        }
        for (let i = 1; i < 3; i++) assert.ok(boxes[i - 1].y + boxes[i - 1].height <= boxes[i].y + 1, 'linke Spalte überlappt nicht');
      }
      assert.deepEqual(page.errors, []);
    });
  }
});
