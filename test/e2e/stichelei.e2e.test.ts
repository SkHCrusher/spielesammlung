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
    else if (v.stage === 'trump') error = g.move('trump', { suit: 'a' });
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
    assert.match(await page.textContent('#rules-inline') ?? '', /bedient.*20 Punkte \+ 10 je Stich/s);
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

    assert.match(await page.textContent('#st-info') ?? '', /Runde 1 von 15 · 1 Karte.*Trumpf.*Blatt/s);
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

    // Sonne 9 sticht: Anna hat 1 angesagt und 0 gemacht → 10 Punkte Abzug
    await page.locator('#st-result').waitFor();
    const shown = await shownState(page);
    assert.deepEqual(shown.lastTrick?.plays.map((p) => p.card), ['a5', 'a9', 'b2', 'c3']);
    assert.equal(shown.seats.find((s) => s.id === shown.lastTrick?.winnerSeatId)?.name, 'Robbi');
    // Der Stich bleibt kurz liegen und wird dann abgeräumt – der Tisch ist frei für die nächste Runde
    await page.waitForFunction(() => document.querySelectorAll('#st-trick .st-play').length === 0);
    assert.equal(await page.locator('#st-trick .st-empty').count(), 1);
    assert.match(await status(page).textContent() ?? '', /Stich für Robbi.*Runde 1 ist gewertet/s);
    const row = page.locator('#st-result tbody tr', { hasText: 'Anna' });
    assert.match(await row.textContent() ?? '', /0 \/ 1\s*-10\s*-10/);
    // Robbi hat 0 angesagt und den Stich bekommen; die beiden anderen haben ihre 0 getroffen
    assert.match(await page.locator('#st-result tbody tr.miss', { hasText: 'Robbi' }).textContent() ?? '', /1 \/ 0\s*-10/);
    assert.equal(await page.locator('#st-result tbody tr.hit').count(), 2);
    assert.match(await page.locator('#st-result tbody tr.hit').first().textContent() ?? '', /0 \/ 0\s*\+20\s*20/);
    await noOverflow(page, 'Wertung');

    await page.click('#st-next');
    await page.locator('#st-info', { hasText: 'Runde 2 von 15 · 2 Karten' }).waitFor();
    assert.equal((await hand(page)).length, 2);
    assert.equal(await page.locator('#st-hand .st-card.deal').count(), 2, 'die neue Hand wird ausgeteilt');
    assert.equal(await page.locator('#st-trick .st-play').count(), 0);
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
    const shown = await shownState(page);
    assert.deepEqual(shown.lastTrick?.plays.map((p) => p.card), ['k1', 'a13', 'n1', 'c3']);
    assert.equal(shown.seats.find((s) => s.id === shown.lastTrick?.winnerSeatId)?.name, 'Anna');
    assert.match(await status(page).textContent() ?? '', /Stich für dich/);
    assert.match(await page.locator('#st-result tbody tr', { hasText: 'Anna' }).textContent() ?? '', /1 \/ 1\s*\+30/);
    // Das Trumpf-Zeichen sitzt mittig auf der kleinen Karte
    const mini = await page.$eval('.st-trump .st-card', (el) => {
      const card = el.getBoundingClientRect();
      const glyph = el.querySelector('svg')!.getBoundingClientRect();
      return { x: (glyph.left + glyph.right) / 2 - (card.left + card.right) / 2, y: (glyph.top + glyph.bottom) / 2 - (card.top + card.bottom) / 2 };
    });
    assert.ok(Math.abs(mini.x) <= 1 && Math.abs(mini.y) <= 1, `Trumpf-Zeichen nicht mittig: ${JSON.stringify(mini)}`);
    assert.deepEqual(page.errors, []);

    // Komet aufgedeckt und „Ohne Trumpf“ eingestellt: kein Trumpf – die Karte bleibt trotzdem oben zu sehen
    const blank = await phone();
    await createRoom(blank, 'Cleo', 'solo', 'stichelei');
    await blank.locator('#seat-list .seat').nth(3).waitFor();
    assert.match(await blank.textContent('#lobby-settings') ?? '', /Komet als Trumpfkarte.*Geber wählt Trumpf.*Ohne Trumpf/s);
    await blank.locator('#lobby-settings button', { hasText: 'Ohne Trumpf' }).click();
    await blank.locator('#lobby-settings button.on', { hasText: 'Ohne Trumpf' }).waitFor();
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
    await plain.locator('#lobby-settings button', { hasText: /^Ohne$/ }).click();
    await plain.locator('#lobby-settings button.on', { hasText: /^Ohne$/ }).waitFor();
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
    // Der Name sitzt mittig unter der gelegten Karte
    await anna.locator('#st-trick .st-play').waitFor();
    await anna.waitForFunction(() => document.querySelector('#st-trick .st-play')!.getAnimations({ subtree: true }).every((a) => a.playState === 'finished'));
    const centred = await anna.$eval('#st-trick .st-play', (el) => {
      const card = el.querySelector('.st-card')!.getBoundingClientRect();
      const who = el.querySelector('.st-who')!.getBoundingClientRect();
      return { off: Math.abs((card.left + card.right) / 2 - (who.left + who.right) / 2), height: who.height };
    });
    assert.ok(centred.off <= 1 && centred.height <= 22, JSON.stringify(centred));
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
    // Der Stich wird abgeräumt; spielt Cleo vorher schon aus, liegt sofort nur ihre neue Karte
    await ben.waitForFunction(() => document.querySelectorAll('#st-trick .st-play').length === 0);
    assert.match(await status(ben).textContent() ?? '', /Stich für Cleo/, 'wer gestochen hat, steht weiter da');
    await cleo.locator('#st-hand .st-card.ok').click();
    await anna.waitForFunction(() => document.querySelectorAll('#st-trick .st-play').length === 1);
    for (const page of [anna, ben, cleo]) assert.deepEqual(page.errors, []);
  });

  test('online: wer ansagen muss, ist weg – niemand sagt für ihn an, alle warten', async () => {
    const anna = await phone();
    const ben = await phone(devices['Pixel 7']);
    await createRoom(anna, 'Anna', 'online', 'stichelei');
    const code = await anna.evaluate(() => (window as unknown as { Sammlung: { roomCode: string } }).Sammlung.roomCode);
    await join(ben, code, 'Ben');
    const cleo = await phone();
    await join(cleo, code, 'Cleo');
    await anna.locator('#seat-list .seat', { hasText: 'Cleo' }).waitFor();
    await startGame(anna);
    // Anna sagt als Erste an, dann wäre Ben dran – der ist inzwischen weg
    await anna.locator('[data-bid="0"]').waitFor();
    await ben.context().close();
    await anna.locator('.st-seat.away, #st-players :text("Ben")').first().waitFor();
    await anna.click('[data-bid="0"]');
    await cleo.locator('#away-veil').waitFor();
    assert.equal(await cleo.locator('[data-bid]').count(), 0);
    // Ben ist mit der Ansage dran, aber nicht da: Anna bekommt keine Ansage-Knöpfe, sondern den Wartebildschirm
    await anna.locator('#away-veil').waitFor();
    assert.equal(await anna.textContent('#away-title'), 'Ben ist gerade nicht da');
    assert.equal(await anna.locator('[data-bid], [data-suit], #st-hand .st-card:not([disabled])').count(), 0);
    // Auch am Server vorbei geht nichts
    const g = await game(anna);
    const seats = g.seats.map((s) => s.ownerId);
    assert.equal(g.canControl(seats[0], new Set([seats[0]]), {}), false);
    assert.deepEqual(anna.errors, []);
  });

  test('Kartenrahmen: jede Farbkarte hat ihren Rahmen – in der Hand, abgedunkelt, im Stich und beim Gewinnerleuchten', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'solo', 'stichelei');
    await startGame(page);
    await forward(page, (g, v) => v.round === 4 && v.stage === 'play' && !g.currentSeat()!.bot && v.trick.length > 0);
    await page.locator('#st-hand .st-card.ok').first().waitFor();
    const frames = (selector: string) => page.$$eval(selector, (els) => els.map((el) => {
      const outer = getComputedStyle(el, '::before');
      const inner = getComputedStyle(el, '::after');
      return { special: el.classList.contains('st-special'), outer: parseFloat(outer.borderTopWidth) || 0, inner: inner.content === 'none' ? 0 : parseFloat(inner.borderTopWidth) || 0 };
    }));
    const check = async (selector: string) => {
      const list = await frames(selector);
      assert.ok(list.length > 0, selector);
      for (const f of list) {
        assert.ok(f.outer >= 1, `${selector}: Kartenrand fehlt`);
        if (!f.special) assert.ok(f.inner >= 1, `${selector}: Farbrahmen fehlt`);
      }
    };
    await check('#st-hand .st-card');
    await check('#st-trick .st-card');
    await page.locator('#st-hand .st-card.ok').first().click();
    await page.locator('.st-play.won .st-card').waitFor();
    await check('.st-play.won .st-card');
    assert.deepEqual(page.errors, []);
  });

  test('Komet als Trumpfkarte: wer gibt, wählt die Farbe; die Ansagen dürfen nicht aufgehen', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'solo', 'stichelei');
    await page.locator('#seat-list .seat').nth(3).waitFor();
    assert.match(await page.textContent('#lobby-settings') ?? '', /Ansagen.*Frei.*Gehen nie auf.*Gehen auf/s);
    await page.locator('#lobby-settings button', { hasText: 'Gehen nie auf' }).click();
    await page.locator('#lobby-settings button.on', { hasText: 'Gehen nie auf' }).waitFor();
    (await game(page)).stackDeck('a5', 'a9', 'b2', 'c3', 'd7');
    await startGame(page);
    await forward(page, (_g, v) => v.stage === 'scored');
    await page.locator('#st-next').waitFor();
    // Runde 2: Anna gibt und bekommt Stern 9 und Stern 12 – aufgedeckt wird ein Komet
    (await game(page)).stackDeck('a2', 'a3', 'a4', 'c9', 'b2', 'b3', 'b4', 'c12', 'k1');
    await page.click('#st-next');
    await status(page).filter({ hasText: 'du gibst und wählst den Trumpf' }).waitFor();
    assert.match(await page.textContent('#st-info .st-trump') ?? '', /Trumpf wird gewählt/);
    assert.deepEqual(await page.$$eval('[data-suit]', (els) => els.map((el) => el.textContent?.trim())), ['Sonne', 'Mond', 'Stern', 'Blatt']);
    assert.equal(await page.locator('[data-bid]').count(), 0, 'angesagt wird erst danach');
    await noOverflow(page, 'Trumpfwahl');
    await page.click('[data-suit="c"]');
    await page.locator('#st-info .st-trump.chosen', { hasText: 'Stern' }).waitFor();
    assert.deepEqual(await page.$$eval('#st-info .st-trump .st-card', (els) => els.map((el) => el.getAttribute('aria-label'))), ['Komet']);

    // Die Computer sagen an, Anna zuletzt: Die Zahl, mit der es aufginge, ist gesperrt
    await page.locator('#st-bid').waitFor();
    const v = await shownState(page);
    const rest = 2 - Object.values(v.bids).reduce((sum: number, b) => sum + (b ?? 0), 0);
    assert.ok(rest >= 0 && rest <= 2, `Rest ${rest}`);
    assert.deepEqual(v.bidOptions, [0, 1, 2].filter((n) => n !== rest));
    assert.deepEqual(await page.$$eval('[data-bid]:disabled', (els) => els.map((el) => el.textContent)), [String(rest)]);
    assert.match(await page.textContent('#st-rule') ?? '', new RegExp(`dürfen nicht aufgehen – ${rest} geht für dich nicht`));
    await page.locator(`[data-bid="${rest}"]`).click({ force: true });
    assert.equal((await shownState(page)).stage, 'bid', 'die gesperrte Zahl lässt sich nicht ansagen');
    await page.click(`[data-bid="${v.bidOptions[0]}"]`);
    await status(page).filter({ hasText: /spielt aus|spiel aus|ist dran|Du bist dran/ }).waitFor();
    assert.equal((await shownState(page)).stage, 'play');
    assert.deepEqual(page.errors, []);
  });

  test('lange Runde auf kleinem Handy: zehn Karten passen ohne seitliches Scrollen, erlaubte sind antippbar', async () => {
    const page = await phone(devices['iPhone SE']);
    await createRoom(page, 'Anna', 'solo', 'stichelei');
    await page.locator('#seat-list .seat').nth(3).waitFor();
    await startGame(page);
    await forward(page, (_g, v) => v.round === 10 && v.stage === 'play' && !_g.currentSeat()!.bot);
    await page.locator('#st-info', { hasText: 'Runde 10 von 15 · 10 Karten' }).waitFor();
    await page.locator('#st-hand .st-card.ok').first().waitFor();
    assert.equal((await hand(page)).length, 10);
    // erst messen, wenn die Karten ausgeteilt sind
    await page.waitForFunction(() => document.querySelector('#st-hand')!.getAnimations({ subtree: true }).every((a) => a.playState === 'finished'));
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
