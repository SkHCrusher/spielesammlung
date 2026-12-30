// Gemeinsamer Aufbau der Browser-Tests: echter Server mit vorgegebenen Würfeln + Playwright-Browser.
// Browser wählen: E2E_BROWSER=chromium (Standard) oder webkit (Safari-Engine wie auf dem iPhone).

import { randomInt } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before } from 'node:test';
import { chromium, webkit, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from 'playwright';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGameServer } from '../../src/app.js';
import { CATEGORIES } from '../../src/games/wuerfel/scoring.js';
import { scriptedDice } from '../helpers.js';

export const browserName = process.env.E2E_BROWSER === 'webkit' ? 'webkit' : 'chromium';
export const dice = scriptedDice();
// Würfe der Tests sind vorgegeben; der Computer-Gegner würfelt echt, sobald keine Vorgabe mehr da ist.
const random = (min: number, max: number) =>
  min === 1 && max === 7 && dice.remaining() === 0 ? randomInt(min, max) : dice(min, max);
// Spielstände („Weiterspielen?“) landen in einem eigenen Ordner je Testlauf
const dataDir = mkdtempSync(join(tmpdir(), 'spiele-e2e-'));
const server = createGameServer({ random, seatOrder: (_min, max) => max - 1, botDelayMs: 120, dataDir, maxConnectionsPerIp: 10_000, maxConnectsPerMinute: 10_000, maxRoomsPerIp: 10_000, maxCreatesPerMinute: 10_000 });
export const saves = server.saves;

/** „Deployment“ für einen Raum: Er ist weg, als wäre der Server neu gestartet (Spielstände bleiben). */
export function dropRoom(code: string) {
  (server.rooms as unknown as { rooms: Map<string, unknown> }).rooms.delete(code);
}
export const env = { url: '', browser: undefined as unknown as Browser };

before(async () => {
  await new Promise<void>((resolve) => server.httpServer.listen(0, '127.0.0.1', resolve));
  env.url = `http://127.0.0.1:${(server.httpServer.address() as AddressInfo).port}`;
  env.browser = await (browserName === 'webkit' ? webkit : chromium).launch();
});

after(async () => {
  await env.browser?.close();
  server.io.close();
  await new Promise((resolve) => server.httpServer.close(resolve));
});

/**
 * Nach jedem Test alle Geräte dieses Tests schließen. Sonst sammeln sich über eine Datei Dutzende
 * offene Seiten an (samt laufender Partien mit Computer-Gegnern) – in WebKit blieb dann die
 * Verbindung einer neuen Seite bis zu 20 Sekunden ohne Antwort, obwohl der Server sofort annahm.
 */
const contexts = new Set<BrowserContext>();
afterEach(async () => {
  const open = [...contexts];
  contexts.clear();
  await Promise.all(open.map((context) => context.close().catch(() => {})));
});

export type TestPage = Page & { errors: string[] };

/** Neues Gerät mit eigener Geräte-ID; JS-Fehler werden in page.errors gesammelt. */
export async function phone(options: BrowserContextOptions): Promise<TestPage> {
  const { defaultBrowserType: _ignored, ...contextOptions } = options as BrowserContextOptions & { defaultBrowserType?: string };
  // Firefox/WebKit kennen isMobile nicht in jeder Kombination – nur Chromium bekommt es durchgereicht.
  if (browserName !== 'chromium') delete contextOptions.isMobile;
  const context = await env.browser.newContext(contextOptions);
  contexts.add(context);
  const page = (await context.newPage()) as TestPage;
  page.errors = [];
  // WebKit meldet eine Verbindung, die ein Seitenwechsel abbricht, als Fehler („… due to access control checks“,
  // „WebSocket is closed before the connection is established“) – kein Fehler der App
  const real = (text: string) => !/socket\.io\/.*( due to access control checks|WebSocket is closed before the connection is established)/.test(text);
  page.on('pageerror', (e) => real(e.message) && page.errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && real(m.text()) && page.errors.push(m.text()));
  return page;
}

export type Mode = 'alone' | 'solo' | 'local' | 'online';

/** Regal → Würfelglück → Spielart wählen → Einrichtung. Bei „local“ wird `name` als erste Person eingetragen. */
export async function createRoom(page: Page, name: string, mode: Mode = 'online', game = 'wuerfel') {
  await page.goto(`${env.url}/${game}`);
  await page.click(`#modes [data-mode="${mode}"]`);
  if (mode === 'local') {
    await page.locator('#lobby:not([hidden])').waitFor();
    await addSeat(page, name);
    return;
  }
  // Spiele für genau eine Person fragen nicht nach dem Namen und beginnen sofort
  await page.locator('#name-dialog[open], #lobby:not([hidden]), #play:not([hidden]) > *').first().waitFor();
  if (!await page.locator('#name-dialog[open]').count()) return;
  await page.fill('#name-input', name);
  await page.press('#name-input', 'Enter');
  await page.locator('#seat-list .seat', { hasText: name }).waitFor();
}

/** Ein zweites Gerät folgt dem Einladungslink in den Raum von `host` und trägt seinen Namen ein. */
export async function joinRoom(guest: Page, host: Page, name: string) {
  await guest.goto(host.url());
  await guest.fill('#invite-name', name);
  await guest.press('#invite-name', 'Enter');
  await host.locator('#seat-list .seat', { hasText: name }).waitFor();
}

export async function addSeat(page: Page, name: string) {
  await page.fill('#seat-name', name);
  await page.press('#seat-name', 'Enter');
  await page.locator('#seat-list .seat', { hasText: name }).waitFor();
}

export async function startGame(page: Page) {
  // Spiele für genau eine Person laufen schon
  if (!await page.locator('#play:not([hidden]) > *').count()) await page.click('#start');
  // Spielansicht ist da (gleich welches Spiel)
  await page.locator('#play:not([hidden]) > *').first().waitFor();
}

/** Würfelt mit vorgegebenen Augen und wartet, bis die Animation vorbei ist. */
export async function roll(page: Page, values: number[]) {
  dice.push(...values);
  await page.click('#roll');
  await page.locator('#dice .die.rolling').first().waitFor({ state: 'attached' });
  await page.waitForFunction(() => !document.querySelector('#dice .die.rolling'));
}

export const pipCounts = (page: Page) =>
  page.$$eval('#dice .die', (els) => els.map((el) => el.querySelectorAll('.pip').length));

/** Der Raum, in dem die Seite gerade ist – direkt auf dem Server (für Testaufbauten). */
export async function serverRoom(page: Page) {
  const code = await page.evaluate(() => (window as unknown as { Sammlung: { roomCode: string } }).Sammlung.roomCode);
  const room = server.rooms.get(code);
  if (!room) throw new Error(`Raum ${code} nicht gefunden`);
  return room;
}

/** Neuen Zustand eines Raums an alle Geräte schicken (nach Eingriffen direkt auf dem Server). */
export const broadcast = (room: Awaited<ReturnType<typeof serverRoom>>) => server.lobby.broadcast(room);

/**
 * Spielt Züge direkt auf dem Server (ohne Oberfläche), damit Tests einer ganzen Partie schnell
 * zum Ende kommen: je Zug einmal würfeln (`diceFor(zug)`) und ins erste freie Feld eintragen.
 */
export async function fastForward(page: Page, turns: number, diceFor: (turn: number) => number[]) {
  const room = await serverRoom(page);
  for (let turn = 0; turn < turns; turn++) {
    dice.push(...diceFor(turn));
    const error = room.game.move('roll', {});
    if (error) throw new Error(error);
    if (!CATEGORIES.some((category) => room.game.move('score', { category }) === null)) {
      throw new Error('Kein Feld frei');
    }
  }
  server.lobby.broadcast(room);
}
