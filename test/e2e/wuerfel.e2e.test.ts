// Browser-Tests der Oberfläche: Spielabläufe auf dem Handy.
// Start: npm run test:e2e   (braucht einen installierten Browser: npx playwright install chromium)

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { devices, type Page } from 'playwright';
import { addSeat, createRoom, env, fastForward, phone as newPhone, pipCounts, roll, startGame } from './setup.js';

const phone = (options: Parameters<typeof newPhone>[0] = devices['iPhone 13']) => newPhone(options);
const url = () => env.url;

async function scoreVia(page: Page, category: string) {
  await page.click(`#sheet [data-pick="${category}"]`);
  await page.click('#confirm-ok');
  await page.locator('#confirm-bar').waitFor({ state: 'hidden' });
}

describe('Würfelglück im Browser', () => {
  test('Spieleregal → Spielseite mit Spielarten und Regeln → zurück', async () => {
    const page = await phone();
    await page.goto(url());
    const box = page.locator('#shelf .box[data-game="wuerfel"]');
    assert.match(await box.textContent() ?? '', /Würfelglück.*1–6 Personen/s);
    await box.click();
    await page.locator('#game-page:not([hidden])').waitFor();
    assert.equal(new URL(page.url()).pathname, '/wuerfel');
    assert.equal(await page.textContent('#game-title'), 'Würfelglück');
    assert.deepEqual(await page.$$eval('#modes .mode', (els) => els.map((el) => (el as HTMLElement).dataset.mode)), ['solo', 'local', 'online']);
    assert.equal(await page.locator('#rules-inline .rules-table dt').count(), 13);
    assert.equal(await page.getAttribute('body', 'data-game'), 'wuerfel', 'Spiel-Design aktiv');
    await page.click('#game-page a[data-link]');
    await page.locator('#home:not([hidden])').waitFor();
    await page.goBack();
    await page.locator('#game-page:not([hidden])').waitFor();
    assert.deepEqual(page.errors, []);
  });

  test('Namensdialog: Abbrechen startet nichts, Enter bestätigt', async () => {
    const page = await phone();
    await page.goto(`${url()}/wuerfel`);
    await page.click('[data-mode="online"]');
    await page.fill('#name-input', 'Zoe');
    await page.click('#name-dialog [data-close]');
    assert.equal(await page.isVisible('#game-page'), true, 'Abbrechen bleibt auf der Spielseite');
    await page.click('[data-mode="online"]');
    assert.equal(await page.inputValue('#name-input'), '', 'abgebrochener Name wird nicht gemerkt');
    await page.fill('#name-input', 'Zoe');
    await page.press('#name-input', 'Enter');
    await page.locator('#seat-list .seat', { hasText: 'Zoe' }).waitFor();
    assert.equal(await page.isVisible('#invite-box'), true);
  });

  test('gegen den Computer: Robbi spielt seinen Zug selbst', async () => {
    const page = await phone();
    await createRoom(page, 'Tobi', 'solo');
    assert.match(await page.textContent('#seat-list') ?? '', /Robbi.*Computer/s);
    assert.equal(await page.isHidden('#add-seat'), true, 'keine weiteren Menschen');
    assert.equal(await page.isHidden('#invite-box'), true, 'keine Einladung');
    await page.click('#add-bot');
    await page.locator('#seat-list .seat', { hasText: 'Chip' }).waitFor();
    await page.click('#seat-list .seat:has-text("Chip") [data-remove]');
    await page.locator('#seat-list .seat', { hasText: 'Chip' }).waitFor({ state: 'detached' });
    await startGame(page);

    await roll(page, [2, 2, 2, 5, 6]);
    await page.click('#sheet [data-pick="zweier"]');
    await page.click('#confirm-ok');
    // Computer ist dran: Knöpfe gesperrt, Hinweis sichtbar
    await page.locator('#turn-banner', { hasText: 'Robbi ist dran' }).waitFor();
    assert.equal(await page.isDisabled('#roll'), true);
    // … und trägt selbst ein, danach ist Tobi wieder dran
    await page.locator('#toast', { hasText: /Robbi(:| streicht)/ }).waitFor({ timeout: 10_000 });
    await page.locator('#turn-banner', { hasText: 'Tobi ist dran' }).waitFor();
    assert.match(await page.textContent('#turn-banner') ?? '', /Runde 2 von 13/);
    await page.locator('#roll:not([disabled])').waitFor(); // nach der Würfelanimation des Computers
    assert.deepEqual(page.errors, []);
  });

  test('ein Gerät, andere können über den Link nicht beitreten', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'local');
    await addSeat(page, 'Ben');
    assert.equal(await page.isHidden('#invite-box'), true);
    const code = new URL(page.url()).searchParams.get('raum');
    const other = await phone(devices['Pixel 7']);
    await other.goto(`${url()}/wuerfel?raum=${code}`);
    await other.fill('#invite-name', 'Eve');
    await other.press('#invite-name', 'Enter');
    await other.locator('#toast', { hasText: 'nur auf einem Gerät' }).waitFor();
    assert.equal(await page.locator('#seat-list .seat').count(), 2);
  });

  test('Auslosen: jede Person behält ihre Farbe', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'local');
    await addSeat(page, 'Ben');
    await addSeat(page, 'Carla');
    const colors = () => page.$$eval('#seat-list .seat', (els) =>
      Object.fromEntries(els.map((el) => [el.querySelector('.seat-text strong')!.textContent, (el as HTMLElement).style.getPropertyValue('--c')])));
    const order = () => page.$$eval('#seat-list .seat .seat-text strong', (els) => els.map((el) => el.textContent).join(','));
    const before = await colors();
    assert.equal(new Set(Object.values(before)).size, 3, 'drei verschiedene Farben');
    const startOrder = await order();
    for (let i = 0; i < 10 && (await order()) === startOrder; i++) {
      await page.click('#shuffle');
      await page.waitForTimeout(100);
    }
    assert.notEqual(await order(), startOrder, 'Reihenfolge hat sich geändert');
    assert.deepEqual(await colors(), before);
    // Im Spiel: Farbe in Bogen und Leiste wie in der Einrichtung
    await startGame(page);
    const stripColors = await page.$$eval('#players-strip .strip-item', (els) =>
      Object.fromEntries(els.map((el) => [el.querySelector('.strip-name')!.textContent, (el as HTMLElement).style.getPropertyValue('--c')])));
    assert.deepEqual(stripColors, before);
  });

  test('Spielstart und Zugwechsel scrollen nach oben', async () => {
    const page = await phone({ ...devices['iPhone SE'] });
    await createRoom(page, 'Anna', 'local');
    for (const name of ['Ben', 'Carla', 'Dieter', 'Eva']) await addSeat(page, name);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    assert.ok(await page.evaluate(() => window.scrollY) > 50, 'Einrichtung ist nach unten gescrollt');
    await startGame(page);
    await page.waitForFunction(() => window.scrollY === 0);

    // Eintragen unten im Bogen → nächste Person ist dran → zurück nach oben zu den Würfeln
    await roll(page, [1, 2, 3, 4, 6]);
    // Der Bogen kann nach dem Wurf noch einmal neu gezeichnet werden: Element erst beim Scrollen suchen
    await page.waitForFunction(() => {
      document.querySelector('#sheet [data-pick="chance"]')?.scrollIntoView({ block: 'center' });
      return window.scrollY > 50;
    });
    await page.click('#sheet [data-pick="chance"]');
    await page.click('#confirm-ok');
    await page.locator('#turn-banner', { hasText: 'Ben ist dran' }).waitFor();
    await page.waitForFunction(() => window.scrollY === 0);
  });

  test('3 Sekunden gedrückt halten trägt ohne Bestätigen ein, kurzes Tippen fragt nach', async () => {
    type W = { Sammlung: { room: { game: { seats: { id: string }[]; sheets: Record<string, { sheet: Record<string, number> }> } } } };
    const scoreOf = (page: Awaited<ReturnType<typeof phone>>, seat: number, cat: string) => page.evaluate(([i, c]) => {
      const g = (window as unknown as W).Sammlung.room.game;
      return g.sheets[g.seats[i as number].id].sheet[c as string] ?? null;
    }, [seat, cat] as const);
    const page = await phone();
    await createRoom(page, 'Anna', 'local');
    await addSeat(page, 'Ben');
    await startGame(page);

    // Anna hält „Chance“ gedrückt: Fortschritt läuft, kein Bestätigen nötig
    await roll(page, [1, 2, 3, 4, 6]);
    const cell = page.locator('#sheet [data-pick="chance"]');
    await cell.scrollIntoViewIfNeeded();
    const box = (await cell.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(1500);
    assert.equal(await cell.evaluate((el) => el.classList.contains('holding')), true, 'Fortschritt wird angezeigt');
    assert.equal(await scoreOf(page, 0, 'chance'), null, 'nach 1,5 s noch nicht eingetragen');
    await page.locator('#turn-banner', { hasText: 'Ben ist dran' }).waitFor({ timeout: 5000 });
    await page.mouse.up();
    assert.equal(await scoreOf(page, 0, 'chance'), 16);
    assert.equal(await page.isVisible('#confirm-bar'), false, 'keine Bestätigung nötig');

    // Ben tippt nur kurz: Feld ist ausgewählt und wartet auf Bestätigung
    await roll(page, [1, 2, 3, 4, 6]);
    await page.click('#sheet [data-pick="chance"]', { delay: 300 });
    await page.locator('#confirm-bar').waitFor();
    assert.equal(await scoreOf(page, 1, 'chance'), null);

    // Loslassen vor Ablauf bricht ab
    await page.click('#confirm-cancel');
    const box2 = (await cell.boundingBox())!;
    await page.mouse.move(box2.x + box2.width / 2, box2.y + box2.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(1000);
    await page.mouse.up();
    await page.waitForTimeout(2500);
    assert.equal(await scoreOf(page, 1, 'chance'), null, 'abgebrochen');
    assert.deepEqual(page.errors, []);
  });

  test('Würfelverlauf: eingeklappt, auf Wunsch alle Würfe mit Ergebnis', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'local');
    await addSeat(page, 'Ben');
    await startGame(page);
    assert.equal(await page.isVisible('#history-list'), false, 'standardmäßig eingeklappt');
    await roll(page, [6, 6, 1, 2, 3]);
    await page.click('#dice [data-die="0"]');
    await page.locator('#dice [data-die="0"].held').waitFor();
    await page.click('#dice [data-die="1"]');
    await page.locator('#dice [data-die="1"].held').waitFor();
    await roll(page, [6, 2, 2]);
    await page.click('#sheet [data-pick="fullHouse"]');
    await page.click('#confirm-ok');
    await page.locator('#turn-banner', { hasText: 'Ben ist dran' }).waitFor();
    await roll(page, [1, 1, 1, 1, 5]);

    await page.click('#history summary');
    const turns = page.locator('#history-list .hist-turn');
    await turns.first().waitFor();
    assert.equal(await turns.count(), 2);
    // Neuester Zug oben: Ben, läuft noch
    assert.match(await turns.nth(0).textContent() ?? '', /Ben.*Runde 1.*läuft/s);
    assert.match(await turns.nth(1).textContent() ?? '', /Anna.*Full House\s*25/s);
    assert.equal(await turns.nth(1).locator('.hist-roll').count(), 2);
    assert.equal(await turns.nth(1).locator('.hist-roll').nth(1).locator('.hist-die.kept').count(), 2, 'gehaltene Würfel markiert');
    assert.match(await page.textContent('#history-count') ?? '', /\(2\)/);
    // Bleibt offen und aktualisiert sich
    await page.click('#sheet [data-pick="einser"]');
    await page.click('#confirm-ok');
    await page.locator('#history-list .hist-turn', { hasText: /Ben.*Einser\s*4/s }).waitFor();
    assert.deepEqual(page.errors, []);
  });

  test('Hilfe öffnet oben und lässt sich jederzeit schließen', async () => {
    const page = await phone(devices['iPhone SE']);
    await createRoom(page, 'Anna', 'local');
    await startGame(page);
    await page.click('#open-rules');
    const dialog = page.locator('#rules-dialog');
    await dialog.waitFor();
    assert.equal(await dialog.evaluate((el) => el.scrollTop), 0, 'beginnt oben');
    // Ganz nach unten scrollen – Schließen bleibt sichtbar
    await dialog.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    assert.ok(await dialog.evaluate((el) => el.scrollTop) > 100, 'Hilfe ist lang genug zum Scrollen');
    const close = page.locator('#rules-dialog .dialog-head .icon-btn');
    const box = await close.boundingBox();
    const dialogBox = await dialog.boundingBox();
    assert.ok(box && dialogBox && box.y >= dialogBox.y && box.y < dialogBox.y + 80, 'Schließen-Knopf bleibt oben');
    await close.click();
    await dialog.waitFor({ state: 'hidden' });
    // Erneut öffnen → wieder oben
    await page.click('#open-rules');
    await dialog.waitFor();
    assert.equal(await dialog.evaluate((el) => el.scrollTop), 0);
  });

  test('ohne Verbindung: Tisch zeigt „Verbinde …“, Bogen bleibt sichtbar', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'local');
    await startGame(page);
    assert.equal(await page.isVisible('.sync-veil'), false);
    await page.evaluate(() => document.body.classList.add('syncing'));
    assert.equal(await page.isVisible('.sync-veil'), true);
    const covered = await page.evaluate(() => {
      const r = document.getElementById('roll')!.getBoundingClientRect();
      return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('.sync-veil') !== null;
    });
    assert.ok(covered, 'Würfeln-Knopf ist abgedeckt');
    assert.equal(await page.isVisible('#sheet'), true);
  });

  test('Home-Bildschirm: App-Manifest und iOS-Angaben', async () => {
    const page = await phone();
    await page.goto(url());
    const manifestUrl = await page.getAttribute('link[rel="manifest"]', 'href');
    const res = await page.request.get(url() + manifestUrl);
    assert.match(res.headers()['content-type'] ?? '', /manifest\+json|json/);
    const manifest = await res.json();
    assert.equal(manifest.display, 'standalone');
    for (const icon of manifest.icons) assert.equal((await page.request.get(url() + icon.src)).status(), 200, icon.src);
    assert.equal(await page.getAttribute('meta[name="apple-mobile-web-app-capable"]', 'content'), 'yes');
    const touchIcon = await page.getAttribute('link[rel="apple-touch-icon"]', 'href');
    assert.equal((await page.request.get(url() + touchIcon)).status(), 200);
  });

  test('Fünferpasch: Feier mit hüpfenden Würfeln, Schriftzug und Konfetti', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'local');
    await startGame(page);
    await roll(page, [3, 3, 3, 3, 3]);
    await page.locator('#felt .jackpot').waitFor();
    assert.equal(await page.isVisible('#dice.cheer'), true, 'Würfel hüpfen');
    assert.ok(await page.locator('.confetti i').count() >= 40, 'Konfetti');
    assert.match(await page.textContent('#toast') ?? '', /Fünferpasch für Anna/);
    // räumt sich selbst wieder auf, Spiel bleibt bedienbar
    await page.locator('.confetti').waitFor({ state: 'detached', timeout: 5000 });
    await page.locator('#felt .jackpot').waitFor({ state: 'detached' });
    await page.click('#sheet [data-pick="fuenferpasch"]');
    await page.click('#confirm-ok');
    await page.locator('#sheet td.val', { hasText: '50' }).waitFor();
    assert.deepEqual(page.errors, []);
  });

  test('Fünferpasch bei „Bewegung reduzieren“: nur der Hinweis', async () => {
    const page = await phone({ ...devices['iPhone 13'], reducedMotion: 'reduce' });
    await createRoom(page, 'Anna', 'local');
    await startGame(page);
    await roll(page, [2, 2, 2, 2, 2]);
    await page.locator('#toast', { hasText: 'Fünferpasch für Anna' }).waitFor();
    assert.equal(await page.locator('.confetti, #felt .jackpot').count(), 0);
  });

  test('Querformat (iPhone 17 Pro, mit Safari-Leisten): Tisch links, Bogen rechts, Würfeln immer sichtbar', async () => {
    const page = await phone({ ...devices['iPhone 17 Pro landscape'], viewport: { width: 756, height: 300 } });
    await createRoom(page, 'Anna', 'local');
    for (const name of ['Ben', 'Carla']) await addSeat(page, name);
    await startGame(page);
    await roll(page, [4, 4, 1, 2, 6]);
    const visible = (sel: string) => page.$eval(sel, (el) => {
      const r = el.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth;
    });
    assert.ok(await visible('#roll'), 'Würfeln-Knopf ohne Scrollen sichtbar');
    for (let i = 0; i < 5; i++) assert.ok(await visible(`#dice [data-die="${i}"]`), `Würfel ${i + 1} sichtbar`);
    const felt = (await page.locator('#felt').boundingBox())!;
    const sheet = (await page.locator('#sheet').boundingBox())!;
    assert.ok(sheet.x >= felt.x + felt.width - 1, 'Bogen steht rechts neben dem Tisch');
    // Beim Scrollen durch den Bogen bleibt der Tisch stehen
    await page.locator('#sheet [data-pick="chance"]').scrollIntoViewIfNeeded();
    assert.ok(await page.evaluate(() => window.scrollY) > 100);
    assert.ok(await visible('#roll'), 'Würfeln-Knopf bleibt beim Scrollen sichtbar');
    await page.click('#sheet [data-pick="chance"]');
    await page.click('#confirm-ok');
    await page.locator('#turn-banner', { hasText: 'Ben ist dran' }).waitFor();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(overflow <= 0, `seitlicher Überlauf ${overflow}px`);
    assert.deepEqual(page.errors, []);
  });

  test('Siegerehrung: Krone für den Gewinner, Regenwolke für die anderen, Punkte zählen hoch', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'local');
    await addSeat(page, 'Ben');
    await startGame(page);
    // Anna würfelt immer Sechsen, Ben immer Einsen → Anna gewinnt. Die ersten 24 Züge laufen direkt auf dem Server.
    const sixesOrOnes = (turn: number) => Array(5).fill(turn % 2 === 0 ? 6 : 1);
    await fastForward(page, 24, sixesOrOnes);
    await page.waitForFunction(() => (window as unknown as { Sammlung: { room: { game: { turn: { round: number } } } } }).Sammlung.room.game.turn.round === 13);
    for (let turn = 24; turn < 26; turn++) {
      if (turn === 25) {
        // Ab dem letzten Zug aufzeichnen, welche Ebenen in die oberste Ebene kommen
        // (Konfetti lebt nur kurz; auf langsamen Geräten wäre es beim Nachsehen schon weg)
        await page.evaluate(() => {
          const w = window as unknown as { pops: string[] };
          w.pops = [];
          const show = HTMLElement.prototype.showPopover;
          HTMLElement.prototype.showPopover = function (this: HTMLElement) {
            show.call(this);
            w.pops.push(`${this.className}:${this.matches(':popover-open')}:${!!document.querySelector('#finish-dialog[open]')}`);
          };
        });
      }
      await roll(page, sixesOrOnes(turn));
      await page.click('#sheet [data-pick]:not([disabled]) >> nth=0');
      await page.click('#confirm-ok');
      await page.locator('#confirm-bar').waitFor({ state: 'hidden' });
    }
    await page.locator('#finish-dialog[open]').waitFor();
    assert.match(await page.textContent('#winner-line') ?? '', /Anna gewinnt/);
    assert.equal(await page.locator('#podium li.winner .crown').count(), 1);
    assert.match(await page.textContent('#podium li.winner') ?? '', /Anna/);
    assert.equal(await page.locator('#podium li.loser .rain').count(), 1);
    assert.match(await page.textContent('#podium li.loser') ?? '', /Ben/);
    // Konfetti liegt über dem Dialog (oberste Ebene); ggf. zusätzlich noch das vom letzten Fünferpasch
    await page.waitForFunction(() => (window as unknown as { pops: string[] }).pops.includes('confetti:true:true'));
    // Punkte zählen hoch und enden beim richtigen Stand
    const totals = await page.evaluate(() => (window as unknown as { Sammlung: { room: { game: { ranking: { total: number }[] } } } }).Sammlung.room.game.ranking.map((r) => String(r.total)));
    await page.waitForFunction((expected) => [...document.querySelectorAll('#podium b')].map((b) => b.textContent).join() === expected.join(), totals);
    // Kein Fokusrahmen auf einem Knopf
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'finish-dialog');
    await page.waitForFunction(() => !document.querySelector('.confetti'), null, { timeout: 5000 });
    assert.deepEqual(page.errors, []);
  });

  test('Raumcode auf der Startseite eingeben', async () => {
    const host = await phone();
    await createRoom(host, 'Hanna');
    const code = await host.textContent('#invite-code-big');
    const guest = await phone(devices['Pixel 7']);
    await guest.goto(url());
    await guest.fill('#code', code!.toLowerCase());
    await guest.press('#code', 'Enter');
    await guest.fill('#name-input', 'Gustav');
    await guest.press('#name-input', 'Enter');
    await host.locator('#seat-list .seat', { hasText: 'Gustav' }).waitFor();
  });

  test('an einem Gerät: würfeln, halten, Tipp wählen, bestätigen, Bogen und Bonus', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'local');
    await startGame(page);
    assert.match(await page.textContent('#turn-banner') ?? '', /Anna ist dran/);
    assert.equal(await page.isDisabled('#dice .die >> nth=0'), true, 'vor dem Wurf nicht haltbar');

    // 1. Wurf: Würfel zeigen genau die Augen vom Server
    await roll(page, [6, 6, 1, 2, 3]);
    assert.deepEqual(await pipCounts(page), [6, 6, 1, 2, 3]);
    assert.match(await page.textContent('#rolls-left') ?? '', /2 Würfe/);

    // Halten per Antippen
    await page.click('#dice [data-die="0"]');
    await page.locator('#dice [data-die="0"].held').waitFor();
    await page.click('#dice [data-die="1"]');
    await page.locator('#dice [data-die="1"].held').waitFor();

    // 2. Wurf: gehaltene Würfel bleiben
    await roll(page, [6, 6, 6]);
    assert.deepEqual(await pipCounts(page), [6, 6, 6, 6, 6]);
    assert.match(await page.textContent('#rolls-left') ?? '', /1 Wurf/);

    // Mögliche Punkte im Bogen und Tipp (★) in der Schnellwahl
    assert.equal(await page.textContent('#sheet [data-pick="fuenferpasch"]'), '50');
    assert.equal(await page.textContent('#sheet [data-pick="sechser"]'), '30');
    assert.equal(await page.textContent('#sheet [data-pick="fullHouse"]'), '0');
    const tip = page.locator('#option-chips .opt.tip');
    assert.match(await tip.textContent() ?? '', /Fünferpasch\s*50/);

    // Auswahl → Bestätigungsleiste → eintragen
    await tip.click();
    assert.match(await page.textContent('#confirm-text') ?? '', /50 Punkte bei Fünferpasch/);
    await page.click('#confirm-cancel');
    assert.equal(await page.isHidden('#confirm-bar'), true, 'Abbrechen schließt die Leiste');
    await page.click('#sheet [data-pick="sechser"]');
    await page.click('#confirm-ok');
    await page.locator('#sheet td.val', { hasText: '30' }).waitFor();
    assert.match(await page.textContent('#toast') ?? '', /Anna: 30 bei Sechser/);

    // Bonus-Fortschritt: 30 von 63 → noch 33, 12 über dem Soll
    assert.match(await page.textContent('.bonus-row') ?? '', /noch\s*33/);
    assert.equal(await page.textContent('.pace'), '+12');
    assert.match(await page.textContent('#turn-banner') ?? '', /Runde 2 von 13/);

    // Streichen: 0 Punkte werden als Streichen bestätigt und mit „–“ eingetragen
    await roll(page, [1, 2, 3, 5, 6]);
    await page.click('#sheet [data-pick="fuenferpasch"]');
    assert.match(await page.textContent('#confirm-text') ?? '', /Fünferpasch streichen/);
    assert.equal(await page.textContent('#confirm-ok'), 'Streichen');
    await page.click('#confirm-ok');
    await page.locator('#sheet td.val.zero').waitFor();
    assert.deepEqual(page.errors, []);
  });

  test('Erklärung per Tipp auf den Feldnamen und Regeln-Dialog', async () => {
    const page = await phone();
    await createRoom(page, 'Lisa', 'local');
    await startGame(page);
    await page.click('#sheet th[data-help="fullHouse"]');
    assert.match(await page.textContent('#toast') ?? '', /Full House: Drei gleiche und zwei gleiche/);
    await page.click('#sheet th[data-help="bonus"]');
    assert.match(await page.textContent('#toast') ?? '', /63 Punkte/);
    await page.click('#open-rules');
    assert.equal(await page.isVisible('#rules-dialog'), true);
    assert.equal(await page.locator('#rules-dialog-body .rules-table dt').count(), 13);
  });

  test('zwei Geräte über den Link: live mitsehen, nur wer dran ist, darf würfeln', async () => {
    const anna = await phone();
    await createRoom(anna, 'Anna');
    await addSeat(anna, 'Oma');

    const ben = await phone(devices['Pixel 7']);
    await ben.goto(anna.url());
    await ben.locator('#invite-panel:not([hidden])').waitFor();
    assert.match(new URL(anna.url()).pathname, /^\/wuerfel$/);
    await ben.fill('#invite-name', 'Ben');
    await ben.press('#invite-name', 'Enter');
    await ben.locator('#seat-list .seat', { hasText: 'Ben' }).waitFor();
    await anna.locator('#seat-list .seat', { hasText: 'Ben' }).waitFor();
    assert.match(await anna.textContent('#seat-list') ?? '', /Handy von Ben/);
    assert.equal(await anna.locator('#seat-list .seat').count(), 3);

    // Nur die Spielleitung (Anna) startet
    assert.equal(await ben.isVisible('#start'), false);
    assert.match(await ben.textContent('#lobby-hint') ?? '', /Anna leitet das Spiel/);
    await anna.click('#start');
    await anna.locator('#play:not([hidden]) #felt').waitFor();
    await ben.locator('#play:not([hidden]) #felt').waitFor();
    await ben.locator('#roll[disabled]').waitFor(); // Ben ist nicht dran
    assert.match(await ben.textContent('#table-hint') ?? '', /Anna ist am Zug/);

    await roll(anna, [2, 2, 3, 3, 3]);
    await ben.waitForFunction(() => document.querySelectorAll('#dice .pip').length === 13);
    assert.deepEqual(await pipCounts(ben), [2, 2, 3, 3, 3]);
    assert.equal(await ben.locator('#sheet [data-pick]:not([disabled])').count(), 0, 'Ben kann nichts eintragen');

    await scoreVia(anna, 'fullHouse');
    await ben.locator('#toast', { hasText: 'Anna: 25 bei Full House' }).waitFor();
    // Oma sitzt an Annas Handy → Anna darf weiter, mit Hinweis zum Weitergeben
    await anna.locator('#turn-banner', { hasText: 'Oma ist dran' }).waitFor();
    assert.match(await anna.textContent('#turn-banner') ?? '', /Oma ist dran.*Handy weitergeben/s);
    await anna.locator('#roll:not([disabled])').waitFor();
    await roll(anna, [1, 1, 1, 1, 2]);
    await scoreVia(anna, 'einser');

    // Jetzt Ben
    await ben.waitForFunction(() => !(document.getElementById('roll') as HTMLButtonElement).disabled);
    await anna.locator('#roll[disabled]').waitFor();
    assert.match(await anna.textContent('#players-strip') ?? '', /Anna\s*25.*Oma\s*4.*Ben\s*0/s);
    assert.deepEqual([...anna.errors, ...ben.errors], []);
  });

  test('Spielleitung entfernt ein Handy aus dem Raum', async () => {
    const anna = await phone();
    await createRoom(anna, 'Anna');
    const ben = await phone(devices['Pixel 7']);
    await ben.goto(anna.url());
    await ben.fill('#invite-name', 'Ben');
    await ben.press('#invite-name', 'Enter');
    await anna.locator('#seat-list .seat', { hasText: 'Ben' }).waitFor();
    assert.match(await anna.textContent('#seat-list') ?? '', /leitet/);
    // Ben kann Anna weder umbenennen noch entfernen
    assert.equal(await ben.locator('#seat-list .seat', { hasText: 'Anna' }).locator('button').count(), 0);
    anna.once('dialog', (d) => d.accept());
    await anna.click('#seat-list [data-kick]');
    await anna.locator('#seat-list .seat', { hasText: 'Ben' }).waitFor({ state: 'detached' });
    await ben.locator('.toast', { hasText: 'aus dem Raum entfernt' }).waitFor();
    await ben.locator('#lobby').waitFor({ state: 'hidden' });
    assert.deepEqual([...anna.errors, ...ben.errors], []);
  });

  test('Neu laden mitten im Zug: Zustand bleibt erhalten', async () => {
    const page = await phone();
    await createRoom(page, 'Rita', 'local');
    await startGame(page);
    await roll(page, [4, 4, 4, 1, 2]);
    await page.click('#dice [data-die="2"]');
    await page.locator('#dice [data-die="2"].held').waitFor();
    await page.reload();
    await page.locator('#play:not([hidden]) #felt').waitFor();
    await page.locator('#dice [data-die="2"].held').waitFor();
    assert.deepEqual(await pipCounts(page), [4, 4, 4, 1, 2]);
    assert.match(await page.textContent('#rolls-left') ?? '', /2 Würfe/);
  });

  test('komplette Partie bis zur Siegerehrung, dann nochmal spielen', async () => {
    const page = await phone();
    await createRoom(page, 'Max', 'local');
    await startGame(page);
    await roll(page, [5, 5, 5, 5, 5]);
    await page.click('#sheet [data-pick] >> nth=0');
    await page.click('#confirm-ok');
    await page.locator('#turn-banner', { hasText: 'Runde 2 von 13' }).waitFor();
    // Runden 2–12 direkt auf dem Server, die letzte wieder über die Oberfläche
    await fastForward(page, 11, () => [5, 5, 5, 5, 5]);
    await page.locator('#turn-banner', { hasText: 'Runde 13 von 13' }).waitFor();
    await roll(page, [5, 5, 5, 5, 5]);
    await page.click('#sheet [data-pick] >> nth=0');
    await page.click('#confirm-ok');
    await page.locator('#finish-dialog[open]').waitFor();
    assert.match(await page.textContent('#podium') ?? '', /Max/);
    await page.click('#view-result');
    assert.match(await page.textContent('#turn-banner') ?? '', /Max gewinnt/);
    await page.click('#roll'); // „Nochmal spielen“
    await page.locator('#lobby:not([hidden])').waitFor();
    assert.equal(await page.locator('#seat-list .seat').count(), 1);
    assert.deepEqual(page.errors, []);
  });

  test('kleines Handy mit 6 Personen: nichts läuft seitlich über', async () => {
    const page = await phone({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true });
    await createRoom(page, 'Maximilian', 'local');
    for (const name of ['Ben', 'Charlotte', 'Dieter', 'Eva', 'Friedrich']) await addSeat(page, name);
    assert.equal(await page.isHidden('#add-seat'), true, 'bei 6 Personen ist Schluss');
    await startGame(page);
    await roll(page, [3, 3, 3, 1, 2]);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 0, `seitlicher Überlauf von ${overflow}px`);
    assert.equal(await page.locator('#sheet thead th').count(), 7);
  });

  test('Namen werden nicht als HTML ausgeführt', async () => {
    const page = await phone();
    await createRoom(page, '<img src=x>');
    assert.equal(await page.locator('#seat-list img').count(), 0);
    await startGame(page);
    assert.equal(await page.locator('#turn-banner img, #sheet img, #players-strip img').count(), 0);
    assert.match(await page.textContent('#turn-banner') ?? '', /<img src=x> ist dran/);
  });
});
