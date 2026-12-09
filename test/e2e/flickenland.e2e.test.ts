// Browser-Tests für „Flickenland“: Plättchen wählen, drehen, anlegen, Figuren, Wertung, Computer, Ergebnis.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { devices, type Page } from 'playwright';
import type { FlickenlandGame } from '../../src/games/flickenland/game.js';
import { addSeat, createRoom, env, phone as newPhone, serverRoom, startGame } from './setup.js';

const phone = (options: Parameters<typeof newPhone>[0] = devices['iPhone 13']) => newPhone(options);
const cell = (page: Page, where: string) => page.locator(`.fl-cell[data-cell="${where}"]`);
const status = (page: Page) => page.locator('#fl-status');
const player = (page: Page, name: string) => page.locator('.fl-player', { hasText: name });
const BELOW = '0,1';
/** Antippbare Stelle für eine Figur in der Großansicht des gewählten Plättchens. */
const spot = (page: Page, name: string) => page.locator(`#fl-big .fl-spot[data-kind="${name}"]`);
const spotLabels = (page: Page) => page.locator('#fl-big .fl-spot').evaluateAll((all) => all.map((el) => el.getAttribute('aria-label')));
/** Figuren in der Spielerleiste: [frei, gesetzt] */
const figs = async (page: Page, name: string) => [
  await player(page, name).locator('.fl-figs .fl-pawn.free').count(),
  await player(page, name).locator('.fl-figs .fl-pawn.out').count(),
];
/** Der eigene Vorrat neben der Hand als Text. */
const reserve = (page: Page) => page.locator('.fl-res.own .fl-res-text');

/** Startplättchen und Hände vorgeben (vor dem Start). Ohne Vorgabe sind im Test alle Plättchen Wiese. */
async function stack(page: Page, ...codes: string[]) {
  ((await serverRoom(page)).game as FlickenlandGame).stackTiles(...codes);
}

async function noHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `${overflow}px seitlicher Überlauf`);
}

/** Legt das gewählte Plättchen auf das erste leuchtende Feld. */
async function placeAnywhere(page: Page) {
  await page.locator('.fl-cell.ok').first().click();
  await page.click('#fl-place');
}

describe('Flickenland im Browser', () => {
  test('alleine: wählen, drehen, anlegen, Figur setzen – Wertung und Ergebnis', async () => {
    const page = await phone();
    await page.goto(env.url);
    await page.click('#shelf .box[data-game="flickenland"]');
    await page.locator('#game-page:not([hidden])').waitFor();
    assert.match(await page.textContent('#game-title') ?? '', /Flickenland/);
    await createRoom(page, 'Anna', 'alone', 'flickenland');
    assert.equal(await page.textContent('#lobby-settings .on'), '12');
    await page.click('[data-setting="plaettchen"][data-value="8"]');
    await page.locator('#lobby-settings .on', { hasText: '8' }).waitFor();
    // Start: Wiese mit Burg unten. Hand: Burg-Abschluss (zeigt erst nach links), nur Wege, Wiese
    await stack(page, '0010', '0001', '2222', '0000');
    await startGame(page);

    await status(page).filter({ hasText: 'Du bist dran.' }).waitFor();
    assert.equal(await page.locator('.fl-cell.full').count(), 1);
    assert.equal(await page.locator('.fl-pick').count(), 3);
    assert.equal(await page.isDisabled('#fl-place'), true);
    assert.deepEqual(await figs(page, 'Anna'), [5, 0]);
    // Übersicht über die eigenen Figuren direkt bei der Hand
    assert.equal(await reserve(page).textContent(), '5 frei · 0 gesetzt');
    assert.equal(await page.locator('.fl-res.own .fl-pawn.free').count(), 5);
    assert.equal(await page.getAttribute('.fl-res.own .fl-res-icons', 'aria-label'), 'Deine Figuren: 5 Figuren frei, 0 gesetzt');
    // Großansicht des gewählten Plättchens; ohne Zielfeld gibt es dort noch nichts anzutippen
    assert.equal(await page.locator('#fl-big .fl-tile').getAttribute('data-code'), '00010-');
    assert.equal(await page.locator('.fl-spot').count(), 0);
    await noHorizontalOverflow(page);
    // Die Landschaft passt in die Breite
    const board = await page.locator('#fl-board').boundingBox();
    assert.ok(board && board.width <= 390 && board.height >= 240 && board.height <= board.width, JSON.stringify(board));

    // So herum passt die Burg nicht unter den Start, wohl aber links und oben (Wiese an Wiese)
    assert.equal(await cell(page, BELOW).and(page.locator('.ok')).count(), 0);
    assert.equal(await page.locator('.fl-cell.ok').count(), 2);
    // Das Wege-Plättchen passt nirgends
    await page.click('.fl-pick[data-pick="1"]');
    assert.equal(await page.locator('.fl-cell.ok').count(), 0);
    assert.match(await page.textContent('.fl-hint') ?? '', /passt gerade nirgends/);
    // Zurück zur Burg: einmal drehen (antippen des gewählten Plättchens) → Burg zeigt nach oben
    await page.click('.fl-pick[data-pick="0"]');
    await page.click('.fl-pick[data-pick="0"]');
    await cell(page, BELOW).and(page.locator('.ok')).waitFor();
    await cell(page, BELOW).click();
    await cell(page, BELOW).locator('.fl-tile.ghost').waitFor();
    // Figur: Die Großansicht zeigt das gedrehte Plättchen mit den freien Stellen – Burg oder Wiese; ohne Figur ist der Normalfall
    assert.equal(await page.locator('#fl-big .fl-tile').getAttribute('data-code'), '10000-');
    assert.deepEqual(await spotLabels(page), ['Figur in die Burg', 'Figur auf die Wiese']);
    assert.equal(await page.textContent('#fl-place'), 'Legen');
    assert.equal(await page.isEnabled('#fl-place'), true);
    // Die Stellen liegen ganz im Plättchen, sind groß genug zum Tippen und nichts läuft über
    const big = (await page.locator('#fl-big').boundingBox())!;
    assert.ok(big.width >= 150 && big.x >= 0 && big.x + big.width <= 390, JSON.stringify(big));
    for (const mark of await page.locator('.fl-spot').all()) {
      const box = (await mark.boundingBox())!;
      assert.ok(box.width >= 36 && box.x >= big.x && box.y >= big.y && box.x + box.width <= big.x + big.width
        && box.y + box.height <= big.y + big.height, JSON.stringify(box));
    }
    await noHorizontalOverflow(page);
    // Antippen setzt die Figur (Großansicht, Landschaft, Vorrat), nochmal antippen nimmt sie wieder weg
    await spot(page, 'Wiese').click();
    assert.equal(await spot(page, 'Wiese').getAttribute('aria-pressed'), 'true');
    assert.equal(await spot(page, 'Wiese').getAttribute('aria-label'), 'Figur von der Wiese nehmen');
    await cell(page, BELOW).locator('.pawn.new').waitFor();
    assert.equal(await page.textContent('#fl-place'), 'Legen mit Figur');
    assert.match(await page.textContent('.fl-hint') ?? '', /Figur steht auf der Wiese/);
    assert.equal(await page.locator('.fl-res.own .fl-pawn.going').count(), 1);
    await spot(page, 'Wiese').click();
    assert.equal(await spot(page, 'Wiese').getAttribute('aria-pressed'), 'false');
    assert.equal(await cell(page, BELOW).locator('.pawn').count(), 0);
    assert.equal(await page.textContent('#fl-place'), 'Legen');
    // Eine andere Stelle antippen versetzt die Figur; auch mit der Tastatur
    await spot(page, 'Wiese').click();
    await spot(page, 'Burg').focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('.fl-spot.on').count(), 1);
    assert.equal(await spot(page, 'Burg').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-kind')), 'Burg');
    await cell(page, BELOW).locator('.pawn.new').waitFor();
    assert.equal(await page.textContent('#fl-place'), 'Legen mit Figur');
    await page.click('#fl-place');
    // Burg aus zwei Plättchen geschlossen: 4 Punkte, die Figur ist wieder da
    await status(page).filter({ hasText: 'Gewertet: Anna +4 (Burg)' }).waitFor();
    await cell(page, BELOW).and(page.locator('.full')).waitFor();
    assert.equal(await player(page, 'Anna').locator('b').textContent(), '4');
    assert.equal(await player(page, 'Anna').locator('small').first().textContent(), '7×');
    assert.deepEqual(await figs(page, 'Anna'), [5, 0]);
    assert.equal(await page.locator('.fl-cell.full .pawn').count(), 0);
    // Der Server hat das gedrehte Plättchen gespeichert
    const game = (await serverRoom(page)).game as FlickenlandGame;
    assert.deepEqual(game.view(new Set()).board[1], [0, 1, '10000-']);

    // Nächstes Plättchen mit Figur auf die Wiese: sie bleibt bis zum Schluss stehen
    await page.locator('.fl-cell.ok').first().click();
    await spot(page, 'Wiese').click();
    await page.click('#fl-place');
    await page.locator('.fl-cell.full .pawn').waitFor();
    // Übersicht: eine Figur steht in der Landschaft
    assert.deepEqual(await figs(page, 'Anna'), [4, 1]);
    assert.equal(await player(page, 'Anna').locator('.fl-figs').getAttribute('aria-label'), '4 Figuren frei, 1 gesetzt');
    assert.equal(await reserve(page).textContent(), '4 frei · 1 gesetzt');
    assert.equal(await page.locator('.fl-res.own .fl-pawn.out').count(), 1);
    // Rest der Partie; die Wiese ist jetzt besetzt, es gibt nichts mehr zu setzen
    for (let i = 0; i < 6; i++) {
      await page.locator('.fl-cell.ok').first().click();
      assert.equal(await page.locator('.fl-spot').count(), 0);
      await page.click('#fl-place');
      await page.waitForFunction((n) => document.querySelectorAll('.fl-cell.full').length === n, i + 4);
    }
    // Schlusswertung: Wiese aus neun Plättchen → 4 Punkte, zusammen 8
    await page.locator('#finish-dialog[open]').waitFor();
    assert.match(await page.textContent('#winner-line') ?? '', /8 Punkte!/);
    assert.deepEqual(page.errors, []);
  });

  test('gegen den Computer: er legt nach mir, dann bin ich wieder dran', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'solo', 'flickenland');
    await startGame(page);
    await status(page).filter({ hasText: 'Du bist dran.' }).waitFor();
    // Ohne Figur legen: Feld antippen, „Legen“ – die Stellen in der Großansicht bleiben unberührt
    await cell(page, '1,0').click();
    assert.deepEqual(await spotLabels(page), ['Figur auf die Wiese']);
    assert.equal(await page.textContent('#fl-place'), 'Legen');
    await page.click('#fl-place');
    await status(page).filter({ hasText: 'Robbi legt. Du bist dran.' }).waitFor();
    assert.equal(await page.locator('.fl-cell.full').count(), 3);
    assert.equal(await page.locator('.fl-player.on .fl-pname').textContent(), 'Anna');
    assert.equal(await page.locator('.fl-cell.full .pawn').count() + await page.locator('.fl-figs .fl-pawn.free').count(), 10);
    assert.deepEqual(await figs(page, 'Anna'), [5, 0]);
    // Der Vorrat des Computers steht klein neben dem eigenen
    assert.match(await page.locator('.fl-res:not(.own)').getAttribute('aria-label') ?? '', /^Robbi: \d Figuren? frei, \d gesetzt$/);
    await noHorizontalOverflow(page);
    assert.deepEqual(page.errors, []);
  });

  test('online: nur wer dran ist, kann legen; alle sehen Landschaft und Figuren', async () => {
    const anna = await phone();
    const ben = await phone(devices['Pixel 7']);
    await createRoom(anna, 'Anna', 'online', 'flickenland');
    const code = await anna.evaluate(() => (window as unknown as { Sammlung: { roomCode: string } }).Sammlung.roomCode);
    await ben.goto(`${env.url}/flickenland?raum=${code}`);
    await ben.fill('#invite-name', 'Ben');
    await ben.press('#invite-name', 'Enter');
    await anna.locator('#seat-list .seat', { hasText: 'Ben' }).waitFor();
    await stack(anna, '0000', '0000', '0000', '0000', '0111', '0000', '0000');
    await startGame(anna);

    // Ben sieht seine Hand schon, kann aber nichts tun
    await status(ben).filter({ hasText: 'Anna ist dran.' }).waitFor();
    assert.equal(await ben.locator('.fl-pick').count(), 3);
    assert.equal(await ben.locator('.fl-pick:not([disabled])').count(), 0);
    assert.equal(await ben.locator('.fl-cell.ok').count(), 0);
    assert.equal(await ben.isDisabled('#fl-rotate'), true);

    await cell(anna, BELOW).click();
    await spot(anna, 'Wiese').click();
    await anna.click('#fl-place');
    await cell(ben, BELOW).and(ben.locator('.full')).waitFor();
    await status(ben).filter({ hasText: 'Anna legt und setzt eine Figur. Du bist dran.' }).waitFor();
    await cell(ben, BELOW).locator('.pawn').waitFor();
    await status(anna).filter({ hasText: 'Ben ist dran.' }).waitFor();
    assert.equal(await anna.locator('.fl-cell.ok').count(), 0);
    // Beide sehen, wie viele Figuren wer noch hat – in der Spielerleiste und bei der Hand
    assert.deepEqual(await figs(ben, 'Anna'), [4, 1]);
    assert.equal(await ben.locator('.fl-res:not(.own)').getAttribute('aria-label'), 'Anna: 4 Figuren frei, 1 gesetzt');
    assert.equal(await ben.locator('.fl-res:not(.own) .fl-pawn.out').count(), 1);
    assert.equal(await reserve(ben).textContent(), '5 frei · 0 gesetzt');
    assert.equal(await reserve(anna).textContent(), '4 frei · 1 gesetzt');

    // Ben legt sein Burg-Plättchen (Wiese oben) unter Annas: Die Wiese gehört schon Anna, frei ist nur die Burg
    await cell(ben, '0,2').click();
    assert.deepEqual(await spotLabels(ben), ['Figur in die Burg']);
    await spot(ben, 'Burg').click();
    await ben.click('#fl-place');
    await cell(anna, '0,2').locator('.pawn').waitFor();
    await cell(ben, '0,2').and(ben.locator('.full')).waitFor();
    const games = await Promise.all([anna, ben].map((p) =>
      p.evaluate(() => (window as unknown as { Sammlung: { room: { game: { board: unknown[]; figures: unknown[] } } } }).Sammlung.room.game)));
    assert.deepEqual(games[0].board, games[1].board);
    assert.deepEqual(games[0].board[2], [0, 2, '01111-']);
    assert.equal(games[0].figures.length, 2);
    assert.deepEqual(games[0].figures, games[1].figures);
    assert.deepEqual(anna.errors, []);
    assert.deepEqual(ben.errors, []);
  });

  test('an einem Gerät: die Hand wechselt mit der Person; am Rechner ohne Überlauf', async () => {
    const page = await phone({ viewport: { width: 1200, height: 800 } });
    await createRoom(page, 'Anna', 'local', 'flickenland');
    await addSeat(page, 'Ben');
    await stack(page, '0000', '0000', '0000', '0000', '0111', '0111', '0111');
    await startGame(page);
    await status(page).filter({ hasText: 'Anna ist dran.' }).waitFor();
    assert.equal(await page.locator('.fl-pick .fl-tile[data-code="00000-"]').count(), 3, 'Annas Hand: nur Wiese');
    await placeAnywhere(page);
    await status(page).filter({ hasText: 'Ben ist dran.' }).waitFor();
    assert.equal(await page.locator('.fl-pick .fl-tile[data-code="01111-"]').count(), 3, 'Bens Hand: Burg');
    assert.equal(await page.getAttribute('.fl-res.own .fl-res-icons', 'aria-label'), 'Ben: 5 Figuren frei, 0 gesetzt');
    await noHorizontalOverflow(page);
    const board = await page.locator('#fl-board').boundingBox();
    assert.ok(board && board.width <= 561 && board.y + board.height < 800, JSON.stringify(board));
    assert.deepEqual(page.errors, []);
  });
});
