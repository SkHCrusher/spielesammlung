// Browser-Tests der Oberfläche: Spielabläufe – Beitreten, ganze Züge und Partien, mehrere Geräte.
// Start: npm run test:e2e   (braucht einen installierten Browser: npx playwright install chromium)

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { devices, type Page } from 'playwright';
import { addSeat, createRoom, env, fastForward, joinRoom, phone as newPhone, pipCounts, roll, startGame } from './setup.js';

const phone = (options: Parameters<typeof newPhone>[0] = devices['iPhone 13']) => newPhone(options);
const url = () => env.url;

async function scoreVia(page: Page, category: string) {
  await page.click(`#sheet [data-pick="${category}"]`);
  await page.click('#confirm-ok');
  await page.locator('#confirm-bar').waitFor({ state: 'hidden' });
}

describe('Würfelglück: Spielabläufe', () => {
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

  test('Lobby: „leitet“ und „offline“ stehen als eigene Schildchen neben dem Gerät – der Gerätename bleibt grau', async () => {
    const anna = await phone();
    await createRoom(anna, 'Anna');
    const ben = await phone(devices['Pixel 7']);
    await joinRoom(ben, anna, 'Ben');
    const seat = ben.locator('#seat-list .seat', { hasText: 'Anna' });
    assert.equal(await seat.locator('.host-tag').textContent(), 'leitet');
    assert.equal(await seat.locator('.off-tag').count(), 0);
    // Anna verliert die Verbindung
    await anna.goto('about:blank');
    await seat.locator('.off-tag').waitFor();
    assert.match(await seat.locator('.seat-device').textContent() ?? '', /^Handy von Anna leitet offline$/);
    const color = (selector: string) => ben.locator(selector).first().evaluate((el) => getComputedStyle(el).color);
    const own = await ben.locator('#seat-list .seat', { hasText: 'Ben' }).locator('.seat-device').evaluate((el) => getComputedStyle(el).color);
    assert.equal(await seat.locator('.seat-device').evaluate((el) => getComputedStyle(el).color), own, 'der Gerätename wird nicht rot');
    assert.notEqual(await color('#seat-list .off-tag'), await color('#seat-list .host-tag'));
    if (process.env.SHOT) await ben.locator('#seat-list').screenshot({ path: process.env.SHOT });
    assert.deepEqual(ben.errors, []);
  });

  test('Spielleitung entfernt ein Handy aus dem Raum', async () => {
    const anna = await phone();
    await createRoom(anna, 'Anna');
    const ben = await phone(devices['Pixel 7']);
    await joinRoom(ben, anna, 'Ben');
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

  test('Platz in der Lobby umbenennen', async () => {
    const page = await phone();
    await createRoom(page, 'Anna');
    await page.click('#seat-list [data-rename]');
    assert.equal(await page.inputValue('#rename-input'), 'Anna', 'der bisherige Name steht schon da');
    await page.fill('#rename-input', 'Annika');
    await page.press('#rename-input', 'Enter');
    await page.locator('#seat-list .seat', { hasText: 'Annika' }).waitFor();
    assert.deepEqual(page.errors, []);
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
