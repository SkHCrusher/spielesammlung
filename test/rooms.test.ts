import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  EMPTY_ROOM_TTL_MS,
  RoomStore,
  normalizeCode,
  sanitizeClientId,
  sanitizeName,
} from '../src/rooms.js';

describe('RoomStore', () => {
  test('Raumcodes: 4 Großbuchstaben ohne I und O, eindeutig', () => {
    const store = new RoomStore();
    const codes = new Set<string>();
    for (let i = 0; i < 300; i++) {
      const { code } = store.create('wuerfel');
      assert.match(code, /^[A-HJ-NP-Z]{4}$/);
      codes.add(code);
    }
    assert.equal(codes.size, 300);
    assert.equal(store.size, 300);
  });

  test('Räume findet man unabhängig von Groß-/Kleinschreibung und Leerzeichen', () => {
    const store = new RoomStore();
    const room = store.create('wuerfel');
    assert.equal(store.get(` ${room.code.toLowerCase()} `), room);
    assert.equal(store.get('ZZZZZ'), undefined);
  });

  test('jeder Raum hat ein eigenes Spiel in der Einrichtung', () => {
    const store = new RoomStore();
    const a = store.create('wuerfel');
    const b = store.create('wuerfel');
    assert.notEqual(a.game, b.game);
    assert.equal(a.game.phase, 'setup');
  });

  test('beitreten, Verbindung verlieren, zurückkommen', () => {
    const store = new RoomStore();
    const room = store.create('wuerfel');
    store.join(room, 'dev-a', 'Anna');
    store.join(room, 'dev-b', 'Ben');
    assert.deepEqual([...store.connectedIds(room)], ['dev-a', 'dev-b']);

    store.disconnect(room, 'dev-a');
    assert.equal(room.players.get('dev-a')?.connected, false);
    assert.deepEqual([...store.connectedIds(room)], ['dev-b']);
    assert.equal(room.emptySince, null, 'Ben ist noch da');

    store.disconnect(room, 'dev-b');
    assert.notEqual(room.emptySince, null, 'jetzt ist niemand mehr verbunden');

    store.join(room, 'dev-a', 'Anna');
    assert.equal(room.emptySince, null);
    assert.equal(room.players.size, 2, 'Plätze bleiben erhalten');
  });

  test('erneutes Beitreten aktualisiert den Namen', () => {
    const store = new RoomStore();
    const room = store.create('wuerfel');
    store.join(room, 'dev-a', 'Anna');
    store.join(room, 'dev-a', 'Annika');
    assert.equal(room.players.get('dev-a')?.name, 'Annika');
    assert.equal(room.players.size, 1);
  });

  test('verlassen entfernt Gerät und – in der Einrichtung – seine Plätze', () => {
    const store = new RoomStore();
    const room = store.create('wuerfel');
    store.join(room, 'dev-a', 'Anna');
    store.join(room, 'dev-b', 'Ben');
    room.game.addSeat('dev-a', 'Anna');
    room.game.addSeat('dev-a', 'Oma');
    room.game.addSeat('dev-b', 'Ben');
    store.leave(room, 'dev-a');
    assert.equal(room.players.has('dev-a'), false);
    assert.deepEqual(room.game.seats.map((s) => s.name), ['Ben']);
  });

  test('aufräumen: leere Räume erst nach Ablauf der Frist', () => {
    const store = new RoomStore();
    const empty = store.create('wuerfel');
    store.join(empty, 'dev-a', 'Anna');
    store.disconnect(empty, 'dev-a');
    const busy = store.create('wuerfel');
    store.join(busy, 'dev-b', 'Ben');
    const neverJoined = store.create('wuerfel'); // emptySince null → bleibt (wird gleich betreten)

    const since = empty.emptySince!;
    store.sweep(since + EMPTY_ROOM_TTL_MS - 1);
    assert.equal(store.size, 3);
    store.sweep(since + EMPTY_ROOM_TTL_MS + 1);
    assert.equal(store.get(empty.code), undefined);
    assert.equal(store.get(busy.code), busy);
    assert.equal(store.get(neverJoined.code), neverJoined);
  });

  test('Würfelquelle wird an das Spiel weitergegeben', () => {
    const store = new RoomStore((min) => (min === 1 ? 6 : min));
    const room = store.create('wuerfel');
    room.game.addSeat('dev-a', 'Anna');
    room.game.start();
    assert.equal(room.game.move('roll', {}), null);
    const view = room.game.view(new Set()) as unknown as { turn: { dice: number[] } };
    assert.deepEqual(view.turn.dice, [6, 6, 6, 6, 6]);
  });
});

describe('Eingaben säubern', () => {
  test('sanitizeName', () => {
    assert.equal(sanitizeName('  Anna   Lena '), 'Anna Lena');
    assert.equal(sanitizeName('x'.repeat(40)), 'x'.repeat(20));
    assert.equal(sanitizeName(''), null);
    assert.equal(sanitizeName('   '), null);
    assert.equal(sanitizeName(undefined), null);
    assert.equal(sanitizeName(null), null);
    assert.equal(sanitizeName(42), '42');
  });

  test('sanitizeClientId', () => {
    assert.equal(sanitizeClientId('0b7c1d2e-1234-4abc-9def-0123456789ab'), '0b7c1d2e-1234-4abc-9def-0123456789ab');
    assert.equal(sanitizeClientId('kurz'), null);
    assert.equal(sanitizeClientId('a'.repeat(65)), null);
    assert.equal(sanitizeClientId('abc def ghi'), null);
    assert.equal(sanitizeClientId('<script>alert</script>'), null);
    assert.equal(sanitizeClientId(undefined), null);
  });

  test('normalizeCode', () => {
    assert.equal(normalizeCode(' abcd '), 'ABCD');
  });

  test('Spielart wird beim Raum gespeichert', () => {
    const store = new RoomStore();
    assert.equal(store.create('wuerfel').mode, 'online');
    assert.equal(store.create('wuerfel', 'solo').mode, 'solo');
    assert.equal(store.create('wuerfel', 'local').type, 'wuerfel');
  });
});
