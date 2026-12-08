import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, test } from 'node:test';
import { io as connect, type Socket } from 'socket.io-client';
import { createGameServer } from '../src/app.js';
import { scriptedDice } from './helpers.js';

type Ack = { ok: true; code?: string } | { ok: false; error: string };
// Ausschnitt des Zustands, den der Server sendet – genug für die Tests.
interface RoomState {
  code: string;
  players: { id: string; name: string; connected: boolean }[];
  game: {
    phase: string;
    seats: { id: string; name: string; ownerId: string; ownerConnected: boolean; sheet: Record<string, number> }[];
    turn: { seatId: string; dice: number[]; held: boolean[]; rollsUsed: number; options: Record<string, number> } | null;
    lastAction: { seatId: string; category: string; points: number } | null;
  };
}

const dice = scriptedDice();
const server = createGameServer({ random: dice });
let url = '';
const sockets: Socket[] = [];

before(async () => {
  await new Promise<void>((resolve) => server.httpServer.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.httpServer.address() as AddressInfo).port}`;
});

after(async () => {
  for (const s of sockets) s.disconnect();
  server.io.close();
  await new Promise((resolve) => server.httpServer.close(resolve));
});

/** Ein „Gerät“: Socket mit fester ID, merkt sich den letzten Raumzustand. */
class Device {
  socket: Socket;
  states: RoomState[] = [];

  constructor(readonly id: string) {
    this.socket = connect(url, { auth: { clientId: id }, transports: ['websocket'], forceNew: true, reconnection: false });
    this.socket.on('room:state', (s: RoomState) => this.states.push(s));
    sockets.push(this.socket);
  }

  get state(): RoomState | undefined {
    return this.states.at(-1);
  }

  async ready(): Promise<this> {
    if (!this.socket.connected) await new Promise<void>((resolve) => this.socket.once('connect', () => resolve()));
    return this;
  }

  emit(event: string, payload: unknown = {}): Promise<Ack> {
    return this.socket.timeout(2000).emitWithAck(event, payload);
  }

  /** Wartet, bis der zuletzt empfangene Zustand die Bedingung erfüllt. */
  async waitFor(check: (s: RoomState) => boolean, label = 'Zustand'): Promise<RoomState> {
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      const latest = this.state;
      if (latest && check(latest)) return latest;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`${this.id}: ${label} nicht erreicht. Letzter Zustand: ${JSON.stringify(this.state?.game)}`);
  }

  close() {
    this.socket.disconnect();
  }
}

let counter = 0;
const device = (name = 'geraet') => new Device(`${name}-${++counter}-test`).ready();

async function roomWith(...names: string[]) {
  const host = await device('host');
  const created = await host.emit('room:create', { name: names[0] ?? 'Anna', game: 'wuerfel' });
  assert.equal(created.ok, true);
  const code = (created as { code: string }).code;
  const guests: Device[] = [];
  for (const name of names.slice(1)) {
    const guest = await device('gast');
    assert.deepEqual(await guest.emit('room:join', { code, name }), { ok: true, code });
    guests.push(guest);
  }
  await host.waitFor((s) => s.game.seats.length === Math.max(1, names.length), 'alle Plätze');
  return { host, guests, code };
}

beforeEach(() => {
  // Nicht verbrauchte Würfel eines Tests sollen den nächsten nicht stören.
  while (dice.remaining() > 0) dice(1, 7);
});

describe('HTTP', () => {
  test('/health antwortet', async () => {
    const res = await fetch(`${url}/health`);
    assert.deepEqual(await res.json(), { ok: true });
  });

  test('liefert die Startseite und die Skripte aus', async () => {
    const html = await (await fetch(url)).text();
    assert.match(html, /<title>Spielesammlung<\/title>/);
    for (const file of ['/app.js', '/wuerfel.js', '/style.css', '/socket.io/socket.io.js']) {
      assert.equal((await fetch(url + file)).status, 200, file);
    }
  });
});

describe('Verbindung', () => {
  test('ohne gültige Geräte-ID wird abgelehnt', async () => {
    const socket = connect(url, { auth: { clientId: 'x' }, transports: ['websocket'], forceNew: true, reconnection: false });
    sockets.push(socket);
    const err = await new Promise<Error>((resolve) => socket.once('connect_error', resolve));
    assert.match(err.message, /Geräte-ID/);
  });

  test('Aktionen ohne Raum oder ohne Callback bringen den Server nicht durcheinander', async () => {
    const d = await device();
    assert.deepEqual(await d.emit('game:roll'), { ok: false, error: 'Du bist in keinem Raum.' });
    d.socket.emit('room:create', { name: 'Ohne Ack' }); // kein Callback → wird ignoriert
    d.socket.emit('game:roll', null);
    d.socket.emit('room:leave');
    assert.deepEqual(await d.emit('game:hold', 'kein Objekt'), { ok: false, error: 'Du bist in keinem Raum.' });
    assert.equal(d.socket.connected, true);
  });
});

describe('Räume', () => {
  test('Raum erstellen: Ersteller sitzt automatisch am Tisch', async () => {
    const d = await device();
    const res = await d.emit('room:create', { name: '  Anna  ', game: 'wuerfel' });
    assert.equal(res.ok, true);
    const state = await d.waitFor((s) => s.game.seats.length === 1);
    assert.equal(state.code, (res as { code: string }).code);
    assert.deepEqual(state.players, [{ id: d.id, name: 'Anna', connected: true }]);
    assert.equal(state.game.seats[0].name, 'Anna');
    assert.equal(state.game.seats[0].ownerId, d.id);
  });

  test('Fehler beim Erstellen und Beitreten', async () => {
    const d = await device();
    assert.deepEqual(await d.emit('room:create', { name: '' }), { ok: false, error: 'Bitte gib deinen Namen ein.' });
    assert.deepEqual(await d.emit('room:create', { name: 'A', game: 'schach' }), { ok: false, error: 'Dieses Spiel gibt es nicht.' });
    assert.deepEqual(await d.emit('room:join', { name: 'A', code: 'QQQQ' }), { ok: false, error: 'Diesen Raum gibt es nicht (mehr).' });
    assert.deepEqual(await d.emit('room:join', { name: ' ', code: 'QQQQ' }), { ok: false, error: 'Bitte gib deinen Namen ein.' });
  });

  test('zweites Gerät tritt bei – beide sehen beide Plätze', async () => {
    const { host, guests, code } = await roomWith('Anna', 'Ben');
    const [ben] = guests;
    for (const d of [host, ben]) {
      const s = await d.waitFor((st) => st.game.seats.length === 2);
      assert.equal(s.code, code);
      assert.deepEqual(s.game.seats.map((seat) => seat.name), ['Anna', 'Ben']);
    }
  });

  test('Raumcode klein geschrieben funktioniert', async () => {
    const { code } = await roomWith('Anna');
    const d = await device();
    assert.deepEqual(await d.emit('room:join', { code: code.toLowerCase(), name: 'Ben' }), { ok: true, code });
  });

  test('höchstens 8 Geräte pro Raum', async () => {
    const { code } = await roomWith('Anna');
    for (let i = 0; i < 7; i++) assert.equal((await (await device()).emit('room:join', { code, name: `G${i}` })).ok, true);
    const ninth = await device();
    assert.deepEqual(await ninth.emit('room:join', { code, name: 'Neun' }), { ok: false, error: 'Der Raum ist voll (max. 8 Geräte).' });
  });

  test('mehrere Personen an einem Gerät', async () => {
    const { host } = await roomWith('Anna');
    assert.deepEqual(await host.emit('game:addSeat', { name: 'Oma' }), { ok: true });
    assert.deepEqual(await host.emit('game:addSeat', { name: 'oma' }), { ok: false, error: '„oma“ spielt schon mit – bitte einen anderen Namen wählen.' });
    assert.deepEqual(await host.emit('game:addSeat', { name: '' }), { ok: false, error: 'Bitte gib einen Namen ein.' });
    const s = await host.waitFor((st) => st.game.seats.length === 2);
    assert.deepEqual(s.game.seats.map((seat) => [seat.name, seat.ownerId]), [['Anna', host.id], ['Oma', host.id]]);
  });

  test('umbenennen, entfernen, auslosen', async () => {
    const { host } = await roomWith('Anna', 'Ben');
    const seats = (await host.waitFor((s) => s.game.seats.length === 2)).game.seats;
    assert.deepEqual(await host.emit('game:renameSeat', { seatId: seats[1].id, name: 'Benni' }), { ok: true });
    assert.deepEqual(await host.emit('game:shuffle'), { ok: true });
    assert.deepEqual(await host.emit('game:removeSeat', { seatId: seats[0].id }), { ok: true });
    const s = await host.waitFor((st) => st.game.seats.length === 1);
    assert.deepEqual(s.game.seats.map((seat) => seat.name), ['Benni']);
  });

  test('Verlassen in der Einrichtung entfernt die Plätze des Geräts', async () => {
    const { host, guests } = await roomWith('Anna', 'Ben');
    await guests[0].emit('game:addSeat', { name: 'Bens Freund' });
    await host.waitFor((s) => s.game.seats.length === 3);
    guests[0].socket.emit('room:leave');
    const s = await host.waitFor((st) => st.game.seats.length === 1, 'nach Verlassen');
    assert.deepEqual(s.players.map((p) => p.name), ['Anna']);
  });

  test('Wiederbeitritt mit gleicher Geräte-ID legt keinen zweiten Platz an', async () => {
    const { host, code } = await roomWith('Anna');
    assert.deepEqual(await host.emit('room:join', { code, name: 'Anna' }), { ok: true, code });
    const s = await host.waitFor((st) => st.players.length === 1);
    assert.equal(s.game.seats.length, 1);
  });
});

describe('Spielzüge', () => {
  test('ganzer Zug: würfeln, halten, nochmal würfeln, eintragen', async () => {
    const { host, guests } = await roomWith('Anna', 'Ben');
    const [ben] = guests;
    assert.deepEqual(await host.emit('game:start'), { ok: true });
    await ben.waitFor((s) => s.game.phase === 'playing');

    dice.push(6, 6, 1, 2, 3);
    assert.deepEqual(await host.emit('game:roll'), { ok: true });
    let s = await ben.waitFor((st) => st.game.turn?.rollsUsed === 1, 'Ben sieht den Wurf');
    assert.deepEqual(s.game.turn!.dice, [6, 6, 1, 2, 3]);

    await host.emit('game:hold', { index: 0 });
    await host.emit('game:hold', { index: 1 });
    dice.push(6, 4, 5);
    await host.emit('game:roll');
    s = await ben.waitFor((st) => st.game.turn?.rollsUsed === 2);
    assert.deepEqual(s.game.turn!.dice, [6, 6, 6, 4, 5]);
    assert.deepEqual(s.game.turn!.held, [true, true, false, false, false]);
    assert.equal(s.game.turn!.options.dreierpasch, 27);

    assert.deepEqual(await host.emit('game:score', { category: 'dreierpasch' }), { ok: true });
    s = await ben.waitFor((st) => st.game.lastAction !== null);
    assert.equal(s.game.seats[0].sheet.dreierpasch, 27);
    assert.equal(s.game.turn!.seatId, s.game.seats[1].id, 'jetzt ist Ben dran');
    assert.deepEqual(s.game.lastAction, { seq: 1, seatId: s.game.seats[0].id, category: 'dreierpasch', points: 27, joker: false });
  });

  test('nur das Gerät, das dran ist, darf würfeln, halten und eintragen', async () => {
    const { host, guests } = await roomWith('Anna', 'Ben');
    const [ben] = guests;
    await host.emit('game:start');
    const notYourTurn = { ok: false, error: 'Gerade ist jemand anderes dran.' };
    assert.deepEqual(await ben.emit('game:roll'), notYourTurn);
    dice.push(1, 1, 1, 1, 2);
    await host.emit('game:roll');
    assert.deepEqual(await ben.emit('game:hold', { index: 0 }), notYourTurn);
    assert.deepEqual(await ben.emit('game:score', { category: 'einser' }), notYourTurn);
    // Fremde Geräte ohne Platz dürfen auch nicht
    const stranger = await device();
    await stranger.emit('room:join', { code: (await host.waitFor(() => true)).code, name: 'Zuschauer' });
    assert.deepEqual(await stranger.emit('game:score', { category: 'einser' }), notYourTurn);
  });

  test('Regelverstöße kommen als Fehlermeldung zurück', async () => {
    const { host } = await roomWith('Anna');
    assert.deepEqual(await host.emit('game:roll'), { ok: false, error: 'Das Spiel läuft nicht.' });
    await host.emit('game:start');
    assert.deepEqual(await host.emit('game:score', { category: 'chance' }), { ok: false, error: 'Erst würfeln, dann eintragen.' });
    assert.deepEqual(await host.emit('game:hold', { index: 0 }), { ok: false, error: 'Erst würfeln, dann halten.' });
    dice.push(2, 2, 2, 2, 2);
    await host.emit('game:roll');
    assert.deepEqual(await host.emit('game:score', { category: 'quatsch' }), { ok: false, error: 'Unbekanntes Feld.' });
    assert.deepEqual(await host.emit('game:hold', { index: 9 }), { ok: false, error: 'Ungültiger Würfel.' });
    assert.deepEqual(await host.emit('game:addSeat', { name: 'Spät' }), { ok: false, error: 'Das Spiel läuft bereits.' });
  });

  test('Spieler offline → andere übernehmen; zurück mit gleicher ID → wieder am Platz', async () => {
    const { host, guests, code } = await roomWith('Anna', 'Ben');
    const [ben] = guests;
    await host.emit('game:start');
    dice.push(3, 3, 3, 3, 3);
    await host.emit('game:roll');
    await host.emit('game:score', { category: 'fuenferpasch' });

    // Ben verliert die Verbindung, während er dran ist
    ben.close();
    let s = await host.waitFor((st) => st.players.find((p) => p.id === ben.id)?.connected === false, 'Ben offline');
    assert.equal(s.game.seats[1].ownerConnected, false);
    dice.push(1, 2, 3, 4, 5);
    assert.deepEqual(await host.emit('game:roll'), { ok: true }, 'Anna darf für Ben würfeln');

    // Ben kommt mit gleicher Geräte-ID zurück
    const benAgain = await new Device(ben.id).ready();
    assert.deepEqual(await benAgain.emit('room:join', { code, name: 'Ben' }), { ok: true, code });
    s = await benAgain.waitFor((st) => st.game.seats[1].ownerConnected);
    assert.equal(s.game.seats.length, 2, 'kein zusätzlicher Platz');
    assert.equal(s.game.turn!.rollsUsed, 1, 'Wurf ist erhalten');
    assert.deepEqual(await host.emit('game:score', { category: 'grosseStrasse' }), { ok: false, error: 'Gerade ist jemand anderes dran.' });
    assert.deepEqual(await benAgain.emit('game:score', { category: 'grosseStrasse' }), { ok: true });
  });

  test('zwei Tabs mit gleicher Geräte-ID: ein Tab zu → Gerät bleibt online', async () => {
    const { host, guests, code } = await roomWith('Anna', 'Ben');
    const secondTab = await new Device(guests[0].id).ready();
    await secondTab.emit('room:join', { code, name: 'Ben' });
    guests[0].close();
    await new Promise((r) => setTimeout(r, 100));
    const s = await host.waitFor(() => true);
    assert.equal(s.players.find((p) => p.id === guests[0].id)?.connected, true);
  });

  test('komplettes Spiel bis zur Wertung und neue Runde', async () => {
    const { host } = await roomWith('Solo');
    await host.emit('game:start');
    for (let round = 0; round < 13; round++) {
      dice.push(6, 6, 6, 6, 6);
      assert.deepEqual(await host.emit('game:roll'), { ok: true });
      const s = await host.waitFor((st) => st.game.turn?.rollsUsed === 1);
      const [first] = Object.keys(s.game.turn!.options);
      assert.deepEqual(await host.emit('game:score', { category: first }), { ok: true });
    }
    const end = await host.waitFor((st) => st.game.phase === 'finished');
    assert.equal(end.game.turn, null);
    assert.deepEqual(await host.emit('game:restart'), { ok: true });
    const again = await host.waitFor((st) => st.game.phase === 'setup');
    assert.deepEqual(again.game.seats.map((seat) => seat.name), ['Solo']);
  });
});
