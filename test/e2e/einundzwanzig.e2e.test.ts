// Browser-Tests für „Einundzwanzig“: Lobby-Einstellungen, Setzen, Ziehen, Teilen, Geber, Ergebnis.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { devices, type Page } from 'playwright';
import type { EinundzwanzigGame } from '../../src/games/einundzwanzig/game.js';
import { addSeat, createRoom, dropRoom, env, phone as newPhone, saves, serverRoom, startGame } from './setup.js';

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
    // Geber deckt auf, Runde wird abgerechnet – das Ergebnis bleibt liegen, bis „Nächste Runde“ kommt
    await spot(page, 'Anna').locator('.ez-result.lose').waitFor();
    assert.equal(await page.locator('#ez-dealer-cards .ez-card.back').count(), 0);
    assert.match(await spot(page, 'Anna').locator('.ez-chips').textContent() ?? '', /70 €/);
    await page.locator('.ez-banner', { hasText: 'Runde 1 von 10 ist vorbei' }).waitFor();
    assert.match(await page.textContent('.ez-banner') ?? '', /Geber hat 17/);
    assert.match(await page.textContent('.ez-round-result') ?? '', /Du verlierst 5 €/);
    assert.equal(await page.locator('.ez-betbar').count(), 0, 'noch kein neues Setzen');
    await page.click('[data-next]');
    await page.locator('.ez-banner', { hasText: 'Runde 2' }).waitFor();
    assert.equal(await page.textContent('#ez-draft'), '5 €', 'Einsatz wie zuletzt vorgeschlagen');
    assert.equal(await page.locator('.ez-hand').count(), 0, 'Tisch abgeräumt');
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
    // Geber 17: Anna unentschieden, Ben gewinnt – alle sehen das Ergebnis, bis jemand weitermacht
    await anna.locator('.ez-spot', { hasText: 'Ben' }).locator('.ez-result.win').waitFor();
    assert.match(await anna.textContent('.ez-round-result') ?? '', /Unentschieden/);
    await ben.locator('.ez-round-result', { hasText: 'Du gewinnst 5 €' }).waitFor();
    await ben.click('[data-next]');
    await anna.locator('.ez-banner', { hasText: 'Runde 2' }).waitFor();
    await anna.locator('.ez-betbar').waitFor();

    assert.equal(await ben.locator('[data-end]').count(), 0, 'nur die Spielleitung beendet');
    anna.once('dialog', (d) => d.accept());
    await anna.click('[data-end]');
    await ben.locator('#finish-dialog[open]').waitFor();
    assert.match(await ben.textContent('#winner-line') ?? '', /Ben gewinnt/);
    assert.match(await ben.textContent('#podium') ?? '', /\+5 € seit Start/);
    assert.deepEqual([...anna.errors, ...ben.errors], []);
  });

  test('kleines Handy, zu zweit: im Ergebnis sind beide Hände ohne Scrollen über der Leiste zu sehen', async () => {
    const small = { ...devices['iPhone 13'], viewport: { width: 390, height: 580 } };
    const anna = await phone(small);
    await createRoom(anna, 'Anna', 'online', 'einundzwanzig');
    const ben = await phone(small);
    await ben.goto(anna.url());
    await ben.fill('#invite-name', 'Ben');
    await ben.press('#invite-name', 'Enter');
    await anna.locator('#seat-list .seat', { hasText: 'Ben' }).waitFor();
    await anna.click('#start');
    await ben.locator('.ez-betbar', { hasText: 'Ben' }).waitFor();
    await ben.click('[data-bet]');
    await anna.locator('.ez-spot', { hasText: 'Ben' }).locator('.ez-tag.set').waitFor();
    // Anna 4+10, dann Ass und 9 → 24; Ben 3+6+9 = 18; Geber 8+4+2+6 = 20 – überall viele Karten
    await stack(anna, ['4♥', '3♦', '8♥', '10♦', '6♠', '4♠', 'A♠', '9♠', '9♦', '2♣', '6♣']);
    await anna.click('[data-bet]');
    await anna.locator('.ez-actions').waitFor();
    await anna.click('[data-move="hit"]');
    await anna.locator('.ez-spot', { hasText: 'Anna' }).locator('.ez-card').nth(2).waitFor();
    await anna.click('[data-move="hit"]');
    await ben.locator('.ez-actions').waitFor();
    await ben.click('[data-move="hit"]');
    await ben.locator('.ez-spot', { hasText: 'Ben' }).locator('.ez-card').nth(2).waitFor();
    await ben.click('[data-move="stand"]');
    for (const page of [anna, ben]) {
      await page.locator('.ez-resultbar').waitFor();
      await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity));
      const bar = (await page.locator('#ez-controls').boundingBox())!;
      assert.ok(bar.y + bar.height <= 580, 'Leiste im Bild');
      for (const name of ['Anna', 'Ben']) {
        const box = (await spot(page, name).boundingBox())!;
        assert.ok(box.y >= 0 && box.y + box.height <= bar.y + 1, `${name} verdeckt: ${JSON.stringify([box, bar])}`);
        assert.equal(await spot(page, name).locator('.ez-card').count(), name === 'Anna' ? 4 : 3);
      }
      await noHorizontalOverflow(page);
    }
    if (process.env.SHOT) await anna.screenshot({ path: `${process.env.SHOT}/ez.png` });
    assert.deepEqual([...anna.errors, ...ben.errors], []);
  });

  test('Aufgeben und Versicherung: halber Einsatz zurück; Geber zeigt ein Ass → versichern oder nicht', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'alone', 'einundzwanzig');
    await startGame(page);
    await page.locator('.ez-betbar').waitFor();
    await stack(page, ['10♠', '10♥', '6♦', '7♣']); // Anna 16 gegen 10
    await page.click('[data-bet]');
    await page.locator('.ez-actions').waitFor();
    assert.deepEqual((await page.locator('.ez-action').allTextContents()).map((t) => t.replace('★', '').trim()), ['Karte', 'Halten', 'Verdoppeln', 'Teilen', 'Aufgeben']);
    await page.click('[data-move="surrender"]');
    await spot(page, 'Anna').locator('.ez-result.surrender', { hasText: 'Aufgegeben −2,50 €' }).waitFor();
    await page.locator('.ez-round-result', { hasText: 'Du verlierst 2,50 €' }).waitFor();
    assert.match(await spot(page, 'Anna').locator('.ez-chips').textContent() ?? '', /72,50 €/);

    // Nächste Runde: Geber zeigt ein Ass und hat Blackjack – die Versicherung gleicht den Verlust aus
    await stack(page, ['10♠', 'A♥', '9♦', 'K♣']);
    await page.click('[data-next]:not([disabled])');
    await page.locator('.ez-betbar').waitFor();
    await page.click('[data-bet]');
    await page.locator('.ez-insbar').waitFor();
    assert.match(await page.textContent('.ez-banner') ?? '', /Geber zeigt ein Ass/);
    assert.match(await page.textContent('.ez-insbar') ?? '', /kostet 2,50 €/);
    assert.equal(await page.locator('.ez-actions').count(), 0);
    assert.equal(await page.locator('#ez-dealer-cards .ez-card.back').count(), 1, 'verdeckte Karte bleibt verdeckt');
    await noHorizontalOverflow(page);
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/ez-versicherung.png` });
    await page.click('[data-insure][data-take="1"]');
    await page.locator('.ez-round-result', { hasText: 'Unentschieden' }).waitFor();
    assert.match(await spot(page, 'Anna').locator('.ez-chips').textContent() ?? '', /72,50 €/);

    // Ohne Versicherung und ohne Geber-Blackjack läuft die Runde normal weiter
    await stack(page, ['10♠', 'A♥', '9♦', '6♣', '10♦']);
    await page.click('[data-next]:not([disabled])');
    await page.locator('.ez-betbar').waitFor();
    await page.click('[data-bet]');
    await page.click('[data-insure][data-take="0"]');
    await page.locator('.ez-actions').waitFor();
    assert.deepEqual(page.errors, []);
  });

  test('online: für jemanden, der offline ist, kann niemand setzen – nur aussetzen lassen', async () => {
    const anna = await phone();
    await createRoom(anna, 'Anna', 'online', 'einundzwanzig');
    const ben = await phone(devices['Pixel 7']);
    await ben.goto(anna.url());
    await ben.fill('#invite-name', 'Ben');
    await ben.press('#invite-name', 'Enter');
    await anna.locator('#seat-list .seat', { hasText: 'Ben' }).waitFor();
    await anna.click('#start');
    await anna.locator('.ez-betbar', { hasText: 'Anna' }).waitFor();
    await ben.locator('.ez-betbar', { hasText: 'Ben' }).waitFor();
    // Ben verliert die Verbindung, bevor er gesetzt hat
    await ben.context().close();
    await stack(anna, ['10♠', '7♥', '9♦', 'K♣']);
    await anna.click('[data-bet]');
    // Anna bekommt kein Setzfeld für Ben, nur das Angebot, ihn aussetzen zu lassen
    const away = anna.locator('[data-sitout]');
    await away.waitFor();
    assert.match(await away.textContent() ?? '', /Ben ist offline – aussetzen lassen/);
    assert.equal(await anna.locator('.ez-betbar').count(), 0);
    await away.click();
    await anna.locator('.ez-actions').waitFor();
    assert.match(await spot(anna, 'Ben').textContent() ?? '', /75 €/);
    assert.equal(await spot(anna, 'Ben').locator('.ez-card').count(), 0);
    assert.equal(await spot(anna, 'Anna').locator('.ez-card').count(), 2);
    assert.deepEqual(anna.errors, []);
  });

  test('nächste Runde startet von selbst (anhaltbar); Geber-Verlauf lässt sich einblenden', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'alone', 'einundzwanzig');
    await startGame(page);
    await page.locator('.ez-betbar').waitFor();
    assert.equal(await page.locator('#ez-hist-toggle').isVisible(), false, 'noch kein Verlauf');
    await stack(page, ['10♠', '10♥', '9♦', '7♣']); // Anna 19, Geber 17
    await page.click('[data-bet]');
    await page.click('[data-move="stand"]');
    await page.locator('.ez-resultbar').waitFor();
    assert.match(await page.textContent('.ez-hold') ?? '', /weiter in \d s · anhalten/);
    // ohne Tipp geht es nach ein paar Sekunden weiter
    await page.locator('.ez-betbar').waitFor({ timeout: 12000 });
    assert.match(await page.textContent('.ez-banner') ?? '', /Runde 2/);

    // Verlauf: erst auf Wunsch zu sehen
    assert.equal(await page.locator('#ez-history').isVisible(), false);
    await page.click('#ez-hist-toggle');
    assert.deepEqual(await page.locator('#ez-history li').allTextContents(), ['17']);
    await stack(page, ['10♠', 'K♥', '9♦', 'A♣']); // Geber-Blackjack
    await page.click('[data-bet]');
    await page.locator('.ez-resultbar').waitFor();
    assert.deepEqual(await page.locator('#ez-history li').allTextContents(), ['17', 'BJ']);
    await noHorizontalOverflow(page);
    // Anhalten: das Ergebnis bleibt liegen, bis „Nächste Runde“ getippt wird
    await page.click('[data-hold]');
    assert.equal(await page.locator('.ez-hold').count(), 0);
    await page.waitForTimeout(9000);
    assert.equal(await page.locator('.ez-resultbar').count(), 1);
    await page.click('[data-next]');
    await page.locator('.ez-betbar').waitFor();
    await page.click('#ez-hist-toggle');
    assert.equal(await page.locator('#ez-history').isVisible(), false);
    assert.deepEqual(page.errors, []);
  });

  test('Doppeltipp auf „Karte“ zieht nur eine Karte – die Knöpfe sind kurz gesperrt', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'alone', 'einundzwanzig');
    await startGame(page);
    await page.locator('.ez-betbar').waitFor();
    await stack(page, ['2♠', '10♥', '3♦', '7♣', '2♥', '2♦', '2♣']);
    await page.click('[data-bet]');
    await page.locator('.ez-actions').waitFor();
    await page.dblclick('[data-move="hit"]');
    await spot(page, 'Anna').locator('.ez-card').nth(2).waitFor();
    assert.equal(await page.locator('.ez-action:not([disabled])').count(), 0, 'direkt danach gesperrt');
    await page.waitForTimeout(400);
    assert.equal(await spot(page, 'Anna').locator('.ez-card').count(), 3, 'nur eine Karte gezogen');
    // kurz darauf geht es normal weiter
    await page.click('[data-move="hit"]');
    await spot(page, 'Anna').locator('.ez-card').nth(3).waitFor();
    assert.deepEqual(page.errors, []);
  });

  test('online: wer mitten in der Hand offline ist, für den spielt niemand – nach einer Weile nur „Hand halten“', async () => {
    const anna = await phone();
    await createRoom(anna, 'Anna', 'online', 'einundzwanzig');
    const ben = await phone(devices['Pixel 7']);
    await ben.goto(anna.url());
    await ben.fill('#invite-name', 'Ben');
    await ben.press('#invite-name', 'Enter');
    await anna.locator('#seat-list .seat', { hasText: 'Ben' }).waitFor();
    await anna.click('#start');
    await ben.locator('.ez-betbar', { hasText: 'Ben' }).waitFor();
    await ben.click('[data-bet]');
    await anna.locator('.ez-spot', { hasText: 'Ben' }).locator('.ez-tag.set').waitFor();
    await stack(anna, ['10♠', '5♥', '9♦', '7♣', '9♥', '8♠', 'K♦']); // Anna 17, Ben 14, Geber 9+8
    await anna.click('[data-bet]');
    await anna.locator('.ez-actions').waitFor();
    await ben.context().close();
    await anna.click('[data-move="stand"]');
    // Ben ist dran, aber offline: Anna bekommt keine Zugknöpfe für ihn
    await anna.locator('.ez-wait', { hasText: 'Ben ist am Zug … (offline)' }).waitFor();
    assert.equal(await anna.locator('.ez-actions').count(), 0);
    assert.equal(await anna.locator('.ez-away').count(), 0, 'erst nach einer Weile');
    const hold = anna.locator('.ez-away', { hasText: 'Ben ist offline – Hand halten' });
    await hold.waitFor({ timeout: 20000 });
    await hold.click();
    await anna.locator('.ez-resultbar').waitFor({ timeout: 10000 });
    assert.equal(await spot(anna, 'Ben').locator('.ez-card').count(), 2, 'Ben hat keine Karte mehr bekommen');
    assert.deepEqual(anna.errors, []);
  });

  test('alleine und pleite: neue 75 € holen und weiterspielen', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'alone', 'einundzwanzig');
    await startGame(page);
    await page.locator('.ez-betbar').waitFor();
    await stack(page, ['10♠', '10♥', '6♦', '10♣', 'K♦']);
    await page.click('[data-all]');
    await page.click('[data-bet]');
    await page.click('[data-move="hit"]'); // 16 + König: überkauft, alles weg
    await page.locator('.ez-resultbar').waitFor();
    await page.click('[data-next]:not([disabled])');
    const rebuy = page.locator('[data-rebuy]');
    await rebuy.waitFor();
    assert.match(await rebuy.textContent() ?? '', /Neue 75 € holen/);
    assert.equal(await page.locator('#finish-dialog[open]').count(), 0, 'das Spiel ist nicht vorbei');
    await rebuy.click();
    await page.locator('.ez-betbar').waitFor();
    assert.match(await spot(page, 'Anna').locator('.ez-chips').textContent() ?? '', /75 €/);
    assert.match(await page.textContent('.ez-banner') ?? '', /Runde 2/);
    assert.deepEqual(page.errors, []);
  });

  test('Seitenwette: in der Lobby erlauben, beim Setzen dazulegen, Treffer steht am Platz und im Ergebnis', async () => {
    const shot = process.env.SHOT;
    const page = await phone();
    await createRoom(page, 'Tobias', 'alone', 'einundzwanzig');
    // Lobby: drei Schalter, alle erlaubt – „Geber platzt“ aus und wieder an
    const toggle = (name: string) => page.locator('#lobby-settings .toggles button', { hasText: name });
    assert.equal(await page.locator('#lobby-settings .toggles button.on').count(), 3);
    await toggle('Geber platzt').click();
    await page.locator('#lobby-settings .toggles button:not(.on)', { hasText: 'Geber platzt' }).waitFor();
    assert.equal(await toggle('Geber platzt').getAttribute('aria-pressed'), 'false');
    assert.equal(await page.locator('#lobby-settings .toggles button.on').count(), 2);
    if (shot) await page.screenshot({ path: `${shot}/sw-lobby.png` });
    await startGame(page);
    await page.locator('.ez-side-row').waitFor();
    assert.match(await page.getAttribute('.ez-side-row', 'data-kind') ?? '', /^(pair|trio)$/, 'nur erlaubte Wetten');
    const game = (await serverRoom(page)).game as EinundzwanzigGame;
    game.setSide('pair');
    await page.reload();
    await page.locator('.ez-side-row[data-kind="pair"]').waitFor();
    assert.match(await page.textContent('.ez-side-row') ?? '', /Paarwette/);
    assert.equal(await page.textContent('#ez-side'), '0 €');
    assert.equal(await page.locator('[data-side="-1"]').isDisabled(), true);
    await page.click('[data-side="1"]');
    await page.click('[data-side="1"]');
    assert.equal(await page.textContent('#ez-side'), '2 €');
    await noHorizontalOverflow(page);
    if (shot) await page.screenshot({ path: `${shot}/sw-bet.png` });
    await stack(page, ['8♠', '10♦', '8♥', '7♣']); // Tobias 8+8 (gemischtes Paar), Geber 17
    await page.click('[data-bet]');
    await page.locator('.ez-actions').waitFor();
    // 6:1 auf 2 € – gleich ausgezahlt: 75 − 5 − 2 + 14
    await page.locator('.ez-sideline.win', { hasText: 'Gemischtes Paar' }).waitFor();
    assert.match(await page.textContent('.ez-sideline') ?? '', /Paarwette.*\+12 €/);
    assert.match(await page.textContent('.ez-turn-head') ?? '', /82 €/);
    if (shot) await page.screenshot({ path: `${shot}/sw-play.png` });
    await page.click('[data-move="stand"]');
    await page.locator('.ez-round-result', { hasText: 'Du gewinnst 7 €' }).waitFor(); // Hand −5, Seitenwette +12
    assert.deepEqual(page.errors, []);
  });

  test('Seitenwette: höchstens der Einsatz; ohne erlaubte Wetten gibt es keine Zeile', async () => {
    const page = await phone();
    await createRoom(page, 'Tobias', 'alone', 'einundzwanzig');
    await startGame(page);
    await page.locator('.ez-side-row').waitFor();
    await page.click('[data-clear]');
    await page.click('[data-add="2"]');
    await page.click('[data-add="1"]'); // Einsatz 3 €
    for (let i = 0; i < 3; i++) await page.click('[data-side="1"]');
    assert.equal(await page.textContent('#ez-side'), '3 €');
    assert.equal(await page.locator('[data-side="1"]').isDisabled(), true, 'nicht über den Einsatz');
    await page.click('[data-clear]');
    assert.equal(await page.textContent('#ez-side'), '0 €', 'ohne Einsatz keine Seitenwette');

    const other = await phone();
    await createRoom(other, 'Anna', 'alone', 'einundzwanzig');
    for (const name of ['Paarwette', 'Dreierwette', 'Geber platzt']) {
      await other.locator('#lobby-settings .toggles button.on', { hasText: name }).click();
      await other.locator('#lobby-settings .toggles button:not(.on)', { hasText: name }).waitFor();
    }
    await startGame(other);
    await other.locator('.ez-betbar').waitFor();
    assert.equal(await other.locator('.ez-side-row').count(), 0);
    assert.deepEqual([...page.errors, ...other.errors], []);
  });

  test('letzte Runde: erst Geber und Ergebnis am Tisch, dann die Siegerehrung', async () => {
    const page = await phone();
    await createRoom(page, 'Tobias', 'alone', 'einundzwanzig');
    await startGame(page);
    await page.locator('.ez-betbar').waitFor();
    ((await serverRoom(page)).game as unknown as { settings: { rounds: number } }).settings.rounds = 1;
    await stack(page, ['10♦', 'Q♣', '7♣', 'A♥']); // Tobias 17, Geber Dame + Ass
    await page.click('[data-bet]');
    await page.locator('.ez-banner', { hasText: 'Geber hat Blackjack' }).waitFor();
    assert.match(await page.textContent('.ez-banner') ?? '', /das Spiel ist vorbei/);
    assert.match(await page.textContent('.ez-round-result') ?? '', /Du verlierst 5 €/);
    assert.equal(await page.locator('#finish-dialog[open]').count(), 0, 'die Siegerehrung wartet');
    await page.click('[data-final]');
    await page.locator('#finish-dialog[open]').waitFor();
    assert.deepEqual(page.errors, []);
  });

  test('letzte Runde: die Siegerehrung kommt nach einer Weile von selbst', async () => {
    const page = await phone();
    await createRoom(page, 'Tobias', 'alone', 'einundzwanzig');
    await startGame(page);
    await page.locator('.ez-betbar').waitFor();
    ((await serverRoom(page)).game as unknown as { settings: { rounds: number } }).settings.rounds = 1;
    await stack(page, ['10♦', 'Q♣', '7♣', 'A♥']);
    await page.click('[data-bet]');
    await page.locator('[data-final]').waitFor();
    await page.locator('#finish-dialog[open]').waitFor({ timeout: 12000 });
    await page.locator('[data-again]').waitFor({ state: 'attached' });
    assert.deepEqual(page.errors, []);
  });

  test('Geber-Blackjack: Ergebnis bleibt stehen; erst „Nächste Runde“ räumt ab – nichts sieht nach laufender Hand aus', async () => {
    const page = await phone({ viewport: { width: 1000, height: 700 } });
    await createRoom(page, 'Tobias', 'alone', 'einundzwanzig');
    await startGame(page);
    await page.locator('.ez-betbar').waitFor();
    // Beim Setzen ist der Stapel am Platz nur ein Vorschlag
    assert.equal(await spot(page, 'Tobias').locator('.ez-betspot.draft').count(), 1);
    await stack(page, ['10♦', 'Q♣', '7♣', 'A♥']); // Tobias 17, Geber Dame + Ass
    // Doppeltipp auf „Setzen“: es bleibt bei einem Einsatz, und das Ergebnis wird nicht weggetippt
    await page.dblclick('[data-bet]');
    await page.locator('.ez-banner', { hasText: 'Geber hat Blackjack' }).waitFor();
    assert.match(await page.textContent('.ez-banner') ?? '', /Runde 1 von 10 ist vorbei/);
    assert.match(await page.textContent('#ez-dealer-value') ?? '', /Blackjack/);
    assert.equal(await page.locator('#ez-dealer-cards .ez-card:not(.back)').count(), 2, 'beide Geberkarten offen');
    await spot(page, 'Tobias').locator('.ez-result.lose').waitFor();
    assert.match(await spot(page, 'Tobias').locator('.ez-tag.net').textContent() ?? '', /−5 €/);
    assert.match(await page.textContent('.ez-round-result') ?? '', /Du verlierst 5 €/);
    // Keine Einsatzleiste, kein Setzfeld, kein „setzt …“ – die Runde ist sichtbar vorbei
    assert.equal(await page.locator('.ez-betbar, .ez-betspot').count(), 0);
    assert.doesNotMatch(await spot(page, 'Tobias').textContent() ?? '', /setzt/);
    const game = (await serverRoom(page)).game as EinundzwanzigGame;
    assert.equal(game.view(new Set()).round, 1);
    assert.equal(game.view(new Set()).players[game.seats[0].id].chips, 70, 'genau ein Einsatz');
    // Auch nach einer Weile bleibt das Ergebnis liegen
    await page.waitForTimeout(900);
    assert.equal(await page.locator('.ez-result.lose').count(), 1);
    await page.click('[data-next]:not([disabled])');
    await page.locator('.ez-banner', { hasText: 'Einsätze bitte' }).waitFor();
    assert.match(await page.textContent('.ez-banner') ?? '', /Runde 2 von 10/);
    // Neue Einsatzphase: Tisch leer, Geber ohne Karten und ohne „Blackjack“
    assert.equal(await page.locator('.ez-hand').count(), 0);
    assert.equal(await page.locator('#ez-dealer-cards .ez-card:not(.ghost)').count(), 0);
    assert.equal((await page.textContent('#ez-dealer-value') ?? '').trim(), '');
    assert.equal(await spot(page, 'Tobias').locator('.ez-betspot.draft').count(), 1);
    assert.equal(await spot(page, 'Tobias').locator('.ez-betspot.set').count(), 0);
    assert.deepEqual(page.errors, []);
  });

  for (const [label, viewport] of [['iPad quer', { width: 1024, height: 768 }], ['großer Bildschirm', { width: 1440, height: 900 }]] as const) {
    test(`Layout ${label}: ein einzelner Platz steht mittig unter dem Geber, nicht als leerer Kasten am Rand`, async () => {
      const page = await phone({ viewport });
      await createRoom(page, 'Tobias', 'alone', 'einundzwanzig');
      await startGame(page);
      await page.locator('.ez-betbar').waitFor();
      await stack(page, ['3♦', '8♠', 'Q♣', '5♥']);
      await page.click('[data-bet]');
      await page.locator('.ez-actions').waitFor();
      // Ohne benannte Hilfsfunktionen im Browser-Teil (der Übersetzer hängt ihnen sonst Helfer an)
      const m = await page.evaluate(() => {
        const [table, spot, cards, dealer] = ['.ez-table', '.ez-spot', '.ez-hand .ez-cards', '#ez-dealer-cards']
          .map((sel) => document.querySelector(sel)!.getBoundingClientRect())
          .map((r) => ({ width: r.width, mid: r.x + r.width / 2 }));
        return { table, tableMid: table.mid, spot, spotMid: spot.mid, cardsMid: cards.mid, dealerMid: dealer.mid };
      });
      assert.ok(Math.abs(m.spotMid - m.tableMid) <= 2, 'Platz mittig im Tisch');
      assert.ok(Math.abs(m.cardsMid - m.dealerMid) <= 12, 'Karten unter den Geberkarten');
      assert.ok(m.spot.width <= m.table.width * 0.6, `Platz nur so breit wie nötig (${Math.round(m.spot.width)}px)`);
      assert.ok(m.table.width <= 780, 'Tisch nicht unnötig breit');
      await noHorizontalOverflow(page);
      assert.deepEqual(page.errors, []);
    });
  }

  test('Layout iPad quer mit fünf Plätzen und geteilter Hand: Plätze verteilt, nichts läuft über', async () => {
    const page = await phone({ viewport: { width: 1024, height: 768 } });
    await createRoom(page, 'Anna', 'local', 'einundzwanzig');
    for (const n of ['Bea', 'Carla', 'Dominik', 'Eva']) await addSeat(page, n);
    await startGame(page);
    await stack(page, ['8♠', '10♥', '10♥', '10♥', '10♥', '6♥', '8♦', '7♣', '7♣', '7♣', '7♣', '10♣', '8♥', '8♣', '3♠', '10♦']);
    for (let i = 0; i < 5; i++) {
      await page.locator('.ez-betbar', { hasText: ['Anna', 'Bea', 'Carla', 'Dominik', 'Eva'][i] }).waitFor();
      await page.click('[data-bet]');
    }
    await page.locator('.ez-actions').waitFor();
    await page.click('[data-move="split"]');
    await page.locator('.ez-spot .ez-hand >> nth=1').waitFor();
    // Erst messen, wenn die neuen Karten gelandet sind (sie fliegen von außen herein)
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
    await noHorizontalOverflow(page);
    const boxes = await page.evaluate(() => {
      const table = document.querySelector('.ez-table')!.getBoundingClientRect();
      return [...document.querySelectorAll('.ez-spot')].map((el) => {
        const r = el.getBoundingClientRect();
        const inner = [...el.querySelectorAll('.ez-card')].every((c) => c.getBoundingClientRect().right <= r.right + 1);
        return { x: r.x - table.x, right: table.right - r.right, y: Math.round(r.y), width: r.width, inner };
      });
    });
    assert.equal(boxes.length, 5);
    assert.ok(boxes.every((b) => b.x >= 0 && b.right >= 0 && b.inner), 'alles innerhalb von Tisch und Platz');
    const rows = [...new Set(boxes.map((b) => b.y))];
    assert.equal(rows.length, 2, 'zwei Reihen');
    // Jede Reihe steht mittig
    for (const y of rows) {
      const row = boxes.filter((b) => b.y === y);
      assert.ok(Math.abs(row[0].x - row.at(-1)!.right) <= 2, 'Reihe mittig');
    }
    assert.deepEqual(page.errors, []);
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
      await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity));
      if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/ez-${name.replace(/ /g, '-')}.png` });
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
        // Oben Geber und Ansage nebeneinander, darunter die Plätze in einer Reihe, dann Fußzeile und Bedienung
        const [dealer, banner, foot, controls] = boxes;
        const spots = (await page.locator('#ez-spots').boundingBox())!;
        assert.ok(dealer.x + dealer.width <= banner.x + 1, 'Geber links neben der Ansage');
        for (const top of [dealer, banner]) assert.ok(top.y + top.height <= spots.y + 1, 'Plätze unter Geber und Ansage');
        assert.ok(spots.y + spots.height <= foot.y + 1 && foot.y + foot.height <= controls.y + 1, 'Plätze, Fußzeile, Bedienung untereinander');
        // Sitzreihenfolge: von links nach rechts, alle auf einer Höhe; die Karten sind nicht abgeschnitten
        const seats = await page.locator('.ez-spot').evaluateAll((all) => all.map((el) => {
          const r = el.getBoundingClientRect();
          const cards = [...el.querySelectorAll('.ez-card')].every((c) => c.getBoundingClientRect().bottom <= r.bottom + 1);
          return { x: r.x, y: r.y, name: el.querySelector('.ez-name')!.textContent, cards };
        }));
        assert.deepEqual(seats.map((seat) => seat.name), ['Maximilian', 'Bea', 'Carla', seats[3].name]);
        for (let i = 1; i < seats.length; i++) assert.ok(seats[i].x > seats[i - 1].x && Math.abs(seats[i].y - seats[0].y) <= 1, 'Plätze nebeneinander');
        assert.ok(seats.every((seat) => seat.cards), 'Karten ganz im Platz');
      }
      assert.deepEqual(page.errors, []);
    });
  }
});

describe('Einundzwanzig: zurück in die Partie', () => {
  /** Eine Runde allein: 19 gegen 17 → +5 €, Ergebnis liegt auf dem Tisch. */
  async function playedRound(page: Page) {
    await createRoom(page, 'Tobias', 'alone', 'einundzwanzig');
    await startGame(page);
    await page.locator('.ez-betbar').waitFor();
    await stack(page, ['10♠', '7♥', '9♦', 'K♣']);
    await page.click('[data-bet]');
    await page.locator('.ez-actions').waitFor();
    await page.click('[data-move="stand"]');
    await page.locator('.ez-round-result', { hasText: 'Du gewinnst 5 €' }).waitFor();
  }
  const roomCode = (page: Page) => page.evaluate(() => (window as unknown as { Sammlung: { roomCode: string } }).Sammlung.roomCode);

  // DIAGNOSE (nicht mergen): derselbe Ablauf mehrfach, mit Zustand der Seite beim Fehlschlag
  for (let run = 1; run <= 20; run++) {
    test(`Diagnose ${run}: App neu geöffnet → Frage erscheint`, async (t) => {
      const page = await phone({ viewport: { width: 1000, height: 700 } });
      const log: string[] = [];
      const t0 = Date.now();
      const note = (text: string) => log.push(`${Date.now() - t0} ${text}`.slice(0, 220));
      page.on('console', (m) => note(`console ${m.type()} ${m.text()}`));
      page.on('requestfailed', (r) => note(`failed ${r.url().replace(env.url, '')} ${r.failure()?.errorText}`));
      page.on('framenavigated', (f) => f === page.mainFrame() && note(`nav ${f.url().replace(env.url, '')}`));
      page.on('request', (r) => r.url().includes('socket.io') && note(`req ${r.method()} ${r.url().split('?')[1]} ${(r.postData() ?? '').slice(0, 80)}`));
      page.on('response', (r) => { if (r.url().includes('socket.io')) void r.text().then((t) => note(`res ${r.status()} ${r.url().split('?')[1]} ${t.slice(0, 80)}`)).catch(() => note(`res ${r.status()} (kein Text)`)); });
      page.on('websocket', (ws) => {
        note('ws open');
        ws.on('framesent', (f) => note(`ws > ${String(f.payload).slice(0, 80)}`));
        ws.on('framereceived', (f) => note(`ws < ${String(f.payload).slice(0, 80)}`));
        ws.on('close', () => note('ws close'));
      });
      // Hängt der Testprozess selbst (Server und Playwright laufen darin) – oder der Browser?
      let tick = Date.now();
      const lag = setInterval(() => { const now = Date.now(); if (now - tick > 400) note(`NODE-LAG ${now - tick} ms`); tick = now; }, 100);
      t.after(() => clearInterval(lag));
      const engine = (await import('./setup.js') as unknown as { io: { engine: { on(e: string, f: (...a: unknown[]) => void): void; off(e: string, f: (...a: unknown[]) => void): void } } }).io.engine;
      const seen = (s: unknown) => note(`SERVER engine connection ${(s as { transport: { name: string } }).transport.name}`);
      const headers = (_h: unknown, req: unknown) => note(`SERVER request ${(req as { url: string }).url.slice(0, 60)}`);
      engine.on('connection', seen); engine.on('headers', headers);
      t.after(() => { engine.off('connection', seen); engine.off('headers', headers); });
      await playedRound(page);
      const code = await roomCode(page);
      await page.reload();
      await page.locator('.ez-round-result', { hasText: 'Du gewinnst 5 €' }).waitFor();
      note('--- goto home');
      await page.goto(env.url);
      try {
        const began = Date.now();
        await page.locator('#back-dialog[open]').waitFor({ timeout: 13000 });
        t.diagnostic(`DAUER ${Date.now() - began} ms`);
      } catch {
        const state = await page.evaluate(() => ({
          url: location.href,
          room: (window as unknown as { Sammlung: { roomCode: string | null } }).Sammlung.roomCode,
          last: localStorage.getItem('letzter-raum'),
          art: localStorage.getItem('letzter-raum-art'),
          body: document.body.className,
          dialogs: [...document.querySelectorAll('dialog')].map((d) => `${d.id}:${d.open}`).join(' '),
          status: document.getElementById('status')?.textContent,
          home: !document.getElementById('home')?.hidden,
          toast: document.querySelector('.toast')?.textContent ?? null,
        }));
        const server = (await import('./setup.js')) as unknown as { saves: unknown };
        void server;
        throw new Error(`DIAGNOSE Raum ${code}: ${JSON.stringify(state)}\n${log.slice(-70).join('\n')}`);
      }
    });
  }

  test('Seite neu geladen: ohne Umweg zurück am Tisch; App neu geöffnet (Startseite): erst fragen', async () => {
    const page = await phone({ viewport: { width: 1000, height: 700 } });
    await playedRound(page);
    const code = await roomCode(page);
    await page.reload();
    await page.locator('.ez-round-result', { hasText: 'Du gewinnst 5 €' }).waitFor();
    assert.equal(await page.locator('#invite-panel:not([hidden])').count(), 0);
    // Die installierte App startet immer auf der Startseite – dort wird gefragt, nicht hineingeworfen
    await page.goto(env.url);
    await page.locator('#back-dialog[open]').waitFor();
    assert.match(await page.textContent('#back-text') ?? '', /Deine Partie Einundzwanzig läuft noch\./);
    assert.equal(await roomCode(page), null);
    assert.equal(await page.locator('#home:not([hidden])').count(), 1, 'dahinter die Startseite');
    await page.click('#back-dialog [value="continue"]');
    await page.locator('.ez-round-result', { hasText: 'Du gewinnst 5 €' }).waitFor();
    assert.equal(await roomCode(page), code);
    assert.match(page.url(), new RegExp(`/einundzwanzig\\?raum=${code}$`));
    await page.click('[data-next]');
    await page.locator('.ez-betbar').waitFor();
    await stack(page, ['10♠', '7♥', '9♦', 'K♣']);
    await page.click('[data-bet]');
    await page.locator('.ez-actions').waitFor();
    // Bewusst verlassen → beim nächsten Öffnen bleibt man auf der Startseite
    page.once('dialog', (dialog) => void dialog.accept());
    await page.click('#leave');
    await page.goto(env.url);
    await page.locator('#home:not([hidden])').waitFor();
    await page.waitForTimeout(300);
    assert.equal(await roomCode(page), null);
    assert.equal(await page.locator('#back-dialog[open]').count(), 0);
    assert.deepEqual(page.errors, []);
  });

  test('„Weitermachen“ bei abreißender Verbindung: nach dem Neuverbinden geht es trotzdem zurück an den Tisch', async () => {
    const page = await phone({ viewport: { width: 1000, height: 700 } });
    // Die Verbindung der Seite greifbar machen, um gleich eine Nachricht verloren gehen zu lassen
    await page.addInitScript(() => {
      type Io = (...args: unknown[]) => unknown;
      let real: Io | undefined;
      Object.defineProperty(window, 'io', {
        configurable: true,
        set(value: Io) { real = value; },
        get() { return real && ((...args: unknown[]) => ((window as unknown as { testSocket: unknown }).testSocket = real!(...args))); },
      });
    });
    await playedRound(page);
    const code = await roomCode(page);
    await page.goto(env.url);
    await page.locator('#back-dialog[open]').waitFor();
    // Funkloch: Die Bitte, zurück in den Raum zu kommen, geht verloren, die Verbindung baut sich neu auf
    await page.evaluate(() => {
      const socket = (window as unknown as { testSocket: { emit(...args: unknown[]): unknown; disconnect(): { connect(): void } } }).testSocket;
      const emit = socket.emit.bind(socket);
      socket.emit = (...args: unknown[]) => {
        if (args[0] !== 'room:join') return emit(...args);
        socket.emit = emit;
        setTimeout(() => socket.disconnect().connect(), 50);
        return socket;
      };
    });
    await page.click('#back-dialog [value="continue"]');
    await page.locator('.ez-round-result', { hasText: 'Du gewinnst 5 €' }).waitFor();
    assert.equal(await roomCode(page), code);
    assert.deepEqual(page.errors, []);
  });

  test('App neu geöffnet und „Zur Startseite“: keine Rückkehr, keine zweite Frage – der Stand bleibt für „Alleine spielen“', async () => {
    const page = await phone({ viewport: { width: 1000, height: 700 } });
    await playedRound(page);
    await page.goto(env.url);
    await page.locator('#back-dialog[open]').waitFor();
    await page.click('#back-dialog [value="home"]');
    await page.locator('#home:not([hidden])').waitFor();
    // (das Schließen des Dialogs wird einen Moment später verarbeitet)
    await page.waitForFunction(() => localStorage.getItem('letzter-raum') === null);
    assert.equal(await roomCode(page), null);
    await page.goto(env.url);
    await page.locator('#home:not([hidden])').waitFor();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#back-dialog[open]').count(), 0, 'nicht noch einmal fragen');
    // Die Partie ist nicht weg: beim nächsten „Alleine spielen“ wird sie angeboten
    await page.goto(`${env.url}/einundzwanzig`);
    await page.click('[data-mode="alone"]');
    await page.locator('#save-dialog[open]').waitFor();
    await page.click('#save-dialog [value="continue"]');
    await page.locator('.ez-round-result', { hasText: 'Du gewinnst 5 €' }).waitFor();
    assert.deepEqual(page.errors, []);
  });

  test('Raum weg (Neustart des Servers): keine Einladung in den toten Raum, sondern „Weiterspielen?“ mit dem Spielstand', async () => {
    const page = await phone({ viewport: { width: 1000, height: 700 } });
    await playedRound(page);
    const code = await roomCode(page);
    await saves.flush();
    dropRoom(code);
    await page.reload();
    await page.locator('#save-dialog[open]').waitFor();
    assert.match(await page.textContent('#save-text') ?? '', /Deine Partie von vorhin läuft nicht mehr\. Dein Spielstand vom .+: 80 € · Runde 2 von 10\./);
    assert.equal(await page.locator('#invite-panel:not([hidden])').count(), 0, 'keine Einladungs-Box');
    assert.doesNotMatch(page.url(), /raum=/, 'toter Raum steht nicht mehr in der Adresse');
    assert.equal(await page.evaluate(() => localStorage.getItem('letzter-raum')), null);
    await page.click('#save-dialog [value="continue"]');
    // Ohne Namensfrage und ohne Lobby zurück am Tisch: Geld und Runde stimmen
    await page.locator('.ez-betbar').waitFor();
    assert.match(await page.textContent('.ez-banner') ?? '', /Runde 2 von 10/);
    assert.match(await page.textContent('.ez-betbar .ez-purse') ?? '', /80 €/);
    assert.notEqual(await roomCode(page), code);

    // Mitten in der Hand: Raum weg → die begonnene Hand zählt als verloren
    await page.click('[data-clear]');
    await page.click('[data-add="10"]');
    await stack(page, ['10♠', 'K♥', '6♦', '9♣']);
    await page.click('[data-bet]');
    await page.locator('.ez-actions').waitFor();
    await saves.flush();
    dropRoom(await roomCode(page));
    await page.reload();
    await page.locator('#save-dialog[open]').waitFor();
    assert.match(await page.textContent('#save-text') ?? '', /70 € · Runde 3 von 10 \(die begonnene Hand zählt als verloren\)/);
    await page.click('#save-dialog [value="continue"]');
    await page.locator('.ez-betbar').waitFor();
    assert.match(await page.textContent('.ez-betbar .ez-purse') ?? '', /70 €/);
    assert.equal(await page.locator('.ez-hand').count(), 0);
    assert.deepEqual(page.errors, []);
  });

  test('Raum weg ohne Spielstand (mit Computer-Mitspielern): verständliche Meldung statt Einladung', async () => {
    const page = await phone();
    await createRoom(page, 'Tobias', 'solo', 'einundzwanzig');
    await startGame(page);
    await page.locator('.ez-betbar').waitFor();
    dropRoom(await roomCode(page));
    await page.reload();
    await page.locator('.toast.show', { hasText: 'Deine Partie läuft nicht mehr' }).waitFor();
    await page.locator('#game-page:not([hidden])').waitFor();
    assert.equal(await page.locator('#invite-panel:not([hidden])').count(), 0);
    assert.equal(await page.textContent('#modes-title'), 'Wie wollt ihr spielen?');
    assert.doesNotMatch(page.url(), /raum=/);
    assert.equal(await page.locator('#save-dialog[open]').count(), 0);
    // Ein Einladungslink in einen Raum, den es nicht gibt: Meldung, Einladung verschwindet
    await page.goto(`${env.url}/einundzwanzig?raum=QQQQ`);
    await page.locator('#invite-panel:not([hidden])').waitFor();
    await page.fill('#invite-name', 'Tobias');
    await page.press('#invite-name', 'Enter');
    await page.locator('.toast.show', { hasText: 'Diesen Raum gibt es nicht (mehr).' }).waitFor();
    await page.locator('#invite-panel').waitFor({ state: 'hidden' });
    assert.doesNotMatch(page.url(), /raum=/);
    assert.deepEqual(page.errors, []);
  });

  test('alleine: verlassen, später weiterspielen oder neu anfangen', async () => {
    const page = await phone();
    await playedRound(page);
    await saves.flush();
    page.once('dialog', (dialog) => void dialog.accept());
    await page.click('#leave');
    await page.goto(`${env.url}/einundzwanzig`);
    await page.click('#modes [data-mode="alone"]');
    await page.locator('#save-dialog[open]').waitFor();
    assert.match(await page.textContent('#save-text') ?? '', /^Dein Spielstand vom .+: 80 € · Runde 2 von 10\.$/);
    await page.click('#save-dialog [value="continue"]');
    await page.locator('.ez-betbar').waitFor();
    assert.match(await page.textContent('.ez-betbar .ez-purse') ?? '', /80 €/);
    // Neu anfangen: Namensfrage, Lobby, wieder 75 €
    page.once('dialog', (dialog) => void dialog.accept());
    await page.click('#leave');
    await page.goto(`${env.url}/einundzwanzig`);
    await page.click('#modes [data-mode="alone"]');
    await page.locator('#save-dialog[open]').waitFor();
    await page.click('#save-dialog [value="new"]');
    await page.locator('#name-dialog[open]').waitFor();
    await page.press('#name-input', 'Enter');
    await page.locator('#lobby:not([hidden])').waitFor();
    await startGame(page);
    await page.locator('.ez-betbar').waitFor();
    assert.match(await page.textContent('.ez-betbar .ez-purse') ?? '', /75 €/);
    assert.deepEqual(page.errors, []);
  });
});
