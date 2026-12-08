// Browser-Tests für „Schiffe versenken“: Aufstellen, Schießen, Versenken, Weitergeben, Geheimhaltung.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { devices, type Page } from 'playwright';
import { cellsOf, type SchiffeGame } from '../../src/games/schiffe/game.js';
import { addSeat, createRoom, env, phone as newPhone, serverRoom, startGame } from './setup.js';

const phone = (options: Parameters<typeof newPhone>[0] = devices['iPhone 13']) => newPhone(options);
const game = async (page: Page) => (await serverRoom(page)).game as SchiffeGame;
const status = (page: Page) => page.locator('#sv-status');
const sea = (page: Page, name: string) => page.locator('.sv-sea', { hasText: name });
const cell = (page: Page, name: string, x: number, y: number) => sea(page, name).locator(`.sv-cell[data-x="${x}"][data-y="${y}"]`);

async function noHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `${overflow}px seitlicher Überlauf`);
}

/** Schießt auf alle Felder der Flotte eines Platzes (jeder Schuss trifft, also bleibt man dran). */
async function sinkAll(page: Page, name: string, seatIndex: number, skip = 0, drop = 0) {
  const g = await game(page);
  const cells = g.fleetOf(g.seats[seatIndex].id).flatMap(cellsOf);
  for (const [x, y] of cells.slice(skip, cells.length - drop)) {
    await cell(page, name, x, y).click();
    await cell(page, name, x, y).and(page.locator('.hit')).waitFor();
  }
}

describe('Schiffe versenken im Browser', () => {
  test('Regal → Spielseite: drei Spielarten, kein „Alleine spielen“', async () => {
    const page = await phone();
    await page.goto(env.url);
    await page.click('#shelf .box[data-game="schiffe"]');
    await page.locator('#game-page:not([hidden])').waitFor();
    assert.match(await page.textContent('#game-title') ?? '', /Schiffe versenken/);
    assert.deepEqual(
      await page.$$eval('#modes [data-mode]', (els) => els.map((el) => (el as HTMLElement).dataset.mode)),
      ['solo', 'local', 'online'],
    );
    assert.match(await page.textContent('#modes [data-mode="local"]') ?? '', /Zu zweit an einem Gerät/);
    await noHorizontalOverflow(page);
    assert.deepEqual(page.errors, []);
  });

  test('gegen den Computer: aufstellen, schießen, versenken, gewinnen', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'solo', 'schiffe');
    assert.equal(await page.locator('#seat-list .seat').count(), 2, 'Computer sitzt schon am Tisch');
    await startGame(page);

    // Aufstellen: nur das eigene Meer, fünf Schiffe
    await status(page).filter({ hasText: 'Stelle deine Flotte auf' }).waitFor();
    assert.equal(await page.locator('.sv-sea').count(), 1);
    assert.equal(await page.locator('.sv-ship').count(), 5);
    await noHorizontalOverflow(page);

    // Zweier (Zeile 8) antippen, auf J1 setzen, durch erneutes Antippen drehen
    const g = await game(page);
    const me = g.seats[0].id;
    assert.deepEqual(g.fleetOf(me)[4], { size: 2, x: 0, y: 8, vertical: false });
    await cell(page, 'Dein Meer', 0, 8).click();
    await page.locator('.sv-ship.sel').waitFor();
    await cell(page, 'Dein Meer', 9, 9).click();
    await page.waitForFunction(() => document.querySelectorAll('.sv-ship.sel').length === 1);
    await assertFleet(page, 4, { size: 2, x: 8, y: 9, vertical: false }, 'am Rand eingepasst');
    await cell(page, 'Dein Meer', 8, 9).click();
    await assertFleet(page, 4, { size: 2, x: 8, y: 8, vertical: true }, 'gedreht');
    // Ungültiger Platz: direkt neben dem Fünfer
    await cell(page, 'Dein Meer', 5, 0).click();
    await page.locator('#toast', { hasText: 'berühren' }).waitFor();
    await page.click('#sv-shuffle');
    await page.click('#sv-ready');

    // Schlacht: Meer des Computers ohne Schiffe, eigenes Meer klein darunter
    await sea(page, 'Meer von Robbi').and(page.locator('.target')).waitFor();
    assert.equal(await sea(page, 'Meer von Robbi').locator('.sv-ship').count(), 0, 'gegnerische Schiffe sind nicht im Browser');
    assert.equal(await sea(page, 'Dein Meer').locator('.sv-ship').count(), 5);
    await noHorizontalOverflow(page);

    // Zweier des Computers versenken: Treffer → noch einmal → versenkt, Wasser ringsum markiert
    const [[x1, y1], [x2, y2]] = cellsOf(g.fleetOf(g.seats[1].id)[4]);
    await cell(page, 'Meer von Robbi', x1, y1).click();
    await status(page).filter({ hasText: 'Treffer! Du darfst noch einmal.' }).waitFor();
    await cell(page, 'Meer von Robbi', x2, y2).click();
    await status(page).filter({ hasText: 'Versenkt! Du darfst noch einmal.' }).waitFor();
    assert.equal(await sea(page, 'Meer von Robbi').locator('.sv-ship.sunk').count(), 1);
    assert.ok(await sea(page, 'Meer von Robbi').locator('.sv-cell.auto').count() >= 3);
    assert.equal(await sea(page, 'Meer von Robbi').locator('.sv-pip.sunk').count(), 1);

    // Wasser: der Computer ist dran und schießt zurück, danach bin ich wieder dran
    await cell(page, 'Meer von Robbi', 9, 9).click();
    await sea(page, 'Dein Meer').locator('.sv-cell.hit, .sv-cell.miss').first().waitFor();
    await sea(page, 'Meer von Robbi').and(page.locator('.target')).waitFor({ timeout: 20_000 });

    // Rest der Flotte versenken → Ergebnis
    await sinkAll(page, 'Meer von Robbi', 1, 0, 2);
    await page.locator('#finish-dialog[open]').waitFor({ timeout: 20_000 });
    assert.match(await page.textContent('#winner-line') ?? '', /Du hast gewonnen/);
    await page.locator('#podium [data-total="17"]').waitFor();
    assert.deepEqual(page.errors, []);
  });

  test('online: jedes Handy sieht nur die eigene Flotte; Treffer erscheinen auf beiden Geräten', async () => {
    const anna = await phone();
    const ben = await phone(devices['Pixel 7']);
    await createRoom(anna, 'Anna', 'online', 'schiffe');
    const code = await anna.evaluate(() => (window as unknown as { Sammlung: { roomCode: string } }).Sammlung.roomCode);
    await ben.goto(`${env.url}/schiffe?raum=${code}`);
    await ben.fill('#invite-name', 'Ben');
    await ben.press('#invite-name', 'Enter');
    await anna.locator('#seat-list .seat', { hasText: 'Ben' }).waitFor();
    await startGame(anna);
    await ben.locator('.sv-ship').first().waitFor();

    // Was der Server Ben schickt, enthält Annas Schiffe nicht
    const seen = await ben.evaluate(() => (window as unknown as { Sammlung: { room: { game: { boards: Record<string, { ships: unknown }>; seats: { id: string }[] } } } }).Sammlung.room.game);
    assert.equal(seen.boards[seen.seats[0].id].ships, null);
    assert.ok(Array.isArray(seen.boards[seen.seats[1].id].ships));

    await anna.click('#sv-ready');
    await status(anna).filter({ hasText: 'Warte auf Ben' }).waitFor();
    await ben.locator('.sv-note', { hasText: 'Anna ist schon bereit' }).waitFor();
    // Anna überlegt es sich noch einmal
    await anna.click('#sv-unready');
    await anna.locator('#sv-ready').waitFor();
    await anna.click('#sv-ready');
    await ben.click('#sv-ready');

    await status(anna).filter({ hasText: 'Du bist dran' }).waitFor();
    await status(ben).filter({ hasText: 'Anna ist dran' }).waitFor();
    assert.equal(await sea(ben, 'Meer von Anna').locator('.sv-ship').count(), 0);
    // Ben ist nicht dran: Tippen bewirkt nichts
    await cell(ben, 'Meer von Anna', 5, 5).click();
    assert.equal(await sea(ben, 'Meer von Anna').locator('.sv-cell.miss, .sv-cell.hit').count(), 0);

    // Anna trifft Bens Fünfer (A1) – Ben sieht den Treffer auf seinem Schiff
    await cell(anna, 'Meer von Ben', 0, 0).click();
    await cell(ben, 'Dein Meer', 0, 0).and(ben.locator('.hit')).waitFor();
    await status(ben).filter({ hasText: 'Treffer! Anna ist dran.' }).waitFor();
    // Anna schießt ins Wasser – jetzt ist Ben dran
    await cell(anna, 'Meer von Ben', 9, 9).click();
    await status(ben).filter({ hasText: 'Du bist dran' }).waitFor();
    await status(anna).filter({ hasText: 'Wasser. Ben ist dran.' }).waitFor();

    // Ben versenkt alles: beide sehen das Ergebnis, danach liegen alle Schiffe offen
    await sinkAll(ben, 'Meer von Anna', 0);
    await ben.locator('#finish-dialog[open]').waitFor();
    await anna.locator('#finish-dialog[open]').waitFor();
    assert.match(await ben.textContent('#winner-line') ?? '', /Ben gewinnt/);
    assert.equal(await anna.locator('.sv-sea').count(), 2);
    assert.equal(await sea(anna, 'Meer von Ben').locator('.sv-ship').count(), 5, 'nach dem Spiel aufgedeckt');
    assert.deepEqual(anna.errors, []);
    assert.deepEqual(ben.errors, []);
  });

  test('zu zweit an einem Gerät: vor jedem Wechsel wird das Feld verdeckt', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'local', 'schiffe');
    await addSeat(page, 'Ben');
    await startGame(page);

    // Anna stellt auf – vorher ist nichts zu sehen
    await page.locator('.sv-pass', { hasText: 'Gerät an Anna geben' }).waitFor();
    assert.equal(await page.locator('.sv-ship, .sv-cell').count(), 0);
    await page.click('#sv-reveal');
    assert.equal(await page.locator('.sv-ship').count(), 5);
    await page.click('#sv-ready');
    // Ben stellt auf
    await page.locator('.sv-pass', { hasText: 'Gerät an Ben geben' }).waitFor();
    assert.equal(await page.locator('.sv-ship, .sv-cell').count(), 0);
    await page.click('#sv-reveal');
    await page.click('#sv-ready');

    // Anna beginnt: sieht nur die eigenen Schiffe
    await page.locator('.sv-pass', { hasText: 'Gerät an Anna geben' }).waitFor();
    await page.click('#sv-reveal');
    await status(page).filter({ hasText: 'Anna ist dran' }).waitFor();
    assert.equal(await sea(page, 'Meer von Ben').locator('.sv-ship').count(), 0);
    assert.equal(await sea(page, 'Dein Meer').locator('.sv-ship').count(), 5);
    // Treffer: Anna bleibt dran, kein Wechsel
    await cell(page, 'Meer von Ben', 0, 0).click();
    await status(page).filter({ hasText: 'Treffer! Anna darf noch einmal.' }).waitFor();
    // Wasser: Feld wird verdeckt, der Schirm sagt, was passiert ist
    await cell(page, 'Meer von Ben', 9, 9).click();
    await page.locator('.sv-pass', { hasText: 'Anna schießt auf J10: Wasser.' }).waitFor();
    assert.equal(await page.locator('.sv-ship, .sv-cell').count(), 0);
    await page.click('#sv-reveal');
    await status(page).filter({ hasText: 'Ben ist dran' }).waitFor();
    // Ben sieht Annas Treffer auf seinem Fünfer
    await cell(page, 'Dein Meer', 0, 0).and(page.locator('.hit')).waitFor();
    await noHorizontalOverflow(page);

    await sinkAll(page, 'Meer von Anna', 0);
    await page.locator('#finish-dialog[open]').waitFor();
    assert.match(await page.textContent('#winner-line') ?? '', /Ben gewinnt/);
    assert.deepEqual(page.errors, []);
  });

  test('Zuschauer sehen beide Meere ohne Schiffe; am Rechner liegen die Meere nebeneinander', async () => {
    const anna = await phone();
    const ben = await phone();
    const carla = await phone({ viewport: { width: 1200, height: 800 } });
    await createRoom(anna, 'Anna', 'online', 'schiffe');
    const code = await anna.evaluate(() => (window as unknown as { Sammlung: { roomCode: string } }).Sammlung.roomCode);
    for (const [page, name] of [[ben, 'Ben'], [carla, 'Carla']] as const) {
      await page.goto(`${env.url}/schiffe?raum=${code}`);
      await page.fill('#invite-name', name);
      await page.press('#invite-name', 'Enter');
      await page.locator('#lobby:not([hidden])').waitFor();
    }
    await anna.locator('#seat-list .seat', { hasText: 'Ben' }).waitFor();
    assert.equal(await anna.locator('#seat-list .seat:not(.empty)').count(), 2, 'Carla bekommt keinen Platz');
    await startGame(anna);
    await anna.click('#sv-ready');
    await ben.locator('#sv-ready').click();
    await cell(anna, 'Meer von Ben', 0, 0).click();
    await cell(carla, 'Meer von Ben', 0, 0).and(carla.locator('.hit')).waitFor();
    assert.equal(await carla.locator('.sv-sea').count(), 2);
    assert.equal(await carla.locator('.sv-ship').count(), 0);
    const [a, b] = await carla.$$eval('.sv-sea', (els) => els.map((el) => el.getBoundingClientRect().toJSON() as { left: number; top: number; width: number }));
    assert.ok(Math.abs(a.top - b.top) < 2 && b.left > a.left + a.width - 1, 'nebeneinander');
    assert.ok(a.width > 300, `Meer ist ${a.width}px breit`);
    assert.deepEqual(carla.errors, []);
  });
});

async function assertFleet(page: Page, index: number, expected: object, message: string) {
  const g = await game(page);
  const id = g.seats[0].id;
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline && JSON.stringify(g.fleetOf(id)[index]) !== JSON.stringify(expected)) await page.waitForTimeout(20);
  assert.deepEqual(g.fleetOf(id)[index], expected, message);
}
