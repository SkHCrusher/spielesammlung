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
/** Antippbare Stelle für eine Figur auf dem groß gezeigten Plättchen (Figurenwahl nach „Legen“). */
const spot = (page: Page, name: string) => page.locator(`#fl-zoomed .fl-spot[data-kind="${name}"]`);
const spotLabels = (page: Page) => page.locator('#fl-zoomed .fl-spot').evaluateAll((all) => all.map((el) => el.getAttribute('aria-label')));
const zoomed = (page: Page) => page.locator('#fl-zoomed:not([hidden])');
/** Bild (Kanten, Mitte, Zusatz) eines Handplättchens bzw. der Vorschau auf einem Feld, so wie es gerade gedreht ist. */
const pickCode = (page: Page, index: number) => page.locator(`.fl-pick[data-pick="${index}"] .fl-tile`).getAttribute('data-code');
const ghostCode = (page: Page, where: string) => cell(page, where).locator('.fl-tile.ghost').getAttribute('data-code');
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

/** Legt das gewählte Plättchen auf das erste leuchtende Feld – ohne Figur, falls danach gefragt wird. */
async function placeAnywhere(page: Page) {
  await page.locator('.fl-cell.ok').first().click();
  await page.click('#fl-place');
  // Die Figurenwahl erscheint sofort (oder gar nicht, wenn keine Stelle frei ist)
  if (await page.locator('#fl-confirm').count()) await page.click('#fl-confirm');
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
    assert.equal(await zoomed(page).count(), 0);
    await noHorizontalOverflow(page);
    // Die Landschaft passt in die Breite
    const board = await page.locator('#fl-board').boundingBox();
    assert.ok(board && board.width <= 390 && board.height >= 240 && board.height <= board.width, JSON.stringify(board));

    // So herum passt die Burg nicht unter den Start, wohl aber links und oben (Wiese an Wiese)
    assert.equal(await cell(page, BELOW).and(page.locator('.ok')).count(), 0);
    assert.equal(await page.locator('.fl-cell.ok').count(), 2);
    // Das abgelegte Plättchen antippen dreht es an Ort und Stelle; was dort nicht passt (Burg nach rechts), wird übersprungen
    await cell(page, '-1,0').click();
    assert.equal(await ghostCode(page, '-1,0'), '00010-');
    assert.match(await page.textContent('.fl-hint') ?? '', /Antippen dreht das Plättchen/);
    assert.match(await cell(page, '-1,0').getAttribute('aria-label') ?? '', /antippen dreht es/);
    await cell(page, '-1,0').click();
    assert.equal(await ghostCode(page, '-1,0'), '10000-');
    // … und es dreht sich sichtbar: eine Vierteldrehung, in Vorschau und Hand
    assert.match(await cell(page, '-1,0').locator('.fl-tile.ghost.spin').getAttribute('style') ?? '', /--spin:-90deg/);
    assert.equal(await page.locator('.fl-pick.sel .fl-tile.spin').count(), 1);
    assert.equal(await page.locator('.fl-pick:not(.sel) .fl-tile.spin').count(), 0);
    await cell(page, '-1,0').click();
    assert.equal(await ghostCode(page, '-1,0'), '00100-');
    assert.match(await cell(page, '-1,0').locator('.fl-tile.ghost.spin').getAttribute('style') ?? '', /--spin:-180deg/, 'übersprungene Drehung: halbe Umdrehung');
    await cell(page, '-1,0').click();
    assert.equal(await ghostCode(page, '-1,0'), '00010-');
    assert.equal(await page.locator('.fl-cell.full').count(), 1, 'Drehen legt nichts');
    // Das Wege-Plättchen passt nirgends: gekennzeichnet, antippen zeigt den Hinweis
    assert.equal(await page.locator('.fl-pick.dead').getAttribute('data-pick'), '1');
    assert.match(await page.getAttribute('.fl-pick[data-pick="1"]', 'aria-label') ?? '', /passt gerade nirgends/);
    await page.click('.fl-pick[data-pick="1"]');
    assert.equal(await page.locator('.fl-cell.ok').count(), 0);
    assert.match(await page.textContent('.fl-hint') ?? '', /passt gerade nirgends/);
    // Zurück zur Burg: einmal drehen (antippen des gewählten Plättchens) → Burg zeigt nach oben
    await page.click('.fl-pick[data-pick="0"]');
    await page.click('.fl-pick[data-pick="0"]');
    await cell(page, BELOW).and(page.locator('.ok')).waitFor();
    await cell(page, BELOW).click();
    await cell(page, BELOW).locator('.fl-tile.ghost').waitFor();
    // Unter dem Start passt es nur so herum: Antippen dreht nicht, sondern sagt das
    await cell(page, BELOW).click();
    assert.equal(await ghostCode(page, BELOW), '10000-');
    assert.match(await page.textContent('.fl-hint') ?? '', /Hier passt das Plättchen nur so herum/);
    // „Legen“ schickt noch nichts: Die Landschaft zeigt das Plättchen groß mit den freien Stellen – Burg oder Wiese
    assert.equal(await page.textContent('#fl-place'), 'Legen');
    await page.click('#fl-place');
    await zoomed(page).waitFor();
    assert.equal(await page.locator('.fl-zgrid.in').count(), 1, 'zoomt heran');
    assert.equal(await page.locator('#fl-big .fl-tile').getAttribute('data-code'), '10000-');
    assert.deepEqual(await spotLabels(page), ['Figur in die Burg', 'Figur auf die Wiese']);
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Figur in die Burg');
    assert.equal(await page.locator('#fl-zturn').count(), 0, 'hier passt keine andere Drehung');
    assert.equal(await page.locator('.fl-cell.full').count(), 1);
    // Hand und „Drehen“ sind solange gesperrt; an ihrer Stelle stehen „Zurück“ und das Bestätigen – ohne Figur schlicht
    assert.equal(await page.locator('.fl-pick:not([disabled])').count(), 0);
    assert.equal(await page.locator('#fl-rotate, #fl-place').count(), 0);
    assert.deepEqual((await page.locator('.fl-buttons .btn').allTextContents()).map((text) => text.trim()), ['Zurück']);
    // Bestätigen ist das Häkchen an der Ecke der Kachel – ohne Figur schlicht
    assert.equal(await page.getAttribute('#fl-confirm', 'aria-label'), 'Ohne Figur legen');
    assert.equal(await page.locator('#fl-big #fl-confirm .fl-check').count(), 1);
    assert.equal(await page.locator('#fl-confirm.with').count(), 0);
    assert.equal(await page.locator('#fl-confirm .fl-cbadge.none').count(), 1, 'durchgestrichene Figur = ohne Figur');
    assert.equal(await page.textContent('#fl-zask'), 'Noch keine Figur');
    // Das große Plättchen liegt im Rahmen der Landschaft, die Stellen sind groß genug zum Tippen, nichts läuft über
    await page.waitForFunction(() => document.querySelector('.fl-zgrid')?.getAnimations().length === 0);
    const frame = (await page.locator('.fl-frame').boundingBox())!;
    const big = (await page.locator('#fl-big').boundingBox())!;
    assert.ok(big.width >= 150 && big.x >= frame.x && big.y >= frame.y && big.x + big.width <= frame.x + frame.width
      && big.y + big.height <= frame.y + frame.height, JSON.stringify([big, frame]));
    for (const mark of await page.locator('.fl-spot').all()) {
      const box = (await mark.boundingBox())!;
      assert.ok(box.width >= 36 && box.x >= big.x && box.y >= big.y && box.x + box.width <= big.x + big.width
        && box.y + box.height <= big.y + big.height, JSON.stringify(box));
    }
    // Das Häkchen sitzt an der unteren rechten Ecke, ist groß genug und liegt im Rahmen
    const check = (await page.locator('#fl-confirm').boundingBox())!;
    assert.ok(check.width >= 40 && check.height >= 40 && check.x + check.width <= frame.x + frame.width && check.y + check.height <= frame.y + frame.height
      && Math.abs(check.x + check.width / 2 - (big.x + big.width)) <= 2 && Math.abs(check.y + check.height / 2 - (big.y + big.height)) <= 2, JSON.stringify([check, big, frame]));
    await noHorizontalOverflow(page);
    // Antippen setzt die Figur nur vorläufig: Stelle, Titel, Knopf und Vorrat zeigen es – gelegt ist noch nichts
    await spot(page, 'Wiese').click();
    assert.equal(await spot(page, 'Wiese').getAttribute('aria-pressed'), 'true');
    assert.equal(await spot(page, 'Wiese').getAttribute('aria-label'), 'Figur von der Wiese nehmen');
    assert.equal(await spot(page, 'Burg').getAttribute('aria-pressed'), 'false');
    assert.equal(await page.locator('.fl-spot.off').count(), 1, 'die andere Stelle tritt zurück');
    assert.equal(await page.textContent('#fl-zask'), 'Figur steht auf der Wiese');
    assert.equal(await page.getAttribute('#fl-confirm', 'aria-label'), 'Mit Figur legen');
    assert.equal(await page.locator('#fl-confirm.with .fl-cbadge:not(.none) .fl-pawn').count(), 1);
    assert.equal(await page.locator('.fl-res.own .fl-pawn.going').count(), 1);
    assert.equal(await page.locator('.fl-cell.full').count(), 1);
    // Umentscheiden: andere Stelle antippen versetzt die Figur, nochmal antippen nimmt sie weg
    await spot(page, 'Burg').click();
    assert.equal(await page.locator('.fl-spot.on').count(), 1);
    assert.equal(await spot(page, 'Burg').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.textContent('#fl-zask'), 'Figur steht in der Burg');
    await spot(page, 'Burg').click();
    assert.equal(await page.locator('.fl-spot.on').count(), 0);
    assert.equal(await page.textContent('#fl-zask'), 'Noch keine Figur');
    assert.equal(await page.getAttribute('#fl-confirm', 'aria-label'), 'Ohne Figur legen');
    assert.equal(await page.locator('.fl-res.own .fl-pawn.going').count(), 0);
    // Zurück (Knopf oder Escape): Das Plättchen ist wieder in der Hand und lässt sich drehen; die Figur ist verworfen
    await spot(page, 'Wiese').click();
    await page.click('#fl-back');
    assert.equal(await zoomed(page).count(), 0);
    assert.equal(await page.locator('.fl-pick:not([disabled])').count(), 3);
    assert.equal(await page.isEnabled('#fl-rotate'), true);
    await cell(page, BELOW).locator('.fl-tile.ghost').waitFor();
    await page.click('#fl-place');
    await zoomed(page).waitFor();
    assert.equal(await page.locator('.fl-spot.on').count(), 0);
    await page.keyboard.press('Escape');
    assert.equal(await zoomed(page).count(), 0);
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'fl-place');
    assert.equal(await page.locator('.fl-cell.full').count(), 1, 'noch nichts gelegt');
    // Mit der Tastatur: „Legen“, der Fokus steht auf der ersten Stelle (Burg), Enter setzt die Figur, Bestätigen legt
    await page.keyboard.press('Enter');
    await zoomed(page).waitFor();
    await page.keyboard.press('Enter');
    assert.equal(await spot(page, 'Burg').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-kind')), 'Burg');
    assert.equal(await page.locator('.fl-cell.full').count(), 1);
    await page.locator('#fl-confirm:not([disabled])').focus();
    await page.keyboard.press('Enter');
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
    await page.click('#fl-place');
    await spot(page, 'Wiese').click();
    await page.click('#fl-confirm');
    await page.locator('.fl-cell.full .pawn').waitFor();
    assert.equal(await zoomed(page).count(), 0);
    // Übersicht: eine Figur steht in der Landschaft
    assert.deepEqual(await figs(page, 'Anna'), [4, 1]);
    assert.equal(await player(page, 'Anna').locator('.fl-figs').getAttribute('aria-label'), '4 Figuren frei, 1 gesetzt');
    assert.equal(await reserve(page).textContent(), '4 frei · 1 gesetzt');
    assert.equal(await page.locator('.fl-res.own .fl-pawn.out').count(), 1);
    // Rest der Partie; die Wiese ist jetzt besetzt, es gibt nichts mehr zu setzen – „Legen“ legt sofort
    for (let i = 0; i < 6; i++) {
      await page.locator('.fl-cell.ok').first().click();
      assert.match(await page.textContent('.fl-hint') ?? '', /kein Platz für eine Figur/);
      await page.click('#fl-place');
      assert.equal(await zoomed(page).count(), 0);
      await page.waitForFunction((n) => document.querySelectorAll('.fl-cell.full').length === n, i + 4);
    }
    // Schlusswertung: Wiese aus neun Plättchen → 4 Punkte, zusammen 8
    await page.locator('#finish-dialog[open]').waitFor();
    assert.match(await page.textContent('#winner-line') ?? '', /8 Punkte!/);
    assert.deepEqual(page.errors, []);
  });

  test('Kreuzung und Wiesen: jeder Weg und jede Wiese ist eine eigene Stelle, die Figur steht auf ihrem Gelände', async () => {
    const page = await phone();
    await page.goto(`${env.url}/flickenland`);
    await createRoom(page, 'Anna', 'alone', 'flickenland');
    // Start: Weg endet nach rechts. Hand: Kreuzung (Wege oben, rechts, links), Wiese, Wiese
    await stack(page, '0200', '2202', '0000', '0000');
    await startGame(page);
    await cell(page, '1,0').click();
    await page.click('#fl-place');
    await zoomed(page).waitFor();
    assert.deepEqual(await spotLabels(page), ['Figur auf den Weg (oben)', 'Figur auf den Weg (rechts)', 'Figur auf den Weg (links)',
      'Figur auf die Wiese (oben links)', 'Figur auf die Wiese (oben rechts)', 'Figur auf die Wiese (unten)']);
    // Keine Stelle liegt auf der Kreuzung in der Mitte, und keine zwei überdecken sich
    await page.waitForFunction(() => document.querySelector('.fl-zgrid')?.getAnimations().length === 0);
    // In einem Schritt im Browser messen – die Ansicht kann zwischendurch neu gezeichnet werden
    const marks = await page.evaluate(() => {
      const big = document.querySelector('#fl-big')!.getBoundingClientRect();
      return [...document.querySelectorAll('.fl-spot')].map((el) => {
        const box = el.getBoundingClientRect();
        return { x: (box.x + box.width / 2 - big.x) / big.width, y: (box.y + box.height / 2 - big.y) / big.height, size: box.width / big.width };
      });
    });
    assert.equal(marks.length, 6);
    marks.forEach((mark, i) => {
      assert.ok(Math.hypot(mark.x - 0.5, mark.y - 0.5) > 0.2, `Stelle in der Mitte: ${JSON.stringify(mark)}`);
      for (const other of marks.slice(0, i)) assert.ok(Math.hypot(mark.x - other.x, mark.y - other.y) >= mark.size, `Stellen überdecken sich: ${JSON.stringify([mark, other])}`);
    });
    if (process.env.FL_SHOT) await page.screenshot({ path: process.env.FL_SHOT });
    // Der Weg nach links endet an der Kreuzung: 2 Plättchen, 2 Punkte – die Figur kommt gleich zurück
    await page.locator('.fl-spot[aria-label="Figur auf den Weg (links)"]').click();
    assert.equal(await page.textContent('#fl-zask'), 'Figur steht auf dem Weg (links)');
    await page.click('#fl-confirm');
    await zoomed(page).waitFor({ state: 'detached' });
    assert.equal(await player(page, 'Anna').locator('b').textContent(), '2');
    assert.deepEqual(await figs(page, 'Anna'), [5, 0]);
  });

  test('nichts hängt: passendes Plättchen ist vorgewählt, Drehen überspringt Unpassendes, Hinweis ist sichtbar', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'alone', 'flickenland');
    // Start: Burg oben, sonst Wege – keine Wiesenkante. Hand: Wiese (passt nie), Weg nach unten (passt erst gedreht), Weg/Burg/Weg/Wiese
    await stack(page, '1222', '0000', '0020', '2120');
    await startGame(page);
    await status(page).filter({ hasText: 'Du bist dran.' }).waitFor();
    // Vorgewählt ist das erste Plättchen, das passt – gleich so gedreht, dass Felder leuchten
    assert.equal(await page.locator('.fl-pick.sel').getAttribute('data-pick'), '1');
    assert.match(await pickCode(page, 1) ?? '', /^0002/);
    assert.ok(await page.locator('.fl-cell.ok').count() > 0);
    assert.match(await page.textContent('.fl-hint') ?? '', /Tippe ein leuchtendes Feld an/);
    // Das Wiesen-Plättchen ist als unpassend gekennzeichnet
    assert.equal(await page.locator('.fl-pick.dead').count(), 1);
    assert.equal(await page.locator('.fl-pick.dead .fl-dead').count(), 1);
    assert.equal(await page.getAttribute('.fl-pick[data-pick="0"]', 'aria-label'), 'Plättchen 1 – passt gerade nirgends');
    // Landschaft, Hand, Knöpfe und Hinweis sind am Handy ohne Scrollen zu sehen
    const view = await page.evaluate(() => ({ y: window.scrollY, h: window.innerHeight,
      hint: document.querySelector('.fl-hint')!.getBoundingClientRect().bottom, board: document.querySelector('#fl-board')!.getBoundingClientRect().top }));
    assert.ok(view.y === 0 && view.board >= 0 && view.hint <= view.h, JSON.stringify(view));
    // „Drehen“ überspringt die Drehung, die nirgends passt (Weg nach unten) – Knopf und Tipp aufs gewählte Plättchen
    await page.click('#fl-rotate');
    assert.match(await pickCode(page, 1) ?? '', /^2000/);
    assert.match(await page.locator('.fl-pick.sel .fl-tile.spin').getAttribute('style') ?? '', /--spin:-90deg/);
    // Nach der Animation ist nichts mehr verdreht – auch nicht nach erneutem Zeichnen
    await page.waitForFunction(() => document.querySelector('.fl-pick.sel .fl-tile')?.getAnimations().length === 0);
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.fl-pick.sel .fl-tile')!).transform), 'none');
    await page.click('.fl-pick[data-pick="1"]');
    assert.match(await pickCode(page, 1) ?? '', /^0200/);
    await page.click('#fl-rotate');
    assert.match(await pickCode(page, 1) ?? '', /^0002/);
    assert.ok(await page.locator('.fl-cell.ok').count() > 0);
    // Das unpassende Plättchen lässt sich trotzdem antippen und sagt, was los ist
    await page.click('.fl-pick[data-pick="0"]');
    assert.equal(await page.locator('.fl-cell.ok').count(), 0);
    assert.match(await page.textContent('.fl-hint') ?? '', /passt gerade nirgends – nimm ein anderes/);
    assert.equal(await page.isDisabled('#fl-place'), true);
    // Drittes Plättchen unter den Start: Dort passt es in zwei Drehungen – drehen geht auch in der Figurenwahl
    await page.click('.fl-pick[data-pick="2"]');
    await cell(page, BELOW).click();
    assert.equal(await ghostCode(page, BELOW), await pickCode(page, 2));
    await page.click('#fl-place');
    await zoomed(page).waitFor();
    const before = await page.locator('#fl-big .fl-tile').getAttribute('data-code');
    await page.locator('#fl-zoomed .fl-spot').first().click();
    assert.equal(await page.locator('.fl-spot.on').count(), 1);
    // Dreh-Knopf und Häkchen: gleich groß, mindestens 40 px, im Rahmen der Landschaft
    const frame = (await page.locator('.fl-frame').boundingBox())!;
    for (const id of ['#fl-zturn', '#fl-confirm']) {
      const box = (await page.locator(id).boundingBox())!;
      assert.ok(box.width >= 40 && box.height >= 40 && box.x >= frame.x && box.y >= frame.y && box.x + box.width <= frame.x + frame.width
        && box.y + box.height <= frame.y + frame.height, `${id} ${JSON.stringify([box, frame])}`);
    }
    await page.click('#fl-zturn');
    assert.equal(await page.locator('#fl-big.turning .fl-tile.spin').count(), 1, 'dreht sich auch groß');
    const after = await page.locator('#fl-big .fl-tile').getAttribute('data-code');
    assert.notEqual(after, before);
    assert.equal(await page.locator('.fl-spot.on').count(), 0, 'nach dem Drehen ist die Figur wieder frei');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'fl-zturn');
    assert.equal(await page.getAttribute('#fl-confirm', 'aria-label'), 'Ohne Figur legen');
    await page.click('#fl-confirm');
    await cell(page, BELOW).and(page.locator('.full')).waitFor();
    assert.equal(await cell(page, BELOW).locator('.fl-tile').getAttribute('data-code'), after);
    assert.equal(await page.locator('.fl-cell.full .pawn').count(), 0);
    assert.deepEqual(page.errors, []);
  });

  test('gegen den Computer: er legt nach mir, dann bin ich wieder dran', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'solo', 'flickenland');
    await startGame(page);
    await status(page).filter({ hasText: 'Du bist dran.' }).waitFor();
    // Ohne Figur legen: Feld antippen, „Legen“, „Ohne Figur legen“
    await cell(page, '1,0').click();
    await page.click('#fl-place');
    assert.deepEqual(await spotLabels(page), ['Figur auf die Wiese']);
    assert.equal(await page.getAttribute('#fl-confirm', 'aria-label'), 'Ohne Figur legen');
    await page.click('#fl-confirm');
    await cell(page, '1,0').and(page.locator('.full')).waitFor();
    assert.equal(await cell(page, '1,0').locator('.pawn').count(), 0);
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
    await anna.click('#fl-place');
    await spot(anna, 'Wiese').click();
    await anna.click('#fl-confirm');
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
    await ben.click('#fl-place');
    assert.deepEqual(await spotLabels(ben), ['Figur in die Burg']);
    // Annas Plättchen darüber ist angeschnitten mit ihrer Figur zu sehen
    assert.equal(await ben.locator('#fl-zoomed .fl-zcell:not(.main) .pawn').count(), 1);
    await spot(ben, 'Burg').click();
    assert.equal(await ben.getAttribute('#fl-confirm', 'aria-label'), 'Mit Figur legen');
    await ben.click('#fl-confirm');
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
