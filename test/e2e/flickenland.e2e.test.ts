// Browser-Tests für „Rostland“: Plättchen wählen, drehen, anlegen, Figuren, Wertung, Computer, Ergebnis.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { devices, type Page } from 'playwright';
import type { FlickenlandGame } from '../../src/games/flickenland/game.js';
import { addSeat, broadcast, createRoom, env, joinRoom, phone as newPhone, serverRoom, startGame } from './setup.js';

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

/** Startplättchen und Hände vorgeben (vor dem Start). Danach kommen im Test lauter Ödland-Plättchen. */
async function stack(page: Page, ...codes: string[]) {
  ((await serverRoom(page)).game as FlickenlandGame).stackTiles(...codes, ...Array<string>(80).fill('0000'));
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

describe('Rostland im Browser', () => {
  test('alleine: wählen, drehen, anlegen, Figur setzen – Wertung und Ergebnis', async () => {
    const page = await phone();
    await page.goto(env.url);
    await page.click('#shelf .box[data-game="flickenland"]');
    await page.locator('#game-page:not([hidden])').waitFor();
    assert.match(await page.textContent('#game-title') ?? '', /Rostland/);
    await createRoom(page, 'Anna', 'alone', 'flickenland');
    assert.equal(await page.textContent('#lobby-settings .on'), '16');
    await page.click('[data-setting="plaettchen"][data-value="8"]');
    await page.locator('#lobby-settings .on', { hasText: '8' }).waitFor();
    // Start: Ödland mit Stadt unten. Hand: Stadt-Abschluss (zeigt erst nach links), nur Pfade, Ödland
    await stack(page, '0010', '0001', '2222', '0000');
    await startGame(page);

    await status(page).filter({ hasText: 'Du bist dran.' }).waitFor();
    assert.equal(await page.locator('.fl-cell.full').count(), 1);
    assert.equal(await page.locator('.fl-pick').count(), 3);
    assert.equal(await page.isDisabled('#fl-place'), true);
    assert.deepEqual(await figs(page, 'Anna'), [4, 0]);
    // Übersicht über die eigenen Figuren direkt bei der Hand
    assert.equal(await reserve(page).textContent(), '4 frei · 0 gesetzt');
    assert.equal(await page.locator('.fl-res.own .fl-pawn.free').count(), 4);
    assert.equal(await page.getAttribute('.fl-res.own .fl-res-icons', 'aria-label'), 'Deine Figuren: 4 Figuren frei, 0 gesetzt');
    assert.equal(await zoomed(page).count(), 0);
    await noHorizontalOverflow(page);
    // Die Landschaft passt in die Breite
    const board = await page.locator('#fl-board').boundingBox();
    assert.ok(board && board.width <= 390 && board.height >= 240 && board.height <= board.width, JSON.stringify(board));

    // Alle Felder leuchten, auf die das Plättchen in irgendeiner Drehung passt – auch unter dem Start, wo es erst gedreht passt
    assert.equal(await cell(page, BELOW).and(page.locator('.ok')).count(), 1);
    assert.equal(await page.locator('.fl-cell.ok').count(), 4);
    assert.match(await page.textContent('.fl-hint') ?? '', /Tippe ein leuchtendes Feld an – das Plättchen dreht sich passend/);
    // Das abgelegte Plättchen antippen dreht es an Ort und Stelle; was dort nicht passt (Stadt nach rechts), wird übersprungen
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
    // Das Pfade-Plättchen passt nirgends: gekennzeichnet, antippen zeigt den Hinweis
    assert.equal(await page.locator('.fl-pick.dead').getAttribute('data-pick'), '1');
    assert.match(await page.getAttribute('.fl-pick[data-pick="1"]', 'aria-label') ?? '', /passt gerade nirgends/);
    await page.click('.fl-pick[data-pick="1"]');
    assert.equal(await page.locator('.fl-cell.ok').count(), 0);
    assert.match(await page.textContent('.fl-hint') ?? '', /passt gerade nirgends/);
    // Zurück zur Stadt (sie zeigt nach links) und unter den Start getippt: Dort passt sie nur mit der Stadt nach oben –
    // das Plättchen dreht sich von selbst passend
    await page.click('.fl-pick[data-pick="0"]');
    assert.equal(await pickCode(page, 0), '00010-');
    await cell(page, BELOW).click();
    assert.equal(await ghostCode(page, BELOW), '10000-');
    assert.match(await cell(page, BELOW).locator('.fl-tile.ghost.spin').getAttribute('style') ?? '', /--spin:-90deg/);
    assert.equal(await pickCode(page, 0), '10000-', 'auch in der Hand');
    // „Drehen“ dreht auf dem Feld weiter, statt die Auswahl zu verlieren – hier gibt es nur diese eine Lage
    await page.click('#fl-rotate');
    assert.equal(await ghostCode(page, BELOW), '10000-');
    assert.match(await page.textContent('.fl-hint') ?? '', /Hier passt das Plättchen nur so herum/);
    // ein anderes Feld antippen versetzt das Plättchen; passt es dort so herum, bleibt die Drehung
    await cell(page, '-1,0').click();
    assert.equal(await ghostCode(page, '-1,0'), '10000-');
    await page.click('#fl-rotate');
    assert.equal(await ghostCode(page, '-1,0'), '00100-', '„Drehen“ überspringt, was hier nicht passt (Stadt nach rechts)');
    await cell(page, BELOW).click();
    assert.equal(await ghostCode(page, BELOW), '10000-');
    // Unter dem Start passt es nur so herum: Antippen dreht nicht, sondern sagt das
    await cell(page, BELOW).click();
    assert.equal(await ghostCode(page, BELOW), '10000-');
    assert.match(await page.textContent('.fl-hint') ?? '', /Hier passt das Plättchen nur so herum/);
    // „Legen“ schickt noch nichts: Die Landschaft zeigt das Plättchen groß mit den freien Stellen – Stadt oder Ödland
    assert.equal(await page.textContent('#fl-place'), 'Legen');
    await page.click('#fl-place');
    await zoomed(page).waitFor();
    assert.equal(await page.locator('.fl-zgrid.in').count(), 1, 'zoomt heran');
    assert.equal(await page.locator('#fl-big .fl-tile').getAttribute('data-code'), '10000-');
    assert.deepEqual(await spotLabels(page), ['Figur in die Stadt', 'Figur ins Ödland']);
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Figur in die Stadt');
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
    // erst messen, wenn das Häkchen scharf ist – dabei wird die Ansicht noch einmal neu aufgebaut
    await page.locator('#fl-confirm:not([disabled])').waitFor();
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
    // Das Häkchen sitzt knapp außerhalb der unteren rechten Ecke, ist groß genug und liegt im Rahmen
    const check = (await page.locator('#fl-confirm').boundingBox())!;
    assert.ok(check.width >= 50 && check.height >= 50 && check.x + check.width <= frame.x + frame.width && check.y + check.height <= frame.y + frame.height
      && Math.abs(check.x + check.width / 2 - (big.x + big.width + 12)) <= 2 && Math.abs(check.y + check.height / 2 - (big.y + big.height + 12)) <= 2, JSON.stringify([check, big, frame]));
    await noHorizontalOverflow(page);
    // Antippen setzt die Figur nur vorläufig: Stelle, Titel, Knopf und Vorrat zeigen es – gelegt ist noch nichts
    await spot(page, 'Ödland').click();
    assert.equal(await spot(page, 'Ödland').getAttribute('aria-pressed'), 'true');
    assert.equal(await spot(page, 'Ödland').getAttribute('aria-label'), 'Figur aus dem Ödland nehmen');
    assert.equal(await spot(page, 'Stadt').getAttribute('aria-pressed'), 'false');
    assert.equal(await page.locator('.fl-spot.off').count(), 1, 'die andere Stelle tritt zurück');
    assert.equal(await page.textContent('#fl-zask'), 'Figur steht im Ödland');
    assert.equal(await page.getAttribute('#fl-confirm', 'aria-label'), 'Mit Figur legen');
    assert.equal(await page.locator('#fl-confirm.with .fl-cbadge:not(.none) .fl-pawn').count(), 1);
    assert.equal(await page.locator('.fl-res.own .fl-pawn.going').count(), 1);
    assert.equal(await page.locator('.fl-cell.full').count(), 1);
    // Umentscheiden: andere Stelle antippen versetzt die Figur, nochmal antippen nimmt sie weg
    await spot(page, 'Stadt').click();
    assert.equal(await page.locator('.fl-spot.on').count(), 1);
    assert.equal(await spot(page, 'Stadt').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.textContent('#fl-zask'), 'Figur steht in der Stadt');
    await spot(page, 'Stadt').click();
    assert.equal(await page.locator('.fl-spot.on').count(), 0);
    assert.equal(await page.textContent('#fl-zask'), 'Noch keine Figur');
    assert.equal(await page.getAttribute('#fl-confirm', 'aria-label'), 'Ohne Figur legen');
    assert.equal(await page.locator('.fl-res.own .fl-pawn.going').count(), 0);
    // Zurück (Knopf oder Escape): Das Plättchen ist wieder in der Hand und lässt sich drehen; die Figur ist verworfen
    await spot(page, 'Ödland').click();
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
    // Mit der Tastatur: „Legen“, der Fokus steht auf der ersten Stelle (Stadt), Enter setzt die Figur, Bestätigen legt
    await page.keyboard.press('Enter');
    await zoomed(page).waitFor();
    await page.keyboard.press('Enter');
    assert.equal(await spot(page, 'Stadt').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-kind')), 'Stadt');
    assert.equal(await page.locator('.fl-cell.full').count(), 1);
    await page.locator('#fl-confirm:not([disabled])').focus();
    await page.keyboard.press('Enter');
    // Stadt aus zwei Plättchen geschlossen: 4 Punkte, die Figur ist wieder da
    await status(page).filter({ hasText: 'Gewertet: Anna +4 (Stadt)' }).waitFor();
    await cell(page, BELOW).and(page.locator('.full')).waitFor();
    assert.equal(await player(page, 'Anna').locator('b').textContent(), '4');
    assert.equal(await player(page, 'Anna').locator('small').first().textContent(), '7×');
    assert.deepEqual(await figs(page, 'Anna'), [4, 0]);
    assert.equal(await page.locator('.fl-cell.full .pawn').count(), 0);
    // Der Server hat das gedrehte Plättchen gespeichert
    const game = (await serverRoom(page)).game as FlickenlandGame;
    assert.deepEqual(game.view(new Set()).board[1], [0, 1, '10000-']);

    // Nächstes Plättchen mit Figur ins Ödland: sie bleibt bis zum Schluss stehen
    await page.locator('.fl-cell.ok').first().click();
    await page.click('#fl-place');
    await spot(page, 'Ödland').click();
    await page.click('#fl-confirm');
    await page.locator('.fl-cell.full .pawn').waitFor();
    assert.equal(await zoomed(page).count(), 0);
    // Übersicht: eine Figur steht in der Landschaft
    assert.deepEqual(await figs(page, 'Anna'), [3, 1]);
    assert.equal(await player(page, 'Anna').locator('.fl-figs').getAttribute('aria-label'), '3 Figuren frei, 1 gesetzt');
    assert.equal(await reserve(page).textContent(), '3 frei · 1 gesetzt');
    assert.equal(await page.locator('.fl-res.own .fl-pawn.out').count(), 1);
    // Rest der Partie; die Ödland ist jetzt besetzt, es gibt nichts mehr zu setzen – „Legen“ legt sofort
    for (let i = 0; i < 6; i++) {
      await page.locator('.fl-cell.ok').first().click();
      assert.match(await page.textContent('.fl-hint') ?? '', /kein Platz für eine Figur/);
      await page.click('#fl-place');
      assert.equal(await zoomed(page).count(), 0);
      await page.waitForFunction((n) => document.querySelectorAll('.fl-cell.full').length === n, i + 4);
      // Das zuletzt gelegte Plättchen trägt einen Rand in Annas Farbe – immer nur das eine
      if (i < 5) {
        assert.equal(await page.locator('.fl-last').count(), 1);
        const last = game.view(new Set()).lastMove!.cell;
        assert.equal(await page.locator(`.fl-cell.full[data-cell="${last}"] .fl-last.newest`).count(), 1);
        assert.match(await page.locator('.fl-last').getAttribute('title') ?? '', /Zuletzt gelegt von Anna/);
      }
    }
    // Schlusswertung: das Ödland grenzt an die eine fertige Stadt → 3 Punkte, zusammen 7
    // … gezählt wird Posten für Posten: erst danach steht der Endstand da und die Siegerehrung erscheint
    await page.waitForFunction(() => /Schlusswertung 1\/1: .*\+3 \(Ödland\)/.test(document.querySelector('#fl-status')?.textContent ?? ''));
    assert.equal(await page.locator('#finish-dialog[open]').count(), 0, 'die Siegerehrung wartet aufs Zählen');
    // Die Figur steht beim Zählen noch da und leuchtet – erst danach ist sie fort
    assert.equal(await page.locator('.fl-cell.scoring .pawn.scoring').count(), 1);
    assert.equal(await page.locator('#fl-tally .fl-ttotal').textContent(), '7', 'der Streifen zählt mit');
    assert.equal(await page.locator('.fl-cell.full .pawn').count(), 1);
    await page.locator('#finish-dialog[open]').waitFor();
    assert.equal(await page.locator('.fl-cell.full .pawn').count(), 0);
    assert.equal(await page.locator('.fl-cell.scoring, .fl-last').count(), 0);
    assert.match(await page.textContent('#winner-line') ?? '', /7 Punkte!/);
    assert.equal(await player(page, 'Anna').locator('b').textContent(), '7');
    // Aufteilung: woher die Punkte kommen
    assert.equal((await page.textContent('#podium .fl-chip.land:not([hidden])'))?.trim(), 'Ödland 3');
    assert.equal(await page.locator('#podium .fl-chip:not([hidden])').count(), 2, 'nur die Arten mit Punkten');
    // … als Streifen auf gemeinsamer Skala: 7 Punkte → Skala bis 10, Ödland 30 %, Stadt 40 %
    const widths = await page.$$eval('#podium .fl-seg', (els) => els.map((el) => (el as HTMLElement).style.width));
    assert.deepEqual(widths, ['30%', '40%', '0%', '0%']);
    // Dieselben Streifen stehen unter der Landschaft – dort sind sie beim Zählen mitgewachsen
    assert.deepEqual(await page.$$eval('#fl-tally .fl-seg', (els) => els.map((el) => (el as HTMLElement).style.width)), ['30%', '40%', '0%', '0%']);
    assert.equal(await page.locator('#fl-tally .fl-ttotal').textContent(), '7');
    assert.deepEqual(await page.$$eval('#fl-tally .fl-ticks span', (els) => els.map((el) => el.textContent)), ['0', '2', '4', '6', '8', '10']);
    // Ergebnis ansehen – und von dort wieder zurück zur Siegerehrung
    await page.click('#view-result');
    // Einzelwertung: zugeklappt, bis man sie will; jede Wertung zeigt ihr Gebiet auf dem Brett
    assert.equal(await page.getAttribute('#fl-detail-toggle', 'aria-expanded'), 'false');
    assert.match(await page.textContent('#fl-detail-toggle') ?? '', /Einzelwertung\s*2/);
    assert.equal(await page.locator('.fl-ditem').count(), 0);
    await page.click('#fl-detail-toggle');
    assert.equal(await page.getAttribute('#fl-detail-toggle', 'aria-expanded'), 'true');
    const items = page.locator('.fl-ditem');
    assert.equal(await items.count(), 2);
    assert.match(await items.nth(0).textContent() ?? '', /Stadt\s+Anna \+4\s+2 Plättchen · fertig gebaut/);
    assert.match(await items.nth(1).textContent() ?? '', /Ödland\s+Anna \+3\s+1 fertige Stadt am Rand · Schlusswertung/);
    assert.equal(await page.locator('.fl-cell.picked').count(), 0);
    await items.nth(0).click();
    assert.equal(await page.locator('#fl-map.picking .fl-cell.picked').count(), 2);
    assert.equal(await items.nth(0).getAttribute('aria-pressed'), 'true');
    await items.nth(1).click();
    assert.equal(await page.locator('.fl-cell.picked').count(), 9);
    await items.nth(1).click();
    assert.equal(await page.locator('.fl-cell.picked').count(), 0, 'nochmal antippen hebt die Markierung auf');
    await items.nth(0).click();
    await noHorizontalOverflow(page);
    await page.click('#fl-detail-toggle');
    assert.equal(await page.locator('.fl-ditem, .fl-cell.picked, #fl-map.picking').count(), 0, 'zugeklappt ist alles wieder wie vorher');
    await page.locator('#finish-back').click();
    await page.locator('#finish-dialog[open]').waitFor();
    assert.equal(await page.locator('#finish-back').isVisible(), false);
    // Von der Siegerehrung geht es direkt zurück zum Regal
    await page.click('#finish-leave');
    await page.locator('body:not([data-view="play"])').waitFor();
    assert.equal(await page.locator('#finish-dialog[open]').count(), 0);
    assert.deepEqual(page.errors, []);
  });

  test('Kreuzung und Ödland: jeder Pfad und jedes Ödland ist eine eigene Stelle, die Figur steht auf ihrem Gelände', async () => {
    const page = await phone();
    await page.goto(`${env.url}/flickenland`);
    await createRoom(page, 'Anna', 'alone', 'flickenland');
    // Start: Pfad endet nach rechts. Hand: Kreuzung (Pfade oben, rechts, links), Ödland, Ödland
    await stack(page, '0200', '2202', '0000', '0000');
    await startGame(page);
    await cell(page, '1,0').click();
    await page.click('#fl-place');
    await zoomed(page).waitFor();
    assert.deepEqual(await spotLabels(page), ['Figur auf den Pfad (oben)', 'Figur auf den Pfad (rechts)', 'Figur auf den Pfad (links)',
      'Figur ins Ödland (oben links)', 'Figur ins Ödland (oben rechts)', 'Figur ins Ödland (unten)']);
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
    // Der Pfad nach links endet an der Kreuzung: 2 Plättchen, 2 Punkte – die Figur kommt gleich zurück
    await page.locator('.fl-spot[aria-label="Figur auf den Pfad (links)"]').click();
    assert.equal(await page.textContent('#fl-zask'), 'Figur steht auf dem Pfad (links)');
    await page.click('#fl-confirm');
    await zoomed(page).waitFor({ state: 'detached' });
    assert.equal(await player(page, 'Anna').locator('b').textContent(), '2');
    assert.deepEqual(await figs(page, 'Anna'), [4, 0]);
  });

  test('Steampunk-Optik: Plättchen als Stich mit Ödland, Stadt samt Uhrturm, Pfad und Ruine', async () => {
    const page = await phone();
    await page.goto(`${env.url}/flickenland`);
    await createRoom(page, 'Anna', 'alone', 'flickenland');
    // Start: Stadt mit Uhrturm. Hand: Ruine am Pfad, Kreuzung, Ödland
    await stack(page, '1101T', '2000K', '2220', '0000');
    await startGame(page);
    // Muster und Verläufe (Schraffur, Ziegel, Papierkorn) liegen einmal im Dokument
    assert.deepEqual(await page.evaluate(() => ['fl-sand', 'fl-brick', 'fl-grain', 'fl-age'].map((id) => document.querySelectorAll(`#${id}`).length)), [1, 1, 1, 1]);
    const town = page.locator('.fl-cell.full .fl-tile');
    assert.equal(await town.getAttribute('aria-label'), 'Oben Stadt, rechts Stadt, unten Ödland, links Stadt, mit Uhrturm');
    assert.equal(await town.locator('.dial').count(), 1, 'der Uhrturm hat ein Zifferblatt');
    assert.ok(await town.locator('.lit, .spark').count() >= 6, 'an jeder Stadtkante stehen zwei Bauten mit Licht');
    const ruin = page.locator('.fl-pick .fl-tile').nth(0);
    assert.match(await ruin.getAttribute('aria-label') ?? '', /Pfad.*mit Ruine$/);
    assert.equal(await ruin.locator('.cog.old').count(), 1, 'in der Ruine steckt ein Zahnrad');
    assert.equal(await ruin.locator('.road-tie').count(), 1, 'der Pfad hat Bohlen');
    assert.equal(await page.locator('.fl-pick .fl-tile').nth(1).locator('.plaza').count(), 1, 'Kreuzung als Messingscheibe');
    // Die Farben kommen an: Ödland sandfarben, Stadt ziegelrot
    assert.equal(await town.locator('.t0').evaluate((el) => getComputedStyle(el).fill), 'rgb(220, 184, 120)');
    assert.equal(await town.locator('.t1 > *').first().evaluate((el) => getComputedStyle(el).fill), 'rgb(176, 96, 63)');
    // Die Regeln sprechen dieselbe Sprache
    const rules = await page.evaluate(() => document.body.innerHTML);
    assert.doesNotMatch(await page.locator('.fl-layout').innerHTML(), /Wiese|Burg|Kloster/);
    assert.ok(rules.includes('Ödland'));
  });

  test('Zuwanderung: eine Figur in einer offenen Stadt bringt einen Einwohner dazu', async () => {
    const page = await phone();
    await page.goto(`${env.url}/flickenland`);
    await createRoom(page, 'Anna', 'alone', 'flickenland');
    // Start: Ödland. Hand: Stadt an einer Kante, Ödland, Ödland
    await stack(page, '0000', '0001', '0000', '0000');
    await startGame(page);
    assert.equal(await reserve(page).textContent(), '4 frei · 0 gesetzt');
    // links vom Start: Die Stadt zeigt nach links, von der Landschaft weg
    await cell(page, '-1,0').click();
    await page.click('#fl-place');
    await zoomed(page).waitFor();
    await spot(page, 'Stadt').click();
    await page.click('#fl-confirm:not([disabled])');
    await zoomed(page).waitFor({ state: 'detached' });
    // Die Figur steht in der Stadt – und trotzdem sind noch vier frei
    assert.deepEqual(await figs(page, 'Anna'), [4, 1]);
    assert.equal(await reserve(page).textContent(), '4 frei · 1 gesetzt · +1 Zuzug');
    assert.equal(await player(page, 'Anna').locator('.fl-figs').getAttribute('aria-label'), '4 Figuren frei, 1 gesetzt, 1 zugewandert');
    assert.deepEqual(page.errors, []);
  });

  test('schlechte Verbindung: Bestätigen zeigt sofort „unterwegs“, wiederholt still und legt nur ein Plättchen', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'alone', 'flickenland');
    await stack(page, '0000', '0001', '0000', '0000');
    await startGame(page);
    // Der erste Versuch kommt beim Server an, aber die Antwort geht verloren – das Gerät versucht es noch einmal
    await page.evaluate(() => {
      const app = (window as unknown as { Sammlung: { move(type: string, payload: object, options: object): Promise<boolean | null> } }).Sammlung;
      const move = app.move.bind(app);
      let lost = false;
      app.move = async (type, payload, options) => {
        if (lost) return move(type, payload, options);
        lost = true;
        void move(type, payload, options);
        await new Promise((r) => setTimeout(r, 1200));
        return null;
      };
      // der neue Stand kommt erst mit der zweiten Antwort an (das Funkloch hält auch ihn auf)
    });
    await cell(page, '-1,0').click();
    await page.click('#fl-place');
    await zoomed(page).waitFor();
    await spot(page, 'Stadt').click();
    // Der Häkchen-Knopf ist groß und liegt neben dem Plättchen – nicht auf einer Stelle für eine Figur
    const confirm = (await page.locator('#fl-confirm').boundingBox())!;
    assert.ok(confirm.width >= 50 && confirm.height >= 50, `Häkchen ${confirm.width}×${confirm.height}`);
    for (const mark of await page.locator('.fl-spot').all()) {
      const box = (await mark.boundingBox())!;
      const gap = Math.hypot(box.x + box.width / 2 - confirm.x - confirm.width / 2, box.y + box.height / 2 - confirm.y - confirm.height / 2) - box.width / 2 - confirm.width / 2;
      assert.ok(gap >= 16, `Abstand zur Stelle: ${gap.toFixed(1)}px`);
    }
    await page.click('#fl-confirm:not([disabled])');
    await zoomed(page).waitFor({ state: 'detached' });
    await page.waitForTimeout(1500);
    const game = (await serverRoom(page)).game as FlickenlandGame;
    const view = game.view(new Set());
    assert.equal(view.board.length, 2, 'genau ein Plättchen gelegt');
    assert.equal(view.lastMove?.seq, 1);
    assert.equal(await page.locator('.toast.error').count(), 0, 'kein Fehlerhinweis');
    assert.equal(await page.locator('#fl-place').textContent(), 'Legen');
    assert.deepEqual(page.errors, []);
  });

  test('keine Antwort vom Server: der Knopf zeigt den Zug als unterwegs, danach ein Hinweis und er ist wieder frei', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'alone', 'flickenland');
    await stack(page, '0000', '0001', '0000', '0000');
    await startGame(page);
    await page.evaluate(() => {
      const app = (window as unknown as { Sammlung: { move(): Promise<null> } }).Sammlung;
      app.move = () => new Promise((r) => setTimeout(() => r(null), 300));
    });
    await cell(page, '-1,0').click();
    await page.click('#fl-place');
    await zoomed(page).waitFor();
    await page.click('#fl-confirm:not([disabled])');
    await page.locator('#fl-confirm.busy[disabled]').waitFor();
    await page.locator('.toast.error', { hasText: 'das Plättchen wurde nicht gelegt' }).waitFor();
    await page.locator('#fl-confirm:not(.busy):not([disabled])').waitFor();
    assert.equal(((await serverRoom(page)).game as FlickenlandGame).view(new Set()).board.length, 1);
    assert.deepEqual(page.errors, []);
  });

  test('fester Stapel: die Anzeige zählt herunter, am Ende wird die Hand kleiner', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'alone', 'flickenland');
    await page.click('[data-setting="plaettchen"][data-value="8"]');
    await page.locator('#lobby-settings .on', { hasText: '8' }).waitFor();
    await startGame(page);
    // 1 Start + 8 Plättchen, davon liegt eines und drei sind auf der Hand
    const chip = page.locator('#fl-stack');
    assert.equal(await chip.locator('b').textContent(), '5');
    assert.match(await chip.getAttribute('aria-label') ?? '', /^Stapel: noch 5 Plättchen – \d mit Stadt, \d mit Pfad, \d mit Ruine$/);
    // Ein Tipp auf den Stapel zeigt, welche Sorten noch kommen und wie oft – noch ein Tipp klappt die Liste wieder zu
    assert.equal(await page.locator('#fl-rest').isVisible(), false);
    await chip.click();
    await page.locator('#fl-rest .fl-rest-item').first().waitFor();
    assert.equal(await page.locator('#fl-stack').getAttribute('aria-expanded'), 'true');
    const kinds = await page.$$eval('#fl-rest .fl-rest-item', (els) => els.map((el) => [(el as HTMLElement).dataset.kind, Number(el.querySelector('b')!.textContent!.slice(1))] as const));
    assert.equal(kinds.reduce((sum, [, n]) => sum + n, 0), 5);
    assert.equal(new Set(kinds.map(([kind]) => kind)).size, kinds.length, 'jede Sorte nur einmal');
    assert.match(await page.locator('#fl-rest .fl-rest-title').textContent() ?? '', /Noch im Stapel: 5/);
    await page.locator('#fl-stack').click();
    await page.locator('#fl-rest').waitFor({ state: 'hidden' });
    const game = (await serverRoom(page)).game as FlickenlandGame;
    const left = () => game.view(new Set()).turnsLeft[game.seats[0].id];
    for (let turn = 0; turn < 5 && left() > 3; turn++) {
      const before = left();
      await placeAnywhere(page);
      await page.waitForFunction((n) => !document.querySelector('#fl-zoomed:not([hidden])') && Number(document.querySelector('.fl-player small')?.textContent?.replace('×', '')) < n, before);
    }
    if (left() === 3) {
      // Der Stapel ist leer – jetzt schrumpft die Hand mit jedem Zug
      assert.equal(await chip.locator('b').textContent(), '0');
      assert.equal(await chip.locator('small').textContent(), 'leer');
      assert.equal(await page.locator('.fl-pick').count(), 3);
      await placeAnywhere(page);
      await page.locator('.fl-pick').nth(2).waitFor({ state: 'detached' });
      assert.equal(await page.locator('.fl-pick').count(), 2);
    }
    await noHorizontalOverflow(page);
    assert.deepEqual(page.errors, []);
  });

  test('nichts hängt: passendes Plättchen ist vorgewählt, Drehen überspringt Unpassendes, Hinweis ist sichtbar', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'alone', 'flickenland');
    // Start: Stadt oben, sonst Pfade – keine Ödlandkante. Hand: Ödland (passt nie), Pfad nach unten (passt erst gedreht), Pfad/Stadt/Pfad/Ödland
    await stack(page, '1222', '0000', '0020', '2120');
    await startGame(page);
    await status(page).filter({ hasText: 'Du bist dran.' }).waitFor();
    // Vorgewählt ist das erste Plättchen, das passt – gleich so gedreht, dass Felder leuchten
    assert.equal(await page.locator('.fl-pick.sel').getAttribute('data-pick'), '1');
    assert.match(await pickCode(page, 1) ?? '', /^0002/);
    assert.ok(await page.locator('.fl-cell.ok').count() > 0);
    assert.match(await page.textContent('.fl-hint') ?? '', /Tippe ein leuchtendes Feld an/);
    // Das Ödland-Plättchen ist als unpassend gekennzeichnet
    assert.equal(await page.locator('.fl-pick.dead').count(), 1);
    assert.equal(await page.locator('.fl-pick.dead .fl-dead').count(), 1);
    assert.equal(await page.getAttribute('.fl-pick[data-pick="0"]', 'aria-label'), 'Plättchen 1 – passt gerade nirgends');
    // Landschaft, Hand, Knöpfe und Hinweis sind am Handy ohne Scrollen zu sehen
    const view = await page.evaluate(() => ({ y: window.scrollY, h: window.innerHeight,
      hint: document.querySelector('.fl-hint')!.getBoundingClientRect().bottom, board: document.querySelector('#fl-board')!.getBoundingClientRect().top }));
    assert.ok(view.y === 0 && view.board >= 0 && view.hint <= view.h, JSON.stringify(view));
    // „Drehen“ überspringt die Drehung, die nirgends passt (Pfad nach unten) – Knopf und Tipp aufs gewählte Plättchen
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

  test('Siegerehrung: Die Streifen haben in jeder Zeile dieselben Farben – auch beim letzten Platz', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'solo', 'flickenland');
    await startGame(page);
    const room = await serverRoom(page);
    // Anna hat Punkte, der Computer weniger – er landet auf dem letzten Platz
    const inner = room.game as unknown as { finish(): void; credit(seatId: string, points: number, kind: number): void };
    inner.credit(room.game.seats[0].id, 6, 1);
    inner.credit(room.game.seats[1].id, 2, 2);
    inner.finish();
    broadcast(room);
    await page.locator('#finish-dialog[open]').waitFor();
    await page.locator('#podium li.loser .pextra .fl-track').waitFor();
    // warten, bis die Zeile fertig eingesackt ist
    await page.waitForFunction(() => document.querySelector('#podium li.loser')!.getAnimations().every((a) => a.playState === 'finished'));
    assert.equal(await page.locator('#podium li.loser').evaluate((el) => getComputedStyle(el).filter), 'none');
    assert.deepEqual(page.errors, []);
  });

  test('gegen den Computer: er legt nach mir, dann bin ich wieder dran', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'solo', 'flickenland');
    await stack(page);
    await startGame(page);
    await status(page).filter({ hasText: 'Du bist dran.' }).waitFor();
    // Ohne Figur legen: Feld antippen, „Legen“, „Ohne Figur legen“
    await cell(page, '1,0').click();
    await page.click('#fl-place');
    assert.deepEqual(await spotLabels(page), ['Figur ins Ödland']);
    assert.equal(await page.getAttribute('#fl-confirm', 'aria-label'), 'Ohne Figur legen');
    await page.click('#fl-confirm');
    await cell(page, '1,0').and(page.locator('.full')).waitFor();
    assert.equal(await cell(page, '1,0').locator('.pawn').count(), 0);
    await status(page).filter({ hasText: 'Du bist dran.Zuletzt: Robbi hat gelegt.' }).waitFor();
    assert.equal(await status(page).evaluate((el) => el.classList.contains('mine')), true, 'selbst dran: hervorgehoben');
    assert.equal(await page.locator('.fl-cell.full').count(), 3);
    assert.equal(await page.locator('.fl-player.on .fl-pname').textContent(), 'Anna');
    assert.equal(await page.locator('.fl-cell.full .pawn').count() + await page.locator('.fl-figs .fl-pawn.free').count() >= 8, true);
    assert.deepEqual(await figs(page, 'Anna'), [4, 0]);
    // Der Vorrat des Computers steht klein neben dem eigenen
    assert.match(await page.locator('.fl-res:not(.own)').getAttribute('aria-label') ?? '', /^Robbi: \d Figuren? frei, \d gesetzt(, \d zugewandert)?$/);
    await noHorizontalOverflow(page);
    assert.deepEqual(page.errors, []);
  });

  test('online: nur wer dran ist, kann legen; alle sehen Landschaft und Figuren', async () => {
    const anna = await phone();
    const ben = await phone(devices['Pixel 7']);
    await createRoom(anna, 'Anna', 'online', 'flickenland');
    await joinRoom(ben, anna, 'Ben');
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
    await spot(anna, 'Ödland').click();
    await anna.click('#fl-confirm');
    await cell(ben, BELOW).and(ben.locator('.full')).waitFor();
    await status(ben).filter({ hasText: 'Du bist dran.Zuletzt: Anna hat gelegt und eine Figur gesetzt.' }).waitFor();
    await cell(ben, BELOW).locator('.pawn').waitFor();
    await status(anna).filter({ hasText: 'Ben ist dran.Zuletzt: Du hast gelegt' }).waitFor();
    assert.equal(await status(anna).evaluate((el) => el.classList.contains('mine')), false);
    assert.equal(await anna.locator('.fl-cell.ok').count(), 0);
    // Beide sehen, wie viele Figuren wer noch hat – in der Spielerleiste und bei der Hand
    assert.deepEqual(await figs(ben, 'Anna'), [3, 1]);
    assert.equal(await ben.locator('.fl-res:not(.own)').getAttribute('aria-label'), 'Anna: 3 Figuren frei, 1 gesetzt');
    assert.equal(await ben.locator('.fl-res:not(.own) .fl-pawn.out').count(), 1);
    assert.equal(await reserve(ben).textContent(), '4 frei · 0 gesetzt');
    assert.equal(await reserve(anna).textContent(), '3 frei · 1 gesetzt');

    // Ben legt sein Stadt-Plättchen (Ödland oben) unter Annas: Die Ödland gehört schon Anna, frei ist nur die Stadt
    await cell(ben, '0,2').click();
    await ben.click('#fl-place');
    assert.deepEqual(await spotLabels(ben), ['Figur in die Stadt']);
    // Annas Plättchen darüber ist angeschnitten mit ihrer Figur zu sehen
    assert.equal(await ben.locator('#fl-zoomed .fl-zcell:not(.main) .pawn').count(), 1);
    await spot(ben, 'Stadt').click();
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
    assert.equal(await page.locator('.fl-pick .fl-tile[data-code="00000-"]').count(), 3, 'Annas Hand: nur Ödland');
    await placeAnywhere(page);
    await status(page).filter({ hasText: 'Ben ist dran.' }).waitFor();
    assert.equal(await page.locator('.fl-pick .fl-tile[data-code="01111-"]').count(), 3, 'Bens Hand: Stadt');
    assert.equal(await page.getAttribute('.fl-res.own .fl-res-icons', 'aria-label'), 'Ben: 4 Figuren frei, 0 gesetzt');
    await noHorizontalOverflow(page);
    const board = await page.locator('#fl-board').boundingBox();
    assert.ok(board && board.width <= 561 && board.y + board.height < 800, JSON.stringify(board));
    assert.deepEqual(page.errors, []);
  });
});
