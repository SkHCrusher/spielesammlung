import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { io as connect, type Socket } from 'socket.io-client';
import { createGameServer } from '../src/app.js';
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
});

describe('Spielstände: über den Server', () => {
  const dir = tempDir();
  const sockets: Socket[] = [];
  const servers: ReturnType<typeof createGameServer>[] = [];

  async function boot() {
    const server = createGameServer({ random: () => 0, dataDir: dir });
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
    const emit = (event: string, payload: unknown = {}) => socket.timeout(2000).emitWithAck(event, payload) as Promise<{ ok: boolean; error?: string; save?: { summary: string; savedAt: number } | null }>;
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
    assert.match(info.save?.summary ?? '', /Münzen · Runde 1/);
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
