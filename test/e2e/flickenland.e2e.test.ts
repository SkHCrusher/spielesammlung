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
const spot = (page: Page, name: string) => page.locator('.fl-spots .chip', { hasText: name });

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
    assert.equal(await player(page, 'Anna').locator('.fl-figs i').count(), 5);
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
    // Figur: ohne, in die Burg oder auf die Wiese
    assert.deepEqual(await page.locator('.fl-spots .chip').allTextContents(), ['Ohne Figur', 'Burg', 'Wiese']);
    assert.equal(await page.textContent('#fl-place'), 'Legen');
    await spot(page, 'Burg').click();
    await cell(page, BELOW).locator('.pawn.new').waitFor();
    assert.equal(await page.textContent('#fl-place'), 'Legen mit Figur');
    await page.click('#fl-place');
    // Burg aus zwei Plättchen geschlossen: 4 Punkte, die Figur ist wieder da
    await status(page).filter({ hasText: 'Gewertet: Anna +4 (Burg)' }).waitFor();
    await cell(page, BELOW).and(page.locator('.full')).waitFor();
    assert.equal(await player(page, 'Anna').locator('b').textContent(), '4');
    assert.equal(await player(page, 'Anna').locator('small').first().textContent(), '7×');
    assert.equal(await player(page, 'Anna').locator('.fl-figs i').count(), 5);
    assert.equal(await page.locator('.fl-cell.full .pawn').count(), 0);
    // Der Server hat das gedrehte Plättchen gespeichert
    const game = (await serverRoom(page)).game as FlickenlandGame;
    assert.deepEqual(game.view(new Set()).board[1], [0, 1, '10000-']);

    // Nächstes Plättchen mit Figur auf die Wiese: sie bleibt bis zum Schluss stehen
    await page.locator('.fl-cell.ok').first().click();
    await spot(page, 'Wiese').click();
    await page.click('#fl-place');
    await page.locator('.fl-cell.full .pawn').waitFor();
    assert.equal(await player(page, 'Anna').locator('.fl-figs i').count(), 4);
    // Rest der Partie; die Wiese ist jetzt besetzt, es gibt nichts mehr zu setzen
    for (let i = 0; i < 6; i++) {
      await page.locator('.fl-cell.ok').first().click();
      assert.equal(await page.locator('.fl-spots').count(), 0);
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
    await cell(page, '1,0').click();
    await page.click('#fl-place');
    await status(page).filter({ hasText: 'Robbi legt. Du bist dran.' }).waitFor();
    assert.equal(await page.locator('.fl-cell.full').count(), 3);
    assert.equal(await page.locator('.fl-player.on .fl-pname').textContent(), 'Anna');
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

    // Ben legt sein Burg-Plättchen (Wiese oben) unter Annas: Die Wiese gehört schon Anna, frei ist nur die Burg
    await cell(ben, '0,2').click();
    assert.deepEqual(await ben.locator('.fl-spots .chip').allTextContents(), ['Ohne Figur', 'Burg']);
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
    await noHorizontalOverflow(page);
    const board = await page.locator('#fl-board').boundingBox();
    assert.ok(board && board.width <= 561 && board.y + board.height < 800, JSON.stringify(board));
    assert.deepEqual(page.errors, []);
  });
});
