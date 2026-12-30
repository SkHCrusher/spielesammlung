import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, test } from 'node:test';
import { io as connect, type Socket } from 'socket.io-client';
import { createGameServer } from '../src/app.js';
import type { EinundzwanzigGame } from '../src/games/einundzwanzig/game.js';
import { warmUp } from '../src/games/muenzschieber/game.js';
import { publicId } from '../src/rooms.js';
import { scriptedDice } from './helpers.js';

type Ack = { ok: true; code?: string; game?: string } | { ok: false; error: string };
// Ausschnitt des Zustands, den der Server sendet – genug für die Tests.
interface RoomState {
  code: string;
  hostId: string | null;
  players: { id: string; name: string; connected: boolean }[];
  game: {
    phase: string;
    currentSeatId: string | null;
    away: string[];
    fixedOrder: boolean;
    seats: { id: string; name: string; ownerId: string; bot: boolean; ownerConnected: boolean }[];
    sheets: Record<string, { sheet: Record<string, number>; totals: { total: number } }>;
    turn: { seatId: string; dice: number[]; held: boolean[]; rollsUsed: number; options: Record<string, number> } | null;
    lastAction: { seatId: string; category: string; points: number } | null;
    ranking: { seatId: string; total: number }[];
  };
}

const dice = scriptedDice();
const server = createGameServer({ random: dice, seatOrder: (_min, max) => max - 1, build: 'test-build', maxConnectionsPerIp: 10_000, maxConnectsPerMinute: 10_000, maxRoomsPerIp: 10_000, maxCreatesPerMinute: 10_000 });
let url = '';
const sockets: Socket[] = [];

before(async () => {
  warmUp(); // wie beim Serverstart: die Startaufstellung des Münzschiebers steht, bevor jemand spielt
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

  hello: { build: string; id: string } | null = null;

  /** Öffentliche Kennung: so heißt das Gerät im Raumzustand – die Geräte-ID selbst bleibt geheim. */
  get pub(): string {
    return publicId(this.id);
  }

  constructor(readonly id: string, base = url, room?: string, build?: string) {
    this.socket = connect(base, { auth: { clientId: id, room, build }, transports: ['websocket'], forceNew: true, reconnection: false });
    this.socket.on('room:state', (s: RoomState) => this.states.push(s));
    this.socket.on('app:hello', (h: { build: string; id: string }) => { this.hello = h; });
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
  async waitFor(check: (s: RoomState) => boolean, label = 'Zustand', timeout = 2000): Promise<RoomState> {
    const deadline = Date.now() + timeout;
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
    assert.deepEqual(await guest.emit('room:join', { code, name }), { ok: true, code, game: 'wuerfel' });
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
    const res = await fetch(url);
    const html = await res.text();
    assert.match(html, /<title>Spielesammlung<\/title>/);
    assert.match(res.headers.get('cache-control') ?? '', /no-cache/, 'immer neueste Version laden');
    for (const file of ['/app.js', '/games/wuerfel.js', '/games/wuerfel.css', '/style.css', '/socket.io/socket.io.js']) {
      assert.equal((await fetch(url + file)).status, 200, file);
    }
  });
});

describe('Spieleregal', () => {
  test('/api/version nennt die laufende Version, ohne Zwischenspeicher', async () => {
    const response = await fetch(`${url}/api/version`);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { build: 'test-build' });
  });

  test('/api/games listet die Spiele mit Spielarten', async () => {
    const games = await (await fetch(`${url}/api/games`)).json();
    assert.deepEqual(games.map((g: { id: string }) => g.id), ['wuerfel', 'einundzwanzig', 'muenzschieber', 'schiffe', 'flickenland', 'stichelei', 'doppelkopf', 'inselflucht', 'levelsprung', 'stoerfall', 'flunkerbecher', 'flurfunk']);
    assert.equal(games[1].title, 'Einundzwanzig');
    assert.equal(games[0].title, 'Würfelglück');
    assert.deepEqual(games[0].modes, ['alone', 'solo', 'local', 'online']);
    assert.deepEqual(games[0].players, { min: 1, max: 6 });
    // Wonach das Regal filtert
    assert.deepEqual(games.map((g: { kind: string }) => g.kind), ['Würfel', 'Karten', 'Geschick', 'Brett', 'Brett', 'Karten', 'Karten', 'Brett', 'Brett', 'Brett', 'Würfel', 'Rätsel']);
  });

  test('Spiele für genau eine Person beginnen ohne Einrichtung, alle anderen warten auf den Start', async () => {
    const d = await device('allein');
    assert.equal((await d.emit('room:create', { name: 'Anna', game: 'flurfunk', mode: 'alone' })).ok, true);
    await d.waitFor((s) => s.game.phase === 'playing', 'Flurfunk läuft');
    const w = await device('allein');
    assert.equal((await w.emit('room:create', { name: 'Anna', game: 'wuerfel', mode: 'alone' })).ok, true);
    await w.waitFor((s) => s.game.seats.length === 1, 'Würfelglück wartet');
    assert.equal(w.state!.game.phase, 'setup');
    d.socket.disconnect();
    w.socket.disconnect();
  });

  test('Spielseiten und Einladungslinks liefern die App, Unbekanntes nicht', async () => {
    for (const path of ['/wuerfel', '/wuerfel?raum=ABCD']) {
      const res = await fetch(url + path);
      assert.equal(res.status, 200, path);
      assert.match(await res.text(), /src="\/start\.js"/);
    }
    assert.equal((await fetch(`${url}/schach`)).status, 404);
  });
});

describe('Sicherheit', () => {
  test('Geräte-IDs verlassen den Server nicht – niemand kann sich als jemand anderes ausgeben', async () => {
    const { host, guests } = await roomWith('Anna', 'Ben');
    const [ben] = guests;
    const s = await ben.waitFor((st) => st.game.seats.length === 2);
    const sent = JSON.stringify(ben.states);
    assert.equal(sent.includes(host.id), false, 'Annas Geräte-ID steht nirgends im Raumzustand');
    assert.equal(sent.includes(ben.id), false, 'auch die eigene nicht');
    assert.equal(s.hostId, host.pub);
    assert.notEqual(host.pub, host.id);
    // Mit der öffentlichen Kennung kommt man nicht als dieses Gerät in den Raum
    const fake = await device('falsch');
    const impostor = await new Device(host.pub).ready();
    assert.deepEqual(await impostor.emit('room:join', { code: s.code, resume: true }), { ok: false, error: 'Unbekanntes Gerät.' });
    assert.deepEqual(await fake.emit('game:start'), { ok: false, error: 'Du bist in keinem Raum.' });
  });

  test('room:peek: nur wer im Raum sitzt, erfährt, dass er noch läuft', async () => {
    const { host } = await roomWith('Anna', 'Ben');
    const s = await host.waitFor((st) => st.game.seats.length === 2);
    assert.partialDeepStrictEqual(await host.emit('room:peek', { code: s.code }), { ok: true, mode: 'online' });
    const fremd = await device('fremd');
    assert.deepEqual(await fremd.emit('room:peek', { code: s.code }), { ok: false, error: 'Kein Raum.' });
    assert.deepEqual(await host.emit('room:peek', { code: 'ZZZZ' }), { ok: false, error: 'Kein Raum.' });
  });

  test('Antworten tragen Sicherheits-Header; Inline-Skripte sind nicht erlaubt', async () => {
    const res = await fetch(`${url}/wuerfel`);
    const csp = res.headers.get('content-security-policy') ?? '';
    assert.match(csp, /script-src 'self'(;|$)/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('x-powered-by'), null);
    assert.match(res.headers.get('strict-transport-security') ?? '', /max-age=\d{7,}/);
    assert.equal(/<script>(?!\s*<)/.test(await res.text()), false, 'kein Inline-Skript in der Seite');
  });

  test('Raumcodes durchprobieren wird gebremst', async () => {
    // eigener Server: die Bremse gilt je Adresse und würde sonst die übrigen Tests treffen
    const own = createGameServer();
    await new Promise<void>((resolve) => own.httpServer.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(own.httpServer.address() as AddressInfo).port}`;
    const d = await new Device(`rater-${++counter}-test`, base).ready();
    let answer;
    for (let i = 0; i < 25; i++) answer = await d.emit('room:join', { name: 'X', code: `ZZ${String.fromCharCode(65 + (i % 20))}Z` });
    assert.deepEqual(answer, { ok: false, error: 'Zu viele Versuche – bitte warte einen Moment.' });
    // auch ein richtiger Code hilft jetzt erst einmal nicht
    const anna = await new Device(`rater-${++counter}-test`, base).ready();
    const created = await anna.emit('room:create', { name: 'Anna', game: 'wuerfel' });
    const code = (created as { code: string }).code;
    assert.deepEqual(await d.emit('room:join', { name: 'X', code }), { ok: false, error: 'Zu viele Versuche – bitte warte einen Moment.' });
    d.socket.disconnect();
    anna.socket.disconnect();
    own.io.close();
    await new Promise((resolve) => own.httpServer.close(resolve));
  });

  test('Verbindungen je Adresse sind begrenzt – gleichzeitig und pro Minute', async () => {
    const serve = async (options: Parameters<typeof createGameServer>[0]) => {
      const own = createGameServer(options);
      await new Promise<void>((resolve) => own.httpServer.listen(0, '127.0.0.1', resolve));
      return { own, base: `http://127.0.0.1:${(own.httpServer.address() as AddressInfo).port}` };
    };
    const refused = (base: string) => new Promise<string>((resolve) => {
      const d = new Device(`flut-${++counter}-test`, base);
      d.socket.once('connect_error', (e: Error) => resolve(e.message));
      d.socket.once('connect', () => resolve('verbunden'));
    });

    // gleichzeitig: die dritte Verbindung wird abgewiesen, bis eine frei wird
    const a = await serve({ maxConnectionsPerIp: 2 });
    const first = await new Device(`flut-${++counter}-test`, a.base).ready();
    await new Device(`flut-${++counter}-test`, a.base).ready();
    assert.match(await refused(a.base), /Zu viele Verbindungen/);
    first.socket.disconnect();
    const deadline = Date.now() + 2000;
    let again = '';
    while (again !== 'verbunden' && Date.now() < deadline) again = await refused(a.base);
    assert.equal(again, 'verbunden');
    a.own.io.close();
    await new Promise((resolve) => a.own.httpServer.close(resolve));

    // pro Minute: auch wer immer wieder trennt und neu verbindet, wird gebremst
    const b = await serve({ maxConnectsPerMinute: 3 });
    for (let i = 0; i < 3; i++) (await new Device(`flut-${++counter}-test`, b.base).ready()).socket.disconnect();
    assert.match(await refused(b.base), /Zu viele Verbindungen/);
    b.own.io.close();
    await new Promise((resolve) => b.own.httpServer.close(resolve));
  });

  test('IPv6: wechselnde Adressen aus demselben Netz teilen sich die Grenze', async () => {
    const own = createGameServer({ maxConnectionsPerIp: 2 });
    await new Promise<void>((resolve) => own.httpServer.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(own.httpServer.address() as AddressInfo).port}`;
    const from = (ip: string) => new Promise<string>((resolve) => {
      const socket = connect(base, {
        auth: { clientId: `netz-${++counter}-test` }, transports: ['websocket'], forceNew: true, reconnection: false,
        extraHeaders: { 'x-forwarded-for': ip },
      });
      sockets.push(socket);
      socket.once('connect_error', (e: Error) => resolve(e.message));
      socket.once('app:hello', () => resolve('verbunden'));
    });
    assert.equal(await from('2001:db8:1:2::1'), 'verbunden');
    assert.equal(await from('2001:db8:1:2::2'), 'verbunden');
    assert.match(await from('2001:db8:1:2:abcd::3'), /Zu viele Verbindungen/);
    assert.equal(await from('2001:db8:1:3::1'), 'verbunden', 'anderes Netz');
    own.io.close();
    await new Promise((resolve) => own.httpServer.close(resolve));
  });

  test('übergroße Nachrichten und Unsinn werden abgewiesen', async () => {
    const { host } = await roomWith('Anna');
    assert.equal((await host.emit('game:addSeat', { name: { toString: 1 } })).ok, false);
    assert.deepEqual(await host.emit('game:setting', { id: '__proto__', value: 1 }), { ok: false, error: 'Diese Einstellung gibt es nicht.' });
    assert.deepEqual(await host.emit('game:start'), { ok: true });
    for (const payload of [null, 7, 'roll', { type: '__proto__' }, { type: 'hold', index: 1e9 }, { type: 'score', category: 'constructor' }]) {
      assert.equal((await host.emit('game:move', payload)).ok, false, JSON.stringify(payload));
    }
    const big = await device('gross');
    big.socket.emit('room:create', { name: 'x'.repeat(200_000) });
    await new Promise<void>((resolve) => big.socket.once('disconnect', () => resolve()));
  });
});

describe('Verbindung', () => {
  test('Server nennt seine Version (für automatisches Neuladen nach Updates)', async () => {
    const d = await device();
    const deadline = Date.now() + 2000;
    while (!d.hello && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(d.hello, { build: 'test-build', id: d.pub });
  });

  test('ohne gültige Geräte-ID wird abgelehnt', async () => {
    const socket = connect(url, { auth: { clientId: 'x' }, transports: ['websocket'], forceNew: true, reconnection: false });
    sockets.push(socket);
    const err = await new Promise<Error>((resolve) => socket.once('connect_error', resolve));
    assert.match(err.message, /Geräte-ID/);
  });

  test('Aktionen ohne Raum oder ohne Callback bringen den Server nicht durcheinander', async () => {
    const d = await device();
    assert.deepEqual(await d.emit('game:move', { type: 'roll' }), { ok: false, error: 'Du bist in keinem Raum.' });
    d.socket.emit('room:create', { name: 'Ohne Ack' }); // kein Callback → wird ignoriert
    d.socket.emit('game:move', null);
    d.socket.emit('room:leave');
    assert.deepEqual(await d.emit('game:move', 'kein Objekt'), { ok: false, error: 'Du bist in keinem Raum.' });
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
    assert.deepEqual(state.players, [{ id: d.pub, name: 'Anna', connected: true }]);
    assert.equal(state.game.seats[0].name, 'Anna');
    assert.equal(state.game.seats[0].ownerId, d.pub);
  });

  test('Fehler beim Erstellen und Beitreten', async () => {
    const d = await device();
    assert.deepEqual(await d.emit('room:create', { name: '' }), { ok: false, error: 'Bitte gib deinen Namen ein.' });
    assert.deepEqual(await d.emit('room:create', { name: 'A', game: 'schach' }), { ok: false, error: 'Dieses Spiel gibt es nicht.' });
    assert.deepEqual(await d.emit('room:join', { name: 'A', code: 'QQQQ' }), { ok: false, error: 'Diesen Raum gibt es nicht (mehr).', gone: true });
    const { code } = await roomWith('Anna');
    assert.deepEqual(await d.emit('room:join', { name: ' ', code }), { ok: false, error: 'Bitte gib deinen Namen ein.' });
    assert.deepEqual(await d.emit('room:create', { name: 'A', game: 'wuerfel', mode: 'turnier' }), { ok: false, error: 'Diese Spielart gibt es für dieses Spiel nicht.' });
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
    assert.deepEqual(await d.emit('room:join', { code: code.toLowerCase(), name: 'Ben' }), { ok: true, code, game: 'wuerfel' });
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
    assert.deepEqual(s.game.seats.map((seat) => [seat.name, seat.ownerId]), [['Anna', host.pub], ['Oma', host.pub]]);
  });

  test('Reihenfolge: beim Start ausgelost – oder fest wie in der Liste, die die Spielleitung umstellt', async () => {
    const own = createGameServer({ seatOrder: () => 0, dataDir: null });
    await new Promise<void>((resolve) => own.httpServer.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(own.httpServer.address() as AddressInfo).port}`;
    const d = await new Device(`reihe-${++counter}-test`, url).ready();
    await d.emit('room:create', { game: 'flickenland', mode: 'local', name: 'Anna' });
    for (const name of ['Anna', 'Ben', 'Carla']) await d.emit('game:addSeat', { name });
    const names = (st: { game: { seats: { name: string }[] } }) => st.game.seats.map((seat) => seat.name).join();
    let s = await d.waitFor((st) => st.game.seats.length === 3);
    assert.equal(s.game.fixedOrder, false, 'Vorgabe: auslosen');
    assert.deepEqual(await d.emit('game:start'), { ok: true });
    s = await d.waitFor((st) => st.game.phase === 'playing');
    assert.equal(names(s), 'Ben,Carla,Anna', 'beim Start gemischt');
    assert.equal(s.game.currentSeatId, s.game.seats[0].id);
    // feste Reihenfolge: bleibt, wie die Liste steht
    await d.emit('game:end');
    await d.emit('game:restart');
    s = await d.waitFor((st) => st.game.phase === 'setup');
    assert.equal((await d.emit('game:moveSeat', { seatId: s.game.seats[2].id, by: 1 })).ok, false, 'hinter dem Ende ist nichts');
    assert.deepEqual(await d.emit('game:order', { fixed: true }), { ok: true });
    assert.deepEqual(await d.emit('game:moveSeat', { seatId: s.game.seats[2].id, by: -1 }), { ok: true });
    assert.deepEqual(await d.emit('game:start'), { ok: true });
    s = await d.waitFor((st) => st.game.phase === 'playing');
    assert.equal(s.game.fixedOrder, true);
    assert.equal(names(s), 'Ben,Anna,Carla');
    assert.equal((await d.emit('game:order', { fixed: false })).ok, false, 'nur vor dem Start');
    d.close();
    own.lobby.stop();
    own.io.close();
    await new Promise((resolve) => own.httpServer.close(resolve));
  });

  test('umbenennen, entfernen, auslosen', async () => {
    const { host } = await roomWith('Anna', 'Ben');
    const seats = (await host.waitFor((s) => s.game.seats.length === 2)).game.seats;
    assert.deepEqual(await host.emit('game:renameSeat', { seatId: seats[1].id, name: 'Benni' }), { ok: true });
    assert.deepEqual(await host.emit('game:order', { fixed: true }), { ok: true });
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
    assert.deepEqual(await host.emit('room:join', { code, name: 'Anna' }), { ok: true, code, game: 'wuerfel' });
    const s = await host.waitFor((st) => st.players.length === 1);
    assert.equal(s.game.seats.length, 1);
  });
});

describe('Spielleitung', () => {
  test('wer den Raum eröffnet, leitet: nur die Spielleitung startet, lost aus, holt Computer dazu', async () => {
    const { host, guests } = await roomWith('Anna', 'Ben');
    const [ben] = guests;
    assert.equal((await ben.waitFor((s) => s.game.seats.length === 2)).hostId, host.pub);
    const denied = { ok: false, error: 'Das kann nur die Spielleitung.' };
    assert.deepEqual(await ben.emit('game:start'), denied);
    assert.deepEqual(await ben.emit('game:order', { fixed: true }), denied);
    assert.deepEqual(await ben.emit('game:addBot'), denied);
    // Eigene Plätze darf jede/r verwalten, fremde nicht
    const seats = ben.state!.game.seats;
    const annaSeat = seats.find((x) => x.ownerId === host.pub)!;
    const benSeat = seats.find((x) => x.ownerId === ben.pub)!;
    assert.deepEqual(await ben.emit('game:renameSeat', { seatId: annaSeat.id, name: 'Oma' }), denied);
    assert.deepEqual(await ben.emit('game:removeSeat', { seatId: annaSeat.id }), denied);
    assert.deepEqual(await ben.emit('game:renameSeat', { seatId: benSeat.id, name: 'Benni' }), { ok: true });
    assert.deepEqual(await host.emit('game:renameSeat', { seatId: benSeat.id, name: 'Benjamin' }), { ok: true });
    assert.deepEqual(await host.emit('game:start'), { ok: true });
    await ben.waitFor((s) => s.game.phase === 'playing');
  });

  test('Spielleitung entfernt ein Gerät: Plätze weg, Gerät bekommt Bescheid und kommt nicht wieder rein', async () => {
    const { host, guests, code } = await roomWith('Anna', 'Ben', 'Carla');
    const [ben, carla] = guests;
    await ben.emit('game:addSeat', { name: 'Bens Freund' });
    await host.waitFor((s) => s.game.seats.length === 4);
    assert.deepEqual(await carla.emit('room:kick', { playerId: ben.pub }), { ok: false, error: 'Das kann nur die Spielleitung.' });
    assert.equal((await host.emit('room:kick', { playerId: host.pub })).ok, false, 'nicht sich selbst');

    const kicked = new Promise<{ code: string }>((resolve) => ben.socket.once('room:kicked', resolve));
    assert.deepEqual(await host.emit('room:kick', { playerId: ben.pub }), { ok: true });
    assert.deepEqual(await kicked, { code });
    const s = await carla.waitFor((st) => st.game.seats.length === 2, 'Plätze von Ben entfernt');
    assert.deepEqual(s.players.map((p) => p.name), ['Anna', 'Carla']);
    // Ben bekommt keine Zustände mehr und darf nicht wieder beitreten
    const seen = ben.states.length;
    assert.deepEqual(await ben.emit('room:join', { code, name: 'Ben' }), { ok: false, error: 'Die Spielleitung hat dich aus diesem Raum entfernt.' });
    assert.equal((await ben.emit('game:addSeat', { name: 'X' })).ok, false);
    await host.emit('game:order', { fixed: true });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(ben.states.length, seen);
  });

  test('Spielleitung geht weiter, wenn sie den Raum verlässt; ist sie offline, dürfen die anderen', async () => {
    const { host, guests } = await roomWith('Anna', 'Ben', 'Carla');
    const [ben, carla] = guests;
    await carla.waitFor((s) => s.players.length === 3);
    // Offline: niemand sitzt fest
    host.close();
    await ben.waitFor((s) => s.players.some((p) => p.id === host.pub && !p.connected), 'Anna offline');
    assert.deepEqual(await ben.emit('game:order', { fixed: true }), { ok: true });
    // … aber die Vertretung sperrt niemanden aus: weder die Spielleitung noch andere
    for (const playerId of [host.pub, carla.pub]) {
      assert.deepEqual(await ben.emit('room:kick', { playerId }), { ok: false, error: 'Das kann nur die Spielleitung.' });
    }
    // Verlassen: Leitung geht an das nächste Gerät
    ben.socket.emit('room:leave');
    const s = await carla.waitFor((st) => st.players.length === 2, 'Ben weg');
    assert.equal(s.hostId, host.pub, 'Anna bleibt Spielleitung, solange sie nur offline ist');
    const anna = await new Device(host.id).ready();
    await anna.emit('room:join', { code: s.code, name: 'Anna' });
    await carla.waitFor((st) => st.players.every((p) => p.connected));
    assert.deepEqual(await carla.emit('game:order', { fixed: true }), { ok: false, error: 'Das kann nur die Spielleitung.' });
    anna.socket.emit('room:leave');
    assert.equal((await carla.waitFor((st) => st.players.length === 1)).hostId, carla.pub);
    assert.deepEqual(await carla.emit('game:start'), { ok: true });
  });
});

describe('Einundzwanzig über den Server', () => {
  test('Spielleitung stellt die Spieldauer ein und beendet ein offenes Spiel; alle setzen gleichzeitig', async () => {
    const host = await device('host');
    const created = await host.emit('room:create', { name: 'Anna', game: 'einundzwanzig' });
    const code = (created as { code: string }).code;
    const ben = await device('gast');
    await ben.emit('room:join', { code, name: 'Ben' });
    await host.waitFor((s) => s.game.seats.length === 2);
    const denied = { ok: false, error: 'Das kann nur die Spielleitung.' };
    assert.deepEqual(await ben.emit('game:setting', { id: 'rounds', value: 0 }), denied);
    assert.deepEqual(await host.emit('game:setting', { id: 'rounds', value: 7 }), { ok: false, error: 'Diesen Wert gibt es nicht.' });
    assert.deepEqual(await host.emit('game:setting', { id: 'rounds', value: 0 }), { ok: true });
    await ben.waitFor((s) => (s.game as unknown as { settings: { rounds: number } }).settings.rounds === 0, 'Einstellung');
    assert.deepEqual(await host.emit('game:start'), { ok: true });
    const seats = (await ben.waitFor((s) => s.game.phase === 'playing')).game.seats;
    const annaSeat = seats.find((x) => x.ownerId === host.pub)!.id;
    const benSeat = seats.find((x) => x.ownerId === ben.pub)!.id;
    // Ben setzt für sich, nicht für Anna
    assert.deepEqual(await ben.emit('game:move', { type: 'bet', seatId: annaSeat, amount: 10 }), { ok: false, error: 'Gerade ist jemand anderes dran.' });
    assert.deepEqual(await ben.emit('game:move', { type: 'bet', seatId: benSeat, amount: 5 }), { ok: true });
    assert.deepEqual(await ben.emit('game:end'), denied);
    assert.deepEqual(await host.emit('game:end'), { ok: true });
    const done = await ben.waitFor((s) => s.game.phase === 'finished');
    assert.deepEqual(done.game.ranking.map((r) => r.total), [75, 75], 'Einsatz zurück');
  });

  test('nach der Abrechnung bleibt das Ergebnis liegen, bis ein Gerät mit eigenem Platz „Nächste Runde“ wählt', async () => {
    const host = await device('host');
    const created = await host.emit('room:create', { name: 'Anna', game: 'einundzwanzig' });
    const code = (created as { code: string }).code;
    const ben = await device('gast');
    await ben.emit('room:join', { code, name: 'Ben' });
    await host.waitFor((s) => s.game.seats.length === 2);
    await host.emit('game:start');
    const seats = (await ben.waitFor((s) => s.game.phase === 'playing')).game.seats;
    const annaSeat = seats.find((x) => x.ownerId === host.pub)!.id;
    const benSeat = seats.find((x) => x.ownerId === ben.pub)!.id;
    // Geber bekommt Blackjack: mit dem letzten Einsatz ist die Runde sofort vorbei
    (server.rooms.get(code)!.game as EinundzwanzigGame).stackShoe(['10♠', '10♥', 'K♦', '7♣', '9♥', 'A♠']);
    assert.deepEqual(await host.emit('game:move', { type: 'bet', seatId: annaSeat, amount: 5 }), { ok: true });
    assert.deepEqual(await ben.emit('game:move', { type: 'bet', seatId: benSeat, amount: 5 }), { ok: true });
    type Table = { stage: string; round: number; dealer: { cards: string[]; blackjack: boolean }; players: Record<string, { chips: number; hands: unknown[] }>; waitingFor: string[] };
    const table = (s: { game: unknown }) => s.game as Table;
    const result = table(await host.waitFor((s) => table(s).stage === 'result'));
    assert.equal(result.dealer.blackjack, true);
    assert.equal(result.round, 1);
    assert.deepEqual(result.waitingFor, []);
    assert.equal(result.players[annaSeat].chips, 70);
    assert.equal(result.players[annaSeat].hands.length, 1);
    // Ein verspäteter zweiter Einsatz (Doppeltipp) wird nicht für die nächste Runde verbucht
    assert.equal((await host.emit('game:move', { type: 'bet', seatId: annaSeat, amount: 5 })).ok, false);
    // Auch nach einer Weile räumt der Server nicht von selbst ab
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(table(host.state!).stage, 'result');
    // Weiter geht es nur für einen eigenen Platz
    assert.deepEqual(await ben.emit('game:move', { type: 'next', seatId: annaSeat }), { ok: false, error: 'Gerade ist jemand anderes dran.' });
    assert.deepEqual(await ben.emit('game:move', { type: 'next', seatId: benSeat }), { ok: true });
    const betting = table(await host.waitFor((s) => table(s).stage === 'betting'));
    assert.equal(betting.round, 2);
    assert.deepEqual(betting.dealer.cards, []);
    assert.deepEqual(betting.players[annaSeat].hands, []);
    assert.deepEqual(betting.waitingFor, [annaSeat, benSeat]);
    assert.equal(betting.players[annaSeat].chips, 70, 'genau ein Einsatz verloren');
  });

  test('alleine: nur du gegen den Geber – Mitspieler gibt es hier nicht', async () => {
    const host = await device('host');
    await host.emit('room:create', { name: 'Anna', game: 'einundzwanzig', mode: 'alone' });
    const s = await host.waitFor((st) => st.game.seats.length === 1);
    assert.equal(s.game.seats[0].bot, false);
    const alone = { ok: false, error: 'Hier spielst du allein – für Mitspieler wähle eine andere Spielart.' };
    assert.deepEqual(await host.emit('game:addBot'), alone);
    assert.deepEqual(await host.emit('game:addSeat', { name: 'Ben' }), alone);
    const guest = await device('gast');
    assert.equal((await guest.emit('room:join', { code: s.code, name: 'Ben' })).ok, false, 'niemand kann beitreten');
    assert.deepEqual(await host.emit('game:start'), { ok: true });
  });

  test('gegen den Computer: bei jedem Spiel sitzt ein Computer mit am Tisch', async () => {
    for (const game of ['wuerfel', 'einundzwanzig', 'muenzschieber', 'schiffe', 'flickenland']) {
      const host = await device('host');
      await host.emit('room:create', { name: 'Anna', game, mode: 'solo' });
      const s = await host.waitFor((st) => st.game.seats.length === 2);
      assert.deepEqual(s.game.seats.map((seat) => seat.bot), [false, true], game);
    }
  });
});

describe('Spielzüge', () => {
  test('ganzer Zug: würfeln, halten, nochmal würfeln, eintragen', async () => {
    const { host, guests } = await roomWith('Anna', 'Ben');
    const [ben] = guests;
    assert.deepEqual(await host.emit('game:start'), { ok: true });
    await ben.waitFor((s) => s.game.phase === 'playing');

    dice.push(6, 6, 1, 2, 3);
    assert.deepEqual(await host.emit('game:move', { type: 'roll' }), { ok: true });
    let s = await ben.waitFor((st) => st.game.turn?.rollsUsed === 1, 'Ben sieht den Wurf');
    assert.deepEqual(s.game.turn!.dice, [6, 6, 1, 2, 3]);

    await host.emit('game:move', { type: 'hold', index: 0 });
    await host.emit('game:move', { type: 'hold', index: 1 });
    dice.push(6, 4, 5);
    await host.emit('game:move', { type: 'roll' });
    s = await ben.waitFor((st) => st.game.turn?.rollsUsed === 2);
    assert.deepEqual(s.game.turn!.dice, [6, 6, 6, 4, 5]);
    assert.deepEqual(s.game.turn!.held, [true, true, false, false, false]);
    assert.equal(s.game.turn!.options.dreierpasch, 27);

    assert.deepEqual(await host.emit('game:move', { type: 'score', category: 'dreierpasch' }), { ok: true });
    s = await ben.waitFor((st) => st.game.lastAction !== null);
    assert.equal(s.game.sheets[s.game.seats[0].id].sheet.dreierpasch, 27);
    assert.equal(s.game.turn!.seatId, s.game.seats[1].id, 'jetzt ist Ben dran');
    assert.deepEqual(s.game.lastAction, { seq: 1, seatId: s.game.seats[0].id, category: 'dreierpasch', points: 27, joker: false, bonus: 0 });
  });

  test('nur das Gerät, das dran ist, darf würfeln, halten und eintragen', async () => {
    const { host, guests } = await roomWith('Anna', 'Ben');
    const [ben] = guests;
    await host.emit('game:start');
    const notYourTurn = { ok: false, error: 'Gerade ist jemand anderes dran.' };
    assert.deepEqual(await ben.emit('game:move', { type: 'roll' }), notYourTurn);
    dice.push(1, 1, 1, 1, 2);
    await host.emit('game:move', { type: 'roll' });
    assert.deepEqual(await ben.emit('game:move', { type: 'hold', index: 0 }), notYourTurn);
    assert.deepEqual(await ben.emit('game:move', { type: 'score', category: 'einser' }), notYourTurn);
    // Fremde Geräte ohne Platz dürfen auch nicht
    const stranger = await device();
    await stranger.emit('room:join', { code: (await host.waitFor(() => true)).code, name: 'Zuschauer' });
    assert.deepEqual(await stranger.emit('game:move', { type: 'score', category: 'einser' }), notYourTurn);
  });

  test('Regelverstöße kommen als Fehlermeldung zurück', async () => {
    const { host } = await roomWith('Anna');
    assert.deepEqual(await host.emit('game:move', { type: 'roll' }), { ok: false, error: 'Das Spiel läuft nicht.' });
    await host.emit('game:start');
    assert.deepEqual(await host.emit('game:move', { type: 'score', category: 'chance' }), { ok: false, error: 'Erst würfeln, dann eintragen.' });
    assert.deepEqual(await host.emit('game:move', { type: 'hold', index: 0 }), { ok: false, error: 'Erst würfeln, dann halten.' });
    dice.push(2, 2, 2, 2, 2);
    await host.emit('game:move', { type: 'roll' });
    assert.deepEqual(await host.emit('game:move', { type: 'score', category: 'quatsch' }), { ok: false, error: 'Unbekanntes Feld.' });
    assert.deepEqual(await host.emit('game:move', { type: 'hold', index: 9 }), { ok: false, error: 'Ungültiger Würfel.' });
    assert.deepEqual(await host.emit('game:addSeat', { name: 'Spät' }), { ok: false, error: 'Das Spiel läuft bereits.' });
  });

  test('Spieler offline → niemand übernimmt, alle warten; zurück mit gleicher ID → wieder am Platz', async () => {
    const { host, guests, code } = await roomWith('Anna', 'Ben');
    const [ben] = guests;
    await host.emit('game:start');
    dice.push(3, 3, 3, 3, 3);
    await host.emit('game:move', { type: 'roll' });
    await host.emit('game:move', { type: 'score', category: 'fuenferpasch' });

    // Ben verliert die Verbindung, während er dran ist
    ben.close();
    let s = await host.waitFor((st) => st.players.find((p) => p.id === ben.pub)?.connected === false, 'Ben offline');
    assert.equal(s.game.seats[1].ownerConnected, false);
    assert.deepEqual(s.game.away, [s.game.seats[1].id], 'alle warten auf Ben');
    assert.deepEqual(await host.emit('game:move', { type: 'roll' }), { ok: false, error: 'Gerade ist jemand anderes dran.' }, 'Anna würfelt nicht für Ben');

    // Ben kommt mit gleicher Geräte-ID zurück
    const benAgain = await new Device(ben.id).ready();
    assert.deepEqual(await benAgain.emit('room:join', { code, name: 'Ben' }), { ok: true, code, game: 'wuerfel' });
    s = await benAgain.waitFor((st) => st.game.seats[1].ownerConnected);
    assert.equal(s.game.seats.length, 2, 'kein zusätzlicher Platz');
    assert.deepEqual(s.game.away, [], 'Ben ist zurück');
    dice.push(1, 2, 3, 4, 5);
    assert.deepEqual(await benAgain.emit('game:move', { type: 'roll' }), { ok: true });
    assert.deepEqual(await host.emit('game:move', { type: 'score', category: 'grosseStrasse' }), { ok: false, error: 'Gerade ist jemand anderes dran.' });
    assert.deepEqual(await benAgain.emit('game:move', { type: 'score', category: 'grosseStrasse' }), { ok: true });
  });

  test('hängt die Partie an jemandem, der weg ist, darf jede Person im Raum sie beenden – sonst nur die Leitung', async () => {
    const { host, guests } = await roomWith('Anna', 'Ben');
    const [ben] = guests;
    await host.emit('game:start');
    // Anna ist dran und da: Ben darf nicht beenden
    assert.equal((await ben.emit('game:end')).ok, false);
    host.close();
    const s = await ben.waitFor((st) => st.game.away.length === 1, 'alle warten auf Anna');
    assert.deepEqual(s.game.away, [s.game.seats[0].id]);
    assert.deepEqual(await ben.emit('game:end'), { ok: true });
    assert.equal((await ben.waitFor((st) => st.game.phase !== 'playing')).game.phase, 'finished');
  });

  test('veraltete Seite (andere Version als der Server): Züge werden abgelehnt, bis sie aktualisiert ist – verlassen geht', async () => {
    const { host, guests, code } = await roomWith('Anna', 'Ben');
    await host.emit('game:start');
    host.close();
    await guests[0].waitFor((st) => st.players.find((p) => p.id === host.pub)?.connected === false, 'Anna offline');
    // Anna kommt mit einer Seite zurück, die vor dem Update geladen wurde
    const old = new Device(host.id, url, code, 'alte-version');
    await old.ready();
    const refused = await old.emit('game:move', { type: 'roll' });
    assert.equal(refused.ok, false);
    assert.equal((refused as { outdated?: boolean }).outdated, true);
    assert.match(refused.error ?? '', /neue Version/);
    assert.equal(guests[0].state!.game.turn?.rollsUsed, 0, 'nichts ist passiert');
    old.close();
    await guests[0].waitFor((st) => st.players.find((p) => p.id === host.pub)?.connected === false, 'Anna lädt neu');
    // Nach dem Aktualisieren (gleiche Version wie der Server) geht es weiter
    const fresh = new Device(host.id, url, code, 'test-build');
    await fresh.ready();
    dice.push(2, 2, 2, 2, 2);
    assert.deepEqual(await fresh.emit('game:move', { type: 'roll' }), { ok: true });
    // Wer nicht aktualisieren will, kann den Raum trotzdem verlassen
    const stale = new Device(guests[0].id, url, code, 'alte-version');
    await stale.ready();
    stale.socket.emit('room:leave');
    await fresh.waitFor((st) => !st.players.some((p) => p.id === guests[0].pub), 'Ben ist gegangen');
  });

  test('Wiederverbinden mit Raumcode: sofort wieder im Raum, Spielzug ohne erneutes Beitreten', async () => {
    const { host, guests, code } = await roomWith('Anna', 'Ben');
    await host.emit('game:start');
    host.close();
    await guests[0].waitFor((st) => st.players.find((p) => p.id === host.pub)?.connected === false, 'Anna offline');
    // Direkt nach dem Verbinden würfeln – ohne room:join (wie nach einem App-Wechsel)
    const back = new Device(host.id, url, code);
    dice.push(4, 4, 4, 4, 4);
    const rolled = back.emit('game:move', { type: 'roll' });
    await back.ready();
    assert.deepEqual(await rolled, { ok: true });
    const s = await guests[0].waitFor((st) => st.game.turn?.rollsUsed === 1);
    assert.equal(s.players.find((p) => p.id === host.pub)?.connected, true);
  });

  test('Wiederverbinden mit fremdem Raumcode bringt ein unbekanntes Gerät nicht hinein', async () => {
    const { code } = await roomWith('Anna');
    const stranger = await new Device(`fremd-${++counter}-test`, url, code).ready();
    assert.deepEqual(await stranger.emit('game:start'), { ok: false, error: 'Du bist in keinem Raum.' });
  });

  test('zwei Tabs mit gleicher Geräte-ID: ein Tab zu → Gerät bleibt online', async () => {
    const { host, guests, code } = await roomWith('Anna', 'Ben');
    const secondTab = await new Device(guests[0].id).ready();
    await secondTab.emit('room:join', { code, name: 'Ben' });
    guests[0].close();
    await new Promise((r) => setTimeout(r, 100));
    const s = await host.waitFor(() => true);
    assert.equal(s.players.find((p) => p.id === guests[0].pub)?.connected, true);
  });

  test('komplettes Spiel bis zur Wertung und neue Runde', async () => {
    const { host } = await roomWith('Solo');
    await host.emit('game:start');
    for (let round = 0; round < 13; round++) {
      dice.push(6, 6, 6, 6, 6);
      assert.deepEqual(await host.emit('game:move', { type: 'roll' }), { ok: true });
      const s = await host.waitFor((st) => st.game.turn?.rollsUsed === 1);
      const [first] = Object.keys(s.game.turn!.options);
      assert.deepEqual(await host.emit('game:move', { type: 'score', category: first }), { ok: true });
    }
    const end = await host.waitFor((st) => st.game.phase === 'finished');
    assert.equal(end.game.turn, null);
    assert.deepEqual(await host.emit('game:restart'), { ok: true });
    const again = await host.waitFor((st) => st.game.phase === 'setup');
    assert.deepEqual(again.game.seats.map((seat) => seat.name), ['Solo']);
  });
});

describe('Spielarten', () => {
  // Eigener Server mit echtem Zufall und schnellem Computer – der Computer würfelt selbst.
  const fast = createGameServer({ botDelayMs: 5, seatOrder: (_min, max) => max - 1 });
  let fastUrl = '';
  before(async () => {
    await new Promise<void>((resolve) => fast.httpServer.listen(0, '127.0.0.1', resolve));
    fastUrl = `http://127.0.0.1:${(fast.httpServer.address() as AddressInfo).port}`;
  });
  after(async () => {
    fast.lobby.stop();
    fast.io.close();
    await new Promise((resolve) => fast.httpServer.close(resolve));
  });
  const fastDevice = () => new Device(`schnell-${++counter}-test`, fastUrl).ready();

  test('gegen den Computer: ein Computer-Gegner sitzt schon am Tisch und spielt selbst', async () => {
    const d = await fastDevice();
    const res = await d.emit('room:create', { game: 'wuerfel', mode: 'solo', name: 'Tobi' });
    assert.equal(res.ok, true);
    let s = await d.waitFor((st) => st.game.seats.length === 2);
    assert.deepEqual(s.game.seats.map((seat) => [seat.name, seat.bot]), [['Tobi', false], ['Robbi', true]]);
    assert.deepEqual(await d.emit('game:addBot'), { ok: true });
    await d.waitFor((st) => st.game.seats.length === 3);
    assert.deepEqual(await d.emit('game:start'), { ok: true });

    await d.emit('game:move', { type: 'roll' });
    s = await d.waitFor((st) => !!st.game.turn && st.game.turn.rollsUsed === 1);
    await d.emit('game:move', { type: 'score', category: Object.keys(s.game.turn!.options)[0] });

    // Beide Computer spielen ihren Zug, dann ist Tobi wieder dran
    s = await d.waitFor((st) => st.game.lastAction?.seatId === st.game.seats[2].id, 'Computer haben gezogen', 5000);
    assert.equal(s.game.currentSeatId, s.game.seats[0].id);
    for (const seat of s.game.seats) assert.equal(Object.keys(s.game.sheets[seat.id].sheet).length, 1, seat.name);
  });

  test('Münzschieber: drei Einwürfe, dann wirft der Computer selbst ein und gibt den Zug zurück', async () => {
    const d = await fastDevice();
    await d.emit('room:create', { game: 'muenzschieber', mode: 'solo', name: 'Tobi' });
    await d.waitFor((st) => st.game.seats.length === 2);
    assert.deepEqual(await d.emit('game:start'), { ok: true });
    type Drop = { seq: number; seatId: string; gain: number; recording: { frames: number[][] } };
    type Coins = { lastDrop: Drop | null; players: Record<string, { coins: number }>; dropsLeft: number };
    for (let i = 0; i < 3; i++) assert.deepEqual(await d.emit('game:move', { type: 'drop', x: 0.3 + i * 0.2 }), { ok: true });
    const s = await d.waitFor((st) => (st.game as unknown as Coins).lastDrop?.seatId === st.game.seats[1].id
      && st.game.currentSeatId === st.game.seats[0].id, 'Computer hat dreimal eingeworfen', 8000);
    const game = s.game as unknown as Coins;
    assert.equal(game.dropsLeft, 3);
    assert.ok(game.lastDrop!.recording.frames.length > 10, 'Aufzeichnung für die Wiedergabe');
    assert.deepEqual(await d.emit('game:move', { type: 'drop', x: 'mitte' }), { ok: false, error: 'Wohin soll die Münze?' });
  });

  test('Münzschieber online: alle Geräte bekommen dieselbe Lage und dieselbe Aufzeichnung', async () => {
    const anna = await device();
    const created = await anna.emit('room:create', { name: 'Anna', game: 'muenzschieber' });
    const code = (created as { code: string }).code;
    const ben = await device('gast');
    assert.deepEqual(await ben.emit('room:join', { code, name: 'Ben' }), { ok: true, code, game: 'muenzschieber' });
    await anna.waitFor((st) => st.game.seats.length === 2);
    assert.deepEqual(await anna.emit('game:start'), { ok: true });
    type Shared = { lastDrop: { seq: number; at: number; recording: { start: number } } | null; coins: number[][]; now: number; players: unknown };
    for (let i = 1; i <= 3; i++) {
      assert.deepEqual(await anna.emit('game:move', { type: 'drop', x: 0.2 + i * 0.2 }), { ok: true });
      const [a, b] = await Promise.all([anna, ben].map((d) => d.waitFor((st) => (st.game as unknown as Shared).lastDrop?.seq === i)));
      const ga = a.game as unknown as Shared;
      const gb = b.game as unknown as Shared;
      // gerechnet wird nur auf dem Server – beide spielen exakt dieselben Bilder ab und landen bei derselben Lage
      assert.deepEqual(ga.lastDrop, gb.lastDrop);
      assert.deepEqual(ga.coins, gb.coins);
      assert.deepEqual(ga.players, gb.players);
      // gemeinsame Uhr: Einwurf und Ansicht tragen die Serverzeit, der Schieber hängt an ihr
      assert.ok(Math.abs(ga.lastDrop!.at - Date.now()) < 2000);
      assert.ok(ga.now >= ga.lastDrop!.at);
      assert.ok(Math.abs(((ga.lastDrop!.at / 1000) % 2.4) - ga.lastDrop!.recording.start) < 0.01);
    }
  });

  test('während der Computer dran ist, darf niemand ziehen', async () => {
    const slow = createGameServer({ botDelayMs: 60_000 });
    await new Promise<void>((resolve) => slow.httpServer.listen(0, '127.0.0.1', resolve));
    const d = await new Device(`langsam-${++counter}-test`, `http://127.0.0.1:${(slow.httpServer.address() as AddressInfo).port}`).ready();
    await d.emit('room:create', { game: 'wuerfel', mode: 'solo', name: 'Tobi' });
    const s = await d.waitFor((st) => st.game.seats.length === 2);
    await d.emit('game:order', { fixed: true }); // sonst wird beim Start ausgelost – Reihenfolge erzwingen:
    await d.emit('game:removeSeat', { seatId: s.game.seats[0].id });
    await d.emit('game:addSeat', { name: 'Tobi' });
    await d.waitFor((st) => st.game.seats[0]?.bot === true && st.game.seats.length === 2);
    assert.deepEqual(await d.emit('game:start'), { ok: true });
    assert.deepEqual(await d.emit('game:move', { type: 'roll' }), { ok: false, error: 'Der Computer ist gerade dran.' });
    d.close();
    slow.lobby.stop();
    slow.io.close();
    await new Promise((resolve) => slow.httpServer.close(resolve));
  });

  test('zusammen an einem Gerät: kein Name nötig, Personen werden am Gerät eingetragen', async () => {
    const d = await fastDevice();
    const res = await d.emit('room:create', { game: 'wuerfel', mode: 'local' });
    assert.equal(res.ok, true);
    let s = await d.waitFor((st) => st.players.length === 1);
    assert.equal(s.game.seats.length, 0, 'noch niemand eingetragen');
    assert.deepEqual(await d.emit('game:addSeat', { name: 'Anna' }), { ok: true });
    assert.deepEqual(await d.emit('game:addSeat', { name: 'Ben' }), { ok: true });
    s = await d.waitFor((st) => st.game.seats.length === 2);
    assert.ok(s.game.seats.every((seat) => seat.ownerId === d.pub));
    assert.deepEqual(await d.emit('game:start'), { ok: true });

    // Andere Geräte können nicht beitreten – das gleiche Gerät aber schon (z. B. nach Neuladen)
    const other = await fastDevice();
    const code = (res as { code: string }).code;
    assert.deepEqual(await other.emit('room:join', { code, name: 'Eve' }), { ok: false, error: 'Dieses Spiel läuft nur auf einem Gerät – hier kann niemand beitreten.' });
    const reload = await new Device(d.id, fastUrl).ready();
    assert.deepEqual(await reload.emit('room:join', { code }), { ok: true, code, game: 'wuerfel' });
  });

  test('gegen den Computer: niemand kann beitreten', async () => {
    const d = await fastDevice();
    const res = await d.emit('room:create', { game: 'wuerfel', mode: 'solo', name: 'Tobi' });
    const other = await fastDevice();
    const join = await other.emit('room:join', { code: (res as { code: string }).code, name: 'Eve' });
    assert.equal(join.ok, false);
  });

  test('Computer pausiert, solange niemand verbunden ist, und macht danach weiter', async () => {
    const paced = createGameServer({ botDelayMs: 150, seatOrder: (_min, max) => max - 1 });
    await new Promise<void>((resolve) => paced.httpServer.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(paced.httpServer.address() as AddressInfo).port}`;
    const d = await new Device(`pause-${++counter}-test`, base).ready();
    const res = await d.emit('room:create', { game: 'wuerfel', mode: 'solo', name: 'Tobi' });
    const code = (res as { code: string }).code;
    await d.emit('game:start');
    await d.emit('game:move', { type: 'roll' });
    const s = await d.waitFor((st) => st.game.turn?.rollsUsed === 1);
    await d.emit('game:move', { type: 'score', category: Object.keys(s.game.turn!.options)[0] });
    d.close(); // Computer wäre jetzt dran – aber niemand schaut zu

    await new Promise((r) => setTimeout(r, 400));
    const view = () => paced.rooms.get(code)!.game.view(new Set()) as unknown as { turn: { rollsUsed: number; seatId: string } };
    assert.equal(view().turn.rollsUsed, 0, 'Computer hat ohne Zuschauer nicht gewürfelt');

    const back = await new Device(d.id, base).ready();
    assert.equal((await back.emit('room:join', { code })).ok, true);
    const after = await back.waitFor((st) => st.game.currentSeatId === st.game.seats[0].id && st.game.lastAction?.seatId === st.game.seats[1].id, 'Computer zieht wieder', 5000);
    assert.equal(Object.keys(after.game.sheets[after.game.seats[1].id].sheet).length, 1);
    back.close();
    paced.lobby.stop();
    paced.io.close();
    await new Promise((resolve) => paced.httpServer.close(resolve));
  });
});

describe('Schiffe versenken über den Server', () => {
  type Board = { ready: boolean; shots: string; ships: { x: number; y: number; size: number; vertical: boolean }[] | null; sunk: unknown[] };
  const boards = (s: RoomState) => (s.game as unknown as { boards: Record<string, Board> }).boards;
  const stage = (s: RoomState) => (s.game as unknown as { stage: string | null }).stage;

  async function duel() {
    const anna = await device('anna');
    const created = await anna.emit('room:create', { name: 'Anna', game: 'schiffe' });
    const code = (created as { code: string }).code;
    const ben = await device('ben');
    assert.equal((await ben.emit('room:join', { code, name: 'Ben' })).ok, true);
    await anna.waitFor((s) => s.game.seats.length === 2);
    assert.deepEqual(await anna.emit('game:start'), { ok: true });
    const s = await ben.waitFor((st) => stage(st) === 'placing');
    return { anna, ben, code, a: s.game.seats[0].id, b: s.game.seats[1].id };
  }

  test('gibt es nicht zum Alleinespielen; ein dritter Platz geht nicht', async () => {
    const host = await device('host');
    assert.equal((await host.emit('room:create', { name: 'Anna', game: 'schiffe', mode: 'alone' })).ok, false);
    const { anna, code } = await duel();
    const third = await device('carla');
    assert.equal((await third.emit('room:join', { code, name: 'Carla' })).ok, true, 'zuschauen geht');
    assert.equal((await anna.waitFor((s) => s.players.length === 3)).game.seats.length, 2);
  });

  test('jedes Gerät sieht nur die eigene Aufstellung – auch Zuschauer sehen keine', async () => {
    const { anna, ben, code, a, b } = await duel();
    const watcher = await device('zuschauer');
    await watcher.emit('room:join', { code, name: 'Carla' });
    const forAnna = await anna.waitFor((s) => s.players.length === 3);
    const forBen = await ben.waitFor((s) => s.players.length === 3);
    const forWatcher = await watcher.waitFor((s) => stage(s) === 'placing');
    assert.equal(boards(forAnna)[a].ships?.length, 5);
    assert.equal(boards(forAnna)[b].ships, null);
    assert.equal(boards(forBen)[b].ships?.length, 5);
    assert.equal(boards(forBen)[a].ships, null);
    assert.equal(boards(forWatcher)[a].ships, null);
    assert.equal(boards(forWatcher)[b].ships, null);
  });

  test('aufstellen und schießen nur für den eigenen Platz; nach dem Sieg sind alle Schiffe offen', async () => {
    const { anna, ben, a, b } = await duel();
    assert.equal((await ben.emit('game:move', { type: 'shuffle', seatId: a })).ok, false, 'fremde Flotte mischen');
    assert.equal((await ben.emit('game:move', { type: 'ready', seatId: a })).ok, false, 'für den Gegner „bereit“ melden');
    assert.deepEqual(await anna.emit('game:move', { type: 'ready', seatId: a }), { ok: true });
    assert.deepEqual(await ben.emit('game:move', { type: 'ready', seatId: b }), { ok: true });
    await ben.waitFor((s) => stage(s) === 'battle');
    assert.equal((await ben.emit('game:move', { type: 'fire', x: 0, y: 0 })).ok, false, 'Anna ist dran');
    // Ohne Zufall liegen die Schiffe untereinander in jeder zweiten Zeile (siehe randomFleet)
    const targets = boards(ben.state!)[b].ships!.flatMap((ship) => Array.from({ length: ship.size }, (_, i) => ({ x: ship.x + i, y: ship.y })));
    for (const target of targets) {
      assert.equal(boards(anna.state!)[b].ships, null, 'bis zum Schluss verdeckt');
      assert.deepEqual(await anna.emit('game:move', { type: 'fire', ...target }), { ok: true });
    }
    const end = await anna.waitFor((s) => s.game.phase === 'finished');
    assert.equal(end.game.ranking[0].seatId, a);
    assert.equal(end.game.ranking[0].total, 17);
    assert.equal(boards(end)[b].ships?.length, 5, 'nach dem Spiel aufgedeckt');
    assert.equal(boards(await ben.waitFor((s) => s.game.phase === 'finished'))[a].ships?.length, 5);
  });

  test('Aufstellung einreichen: nur für den eigenen Platz, streng geprüft, geheim', async () => {
    const { anna, ben, a, b } = await duel();
    const upright = [5, 4, 3, 3, 2].map((size, i) => ({ size, x: i * 2, y: 0, vertical: true }));
    const before = boards(anna.state!)[a].ships;
    // fremder Platz
    assert.equal((await ben.emit('game:move', { type: 'ready', seatId: a, ships: upright })).ok, false, 'Aufstellung für den Gegner');
    // falsche Anzahl, außerhalb, Berührung, kaputte Daten
    const touching = upright.map((ship, i) => (i === 1 ? { ...ship, x: 1 } : ship));
    const outside = upright.map((ship, i) => (i === 0 ? { ...ship, y: 6 } : ship));
    for (const ships of [upright.slice(1), touching, outside, 'kaputt', null, [1, 2, 3, 4, 5], upright.map((ship) => ({ ...ship, size: 2 }))]) {
      const answer = await anna.emit('game:move', { type: 'ready', seatId: a, ships });
      assert.equal(answer.ok, false, JSON.stringify(ships));
    }
    assert.match((await anna.emit('game:move', { type: 'ready', seatId: a, ships: touching }) as { error: string }).error, /berühren/);
    assert.deepEqual(await ben.emit('game:move', { type: 'shuffle', seatId: b }), { ok: true }); // löst eine neue Ansicht aus
    const still = await anna.waitFor((s) => stage(s) === 'placing');
    assert.deepEqual(boards(still)[a].ships, before, 'alte Aufstellung bleibt');
    assert.equal(boards(still)[a].ready, false);

    assert.deepEqual(await anna.emit('game:move', { type: 'ready', seatId: a, ships: upright }), { ok: true });
    const mine = await anna.waitFor((s) => boards(s)[a].ready);
    assert.deepEqual(boards(mine)[a].ships, upright);
    const forBen = await ben.waitFor((s) => boards(s)[a].ready);
    assert.equal(boards(forBen)[a].ships, null, 'Ben erfährt nur, dass Anna bereit ist');

    // In der Schlacht liegt Annas Fünfer wirklich senkrecht in Spalte A
    assert.deepEqual(await ben.emit('game:move', { type: 'ready', seatId: b }), { ok: true });
    await anna.waitFor((s) => stage(s) === 'battle');
    assert.deepEqual(await anna.emit('game:move', { type: 'fire', x: 9, y: 9 }), { ok: true });
    await ben.waitFor((s) => s.game.currentSeatId === b);
    assert.deepEqual(await ben.emit('game:move', { type: 'fire', x: 0, y: 4 }), { ok: true });
    const hit = await ben.waitFor((s) => boards(s)[a].shots[40] !== '0');
    assert.equal(boards(hit)[a].shots[40], '2', 'Treffer auf A5');
  });

  test('ist der Gegner weg, darf niemand für ihn schießen', async () => {
    const { anna, ben, a, b } = await duel();
    await anna.emit('game:move', { type: 'ready', seatId: a });
    await ben.emit('game:move', { type: 'ready', seatId: b });
    await anna.waitFor((s) => stage(s) === 'battle');
    assert.deepEqual(await anna.emit('game:move', { type: 'fire', x: 9, y: 9 }), { ok: true });
    await ben.waitFor((s) => s.game.currentSeatId === b);
    ben.close();
    await anna.waitFor((s) => !s.game.seats[1].ownerConnected);
    assert.equal((await anna.emit('game:move', { type: 'fire', x: 9, y: 8 })).ok, false);
    assert.deepEqual(await anna.emit('game:end'), { ok: true }, 'die Spielleitung kann beenden');
  });

  test('gegen den Computer: seine Schiffe bleiben verdeckt, obwohl er am eigenen Gerät sitzt', async () => {
    const host = await device('host');
    await host.emit('room:create', { name: 'Anna', game: 'schiffe', mode: 'solo' });
    await host.waitFor((s) => s.game.seats.length === 2);
    await host.emit('game:start');
    const s = await host.waitFor((st) => stage(st) === 'placing');
    const [me, bot] = s.game.seats;
    assert.equal(boards(s)[bot.id].ships, null);
    assert.equal(boards(s)[bot.id].ready, true, 'der Computer ist sofort bereit');
    assert.equal(boards(s)[me.id].ships?.length, 5);
    assert.equal((await host.emit('game:move', { type: 'shuffle', seatId: bot.id })).ok, false);
  });
});
