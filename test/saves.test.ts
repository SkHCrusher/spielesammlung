import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { io as connect, type Socket } from 'socket.io-client';
import { createGameServer } from '../src/app.js';
import type { EinundzwanzigGame, EinundzwanzigView } from '../src/games/einundzwanzig/game.js';
import { SAVE_TTL_MS, SaveStore, type SaveRecord } from '../src/saves.js';

const tempDir = () => mkdtempSync(join(tmpdir(), 'spiele-test-'));
const record = (over: Partial<SaveRecord> = {}): SaveRecord => ({ game: 'muenzschieber', name: 'Anna', savedAt: 1, summary: '20 Münzen · Runde 1', data: { v: 1 }, ...over });

describe('Spielstände: Ablage', () => {
  test('je Gerät und Spiel ein Stand; der neueste gewinnt', async () => {
    const dir = tempDir();
    const store = new SaveStore(dir);
    assert.equal(store.enabled, true);
    assert.equal(store.get('geraet-a', 'muenzschieber'), null);
    store.put('geraet-a', record({ summary: 'eins' }));
    store.put('geraet-a', record({ summary: 'zwei' }));
    store.put('geraet-b', record({ summary: 'b' }));
    await store.flush();
    assert.equal(store.get('geraet-a', 'muenzschieber')?.summary, 'zwei');
    assert.equal(store.get('geraet-b', 'muenzschieber')?.summary, 'b');
    assert.equal(store.get('geraet-a', 'wuerfel'), null);
    // Ein zweiter Speicher auf demselben Ordner (Neustart) findet den Stand
    assert.equal(new SaveStore(dir).get('geraet-a', 'muenzschieber')?.summary, 'zwei');
    // Dateinamen verraten die Geräte-ID nicht
    assert.ok(readdirSync(dir).every((name) => /^[0-9a-f]{64}\.json$/.test(name)), readdirSync(dir).join(' '));
    store.delete('geraet-a', 'muenzschieber');
    await store.flush();
    assert.equal(store.get('geraet-a', 'muenzschieber'), null);
    assert.equal(store.get('geraet-b', 'muenzschieber')?.summary, 'b');
  });

  test('ohne Ordner wird nichts gespeichert; kaputte Dateien gelten als „kein Stand“', async () => {
    const off = new SaveStore(null);
    assert.equal(off.enabled, false);
    off.put('geraet-a', record());
    await off.flush();
    assert.equal(off.get('geraet-a', 'muenzschieber'), null);

    const dir = tempDir();
    const store = new SaveStore(dir);
    store.put('geraet-a', record());
    await store.flush();
    const file = join(dir, readdirSync(dir)[0]);
    writeFileSync(file, '{kaputt');
    assert.equal(store.get('geraet-a', 'muenzschieber'), null);
    writeFileSync(file, JSON.stringify({ game: 'wuerfel', name: 'x', summary: 'x', savedAt: 1 }));
    assert.equal(store.get('geraet-a', 'muenzschieber'), null, 'Stand eines anderen Spiels');
  });

  test('lange unbenutzte Stände werden aufgeräumt', async () => {
    const dir = tempDir();
    const store = new SaveStore(dir);
    store.put('alt', record());
    store.put('neu', record());
    await store.flush();
    const old = (Date.now() - SAVE_TTL_MS - 60_000) / 1000;
    const oldFile = readdirSync(dir).find((name) => readFileSync(join(dir, name), 'utf8') && store.get('alt', 'muenzschieber') && name)!;
    // welche Datei zu „alt“ gehört, zeigt sich nach dem Aufräumen
    utimesSync(join(dir, oldFile), old, old);
    store.sweep();
    assert.equal(readdirSync(dir).length, 1);
  });

  test('zu viele Stände: die ältesten weichen zuerst', async () => {
    const dir = tempDir();
    const store = new SaveStore(dir);
    for (const id of ['geraet-a', 'geraet-b', 'geraet-c', 'geraet-d']) store.put(id, record({ summary: id }));
    await store.flush();
    // a und b zuletzt vor langer Zeit benutzt (aber noch nicht abgelaufen)
    const files = readdirSync(dir);
    for (const id of ['geraet-a', 'geraet-b']) {
      const file = files.find((f) => readFileSync(join(dir, f), 'utf8').includes(id))!;
      const then = new Date(Date.now() - 24 * 60 * 60 * 1000);
      utimesSync(join(dir, file), then, then);
    }
    store.sweep(Date.now(), 2);
    assert.equal(readdirSync(dir).length, 2);
    assert.equal(store.get('geraet-a', 'muenzschieber'), null);
    assert.equal(store.get('geraet-b', 'muenzschieber'), null);
    assert.equal(store.get('geraet-c', 'muenzschieber')?.summary, 'geraet-c');
    assert.equal(store.get('geraet-d', 'muenzschieber')?.summary, 'geraet-d');
  });
});

describe('Spielstände: über den Server', () => {
  const dir = tempDir();
  const sockets: Socket[] = [];
  const servers: ReturnType<typeof createGameServer>[] = [];

  async function boot() {
    // Räume werden hier nur auf Zuruf gesichert (saveRooms) – sonst kämen sich die Tests in die Quere
    const server = createGameServer({ random: () => 0, seatOrder: (_min, max) => max - 1, dataDir: dir, botDelayMs: 5, roomSaveMs: 1e9 });
    servers.push(server);
    await new Promise<void>((resolve) => server.httpServer.listen(0, '127.0.0.1', resolve));
    return { server, url: `http://127.0.0.1:${(server.httpServer.address() as AddressInfo).port}` };
  }

  type State = { mode: string; game: { phase: string; round: number; rounds: number; coins: unknown[]; seats: { id: string; name: string }[]; players: Record<string, { coins: number }> } };
  async function device(url: string, id: string) {
    const socket = connect(url, { auth: { clientId: id }, transports: ['websocket'], forceNew: true, reconnection: false });
    sockets.push(socket);
    let state: State | undefined;
    socket.on('room:state', (s: State) => { state = s; });
    await new Promise<void>((resolve) => socket.once('connect', () => resolve()));
    const emit = (event: string, payload: unknown = {}) => socket.timeout(15000).emitWithAck(event, payload) as Promise<{ ok: boolean; error?: string; code?: string; save?: { summary: string; savedAt: number } | null }>;
    const waitFor = async (check: (s: State) => boolean) => {
      for (let i = 0; i < 300; i++) {
        if (state && check(state)) return state;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error(`Zustand nicht erreicht: ${JSON.stringify(state?.game).slice(0, 200)}`);
    };
    return { socket, emit, waitFor };
  }

  after(async () => {
    for (const s of sockets) s.disconnect();
    for (const server of servers) {
      server.io.close();
      await new Promise((resolve) => server.httpServer.close(resolve));
    }
  });

  test('alleine spielen, Server neu starten, weiterspielen', async () => {
    const first = await boot();
    const anna = await device(first.url, 'geraet-anna-speichern');
    assert.deepEqual(await anna.emit('save:info', { game: 'muenzschieber' }), { ok: true, save: null });
    await anna.emit('room:create', { name: 'Anna', game: 'muenzschieber', mode: 'alone' });
    await anna.emit('game:setting', { id: 'rounds', value: 0 });
    await anna.emit('game:start');
    assert.equal((await anna.emit('game:move', { type: 'drop', x: 0.5 })).ok, true);
    assert.equal((await anna.emit('game:move', { type: 'drop', x: 0.4 })).ok, true);
    const before = await anna.waitFor((s) => s.game.players[s.game.seats[0].id].coins !== 20);
    await first.server.saves.flush();

    // Ein anderes Gerät hat keinen Stand
    const eve = await device(first.url, 'geraet-eve-speichern');
    assert.deepEqual(await eve.emit('save:info', { game: 'muenzschieber' }), { ok: true, save: null });

    // „Deployment“: neuer Server, derselbe Datenordner
    const second = await boot();
    const again = await device(second.url, 'geraet-anna-speichern');
    const info = await again.emit('save:info', { game: 'muenzschieber' });
    assert.match(info.save?.summary ?? '', /Münzen · \d+ gewonnen/);
    assert.equal((await again.emit('room:create', { game: 'muenzschieber', mode: 'alone', continue: true })).ok, true, 'ohne Namen: der von damals gilt');
    const resumed = await again.waitFor((s) => s.game.phase === 'playing');
    assert.equal(resumed.game.seats[0].name, 'Anna');
    assert.equal(resumed.game.rounds, 0);
    assert.equal(resumed.game.coins.length, before.game.coins.length);
    assert.equal(resumed.game.players[resumed.game.seats[0].id].coins, before.game.players[before.game.seats[0].id].coins);

    // Eve bekommt mit „continue“ einfach ein neues Spiel – nicht Annas Stand
    const eve2 = await device(second.url, 'geraet-eve-speichern');
    await eve2.emit('room:create', { name: 'Eve', game: 'muenzschieber', mode: 'alone', continue: true });
    assert.equal((await eve2.waitFor((s) => s.game.seats.length === 1)).game.phase, 'setup');

    // Beendet Anna das Spiel, ist der Stand weg
    assert.equal((await again.emit('game:end')).ok, true);
    await second.server.saves.flush();
    assert.deepEqual(await again.emit('save:info', { game: 'muenzschieber' }), { ok: true, save: null });
  });

  test('laufende Partie mit anderen (Stichelei) übersteht den Neustart: selber Raum, selbe Karten, weiterspielen', async () => {
    type Cards = { stage: string; round: number; hands: Record<string, { cards: string[] | null }>; bids: Record<string, number | null>; currentSeatId: string };
    const cards = (s: State) => s.game as unknown as Cards;
    const first = await boot();
    const anna = await device(first.url, 'geraet-anna-stichelei');
    const created = await anna.emit('room:create', { name: 'Anna', game: 'stichelei', mode: 'solo' });
    assert.equal(created.ok, true);
    assert.equal((await anna.emit('game:start')).ok, true);
    assert.equal((await anna.emit('game:move', { type: 'bid', value: 0 })).ok, true);
    // die Computer sagen an, dann ist Anna mit Ausspielen dran
    const before = await anna.waitFor((s) => cards(s).stage === 'play' && cards(s).currentSeatId === s.game.seats[0].id);
    const seat = before.game.seats[0].id;
    first.server.saveRooms();
    anna.socket.disconnect();

    // „Deployment“: neuer Server, derselbe Datenordner – der Raum ist unter demselben Code wieder da
    const second = await boot();
    assert.equal(second.server.rooms.size >= 1, true);
    const again = await device(second.url, 'geraet-anna-stichelei');
    assert.equal((await again.emit('room:peek', { code: created.code })).ok, true);
    assert.equal((await again.emit('room:join', { code: created.code, resume: true })).ok, true);
    const resumed = await again.waitFor((s) => s.game.phase === 'playing');
    assert.equal(resumed.game.seats.length, 4);
    assert.deepEqual(resumed.game.seats.map((s) => s.name), before.game.seats.map((s) => s.name));
    const mine = resumed.game.seats[0].id;
    assert.deepEqual(cards(resumed).hands[mine].cards, cards(before).hands[seat].cards);
    assert.deepEqual(Object.values(cards(resumed).bids), Object.values(cards(before).bids));
    // … und es geht weiter: Anna spielt aus, die Computer legen nach
    assert.equal((await again.emit('game:move', { type: 'play', card: cards(resumed).hands[mine].cards![0] })).ok, true);
    await again.waitFor((s) => cards(s).stage === 'scored');
    // Ein fremdes Gerät kommt damit nicht an Annas Platz
    const eve = await device(second.url, 'geraet-eve-stichelei');
    assert.equal((await eve.emit('room:peek', { code: created.code })).ok, false);
    rmSync(join(dir, 'raeume.bin'));
  });

  // ---- Einundzwanzig: gespeichert wird zwischen den Runden ---------------------------------------

  type Table = { code: string; game: EinundzwanzigView & { phase: string; seats: { id: string; name: string }[] } };
  /** Einundzwanzig allein: Raum anlegen, starten; liefert Hilfen für Züge mit vorgegebenen Karten. */
  async function table(url: string, server: ReturnType<typeof createGameServer>, id: string, create: Record<string, unknown>) {
    const dev = await device(url, id);
    const created = await dev.emit('room:create', { game: 'einundzwanzig', mode: 'alone', ...create });
    assert.equal(created.ok, true);
    const code = created.code!;
    const game = server.rooms.get(code)!.game as EinundzwanzigGame;
    const state = (check: (s: Table) => boolean) => dev.waitFor((s) => check(s as unknown as Table)) as unknown as Promise<Table>;
    const move = (type: string, extra: Record<string, unknown> = {}) => dev.emit('game:move', { type, seatId: game.seats[0].id, ...extra });
    const chips = () => game.view(new Set()).players[game.seats[0].id].chips;
    return { ...dev, code, game, state, move, chips };
  }

  test('Einundzwanzig allein: zwischen den Runden gespeichert; nach Neustart mit Geld, Runde und Spieldauer weiter', async () => {
    const first = await boot();
    const id = 'geraet-anna-einundzwanzig';
    const anna = await table(first.url, first.server, id, { name: 'Anna' });
    assert.equal((await anna.emit('game:setting', { id: 'rounds', value: 20 })).ok, true);
    assert.equal((await anna.emit('game:start')).ok, true);
    await first.server.saves.flush();
    assert.equal((await anna.emit('save:info', { game: 'einundzwanzig' })).save?.summary, '75 € · Runde 1 von 20');
    // Runde 1: 19 gegen 17 → +10 €
    anna.game.stackShoe(['10♠', '7♥', '9♦', 'K♣']);
    assert.equal((await anna.move('bet', { amount: 10 })).ok, true);
    assert.equal((await anna.move('stand')).ok, true);
    await anna.state((s) => s.game.stage === 'result');
    assert.equal(anna.chips(), 85);
    await first.server.saves.flush();
    assert.equal((await anna.emit('save:info', { game: 'einundzwanzig' })).save?.summary, '85 € · Runde 2 von 20');
    // Der Münzschieber-Stand desselben Geräts wäre ein anderer
    assert.deepEqual(await anna.emit('save:info', { game: 'muenzschieber' }), { ok: true, save: null });

    // „Deployment“
    const second = await boot();
    const again = await table(second.url, second.server, id, { continue: true });
    const resumed = await again.state((s) => s.game.phase === 'playing');
    assert.equal(resumed.game.seats[0].name, 'Anna');
    assert.equal(resumed.game.stage, 'betting');
    assert.equal(resumed.game.round, 2);
    assert.equal(resumed.game.rounds, 20);
    assert.equal(resumed.game.players[resumed.game.seats[0].id].chips, 85);
    assert.equal(resumed.game.shoeLeft, 312);
    assert.deepEqual(resumed.game.dealer.cards, []);
  });

  test('Einundzwanzig fair: wer mitten in der Hand aussteigt, hat den Einsatz verloren – Neuladen bringt nichts', async () => {
    const first = await boot();
    const id = 'geraet-ben-einundzwanzig';
    const ben = await table(first.url, first.server, id, { name: 'Ben' });
    await ben.emit('game:start');
    // Schlechte Hand: 16 gegen eine Zehn, 30 € im Spiel
    ben.game.stackShoe(['10♠', 'K♥', '6♦', '9♣']);
    assert.equal((await ben.move('bet', { amount: 30 })).ok, true);
    await ben.state((s) => s.game.stage === 'turns');
    await first.server.saves.flush();
    assert.equal((await ben.emit('save:info', { game: 'einundzwanzig' })).save?.summary,
      '45 € · Runde 2 von 10 (die begonnene Hand zählt als verloren)');

    // Solange die Partie läuft, führt „Weiterspielen“ genau dorthin zurück – keine zweite Kopie
    const tab = await device(first.url, id);
    const same = await tab.emit('room:create', { game: 'einundzwanzig', mode: 'alone', continue: true });
    assert.equal(same.code, ben.code);
    const live = (await tab.waitFor((s) => s.game.phase === 'playing')) as unknown as Table;
    assert.equal(live.game.stage, 'turns', 'die Hand läuft weiter');
    assert.deepEqual(live.game.players[live.game.seats[0].id].hands[0].cards, ['10♠', '6♦']);
    assert.equal(first.server.rooms.size, 1);

    // Verlassen und weiterspielen (oder Neustart des Servers): die Hand ist weg, der Einsatz auch
    tab.socket.emit('room:leave');
    const again = await table(first.url, first.server, id, { continue: true });
    assert.notEqual(again.code, ben.code);
    const resumed = await again.state((s) => s.game.phase === 'playing');
    assert.equal(resumed.game.stage, 'betting');
    assert.equal(resumed.game.round, 2);
    assert.equal(resumed.game.players[resumed.game.seats[0].id].chips, 45);
    assert.deepEqual(resumed.game.players[resumed.game.seats[0].id].hands, []);
  });

  test('Einundzwanzig: läuft die letzte Runde, bleibt kein alter Stand liegen; alles gesetzt zählt als verloren', async () => {
    const { server, url } = await boot();
    const id = 'geraet-carla-einundzwanzig';
    const carla = await table(url, server, id, { name: 'Carla' });
    await carla.emit('game:setting', { id: 'rounds', value: 0 });
    await carla.emit('game:start');
    await server.saves.flush();
    assert.equal((await carla.emit('save:info', { game: 'einundzwanzig' })).save?.summary, '75 € · Runde 1');
    // Alles gesetzt: Die begonnene Hand zählt als verloren – alleine geht es trotzdem weiter (neues Startgeld)
    carla.game.stackShoe(['10♠', '7♥', '9♦', 'K♣']);
    assert.equal((await carla.move('bet', { amount: 75 })).ok, true);
    await server.saves.flush();
    assert.equal((await carla.emit('save:info', { game: 'einundzwanzig' })).save?.summary, '0 € · Runde 2 (die begonnene Hand zählt als verloren)');
    // Gewonnen → es gibt wieder einen Stand
    assert.equal((await carla.move('stand')).ok, true);
    await carla.state((s) => s.game.stage === 'result');
    await server.saves.flush();
    assert.equal((await carla.emit('save:info', { game: 'einundzwanzig' })).save?.summary, '150 € · Runde 2');
    // Spiel beendet → Stand weg
    assert.equal((await carla.emit('game:end')).ok, true);
    await server.saves.flush();
    assert.deepEqual(await carla.emit('save:info', { game: 'einundzwanzig' }), { ok: true, save: null });
  });

  test('Einundzwanzig: ein kaputter Stand wird nicht übernommen – es beginnt ein neues Spiel', async () => {
    const { server, url } = await boot();
    const id = 'geraet-dora-einundzwanzig';
    server.saves.put(id, { game: 'einundzwanzig', name: 'Dora', savedAt: Date.now(), summary: '1000000 € · Runde 1', data: { v: 1, rounds: 10, round: 1, chips: [1e12], shoe: [] } });
    await server.saves.flush();
    const dora = await table(url, server, id, { continue: true });
    const s = await dora.state((st) => st.game.seats.length === 1);
    assert.equal(s.game.phase, 'setup');
    assert.equal(s.game.seats[0].name, 'Dora');
  });

  test('gespeichert wird nur „Alleine spielen“', async () => {
    const { server, url } = await boot();
    const ben = await device(url, 'geraet-ben-speichern');
    await ben.emit('room:create', { name: 'Ben', game: 'muenzschieber', mode: 'solo' });
    await ben.emit('game:start');
    await ben.emit('game:move', { type: 'drop', x: 0.5 });
    await server.saves.flush();
    assert.deepEqual(await ben.emit('save:info', { game: 'muenzschieber' }), { ok: true, save: null });
    assert.deepEqual(await ben.emit('save:info', { game: { toString: 1 } }), { ok: true, save: null });
    // „continue“ gibt es nur für „Alleine spielen“
    ben.socket.emit('room:leave');
    await ben.emit('room:create', { name: 'Ben', game: 'muenzschieber', mode: 'solo', continue: true });
    assert.equal((await ben.waitFor((s) => s.mode === 'solo' && s.game.phase === 'setup')).game.seats.length, 2);
  });
});
