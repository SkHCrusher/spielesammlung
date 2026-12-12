// Browser-Tests für „Störfall“: Plan, Würfeln und Ziehen, Verdacht, Karte zeigen, Notizblock, Anklage und Ende.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { devices, type Page } from 'playwright';
import { ring, type StoerfallGame } from '../../src/games/stoerfall/game.js';
import { broadcast, createRoom, dice, env, phone as newPhone, serverRoom, startGame } from './setup.js';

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

/** Online-Partie mit festgelegten Karten und Figuren (Felder je Crew-Figur). Lösung: Kapitänin · Brücke · Magnet. */
async function table(names: string[], hands: string[][], figures: number[]) {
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
  (room.game as StoerfallGame).deal(SOLUTION, hands, figures);
  broadcast(room);
  for (const page of pages) await page.locator('.sf-svg').waitFor();
  return pages;
}

/** Im Modul: Crew-Mitglied und Werkzeug wählen und den Verdacht äußern. */
async function suspect(page: Page, who: number, tool: number) {
  await page.click(`#sf-panel [data-pick="who"][data-index="${who}"]`);
  await page.click(`#sf-panel [data-pick="tool"][data-index="${tool}"]`);
  await page.click('#sf-go');
}

/** Anklage mit allen drei Karten – wird einmal nachgefragt. */
async function accuse(page: Page, who: number, module: number, tool: number) {
  await page.click('#sf-mode');
  await page.click(`#sf-panel [data-pick="who"][data-index="${who}"]`);
  await page.click(`#sf-panel [data-pick="module"][data-index="${module}"]`);
  await page.click(`#sf-panel [data-pick="tool"][data-index="${tool}"]`);
  await page.click('#sf-go');
  await page.locator('#sf-go', { hasText: 'Wirklich anklagen?' }).waitFor();
  await page.click('#sf-go');
}

const HANDS = [['w1', 'm1', 't1'], ['w3', 'm3', 't3'], ['w2', 't2']];

describe('Störfall im Browser', () => {
  test('Regal → Spielseite: Plan mit neun Modulen und sechs Figuren; würfeln, ins Modul ziehen, Verdacht äußern', async () => {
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
    assert.equal(await page.locator('.sf-module').count(), 9);
    assert.equal(await page.locator('.sf-field').count(), 40);
    assert.equal(await page.locator('.sf-token').count(), 6, 'alle sechs Crew-Figuren stehen auf der Station');
    assert.equal(await page.locator('.sf-token.npc').count(), 3);
    // Zu dritt: sechs Karten für alle – die eigenen stehen schon im Notizblock
    assert.equal(await page.locator('.sf-note').count(), 21);
    assert.equal(await page.locator('.sf-note.own').count(), 6);
    assert.match(await page.locator('.sf-player').first().textContent() ?? '', /Kapitänin · 6 Karten/);
    // Mit einer 3 geht es in die Brücke oder genau drei Felder weit
    dice.push(1, 2);
    await page.click('#sf-roll');
    await page.locator('.sf-dice[aria-label="Wurf: 1 und 2"]').waitFor();
    assert.equal(await page.locator('.sf-field.can').count(), 3);
    assert.deepEqual(await page.$$eval('#sf-panel [data-go]', (els) => els.map((el) => el.textContent?.trim())), ['🎛️Brücke']);
    await page.click('.sf-module.can[data-module="0"]');
    await page.locator('#sf-go').waitFor();
    assert.match(await panel(page).textContent() ?? '', /in: Brücke/);
    assert.ok(await page.locator('#sf-go').isDisabled());
    // Ingenieur (Figur des ersten Computers) wird in die Brücke geholt
    await suspect(page, 1, 1);
    await page.locator('#sf-log li', { hasText: 'Du verdächtigst: Ingenieur · Brücke · Kabelschere' }).waitFor();
    assert.equal(await page.locator('.sf-module[data-module="0"] .sf-token').count(), 2);
    await page.locator('#sf-pass', { hasText: 'Zug beenden' }).waitFor();
    await page.click('#open-rules');
    const rules = await page.textContent('#rules-dialog-body') ?? '';
    for (const word of ['würfelt', 'Wartungsschacht', 'Verdacht', 'Notizblock', 'Anklage', 'scheidest du aus']) assert.match(rules, new RegExp(word));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'kein seitlicher Überlauf');
    assert.deepEqual(page.errors, []);
  });

  test('online: Schacht, Karte aussuchen und zeigen – nur die Beteiligten sehen sie; wer geholt wurde, darf bleiben', async () => {
    const [anna, ben, cleo] = await table(['Anna', 'Ben', 'Cleo'], HANDS, [0]);
    // Fremde Karten kommen gar nicht erst aufs Gerät
    const hands = await ben.evaluate(() => Object.values((window as unknown as { Sammlung: { room: { game: { hands: Record<string, string[]> } } } }).Sammlung.room.game.hands));
    assert.deepEqual(hands, [['m3', 't3', 'w3']]);
    assert.match(await panel(ben).textContent() ?? '', /Anna ist dran/);

    // Anna kriecht durch den Schacht in die Kombüse und verdächtigt Ärztin (Cleos Figur) mit dem Kühlmittel
    await anna.click('#sf-shaft');
    await anna.locator('#sf-go').waitFor();
    await suspect(anna, 2, 2);
    await cleo.locator('#sf-panel [data-show]').first().waitFor();
    assert.deepEqual(await cleo.$$eval('#sf-panel [data-show]', (els) => els.map((el) => (el as HTMLElement).dataset.show)), ['t2', 'w2']);
    assert.match(await panel(anna).textContent() ?? '', /Cleo sucht eine Karte aus/);
    assert.match(await panel(ben).textContent() ?? '', /Cleo sucht eine Karte aus/);
    await cleo.click('#sf-panel [data-show="t2"]');

    await newest(anna).filter({ hasText: 'Cleo zeigt dir' }).waitFor();
    assert.match(await newest(anna).textContent() ?? '', /Kühlmittel/);
    await newest(cleo).filter({ hasText: /Du zeigst.*Kühlmittel/ }).waitFor();
    await newest(ben).filter({ hasText: 'Cleo zeigt Anna eine Karte' }).waitFor();
    assert.equal(await newest(ben).locator('.card').count(), 0);
    // Annas Notizblock trägt die Karte ein, Bens nicht
    assert.match(await anna.locator('.sf-note.known[data-note="t2"]').textContent() ?? '', /Cleo/);
    assert.equal(await ben.locator('.sf-note.known[data-note="t2"]').count(), 0);
    // Anna und Ärztin stehen jetzt in der Kombüse
    assert.deepEqual(await ben.$$eval('.sf-module[data-module="4"] .sf-token', (els) => els.map((el) => (el as HTMLElement).dataset.crew)), ['0', '2']);
    await anna.click('#sf-pass');

    // Ben würfelt eine 2, geht ins Labor und fragt nach etwas, das niemand hat: Das sehen alle
    await ben.locator('#sf-roll').waitFor();
    dice.push(1, 1);
    await ben.click('#sf-roll');
    await ben.click('#sf-panel [data-go="2"]');
    await ben.locator('#sf-go').waitFor();
    await suspect(ben, 0, 0);
    await newest(anna).filter({ hasText: 'niemand kann eine Karte zeigen' }).waitFor();
    await ben.click('#sf-pass');

    // Cleo wurde in die Kombüse geholt: Sie darf bleiben und gleich dort verdächtigen
    await cleo.click('#sf-stay');
    assert.match(await panel(cleo).textContent() ?? '', /in: Kombüse/);
    await suspect(cleo, 1, 4);
    await newest(cleo).filter({ hasText: 'Du verdächtigst: Ingenieur · Kombüse · Laserbrenner' }).waitFor();
    assert.deepEqual([...anna.errors, ...ben.errors, ...cleo.errors], []);
  });

  test('ziehen: Flurfeld antippen beendet den Zug; die Mitspielenden sehen den Wurf', async () => {
    const [anna, ben] = await table(['Anna', 'Ben'], [['w1'], ['w2']], []);
    dice.push(2, 1);
    await anna.click('#sf-roll');
    await ben.locator('#sf-panel', { hasText: 'Anna hat 3 gewürfelt' }).waitFor();
    await anna.click(`.sf-field.can[data-node="${ring(4)}"]`);
    await ben.locator('#sf-roll').waitFor();
    const figures = await ben.evaluate(() => (window as unknown as { Sammlung: { room: { game: { figures: number[] } } } }).Sammlung.room.game.figures);
    assert.equal(figures[0], ring(4));
    assert.equal(await anna.locator('#sf-roll').count(), 0);
    assert.deepEqual([...anna.errors, ...ben.errors], []);
  });

  test('Notizblock: selbst streichen und merken – bleibt nach dem Neuladen', async () => {
    const [anna] = await table(['Anna', 'Ben'], [['w1', 'm1', 't1'], ['w2', 'm2', 't2']], []);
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
    const [anna, ben, cleo] = await table(['Anna', 'Ben', 'Cleo'], HANDS, []);
    // Bei der Anklage sind alle Module wählbar, und es wird nachgefragt
    await accuse(anna, 1, 5, 0);
    await newest(ben).filter({ hasText: 'Anna klagt an: Ingenieur · Frachtraum · Magnet – falsch.' }).waitFor();
    await anna.locator('.sf-player.out', { hasText: 'Anna' }).waitFor();
    assert.match(await panel(anna).textContent() ?? '', /Du bist ausgeschieden/);
    assert.equal(await anna.locator('#sf-roll').count(), 0);

    await ben.locator('#sf-roll').waitFor();
    await accuse(ben, 0, 0, 0);
    for (const page of [anna, ben, cleo]) {
      await page.locator('#finish-dialog[open]').waitFor();
      assert.match(await page.textContent('#winner-line') ?? '', /Ben gewinnt!/);
    }
    assert.match(await ben.locator('#podium li').first().textContent() ?? '', /Fall gelöst/);
    assert.match(await ben.locator('#podium').textContent() ?? '', /falsch angeklagt/);
    assert.match(await cleo.locator('.sf-solution').textContent() ?? '', /Kapitänin.*Brücke.*Magnet/s);
    assert.equal(await cleo.locator('.sf-module.crime[data-module="0"]').count(), 1);
    assert.equal(await cleo.locator('.sf-note.solution').count(), 3);
    assert.deepEqual([...anna.errors, ...ben.errors, ...cleo.errors], []);
  });
});
