// Browser-Tests für den „Münzschieber“: Regal, Zielen und Einwerfen, Wiedergabe, Gewinn, Spielende,
// Computer-Zug, online zu zweit und Layout auf kleinen Handys (hoch und quer).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { devices, type Page } from 'playwright';
import type { MuenzschieberGame } from '../../src/games/muenzschieber/game.js';
import { COIN_R, EDGE, PERIOD, PUSHER_BACK, PUSHER_STROKE, pusherAt, sweepAt } from '../../src/games/muenzschieber/physics.js';
import { addSeat, createRoom, env, phone as newPhone, saves, serverRoom, startGame } from './setup.js';

const phone = (options: Parameters<typeof newPhone>[0] = devices['iPhone 13']) => newPhone(options);

async function machine(page: Page) {
  return (await serverRoom(page)).game as MuenzschieberGame;
}

/** Gerade Kette bei x: nur eine eingeworfene Münze schiebt sie an, dann fällt vorne eine herunter. */
function chain(x: number, goldFront = false) {
  const coins = [];
  for (let y = EDGE - 0.03; y - COIN_R > PUSHER_BACK + PUSHER_STROKE + 0.02; y -= 2 * COIN_R) coins.unshift({ x, y, gold: false });
  if (goldFront) coins[coins.length - 1].gold = true;
  return coins;
}

/** Wartet, bis die Wiedergabe vorbei ist und der Knopf wieder geht (oder ein anderer dran ist). */
async function settled(page: Page) {
  await page.waitForFunction(() => {
    const module = (window as unknown as { Sammlung: { room: { type: string } } }).Sammlung;
    return module.room && !document.querySelector('.ms-drop[disabled]');
  });
}

/** Tippt bei diesem Anteil der Breite auf den Automaten – dort landet die nächste Münze. */
async function aim(page: Page, x: number) {
  const box = (await page.locator('#ms-canvas').boundingBox())!;
  await page.mouse.click(box.x + box.width * x, box.y + box.height * 0.5);
}

const coinsOf = async (page: Page, name: string) =>
  Number(await page.locator('.ms-player', { hasText: name }).locator('.ms-pcoins b').textContent());

describe('Münzschieber im Browser', () => {
  test('Regal → Spielseite → alleine spielen: Automat, Spieler und Einwerfen', async () => {
    const page = await phone();
    await page.goto(env.url);
    await page.click('#shelf .box[data-game="muenzschieber"]');
    await page.locator('#game-page:not([hidden])').waitFor();
    assert.match(await page.textContent('#game-title') ?? '', /Münzschieber/);
    assert.match(await page.textContent('#modes [data-mode="alone"]') ?? '', /Alleine spielen/);
    assert.match(await page.textContent('#modes [data-mode="solo"]') ?? '', /Gegen den Computer/);
    await page.click('#modes [data-mode="alone"]');
    await page.fill('#name-input', 'Anna');
    await page.press('#name-input', 'Enter');
    await page.locator('#lobby:not([hidden])').waitFor();
    assert.equal(await page.textContent('#lobby-title'), 'Alleine spielen');
    assert.equal(await page.locator('#seat-list .seat').count(), 1, 'allein – ohne Computer');
    assert.equal(await page.locator('#add-bot').isVisible(), false, 'allein heißt allein');
    assert.equal(await page.locator('#lobby-settings [data-setting="rounds"]').count(), 0, 'Endlos-Modus: keine Rundenzahl');
    await startGame(page);
    await page.locator('[data-drop]').waitFor();
    assert.ok(await page.locator('#ms-canvas').isVisible());
    assert.equal(await coinsOf(page, 'Anna'), 20);
    // Alleine ist Endlos-Modus: keine Dreier-Züge, keine Runden
    assert.equal(await page.locator('.ms-pips').count(), 0);
    assert.match(await page.textContent('#ms-foot') ?? '', /Endlos · 0 gewonnen · Gold zählt 5/);
    assert.deepEqual(page.errors, []);
  });

  test('Einwurf schlägt fehl: Hinweis, und der Knopf ist wieder frei – der Zug hängt nicht', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'alone', 'muenzschieber');
    await startGame(page);
    await page.locator('[data-drop]:not([disabled])').waitFor();
    // Der Server lehnt genau einen Einwurf ab (wie bei einer verlorenen oder gebremsten Nachricht)
    const game = (await serverRoom(page)).game as MuenzschieberGame;
    const move = game.move.bind(game);
    game.move = () => {
      game.move = move;
      return 'Das hat nicht geklappt.';
    };
    await page.click('[data-drop]');
    await page.locator('.toast', { hasText: 'Das hat nicht geklappt.' }).waitFor();
    await page.locator('[data-drop]:not([disabled])').waitFor();
    await page.click('[data-drop]');
    await page.waitForFunction(() => document.querySelector('[data-drop]')?.hasAttribute('disabled'));
    assert.ok(game.view(new Set()).lastDrop, 'der zweite Einwurf ist angekommen');
    assert.deepEqual(page.errors, []);
  });

  test('langsame Verbindung: die Münze liegt sofort da, der Einwurf wird still wiederholt und fällt nur einmal', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'alone', 'muenzschieber');
    await startGame(page);
    await page.locator('[data-drop]:not([disabled])').waitFor();
    const game = (await serverRoom(page)).game as MuenzschieberGame;
    game.forceGold(false, false);
    game.forceEmoji(null, null);
    // Die erste Anfrage geht unterwegs verloren; erst der zweite Versuch (nach 1,5 s) kommt an – ein Funkloch
    await page.evaluate(() => {
      const app = (window as unknown as { Sammlung: { move(type: string, payload: object, options: object): Promise<boolean | null> } }).Sammlung;
      const move = app.move.bind(app);
      let lost = false;
      app.move = async (type, payload, options) => {
        if (lost) return move(type, payload, options);
        lost = true;
        await new Promise((r) => setTimeout(r, 1500));
        return null;
      };
    });
    await page.click('[data-drop]');
    await page.locator('[data-drop][disabled]', { hasText: 'Verbindung hakt' }).waitFor();
    await settled(page);
    assert.equal(await page.locator('.toast.error').count(), 0, 'kein Fehlerhinweis');
    assert.equal(game.view(new Set()).lastDrop!.seq, 1, 'genau ein Einwurf');
    assert.equal(await page.locator('[data-drop]').textContent(), 'Einwerfen');
    assert.deepEqual(page.errors, []);
  });

  test('keine Antwort vom Server: nach mehreren Versuchen ein Hinweis, der Knopf ist wieder frei', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'alone', 'muenzschieber');
    await startGame(page);
    await page.locator('[data-drop]:not([disabled])').waitFor();
    await page.evaluate(() => {
      const app = (window as unknown as { Sammlung: { move(): Promise<null> } }).Sammlung;
      app.move = async () => { await new Promise((r) => setTimeout(r, 150)); return null; };
    });
    await page.click('[data-drop]');
    await page.locator('.toast', { hasText: 'nicht eingeworfen' }).waitFor();
    await page.locator('[data-drop]:not([disabled])').waitFor();
    assert.deepEqual(page.errors, []);
  });

  test('Einwurf „Pendelt“: in der Lobby wählbar (auch alleine), die Stelle wandert, es zählt der Moment', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'alone', 'muenzschieber');
    // Alleine gibt es keine Runden – aber die Art des Einwurfs lässt sich einstellen
    assert.equal(await page.locator('#lobby-settings [data-setting="rounds"]').count(), 0);
    assert.equal(await page.locator('#lobby-settings [data-setting="aim"].on').textContent(), 'Selbst zielen');
    await page.click('#lobby-settings [data-setting="aim"][data-value="1"]');
    await page.locator('#lobby-settings [data-setting="aim"][data-value="1"].on').waitFor();
    await startGame(page);
    await page.locator('[data-drop]:not([disabled])').waitFor();
    assert.equal(await page.locator('.ms-nudge:visible').count(), 0, 'keine Pfeile zum Zielen');
    const game = (await serverRoom(page)).game as MuenzschieberGame;
    game.forceGold(false);
    game.forceEmoji(null);
    // Tippen auf den Automaten ändert nichts; die Stelle hängt nur an der Zeit
    await aim(page, 0.9);
    const before = Date.now();
    await page.click('[data-drop]');
    await page.waitForFunction(() => document.querySelector('[data-drop]')?.hasAttribute('disabled'));
    const after = Date.now();
    const x = game.view(new Set()).lastDrop!.x;
    // irgendwo zwischen Klick und Ankunft lag der Moment – die Stelle passt zu dieser Spanne
    let near = false;
    for (let t = before - 300; t <= after + 50; t += 5) near ||= Math.abs(sweepAt(t) - x) < 0.02;
    assert.ok(near, `Einwurfstelle ${x.toFixed(3)} passt zum Moment des Klicks`);
    assert.deepEqual(page.errors, []);
  });

  test('Schnellfeuer: in der Lobby einschalten, dann fällt die nächste Münze, während die vorige noch rollt', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'alone', 'muenzschieber');
    assert.equal(await page.locator('#lobby-settings [data-setting="rapid"].on').textContent(), 'Aus');
    await page.click('#lobby-settings [data-setting="rapid"][data-value="1"]');
    await page.locator('#lobby-settings [data-setting="rapid"][data-value="1"].on').waitFor();
    await startGame(page);
    await page.locator('[data-drop]:not([disabled])').waitFor();
    const game = (await serverRoom(page)).game as MuenzschieberGame;
    game.forceGold(false, false, false, false);
    game.forceEmoji(null, null, null, null);
    await aim(page, 0.4);
    await page.click('[data-drop]');
    // kurz gesperrt, dann – noch während die Münze rollt – wieder frei
    await page.locator('#ms-layout[data-busy] [data-drop]:not([disabled])').waitFor();
    await aim(page, 0.6);
    await page.click('[data-drop]');
    await page.locator('#ms-layout[data-busy] [data-drop]:not([disabled])').waitFor();
    await page.click('[data-drop]');
    await page.waitForFunction(() => (window as unknown as { Sammlung: { room: { game: { lastDrop: { seq: number } } } } }).Sammlung.room.game.lastDrop?.seq === 3);
    const view = game.view(new Set());
    // (Ob der Server den Einwurf in die laufende Bewegung legt oder – auf einem langsamen Rechner – erst danach
    // ankommt, prüfen die Tests der Spiellogik; hier zählt: einwerfen ging während des Rollens, und es stimmt alles.)
    // Ausrollen lassen: Die Anzeige zeigt am Ende genau, was der Server gezählt hat
    await page.locator('#ms-layout:not([data-busy])').waitFor({ timeout: 20_000 });
    const seat = view.seats[0].id;
    assert.equal(await coinsOf(page, 'Anna'), game.view(new Set()).players[seat].coins);
    assert.equal(game.view(new Set()).players[seat].coins, 20 - 3 + game.view(new Set()).players[seat].won);
    assert.deepEqual(page.errors, []);
  });

  test('ohne Schnellfeuer bleibt der Knopf gesperrt, bis die Münze ausgerollt ist', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'alone', 'muenzschieber');
    await startGame(page);
    await page.locator('[data-drop]:not([disabled])').waitFor();
    await page.click('[data-drop]');
    // Solange Münzen rollen, ist der Knopf gesperrt (in einem Blick geprüft – eine kurze Bahn ist schnell ausgerollt)
    await page.locator('#ms-layout[data-busy] [data-drop][disabled]').waitFor();
    assert.equal(await page.locator('#ms-layout[data-busy] [data-drop]:not([disabled])').count(), 0);
    assert.deepEqual(page.errors, []);
  });

  test('der Schieber fährt ununterbrochen vor und zurück – auch wenn niemand einwirft', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'local', 'muenzschieber');
    await startGame(page);
    await page.locator('[data-drop]').waitFor();
    // Höhe des Balkens am linken Rand: Zeilen von oben, die messingfarben sind (rot > blau)
    const barHeight = () => page.evaluate(() => {
      const canvas = document.getElementById('ms-canvas') as HTMLCanvasElement;
      const x = Math.round(canvas.width * 0.03);
      const column = canvas.getContext('2d')!.getImageData(x, 0, 1, canvas.height).data;
      let rows = 0;
      while (rows < canvas.height && column[rows * 4] > column[rows * 4 + 2]) rows++;
      return rows / canvas.height;
    });
    // Messen, bis der Balken sichtbar gewandert ist – ein langsamer Browser (WebKit in der CI) zeichnet
    // zeitweise kaum neue Bilder, dann braucht es mehr als einen Hub, um die Bewegung zu sehen
    const stroke = PUSHER_STROKE / (EDGE + 0.12);
    const heights: number[] = [];
    const moved = () => Math.max(...heights) - Math.min(...heights) > stroke * 0.6;
    for (let i = 0; i < 60 && !(heights.length >= 4 && moved()); i++) {
      heights.push(await barHeight());
      await page.waitForTimeout(160);
    }
    assert.ok(Math.max(...heights) - Math.min(...heights) > stroke * 0.6, `Balken bewegt sich: ${heights.map((h) => h.toFixed(2)).join(' ')}`);
    // Server und Client laufen synchron: die Ansicht nennt die Stellung des Schiebers
    const clock = (await machine(page)).view(new Set()).clock;
    assert.ok(clock >= 0 && clock < 2.4);
    assert.deepEqual(page.errors, []);
  });

  test('zielen per Tippen, einwerfen: Wiedergabe, Münze fällt vorne, Gewinn wird gezählt', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'local', 'muenzschieber');
    await startGame(page);
    await page.locator('[data-drop]').waitFor();
    const game = await machine(page);
    game.setCoins(chain(0.3, true)); // vorne liegt Gold
    game.forceGold(false, false, false);
    // Tippen bei 30 % der Breite setzt die Einwurfstelle
    const box = (await page.locator('#ms-canvas').boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.5);
    await page.click('[data-drop]');
    assert.equal(await page.locator('[data-drop]').isDisabled(), true, 'während der Wiedergabe gesperrt');
    // Während der Wiedergabe zeigt der Zähler noch nicht den Gewinn
    assert.equal(await coinsOf(page, 'Anna'), 19);
    await page.locator('.ms-pop.gold').waitFor();
    await settled(page);
    const drop = game.view(new Set()).lastDrop!;
    assert.ok(Math.abs(drop.x - 0.3) < 0.02, `eingeworfen bei ${drop.x}`);
    assert.ok(drop.gain >= 5);
    assert.equal(await coinsOf(page, 'Anna'), 19 + drop.gain);
    assert.match(await page.textContent('#ms-foot') ?? '', /Endlos/, 'ein Platz: Endlos-Modus');
    // ◀ ▶ verschieben die Einwurfstelle in kleinen Schritten
    await page.click('[data-nudge="1"]');
    await page.click('[data-drop]');
    await settled(page);
    assert.ok(Math.abs(game.view(new Set()).lastDrop!.x - 0.35) < 0.02);
    assert.deepEqual(page.errors, []);
  });

  test('Computer wirft nach drei Würfen selbst ein, dann ist man wieder dran', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'solo', 'muenzschieber'); // gegen den Computer: einer sitzt schon da
    await page.locator('#seat-list .seat').nth(1).waitFor();
    await startGame(page);
    const game = await machine(page);
    game.forceGold(false, false, false, false, false, false);
    for (let i = 0; i < 3; i++) {
      await page.locator('[data-drop]:not([disabled])').waitFor();
      await page.click('[data-drop]');
    }
    await page.locator('.ms-wait', { hasText: 'Robbi wirft ein' }).waitFor();
    assert.equal(await page.locator('[data-drop]').count(), 0);
    await page.locator('[data-drop]:not([disabled])').waitFor({ timeout: 45_000 });
    assert.match(await page.textContent('#ms-foot') ?? '', /Runde 2 von 5/);
    assert.deepEqual(page.errors, []);
  });

  test('alleine, Münzen alle: kein Spielende – neue 20 Münzen holen und weiter', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'alone', 'muenzschieber');
    await startGame(page);
    await page.locator('[data-drop]').waitFor();
    const game = await machine(page);
    game.setCoins([]);
    game.setSupply(game.seats[0].id, 1);
    game.forceGold(false);
    await page.click('[data-drop]');
    await page.locator('[data-refill]').waitFor({ timeout: 20_000 });
    assert.equal(await page.locator('#finish-dialog[open]').count(), 0, 'kein Spielende');
    assert.equal(await coinsOf(page, 'Anna'), 0);
    await page.click('[data-refill]');
    await page.locator('[data-drop]:not([disabled])').waitFor();
    assert.equal(await coinsOf(page, 'Anna'), 20);
    assert.deepEqual(page.errors, []);
  });

  test('Bonus-Leiste alleine: füllt sich, Münzregen und Goldrausch werden angekündigt', async () => {
    const shot = process.env.SHOT;
    const page = await phone();
    await createRoom(page, 'Anna', 'alone', 'muenzschieber');
    await startGame(page);
    await page.locator('[data-drop]').waitFor();
    assert.match(await page.textContent('.ms-bonus') ?? '', /Bonus\s*noch 25/);
    const game = await machine(page);
    game.forceGold(false);
    game.forceEmoji(null);
    await page.click('[data-drop]');
    await page.locator('.ms-bonus', { hasText: 'noch 24' }).waitFor();
    await settled(page);
    game.forceBonus('rain');
    const before = game.view(new Set()).coins.length;
    await page.click('[data-drop]');
    await page.locator('.toast', { hasText: 'Münzregen' }).waitFor();
    const d = game.view(new Set()).lastDrop!;
    assert.equal(game.view(new Set()).coins.length + d.recording.falls.length, before + 7);
    await page.locator('.ms-bonus', { hasText: 'noch 25' }).waitFor();
    await settled(page);
    game.forceBonus('gold');
    await page.click('[data-drop]');
    await page.locator('.toast', { hasText: 'Goldrausch' }).waitFor();
    await page.locator('.ms-bonus-gold', { hasText: '5' }).waitFor();
    await settled(page);
    game.forceBonus('power');
    await page.click('[data-drop]');
    await page.locator('.toast', { hasText: 'Kraftschub' }).waitFor();
    if (shot) await page.screenshot({ path: `${shot}/ms-bonus.png` });
    await settled(page);
    assert.deepEqual(page.errors, []);
  });

  test('Münze mit Bildchen fällt vorne: Überraschung über dem Automaten, 💎 zählt 10', async () => {
    const shot = process.env.SHOT;
    const page = await phone();
    await createRoom(page, 'Anna', 'local', 'muenzschieber');
    await addSeat(page, 'Ben');
    await startGame(page);
    await page.locator('[data-drop]').waitFor();
    assert.equal(await page.locator('.ms-bonus').count(), 0, 'Bonus-Leiste nur alleine');
    const game = await machine(page);
    const frog = chain(0.5).map((c, i, all) => ({ ...c, emoji: i === all.length - 1 ? '🐸' : undefined }));
    const gem = chain(0.3).map((c, i, all) => ({ ...c, emoji: i === all.length - 1 ? '💎' : undefined }));
    game.setCoins([...frog, ...gem]);
    game.forceGold(false, false);
    game.forceEmoji(null, null);
    await aim(page, 0.5);
    await page.click('[data-drop]');
    await page.locator('.ms-scene.fx-hop[data-emoji="🐸"] .fx-ripple').first().waitFor();
    if (shot) await page.screenshot({ path: `${shot}/ms-frog.png` });
    await settled(page);
    if (shot) await page.screenshot({ path: `${shot}/ms-emoji.png` });
    assert.equal(await coinsOf(page, 'Anna'), 20);
    await aim(page, 0.3);
    await page.click('[data-drop]');
    await page.locator('.ms-scene[data-emoji="💎"] .fx-rays').waitFor();
    await page.locator('.ms-pop.gold', { hasText: '+10' }).waitFor();
    await settled(page);
    assert.equal(await coinsOf(page, 'Anna'), 29);
    assert.deepEqual(page.errors, []);
  });

  test('Spielende: Ergebnis erst, wenn die letzten Münzen gefallen sind', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'local', 'muenzschieber');
    await addSeat(page, 'Ben');
    await startGame(page);
    await page.locator('[data-drop]').waitFor();
    const game = await machine(page);
    const anna = game.seats[0].id;
    game.setSupply(game.seats[1].id, 0);
    game.setSupply(anna, 1);
    game.setCoins(chain(0.5));
    game.forceGold(false);
    // Letzte Münze; die Kette bringt eine zurück → noch nicht vorbei. Danach leerer Automat → Schluss.
    await page.click('[data-drop]');
    await settled(page);
    game.setCoins([]);
    game.setSupply(anna, 1);
    await page.click('[data-drop]');
    await page.locator('#ms-controls', { hasText: 'Letzte Münzen rollen' }).waitFor();
    assert.equal(await page.locator('#finish-dialog[open]').count(), 0, 'Ergebnis wartet die Wiedergabe ab');
    await page.locator('#finish-dialog[open]').waitFor();
    assert.match(await page.textContent('#podium') ?? '', /gewonnen/);
    assert.deepEqual(page.errors, []);
  });

  test('online: nur wer dran ist, wirft ein; die anderen sehen die Wiedergabe mit', async () => {
    const anna = await phone();
    await createRoom(anna, 'Anna', 'online', 'muenzschieber');
    const ben = await phone(devices['Pixel 7']);
    await ben.goto(anna.url());
    await ben.fill('#invite-name', 'Ben');
    await ben.press('#invite-name', 'Enter');
    await anna.locator('#seat-list .seat', { hasText: 'Ben' }).waitFor();
    await anna.click('#start');
    await anna.locator('[data-drop]').waitFor();
    await ben.locator('.ms-wait', { hasText: 'Anna wirft ein' }).waitFor();
    const game = await machine(anna);
    game.setCoins(chain(0.5));
    game.forceGold(false);
    await anna.click('[data-drop]');
    // Ben sieht die gefallene Münze und danach Annas neuen Stand
    await ben.locator('.ms-pop').first().waitFor();
    const gain = game.view(new Set()).lastDrop!.gain;
    await ben.waitForFunction((n) => document.querySelector('.ms-player .ms-pcoins b')?.textContent === String(n), 19 + gain);
    assert.equal(await ben.locator('[data-drop]').count(), 0);
    assert.equal(await ben.locator('[data-end]').count(), 0, 'nur die Spielleitung beendet');
    assert.deepEqual([...anna.errors, ...ben.errors], []);
  });

  test('online: alle Geräte zeigen im selben Moment dasselbe Bild', async () => {
    const anna = await phone();
    await createRoom(anna, 'Anna', 'online', 'muenzschieber');
    const ben = await phone(); // gleiches Gerät → gleiche Bildgröße, Bilder direkt vergleichbar
    await ben.goto(anna.url());
    await ben.fill('#invite-name', 'Ben');
    await ben.press('#invite-name', 'Enter');
    await anna.locator('#seat-list .seat', { hasText: 'Ben' }).waitFor();
    await anna.click('#start');
    await anna.locator('[data-drop]').waitFor();
    await ben.locator('.ms-wait', { hasText: 'Anna wirft ein' }).waitFor();
    // Stellung des Schiebers aus der Uhr des Geräts (so zeichnet der Client) und Prüfsumme der Münzfläche
    // unterhalb der Zielhilfe (die sieht nur, wer dran ist)
    const look = (page: Page) => page.evaluate(() => {
      // frisch zeichnen lassen: Seiten im Hintergrund zeichnen sonst seltener neu (Safari)
      // Serverzeit im selben Augenblick wie das Bild (die Auswertung danach dauert je nach Browser)
      const time = (window as unknown as { Sammlung: { serverNow(): number | null } }).Sammlung.serverNow() ?? 0;
      window.dispatchEvent(new Event('resize'));
      const canvas = document.getElementById('ms-canvas') as HTMLCanvasElement;
      const ctx = canvas.getContext('2d')!;
      const column = ctx.getImageData(Math.round(canvas.width * 0.03), 0, 1, canvas.height).data;
      let rows = 0;
      while (rows < canvas.height && column[rows * 4] > column[rows * 4 + 2]) rows++;
      const top = Math.round(canvas.height * 0.56);
      const field = ctx.getImageData(0, top, canvas.width, canvas.height - top).data;
      let sum = 0;
      for (let i = 0; i < field.length; i += 4) sum = (sum * 31 + field[i] + field[i + 1] * 3 + field[i + 2] * 7) % 2147483647;
      return { bar: rows / canvas.height, sum, size: canvas.width, time };
    });
    /** Weicht der gezeichnete Schieber von dem ab, was zur Serverzeit gehört? (Anteil der Bildhöhe) */
    const off = (shot: { bar: number; time: number }) => Math.abs(shot.bar - pusherAt((shot.time / 1000) % PERIOD) / (EDGE + 0.12));
    const both = () => Promise.all([look(anna), look(ben)]);
    // Beide Geräte kennen die Serverzeit auf wenige Millisekunden genau – daran hängen Schieber und Wiedergabe
    const drift = (page: Page) => page.evaluate(() => (window as unknown as { Sammlung: { serverNow(): number | null } }).Sammlung.serverNow()! - Date.now());
    await anna.waitForFunction(() => (window as unknown as { Sammlung: { serverNow(): number | null } }).Sammlung.serverNow() !== null);
    await ben.waitForFunction(() => (window as unknown as { Sammlung: { serverNow(): number | null } }).Sammlung.serverNow() !== null);
    await anna.waitForTimeout(1500); // Abgleich misst mehrmals
    const [da, db] = await Promise.all([drift(anna), drift(ben)]);
    assert.ok(Math.abs(da) < 60 && Math.abs(db) < 60, `Abstand zur Serverzeit: Anna ${da.toFixed(0)} ms, Ben ${db.toFixed(0)} ms`);
    // Schieber läuft auf beiden Geräten gleich (auch ohne Einwurf)
    for (let i = 0; i < 6; i++) {
      const [a, b] = await both();
      assert.equal(a.size, b.size);
      // jedes Gerät zeichnet den Schieber genau dort, wo er zur Serverzeit steht – also alle gleich
      assert.ok(off(a) < 0.02 && off(b) < 0.02, `Schieber weicht ab: Anna ${off(a).toFixed(3)}, Ben ${off(b).toFixed(3)}`);
      await anna.waitForTimeout(230);
    }
    const [a0, b0] = await both();
    assert.equal(a0.sum, b0.sum, 'gleiche Münzen vor dem Einwurf');
    const game = await machine(anna);
    game.forceGold(false, true);
    for (const at of [0.35, 0.7]) {
      const box = (await anna.locator('#ms-canvas').boundingBox())!;
      await anna.mouse.click(box.x + box.width * at, box.y + box.height * 0.5);
      await anna.click('[data-drop]');
      // Während der Wiedergabe darf eine Anzeige kurz hinterherlaufen (sie wartet auf die Antwort des Servers
      // bzw. beginnt bei verspäteter Ankunft einen Hub später, damit die Münze von vorne losrollt) – danach
      // holt sie auf und beide stehen wieder genau auf der Serverzeit.
      await settled(anna);
      await ben.waitForFunction((n) => document.querySelectorAll('.ms-pips i.used').length === n, at === 0.35 ? 1 : 2);
      for (const page of [anna, ben]) await page.locator('#ms-layout:not([data-busy])').waitFor();
      let [a1, b1] = await both();
      for (let i = 0; i < 40 && (off(a1) >= 0.02 || off(b1) >= 0.02); i++) {
        await anna.waitForTimeout(250);
        [a1, b1] = await both();
      }
      assert.ok(off(a1) < 0.02 && off(b1) < 0.02, `danach wieder gleichauf: Anna ${off(a1).toFixed(3)}, Ben ${off(b1).toFixed(3)}`);
      assert.equal(a1.sum, b1.sum, 'nach dem Einwurf liegt auf beiden Geräten alles gleich');
      assert.notEqual(a1.sum, a0.sum, 'und anders als vorher');
    }
    assert.deepEqual([...anna.errors, ...ben.errors], []);
  });

  test('„Verbinde …“ deckt den ganzen Automaten samt Bedienung ab', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'local', 'muenzschieber');
    await startGame(page);
    await page.locator('[data-drop]').waitFor();
    await page.evaluate(() => document.body.classList.add('syncing'));
    const hits = await page.evaluate(() => ['#ms-canvas', '#ms-controls'].map((sel) => {
      const box = document.querySelector(sel)!.getBoundingClientRect();
      return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.className;
    }));
    assert.deepEqual(hits, ['sync-veil', 'sync-veil']);
  });

  for (const name of ['iPhone SE', 'iPhone 17 Pro landscape'] as const) {
    test(`Layout ${name}: alles ohne Scrollen sichtbar, Knöpfe groß genug`, async () => {
      const page = await phone(devices[name]);
      await createRoom(page, 'Maximilian', 'local', 'muenzschieber');
      await startGame(page);
      await page.locator('[data-drop]').waitFor();
      const view = page.viewportSize()!;
      const overflow = await page.evaluate(() => [
        document.documentElement.scrollWidth - window.innerWidth,
        document.documentElement.scrollHeight - window.innerHeight,
      ]);
      assert.deepEqual(overflow.map((n) => Math.max(0, n)), [0, 0], 'kein Überlauf');
      for (const sel of ['#ms-canvas', '[data-drop]', '[data-nudge="-1"]', '[data-nudge="1"]']) {
        const box = (await page.locator(sel).boundingBox())!;
        assert.ok(box.y >= 0 && box.y + box.height <= view.height + 1, `${sel} sichtbar`);
        if (sel !== '#ms-canvas') assert.ok(box.height >= 44, `${sel} hoch genug`);
      }
      const canvas = (await page.locator('#ms-canvas').boundingBox())!;
      assert.ok(canvas.height > 200, `Automat ${Math.round(canvas.height)}px hoch`);
      assert.deepEqual(page.errors, []);
    });
  }
});

describe('Münzschieber: Spielstand', () => {
  test('alleine: Spiel verlassen, später weiterspielen oder neu anfangen', async () => {
    const page = await phone();
    await createRoom(page, 'Anna', 'alone', 'muenzschieber');
    await startGame(page);
    await page.locator('[data-drop]:not([disabled])').click();
    // Wiedergabe abwarten, dann steht der neue Münzstand fest
    await page.locator('[data-drop]:not([disabled])').waitFor({ timeout: 20_000 });
    const coins = await coinsOf(page, 'Anna');
    assert.notEqual(coins, 20);
    const onBoard = ((await serverRoom(page)).game as MuenzschieberGame).view(new Set()).coins.length;
    await saves.flush();

    page.once('dialog', (dialog) => void dialog.accept());
    await page.click('#leave');
    await page.goto(`${env.url}/muenzschieber`);
    await page.click('#modes [data-mode="alone"]');
    await page.locator('#save-dialog[open]').waitFor();
    assert.match(await page.textContent('#save-text') ?? '', new RegExp(`Dein Spielstand vom .+: ${coins} Münzen · \\d+ gewonnen\\.`));
    await page.click('#save-dialog [value="continue"]');
    // Ohne Namensfrage und ohne Lobby direkt zurück am Automaten
    await page.locator('[data-drop]:not([disabled])').waitFor();
    assert.equal(await coinsOf(page, 'Anna'), coins);
    assert.equal(((await serverRoom(page)).game as MuenzschieberGame).view(new Set()).coins.length, onBoard);
    assert.match(await page.textContent('#ms-foot') ?? '', /Endlos/);

    // Neu anfangen: Namensfrage, Lobby, frische 20 Münzen
    page.once('dialog', (dialog) => void dialog.accept());
    await page.click('#leave');
    await page.goto(`${env.url}/muenzschieber`);
    await page.click('#modes [data-mode="alone"]');
    await page.locator('#save-dialog[open]').waitFor();
    await page.click('#save-dialog [value="new"]');
    await page.locator('#name-dialog[open]').waitFor();
    await page.press('#name-input', 'Enter');
    await page.locator('#lobby:not([hidden])').waitFor();
    await startGame(page);
    await page.locator('[data-drop]').waitFor();
    assert.equal(await coinsOf(page, 'Anna'), 20);
    assert.deepEqual(page.errors, []);
  });

  test('ohne Spielstand kommt keine Frage', async () => {
    const page = await phone();
    await page.goto(`${env.url}/muenzschieber`);
    await page.click('#modes [data-mode="alone"]');
    await page.locator('#name-dialog[open]').waitFor();
    assert.equal(await page.locator('#save-dialog[open]').count(), 0);
    assert.deepEqual(page.errors, []);
  });
});
