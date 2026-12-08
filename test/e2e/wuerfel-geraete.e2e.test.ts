// Layout-Prüfung auf vielen Handys: kleine iPhones, große iPhones, Querformat und Klapp-Handys.
// Mit E2E_SCREENSHOTS=<ordner> werden zusätzlich Bildschirmfotos gespeichert.

import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { devices, type Page } from 'playwright';
import { addSeat, createRoom, env, phone, roll, startGame } from './setup.js';

const DEVICES = [
  'iPhone SE',
  'iPhone SE (3rd gen)',
  'iPhone 13 Mini',
  'iPhone 15',
  'iPhone 16e',
  'iPhone 17',
  'iPhone 17 Pro',
  'iPhone Air',
  'iPhone 17 Pro Max',
  'iPhone 17 landscape',
  'iPhone 17 Pro landscape',
  'iPhone SE landscape',
  'iPhone 17 Pro Max landscape',
  'Galaxy Z Fold 7 Cover',
  'Galaxy Z Fold 7',
  'Galaxy Z Flip 7',
  'Galaxy Z Flip 7 Cover',
  'Pixel 7',
] as const;

const shotDir = process.env.E2E_SCREENSHOTS;
if (shotDir) mkdirSync(shotDir, { recursive: true });
async function shot(page: Page, device: string, step: string, fullPage = false) {
  if (shotDir) await page.screenshot({ path: join(shotDir, `${device.replace(/\W+/g, '-')}-${step}.png`), fullPage });
}

async function noHorizontalOverflow(page: Page, where: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `${where}: ${overflow}px seitlicher Überlauf`);
}

/** Liegt das Element vollständig im sichtbaren Bereich (ohne Scrollen)? */
async function fullyVisible(page: Page, selector: string) {
  return page.$eval(selector, (el) => {
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.left >= 0 && r.bottom <= window.innerHeight && r.right <= window.innerWidth;
  });
}

describe('Layout auf Handys', () => {
  for (const name of DEVICES) {
    test(name, async () => {
      const descriptor = devices[name];
      assert.ok(descriptor, `Gerät ${name} unbekannt`);
      const page = await phone(descriptor);

      // Startseite (Spieleregal) und Spielseite
      await page.goto(env.url);
      await page.locator('#shelf .box').first().waitFor();
      await noHorizontalOverflow(page, 'Startseite');
      await shot(page, name, '1-start');
      await page.goto(`${env.url}/wuerfel`);
      await page.locator('#modes .mode').first().waitFor();
      await noHorizontalOverflow(page, 'Spielseite');
      await shot(page, name, '1b-spielseite', true);

      // Einrichtung: Online-Raum, vier Personen an diesem Gerät
      await createRoom(page, 'Anna');
      for (const n of ['Ben', 'Charlotte', 'Dieter']) await addSeat(page, n);
      await noHorizontalOverflow(page, 'Einrichtung');
      const placeholderFits = await page.$eval('#seat-name', (el) => {
        const input = el as HTMLInputElement;
        const probe = document.createElement('span');
        probe.style.cssText = `font:${getComputedStyle(input).font};position:absolute;visibility:hidden;white-space:nowrap`;
        probe.textContent = input.placeholder;
        document.body.append(probe);
        const fits = probe.getBoundingClientRect().width <= input.clientWidth - 20;
        probe.remove();
        return fits;
      });
      assert.ok(placeholderFits, 'Platzhalter im Namensfeld ist lesbar');
      const codeLines = await page.$eval('#invite-code-big', (el) => el.getClientRects().length);
      assert.equal(codeLines, 1, 'Raumcode in einer Zeile');
      const chipHeight = await page.$eval('#room-tools .chip', (el) => el.getBoundingClientRect().height);
      assert.ok(chipHeight < 44, `Raumcode bricht um (${chipHeight}px hoch)`);
      // Zusatzknöpfe gleich breit nebeneinander, Start-Knopf volle Breite
      const actions = await page.$$eval('.lobby-actions .btn:not([hidden]), #start', (els) => els.map((el) => {
        const r = el.getBoundingClientRect();
        return { top: Math.round(r.top), width: Math.round(r.width), left: Math.round(r.left) };
      }));
      const [bot, shuffle, start] = actions;
      assert.equal(bot.top, shuffle.top, 'Computer dazu und Reihenfolge auslosen nebeneinander');
      assert.ok(Math.abs(bot.width - shuffle.width) <= 1, 'beide gleich breit');
      assert.ok(Math.abs(start.left - bot.left) <= 1 && start.width >= bot.width * 2, 'Start-Knopf über die ganze Breite');
      // Kopfzeile mit Puffer: Safari rendert Schrift etwas breiter als Chromium; breitester Raumcode
      const topbarSlack = await page.evaluate(() => {
        document.getElementById('room-code')!.textContent = 'WWMW';
        const bar = document.querySelector('.topbar')!;
        const style = getComputedStyle(bar);
        const inner = bar.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        const used = [...bar.children].reduce((sum, el) => sum + el.getBoundingClientRect().width, 0) + parseFloat(style.columnGap);
        return inner - used;
      });
      assert.ok(topbarSlack >= 6, `Kopfzeile zu knapp (${topbarSlack.toFixed(1)}px Luft)`);
      await shot(page, name, '2-einrichtung', true);

      // Spiel
      await startGame(page);
      await page.evaluate(() => window.scrollTo(0, 0));
      assert.ok(await fullyVisible(page, '#roll'), 'Würfeln-Knopf ist ohne Scrollen sichtbar');

      // Hervorhebung in der wischbaren Spielerleiste: kein äußerer Schein, der eckig abgeschnitten würde
      const outerGlow = await page.$eval('#players-strip .strip-item.current', (el) =>
        getComputedStyle(el).boxShadow.split(/,(?![^(]*\))/).filter((sh) => !sh.includes('inset') && !/ 0px 0px 0px /.test(` ${sh.replace(/rgba?\([^)]*\)/, '').trim()} `)));
      assert.deepEqual(outerGlow, [], 'äußerer Schein in der Spielerleiste wird abgeschnitten');

      await roll(page, [6, 6, 6, 2, 3]);
      await noHorizontalOverflow(page, 'Spiel');
      const dieSize = await page.$eval('#dice .die', (el) => el.getBoundingClientRect().width);
      assert.ok(dieSize >= 44, `Würfel zu klein zum Antippen (${dieSize}px)`);
      const diceInside = await page.$$eval('#dice .die', (els) => {
        const felt = document.getElementById('felt')!.getBoundingClientRect();
        return els.every((el) => {
          const r = el.getBoundingClientRect();
          return r.left >= felt.left && r.right <= felt.right;
        });
      });
      assert.ok(diceInside, 'alle Würfel liegen auf dem Tisch');

      // Halten per Antippen (Touch)
      await page.tap('#dice [data-die="0"]');
      await page.locator('#dice [data-die="0"].held').waitFor();
      await page.tap('#dice [data-die="1"]');
      await page.locator('#dice [data-die="1"].held').waitFor();
      // „gehalten“ steht vollständig unter dem eigenen Würfel und überschneidet sich nicht
      const tags = await page.$$eval('#dice .held-tag', (els) => els.map((el) => {
        const r = el.getBoundingClientRect();
        const die = el.closest('.die')!.getBoundingClientRect();
        return { left: r.left, right: r.right, dieLeft: die.left, dieRight: die.right, cut: el.scrollWidth > el.clientWidth };
      }));
      assert.equal(tags.length, 2);
      for (const t of tags) {
        assert.ok(!t.cut, 'Beschriftung „gehalten“ wird abgeschnitten');
        assert.ok(t.left >= t.dieLeft - 0.5 && t.right <= t.dieRight + 0.5, 'Beschriftung breiter als der Würfel');
      }
      assert.ok(tags[0].right <= tags[1].left, 'Beschriftungen überschneiden sich');
      await page.tap('#dice [data-die="1"]');
      await page.locator('#dice [data-die="1"]:not(.held)').waitFor();

      // Feld im Bogen antippen → Bestätigungsleiste vollständig sichtbar
      await page.locator('#sheet [data-pick="sechser"]').scrollIntoViewIfNeeded();
      const cell = await page.$eval('#sheet [data-pick="sechser"]', (el) => el.getBoundingClientRect());
      assert.ok(cell.width >= 30 && cell.height >= 26, `Bogenfeld zu klein (${cell.width}×${cell.height})`);
      await page.tap('#sheet [data-pick="sechser"]');
      await page.locator('#confirm-bar:not([hidden])').waitFor();
      await page.$eval('#confirm-bar', (el) => Promise.all(el.getAnimations().map((a) => a.finished)));
      assert.ok(await fullyVisible(page, '#confirm-bar'), 'Bestätigungsleiste vollständig sichtbar');
      assert.ok(await fullyVisible(page, '#confirm-ok'), 'Eintragen-Knopf sichtbar');
      const textLines = await page.$eval('#confirm-text b', (el) => el.getClientRects().length);
      assert.ok(textLines <= 1, `Text der Bestätigungsleiste bricht ${textLines}-mal um`);
      await shot(page, name, '3-spiel');
      await page.tap('#confirm-ok');
      await page.locator('#sheet td.val', { hasText: '18' }).waitFor();
      await page.evaluate(() => window.scrollTo(0, 0));
      await shot(page, name, '4-bogen', true);

      // Ergebnis-Dialog passt auf den Bildschirm
      await page.evaluate(() => {
        const dialog = document.getElementById('finish-dialog') as HTMLDialogElement;
        document.getElementById('winner-line')!.textContent = 'Charlotte gewinnt!';
        document.getElementById('podium')!.innerHTML = ['Anna', 'Ben', 'Charlotte', 'Dieter', 'Eva', 'Friedrich']
          .map((n, i) => `<li><span class="place">${i + 1}.</span><span class="pname">${n}</span><b>${300 - i * 20}</b></li>`).join('');
        dialog.showModal();
        return Promise.all(dialog.getAnimations().map((a) => a.finished));
      });
      assert.ok(await fullyVisible(page, '#finish-dialog'), 'Ergebnis-Dialog passt auf den Bildschirm');
      const dialogOverflow = await page.$eval('#finish-dialog', (el) => el.scrollWidth - el.clientWidth);
      assert.ok(dialogOverflow <= 0, `Ergebnis-Dialog läuft ${dialogOverflow}px seitlich über`);
      for (const button of ['#view-result', '#play-again']) {
        await page.locator(button).scrollIntoViewIfNeeded();
        assert.ok(await fullyVisible(page, button), `${button} vollständig sichtbar`);
      }
      await shot(page, name, '5-ergebnis');

      assert.deepEqual(page.errors, []);
      await page.context().close();
    });
  }
});
