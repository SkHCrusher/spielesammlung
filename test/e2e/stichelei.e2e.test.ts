// Browser-Tests für „Stichelei“: Ansagen, Bedienen, Stiche, Wertung, verdeckte Hände und die ganze Partie.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { devices, type Page } from 'playwright';
import type { SticheleiGame, SticheleiView } from '../../src/games/stichelei/game.js';
import { broadcast, createRoom, env, phone as newPhone, serverRoom, startGame } from './setup.js';

const phone = (options: Parameters<typeof newPhone>[0] = devices['iPhone 13']) => newPhone(options);
const game = async (page: Page) => (await serverRoom(page)).game as SticheleiGame;
const status = (page: Page) => page.locator('#st-status');
const hand = (page: Page) => page.$$eval('#st-hand .st-card', (els) => els.map((el) => (el as HTMLElement).dataset.card));
const shownState = (page: Page) =>
  page.evaluate(() => (window as unknown as { Sammlung: { room: { game: SticheleiView & { seats: { id: string; name: string }[] } } } }).Sammlung.room.game);
const noOverflow = async (page: Page, where: string) => {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `${where}: ${overflow}px seitlicher Überlauf`);
};

/** Spielt auf dem Server weiter (Menschen sagen 0 an und legen die erste erlaubte Karte), bis `until` gilt. */
async function forward(page: Page, until: (g: SticheleiGame, v: SticheleiView) => boolean) {
  const room = await serverRoom(page);
  const g = room.game as SticheleiGame;
  for (let guard = 0; guard < 5000; guard++) {
    const seat = g.currentSeat();
    const v = g.view(new Set(), seat?.ownerId) as unknown as SticheleiView;
    if (until(g, v) || g.phase !== 'playing') break;
    let error: string | null;
    if (v.stage === 'scored') error = g.move('next', { seatId: g.seats.find((s) => !s.bot)!.id });
    else if (seat!.bot) error = g.botStep();
    else if (v.stage === 'bid') error = g.move('bid', { value: 0 });
    else error = g.move('play', { card: v.playable[0] });
    if (error) throw new Error(error);
  }
  broadcast(room);
}

async function join(page: Page, code: string, name: string) {
  await page.goto(`${env.url}/stichelei?raum=${code}`);
  await page.fill('#invite-name', name);
  await page.press('#invite-name', 'Enter');
  await page.locator('#seat-list .seat', { hasText: name }).waitFor();
}

describe('Stichelei im Browser', () => {
  test('Regal → Spielseite: gegen den Computer oder online, Regeln erklären Ansage und Punkte', async () => {
    const page = await phone();
    await page.goto(env.url);
    const box = page.locator('#shelf .box[data-game="stichelei"]');
    assert.match(await box.textContent() ?? '', /Stichelei.*3–6 Personen/s);
    assert.equal(await box.locator('.st-art .st-card').count(), 3);
    await box.click();
    await page.locator('#modes .mode').first().waitFor();
    assert.deepEqual(await page.$$eval('#modes [data-mode]', (els) => els.map((el) => (el as HTMLElement).dataset.mode)), ['solo', 'online']);
    assert.match(await page.textContent('#rules-inline') ?? '', /bedient.*10 Punkte \+ 5 je Stich/s);
    await noOverflow(page, 'Spielseite');
    assert.deepEqual(page.errors, []);
  });

  test('gegen den Computer: ansagen, ausspielen, Stich und Wertung der ersten Runde', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'solo', 'stichelei');
    await page.locator('#seat-list .seat').nth(3).waitFor();
    assert.equal(await page.locator('#seat-list .seat').count(), 4, 'drei Computer sitzen schon am Tisch');
    // Anna bekommt Sonne 5, der nächste Sonne 9 – Trumpf wird Blatt
    (await game(page)).stackDeck('a5', 'a9', 'b2', 'c3', 'd7');
    await startGame(page);

    assert.match(await page.textContent('#st-info') ?? '', /Runde 1 von 14 · 1 Karte.*Trumpf.*Blatt/s);
    assert.deepEqual(await hand(page), ['a5']);
    assert.equal(await page.locator('#st-hand .st-card:not([disabled])').count(), 0, 'vor der Ansage wird nicht gespielt');
    await status(page).filter({ hasText: 'Du sagst an' }).waitFor();
    assert.deepEqual(await page.$$eval('[data-bid]', (els) => els.map((el) => el.textContent)), ['0', '1']);
    await noOverflow(page, 'Ansage');
    await page.click('[data-bid="1"]');

    // Die Computer sagen an, dann spielt Anna aus
    await page.locator('#st-hand .st-card.ok').waitFor();
    await status(page).filter({ hasText: 'Du bist dran – spiel aus.' }).waitFor();
    assert.match(await page.textContent('.st-player[data-seat]:first-child .st-tally') ?? '', /0\s*\/\s*1/);
    await page.click('#st-hand [data-card="a5"]');

    // Sonne 9 sticht: Anna hat 1 angesagt und 0 gemacht → 5 Punkte Abzug
    await page.locator('#st-result').waitFor();
    assert.deepEqual(await page.$$eval('#st-trick .st-card', (els) => els.map((el) => el.getAttribute('aria-label'))),
      ['Sonne 5', 'Sonne 9', 'Mond 2', 'Stern 3']);
    assert.equal(await page.locator('#st-trick .st-play.won').count(), 1);
    assert.match(await page.textContent('#st-trick .st-play.won') ?? '', /Robbi/);
    assert.match(await status(page).textContent() ?? '', /Stich für Robbi.*Runde 1 ist gewertet/s);
    const row = page.locator('#st-result tbody tr', { hasText: 'Anna' });
    assert.match(await row.textContent() ?? '', /0 \/ 1\s*-5\s*-5/);
    // Robbi hat 0 angesagt und den Stich bekommen; die beiden anderen haben ihre 0 getroffen
    assert.match(await page.locator('#st-result tbody tr.miss', { hasText: 'Robbi' }).textContent() ?? '', /1 \/ 0\s*-5/);
    assert.equal(await page.locator('#st-result tbody tr.hit').count(), 2);
    assert.match(await page.locator('#st-result tbody tr.hit').first().textContent() ?? '', /0 \/ 0\s*\+10\s*10/);
    await noOverflow(page, 'Wertung');

    await page.click('#st-next');
    await page.locator('#st-info', { hasText: 'Runde 2 von 14 · 2 Karten' }).waitFor();
    assert.equal((await hand(page)).length, 2);
    assert.equal(await page.locator('#st-board:not([hidden])').count(), 1, 'Punktetafel ab der ersten gewerteten Runde');
    assert.deepEqual(page.errors, []);
  });

  test('Sonderkarten: der Komet sticht auch den höchsten Trumpf, der Nebel nie; abschaltbar in der Lobby', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'solo', 'stichelei');
    await page.locator('#seat-list .seat').nth(3).waitFor();
    assert.match(await page.textContent('#lobby-settings') ?? '', /Sonderkarten.*Komet & Nebel.*Ohne/s);
    // Anna hält den Kometen, Robbi den höchsten Trumpf, Chip einen Nebel
    (await game(page)).stackDeck('k1', 'a13', 'n1', 'c3', 'a2');
    await startGame(page);
    assert.match(await page.textContent('#st-info') ?? '', /Trumpf.*Sonne/s);
    assert.equal(await page.getAttribute('#st-hand .st-card', 'aria-label'), 'Komet');
    await page.click('[data-bid="1"]');
    await page.locator('#st-hand .st-card.ok').waitFor();
    await page.click('#st-hand [data-card="k1"]');
    await page.locator('#st-result').waitFor();
    assert.deepEqual(await page.$$eval('#st-trick .st-card', (els) => els.map((el) => el.getAttribute('aria-label'))),
      ['Komet', 'Sonne 13', 'Nebel', 'Stern 3']);
    assert.match(await page.textContent('#st-trick .st-play.won') ?? '', /Anna/);
    assert.match(await status(page).textContent() ?? '', /Stich für dich/);
    assert.match(await page.locator('#st-result tbody tr', { hasText: 'Anna' }).textContent() ?? '', /1 \/ 1\s*\+15/);
    // Namen sitzen mittig unter ihrer Karte, das Trumpf-Zeichen mittig auf der kleinen Karte
    const centred = await page.$$eval('#st-trick .st-play', (els) => els.map((el) => {
      const card = el.querySelector('.st-card')!.getBoundingClientRect();
      const who = el.querySelector('.st-who')!.getBoundingClientRect();
      return { off: Math.abs((card.left + card.right) / 2 - (who.left + who.right) / 2), height: who.height };
    }));
    for (const c of centred) assert.ok(c.off <= 1 && c.height <= 22, JSON.stringify(c));
    const mini = await page.$eval('.st-trump .st-card', (el) => {
      const card = el.getBoundingClientRect();
      const glyph = el.querySelector('svg')!.getBoundingClientRect();
      return { x: (glyph.left + glyph.right) / 2 - (card.left + card.right) / 2, y: (glyph.top + glyph.bottom) / 2 - (card.top + card.bottom) / 2 };
    });
    assert.ok(Math.abs(mini.x) <= 1 && Math.abs(mini.y) <= 1, `Trumpf-Zeichen nicht mittig: ${JSON.stringify(mini)}`);
    assert.deepEqual(page.errors, []);

    // Wird ein Komet aufgedeckt, gibt es keinen Trumpf – die Karte bleibt trotzdem oben zu sehen
    const blank = await phone();
    await createRoom(blank, 'Cleo', 'solo', 'stichelei');
    await blank.locator('#seat-list .seat').nth(3).waitFor();
    (await game(blank)).stackDeck('a5', 'a9', 'b2', 'c3', 'n2', 'k1');
    await startGame(blank);
    assert.match(await blank.textContent('#st-info .st-trump') ?? '', /Ohne Trumpf/);
    assert.deepEqual(await blank.$$eval('#st-info .st-trump .st-card', (els) => els.map((el) => el.getAttribute('aria-label'))), ['Nebel', 'Komet']);
    const overflow = await blank.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 0, `${overflow}px seitlicher Überlauf`);
    assert.deepEqual(blank.errors, []);

    // Ohne Sonderkarten: der Stapel hat nur Farbkarten
    const plain = await phone();
    await createRoom(plain, 'Ben', 'solo', 'stichelei');
    await plain.locator('#seat-list .seat').nth(3).waitFor();
    await plain.locator('#lobby-settings button', { hasText: 'Ohne' }).click();
    await plain.locator('#lobby-settings button.on', { hasText: 'Ohne' }).waitFor();
    await startGame(plain);
    assert.equal((await shownState(plain)).specials, false);
    assert.deepEqual(plain.errors, []);
  });

  test('online: Hände bleiben verdeckt, bedienen ist Pflicht, Trumpf sticht', async () => {
    const anna = await phone();
    const ben = await phone(devices['Pixel 7']);
    const cleo = await phone();
    await createRoom(anna, 'Anna', 'online', 'stichelei');
    const code = await anna.evaluate(() => (window as unknown as { Sammlung: { roomCode: string } }).Sammlung.roomCode);
    await join(ben, code, 'Ben');
    await join(cleo, code, 'Cleo');
    await anna.locator('#seat-list .seat', { hasText: 'Cleo' }).waitFor();
    (await game(anna)).stackDeck('d1', 'd2', 'd3', 'd4');
    await startGame(anna);

    // Runde 1 über die Oberfläche: jede/r sagt an und legt die eine Karte
    for (const page of [anna, ben, cleo]) {
      await page.locator('[data-bid="0"]').waitFor();
      await page.click('[data-bid="0"]');
    }
    await status(ben).filter({ hasText: 'Anna spielt aus' }).waitFor();
    assert.equal(await ben.locator('#st-hand .st-card:not([disabled])').count(), 0, 'wer nicht dran ist, kann nichts legen');
    for (const page of [anna, ben, cleo]) {
      await page.locator('#st-hand .st-card.ok').waitFor();
      await page.locator('#st-hand .st-card.ok').click();
    }
    await cleo.locator('#st-result').waitFor();

    // Runde 2 (Anna gibt): Ben Sonne 9 + Stern 2, Cleo Mond 8 + Stern 4, Anna Sonne 5 + Mond 3; Trumpf Stern
    (await game(anna)).stackDeck('a9', 'b8', 'a5', 'c2', 'c4', 'b3', 'c9');
    await cleo.click('#st-next');
    for (const page of [ben, cleo, anna]) {
      await page.locator('[data-bid="0"]').waitFor();
      await page.click('[data-bid="0"]');
    }
    assert.deepEqual(await hand(anna), ['a5', 'b3']);
    assert.deepEqual(await hand(ben), ['a9', 'c2']);
    // Fremde Karten kommen gar nicht erst im Browser an
    const forAnna = await shownState(anna);
    const [a, b] = forAnna.seats.map((s) => s.id);
    assert.deepEqual(forAnna.hands[a].cards, ['a5', 'b3']);
    assert.deepEqual(forAnna.hands[b], { count: 2, cards: null });
    assert.doesNotMatch(await anna.content(), /data-card="(a9|c2|b8|c4)"/);

    await ben.click('#st-hand [data-card="a9"]');
    // Cleo hat keine Sonne: alles erlaubt – sie trumpft
    await cleo.locator('#st-hand .st-card.ok').first().waitFor();
    assert.equal(await cleo.locator('#st-hand .st-card.ok').count(), 2);
    await cleo.click('#st-hand [data-card="c4"]');
    // Anna muss Sonne bedienen: Mond 3 ist gesperrt
    await anna.locator('#st-hand [data-card="a5"].ok').waitFor();
    assert.equal(await anna.locator('#st-hand [data-card="b3"].no[disabled]').count(), 1);
    await anna.click('#st-hand [data-card="a5"]');

    await status(cleo).filter({ hasText: 'Stich für dich' }).waitFor();
    await status(anna).filter({ hasText: 'Stich für Cleo' }).waitFor();
    assert.match(await anna.textContent('.st-player.on') ?? '', /Cleo/, 'wer sticht, spielt aus');
    assert.match(await anna.textContent('.st-player.on .st-tally') ?? '', /1\s*\/\s*0/);
    assert.equal(await anna.locator('.st-player.on .st-tally.over').count(), 1, 'mehr Stiche als angesagt');
    for (const page of [anna, ben, cleo]) assert.deepEqual(page.errors, []);
  });

  test('lange Runde auf kleinem Handy: zehn Karten passen ohne seitliches Scrollen, erlaubte sind antippbar', async () => {
    const page = await phone(devices['iPhone SE']);
    await createRoom(page, 'Anna', 'solo', 'stichelei');
    await page.locator('#seat-list .seat').nth(3).waitFor();
    await startGame(page);
    await forward(page, (_g, v) => v.round === 10 && v.stage === 'play' && !_g.currentSeat()!.bot);
    await page.locator('#st-info', { hasText: 'Runde 10 von 14 · 10 Karten' }).waitFor();
    await page.locator('#st-hand .st-card.ok').first().waitFor();
    assert.equal((await hand(page)).length, 10);
    await noOverflow(page, 'zehn Karten');
    const sizes = await page.$$eval('#st-hand .st-card.ok', (els) => els.map((el) => {
      const r = el.getBoundingClientRect();
      return { w: r.width, h: r.height, inside: r.left >= 0 && r.right <= window.innerWidth };
    }));
    assert.ok(sizes.length > 0);
    for (const s of sizes) assert.ok(s.inside && s.w >= 44 && s.h >= 60, `Karte ${JSON.stringify(s)}`);
    await page.locator('#st-hand .st-card.ok').first().click();
    await page.waitForFunction(() => document.querySelectorAll('#st-hand .st-card').length === 9);
    assert.deepEqual(page.errors, []);
  });

  test('ganze Partie bis zum Ergebnis: letzter Stich bleibt kurz liegen, dann die Rangliste', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'solo', 'stichelei');
    await page.locator('#seat-list .seat').nth(3).waitFor();
    assert.equal((await game(page)).setSetting('runden', 5), null);
    await startGame(page);
    // bis zur letzten Karte der letzten Runde auf dem Server, den Schluss über die Oberfläche
    await forward(page, (g, v) => v.round === 5 && v.stage === 'play' && !g.currentSeat()!.bot && v.hands[g.currentSeat()!.id].count === 1);
    await page.locator('#st-hand .st-card.ok').waitFor();
    await page.locator('#st-hand .st-card.ok').click();
    await page.locator('#finish-dialog[open]').waitFor();
    assert.equal(await page.locator('#podium li').count(), 4);
    const totals = (await shownState(page)).ranking.map((r) => r.total);
    assert.deepEqual(totals, [...totals].sort((x, y) => y - x));
    assert.equal(await page.locator('#st-result tbody tr').count(), 4, 'die letzte Runde steht noch da');
    assert.deepEqual(page.errors, []);
  });
});
