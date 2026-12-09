// Browser-Tests für „Schiffe versenken“: Aufstellen (ziehen, drehen, Konflikte), Schießen, Versenken,
// Weitergeben, Geheimhaltung und die Ansicht ohne Scrollen.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { devices, type Page } from 'playwright';
import { cellsOf, type SchiffeGame } from '../../src/games/schiffe/game.js';
import { addSeat, browserName, createRoom, env, phone as newPhone, serverRoom, startGame } from './setup.js';

const phone = (options: Parameters<typeof newPhone>[0] = devices['iPhone 13']) => newPhone(options);
const game = async (page: Page) => (await serverRoom(page)).game as SchiffeGame;
const status = (page: Page) => page.locator('#sv-status');
const sea = (page: Page, name: string) => page.locator('.sv-sea', { hasText: name });
const cell = (page: Page, name: string, x: number, y: number) => sea(page, name).locator(`.sv-cell[data-x="${x}"][data-y="${y}"]`);

type Placed = { x: number; y: number; vertical: boolean };

/** Wo ein Schiff im Browser liegt (aus dem Raster gelesen) – beim Aufstellen kennt das nur der Browser. */
const shown = (page: Page, index: number): Promise<Placed> =>
  page.locator('.sv-ship').nth(index).evaluate((el) => {
    const style = (el as HTMLElement).style;
    return { x: parseInt(style.gridColumnStart, 10) - 1, y: parseInt(style.gridRowStart, 10) - 1, vertical: el.classList.contains('v') };
  });

async function assertShown(page: Page, index: number, expected: Placed, message: string) {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline && JSON.stringify(await shown(page, index)) !== JSON.stringify(expected)) await page.waitForTimeout(20);
  assert.deepEqual(await shown(page, index), expected, message);
}

async function middle(page: Page, x: number, y: number): Promise<[number, number]> {
  const box = (await cell(page, 'Dein Meer', x, y).boundingBox())!;
  return [box.x + box.width / 2, box.y + box.height / 2];
}

const badShips = (page: Page) => page.locator('.sv-ship.bad').count();
const toastShown = (page: Page) => page.locator('#toast.show').count();

/** Zieht mit der Maus von Feld zu Feld; `hold` läuft, während das Schiff noch in der Hand ist. */
async function mouseDrag(page: Page, from: [number, number], to: [number, number], hold?: () => Promise<void>) {
  const [sx, sy] = await middle(page, ...from);
  const [tx, ty] = await middle(page, ...to);
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move((sx + tx) / 2, (sy + ty) / 2, { steps: 4 });
  await page.mouse.move(tx, ty, { steps: 4 });
  await hold?.();
  await page.mouse.up();
}

/** Zieht mit dem Finger (in Chromium echte Touch-Ereignisse über das Protokoll). */
async function touchDrag(page: Page, from: [number, number], to: [number, number]) {
  const [sx, sy] = await middle(page, ...from);
  const [tx, ty] = await middle(page, ...to);
  if (browserName !== 'chromium') {
    // WebKit kennt das Protokoll nicht: dieselbe Geste als Zeiger-Ereignisse vom Typ „touch“
    await page.evaluate(([x1, y1, x2, y2]) => {
      const steps: [string, number, number][] = [['pointerdown', x1, y1]];
      for (let i = 1; i <= 8; i++) steps.push(['pointermove', x1 + ((x2 - x1) * i) / 8, y1 + ((y2 - y1) * i) / 8]);
      steps.push(['pointerup', x2, y2]);
      for (const [type, x, y] of steps) {
        (document.elementFromPoint(x, y) ?? document.body).dispatchEvent(new PointerEvent(type, {
          bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1,
        }));
      }
    }, [sx, sy, tx, ty]);
    return;
  }
  const cdp = await page.context().newCDPSession(page);
  const point = (x: number, y: number) => [{ x: Math.round(x), y: Math.round(y), id: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(sx, sy) });
  for (let i = 1; i <= 8; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(sx + ((tx - sx) * i) / 8, sy + ((ty - sy) * i) / 8) });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
  // Die künstliche Geste ist so schnell, dass Chromium sie als Schwung wertet und das nächste Tippen
  // verschluckt – ausklingen lassen
  await page.waitForTimeout(1500);
}

/** Alles Wichtige liegt ganz im sichtbaren Bereich, nichts läuft seitlich über, die Seite scrollt nicht. */
async function assertFitsScreen(page: Page, label: string, minCell = 0) {
  const m = await page.evaluate(() => {
    const target = document.querySelector('.sv-sea.big .sv-cell');
    const rects = [...document.querySelectorAll('.sv-sea'), document.querySelector('#sv-status')!].map((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width };
    });
    return {
      w: window.innerWidth,
      h: window.innerHeight,
      scrollH: document.documentElement.scrollHeight,
      scrollW: document.documentElement.scrollWidth,
      seas: rects.slice(0, -1),
      status: rects[rects.length - 1],
      cell: target ? target.getBoundingClientRect().width : 0,
    };
  });
  assert.equal(m.seas.length, 2, `${label}: zwei Meere`);
  for (const [i, r] of [...m.seas, m.status].entries()) {
    assert.ok(r.top >= 0 && r.left >= 0 && r.bottom <= m.h + 0.5 && r.right <= m.w + 0.5,
      `${label}: Teil ${i} ragt aus dem sichtbaren Bereich (${JSON.stringify(r)} bei ${m.w}×${m.h})`);
  }
  assert.ok(m.scrollW <= m.w, `${label}: seitlicher Überlauf`);
  assert.ok(m.scrollH <= m.h, `${label}: Seite ist ${m.scrollH}px hoch, sichtbar sind ${m.h}px`);
  if (minCell) assert.ok(m.cell >= minCell, `${label}: Zielfelder nur ${m.cell.toFixed(1)}px breit`);
  return m;
}

/** Größen, bei denen beide Meere ohne Scrollen passen müssen: schmales Fenster, iPad quer, Rechner. */
const SCREENS: [number, number][] = [[550, 1000], [1000, 700], [1200, 800], [1440, 900], [768, 1024]];

async function noHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `${overflow}px seitlicher Überlauf`);
}

/** Schießt auf alle Felder der Flotte eines Platzes (jeder Schuss trifft, also bleibt man dran). */
async function sinkAll(page: Page, name: string, seatIndex: number, skip = 0, drop = 0) {
  const g = await game(page);
  const cells = g.fleetOf(g.seats[seatIndex].id).flatMap(cellsOf);
  for (const [x, y] of cells.slice(skip, cells.length - drop)) {
    await cell(page, name, x, y).click();
    await cell(page, name, x, y).and(page.locator('.hit')).waitFor();
  }
}

describe('Schiffe versenken im Browser', () => {
  test('Regal → Spielseite: drei Spielarten, kein „Alleine spielen“', async () => {
    const page = await phone();
    await page.goto(env.url);
    await page.click('#shelf .box[data-game="schiffe"]');
    await page.locator('#game-page:not([hidden])').waitFor();
    assert.match(await page.textContent('#game-title') ?? '', /Schiffe versenken/);
    assert.deepEqual(
      await page.$$eval('#modes [data-mode]', (els) => els.map((el) => (el as HTMLElement).dataset.mode)),
      ['solo', 'local', 'online'],
    );
    assert.match(await page.textContent('#modes [data-mode="local"]') ?? '', /Zu zweit an einem Gerät/);
    await noHorizontalOverflow(page);
    assert.deepEqual(page.errors, []);
  });

  test('gegen den Computer: aufstellen, schießen, versenken, gewinnen', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'solo', 'schiffe');
    assert.equal(await page.locator('#seat-list .seat').count(), 2, 'Computer sitzt schon am Tisch');
    await startGame(page);

    // Aufstellen: nur das eigene Meer, fünf Schiffe
    await status(page).filter({ hasText: 'Stelle deine Flotte auf' }).waitFor();
    assert.equal(await page.locator('.sv-sea').count(), 1);
    assert.equal(await page.locator('.sv-ship').count(), 5);
    await noHorizontalOverflow(page);

    // Ohne Ziehen: Zweier (Zeile 8) antippen, auf J10 setzen, durch erneutes Antippen drehen
    const g = await game(page);
    const me = g.seats[0].id;
    const start = { size: 2, x: 0, y: 8, vertical: false };
    assert.deepEqual(g.fleetOf(me)[4], start);
    assert.equal(await page.locator('#sv-rotate').isDisabled(), true, 'noch nichts ausgewählt');
    await cell(page, 'Dein Meer', 0, 8).click();
    await page.locator('.sv-ship.sel').waitFor();
    await status(page).filter({ hasText: 'Noch einmal antippen dreht' }).waitFor();
    await cell(page, 'Dein Meer', 9, 9).click();
    await assertShown(page, 4, { x: 8, y: 9, vertical: false }, 'am Rand eingepasst');
    await cell(page, 'Dein Meer', 8, 9).click();
    await assertShown(page, 4, { x: 8, y: 8, vertical: true }, 'gedreht und im Feld gehalten');
    await page.click('#sv-rotate');
    await assertShown(page, 4, { x: 8, y: 8, vertical: false }, '„Drehen“-Knopf');
    await page.click('#sv-rotate');
    assert.deepEqual(g.fleetOf(me)[4], start, 'der Server erfährt beim Schieben noch nichts');

    // Ungültige Lage direkt neben dem Fünfer: keine Fehlermeldung, nur rot – und „Bereit“ ist gesperrt
    await cell(page, 'Dein Meer', 5, 0).click();
    await assertShown(page, 4, { x: 5, y: 0, vertical: true }, 'liegt jetzt am Fünfer');
    assert.equal(await badShips(page), 2, 'Zweier und Fünfer sind rot');
    assert.equal(await toastShown(page), 0, 'keine Fehlermeldung');
    await status(page).filter({ hasText: 'Rote Schiffe liegen zu dicht' }).waitFor();
    assert.equal(await page.locator('#sv-ready').isDisabled(), true);
    await page.locator('#sv-ready').click({ force: true });
    assert.equal(g.fleetOf(me)[4].x, 0, 'gesperrtes „Bereit“ schickt nichts');
    // Weiterschieben auf einen freien Platz: wieder alles in Ordnung
    await cell(page, 'Dein Meer', 7, 5).click();
    assert.equal(await badShips(page), 0);
    assert.equal(await page.locator('#sv-ready').isDisabled(), false);
    await noHorizontalOverflow(page);
    await page.click('#sv-ready');
    await assertFleet(page, 4, { size: 2, x: 7, y: 5, vertical: true }, 'mit „Bereit“ übernimmt der Server die Aufstellung');

    // Schlacht: Meer des Computers ohne Schiffe, eigenes Meer klein darunter
    await sea(page, 'Meer von Robbi').and(page.locator('.target')).waitFor();
    assert.equal(await sea(page, 'Meer von Robbi').locator('.sv-ship').count(), 0, 'gegnerische Schiffe sind nicht im Browser');
    assert.equal(await sea(page, 'Dein Meer').locator('.sv-ship').count(), 5);
    await noHorizontalOverflow(page);

    // Zweier des Computers versenken: Treffer → noch einmal → versenkt, Wasser ringsum markiert
    const [[x1, y1], [x2, y2]] = cellsOf(g.fleetOf(g.seats[1].id)[4]);
    await cell(page, 'Meer von Robbi', x1, y1).click();
    await status(page).filter({ hasText: 'Treffer! Du darfst noch einmal.' }).waitFor();
    await cell(page, 'Meer von Robbi', x2, y2).click();
    await status(page).filter({ hasText: 'Versenkt! Du darfst noch einmal.' }).waitFor();
    assert.equal(await sea(page, 'Meer von Robbi').locator('.sv-ship.sunk').count(), 1);
    assert.ok(await sea(page, 'Meer von Robbi').locator('.sv-cell.auto').count() >= 3);
    assert.equal(await sea(page, 'Meer von Robbi').locator('.sv-pip.sunk').count(), 1);

    // Wasser: der Computer ist dran und schießt zurück, danach bin ich wieder dran
    await cell(page, 'Meer von Robbi', 9, 9).click();
    await sea(page, 'Dein Meer').locator('.sv-cell.hit, .sv-cell.miss').first().waitFor();
    await sea(page, 'Meer von Robbi').and(page.locator('.target')).waitFor({ timeout: 20_000 });

    // Rest der Flotte versenken → Ergebnis
    await sinkAll(page, 'Meer von Robbi', 1, 0, 2);
    await page.locator('#finish-dialog[open]').waitFor({ timeout: 20_000 });
    assert.match(await page.textContent('#winner-line') ?? '', /Du hast gewonnen/);
    await page.locator('#podium [data-total="17"]').waitFor();
    assert.deepEqual(page.errors, []);
  });

  test('online: jedes Handy sieht nur die eigene Flotte; Treffer erscheinen auf beiden Geräten', async () => {
    const anna = await phone();
    const ben = await phone(devices['Pixel 7']);
    await createRoom(anna, 'Anna', 'online', 'schiffe');
    const code = await anna.evaluate(() => (window as unknown as { Sammlung: { roomCode: string } }).Sammlung.roomCode);
    await ben.goto(`${env.url}/schiffe?raum=${code}`);
    await ben.fill('#invite-name', 'Ben');
    await ben.press('#invite-name', 'Enter');
    await anna.locator('#seat-list .seat', { hasText: 'Ben' }).waitFor();
    await startGame(anna);
    await ben.locator('.sv-ship').first().waitFor();

    // Was der Server Ben schickt, enthält Annas Schiffe nicht
    const seen = await ben.evaluate(() => (window as unknown as { Sammlung: { room: { game: { boards: Record<string, { ships: unknown }>; seats: { id: string }[] } } } }).Sammlung.room.game);
    assert.equal(seen.boards[seen.seats[0].id].ships, null);
    assert.ok(Array.isArray(seen.boards[seen.seats[1].id].ships));

    await anna.click('#sv-ready');
    await status(anna).filter({ hasText: 'Warte auf Ben' }).waitFor();
    await ben.locator('.sv-note', { hasText: 'Anna ist schon bereit' }).waitFor();
    // Anna überlegt es sich noch einmal: Zweier umsetzen, wieder bereit. Ben bekommt davon nichts zu sehen.
    await anna.click('#sv-unready');
    await anna.locator('#sv-ready').waitFor();
    await mouseDrag(anna, [0, 8], [8, 9]);
    await assertShown(anna, 4, { x: 8, y: 9, vertical: false }, 'gezogen');
    await anna.click('#sv-ready');
    await status(anna).filter({ hasText: 'Warte auf Ben' }).waitFor();
    await assertShown(anna, 4, { x: 8, y: 9, vertical: false }, 'nach „Bereit“ zeigt Anna die Aufstellung des Servers');
    assert.deepEqual((await game(anna)).fleetOf(seen.seats[0].id)[4], { size: 2, x: 8, y: 9, vertical: false });
    const later = await ben.evaluate(() => (window as unknown as { Sammlung: { room: { game: { boards: Record<string, { ships: unknown }> } } } }).Sammlung.room.game);
    assert.equal(later.boards[seen.seats[0].id].ships, null, 'auch die geänderte Aufstellung bleibt geheim');
    await ben.click('#sv-ready');

    await status(anna).filter({ hasText: 'Du bist dran' }).waitFor();
    await status(ben).filter({ hasText: 'Anna ist dran' }).waitFor();
    assert.equal(await sea(ben, 'Meer von Anna').locator('.sv-ship').count(), 0);
    // Ben ist nicht dran: Tippen bewirkt nichts
    await cell(ben, 'Meer von Anna', 5, 5).click();
    assert.equal(await sea(ben, 'Meer von Anna').locator('.sv-cell.miss, .sv-cell.hit').count(), 0);

    // Anna trifft Bens Fünfer (A1) – Ben sieht den Treffer auf seinem Schiff
    await cell(anna, 'Meer von Ben', 0, 0).click();
    await cell(ben, 'Dein Meer', 0, 0).and(ben.locator('.hit')).waitFor();
    await status(ben).filter({ hasText: 'Treffer! Anna ist dran.' }).waitFor();
    // Anna schießt ins Wasser – jetzt ist Ben dran
    await cell(anna, 'Meer von Ben', 9, 9).click();
    await status(ben).filter({ hasText: 'Du bist dran' }).waitFor();
    await status(anna).filter({ hasText: 'Wasser. Ben ist dran.' }).waitFor();

    // Ben versenkt alles: beide sehen das Ergebnis, danach liegen alle Schiffe offen
    await sinkAll(ben, 'Meer von Anna', 0);
    await ben.locator('#finish-dialog[open]').waitFor();
    await anna.locator('#finish-dialog[open]').waitFor();
    assert.match(await ben.textContent('#winner-line') ?? '', /Ben gewinnt/);
    assert.equal(await anna.locator('.sv-sea').count(), 2);
    assert.equal(await sea(anna, 'Meer von Ben').locator('.sv-ship').count(), 5, 'nach dem Spiel aufgedeckt');
    assert.deepEqual(anna.errors, []);
    assert.deepEqual(ben.errors, []);
  });

  test('zu zweit an einem Gerät: vor jedem Wechsel wird das Feld verdeckt', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'local', 'schiffe');
    await addSeat(page, 'Ben');
    await startGame(page);

    // Anna stellt auf – vorher ist nichts zu sehen
    await page.locator('.sv-pass', { hasText: 'Gerät an Anna geben' }).waitFor();
    assert.equal(await page.locator('.sv-ship, .sv-cell').count(), 0);
    await page.click('#sv-reveal');
    assert.equal(await page.locator('.sv-ship').count(), 5);
    // Anna zieht ihren Zweier nach unten rechts
    await touchDrag(page, [0, 8], [8, 9]);
    await assertShown(page, 4, { x: 8, y: 9, vertical: false }, 'Anna hat gezogen');
    await page.click('#sv-ready');
    // Ben stellt auf – mit seiner eigenen Flotte, nicht mit Annas Umbau
    await page.locator('.sv-pass', { hasText: 'Gerät an Ben geben' }).waitFor();
    assert.equal(await page.locator('.sv-ship, .sv-cell').count(), 0);
    await page.click('#sv-reveal');
    await assertShown(page, 4, { x: 0, y: 8, vertical: false }, 'Bens Zweier liegt, wo der Server ihn ausgelost hat');
    await cell(page, 'Dein Meer', 0, 8).click();
    await cell(page, 'Dein Meer', 5, 9).click();
    await page.click('#sv-ready');
    const local = await game(page);
    await assertFleet(page, 4, { size: 2, x: 8, y: 9, vertical: false }, 'Annas Aufstellung');
    assert.deepEqual(local.fleetOf(local.seats[1].id)[4], { size: 2, x: 5, y: 9, vertical: false }, 'Bens Aufstellung');

    // Anna beginnt: sieht nur die eigenen Schiffe
    await page.locator('.sv-pass', { hasText: 'Gerät an Anna geben' }).waitFor();
    await page.click('#sv-reveal');
    await status(page).filter({ hasText: 'Anna ist dran' }).waitFor();
    assert.equal(await sea(page, 'Meer von Ben').locator('.sv-ship').count(), 0);
    assert.equal(await sea(page, 'Dein Meer').locator('.sv-ship').count(), 5);
    // Treffer: Anna bleibt dran, kein Wechsel
    await cell(page, 'Meer von Ben', 0, 0).click();
    await status(page).filter({ hasText: 'Treffer! Anna darf noch einmal.' }).waitFor();
    // Wasser: Feld wird verdeckt, der Schirm sagt, was passiert ist
    await cell(page, 'Meer von Ben', 9, 9).click();
    await page.locator('.sv-pass', { hasText: 'Anna schießt auf J10: Wasser.' }).waitFor();
    assert.equal(await page.locator('.sv-ship, .sv-cell').count(), 0);
    await page.click('#sv-reveal');
    await status(page).filter({ hasText: 'Ben ist dran' }).waitFor();
    // Ben sieht Annas Treffer auf seinem Fünfer
    await cell(page, 'Dein Meer', 0, 0).and(page.locator('.hit')).waitFor();
    await noHorizontalOverflow(page);

    await sinkAll(page, 'Meer von Anna', 0);
    await page.locator('#finish-dialog[open]').waitFor();
    assert.match(await page.textContent('#winner-line') ?? '', /Ben gewinnt/);
    assert.deepEqual(page.errors, []);
  });

  test('Zuschauer sehen beide Meere ohne Schiffe; am Rechner liegen die Meere nebeneinander', async () => {
    const anna = await phone();
    const ben = await phone();
    const carla = await phone({ viewport: { width: 1200, height: 800 } });
    await createRoom(anna, 'Anna', 'online', 'schiffe');
    const code = await anna.evaluate(() => (window as unknown as { Sammlung: { roomCode: string } }).Sammlung.roomCode);
    for (const [page, name] of [[ben, 'Ben'], [carla, 'Carla']] as const) {
      await page.goto(`${env.url}/schiffe?raum=${code}`);
      await page.fill('#invite-name', name);
      await page.press('#invite-name', 'Enter');
      await page.locator('#lobby:not([hidden])').waitFor();
    }
    await anna.locator('#seat-list .seat', { hasText: 'Ben' }).waitFor();
    assert.equal(await anna.locator('#seat-list .seat:not(.empty)').count(), 2, 'Carla bekommt keinen Platz');
    await startGame(anna);
    await anna.click('#sv-ready');
    await ben.locator('#sv-ready').click();
    await cell(anna, 'Meer von Ben', 0, 0).click();
    await cell(carla, 'Meer von Ben', 0, 0).and(carla.locator('.hit')).waitFor();
    assert.equal(await carla.locator('.sv-sea').count(), 2);
    assert.equal(await carla.locator('.sv-ship').count(), 0);
    const [a, b] = await carla.$$eval('.sv-sea', (els) => els.map((el) => el.getBoundingClientRect().toJSON() as { left: number; top: number; width: number }));
    assert.ok(Math.abs(a.top - b.top) < 2 && b.left > a.left + a.width - 1, 'nebeneinander');
    assert.ok(a.width > 300, `Meer ist ${a.width}px breit`);
    // Zwei gleich große Meere passen überall ohne Scrollen
    for (const [width, height] of [[390, 664], ...SCREENS]) {
      await carla.setViewportSize({ width, height });
      const m = await assertFitsScreen(carla, `Zuschauer ${width}×${height}`);
      assert.ok(Math.abs(m.seas[0].width - m.seas[1].width) < 1, 'gleich groß');
      assert.ok(m.seas[0].width >= 190, `Meere sind ${m.seas[0].width}px breit`);
    }
    assert.deepEqual(carla.errors, []);
  });

  test('aufstellen durch Ziehen: frei über andere Schiffe hinweg, Konflikte werden rot, geprüft wird bei „Bereit“', async () => {
    const page = await phone({ viewport: { width: 1200, height: 800 } });
    await createRoom(page, 'Anna', 'solo', 'schiffe');
    await startGame(page);
    await status(page).filter({ hasText: 'Schiffe ziehen' }).waitFor();
    const g = await game(page);
    const me = g.seats[0].id;
    const server = structuredClone(g.fleetOf(me));

    // Fünfer (Zeile 0) am dritten Feld anfassen und nach unten ziehen – unterwegs liegt er auf dem Vierer
    await mouseDrag(page, [2, 0], [6, 7], async () => {
      assert.equal(await page.locator('.sv-ship.drag').count(), 1, 'Schiff ist in der Hand');
    });
    await assertShown(page, 0, { x: 4, y: 7, vertical: false }, 'rastet ein, das angefasste Feld bleibt unter dem Zeiger');
    assert.equal(await page.locator('.sv-ship.drag').count(), 0);
    assert.equal(await page.locator('.sv-ship.sel').count(), 1, 'das gezogene Schiff ist ausgewählt');
    assert.equal(await badShips(page), 0);

    // Loslassen auf einem anderen Schiff: bleibt liegen, wird rot, keine Fehlermeldung
    await mouseDrag(page, [5, 7], [2, 2], async () => {
      assert.equal(await badShips(page), 2, 'schon beim Halten rot');
    });
    await assertShown(page, 0, { x: 1, y: 2, vertical: false }, 'liegt quer über dem Vierer');
    assert.equal(await badShips(page), 2);
    assert.equal(await toastShown(page), 0, 'keine Fehlermeldung');
    assert.equal(await page.locator('#sv-ready').isDisabled(), true);
    assert.match(await cell(page, 'Dein Meer', 0, 2).getAttribute('aria-label') ?? '', /liegt zu dicht/);

    // Über den Rand hinaus ziehen: das Schiff bleibt im Feld
    await mouseDrag(page, [3, 2], [9, 9]);
    await assertShown(page, 0, { x: 5, y: 9, vertical: false }, 'am Rand gehalten');
    assert.equal(await badShips(page), 0);

    // Drehen über eine ungültige Zwischenlage: Vierer (Zeile 2) am ersten Feld drehen → liegt quer über den Dreiern
    await cell(page, 'Dein Meer', 0, 2).click();
    await cell(page, 'Dein Meer', 0, 2).click();
    await assertShown(page, 1, { x: 0, y: 2, vertical: true }, 'gedreht, obwohl er jetzt andere berührt');
    assert.equal(await badShips(page), 3, 'Vierer und beide Dreier');
    assert.equal(await toastShown(page), 0, 'keine Fehlermeldung beim Drehen');
    assert.equal(await page.locator('#sv-ready').isDisabled(), true);
    // … und in der Hand weiter an einen freien Platz
    await mouseDrag(page, [0, 3], [9, 3]);
    await assertShown(page, 1, { x: 9, y: 2, vertical: true }, 'senkrecht an den rechten Rand');
    assert.equal(await badShips(page), 0);
    assert.equal(await page.locator('#sv-ready').isDisabled(), false);
    assert.deepEqual(g.fleetOf(me), server, 'der Server kennt bis hierher nur seine ausgeloste Aufstellung');

    // Seite neu laden mitten im Aufstellen: die eigene Aufstellung in Arbeit ist noch da
    await page.reload();
    await page.locator('.sv-ship').first().waitFor();
    await assertShown(page, 0, { x: 5, y: 9, vertical: false }, 'Fünfer nach dem Neuladen');
    await assertShown(page, 1, { x: 9, y: 2, vertical: true }, 'Vierer nach dem Neuladen');

    // „Neu mischen“ verwirft sie: es gilt wieder, was der Server auslost
    await page.click('#sv-shuffle');
    await assertShown(page, 0, { x: 0, y: 0, vertical: false }, 'neu gemischt');
    await assertShown(page, 1, { x: 0, y: 2, vertical: false }, 'neu gemischt');
    await page.reload();
    await page.locator('.sv-ship').first().waitFor();
    await assertShown(page, 0, { x: 0, y: 0, vertical: false }, 'auch nach dem Neuladen bleibt es dabei');

    // Umbauen, „Bereit“: jetzt übernimmt der Server – und nach „Aufstellung ändern“ geht es von dort weiter
    await mouseDrag(page, [1, 8], [8, 0]);
    await page.click('#sv-ready');
    await assertFleet(page, 4, { size: 2, x: 7, y: 0, vertical: false }, 'eingereicht');
    await sea(page, 'Meer von Robbi').waitFor();
    assert.deepEqual(page.errors, []);
  });

  test('aufstellen mit dem Finger: ziehen ohne dass die Seite scrollt, antippen wählt aus und dreht', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'solo', 'schiffe');
    await startGame(page);
    await page.locator('.sv-ship').first().waitFor();
    // Auf Schiffen gehört die Geste dem Spiel, im freien Wasser darf die Seite scrollen
    assert.equal(await cell(page, 'Dein Meer', 0, 0).evaluate((el) => getComputedStyle(el).touchAction), 'none');
    assert.equal(await cell(page, 'Dein Meer', 9, 9).evaluate((el) => getComputedStyle(el).touchAction), 'manipulation');
    const m = await page.evaluate(() => document.querySelector('.sv-sea')!.getBoundingClientRect().width);
    assert.ok(m >= 350, `beim Aufstellen bleibt das Meer groß (${m}px)`);

    // Damit Scrollen überhaupt möglich wäre, ist die Seite hier künstlich zu hoch
    await page.evaluate(() => { document.body.style.paddingBottom = '600px'; });
    await touchDrag(page, [1, 4], [6, 9]);
    await assertShown(page, 2, { x: 5, y: 9, vertical: false }, 'Dreier mit dem Finger gezogen');
    assert.equal(await page.evaluate(() => window.scrollY), 0, 'die Seite ist nicht mitgescrollt');
    assert.equal(await cell(page, 'Dein Meer', 5, 9).evaluate((el) => getComputedStyle(el).touchAction), 'none', 'das Schiff ist auch am neuen Platz greifbar');

    // Antippen: erst auswählen, dann drehen – um das angetippte Feld
    await cell(page, 'Dein Meer', 1, 6).tap();
    await assertShown(page, 3, { x: 0, y: 6, vertical: false }, 'erstes Antippen wählt nur aus');
    assert.equal(await page.locator('.sv-ship.sel').count(), 1);
    await cell(page, 'Dein Meer', 1, 6).tap();
    await assertShown(page, 3, { x: 1, y: 5, vertical: true }, 'gedreht um das angetippte Feld');
    assert.equal(await toastShown(page), 0);
    // Ein kurzer Wackler beim Tippen (unter der Schwelle) ist kein Ziehen
    await cell(page, 'Dein Meer', 8, 2).tap();
    await assertShown(page, 3, { x: 8, y: 2, vertical: true }, 'ausgewähltes Schiff aufs angetippte Feld');
    await page.click('#sv-ready');
    await assertFleet(page, 2, { size: 3, x: 5, y: 9, vertical: false }, 'eingereicht');
    assert.deepEqual(page.errors, []);
  });

  test('aufstellen mit der Tastatur: Enter wählt, Pfeile schieben, R dreht, der Fokus bleibt', async () => {
    const page = await phone({ viewport: { width: 1200, height: 800 } });
    await createRoom(page, 'Anna', 'solo', 'schiffe');
    await startGame(page);
    await page.locator('.sv-ship').first().waitFor();
    await cell(page, 'Dein Meer', 0, 8).focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('.sv-ship.sel').count(), 1);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown'); // unten ist Schluss
    await assertShown(page, 4, { x: 2, y: 9, vertical: false }, 'mit Pfeiltasten geschoben');
    assert.deepEqual(await page.evaluate(() => { const d = (document.activeElement as HTMLElement).dataset; return [d.x, d.y]; }), ['2', '9'], 'Fokus ist mitgewandert');
    await page.keyboard.press('r');
    await assertShown(page, 4, { x: 2, y: 8, vertical: true }, 'mit R gedreht');
    await page.keyboard.press('Enter');
    await assertShown(page, 4, { x: 1, y: 9, vertical: false }, 'Enter auf dem ausgewählten Schiff dreht es um das Feld mit dem Fokus');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.sv-ship.sel').count(), 0);
    assert.equal(await page.locator('#sv-ready').evaluate((el) => el.matches(':disabled')), false);
    await page.locator('#sv-ready').focus();
    await page.keyboard.press('Enter');
    await assertFleet(page, 4, { size: 2, x: 1, y: 9, vertical: false }, 'eingereicht');
    assert.deepEqual(page.errors, []);
  });

  test('Aussehen: jedes Schiff hat ein Bild passend zu Länge und Lage; das Wasser bewegt sich nur, wenn Bewegung erwünscht ist', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'solo', 'schiffe');
    await startGame(page);
    await page.locator('.sv-ship').first().waitFor();
    const g = await game(page);
    const fleet = g.fleetOf(g.seats[0].id);

    /** Je Schiff: Länge und Lage laut Bild, Zeichenfläche und ob das Bild das Schiff ausfüllt. */
    const pictures = (scope: string) => page.$$eval(`${scope} .sv-ship`, (els) => els.map((el) => {
      const svg = el.querySelector('svg.sv-bild')!;
      const box = el.getBoundingClientRect();
      const pic = svg.getBoundingClientRect();
      const hull = svg.querySelector('.sv-rumpf')!.getBoundingClientRect();
      return {
        count: el.querySelectorAll('svg').length,
        len: Number(svg.getAttribute('data-len')),
        lage: svg.getAttribute('data-lage'),
        viewBox: svg.getAttribute('viewBox'),
        vertical: el.classList.contains('v'),
        fills: Math.abs(pic.width - box.width) < 1 && Math.abs(pic.height - box.height) < 1,
        hullUpright: hull.height > hull.width,
        hullInside: hull.left >= box.left - 1 && hull.right <= box.right + 1 && hull.top >= box.top - 1 && hull.bottom <= box.bottom + 1,
        hullShare: (hull.width * hull.height) / (box.width * box.height),
      };
    }));
    const assertPictures = async (scope: string, ships: readonly { size: number; vertical: boolean }[], label: string) => {
      const seen = await pictures(scope);
      assert.equal(seen.length, ships.length, `${label}: Anzahl`);
      for (const [i, ship] of ships.entries()) {
        const pic = seen[i];
        assert.equal(pic.count, 1, `${label}: Schiff ${i} hat genau ein Bild`);
        assert.equal(pic.len, ship.size, `${label}: Bild von Schiff ${i} passt zur Länge`);
        assert.equal(pic.lage, ship.vertical ? 'v' : 'h', `${label}: Lage von Schiff ${i}`);
        assert.equal(pic.viewBox, ship.vertical ? `0 0 100 ${ship.size * 100}` : `0 0 ${ship.size * 100} 100`, `${label}: Zeichenfläche von Schiff ${i}`);
        assert.equal(pic.hullUpright, ship.vertical, `${label}: Rumpf von Schiff ${i} liegt ${ship.vertical ? 'senkrecht' : 'waagerecht'}`);
        assert.ok(pic.fills && pic.hullInside, `${label}: Bild von Schiff ${i} füllt sein Feld und ragt nicht heraus`);
        assert.ok(pic.hullShare > 0.6, `${label}: Rumpf von Schiff ${i} ist nicht verkümmert (${pic.hullShare.toFixed(2)})`);
      }
    };
    await assertPictures('.sv-sea', fleet, 'Aufstellen');
    // Jede Länge hat ihre eigene Zeichnung
    const drawings = await page.$$eval('.sv-ship svg', (els) => els.map((el) => `${el.getAttribute('data-len')}:${el.innerHTML}`));
    assert.equal(new Set(drawings).size, new Set(fleet.map((ship) => ship.size)).size);

    // Drehen zeichnet das Bild in der neuen Lage (Zweier: antippen, auf freies Feld, noch einmal antippen)
    await cell(page, 'Dein Meer', 0, 8).click();
    await cell(page, 'Dein Meer', 8, 9).click();
    await cell(page, 'Dein Meer', 8, 9).click();
    await assertShown(page, 4, { x: 8, y: 8, vertical: true }, 'gedreht');
    const turned = fleet.map((ship, i) => (i === 4 ? { size: 2, vertical: true } : ship));
    await assertPictures('.sv-sea', turned, 'nach dem Drehen');
    await page.click('#sv-rotate');
    await assertPictures('.sv-sea', fleet, 'zurückgedreht');
    // Zustände färben das Bild um, statt es zu ersetzen: ausgewählt, zu dicht (rot)
    const hullColor = (index: number) => page.locator('.sv-ship').nth(index).locator('.sv-rumpf').evaluate((el) => getComputedStyle(el).fill);
    const steel = await hullColor(0);
    await cell(page, 'Dein Meer', 5, 0).click();
    assert.equal(await badShips(page), 2);
    assert.notEqual(await hullColor(0), steel, 'zu dicht liegendes Schiff ist rot');
    await cell(page, 'Dein Meer', 7, 5).click();
    assert.equal(await hullColor(0), steel);

    // Wasser: zwei treibende Muster unter den Feldern, nur über transform bewegt
    const water = () => page.locator('.sv-grid').first().evaluate((el) => ['::before', '::after'].map((pseudo) => {
      const style = getComputedStyle(el, pseudo);
      return { name: style.animationName, state: style.animationPlayState, events: style.pointerEvents };
    }));
    assert.deepEqual(await water(), [
      { name: 'sv-wellen', state: 'running', events: 'none' },
      { name: 'sv-schimmer', state: 'running', events: 'none' },
    ]);
    const moving = await page.locator('.sv-grid').first().evaluate((el) => el.getAnimations({ subtree: true })
      .flatMap((a) => (a.effect as KeyframeEffect).getKeyframes().flatMap((frame) => Object.keys(frame)))
      .filter((key) => !['offset', 'easing', 'composite', 'computedOffset'].includes(key)));
    assert.deepEqual([...new Set(moving)], ['transform'], 'animiert wird nur transform');

    // Schlacht: Bilder auch in der kleinen Übersicht; versenkte Schiffe des Gegners dunkel
    await page.click('#sv-ready');
    await sea(page, 'Meer von Robbi').and(page.locator('.target')).waitFor();
    await assertPictures('.sv-sea.small', g.fleetOf(g.seats[0].id), 'Übersicht');
    assert.deepEqual(await water(), [
      { name: 'sv-wellen', state: 'running', events: 'none' },
      { name: 'sv-schimmer', state: 'running', events: 'none' },
    ]);
    const foe = g.fleetOf(g.seats[1].id)[4];
    for (const [x, y] of cellsOf(foe)) {
      await cell(page, 'Meer von Robbi', x, y).click();
      await cell(page, 'Meer von Robbi', x, y).and(page.locator('.hit')).waitFor();
    }
    await sea(page, 'Meer von Robbi').locator('.sv-ship.sunk').waitFor();
    await assertPictures('.sv-sea.big', [foe], 'versenkt');
    const sunkHull = await sea(page, 'Meer von Robbi').locator('.sv-ship.sunk .sv-rumpf').evaluate((el) => getComputedStyle(el).fill);
    assert.notEqual(sunkHull, steel, 'versenktes Schiff ist umgefärbt');
    // Treffer liegen sichtbar über dem Schiff
    const [hx, hy] = cellsOf(foe)[0];
    const top = await cell(page, 'Meer von Robbi', hx, hy).evaluate((el) => {
      const r = el.getBoundingClientRect();
      return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === el;
    });
    assert.ok(top, 'das Trefferfeld liegt über dem Schiffsbild');

    // Wer weniger Bewegung wünscht, bekommt ruhiges Wasser und keine Ringe
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.deepEqual((await water()).map((layer) => layer.name), ['none', 'none']);
    assert.deepEqual(page.errors, []);
  });

  test('Schlacht: beide Meere passen ohne Scrollen auf den Bildschirm, das Zielfeld bleibt groß', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'solo', 'schiffe');
    await startGame(page);
    await page.click('#sv-ready');
    await sea(page, 'Meer von Robbi').and(page.locator('.target')).waitFor();

    // iPhone 13 in Safari: 390 × 664 sichtbar
    const m = await assertFitsScreen(page, 'iPhone 13', 30);
    const [target, own] = m.seas;
    assert.ok(target.width > own.width * 2, 'das Zielfeld ist deutlich größer als die eigene Übersicht');
    assert.ok(own.width >= 100, `die Übersicht bleibt erkennbar (${own.width}px)`);
    assert.equal(await sea(page, 'Dein Meer').locator('.sv-ship').count(), 5);
    // Schießen geht wie gewohnt, auch danach passt alles
    await cell(page, 'Meer von Robbi', 0, 0).click();
    await status(page).filter({ hasText: 'Treffer! Du darfst noch einmal.' }).waitFor();
    await assertFitsScreen(page, 'iPhone 13 nach dem Schuss', 30);

    for (const [width, height] of SCREENS) {
      await page.setViewportSize({ width, height });
      const wide = await assertFitsScreen(page, `${width}×${height}`, 40);
      assert.ok(wide.seas[0].width >= wide.seas[1].width, 'Zielfeld ist das größere');
    }
    // Kleinstes iPhone und Handy quer: passt ebenfalls, die Felder dürfen hier etwas kleiner sein
    await page.setViewportSize({ width: 375, height: 553 });
    await assertFitsScreen(page, 'iPhone SE', 21);
    await page.setViewportSize({ width: 844, height: 390 });
    await assertFitsScreen(page, 'Handy quer', 23);
    assert.deepEqual(page.errors, []);
  });

  test('Spielende: beide Meere liegen offen und passen ohne Scrollen', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'solo', 'schiffe');
    await startGame(page);
    await page.click('#sv-ready');
    await sea(page, 'Meer von Robbi').and(page.locator('.target')).waitFor();
    await sinkAll(page, 'Meer von Robbi', 1);
    await page.locator('#finish-dialog[open]').waitFor({ timeout: 20_000 });
    for (const [width, height] of [[390, 664], ...SCREENS]) {
      await page.setViewportSize({ width, height });
      await assertFitsScreen(page, `Ende ${width}×${height}`);
    }
    assert.deepEqual(page.errors, []);
  });
});

async function assertFleet(page: Page, index: number, expected: object, message: string) {
  const g = await game(page);
  const id = g.seats[0].id;
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline && JSON.stringify(g.fleetOf(id)[index]) !== JSON.stringify(expected)) await page.waitForTimeout(20);
  assert.deepEqual(g.fleetOf(id)[index], expected, message);
}
