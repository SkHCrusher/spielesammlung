// Browser-Tests für „Flickenland“: Plättchen wählen, drehen, anlegen, Punkte, Computer, Ergebnis.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { devices, type Page } from 'playwright';
import type { FlickenlandGame } from '../../src/games/flickenland/game.js';
import { addSeat, createRoom, env, phone as newPhone, serverRoom, startGame } from './setup.js';

const phone = (options: Parameters<typeof newPhone>[0] = devices['iPhone 13']) => newPhone(options);
const cell = (page: Page, index: number) => page.locator(`.fl-cell[data-cell="${index}"]`);
const status = (page: Page) => page.locator('#fl-status');
const player = (page: Page, name: string) => page.locator('.fl-player', { hasText: name });
const CENTER = 40;
const BELOW = 49;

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
  test('alleine: wählen, drehen, anlegen – Punkte und Ergebnis', async () => {
    const page = await phone();
    await page.goto(env.url);
    await page.click('#shelf .box[data-game="flickenland"]');
    await page.locator('#game-page:not([hidden])').waitFor();
    assert.match(await page.textContent('#game-title') ?? '', /Flickenland/);
    await createRoom(page, 'Anna', 'alone', 'flickenland');
    assert.equal(await page.textContent('#lobby-settings .on'), '12');
    await page.click('[data-setting="plaettchen"][data-value="8"]');
    await page.locator('#lobby-settings .on', { hasText: '8' }).waitFor();
    // Start: Wiese mit Dorf unten. Hand: Dorf-Abschluss (zeigt erst nach links), Wald, Wiese
    await stack(page, '0030', '0003', '1111', '0000');
    await startGame(page);

    await status(page).filter({ hasText: 'Du bist dran.' }).waitFor();
    assert.equal(await page.locator('.fl-cell.full').count(), 1);
    assert.equal(await page.locator('.fl-pick').count(), 3);
    assert.equal(await page.isDisabled('#fl-place'), true);
    await noHorizontalOverflow(page);
    // Das Brett ist quadratisch und passt in die Breite
    const board = await page.locator('#fl-board').boundingBox();
    assert.ok(board && Math.abs(board.width - board.height) < 2 && board.width <= 390, JSON.stringify(board));

    // So herum passt das Dorf nicht unter den Start, wohl aber links und oben (Wiese an Wiese)
    assert.equal(await cell(page, BELOW).and(page.locator('.ok')).count(), 0);
    assert.equal(await page.locator('.fl-cell.ok').count(), 2);
    // Wald passt nirgends
    await page.click('.fl-pick[data-pick="1"]');
    assert.equal(await page.locator('.fl-cell.ok').count(), 0);
    assert.match(await page.textContent('.fl-hint') ?? '', /passt gerade nirgends/);
    // Zurück zum Dorf: einmal drehen (antippen des gewählten Plättchens) → Dorf zeigt nach oben
    await page.click('.fl-pick[data-pick="0"]');
    await page.click('.fl-pick[data-pick="0"]');
    await cell(page, BELOW).and(page.locator('.ok')).waitFor();
    await cell(page, BELOW).click();
    await cell(page, BELOW).locator('.fl-tile.ghost').waitFor();
    assert.equal(await page.textContent('#fl-place'), 'Legen · +8');
    await page.click('#fl-place');
    await status(page).filter({ hasText: 'Anna: +8 Punkte – Gebiet abgeschlossen!' }).waitFor();
    await cell(page, BELOW).and(page.locator('.full')).waitFor();
    assert.equal(await player(page, 'Anna').locator('b').textContent(), '8');
    assert.equal(await player(page, 'Anna').locator('small').textContent(), '7×');
    // Der Server hat das gedrehte Plättchen gespeichert
    const game = (await serverRoom(page)).game as FlickenlandGame;
    assert.equal(game.view(new Set()).board[BELOW], '30000');

    // Rest der Partie: Hand wird getauscht, wenn nichts passt; am Ende das Ergebnis
    for (let i = 0; i < 7; i++) {
      await page.locator('.fl-cell.ok').first().waitFor();
      await placeAnywhere(page);
      await page.waitForFunction((n) => document.querySelectorAll('.fl-cell.full').length === n, i + 3);
    }
    await page.locator('#finish-dialog[open]').waitFor();
    assert.match(await page.textContent('#winner-line') ?? '', /Punkte!/);
    assert.deepEqual(page.errors, []);
  });

  test('gegen den Computer: er legt nach mir, dann bin ich wieder dran', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'solo', 'flickenland');
    await startGame(page);
    await status(page).filter({ hasText: 'Du bist dran.' }).waitFor();
    await cell(page, CENTER + 1).click();
    assert.equal(await page.textContent('#fl-place'), 'Legen · +2');
    await page.click('#fl-place');
    // Der Computer nimmt die meisten Punkte: drei Wiesen
    await status(page).filter({ hasText: 'Robbi: +3 Punkte · Du bist dran.' }).waitFor();
    assert.equal(await page.locator('.fl-cell.full').count(), 3);
    assert.equal(await player(page, 'Robbi').locator('b').textContent(), '3');
    assert.equal(await page.locator('.fl-player.on .fl-pname').textContent(), 'Anna');
    await noHorizontalOverflow(page);
    assert.deepEqual(page.errors, []);
  });

  test('online: nur wer dran ist, kann legen; alle sehen dieselbe Landschaft', async () => {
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
    await anna.click('#fl-place');
    await cell(ben, BELOW).and(ben.locator('.full')).waitFor();
    await status(ben).filter({ hasText: 'Anna: +2 Punkte · Du bist dran.' }).waitFor();
    await status(anna).filter({ hasText: 'Ben ist dran.' }).waitFor();
    assert.equal(await anna.locator('.fl-cell.ok').count(), 0);

    // Ben legt sein Wald-Plättchen (Wiese oben) unter Annas
    await cell(ben, BELOW + 9).click();
    await ben.click('#fl-place');
    await cell(anna, BELOW + 9).and(anna.locator('.full')).waitFor();
    const boards = await Promise.all([anna, ben].map((p) =>
      p.evaluate(() => (window as unknown as { Sammlung: { room: { game: { board: unknown[] } } } }).Sammlung.room.game.board)));
    assert.deepEqual(boards[0], boards[1]);
    assert.equal(boards[0][BELOW + 9], '01111');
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
    assert.equal(await page.locator('.fl-pick .fl-tile[style*="--e:var(--fl-1)"]').count(), 0, 'Annas Hand: nur Wiese');
    await placeAnywhere(page);
    await status(page).filter({ hasText: 'Ben ist dran.' }).waitFor();
    assert.equal(await page.locator('.fl-pick .fl-tile[style*="--e:var(--fl-1)"]').count(), 3, 'Bens Hand: Wald');
    await noHorizontalOverflow(page);
    const board = await page.locator('#fl-board').boundingBox();
    assert.ok(board && board.width <= 561 && board.y + board.height < 800, JSON.stringify(board));
    assert.deepEqual(page.errors, []);
  });
});
