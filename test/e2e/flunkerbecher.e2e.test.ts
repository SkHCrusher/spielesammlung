// Browser-Tests für „Flunkerbecher“: verdeckte Würfel, ansagen, überbieten, anzweifeln, aufdecken, ausscheiden.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { devices, type Page } from 'playwright';
import type { FlunkerbecherGame } from '../../src/games/flunkerbecher/game.js';
import { broadcast, createRoom, dice, env, joinRoom, phone as newPhone, serverRoom, startGame } from './setup.js';

const phone = (options: Parameters<typeof newPhone>[0] = devices['iPhone 13']) => newPhone(options);
const panel = (page: Page) => page.locator('#fb-panel');
const count = (page: Page) => page.locator('#fb-count');

/** Anna und Ben online, jede/r am eigenen Handy; Würfel wie angegeben. */
async function duo(dice: number[][], setup?: (anna: Page) => Promise<void>) {
  const anna = await phone();
  const ben = await phone(devices['Pixel 7']);
  await createRoom(anna, 'Anna', 'online', 'flunkerbecher');
  await joinRoom(ben, anna, 'Ben');
  await setup?.(anna);
  await startGame(anna);
  const room = await serverRoom(anna);
  (room.game as FlunkerbecherGame).setDice(dice);
  broadcast(room);
  await anna.locator(`.fb-player.me .fb-die[data-value="${dice[0][0]}"]`).first().waitFor();
  await ben.locator(`.fb-player.me .fb-die[data-value="${dice[1][0]}"]`).first().waitFor();
  return [anna, ben];
}

/** Ansage einstellen (Feld auf der Leiste, dann Augenzahl – 1 = Joker-Feld) und abschicken. */
async function bid(page: Page, n: number, face: number, jokers = true) {
  if (jokers && face === 1) await page.click(`#fb-board [data-field="j${n}"]`);
  else {
    await page.click(`#fb-board [data-field="n${n}"]`);
    await page.click(`#fb-panel [data-face="${face}"]`);
  }
  assert.equal(await count(page).textContent(), String(n));
  await page.click('#fb-bid');
}

describe('Flunkerbecher im Browser', () => {
  test('Regal → Spielseite: eigene Würfel offen, fremde verdeckt; die erste Ansage erscheint als Sprechblase', async () => {
    const page = await phone();
    await page.goto(env.url);
    const box = page.locator('#shelf .box[data-game="flunkerbecher"]');
    assert.match(await box.textContent() ?? '', /Flunkerbecher.*2–6 Personen/s);
    await box.click();
    await page.locator('#modes .mode').first().waitFor();
    assert.deepEqual(await page.$$eval('#modes [data-mode]', (els) => els.map((el) => (el as HTMLElement).dataset.mode)), ['solo', 'online']);
    await createRoom(page, 'Anna', 'solo', 'flunkerbecher');
    assert.deepEqual(await page.locator('#lobby-settings .setting-label').allTextContents(), ['Würfel', 'Einsen', 'Herauslegen']);
    await startGame(page);
    await page.locator('.fb-player.me').waitFor();
    assert.equal(await page.locator('.fb-player').count(), 3);
    assert.equal(await page.locator('.fb-player.me .fb-die:not(.hidden)').count(), 5);
    assert.equal(await page.locator('.fb-player:not(.me) .fb-die.hidden').count(), 10);
    assert.match(await panel(page).textContent() ?? '', /Runde 1 · 15 Würfel am Tisch · Einsen sind Joker/);
    // Die Leiste: Zahlenfelder bis 20, nach je zweien ein Joker-Feld – in einer Reihe zum Schieben
    assert.equal(await page.locator('#fb-board .fb-field.num').count(), 20);
    assert.equal(await page.locator('#fb-board .fb-field.jok').count(), 10);
    const strip = await page.locator('#fb-board').evaluate((el) => ({ rows: new Set([...el.children].map((c) => (c as HTMLElement).offsetTop)).size, wide: el.scrollWidth > el.clientWidth, left: el.scrollLeft }));
    assert.deepEqual(strip, { rows: 1, wide: true, left: 0 });
    assert.deepEqual(await page.$$eval('#fb-board .fb-field', (els) => els.slice(0, 7).map((el) => (el as HTMLElement).dataset.field)), ['n1', 'n2', 'j1', 'n3', 'n4', 'j2', 'n5']);
    // Auf den Zahlenfeldern gibt es 2 bis 6 anzusagen; ohne Ansage kann niemand anzweifeln
    assert.deepEqual(await page.$$eval('#fb-panel [data-face]', (els) => els.map((el) => (el as HTMLElement).dataset.face)), ['2', '3', '4', '5', '6']);
    assert.ok(await page.locator('#fb-doubt').isDisabled());
    await page.click('#fb-board [data-field="j2"]');
    assert.match(await page.locator('#fb-bid').textContent() ?? '', /2 × Joker/);
    // Das gewählte Feld ist weiß gestrichelt umrandet – keine Spielerfarbe, so hebt es sich von der liegenden Ansage ab
    const look = await page.locator('#fb-board .fb-field.sel').evaluate((el) => [getComputedStyle(el).outlineStyle, getComputedStyle(el).outlineColor]);
    assert.deepEqual(look, ['dashed', 'rgb(255, 255, 255)']);
    assert.equal(await page.locator('#fb-board .fb-field.sel').count(), 1);
    await bid(page, 2, 5);
    await page.locator('.fb-player.me .fb-bubble', { hasText: '2 ×' }).waitFor();
    // Die Ansage liegt als Würfel auf ihrem Feld; was darunter liegt, ist verbraucht
    await page.locator('#fb-board [data-field="n2"].now .fb-die[data-value="5"]').waitFor();
    assert.ok((await page.locator('#fb-board [data-field="n1"]').getAttribute('class') ?? '').includes('past'));
    await page.click('#open-rules');
    const rules = await page.textContent('#rules-dialog-body') ?? '';
    for (const word of ['Verdeckt würfeln', 'Leiste', 'Joker-Felder', 'Anzweifeln', 'Joker', 'letzte Becher']) assert.match(rules, new RegExp(word));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'kein seitlicher Überlauf');
    assert.deepEqual(page.errors, []);
  });

  test('online: überbieten, anzweifeln, aufdecken – wer falsch liegt, gibt einen Würfel ab und beginnt die nächste Runde', async () => {
    const [anna, ben] = await duo([[1, 2, 2, 5, 6], [2, 3, 3, 4, 6]]);
    // Fremde Würfel kommen gar nicht erst aufs Gerät
    const dice = await ben.evaluate(() => Object.values((window as unknown as { Sammlung: { room: { game: { dice: Record<string, number[]> } } } }).Sammlung.room.game.dice));
    assert.deepEqual(dice, [[2, 3, 3, 4, 6]]);
    assert.match(await panel(ben).textContent() ?? '', /Anna ist dran/);
    await bid(anna, 2, 4);
    // Ben muss überbieten: gleich viele gehen nur mit höherer Augenzahl
    await ben.locator('#fb-bid').waitFor();
    assert.match(await panel(ben).textContent() ?? '', /Ansage: 2 ×.*von Anna/s);
    // Dasselbe Feld geht nur noch mit höherer Augenzahl: 2 bis 4 sind gesperrt, das Feld davor ist verbraucht
    assert.ok(await ben.locator('#fb-board [data-field="n1"]').isDisabled());
    await ben.click('#fb-board [data-field="n2"]');
    assert.equal(await count(ben).textContent(), '2');
    assert.deepEqual(await ben.$$eval('#fb-panel [data-face]:disabled', (els) => els.map((el) => (el as HTMLElement).dataset.face)), ['2', '3', '4']);
    assert.match(await ben.locator('#fb-bid').textContent() ?? '', /2 × Fünfen/);
    await ben.click('#fb-bid');

    // Anna zweifelt an: Am Tisch liegen genau zwei (ihre Fünf und ihr Joker) – die Ansage stimmt
    await anna.locator('#fb-doubt:not(:disabled)').waitFor();
    await anna.click('#fb-doubt');
    for (const page of [anna, ben]) {
      await page.locator('#fb-reveal').waitFor();
      assert.equal(await page.locator('.fb-die.hit').count(), 2);
      assert.equal(await page.locator('.fb-player .fb-dice .fb-die:not(.hidden)').count(), 10, 'alles liegt offen');
      assert.match(await page.locator('#fb-reveal').textContent() ?? '', /liegen 2 \(Einsen zählen mit\) – die Ansage stimmt/);
    }
    assert.match(await anna.locator('#fb-reveal').textContent() ?? '', /Du gibst einen Würfel ab/);
    assert.match(await anna.locator('.fb-player.loser').textContent() ?? '', /Anna.*−1 Würfel/s);
    // Weiter: neue Runde, Anna hat vier Würfel und beginnt; Bens Würfel sind wieder verdeckt
    await anna.click('#fb-next');
    await anna.locator('#fb-bid').waitFor();
    assert.equal(await anna.locator('.fb-player.me .fb-die:not(.hidden)').count(), 4);
    assert.equal(await anna.locator('.fb-player:not(.me) .fb-die.hidden').count(), 5);
    assert.match(await panel(anna).textContent() ?? '', /Runde 2 · 9 Würfel am Tisch/);
    assert.match(await panel(anna).textContent() ?? '', /Du beginnst/);
    assert.deepEqual([...anna.errors, ...ben.errors], []);
  });

  test('ohne Joker und mit drei Würfeln: Einsen lassen sich ansagen; letzter Würfel weg – der letzte Becher gewinnt', async () => {
    const [anna, ben] = await duo([[1], [4]], async (page) => {
      await page.click('#lobby-settings [data-setting="wuerfel"][data-value="3"]');
      await page.click('#lobby-settings [data-setting="joker"][data-value="0"]');
      await page.locator('#lobby-settings [data-setting="joker"][data-value="0"].on').waitFor();
    });
    assert.deepEqual(await anna.$$eval('#fb-panel [data-face]', (els) => els.map((el) => (el as HTMLElement).dataset.face)), ['1', '2', '3', '4', '5', '6']);
    assert.equal(await anna.locator('#fb-board .fb-field.jok').count(), 0, 'ohne Joker nur Zahlenfelder');
    assert.equal(await anna.locator('#fb-board .fb-field.num').count(), 20);
    await bid(anna, 2, 1, false);
    await ben.locator('#fb-doubt:not(:disabled)').waitFor();
    await ben.click('#fb-doubt');
    await ben.locator('#fb-reveal').waitFor();
    assert.match(await ben.locator('#fb-reveal').textContent() ?? '', /liegen 1 – die Ansage war geflunkert\.\s+Anna gibt einen Würfel ab und ist raus/);
    await ben.click('#fb-next');
    await anna.click('#fb-next');
    for (const page of [anna, ben]) {
      await page.locator('#finish-dialog[open]').waitFor();
      assert.match(await page.textContent('#winner-line') ?? '', /Ben gewinnt!/);
    }
    assert.match(await ben.locator('#podium li').first().textContent() ?? '', /letzter Becher/);
    assert.match(await ben.locator('#podium').textContent() ?? '', /als 1\. ausgeschieden/);
    assert.deepEqual([...anna.errors, ...ben.errors], []);
  });

  test('die Leiste läuft mit: Nach einer hohen Ansage steht deren Feld bei allen im Blick', async () => {
    const [anna, ben] = await duo([[1, 2, 2, 5, 6], [1, 1, 3, 4, 6]]);
    assert.equal(await ben.locator('#fb-board').evaluate((el) => el.scrollLeft), 0);
    await bid(anna, 12, 6);
    for (const page of [anna, ben]) {
      await page.locator('#fb-board [data-field="n12"].now').waitFor();
      await page.waitForFunction(() => {
        const board = document.querySelector('#fb-board');
        const now = board?.querySelector('.now')?.getBoundingClientRect();
        const box = board?.getBoundingClientRect();
        return !!board && !!now && !!box && board.scrollLeft > 100 && now.left >= box.left && now.right <= box.right;
      });
    }
    // Ben kann von dort weiterbieten, ohne zu suchen: Das nächste Feld ist zu sehen
    await bid(ben, 13, 2);
    await anna.locator('#fb-board [data-field="n13"].now').waitFor();
    assert.deepEqual([...anna.errors, ...ben.errors], []);
  });

  test('Joker ansagen: zwei Joker überbieten vier Sechsen – beim Aufdecken zählen nur die Einsen', async () => {
    const [anna, ben] = await duo([[1, 2, 2, 5, 6], [1, 1, 3, 4, 6]]);
    await bid(anna, 4, 6);
    await ben.locator('#fb-bid').waitFor();
    // Das Joker-Feld 1 liegt vor der Ansage, Joker-Feld 2 dahinter
    assert.ok(await ben.locator('#fb-board [data-field="j1"]').isDisabled());
    await bid(ben, 2, 1);
    await anna.locator('.fb-player:not(.me) .fb-bubble .fb-die[data-value="1"]').waitFor();
    // Bei den Zahlen geht es erst mit fünf weiter
    assert.ok(await anna.locator('#fb-board [data-field="n4"]').isDisabled());
    assert.ok(await anna.locator('#fb-board [data-field="n5"]').isEnabled());
    await anna.click('#fb-doubt');
    await anna.locator('#fb-reveal').waitFor();
    assert.match(await anna.locator('#fb-reveal').textContent() ?? '', /liegen 3 Joker – die Ansage stimmt/);
    assert.equal(await anna.locator('.fb-die.hit').count(), 3);
    assert.deepEqual([...anna.errors, ...ben.errors], []);
  });

  test('herauslegen gehört zur Ansage: angetippte Würfel gehen mit ihr offen hinaus, der Rest wird danach neu gewürfelt – auch ein zweites Mal', async () => {
    const [anna, ben] = await duo([[2, 2, 3, 5, 6], [2, 3, 3, 4, 6]]);
    await bid(anna, 3, 2);
    await ben.locator('#fb-hint').waitFor();
    assert.equal(await ben.locator('#fb-reroll').count(), 0, 'kein eigener Schritt zum Herauslegen');
    // Alle fünf antippen geht nicht: Ein Würfel muss im Becher bleiben – so lässt sich nicht ansagen
    for (let at = 0; at < 5; at++) await ben.click(`.fb-pick[data-own="${at}"]`);
    assert.match(await ben.locator('#fb-setout').textContent() ?? '', /muss im Becher bleiben/);
    assert.ok(await ben.locator('#fb-bid').isDisabled());
    for (let at = 1; at < 5; at++) await ben.click(`.fb-pick[data-own="${at}"]`);
    assert.match(await ben.locator('#fb-setout').textContent() ?? '', /legst du 1 heraus und würfelst 4 neu/);
    // Noch ist nichts passiert: Anzweifeln geht weiter, bei Anna liegt nichts offen
    assert.ok(await ben.locator('#fb-doubt').isEnabled());
    assert.equal(await anna.locator('.fb-open').count(), 0);
    dice.push(2, 2, 2, 2);
    // Ansagen mit markiertem Würfel: Feld und Augenzahl wählen, dann ein Tipp – Ansage, Herauslegen und Neuwürfeln sind ein Zug
    await ben.click('#fb-board [data-field="n6"]');
    await ben.click('#fb-panel [data-face="2"]');
    assert.equal(await ben.locator('.fb-pick.on').count(), 1, 'die Markierung bleibt beim Wählen der Ansage');
    assert.match(await ben.locator('#fb-bid').textContent() ?? '', /6 × Zweien · herauslegen/);
    await ben.click('#fb-bid');
    // Bei beiden liegt die Zwei offen; Anna sieht daneben nur noch vier verdeckte Würfel und ist gleich dran
    await anna.locator('.fb-player:not(.me) .fb-open .fb-die[data-value="2"]').waitFor();
    assert.equal(await anna.locator('.fb-player:not(.me) .fb-open .fb-die').count(), 1);
    assert.equal(await anna.locator('.fb-player:not(.me) .fb-die.hidden').count(), 4);
    await anna.locator('#fb-bid').waitFor();
    await ben.locator('.fb-player.me .fb-open .fb-die[data-value="2"]').waitFor();
    assert.deepEqual(await ben.$$eval('.fb-player.me .fb-dice > .fb-die', (els) => els.map((el) => (el as HTMLElement).dataset.value)), ['2', '2', '2', '2']);
    await panel(ben).filter({ hasText: 'Anna ist dran' }).waitFor();
    // Anna überbietet ohne Herauslegen; Ben sieht das und legt ein zweites Mal heraus
    await bid(anna, 7, 2);
    await ben.locator('#fb-hint').waitFor();
    assert.equal(await ben.locator('.fb-pick').count(), 4);
    await ben.click('.fb-pick[data-own="0"]');
    await ben.click('.fb-pick[data-own="1"]');
    assert.match(await ben.locator('#fb-setout').textContent() ?? '', /legst du 2 heraus und würfelst 2 neu/);
    dice.push(2, 2);
    await ben.click('#fb-board [data-field="n8"]');
    await ben.click('#fb-bid');
    await anna.locator('#fb-doubt:not(:disabled)').waitFor();
    assert.equal(await anna.locator('.fb-player:not(.me) .fb-open .fb-die').count(), 3);
    assert.equal(await anna.locator('.fb-player:not(.me) .fb-die.hidden').count(), 2);
    await panel(ben).filter({ hasText: 'Anna ist dran' }).waitFor();
    await anna.click('#fb-doubt');
    // Herausgelegte zählen mit: Annas zwei Zweien plus Bens fünf – acht waren angesagt
    await anna.locator('#fb-reveal').waitFor();
    assert.match(await anna.locator('#fb-reveal').textContent() ?? '', /liegen 7.*war geflunkert.*Ben gibt einen Würfel ab/s);
    await anna.click('#fb-next');
    await anna.locator('.fb-player').first().waitFor();
    assert.equal(await anna.locator('.fb-open').count(), 0);
    assert.deepEqual([...anna.errors, ...ben.errors], []);
  });

  test('herauslegen abgeschaltet: Die eigenen Würfel lassen sich nicht antippen', async () => {
    const [anna] = await duo([[2, 2, 3, 5, 6], [2, 3, 3, 4, 6]], async (page) => {
      await page.click('#lobby-settings [data-setting="rauslegen"][data-value="0"]');
      await page.locator('#lobby-settings [data-setting="rauslegen"][data-value="0"].on').waitFor();
    });
    await anna.locator('#fb-bid').waitFor();
    assert.equal(await anna.locator('.fb-pick').count(), 0);
    assert.equal(await anna.locator('#fb-hint').count(), 0);
    assert.deepEqual(anna.errors, []);
  });

  test('gegen den Computer: er sagt an oder zweifelt; nach dem Aufdecken geht es von selbst weiter', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'solo', 'flunkerbecher');
    await startGame(page);
    const room = await serverRoom(page);
    (room.game as FlunkerbecherGame).setDice([[2, 2, 3, 3, 4], [6, 6, 6, 5, 4], [3, 3, 4, 5, 5]]);
    broadcast(room);
    // Eine unmögliche Ansage: Der Computer zweifelt an, Anna gibt einen Würfel ab
    await bid(page, 12, 2);
    await page.locator('#fb-reveal').waitFor();
    assert.match(await page.locator('#fb-reveal').textContent() ?? '', /Robbi zweifelt an.*war geflunkert.*Du gibst einen Würfel ab/s);
    // Ohne Antippen: Nach ein paar Sekunden ist die neue Runde da
    await page.locator('#fb-bid').waitFor({ timeout: 9000 });
    assert.equal(await page.locator('.fb-player.me .fb-die:not(.hidden)').count(), 4);
    assert.deepEqual(page.errors, []);
  });
});
