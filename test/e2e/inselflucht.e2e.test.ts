// Browser-Tests für „Inselflucht“: Insel, Würfeln, Ziehen, Schlagen, Floß und die Spielarten.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { devices, type Page } from 'playwright';
import type { InselfluchtGame, InselfluchtView } from '../../src/games/inselflucht/game.js';
import { addSeat, broadcast, createRoom, dice, env, phone as newPhone, serverRoom, startGame } from './setup.js';

const phone = (options: Parameters<typeof newPhone>[0] = devices['iPhone 13']) => newPhone(options);
const status = (page: Page) => page.locator('#if-status');
const action = (page: Page) => page.locator('#if-action');
const shown = (page: Page) =>
  page.evaluate(() => (window as unknown as { Sammlung: { room: { game: InselfluchtView & { seats: { id: string; name: string }[]; phase: string } } } }).Sammlung.room.game);
const noOverflow = async (page: Page, where: string) => {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `${where}: ${overflow}px seitlicher Überlauf`);
};

/** Stellt die Figuren je Platz hin (Positionen aus Sicht der Gruppe) und zeigt es allen. */
async function place(page: Page, pieces: number[][]) {
  const room = await serverRoom(page);
  const g = room.game as InselfluchtGame;
  pieces.forEach((list, i) => g.place(g.seats[i].id, list));
  broadcast(room);
  return g;
}

async function roll(page: Page, value: number) {
  dice.push(value);
  await action(page).filter({ hasText: 'Würfeln' }).click();
  await page.locator(`#if-die .if-cube[aria-label="Würfel zeigt ${value}"]`).waitFor();
}

/** Zwei an einem Gerät: Anna (oben links) und Ben (gegenüber) – ohne Computer, also ohne fremde Würfe. */
async function duo(page: Page) {
  await createRoom(page, 'Anna', 'local', 'inselflucht');
  await addSeat(page, 'Ben');
  await startGame(page);
  await page.locator('#if-board .if-piece').nth(7).waitFor();
}

describe('Inselflucht im Browser', () => {
  test('Regal → Spielseite: drei Spielarten, die Regeln erklären Lager, Steg und Floß', async () => {
    const page = await phone();
    await page.goto(env.url);
    const box = page.locator('#shelf .box[data-game="inselflucht"]');
    assert.match(await box.textContent() ?? '', /Inselflucht.*2–4 Personen/s);
    await box.click();
    await page.locator('#modes .mode').first().waitFor();
    assert.deepEqual(await page.$$eval('#modes [data-mode]', (els) => els.map((el) => (el as HTMLElement).dataset.mode)), ['solo', 'local', 'online']);
    assert.match(await page.textContent('#rules-inline') ?? '', /Nur mit einer 6.*Lager.*Rettungsfloß|Rettungsfloß.*Nur mit einer 6/s);
    await noOverflow(page, 'Spielseite');
    assert.deepEqual(page.errors, []);
  });

  test('Insel: 40 Felder, vier Lager, alle Figuren im Lager; ohne Figur draußen gibt es drei Würfe', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'solo', 'inselflucht');
    await page.locator('#seat-list .seat').nth(3).waitFor();
    await startGame(page);
    assert.equal(await page.locator('#if-board [data-field]').count(), 40);
    assert.equal(await page.locator('#if-board .if-piece').count(), 16);
    assert.equal(await page.locator('#if-board .if-piece[data-pos="-1"]').count(), 16);
    assert.equal(await page.locator('#if-players .if-player').count(), 4);
    assert.match(await status(page).textContent() ?? '', /Du bist dran – würfle \(noch 3 Würfe\)/);
    await noOverflow(page, 'Insel');
    const board = await page.locator('#if-board').boundingBox();
    assert.ok(board && Math.abs(board.width - board.height) < 2, 'die Insel ist quadratisch');
    assert.deepEqual(page.errors, []);
  });

  test('würfeln und ziehen: die 6 holt eine Figur aus dem Lager, danach noch einmal würfeln', async () => {
    const page = await phone();
    await duo(page);
    await roll(page, 2);
    assert.match(await status(page).textContent() ?? '', /Anna würfelt 2 – kein Zug möglich.*Anna ist dran.*noch 2 Würfe/s);
    await roll(page, 6);
    assert.match(await status(page).textContent() ?? '', /Eine 6 – nur eine Figur kann ziehen/);
    assert.equal(await page.locator('#if-board .if-piece.can').count(), 1);
    assert.equal(await action(page).textContent(), 'Raus aus dem Lager');
    await action(page).click();
    await page.locator('#if-board .if-piece[data-pos="0"]').waitFor();
    assert.match(await status(page).textContent() ?? '', /Eine 6 – noch einmal!/);
    // Startfeld räumen: nur die Figur auf dem Startfeld darf ziehen
    await roll(page, 4);
    assert.equal(await action(page).textContent(), 'Ziehen');
    await action(page).click();
    await page.locator('#if-board .if-piece[data-pos="4"]').waitFor();
    const state = await shown(page);
    assert.equal(state.seats.find((s) => s.id === (state as unknown as { currentSeatId: string }).currentSeatId)!.name, 'Ben');
    assert.match(await status(page).textContent() ?? '', /Ben ist dran – würfle/);
    // Name (fett) und Text stehen in einer Zeile – nicht als getrennte Spalten nebeneinander
    const gap = await status(page).evaluate((el) => {
      const name = el.querySelector('b')!;
      const range = document.createRange();
      range.selectNodeContents(name.nextSibling!);
      const [text] = range.getClientRects();
      const bold = name.getBoundingClientRect();
      return { x: Math.abs(text.left - bold.right), y: Math.abs(text.bottom - bold.bottom) };
    });
    assert.ok(gap.x < 8 && gap.y < 3, `der Text schließt direkt an den Namen an (${JSON.stringify(gap)})`);
    assert.deepEqual(page.errors, []);
  });

  test('mehrere Figuren können ziehen: antippen wählt; ein Treffer schickt die fremde Figur ins Lager', async () => {
    const page = await phone();
    await duo(page);
    // Bens Figur steht (aus Annas Sicht) auf Feld 8: drei vor Annas Figur auf 5
    const g = await place(page, [[5, 20, -1, -1], [28, -1, -1, -1]]);
    await roll(page, 3);
    assert.match(await status(page).textContent() ?? '', /tippe die Figur an/);
    assert.equal(await page.locator('#if-board .if-piece.can').count(), 2);
    assert.equal(await action(page).isHidden(), true);
    const anna = g.seats[0].id;
    await page.locator(`#if-board .if-piece.can[data-seat="${anna}"][data-piece="0"]`).click();
    await page.locator(`#if-board .if-piece[data-seat="${anna}"][data-pos="8"]`).waitFor();
    await page.locator(`#if-board .if-piece[data-seat="${g.seats[1].id}"][data-piece="0"][data-pos="-1"]`).waitFor();
    const state = await shown(page);
    assert.deepEqual(state.lastMove!.hit, { seatId: g.seats[1].id, piece: 0, from: 28 });
    assert.deepEqual(page.errors, []);
  });

  test('die Schildkröten gucken in Laufrichtung: im Uhrzeigersinn um die Insel, auf dem Steg zum Floß', async () => {
    const page = await phone();
    await duo(page);
    // Annas Figuren: oben auf dem Rundweg (läuft nach rechts), unten (läuft nach links), auf dem Steg (zur Mitte)
    const g = await place(page, [[5, 25, 41, -1], [3, -1, -1, -1]]);
    const anna = g.seats[0].id;
    await page.locator(`#if-board .if-piece[data-seat="${anna}"][data-pos="41"]`).waitFor();
    const facing = (piece: number) => page.locator(`#if-board .if-piece[data-seat="${anna}"][data-piece="${piece}"]`).evaluate((el) => {
      const [x, y] = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec((el as HTMLElement).style.transform)!.slice(1).map(Number);
      const turn = Number(/rotate\(([-\d.]+)deg\)/.exec((el.querySelector('.if-turn') as HTMLElement).style.transform)![1]);
      // Blickrichtung als Schritt auf dem Brett (0° = nach oben)
      return { x, y, dx: Math.sin((turn * Math.PI) / 180), dy: -Math.cos((turn * Math.PI) / 180) };
    });
    const [top, bottom, lane] = [await facing(0), await facing(1), await facing(2)];
    assert.ok(top.y < 200 && top.dx > 0.8, `oben geht es nach rechts (${JSON.stringify(top)})`);
    assert.ok(bottom.y > 200 && bottom.dx < -0.8, `unten geht es nach links (${JSON.stringify(bottom)})`);
    const toRaft = Math.hypot(200 - lane.x, 200 - lane.y);
    assert.ok(((200 - lane.x) * lane.dx + (200 - lane.y) * lane.dy) / toRaft > 0.95, `auf dem Steg geht es zum Floß (${JSON.stringify(lane)})`);
    assert.deepEqual(page.errors, []);
  });

  test('Überlagerung: wer hinterherläuft, liegt oben – der Kopf ist nie unter der Figur davor', async () => {
    const page = await phone();
    await duo(page);
    // Anna: zwei hintereinander auf dem Steg und zwei auf dem Rundweg; Ben steht (aus Annas Sicht) auf Feld 39 und 1
    const g = await place(page, [[41, 42, 0, 38], [19, 21, -1, -1]]);
    const [anna, ben] = g.seats.map((s) => s.id);
    await page.locator(`#if-board .if-piece[data-seat="${anna}"][data-pos="42"]`).waitFor();
    const order = await page.$$eval('#if-pieces .if-piece', (els) => els.map((el) => `${(el as HTMLElement).dataset.seat}:${(el as HTMLElement).dataset.pos}`));
    const above = (upper: string, lower: string) => assert.ok(order.indexOf(upper) > order.indexOf(lower), `${upper} liegt über ${lower}: ${order.join(' ')}`);
    above(`${anna}:41`, `${anna}:42`);
    // Rundweg über den Kreisschluss hinweg: 38 → 39 → 0 → 1
    above(`${anna}:38`, `${ben}:19`);
    above(`${ben}:19`, `${anna}:0`);
    above(`${anna}:0`, `${ben}:21`);
    // Wer vom Rundweg auf den Steg schaut, liegt über den Figuren dort; die Lager liegen ganz unten
    above(`${ben}:19`, `${anna}:41`);
    above(`${anna}:42`, `${ben}:-1`);
    assert.deepEqual(page.errors, []);
  });

  test('Schlagzwang (einstellbar): nur die Figur, die schlagen kann, darf ziehen', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'local', 'inselflucht');
    await addSeat(page, 'Ben');
    const room = await serverRoom(page);
    assert.equal(room.game.setSetting('schlagzwang', 1), null);
    broadcast(room);
    await startGame(page);
    await place(page, [[5, 20, -1, -1], [28, -1, -1, -1]]);
    await roll(page, 3);
    assert.equal(await page.locator('#if-board .if-piece.can').count(), 1);
    assert.match(await status(page).textContent() ?? '', /nur eine Figur kann ziehen und schlägt/);
    assert.deepEqual(page.errors, []);
  });

  test('Steg: nur die genaue Augenzahl zählt; die vierte Figur am Floß gewinnt', async () => {
    const page = await phone();
    await duo(page);
    await place(page, [[43, 42, 41, 37], [3, -1, -1, -1]]);
    await roll(page, 5);
    assert.match(await status(page).textContent() ?? '', /Anna würfelt 5 – kein Zug möglich/);
    // Ben ist dran und zieht, dann wieder Anna
    await roll(page, 1);
    await action(page).click();
    await page.locator('#if-board .if-piece[data-pos="4"]').waitFor();
    await roll(page, 3);
    await action(page).click();
    await page.locator('#finish-dialog[open]').waitFor();
    assert.equal(await page.textContent('#winner-line'), 'Anna gewinnt!');
    await page.waitForFunction(() => document.querySelector('#podium li b')?.textContent === '4');
    const rows = await page.$$eval('#podium li', (els) => els.map((el) => el.textContent!.replace(/\s+/g, ' ').trim()));
    assert.equal(rows.length, 2);
    assert.match(rows[0], /🥇.*Anna.*Felder gelaufen.*4$/);
    assert.match(rows[1], /🥈.*Ben.*5 Felder gelaufen.*0$/);
    assert.doesNotMatch(rows.join(' '), /NaN/);
    const state = await shown(page);
    assert.equal(state.phase, 'finished');
    assert.deepEqual(state.ranking.map((r) => r.home), [4, 0]);
    assert.deepEqual(page.errors, []);
  });

  test('online: beide sehen dieselbe Insel, nur wer dran ist, darf würfeln und ziehen', async () => {
    const anna = await phone();
    await createRoom(anna, 'Anna', 'online', 'inselflucht');
    const code = await anna.evaluate(() => (window as unknown as { Sammlung: { roomCode: string } }).Sammlung.roomCode);
    const ben = await phone();
    await ben.goto(`${env.url}/inselflucht?raum=${code}`);
    await ben.fill('#invite-name', 'Ben');
    await ben.press('#invite-name', 'Enter');
    await anna.locator('#seat-list .seat', { hasText: 'Ben' }).waitFor();
    await startGame(anna);
    await ben.locator('#if-board .if-piece').nth(7).waitFor();
    assert.equal(await action(ben).isHidden(), true);
    assert.match(await status(ben).textContent() ?? '', /Anna würfelt/);
    await roll(anna, 6);
    await ben.locator('#if-die .if-cube[aria-label="Würfel zeigt 6"]').waitFor();
    assert.equal(await ben.locator('#if-board .if-piece.can').count(), 0);
    await anna.locator('#if-board .if-piece.can').first().click();
    await ben.locator('#if-board .if-piece[data-pos="0"]').waitFor();
    assert.deepEqual([...anna.errors, ...ben.errors], []);
  });

  test('gegen den Computer: die Gegner würfeln und ziehen von selbst, bis du wieder dran bist', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'solo', 'inselflucht');
    await page.locator('#seat-list .seat').nth(3).waitFor();
    await startGame(page);
    for (const value of [1, 2, 3]) await roll(page, value);
    await page.waitForFunction(() => /Du bist dran/.test(document.querySelector('#if-status')!.textContent ?? ''), null, { timeout: 30_000 });
    assert.deepEqual(page.errors, []);
  });

  test('breiter Bildschirm: Insel links, Mitspielende und Würfel rechts, nichts läuft über', async () => {
    const page = await phone({ viewport: { width: 1100, height: 720 } });
    await duo(page);
    const board = (await page.locator('#if-board').boundingBox())!;
    const panel = (await page.locator('.if-panel').boundingBox())!;
    assert.ok(panel.x >= board.x + board.width, 'das Würfelfeld steht neben der Insel');
    assert.ok(board.y + board.height <= 720, 'die Insel passt ohne Scrollen');
    await noOverflow(page, 'breit');
    assert.deepEqual(page.errors, []);
  });
});
