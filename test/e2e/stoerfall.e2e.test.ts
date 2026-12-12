// Browser-Tests für „Störfall“: Station, Verdacht, Karte zeigen, Notizblock, Anklage und Ende.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { devices, type Page } from 'playwright';
import type { StoerfallGame } from '../../src/games/stoerfall/game.js';
import { broadcast, createRoom, env, phone as newPhone, serverRoom, startGame } from './setup.js';

const phone = (options: Parameters<typeof newPhone>[0] = devices['iPhone 13']) => newPhone(options);
const panel = (page: Page) => page.locator('#sf-panel');
const newest = (page: Page) => page.locator('#sf-log li').first();
const SOLUTION = { who: 0, module: 0, tool: 0 };

async function join(page: Page, code: string, name: string) {
  await page.goto(`${env.url}/stoerfall?raum=${code}`);
  await page.fill('#invite-name', name);
  await page.press('#invite-name', 'Enter');
  await page.locator('#seat-list .seat', { hasText: name }).waitFor();
}

/** Online-Partie mit festgelegten Karten: Lösung Vega · Brücke · Magnet, Anna steht auf der Brücke. */
async function table(names: string[], hands: string[][], places: number[]) {
  const pages: Awaited<ReturnType<typeof phone>>[] = [];
  for (const [i, name] of names.entries()) {
    const page = await phone(i === 1 ? devices['Pixel 7'] : undefined);
    if (i === 0) await createRoom(page, name, 'online', 'stoerfall');
    else {
      const code = await pages[0].evaluate(() => (window as unknown as { Sammlung: { roomCode: string } }).Sammlung.roomCode);
      await join(page, code, name);
    }
    pages.push(page);
  }
  await pages[0].locator('#seat-list .seat', { hasText: names.at(-1)! }).waitFor();
  await startGame(pages[0]);
  const room = await serverRoom(pages[0]);
  (room.game as StoerfallGame).deal(SOLUTION, hands, places);
  broadcast(room);
  for (const page of pages) await page.locator('.sf-svg').waitFor();
  return pages;
}

/** Wählt Crew, Modul und Werkzeug und drückt den Knopf (bei der Anklage zweimal). */
async function choose(page: Page, who: number, module: number, tool: number, accuse = false) {
  if (accuse) await page.click('#sf-mode');
  await page.click(`#sf-panel [data-pick="who"][data-index="${who}"]`);
  await page.click(`#sf-panel [data-pick="module"][data-index="${module}"]`);
  await page.click(`#sf-panel [data-pick="tool"][data-index="${tool}"]`);
  await page.click('#sf-go');
  if (accuse) {
    await page.locator('#sf-go', { hasText: 'Wirklich anklagen?' }).waitFor();
    await page.click('#sf-go');
  }
}

describe('Störfall im Browser', () => {
  test('Regal → Spielseite: Station mit acht Modulen, eigene Karten im Notizblock, Verdacht gegen Computer', async () => {
    const page = await phone();
    await page.goto(env.url);
    const box = page.locator('#shelf .box[data-game="stoerfall"]');
    assert.match(await box.textContent() ?? '', /Störfall.*2–6 Personen/s);
    await box.click();
    await page.locator('#modes .mode').first().waitFor();
    assert.deepEqual(await page.$$eval('#modes [data-mode]', (els) => els.map((el) => (el as HTMLElement).dataset.mode)), ['solo', 'online']);
    await createRoom(page, 'Anna', 'solo', 'stoerfall');
    await startGame(page);
    await page.locator('.sf-svg').waitFor();
    assert.equal(await page.locator('.sf-module').count(), 8);
    assert.equal(await page.locator('.sf-token').count(), 3);
    // Zu dritt: fünf Karten für alle, zwei liegen offen – alles steht schon im Notizblock
    assert.equal(await page.locator('.sf-note').count(), 20);
    assert.equal(await page.locator('.sf-note.own').count(), 5);
    assert.equal(await page.locator('.sf-note.known:not(.own)').count(), 2);
    // Von der Brücke aus sind fünf Module in Reichweite; ohne vollständige Auswahl geht nichts
    assert.equal(await page.locator('.sf-module.can').count(), 5);
    assert.ok(await page.locator('#sf-go').isDisabled());
    await page.click('.sf-module.can[data-module="2"]');
    await page.locator('#sf-panel [data-pick="module"][data-index="2"].on').waitFor();
    await page.click('#sf-panel [data-pick="who"][data-index="0"]');
    await page.click('#sf-panel [data-pick="tool"][data-index="0"]');
    await page.click('#sf-go');
    await page.locator('#sf-log li', { hasText: 'Du verdächtigst: Vega · Labor · Magnet' }).waitFor();
    await page.click('#open-rules');
    const rules = await page.textContent('#rules-dialog-body') ?? '';
    for (const word of ['Verdacht', 'Notizblock', 'Anklage', 'scheidest du aus']) assert.match(rules, new RegExp(word));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'kein seitlicher Überlauf');
    assert.deepEqual(page.errors, []);
  });

  test('online: wer mehrere passende Karten hat, sucht eine aus – nur die beiden Beteiligten sehen sie', async () => {
    const [anna, ben, cleo] = await table(['Anna', 'Ben', 'Cleo'], [['w1', 'm1', 't1'], ['w3', 'm3', 't3'], ['w2', 'm2', 't2']], [0, 3, 5]);
    // Fremde Karten kommen gar nicht erst aufs Gerät
    const hands = await ben.evaluate(() => Object.values((window as unknown as { Sammlung: { room: { game: { hands: Record<string, string[]> } } } }).Sammlung.room.game.hands));
    assert.deepEqual(hands, [['m3', 't3', 'w3']]);
    assert.match(await panel(ben).textContent() ?? '', /Anna ist dran/);

    // Ben kann nichts zeigen, Cleo hat alle drei Karten und muss wählen
    await choose(anna, 2, 2, 2);
    await cleo.locator('#sf-panel [data-show]').first().waitFor();
    assert.deepEqual(await cleo.$$eval('#sf-panel [data-show]', (els) => els.map((el) => (el as HTMLElement).dataset.show)), ['m2', 't2', 'w2']);
    assert.match(await panel(anna).textContent() ?? '', /Cleo sucht eine Karte aus/);
    assert.match(await panel(ben).textContent() ?? '', /Cleo sucht eine Karte aus/);
    await cleo.click('#sf-panel [data-show="t2"]');

    await newest(anna).filter({ hasText: 'Cleo zeigt dir' }).waitFor();
    assert.match(await newest(anna).textContent() ?? '', /Kühlmittel/);
    assert.match(await newest(cleo).textContent() ?? '', /Du zeigst.*Kühlmittel/);
    await newest(ben).filter({ hasText: 'Cleo zeigt Anna eine Karte' }).waitFor();
    assert.equal(await newest(ben).locator('.card').count(), 0);
    // Annas Notizblock trägt die Karte ein, Bens nicht
    assert.match(await anna.locator('.sf-note.known[data-note="t2"]').textContent() ?? '', /Cleo/);
    assert.equal(await ben.locator('.sf-note.known[data-note="t2"]').count(), 0);
    // Anna steht jetzt im Labor
    assert.equal(await anna.locator('.sf-module[data-module="2"] .sf-token').count(), 1);

    // Ben fragt nach etwas, das niemand hat: Das sehen alle
    await ben.locator('#sf-go').waitFor();
    await choose(ben, 0, 4, 0);
    await newest(anna).filter({ hasText: 'niemand kann eine Karte zeigen' }).waitFor();
    assert.deepEqual([...anna.errors, ...ben.errors, ...cleo.errors], []);
  });

  test('Notizblock: selbst streichen und merken – bleibt nach dem Neuladen', async () => {
    const [anna] = await table(['Anna', 'Ben'], [['w1', 'm1', 't1'], ['w2', 'm2', 't2']], [0, 4]);
    const note = anna.locator('.sf-note[data-note="w2"]');
    await note.click();
    await anna.locator('.sf-note.crossed[data-note="w2"]').waitFor();
    await anna.reload();
    await anna.locator('.sf-note.crossed[data-note="w2"]').waitFor();
    await note.click();
    assert.match(await note.textContent() ?? '', /\?/);
    await note.click();
    assert.equal(await anna.locator('.sf-note.crossed[data-note="w2"]').count(), 0);
    // Bekannte Karten lassen sich nicht umstellen
    assert.ok(await anna.locator('.sf-note[data-note="w1"]').isDisabled());
    assert.deepEqual(anna.errors, []);
  });

  test('falsche Anklage: ausgeschieden, die anderen spielen weiter – richtige Anklage gewinnt und zeigt die Lösung', async () => {
    const [anna, ben, cleo] = await table(['Anna', 'Ben', 'Cleo'], [['w1', 'm1', 't1'], ['w3', 'm3', 't3'], ['w2', 'm2', 't2']], [0, 3, 5]);
    // Bei der Anklage sind alle Module wählbar, und es wird nachgefragt
    await choose(anna, 1, 5, 0, true);
    await newest(ben).filter({ hasText: 'Anna klagt an: Bolt · Frachtraum · Magnet – falsch.' }).waitFor();
    await anna.locator('.sf-player.out', { hasText: 'Anna' }).waitFor();
    assert.match(await panel(anna).textContent() ?? '', /Du bist ausgeschieden/);
    assert.equal(await anna.locator('#sf-go').count(), 0);

    await ben.locator('#sf-go').waitFor();
    await choose(ben, 0, 0, 0, true);
    for (const page of [anna, ben, cleo]) {
      await page.locator('#finish-dialog[open]').waitFor();
      assert.match(await page.textContent('#winner-line') ?? '', /Ben gewinnt!/);
    }
    assert.match(await ben.locator('#podium li').first().textContent() ?? '', /Fall gelöst/);
    assert.match(await ben.locator('#podium').textContent() ?? '', /falsch angeklagt/);
    assert.match(await cleo.locator('.sf-solution').textContent() ?? '', /Vega.*Brücke.*Magnet/s);
    assert.equal(await cleo.locator('.sf-module.crime[data-module="0"]').count(), 1);
    assert.equal(await cleo.locator('.sf-note.solution').count(), 3);
    assert.deepEqual([...anna.errors, ...ben.errors, ...cleo.errors], []);
  });
});
