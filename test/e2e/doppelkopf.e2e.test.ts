// Browser-Tests für „Doppelkopf“: Parteien, Bedienen, Stiche, Abrechnung, verdeckte Hände und die ganze Partie.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { devices, type Page } from 'playwright';
import type { Card, DoppelkopfGame, DoppelkopfView } from '../../src/games/doppelkopf/game.js';
import { broadcast, createRoom, env, joinRoom, phone as newPhone, serverRoom, startGame } from './setup.js';

const phone = (options: Parameters<typeof newPhone>[0] = devices['iPhone 13']) => newPhone(options);
const game = async (page: Page) => (await serverRoom(page)).game as DoppelkopfGame;
const status = (page: Page) => page.locator('#dk-status');
const hand = (page: Page) => page.$$eval('#dk-hand .dk-card', (els) => els.map((el) => (el as HTMLElement).dataset.card));
const allowed = (page: Page) => page.$$eval('#dk-hand .dk-card:not([disabled])', (els) => els.map((el) => (el as HTMLElement).dataset.card));
const shownState = (page: Page) =>
  page.evaluate(() => (window as unknown as { Sammlung: { room: { game: DoppelkopfView & { seats: { id: string; name: string }[] } } } }).Sammlung.room.game);
const noOverflow = async (page: Page, where: string) => {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `${where}: ${overflow}px seitlicher Überlauf`);
};
const play = async (page: Page, card: Card) => page.click(`#dk-hand [data-card="${card}"]`);

// Vier feste Hände (Platz 1 bis 4): Platz 1 und 2 halten je eine Kreuz-Dame, Platz 4 hat kein Kreuz als Farbe.
const HANDS: Card[][] = [
  ['CQa', 'HTa', 'DAa', 'DJa', 'D9a', 'CAa', 'CTa', 'CKa', 'SAa', 'STa', 'HAa', 'HKa'],
  ['CQb', 'HTb', 'DAb', 'DJb', 'D9b', 'CAb', 'CTb', 'CKb', 'SAb', 'STb', 'HAb', 'HKb'],
  ['SQa', 'SQb', 'HQa', 'HQb', 'DQa', 'DQb', 'C9a', 'C9b', 'S9a', 'S9b', 'H9a', 'H9b'],
  ['CJa', 'CJb', 'SJa', 'SJb', 'HJa', 'HJb', 'DTa', 'DTb', 'DKa', 'DKb', 'SKa', 'SKb'],
];
/** Legt die Hände für das nächste Austeilen fest (Platz 1 sitzt links vom ersten Geber). */
async function stack(page: Page, hands: Card[][]) {
  const deck: Card[] = [];
  for (let i = 0; i < 12; i++) for (const h of hands) deck.push(h[i]);
  (await game(page)).stackDeck(...deck);
}

/** Spielt auf dem Server weiter (jede Person legt ihre erste erlaubte Karte), bis `until` gilt. */
async function forward(page: Page, until: (v: DoppelkopfView, g: DoppelkopfGame) => boolean) {
  const room = await serverRoom(page);
  const g = room.game as DoppelkopfGame;
  for (let guard = 0; guard < 2000; guard++) {
    const seat = g.currentSeat();
    const v = g.view(new Set(), seat?.ownerId ?? g.seats.find((s) => !s.bot)!.ownerId) as unknown as DoppelkopfView;
    if (until(v, g) || g.phase !== 'playing') break;
    let error: string | null;
    if (v.stage === 'scored') error = g.move('next', { seatId: g.seats.find((s) => !s.bot)!.id });
    else if (seat!.bot) error = g.botStep();
    else error = g.move('play', { card: v.playable[0] });
    if (error) throw new Error(error);
  }
  broadcast(room);
}

describe('Doppelkopf im Browser', () => {
  test('Regal → Spielseite: zu viert, gegen den Computer oder online, Regeln erklären Parteien und Trumpf', async () => {
    const page = await phone();
    await page.goto(env.url);
    const box = page.locator('#shelf .box[data-game="doppelkopf"]');
    assert.match(await box.textContent() ?? '', /Doppelkopf.*4 Personen/s);
    assert.equal(await box.locator('.dk-art .dk-card').count(), 3);
    // Farben wie gewohnt: Kreuz schwarz, Herz rot
    const ink = (suit: string) => box.locator(`.dk-art .dk-card.s-${suit} svg`).first().evaluate((el) => getComputedStyle(el).color);
    assert.equal(await ink('C'), 'rgb(29, 37, 48)');
    assert.equal(await ink('H'), 'rgb(198, 47, 63)');
    await box.click();
    await page.locator('#modes .mode').first().waitFor();
    assert.deepEqual(await page.$$eval('#modes [data-mode]', (els) => els.map((el) => (el as HTMLElement).dataset.mode)), ['solo', 'online']);
    assert.match(await page.textContent('#rules-inline') ?? '', /Kreuz-Dame.*Herz-Zehnen.*Re gewinnt mit 121/s);
    await noOverflow(page, 'Spielseite');
    assert.deepEqual(page.errors, []);
  });

  test('Gegen den Computer: zwölf Karten, Hochzeit wird angezeigt, Abrechnung und nächstes Spiel', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'solo', 'doppelkopf');
    assert.equal(await page.locator('#seat-list .seat').count(), 4);
    // Anna bekommt beide Kreuz-Damen
    const hands = HANDS.map((h) => [...h]);
    hands[0][4] = 'CQb';
    hands[1][0] = 'D9a';
    await stack(page, hands);
    await startGame(page);

    assert.equal((await hand(page)).length, 12);
    assert.match(await page.textContent('#dk-info') ?? '', /Spiel 1 von 8.*Hochzeit/s);
    // Die Hochzeit steht deutlich über dem Tisch und wird zusätzlich gemeldet
    assert.match(await page.textContent('#dk-wedding') ?? '', /Hochzeit: Du hältst beide Kreuz-Damen\. Wer außer dir als Erste\/r einen der ersten drei Stiche gewinnt, spielt mit dir\./);
    await page.locator('.toast', { hasText: 'Hochzeit: Du hältst beide Kreuz-Damen' }).waitFor();
    assert.match(await page.textContent('#dk-hand .dk-mine') ?? '', /du hältst beide Kreuz-Damen \(Hochzeit\)/);
    assert.match(await page.textContent('#dk-hand .dk-mine') ?? '', /Du spielst Re/);
    assert.equal(await page.locator('#dk-players .dk-party.re').count(), 1);
    assert.equal(await page.locator('#dk-players .dk-party.unknown').count(), 3);
    assert.match(await status(page).textContent() ?? '', /Du bist dran – spiel aus/);
    assert.equal((await allowed(page)).length, 12);
    await noOverflow(page, 'Spiel');

    await play(page, 'CAa');
    await page.waitForFunction(() => document.querySelectorAll('#dk-hand .dk-card').length === 11);

    await forward(page, (v) => v.stage === 'scored');
    await page.locator('#dk-result').waitFor();
    const state = await shownState(page);
    const result = state.history[0];
    assert.equal(result.eyes.re + result.eyes.kontra, 240);
    assert.match(await page.textContent('#dk-result') ?? '', new RegExp(`${result.eyes.re} Augen.*${result.eyes.kontra} Augen.*Spielwert`, 's'));
    assert.equal(await page.locator('#dk-hand .dk-card').count(), 0);
    await noOverflow(page, 'Abrechnung');

    await page.click('#dk-next');
    await page.locator('#dk-info', { hasText: 'Spiel 2 von 8' }).waitFor();
    await page.waitForFunction(() => document.querySelectorAll('#dk-hand .dk-card').length >= 11);
    assert.equal(await page.locator('#dk-board').isVisible(), true);
    assert.deepEqual(page.errors, []);
  });

  test('Hochzeit eines anderen: angesagt, sobald ausgeteilt ist – und gemeldet, wer mitspielt', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'solo', 'doppelkopf');
    // Der zweite Platz (Computer) bekommt beide Kreuz-Damen
    const hands = HANDS.map((h) => [...h]);
    hands[1][4] = 'CQa';
    hands[0][0] = 'D9b';
    await stack(page, hands);
    await startGame(page);
    const holder = (await shownState(page)).seats[1].name;
    await page.locator('#dk-wedding', { hasText: `Hochzeit: ${holder} hält beide Kreuz-Damen. Wer als Erste/r einen der ersten drei Stiche gewinnt, spielt mit ${holder}.` }).waitFor();
    await page.locator('.toast', { hasText: `${holder} hält beide Kreuz-Damen` }).waitFor();
    assert.match(await page.textContent('#dk-hand .dk-mine') ?? '', new RegExp(`Gewinnst du einen der ersten drei Stiche, spielst du mit ${holder}`));
    assert.equal(await page.locator(`#dk-players [data-seat="${(await shownState(page)).seats[1].id}"] .dk-party.re`).count(), 1, 'wer die Hochzeit hat, ist bekannt');
    await noOverflow(page, 'Hochzeit');
    // Bis feststeht, wer mitspielt (oder dass es ein Alleingang wird)
    await forward(page, (v) => !v.wedding!.open);
    // Der Server ist schon so weit – warten, bis es auch auf dem Gerät angekommen ist
    let w = (await shownState(page)).wedding!;
    for (let i = 0; i < 200 && w.open; i++) {
      await page.waitForTimeout(50);
      w = (await shownState(page)).wedding!;
    }
    assert.equal(w.open, false);
    const me = (await shownState(page)).seats[0].id;
    const expected = w.solo ? `Hochzeit ohne Partner: ${holder} spielt allein gegen alle`
      : w.partnerSeatId === me ? `Du hast den Stich gewonnen – du spielst mit ${holder} (Re).`
      : `${holder} und ${(await shownState(page)).seats.find((s) => s.id === w.partnerSeatId)!.name} spielen zusammen (Re).`;
    await page.locator('#dk-wedding', { hasText: expected }).waitFor();
    await page.locator('.toast', { hasText: expected }).waitFor();
    assert.equal(await page.locator('#dk-players .dk-party.unknown').count(), 0, 'jetzt kennen alle die Parteien');
    assert.deepEqual(page.errors, []);
  });

  test('Online zu viert: Hände bleiben verdeckt, Bedienen sperrt Karten, Kreuz-Damen zeigen die Parteien, Partie bis zur Siegerehrung', async () => {
    const [anna, ben, cleo, dora] = [await phone(), await phone(), await phone(), await phone()];
    await createRoom(anna, 'Anna', 'online', 'doppelkopf');
    await joinRoom(ben, anna, 'Ben');
    await joinRoom(cleo, anna, 'Cleo');
    await joinRoom(dora, anna, 'Dora');
    await anna.click('#lobby-settings [data-setting="spiele"][data-value="4"]');
    await anna.locator('#lobby-settings [data-setting="spiele"][data-value="4"].on').waitFor();
    // Sonderpunkte lassen sich abschalten: klassische Abrechnung
    assert.match(await anna.textContent('#lobby-settings') ?? '', /Sonderpunkte.*Mit \(Fuchs, Doppelkopf, Karlchen\).*Ohne \(klassisch\)/s);
    await anna.click('#lobby-settings [data-setting="sonder"][data-value="0"]');
    await anna.locator('#lobby-settings [data-setting="sonder"][data-value="0"].on').waitFor();
    // Die Stärke der Computer-Spieler ist wählbar; „Mittel“ ist voreingestellt
    assert.match(await anna.textContent('#lobby-settings') ?? '', /Computer-Spieler.*Leicht.*Mittel.*Stark/s);
    await anna.locator('#lobby-settings [data-setting="computer"][data-value="1"].on').waitFor();
    await anna.click('#lobby-settings [data-setting="computer"][data-value="2"]');
    await anna.locator('#lobby-settings [data-setting="computer"][data-value="2"].on').waitFor();
    await stack(anna, HANDS);
    await startGame(anna);
    for (const p of [ben, cleo, dora]) await p.locator('#dk-hand .dk-card').first().waitFor();

    // Jedes Gerät kennt nur die eigenen Karten und die eigene Partei
    assert.deepEqual([...await hand(ben)].sort(), [...HANDS[1]].sort());
    const seen = await shownState(ben);
    const [a, b, c, d] = seen.seats.map((s) => s.id);
    assert.equal(seen.hands[a].cards, null);
    assert.equal(seen.hands[a].count, 12);
    assert.deepEqual(seen.parties, { [a]: null, [b]: 're', [c]: null, [d]: null });
    assert.match(await cleo.textContent('#dk-hand .dk-mine') ?? '', /Du spielst Kontra/);
    assert.equal(await cleo.locator('#dk-players .dk-party.unknown').count(), 3);
    assert.equal((await allowed(ben)).length, 0);

    // Anna spielt Kreuz aus: Ben muss bedienen, Dora hat kein Kreuz und darf alles legen
    assert.match(await status(ben).textContent() ?? '', /Anna spielt aus/);
    await play(anna, 'CAa');
    await status(ben).filter({ hasText: 'Kreuz bedienen' }).waitFor();
    assert.deepEqual((await allowed(ben)).sort(), ['CAb', 'CKb', 'CTb']);
    assert.equal(await ben.locator('#dk-hand [data-card="HTb"]').isDisabled(), true);
    await play(ben, 'CTb');
    await status(cleo).filter({ hasText: 'Kreuz bedienen' }).waitFor();
    await play(cleo, 'C9a');
    await status(dora).filter({ hasText: 'du kannst nicht bedienen' }).waitFor();
    assert.equal((await allowed(dora)).length, 12);
    await play(dora, 'SKa');

    // Das erste Ass gewinnt den Stich: 11 + 10 + 0 + 4 Augen
    await status(anna).filter({ hasText: 'Stich für dich (25 Augen)' }).waitFor();
    await status(ben).filter({ hasText: 'Stich für Anna (25 Augen)' }).waitFor();
    assert.equal(await ben.locator('#dk-trick .dk-play.won [data-face="CA"]').count(), 1);
    assert.match(await ben.textContent(`#dk-players [data-seat="${a}"] .dk-tricks`) ?? '', /1 Stich/);

    // Mit den Kreuz-Damen zeigen sich die Parteien
    await play(anna, 'CQa');
    await status(ben).filter({ hasText: 'Trumpf bedienen' }).waitFor();
    assert.equal(await cleo.locator(`#dk-players [data-seat="${a}"] .dk-party.re`).count(), 1);
    assert.equal(await cleo.locator('#dk-players .dk-party.unknown').count(), 2);
    assert.deepEqual((await allowed(ben)).sort(), ['CQb', 'D9b', 'DAb', 'DJb', 'HTb']);
    await play(ben, 'CQb');
    await status(cleo).filter({ hasText: 'Trumpf bedienen' }).waitFor();
    assert.equal(await cleo.locator('#dk-players .dk-party.unknown').count(), 0);
    assert.equal(await cleo.locator('#dk-players .dk-party.kontra').count(), 2);
    await noOverflow(cleo, 'Spiel');

    // Spiel zu Ende: Abrechnung auf allen Geräten, jede Person darf weiterklicken
    await forward(anna, (v) => v.stage === 'scored');
    for (const p of [anna, dora]) await p.locator('#dk-result').waitFor();
    const result = (await shownState(dora)).history[0];
    assert.equal(result.eyes.re + result.eyes.kontra, 240);
    assert.deepEqual([...result.re].sort(), [a, b].sort());
    assert.equal(result.delta[a] + result.delta[b] + result.delta[c] + result.delta[d], 0);
    assert.match(await dora.textContent('#dk-result h3') ?? '', new RegExp(`Spiel 1: ${result.winner === 're' ? 'Re' : 'Kontra'} gewinnt`));
    assert.equal(await dora.locator('#dk-result .dk-lines li').count(), result.lines.length + 1);
    assert.ok(result.lines.every((l) => /^(Gewonnen|Gegen die Alten|Keine (90|60|30)|Schwarz)$/.test(l.text)), JSON.stringify(result.lines));
    assert.match(await dora.textContent('#dk-info') ?? '', /ohne Sonderpunkte/);
    await noOverflow(dora, 'Abrechnung');
    await dora.click('#dk-next');
    await anna.locator('#dk-info', { hasText: 'Spiel 2 von 4' }).waitFor();
    assert.equal((await hand(anna)).length, 12);

    // Bis zum Ende der Partie
    await forward(anna, () => false);
    await anna.locator('#finish-dialog[open]').waitFor();
    assert.equal(await anna.locator('#podium li').count(), 4);
    const end = await shownState(anna);
    assert.equal(end.history.length, 4);
    assert.equal(Object.values(end.scores).reduce((sum, n) => sum + n, 0), 0);
    for (const p of [anna, ben, cleo, dora]) assert.deepEqual(p.errors, []);
  });
});
