// Browser-Tests für „Flurfunk“: Schreibtisch, Fall anlegen, eintragen, prüfen, abschließen, später weiterspielen.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { devices, type Page } from 'playwright';
import type { FlurfunkGame } from '../../src/games/flurfunk/game.js';
import { createRoom, env, phone as newPhone, saves, serverRoom, startGame } from './setup.js';

const phone = (options: Parameters<typeof newPhone>[0] = devices['iPhone 13']) => newPhone(options);
const solutionOf = async (page: Page) => ((await serverRoom(page)).game as FlurfunkGame).solution();

/** Anna allein am Schreibtisch. */
async function desk(options?: Parameters<typeof newPhone>[0]) {
  const page = await phone(options);
  await createRoom(page, 'Anna', 'alone', 'flurfunk');
  await startGame(page);
  await page.locator('#ff-create').waitFor();
  return page;
}

/** Fall der Stufe anlegen und die Fallbeschreibung schließen. Die Größe lost der Server aus (im Test: die kleinste der Stufe) – `size` gibt sie vor. */
async function newCase(page: Page, level: number, size?: number) {
  const game = (await serverRoom(page)).game as unknown as { random: (min: number, max: number) => number };
  const random = game.random;
  if (size) game.random = (min, max) => (max > 100 ? random(min, max) : size);
  await page.click(`[data-level="${level}"]`);
  await page.click('#ff-create');
  await page.locator('#ff-board').waitFor();
  game.random = random;
  // Die Fallbeschreibung zum Einstieg wegklicken
  await page.click('#ff-intro-go');
  await page.locator('#ff-intro').waitFor({ state: 'hidden' });
}

/** Person auswählen und auf ein Feld setzen. */
async function place(page: Page, person: number, cell: number) {
  await page.click(`.ff-tray [data-tool="${person}"]`);
  await page.click(`#ff-board [data-cell="${cell}"]`);
  await page.locator(`#ff-board [data-cell="${cell}"] .ff-token`).waitFor();
}

describe('Flurfunk im Browser', () => {
  test('Regal → Schreibtisch → Fall: Grundriss mit einer Zeile und Spalte je Person, alle setzen, abschließen', async () => {
    const page = await phone();
    await page.goto(env.url);
    const box = page.locator('#shelf .box[data-game="flurfunk"]');
    assert.match(await box.textContent() ?? '', /Flurfunk.*1 Person/s);
    await box.click();
    await page.locator('#modes .mode').first().waitFor();
    assert.deepEqual(await page.$$eval('#modes [data-mode]', (els) => els.map((el) => (el as HTMLElement).dataset.mode)), ['alone']);
    // Allein am Tisch: keine Namensfrage
    await page.click('#modes [data-mode="alone"]');
    // … und keine Einrichtung: Es geht gleich an den Schreibtisch
    await page.locator('#ff-empty').waitFor();
    // Der Schreibtisch sagt, welches Spiel das ist
    assert.equal(await page.textContent('#ff-name h1'), 'Flurfunk');
    assert.equal(await page.locator('#ff-name').isVisible(), true);
    assert.equal(await page.locator('#name-dialog[open]').count(), 0);
    assert.equal(await page.locator('#lobby:not([hidden])').count(), 0);
    assert.equal(await page.locator('[data-size]').count(), 0, 'die Größe wählt man nicht mehr selbst');
    assert.deepEqual(await page.locator('[data-level]').allTextContents(), ['Leicht', 'Mittel', 'Schwer', 'Profi']);
    assert.match(await page.locator('#ff-size').textContent() ?? '', /6×6 bis 7×7/);
    await page.click('[data-level="4"]');
    assert.match(await page.locator('#ff-size').textContent() ?? '', /10×10 bis 12×12/);
    await newCase(page, 1);
    assert.match(await page.locator('#ff-story .ff-ask').textContent() ?? '', /^Wer .+\?$/);
    // Zeichenerklärung: genau die Möbel dieses Falls, mit Bild und Namen, getrennt nach Sitzen und Sperren
    const game = (await serverRoom(page)).game as FlurfunkGame;
    const things = new Set(game.view(new Set<string>(), 'x').active!.things.map((t) => t.type));
    const keys = await page.$$eval('#ff-legend [data-key]', (els) => els.map((el) => [(el as HTMLElement).dataset.key, el.textContent!.trim(), !!el.querySelector('svg, i')]));
    assert.deepEqual(new Set(keys.map((k) => k[0]).filter((k) => k !== 'window')), things);
    assert.ok(keys.every((k) => k[1] && k[2]), JSON.stringify(keys));
    const sit = await page.$$eval('#ff-keys-sit [data-key]', (els) => els.map((el) => (el as HTMLElement).dataset.key));
    assert.ok(sit.every((k) => ['chair', 'sofa', 'bench'].includes(k!)), JSON.stringify(sit));
    assert.equal(await page.locator('#ff-keys-block [data-key="chair"], #ff-keys-block [data-key="sofa"], #ff-keys-block [data-key="bench"]').count(), 0);
    assert.equal(await page.locator('.ff-tray [data-tool]').count(), 7, 'Kreuz und sechs Personen');
    assert.equal(await page.locator('.ff-person').count(), 6);
    assert.equal(await page.locator('.ff-person.victim .ff-rule').count(), 1);
    assert.ok(await page.locator('.ff-clue').count() >= 5);
    assert.ok(await page.locator('#ff-board .ff-cell').count() >= 30);
    assert.ok(await page.locator('#ff-close').isDisabled());
    const solution = await solutionOf(page);
    // Wer steht, ist in Leiste und Hinweisliste abgehakt – die anderen nicht
    await place(page, 0, solution[0]);
    assert.deepEqual(await page.$$eval('.ff-tray .ff-tool.set', (els) => els.map((el) => (el as HTMLElement).dataset.tool)), ['0']);
    assert.deepEqual(await page.$$eval('.ff-person.set', (els) => els.map((el) => (el as HTMLElement).dataset.person)), ['0']);
    assert.equal(await page.locator('.ff-tray .ff-tool.set').evaluate((el) => getComputedStyle(el, '::after').content), '"✓"');
    for (let e = 1; e < 6; e++) await place(page, e, solution[e]);
    assert.match(await page.locator('#ff-progress').textContent() ?? '', /6 von 6 gesetzt/);
    await page.click('#ff-close');
    await page.locator('#ff-solved').waitFor();
    assert.match(await page.locator('#ff-solved').textContent() ?? '', /Gelöst! (Der|Die) \S+ war's: (Er|Sie) war allein mit (der|dem) \S+ im Raum\..*ohne Hilfe/s);
    assert.equal(await page.locator('#ff-board .ff-cell.culprit').count(), 1);
    await page.click('#ff-back');
    // Gelöste Fälle bleiben nicht liegen – es zählt nur noch die Zahl
    await page.locator('#ff-empty').waitFor();
    assert.equal(await page.locator('.ff-case').count(), 0);
    assert.match(await page.locator('#ff-done').textContent() ?? '', /Ein Fall gelöst/);
    assert.deepEqual(page.errors, []);
  });

  test('Kreuze, Abhaken, Prüfen und Tipp – und was nicht aufgeht, lässt sich nicht abschließen', async () => {
    const page = await desk();
    await newCase(page, 1);
    const solution = await solutionOf(page);
    // Mit dem Kreuz Felder ausschließen
    await page.click('.ff-tray [data-tool="x"]');
    await page.click(`#ff-board [data-cell="${solution[1]}"]`);
    await page.locator(`#ff-board [data-cell="${solution[1]}"] .ff-x`).waitFor();
    // Hinweis abhaken
    await page.locator('.ff-clue').first().click();
    await page.locator('.ff-clue.ticked').waitFor();
    // Person 0 falsch setzen: Prüfen meldet es
    await place(page, 0, solution[1]);
    assert.equal(await page.locator(`#ff-board [data-cell="${solution[1]}"] .ff-x`).count(), 0, 'wo jemand steht, ist kein Kreuz mehr');
    await page.click('#ff-checkbtn');
    assert.match(await page.locator('#ff-check').textContent() ?? '', /Eine Person steht falsch/);
    // Tipps stellen richtig und setzen die Fehlenden
    for (let i = 0; i < 6; i++) {
      await page.click('#ff-hintbtn');
      await page.waitForFunction((k) => document.querySelectorAll('#ff-board .ff-token').length === k, i + 1);
    }
    assert.match(await page.locator('#ff-progress').textContent() ?? '', /6 von 6 gesetzt · 7× Hilfe/);
    // Zwei Personen vertauschen: geht nicht auf
    await place(page, 0, solution[1]);
    await place(page, 1, solution[0]);
    await page.click('#ff-close');
    await page.locator('.toast', { hasText: 'geht noch nicht auf' }).waitFor();
    await place(page, 0, solution[0]);
    await place(page, 1, solution[1]);
    await page.click('#ff-close');
    assert.match(await page.locator('#ff-solved').textContent() ?? '', /7× Hilfe/);
    assert.deepEqual(page.errors.filter((e) => !e.includes('geht noch nicht auf')), []);
  });

  test('später weiterspielen: Angefangene Fälle liegen nach dem Verlassen wieder auf dem Schreibtisch – ohne Rückfrage', async () => {
    // Breiter Bildschirm: Dort bleibt die Kopfzeile der Sammlung auch im offenen Fall stehen
    const page = await desk({ viewport: { width: 1000, height: 800 } });
    await newCase(page, 1);
    const solution = await solutionOf(page);
    await place(page, 0, solution[0]);
    await place(page, 1, solution[1]);
    await page.click('#ff-desk');
    await page.locator('#ff-open .ff-case').waitFor();
    assert.match(await page.locator('#ff-open .ff-case').textContent() ?? '', /6×6 · Leicht · 2 von 6 gesetzt/);
    await newCase(page, 3);
    assert.equal(await page.locator('.ff-tray [data-tool]').count(), 10);
    await saves.flush();

    page.once('dialog', (dialog) => void dialog.accept());
    await page.click('#leave');
    await page.goto(`${env.url}/flurfunk`);
    await page.click('#modes [data-mode="alone"]');
    // Kein „Weiterspielen?“, keine Namensfrage, keine Lobby: gleich wieder im zuletzt offenen Fall
    await page.locator('#ff-board').waitFor();
    assert.equal(await page.locator('#save-dialog[open]').count(), 0);
    assert.equal(await page.locator('.ff-tray [data-tool]').count(), 10);
    // In diesem Fall steht noch nichts: Die Fallbeschreibung begrüßt einen wieder
    await page.click('#ff-intro-go');
    await page.click('#ff-desk');
    await page.locator('#ff-open .ff-case').first().waitFor();
    assert.equal(await page.locator('#ff-open .ff-case').count(), 2);
    await page.locator('#ff-open [data-open]').first().click();
    await page.locator('#ff-board').waitFor();
    assert.deepEqual(await solutionOf(page), solution, 'dasselbe Rätsel wie vorher');
    assert.equal(await page.locator('#ff-board .ff-token').count(), 2);
    assert.equal(await page.locator(`#ff-board [data-cell="${solution[0]}"] .ff-token`).count(), 1);
    // Weglegen fragt nach
    await page.click('#ff-desk');
    await page.locator('#ff-open [data-drop]').first().click();
    assert.match(await page.locator('#ff-open [data-drop]').first().textContent() ?? '', /Wirklich weg\?/);
    await page.locator('#ff-open [data-drop]').first().click();
    await page.waitForFunction(() => document.querySelectorAll('#ff-open .ff-case').length === 1);
    assert.deepEqual(page.errors, []);
  });

  test('12×12 passt aufs Handy: nichts ragt seitlich heraus, „Größer“ macht den Grundriss zum Schieben', async () => {
    const page = await desk();
    await newCase(page, 4, 12);
    assert.equal(await page.locator('.ff-tray [data-tool]').count(), 13);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'kein seitlicher Überlauf');
    const fit = await page.locator('#ff-scroll').evaluate((el) => [el.scrollWidth, el.clientWidth]);
    assert.ok(fit[0] <= fit[1] + 1, JSON.stringify(fit));
    await page.click('#ff-zoom');
    const zoomed = await page.locator('#ff-scroll').evaluate((el) => [el.scrollWidth, el.clientWidth]);
    assert.ok(zoomed[0] > zoomed[1] + 100, JSON.stringify(zoomed));
    // Mitten im Grundriss bleiben die Zeilen- und Spaltennummern am Rand sichtbar
    const edge = await page.locator('#ff-scroll').evaluate((el) => {
      el.scrollTo(100, 100);
      const box = el.getBoundingClientRect();
      const [top, left, corner] = ['.ff-axis.top', '.ff-axis.left', '.ff-axis.corner'].map((s) => el.querySelector(s)!.getBoundingClientRect());
      return { scrolled: [el.scrollLeft, el.scrollTop], top: Math.round(top.top - box.top), left: Math.round(left.left - box.left),
        corner: [Math.round(corner.top - box.top), Math.round(corner.left - box.left)] };
    });
    assert.deepEqual(edge, { scrolled: [100, 100], top: 0, left: 0, corner: [0, 0] });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'auch vergrößert läuft nur der Grundriss');
    assert.deepEqual(page.errors, []);
  });

  test('breiter Bildschirm: Grundriss und Hinweise stehen nebeneinander, der Grundriss passt ganz ins Fenster', async () => {
    const page = await desk({ viewport: { width: 867, height: 670 } });
    await newCase(page, 2);
    const [board, side] = await page.evaluate(() => ['#ff-board', '#ff-bottom'].map((s) => document.querySelector(s)!.getBoundingClientRect()).map((r) => [r.left, r.top, r.right, r.bottom].map(Math.round)));
    assert.ok(side[0] >= board[2], `Hinweise rechts neben dem Grundriss: ${JSON.stringify([board, side])}`);
    assert.ok(board[3] <= 670, `Grundriss ganz sichtbar: ${JSON.stringify(board)}`);
    assert.ok(Math.abs(side[1] - board[1]) < 80, 'beide beginnen oben');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'kein seitlicher Überlauf');
    // Viele Hinweise: Die Seite blättert nicht, nur die Hinweise – Grundriss und Werkzeug bleiben stehen
    await page.click('#ff-desk');
    await newCase(page, 4);
    const scroll = await page.evaluate(() => {
      const side = document.querySelector('.ff-file')!;
      const before = Math.round(document.querySelector('#ff-board')!.getBoundingClientRect().top);
      side.scrollTop = 300;
      window.scrollTo(0, 500);
      return { page: [document.documentElement.scrollHeight, window.innerHeight, window.scrollY], side: [side.scrollHeight, side.clientHeight, side.scrollTop],
        board: [before, Math.round(document.querySelector('#ff-board')!.getBoundingClientRect().top), Math.round(document.querySelector('#ff-board')!.getBoundingClientRect().bottom)] };
    });
    assert.ok(scroll.page[0] <= scroll.page[1] && scroll.page[2] === 0, `Seite blättert nicht: ${JSON.stringify(scroll)}`);
    assert.ok(scroll.side[0] > scroll.side[1] && scroll.side[2] === 300, `Hinweise blättern: ${JSON.stringify(scroll)}`);
    assert.ok(scroll.board[0] === scroll.board[1] && scroll.board[2] <= 670, `Grundriss bleibt stehen: ${JSON.stringify(scroll)}`);
    assert.deepEqual(page.errors, []);
  });

  test('Möbel: Tische, die aneinanderstoßen, sind eine Platte; die Pflanze ist ein Blätterkranz', async () => {
    const page = await desk();
    // Startzahl 18 (7×7, Mittel) hat in der Kantine drei Tischfelder über Eck
    const game = (await serverRoom(page)).game as unknown as { random: (min: number, max: number) => number };
    game.random = (_min, max) => (max > 100 ? 18 : 7);
    await page.click('[data-level="2"]');
    await page.click('#ff-create');
    await page.locator('#ff-board').waitFor();
    const tables = await page.$$eval('#ff-board .ff-table', (els) => els.map((el) => Number((el as HTMLElement).dataset.joined)));
    assert.ok(tables.length >= 3, JSON.stringify(tables));
    // Jedes Tischfeld deckt sein ganzes Feld samt Rand – so stoßen die Hälften auch neben dicken Wänden bündig aneinander
    const fit = await page.$$eval('#ff-board .ff-table', (els) => els.map((el) => {
      const [t, c] = [el.getBoundingClientRect(), el.parentElement!.getBoundingClientRect()];
      return [t.left - c.left, t.top - c.top, t.right - c.right, t.bottom - c.bottom].map((d) => Math.round(d * 10) / 10);
    }));
    assert.ok(fit.every((d) => d.every((x) => x === 0)), JSON.stringify(fit));
    assert.ok(tables.some((open) => open === 2) && tables.filter((open) => open >= 1).length >= 3, `Platte über Eck: ${JSON.stringify(tables)}`);
    assert.ok(tables.some((open) => open === 0), 'ein einzelner Tisch bleibt für sich');
    assert.equal(await page.locator('#ff-board .ff-table + svg').count(), tables.length, 'auf jedem Tischfeld liegt etwas');
    assert.ok(await page.locator('#ff-board svg.ff-thing ellipse').count() >= 8, 'Pflanze mit Blättern');
    // Raumnamen: einer je Raum, keiner ragt aus seinem Raum heraus, keine zwei überlappen
    const names = await page.$$eval('#ff-board .ff-room', (els) => els.map((el) => {
      const box = el.getBoundingClientRect();
      const cells = [...document.querySelectorAll<HTMLElement>('#ff-board .ff-cell')];
      const floor = (el.parentElement as HTMLElement).style.getPropertyValue('--f');
      const under = cells.filter((cell) => {
        const c = cell.getBoundingClientRect();
        return c.left < box.right - 2 && c.right > box.left + 2 && c.top < box.bottom - 2 && c.bottom > box.top + 2;
      });
      return { text: el.textContent!.replace(/\u00AD/g, ''), box: [box.left, box.top, box.right, box.bottom].map(Math.round), inside: under.every((cell) => cell.style.getPropertyValue('--f') === floor) };
    }));
    assert.equal(names.length, new Set(names.map((x) => x.text)).size);
    assert.ok(names.every((x) => x.inside), `Namen bleiben im eigenen Raum: ${JSON.stringify(names)}`);
    for (const a of names) for (const b of names) if (a !== b) assert.ok(a.box[2] <= b.box[0] || b.box[2] <= a.box[0] || a.box[3] <= b.box[1] || b.box[3] <= a.box[1], `überlappen: ${a.text} / ${b.text}`);
    assert.deepEqual(page.errors, []);
  });

  test('Handy hochkant: Die Seite blättert nicht – Grundriss, Personen-Leiste, Hinweise im eigenen Bereich, Knöpfe ganz unten', async () => {
    const page = await desk();
    assert.equal(await page.locator('.topbar').isVisible(), true, 'am Schreibtisch bleibt die Kopfzeile');
    await newCase(page, 2, 8);
    // Im offenen Fall macht die Kopfzeile dem Grundriss Platz – zurück geht es über den Schreibtisch
    assert.equal(await page.locator('.topbar').isVisible(), false);
    const boxes = await page.evaluate(() => {
      const [head, board, tray, side, actions] = ['.ff-head', '#ff-board', '.ff-tray', '.ff-file', '.ff-actions'].map((selector) => document.querySelector(selector)!.getBoundingClientRect())
        .map((r) => [Math.round(r.top), Math.round(r.bottom), Math.round(r.left), Math.round(r.right)]);
      const file = document.querySelector('.ff-file')!;
      const tools = [...document.querySelectorAll('.ff-tray .ff-tool')].map((el) => Math.round(el.getBoundingClientRect().top));
      file.scrollTop = 120;
      window.scrollTo(0, 300);
      return { page: [document.documentElement.scrollHeight, window.innerHeight, window.scrollY], head, board, tray, file: side, actions,
        fileScroll: [file.scrollHeight, file.clientHeight, file.scrollTop], rows: new Set(tools).size };
    });
    const text = JSON.stringify(boxes);
    assert.ok(boxes.page[0] <= boxes.page[1] && boxes.page[2] === 0, `Seite blättert nicht: ${text}`);
    assert.ok(boxes.head[0] >= 0 && boxes.head[1] <= boxes.board[0] && boxes.board[1] <= boxes.tray[0] && boxes.tray[1] <= boxes.file[0] && boxes.file[1] <= boxes.actions[0], `Reihenfolge: ${text}`);
    assert.ok(boxes.actions[1] <= boxes.page[1], `Knöpfe im Bild: ${text}`);
    assert.ok(boxes.board[3] - boxes.board[2] >= 300, `Grundriss groß genug: ${text}`);
    assert.ok(boxes.file[1] - boxes.file[0] >= 120, `Platz für Hinweise: ${text}`);
    assert.ok(boxes.fileScroll[0] > boxes.fileScroll[1] && boxes.fileScroll[2] === 120, `Hinweise blättern für sich: ${text}`);
    assert.equal(boxes.rows, 1, 'Personen in einer Zeile');
    assert.match(await page.locator('.ff-head #ff-progress').textContent() ?? '', /0 von 8 gesetzt/);
    const solution = await solutionOf(page);
    await place(page, 0, solution[0]);
    // Wer ausgewählt ist, steht mit seinen Hinweisen oben; nach dem Setzen ist das die nächste Person
    assert.equal(await page.locator('.ff-person').first().getAttribute('data-person'), '1');
    await page.click('.ff-tray [data-tool="5"]');
    assert.equal(await page.locator('.ff-person').first().getAttribute('data-person'), '5');
    assert.equal(await page.locator('.ff-person').count(), 8);
    // Abhaken lässt die Liste stehen, wo sie ist
    await page.locator('.ff-file').evaluate((el) => { el.scrollTop = 90; });
    await page.locator('.ff-person[data-person="5"] .ff-clue').first().evaluate((el) => (el as HTMLElement).click());
    await page.locator('.ff-clue.ticked').first().waitFor();
    assert.equal(await page.locator('.ff-file').evaluate((el) => el.scrollTop), 90);
    assert.deepEqual(page.errors, []);
  });

  test('Fallbeschreibung: zum Einstieg groß eingeblendet, danach unten bei den Hinweisen', async () => {
    const page = await desk();
    await page.click('[data-level="1"]');
    await page.click('#ff-create');
    await page.locator('#ff-intro-go').waitFor();
    assert.match(await page.locator('#ff-intro h2').textContent() ?? '', /^Der .+-Fall$/);
    assert.match(await page.locator('#ff-intro .ff-ask').textContent() ?? '', /^Wer .+\?$/);
    assert.ok((await page.locator('#ff-intro .ff-story-text').textContent() ?? '').length > 60);
    // Solange sie offen ist, lässt sich dahinter nichts eintragen
    const solution = await solutionOf(page);
    assert.equal(await page.evaluate((cell) => document.elementFromPoint(...(((r) => [r.left + r.width / 2, r.top + r.height / 2] as [number, number])(document.querySelector(`#ff-board [data-cell="${cell}"]`)!.getBoundingClientRect())))!.closest('#ff-intro') !== null, solution[0]), true);
    await page.click('#ff-intro-go');
    await page.locator('#ff-intro').waitFor({ state: 'hidden' });
    // Jetzt steht sie unten: nach allen Personen, vor der Zeichenerklärung
    const order = await page.$$eval('.ff-file > *', (els) => els.map((el) => el.id || el.className));
    assert.ok(order.indexOf('ff-people') < order.indexOf('ff-story') && order.indexOf('ff-story') < order.indexOf('ff-legend'), JSON.stringify(order));
    assert.match(await page.locator('#ff-story .ff-ask').textContent() ?? '', /^Wer .+\?$/);
    // Schreibtisch und zurück: Einmal weggeklickt, kommt sie nicht wieder
    await page.click('#ff-desk');
    await page.locator('#ff-open [data-open]').first().click();
    await page.locator('#ff-board').waitFor();
    assert.equal(await page.locator('#ff-intro').isVisible(), false);
    await place(page, 0, solution[0]);
    await page.reload();
    await page.locator('#ff-board').waitFor();
    assert.equal(await page.locator('#ff-intro').isVisible(), false, 'ein begonnener Fall zeigt sie nicht noch einmal');
    assert.deepEqual(page.errors, []);
  });

  test('Raumnamen in schmalen Räumen brechen an Silben um, nie mitten darin', async () => {
    const page = await desk();
    const game = (await serverRoom(page)).game as unknown as { random: (min: number, max: number) => number };
    game.random = (_min, max) => (max > 100 ? 34 : 12);
    await page.click('[data-level="4"]');
    await page.click('#ff-create');
    await page.locator('#ff-board').waitFor();
    // Umbrechen darf der Browser nur an den vorgegebenen Stellen (weiches Trennzeichen bzw. feste Zeilen) – nie mitten im Wort
    const names = await page.$$eval('#ff-board .ff-room', (els) => els.map((el) => {
      const style = getComputedStyle(el);
      return { slim: el.classList.contains('slim'), lines: el.textContent!.split(/\u00AD|-\n/), wrap: `${style.overflowWrap} ${style.wordBreak} ${style.hyphens || style.getPropertyValue('-webkit-hyphens')}`,
        fits: el.scrollWidth <= el.clientWidth + 1 };
    }));
    const PARTS = ['Groß', 'raum', 'büro', 'Tee', 'küche', 'Be', 'spre', 'chung', 'Emp', 'fang', 'Ko', 'pier', 'Chef', 'La', 'ger', 'Ar', 'chiv', 'Kan', 'ti', 'ne', 'Flur', 'Werk', 'statt', 'Park', 'platz',
      'Innen', 'hof', 'Ter', 'ras', 'se', 'Rau', 'cher', 'ecke'];
    const whole = new RegExp(`^(${PARTS.join('|')})+$`);
    assert.ok(names.some((name) => name.slim), 'der Fall hat einen Raum, der nur ein Feld breit ist');
    for (const name of names) for (const line of name.lines) assert.match(line, whole, JSON.stringify(names));
    for (const name of names) assert.equal(name.wrap, 'normal normal manual', JSON.stringify(name));
    assert.ok(names.every((name) => name.fits), `jede Silbe passt in ihre Zeile: ${JSON.stringify(names)}`);
    assert.deepEqual(page.errors, []);
  });

  test('langsame Verbindung: Setzen, Kreuzen und Abhaken erscheinen sofort, der Server bekommt alles der Reihe nach', async () => {
    const page = await desk();
    await newCase(page, 1);
    const solution = await solutionOf(page);
    // Jeder Zug braucht ab jetzt 700 ms bis zum Server
    await page.evaluate(() => {
      const app = (window as unknown as { Sammlung: { move: (...args: unknown[]) => Promise<unknown> } }).Sammlung;
      const move = app.move.bind(app);
      app.move = (...args) => new Promise((resolve) => { setTimeout(() => resolve(move(...args)), 700); });
    });
    const started = Date.now();
    for (const e of [0, 1, 2]) {
      await page.click(`.ff-tray [data-tool="${e}"]`);
      await page.click(`#ff-board [data-cell="${solution[e]}"]`);
      assert.equal(await page.locator(`#ff-board [data-cell="${solution[e]}"] .ff-token`).count(), 1, 'steht sofort');
    }
    await page.click('.ff-tray [data-tool="x"]');
    const free = await page.locator('#ff-board .ff-cell:not(.blocked):not(:has(.ff-token))').first().getAttribute('data-cell');
    await page.click(`#ff-board [data-cell="${free}"]`);
    await page.locator('.ff-clue').first().click();
    assert.equal(await page.locator('#ff-board .ff-token').count(), 3);
    assert.equal(await page.locator('#ff-board .ff-x').count(), 1);
    assert.equal(await page.locator('.ff-clue.ticked').count(), 1);
    assert.match(await page.locator('#ff-progress').textContent() ?? '', /3 von 6 gesetzt/);
    assert.ok(Date.now() - started < 2500, 'alles steht, bevor auch nur vier Züge beim Server sein können');
    const game = (await serverRoom(page)).game as FlurfunkGame;
    const active = () => game.view(new Set<string>(), 'x').active!;
    assert.ok(active().place.filter((at) => at >= 0).length < 3, 'der Server hat noch nicht alles');
    // Der Server holt auf – in derselben Reihenfolge, und die Anzeige bleibt dabei stehen
    await page.waitForTimeout(4200);
    assert.deepEqual([active().place.slice(0, 3), active().cross, active().ticks], [solution.slice(0, 3), [Number(free)], [0]]);
    assert.equal(await page.locator('#ff-board .ff-token').count(), 3);
    assert.equal(await page.locator('#ff-board .ff-x').count(), 1);
    assert.equal(await page.locator('.ff-clue.ticked').count(), 1);
    assert.deepEqual(page.errors, []);
  });

  test('abgelehnter Zug: Die Anzeige kehrt zum Stand des Servers zurück', async () => {
    const page = await desk();
    await newCase(page, 1);
    const solution = await solutionOf(page);
    await place(page, 0, solution[0]);
    // Der Server lehnt den nächsten Zug ab (als wäre die Verbindung weg)
    await page.evaluate(() => {
      const app = (window as unknown as { Sammlung: { move: (...args: unknown[]) => Promise<unknown> } }).Sammlung;
      app.move = () => new Promise((resolve) => { setTimeout(() => resolve(false), 300); });
    });
    await page.click('.ff-tray [data-tool="1"]');
    await page.click(`#ff-board [data-cell="${solution[1]}"]`);
    assert.equal(await page.locator('#ff-board .ff-token').count(), 2, 'zunächst angezeigt');
    await page.waitForFunction(() => document.querySelectorAll('#ff-board .ff-token').length === 1);
    assert.equal(await page.locator(`#ff-board [data-cell="${solution[0]}"] .ff-token`).count(), 1);
    assert.deepEqual(page.errors, []);
  });

  test('Klappmodus: Grundriss oben, Werkzeug und Hinweise unten', async () => {
    const page = await newPhone({ viewport: { width: 703, height: 1000 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    await page.addInitScript(() => localStorage.setItem('fold', 'on'));
    await createRoom(page, 'Anna', 'alone', 'flurfunk');
    await startGame(page);
    await page.locator('html.fold').waitFor();
    await newCase(page, 2, 9);
    await page.waitForTimeout(500);
    const boxes = await page.evaluate(() => ['#ff-board', '.ff-tray', '.ff-actions'].map((s) => document.querySelector(s)!.getBoundingClientRect()).map((r) => [Math.round(r.top), Math.round(r.bottom), Math.round(r.left), Math.round(r.right)]));
    assert.ok(boxes[0][1] <= 500, `Grundriss oben: ${JSON.stringify(boxes)}`);
    assert.ok(boxes[1][0] >= 500 && boxes[2][0] >= 500, `Bedienung unten: ${JSON.stringify(boxes)}`);
    assert.ok(boxes.every((r) => r[2] >= 0 && r[3] <= 703), JSON.stringify(boxes));
    assert.deepEqual(page.errors, []);
  });
});
