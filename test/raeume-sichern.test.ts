// Offene Räume überstehen einen Neustart des Servers: sichern (dump), laden (load), weiterspielen.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { GAMES } from '../src/games/registry.js';
import { RoomStore } from '../src/rooms.js';

const DEVICE = 'geraet-anna-1';

/** Ein Raum mit Anna und so vielen Computern wie nötig; die Computer spielen, bis Anna dran ist. */
function running(store: RoomStore, type: string) {
  const room = store.create(type, 'online');
  store.join(room, DEVICE, 'Anna');
  assert.equal(room.game.addSeat(DEVICE, 'Anna'), null);
  while (room.game.seats.length < room.game.limits.minSeats) assert.equal(room.game.addBot(DEVICE), null);
  assert.equal(room.game.start(), null);
  for (let i = 0; i < 40 && room.game.isBotTurn(); i++) assert.equal(room.game.botStep(), null);
  return room;
}
const shown = (store: RoomStore, code: string) => {
  const room = store.get(code)!;
  // ohne die laufende Uhr (Münzschieber): die tickt zwischen zwei Aufrufen weiter
  return JSON.parse(JSON.stringify(room.game.view(new Set([DEVICE]), DEVICE), (key, value) => (key === 'now' || key === 'clock' ? undefined : value)));
};

describe('Räume sichern und wiederherstellen', () => {
  for (const definition of Object.values(GAMES)) {
    test(`${definition.title}: laufende Partie ist nach dem Neustart unverändert da`, () => {
      const before = new RoomStore();
      const room = running(before, definition.id);
      const after = new RoomStore();
      assert.equal(after.load(before.dump()), 1);
      const restored = after.get(room.code)!;
      assert.equal(restored.type, definition.id);
      assert.equal(restored.hostId, DEVICE);
      assert.deepEqual([...restored.players.values()], [{ id: DEVICE, name: 'Anna', connected: false }]);
      assert.notEqual(restored.emptySince, null, 'niemand verbunden: der Raum wird irgendwann aufgeräumt');
      assert.equal(restored.game.phase, 'playing');
      assert.deepEqual(shown(after, room.code), shown(before, room.code));
      // … und es lässt sich weiterspielen: Die Sicherung ist kein totes Abbild
      assert.equal(restored.game.isBotTurn(), room.game.isBotTurn());
      assert.equal(restored.game.canControl(DEVICE, new Set([DEVICE])), room.game.canControl(DEVICE, new Set([DEVICE])));
      assert.equal(typeof restored.game.move('gibt-es-nicht', {}), 'string');
      assert.equal(restored.game.end(), room.game.end());
      assert.deepEqual(shown(after, room.code), shown(before, room.code));
    });
  }

  test('neue Plätze nach dem Laden bekommen keine schon vergebene Kennung', () => {
    const before = new RoomStore();
    const room = before.create('wuerfel', 'online');
    before.join(room, DEVICE, 'Anna');
    room.game.addSeat(DEVICE, 'Anna');
    const after = new RoomStore();
    after.load(before.dump());
    const restored = after.get(room.code)!;
    assert.equal(restored.game.phase, 'setup');
    assert.equal(restored.game.addSeat(DEVICE, 'Ben'), null);
    assert.equal(new Set(restored.game.seats.map((s) => s.id)).size, 2);
  });

  test('Unlesbares und fremde Formate werden übergangen', () => {
    const store = new RoomStore();
    assert.equal(store.load(Buffer.from('kaputt')), 0);
    assert.equal(store.load(new Uint8Array()), 0);
    assert.equal(store.size, 0);
  });
});
