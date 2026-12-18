// Browser-Tests für den gemeinsamen Rahmen: Hinweis auf eine neue Version.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { devices, type Page } from 'playwright';
import { addSeat, broadcast, browserName, createRoom, dice, env, joinRoom, phone, serverRoom, startGame } from './setup.js';

/** Der Server meldet ab jetzt eine andere Version; die Seite fragt nach, sobald sie wieder sichtbar wird. */
async function deploy(page: Page, build: string) {
  await page.unroute('**/api/version');
  await page.route('**/api/version', (route) => route.fulfill({ json: { build } }));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
}

describe('Spieleregal', () => {
  test('kleine Kacheln nebeneinander, aufklappbarer Filter nach Personenzahl, Art und „an einem Gerät“ – und kein „Bald mehr“', async () => {
    const page = await phone(devices['iPhone 13']);
    await page.goto(env.url);
    await page.locator('#shelf .box').first().waitFor();
    const all = await page.locator('#shelf .box').count();
    assert.ok(all >= 12);
    assert.equal(await page.locator('#shelf .soon').count(), 0);
    assert.doesNotMatch(await page.textContent('#home') ?? '', /Bald mehr|in Arbeit/);
    assert.equal((await page.textContent('#shelf-count'))?.trim(), `${all} Spiele`);
    // Auf dem Handy stehen zwei Kacheln nebeneinander, nichts ragt heraus
    const boxes = await page.$$eval('#shelf .box', (els) => els.slice(0, 2).map((el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.right]; }));
    // (Bruchteile eines Pixels Unterschied kommen je nach Browser vor)
    assert.ok(Math.abs(boxes[0][1] - boxes[1][1]) < 1, `gleiche Höhe: ${boxes[0][1]} / ${boxes[1][1]}`);
    assert.ok(boxes[0][2] <= boxes[1][0] + 1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'kein seitlicher Überlauf');
    // Der Filter ist nur eine schmale Zeile; die Auswahl klappt erst mit dem Knopf auf
    assert.equal(await page.locator('#shelf-filter-body').isVisible(), false);
    assert.ok((await page.locator('#shelf-filter').boundingBox())!.height <= 44, 'der Filter nimmt kaum Platz');
    await page.click('#shelf-filter-toggle');
    assert.equal(await page.locator('#shelf-filter-toggle').getAttribute('aria-expanded'), 'true');
    const ids = () => page.$$eval('#shelf .box', (els) => els.map((el) => (el as HTMLElement).dataset.game));
    // Allein: alles, was allein oder gegen den Computer geht – Schiffe ja (Computer), Flurfunk ja
    await page.click('[data-filter="persons"][data-value="1"]');
    assert.ok((await ids()).includes('flurfunk') && (await ids()).includes('schiffe'));
    // Zu fünft: nur Spiele, an deren Tisch fünf passen
    await page.click('[data-filter="persons"][data-value="5"]');
    const five = await ids();
    assert.ok(five.includes('wuerfel') && five.includes('stichelei'));
    assert.ok(!five.includes('schiffe') && !five.includes('flurfunk') && !five.includes('inselflucht'), five.join());
    assert.equal(await page.locator('[data-filter="persons"].on').count(), 1);
    // … davon die Kartenspiele
    await page.click('[data-filter="kind"][data-value="Karten"]');
    const cards = await ids();
    assert.ok(cards.includes('stichelei') && cards.includes('einundzwanzig') && !cards.includes('wuerfel'), cards.join());
    assert.match(await page.textContent('#shelf-count') ?? '', new RegExp(`^${cards.length} von ${all} Spielen`));
    // … an einem Gerät: Stichelei gibt es nur online oder gegen den Computer
    await page.click('[data-filter="local"]');
    assert.ok(!(await ids()).includes('stichelei'));
    // Der Filter bleibt, wenn man von einem Spiel zurückkommt
    await page.click('#shelf .box[data-game="einundzwanzig"]');
    await page.locator('#modes [data-mode]').first().waitFor();
    await page.click('.back');
    await page.locator('#shelf .box').first().waitFor();
    // … zugeklappt, aber der Knopf zeigt, dass drei Filter gesetzt sind
    assert.equal(await page.locator('#shelf-filter-body').isVisible(), false);
    assert.match(await page.textContent('#shelf-filter-toggle') ?? '', /Filter\s*3/);
    assert.equal(await page.locator('#shelf-filter-toggle.on').count(), 1);
    await page.click('#shelf-filter-toggle');
    assert.equal(await page.locator('#shelf-filter-body .fchip.on').count(), 3);
    // Passt nichts, steht das da; noch ein Tipp nimmt einen Filter heraus, „zurücksetzen“ alle
    await page.click('[data-filter="kind"][data-value="Rätsel"]');
    assert.equal(await page.locator('#shelf .box').count(), 0);
    assert.match(await page.textContent('#shelf .shelf-empty') ?? '', /kein Spiel/);
    await page.click('[data-filter="kind"][data-value="Rätsel"]');
    assert.ok((await page.locator('#shelf .box').count()) > 0);
    await page.click('[data-filter="reset"]');
    assert.equal(await page.locator('#shelf .box').count(), all);
    assert.equal(await page.locator('#shelf-filter .fchip.on').count(), 0);
    await page.click('#shelf-filter-toggle');
    assert.equal(await page.locator('#shelf-filter-body').isVisible(), false);
    assert.deepEqual(page.errors, []);
  });
});

describe('Neue Version', () => {
  test('Hinweis mit „Aktualisieren“, lässt sich wegklicken und lädt auf Knopfdruck neu', async () => {
    const page = await phone(devices['iPhone 13']);
    await page.goto(env.url);
    await page.locator('#shelf .box').first().waitFor();
    const bar = page.locator('#update-bar');
    assert.equal(await bar.isVisible(), false);
    // Die Seite kennt ihre Version erst nach der Begrüßung des Servers
    await page.waitForFunction(() => (window as unknown as { Sammlung: { clientId?: string } }).Sammlung.clientId);

    await deploy(page, 'neu-1');
    await bar.waitFor();
    assert.match(await bar.textContent() ?? '', /Neue Version/);
    const box = await bar.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= 390, JSON.stringify(box));

    // Wegklicken: Dieselbe Version meldet sich nicht noch einmal …
    await page.click('#update-later');
    assert.equal(await bar.isVisible(), false);
    await deploy(page, 'neu-1');
    await page.waitForTimeout(150);
    assert.equal(await bar.isVisible(), false);
    // … eine noch neuere schon
    await deploy(page, 'neu-2');
    await bar.waitFor();

    // Aktualisieren lädt die Seite neu; danach passt die Version wieder
    await page.unroute('**/api/version');
    await Promise.all([page.waitForEvent('load'), page.click('#update-now')]);
    await page.locator('#shelf .box').first().waitFor();
    assert.equal(await page.locator('#update-bar').isVisible(), false);
    assert.deepEqual(page.errors, []);
  });

  test('im Raum: neue Version sperrt das Weiterspielen – aktualisieren (Platz bleibt) oder zurück zum Regal', async () => {
    const page = await phone(devices['iPhone 13']);
    await createRoom(page, 'Anna', 'solo', 'wuerfel');
    await startGame(page);
    await page.locator('#roll').waitFor();
    const veil = page.locator('#update-veil');
    assert.equal(await veil.isVisible(), false);

    await deploy(page, 'neu-1');
    await veil.waitFor();
    assert.match(await veil.textContent() ?? '', /Neue Version da.*dieselben Regeln/s);
    // Der Tisch ist gesperrt: Würfeln und auch die Kopfzeile liegen unter dem Hinweis
    assert.equal(await page.locator('#update-bar').isVisible(), false);
    for (const id of ['roll', 'leave']) {
      const blocked = await page.evaluate((target) => {
        const r = document.getElementById(target)!.getBoundingClientRect();
        return !document.getElementById(target)!.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }, id);
      assert.ok(blocked, `${id} ist verdeckt`);
    }
    const box = (await page.locator('#update-veil .away-card').boundingBox())!;
    assert.ok(box.x >= 0 && box.x + box.width <= 390, JSON.stringify(box));

    // Aktualisieren: Seite lädt neu, der Platz am Tisch bleibt
    await page.unroute('**/api/version');
    await Promise.all([page.waitForEvent('load'), page.click('#update-veil-now')]);
    await page.locator('#roll').waitFor();
    assert.equal(await veil.isVisible(), false);

    // Zurück zum Regal: Raum verlassen, Startseite frisch geladen
    await deploy(page, 'neu-2');
    await veil.waitFor();
    await page.unroute('**/api/version');
    await Promise.all([page.waitForEvent('load'), page.click('#update-veil-leave')]);
    await page.locator('#shelf .box').first().waitFor();
    assert.equal(new URL(page.url()).pathname, '/');
    assert.equal(await veil.isVisible(), false);
    assert.deepEqual(page.errors, []);
  });
});

describe('Jemand ist nicht da', () => {
  /** Die Seite merkt sich ihre Verbindung, damit der Test sie trennen und wieder aufbauen kann. */
  async function hookSocket(page: Page) {
    await page.addInitScript(() => {
      type Io = (...args: unknown[]) => unknown;
      let real: Io | undefined;
      Object.defineProperty(window, 'io', {
        configurable: true,
        set(value: Io) { real = value; },
        get() { return real && ((...args: unknown[]) => ((window as unknown as { testSocket: unknown }).testSocket = real!(...args))); },
      });
    });
  }
  const socket = (page: Page, action: 'disconnect' | 'connect') =>
    page.evaluate((a) => (window as unknown as { testSocket: Record<string, () => void> }).testSocket[a](), action);

  test('wer dran ist, ist weg: die anderen warten und können nicht für ihn spielen; kommt er zurück, geht es weiter', async () => {
    const anna = await phone(devices['iPhone 13']);
    await hookSocket(anna);
    await createRoom(anna, 'Anna', 'online', 'wuerfel');
    const ben = await phone(devices['iPhone 13']);
    await joinRoom(ben, anna, 'Ben');
    await anna.click('#start');
    await ben.locator('#roll').waitFor();
    assert.equal(await ben.locator('#away-veil').isVisible(), false);

    // Anna ist dran und verliert die Verbindung
    await socket(anna, 'disconnect');
    await ben.locator('#away-veil').waitFor();
    assert.equal(await ben.textContent('#away-title'), 'Anna ist gerade nicht da');
    assert.match(await ben.textContent('#away-text') ?? '', /sobald Anna zurück ist/);
    assert.equal(await ben.locator('#roll').isDisabled(), true, 'Ben würfelt nicht für Anna');
    const box = (await ben.locator('#away-veil .away-card').boundingBox())!;
    assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.y >= 0, JSON.stringify(box));
    // Die Kopfzeile bleibt erreichbar (Regeln, Verlassen)
    await ben.click('#open-rules');
    await ben.locator('#rules-dialog[open]').waitFor();
    await ben.keyboard.press('Escape');

    // Anna kommt zurück: der Wartebildschirm verschwindet, sie spielt selbst weiter
    await socket(anna, 'connect');
    await ben.locator('#away-veil').waitFor({ state: 'hidden' });
    dice.push(1, 2, 3, 4, 5);
    await anna.click('#roll');
    await ben.waitForFunction(() => document.querySelectorAll('#dice .die .pip').length === 15);
    assert.deepEqual([...anna.errors, ...ben.errors], []);
  });

  test('„Partie beenden“ fragt nach und beendet dann für alle – auch ohne Spielleitung zu sein', async () => {
    const anna = await phone(devices['iPhone 13']);
    await hookSocket(anna);
    await createRoom(anna, 'Anna', 'online', 'wuerfel');
    const ben = await phone(devices['iPhone 13']);
    await joinRoom(ben, anna, 'Ben');
    await anna.click('#start');
    await ben.locator('#roll').waitFor();
    await socket(anna, 'disconnect');
    await ben.locator('#away-veil').waitFor();
    await ben.click('#away-end');
    assert.equal(await ben.textContent('#away-end'), 'Wirklich für alle beenden?');
    await ben.click('#away-end');
    await ben.locator('#finish-dialog[open]').waitFor();
    assert.equal(await ben.locator('#away-veil').isVisible(), false);
    assert.deepEqual(ben.errors, []);
  });
});

describe('Klappmodus', () => {
  const DUO = { viewport: { width: 703, height: 1000 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
  /** Hochkant und groß, aber breiter als ein Faltgerät: Hier gibt es nur den Knopf */
  const TABLET = { ...DUO, viewport: { width: 760, height: 1000 } };
  const GAMES = ['wuerfel', 'einundzwanzig', 'muenzschieber', 'schiffe', 'flickenland', 'stichelei', 'doppelkopf', 'inselflucht', 'levelsprung', 'stoerfall', 'flunkerbecher', 'flurfunk'];
  /** Alles Sichtbare am Spieltisch, das den Knick (Bildschirmmitte) überdeckt. */
  const onCrease = (page: Page) => page.evaluate(() => {
    const mid = window.innerHeight / 2;
    return [...document.querySelectorAll<HTMLElement>('#play *')].filter((el) => {
      if (el.closest('.sync-veil') || !el.checkVisibility()) return false;
      const r = el.getBoundingClientRect();
      // Die Hälften selbst und ihre Hüllen zählen nicht – nur, was man sieht
      if (el.matches('.fold-a, .fold-b, .sv-layout, .sv-seas') || r.width === 0 || r.height === 0) return false;
      // Was in einer Hälfte gescrollt wird, ist nur bis zu deren Rand zu sehen
      const half = el.closest('.fold-a, .fold-b')?.getBoundingClientRect();
      const top = Math.max(r.top, half?.top ?? r.top);
      const bottom = Math.min(r.bottom, half?.bottom ?? r.bottom);
      return top < mid - 1 && bottom > mid + 1;
    }).map((el) => el.className || el.tagName).slice(0, 5);
  });

  for (const game of GAMES) {
    test(`${game}: oben Spielfeld, unten Bedienung – nichts liegt auf dem Knick, nichts ragt seitlich heraus`, async () => {
      const page = await phone(DUO);
      await page.addInitScript(() => localStorage.setItem('fold', 'on'));
      await createRoom(page, 'Anna', game === 'flurfunk' ? 'alone' : 'solo', game);
      await startGame(page);
      await page.locator('html.fold').waitFor();
      await page.waitForTimeout(700);
      assert.deepEqual(await onCrease(page), []);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'kein seitlicher Überlauf');
      // In beiden Hälften ist etwas zu sehen
      const halves = await page.evaluate(() => {
        const mid = window.innerHeight / 2;
        const seen = [...document.querySelectorAll<HTMLElement>('#play :is(button, canvas, svg, table, p, .st-card, .die)')].filter((el) => el.checkVisibility() && el.getBoundingClientRect().height > 0);
        return { top: seen.some((el) => el.getBoundingClientRect().bottom <= mid), bottom: seen.some((el) => el.getBoundingClientRect().top >= mid) };
      });
      assert.deepEqual(halves, { top: true, bottom: true });
      if (game === 'flickenland') {
        // Die Spalte mit Plättchen, Knöpfen und Figuren bleibt ganz im Bild – ohne `zoom`, das Safari anders rechnet
        const hand = await page.evaluate(() => {
          const el = document.querySelector<HTMLElement>('#fl-hand')!;
          const inner = [...el.querySelectorAll<HTMLElement>('*')].filter((x) => x.checkVisibility());
          return { zoom: getComputedStyle(el).zoom, right: Math.round(el.getBoundingClientRect().right), width: window.innerWidth,
            out: inner.filter((x) => x.getBoundingClientRect().right > el.getBoundingClientRect().right + 1).map((x) => x.className), picks: el.querySelectorAll('.fl-pick').length };
        });
        assert.ok(hand.right <= hand.width && hand.out.length === 0 && hand.picks === 3 && Number(hand.zoom) === 1, JSON.stringify(hand));
      }
      if (game === 'schiffe') {
        // Auch in der Schlacht: eigenes Meer oben, Zielfeld unten
        await page.getByRole('button', { name: 'Bereit' }).click();
        await page.locator('.sv-layout.battle .sv-sea.big').waitFor();
        await page.waitForTimeout(400);
        assert.deepEqual(await onCrease(page), []);
        const seas = await page.evaluate(() => ['small', 'big'].map((k) => document.querySelector(`.sv-sea.${k}`)!.getBoundingClientRect()).map((r) => [r.top, r.bottom, r.left, r.right]));
        assert.ok(seas[0][1] <= 500 && seas[1][0] >= 500, JSON.stringify(seas));
        assert.ok(seas.every((r) => r[2] >= 0 && r[3] <= 703), JSON.stringify(seas));
      }
      assert.deepEqual(page.errors, []);
    });
  }

  test('getippt wird unten: Würfelglück trägt über Knöpfe ein, Rostland legt unten, Inselflucht zieht per Figurenknopf', async () => {
    const below = async (page: Page, selector: string) => {
      const box = (await page.locator(selector).first().boundingBox())!;
      assert.ok(box.y >= 500, `${selector} liegt unten: ${JSON.stringify(box)}`);
    };
    // Würfelglück: unten stehen alle offenen Felder – auch die zum Streichen
    const wuerfel = await phone(DUO);
    await wuerfel.addInitScript(() => localStorage.setItem('fold', 'on'));
    await createRoom(wuerfel, 'Anna', 'solo', 'wuerfel');
    await startGame(wuerfel);
    dice.push(1, 1, 2, 3, 6);
    await wuerfel.click('#roll');
    await wuerfel.locator('#option-chips [data-pick]').first().waitFor();
    assert.equal(await wuerfel.locator('#option-chips [data-pick]').count(), 13);
    await below(wuerfel, '#option-chips [data-pick="fullHouse"]');
    await wuerfel.click('#option-chips [data-pick="fullHouse"]');
    await below(wuerfel, '#confirm-ok');
    await wuerfel.click('#confirm-ok');
    await wuerfel.locator('#sheet td.val.zero').first().waitFor();

    // Rostland: unten Landschaft und Plättchen, oben der Rest des Stapels
    const rost = await phone(DUO);
    await rost.addInitScript(() => localStorage.setItem('fold', 'on'));
    await createRoom(rost, 'Anna', 'solo', 'flickenland');
    await startGame(rost);
    await rost.locator('#fl-board .fl-cell.ok').first().waitFor();
    await below(rost, '#fl-board .fl-cell.ok');
    await below(rost, '#fl-hand .fl-pick');
    const over = (await rost.locator('#fl-over').boundingBox())!;
    assert.ok(over.y + over.height <= 500 && over.height > 150, JSON.stringify(over));
    // Oben steht dauerhaft, was noch im Stapel liegt – die Landschaft gibt es nur einmal, unten
    assert.equal(await rost.locator('#fl-over .fl-cell').count(), 0);
    const rest = await rost.$$eval('#fl-over .fl-rest-item', (els) => els.map((el) => {
      const [box, area] = [el.getBoundingClientRect(), document.querySelector('#fl-over')!.getBoundingClientRect()];
      return { n: Number(el.querySelector('b')!.textContent!.slice(1)), inside: box.top >= area.top && box.bottom <= area.bottom && box.left >= area.left && box.right <= area.right, tile: el.querySelectorAll('.fl-tile svg, .fl-tile').length > 0 };
    }));
    assert.ok(rest.length >= 3 && rest.every((item) => item.inside && item.tile && item.n >= 1), JSON.stringify(rest));
    assert.equal(rest.reduce((sum, item) => sum + item.n, 0), Number(await rost.locator('#fl-stack b').textContent()));
    assert.equal(await rost.locator('#fl-rest').isVisible(), false, 'im Klappmodus klappt unter den Namen nichts auf');
    await rost.locator('#fl-board .fl-cell.ok').first().click();
    await rost.locator('#fl-board .fl-cell.target').waitFor();

    // Inselflucht: Können mehrere Figuren ziehen, gibt es unten je einen Knopf – die Nummer steht an der Figur
    const insel = await phone(DUO);
    await insel.addInitScript(() => localStorage.setItem('fold', 'on'));
    await createRoom(insel, 'Anna', 'solo', 'inselflucht');
    await startGame(insel);
    const room = await serverRoom(insel);
    (room.game as unknown as { place(seatId: string, pieces: number[]): void }).place(room.game.seats[0].id, [3, 9, -1, -1]);
    broadcast(room);
    dice.push(2);
    await insel.click('#if-action');
    await insel.locator('.if-choice').first().waitFor();
    assert.ok(await insel.locator('.if-choice').count() >= 2);
    await below(insel, '.if-choice');
    assert.ok(await insel.locator('.if-piece.can .if-num').first().isVisible());
    const moved = await insel.locator('.if-choice', { hasText: 'vor' }).first().getAttribute('data-piece');
    await insel.locator('.if-choice', { hasText: 'vor' }).first().click();
    await insel.locator('.if-choice').first().waitFor({ state: 'detached' });
    assert.ok(moved !== null);
    assert.deepEqual([...wuerfel.errors, ...rost.errors, ...insel.errors], []);
  });

  test('Knopf in der Kopfzeile schaltet um; Wartebildschirm und Ergebnis liegen in der unteren Hälfte', async () => {
    const page = await phone(TABLET);
    await createRoom(page, 'Anna', 'solo', 'inselflucht');
    await startGame(page);
    // Großes Gerät hochkant: Der Knopf ist da, der Klappmodus aber erst nach dem Antippen an
    const toggle = page.locator('#fold-toggle');
    await toggle.waitFor();
    assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
    assert.notDeepEqual(await onCrease(page), [], 'ohne Klappmodus liegt die Insel über der Mitte');
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await onCrease(page), []);
    // Die Wahl bleibt nach dem Neuladen
    await page.reload();
    await page.locator('html.fold #if-board svg').waitFor();
    // Regeln: der Dialog liegt unten
    await page.click('#open-rules');
    const box = (await page.locator('#rules-dialog').boundingBox())!;
    assert.ok(box.y >= 500 && box.y + box.height <= 1000, JSON.stringify(box));
    await page.keyboard.press('Escape');
    await toggle.click();
    assert.equal(await page.locator('html.fold').count(), 0);
    assert.deepEqual(page.errors, []);
  });

  test('sieht nach Faltgerät aus (der Browser meldet nichts): Klappmodus ist Vorgabe, der Knopf schaltet ihn ab – das bleibt', async () => {
    const page = await phone(DUO);
    await createRoom(page, 'Anna', 'solo', 'schiffe');
    await startGame(page);
    await page.locator('html.fold').waitFor();
    const toggle = page.locator('#fold-toggle');
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
    await page.waitForTimeout(500);
    assert.deepEqual(await onCrease(page), []);
    await toggle.click();
    assert.equal(await page.locator('html.fold').count(), 0);
    await page.reload();
    await page.locator('.sv-layout').waitFor();
    assert.equal(await page.locator('html.fold').count(), 0, 'abgeschaltet bleibt abgeschaltet');
    assert.deepEqual(page.errors, []);
  });

  test('normales Handy: kein Klappmodus-Knopf, alles wie gehabt', async () => {
    const page = await phone(devices['iPhone 13']);
    // auch wenn der Klappmodus woanders (großer Bildschirm desselben Geräts) von Hand eingeschaltet wurde
    await page.addInitScript(() => localStorage.setItem('fold', 'on'));
    await createRoom(page, 'Anna', 'solo', 'stichelei');
    await startGame(page);
    assert.equal(await page.locator('#fold-toggle').isVisible(), false);
    assert.equal(await page.locator('html.fold').count(), 0);
  });

  test('meldet der Browser das geknickte Gerät, schaltet der Klappmodus von selbst ein und wieder aus', { skip: browserName !== 'chromium' }, async () => {
    const page = await phone(TABLET);
    const cdp = await page.context().newCDPSession(page);
    const posture = (type: string) => cdp.send('Emulation.setDevicePostureOverride' as never, { posture: { type } } as never);
    await posture('folded');
    await createRoom(page, 'Anna', 'solo', 'stichelei');
    await startGame(page);
    await page.locator('html.fold').waitFor();
    assert.deepEqual(await onCrease(page), []);
    // Aufgeklappt: zurück zur gewohnten Ansicht
    await posture('continuous');
    await page.locator('html:not(.fold)').waitFor();
    await posture('folded');
    await page.locator('html.fold').waitFor();
    assert.deepEqual(page.errors, []);
  });
});

describe('Reihenfolge', () => {
  test('wird beim Start ausgelost und allen gezeigt; fest geht auch – dann zählt die Liste', async () => {
    const page = await phone(devices['iPhone 13']);
    await createRoom(page, 'Anna', 'local', 'wuerfel');
    for (const name of ['Ben', 'Carla']) await addSeat(page, name);
    const names = () => page.locator('#seat-list .seat-text strong').allTextContents();
    // Vorgabe: zufällig – kein Knopf zum Auslosen, keine Platznummern
    assert.equal(await page.locator('#shuffle').count(), 0);
    assert.equal(await page.locator('#lobby-order [data-order="0"]').getAttribute('aria-pressed'), 'true');
    assert.match(await page.textContent('#order-hint') ?? '', /bei jedem Start neu ausgelost/);
    assert.equal(await page.locator('#seat-list [data-move]').count(), 0);
    // Fest: Pfeile stellen die Liste um
    await page.click('#lobby-order [data-order="1"]');
    await page.locator('#seat-list [data-move]').first().waitFor();
    await page.getByRole('button', { name: 'Anna nach hinten' }).click();
    await page.waitForFunction(() => document.querySelector('#seat-list .seat-text strong')?.textContent === 'Ben');
    assert.deepEqual(await names(), ['Ben', 'Anna', 'Carla']);
    assert.equal(await page.getByRole('button', { name: 'Ben nach vorn' }).isDisabled(), true);
    await startGame(page);
    // Beim Start steht für alle da, wer wann dran ist – ohne das Spiel aufzuhalten
    await page.locator('#order-veil:not([hidden])').waitFor();
    assert.equal(await page.textContent('#order-title'), 'Reihenfolge');
    assert.deepEqual(await page.locator('#order-list .order-name').allTextContents(), ['Ben', 'Anna', 'Carla']);
    await page.click('#roll');
    assert.deepEqual(page.errors, []);
  });

  test('zufällig: die Anzeige nennt die ausgeloste Reihenfolge und geht von selbst weg', async () => {
    const page = await phone(devices['iPhone 13']);
    await createRoom(page, 'Anna', 'solo', 'stichelei');
    await startGame(page);
    await page.locator('#order-veil:not([hidden])').waitFor();
    assert.equal(await page.textContent('#order-title'), 'Reihenfolge ausgelost');
    assert.ok(await page.locator('#order-list li').count() >= 3);
    await page.locator('#order-veil').waitFor({ state: 'hidden', timeout: 6000 });
    assert.deepEqual(page.errors, []);
  });
});

describe('Beitreten per Code', () => {
  test('beide haben einen Raum eröffnet: aus der Lobby direkt in den Raum der anderen', async () => {
    const anna = await phone(devices['iPhone 13']);
    await createRoom(anna, 'Anna', 'online', 'flickenland');
    const code = await anna.textContent('#invite-code-big');
    // Ben geht ebenfalls über das Spiel und „Mit Freunden spielen“ – und hat nun einen eigenen Raum
    const ben = await phone(devices['iPhone 13']);
    await createRoom(ben, 'Ben', 'online', 'flickenland');
    const own = await ben.textContent('#invite-code-big');
    assert.notEqual(own, code);
    await ben.locator('#switch-form').waitFor();
    if (process.env.SHOT) await ben.screenshot({ path: `${process.env.SHOT}/lobby.png`, fullPage: true });
    // Der eigene Code hilft nicht weiter
    await ben.fill('#switch-code', own!);
    await ben.press('#switch-code', 'Enter');
    await ben.locator('.toast', { hasText: 'eigener Raum' }).waitFor();
    await ben.fill('#switch-code', code!.toLowerCase());
    await ben.press('#switch-code', 'Enter');
    // Ohne erneute Namensfrage sitzt Ben bei Anna; sein leerer Raum ist weg
    await ben.locator('#invite-code-big', { hasText: code! }).waitFor();
    await anna.locator('#seat-list .seat', { hasText: 'Ben' }).waitFor();
    assert.equal(await ben.locator('#seat-list .seat').count(), 2);
    // Sobald jemand anderes im Raum ist, verschwindet das Angebot bei beiden
    assert.equal(await anna.locator('#switch-form').isVisible(), false);
    assert.equal(await ben.locator('#switch-form').isVisible(), false);
    // Beim Wechsel baut Ben die Verbindung neu auf – WebKit meldet die abgebrochene alte als Konsolenfehler
    assert.deepEqual(anna.errors, []);
  });

  test('auf der Spielseite steht das Beitreten direkt bei den Spielarten', async () => {
    const anna = await phone(devices['iPhone 13']);
    await createRoom(anna, 'Anna', 'online', 'flickenland');
    const code = await anna.textContent('#invite-code-big');
    const ben = await phone(devices['iPhone 13']);
    await ben.goto(`${env.url}/flickenland`);
    await ben.locator('#game-code-form').waitFor();
    if (process.env.SHOT) await ben.screenshot({ path: `${process.env.SHOT}/spiel.png`, fullPage: true });
    await ben.fill('#game-code', code!);
    await ben.press('#game-code', 'Enter');
    await ben.fill('#name-input', 'Ben');
    await ben.press('#name-input', 'Enter');
    await anna.locator('#seat-list .seat', { hasText: 'Ben' }).waitFor();
    // Auf der Startseite steht das Code-Feld über den Spielen
    const home = await phone(devices['iPhone 13']);
    await home.goto(env.url);
    await home.locator('#shelf .box').first().waitFor();
    const form = (await home.locator('#code-form').boundingBox())!;
    const shelf = (await home.locator('#shelf').boundingBox())!;
    assert.ok(form.y + form.height <= shelf.y, 'Code-Feld über den Spielen');
    if (process.env.SHOT) await home.screenshot({ path: `${process.env.SHOT}/start.png` });
  });
});
