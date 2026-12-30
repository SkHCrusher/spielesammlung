// Schutz gegen Angriffe: Rechen-Budget, Räume je Adresse, IPv6-Netze, Aussperren, Fehler im Computer-Zug.
import assert from 'node:assert/strict';
import { describe, test, type TestContext } from 'node:test';
import { FlurfunkGame } from '../src/games/flurfunk/game.js';
import { MuenzschieberGame } from '../src/games/muenzschieber/game.js';
import { addressKey, Lobby, type AckResponse, type LobbyOptions } from '../src/lobby.js';
import { MAX_ROOMS, RoomStore, type Room } from '../src/rooms.js';

const TOO_MANY = 'Zu viele Versuche – bitte warte einen Moment.';

function setup(options: LobbyOptions = {}) {
  const store = new RoomStore();
  const published: Room[] = [];
  const lobby = new Lobby(store, (room) => published.push(room), options);
  const device = (id: string, ip: string) => {
    const client = lobby.connect(id, { ip, join: () => {}, leave: () => {} });
    const emit = (event: string, payload: unknown = {}): AckResponse => {
      let answer: AckResponse | undefined;
      client.handle(event, payload, (response: AckResponse) => { answer = response; });
      assert.ok(answer, `${event} wurde beantwortet`);
      return answer;
    };
    const create = (game = 'wuerfel', mode = 'online'): Room => {
      const answer = emit('room:create', { game, mode, name: 'Anna' });
      assert.ok(answer.ok, JSON.stringify(answer));
      return store.get(answer.code!)!;
    };
    return { emit, create, disconnect: client.disconnect };
  };
  return { store, lobby, device, published };
}

/** Uhr und Timer anhalten: So füllt sich die Nachrichten-Bremse nur, wenn der Test es will. */
const freeze = (t: TestContext) => t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 });

describe('Rechen-Budget je Adresse', () => {
  test('neue Profi-Rätsel sind begrenzt – auch über mehrere Verbindungen, aber nicht für andere', (t) => {
    freeze(t);
    const { device } = setup();
    const play = (id: string, ip: string, rounds: number) => {
      const d = device(id, ip);
      const game = d.create('flurfunk', 'alone').game as FlurfunkGame;
      // Rätsel nicht wirklich bauen – hier zählt nur, wie oft es erlaubt wird
      (game as unknown as { puzzle: () => unknown }).puzzle = () => ({ clues: [], solution: [] });
      let made = 0;
      for (let i = 1; i <= rounds; i++) {
        const answer = d.emit('game:move', { type: 'new', level: 4 });
        if (!answer.ok) return { made, error: answer.error, d };
        made++;
        assert.ok(d.emit('game:move', { type: 'drop', id: made }).ok);
      }
      return { made, error: null, d };
    };
    assert.equal(play('angreifer-1', '10.0.0.1', 12).made, 12);
    const second = play('angreifer-2', '10.0.0.1', 12);
    assert.deepEqual([second.made, second.error], [8, TOO_MANY], 'zusammen 20 je Minute');
    assert.equal(play('jemand-anders', '10.0.0.2', 5).error, null);
    // Billige Züge gehen weiter, nach einer Minute auch wieder neue Rätsel
    assert.ok(second.d.emit('game:move', { type: 'desk' }).ok);
    t.mock.timers.tick(61_000);
    assert.ok(second.d.emit('game:move', { type: 'new', level: 4 }).ok);
  });

  test('Aufwand: nur was wirklich rechnet, kostet etwas', () => {
    const game = new FlurfunkGame(() => 6);
    game.addSeat('geraet-1', 'Anna');
    game.start();
    assert.deepEqual([1, 2, 3, 4].map((level) => game.effort('new', { level })), [1, 1, 4, 12]);
    assert.equal(game.effort('new', { level: 'constructor' }), 0);
    assert.equal(game.move('new', { level: 1 }), null);
    assert.equal(game.effort('open', { id: 1 }), 1, 'noch nicht gebaut');
    assert.ok(game.solution().length);
    assert.equal(game.effort('open', { id: 1 }), 0, 'schon gebaut');
    assert.equal(game.effort('place', {}), 0);
    const coins = new MuenzschieberGame();
    assert.deepEqual([coins.effort('drop'), coins.effort('refill')], [1, 0]);
  });
});

describe('Räume je Adresse', () => {
  test('wer zu viele offen hat, verdrängt nur eigene – nie die unterbrochene Partie von anderen', () => {
    const store = new RoomStore();
    const open = (origin: string, emptySince: number | null) => {
      const room = store.create('wuerfel');
      Object.assign(room, { origin, emptySince });
      return room;
    };
    const victim = open('10.0.0.9', 1);
    const older = open('10.0.0.1', 2);
    const newer = open('10.0.0.1', 3);
    assert.equal(store.makeSpace('10.0.0.1', 2), true);
    assert.equal(store.get(victim.code), victim);
    assert.equal(store.get(older.code), undefined, 'der eigene älteste weicht');
    newer.emptySince = null;
    open('10.0.0.1', null);
    assert.equal(store.makeSpace('10.0.0.1', 2), false, 'in allen eigenen ist noch jemand');
    assert.equal(store.makeSpace('10.0.0.2', 2), true);
    assert.equal(store.get(victim.code), victim);
    // Ist insgesamt alles voll, weicht wie bisher der am längsten verlassene Raum
    while (store.size < MAX_ROOMS) open('voll', null);
    assert.equal(store.makeSpace('10.0.0.2'), true);
    assert.equal(store.get(victim.code), undefined);
  });

  test('neue Räume: höchstens 30 je Adresse und Minute; die Obergrenze gilt auch über die Lobby', (t) => {
    freeze(t);
    const { store, device } = setup({ maxRoomsPerIp: 10 });
    const other = device('unterbrochen', '10.0.0.9');
    const paused = other.create();
    other.disconnect();
    const d = device('angreifer-1', '10.0.0.1');
    for (let i = 0; i < 30; i++) d.create();
    assert.deepEqual(d.emit('room:create', { game: 'wuerfel', name: 'A' }), { ok: false, error: TOO_MANY });
    assert.equal(store.size, 11);
    assert.equal(store.get(paused.code), paused);
  });

  test('die Adresse landet nicht in der Raumsicherung', () => {
    const { store, device } = setup();
    device('geraet-0001', '203.0.113.77').create();
    assert.equal(store.dump().includes('203.0.113.77'), false);
  });
});

test('Adressen: bei IPv6 zählt das /64-Netz, egal in welcher Schreibweise', () => {
  assert.equal(addressKey('203.0.113.7'), '203.0.113.7');
  assert.equal(addressKey('::ffff:203.0.113.7'), '203.0.113.7');
  assert.equal(addressKey('::ffff:cb00:7107'), '203.0.113.7');
  const net = addressKey('2001:db8:1:2::1');
  for (const same of ['2001:DB8:1:2:ffff:ffff:ffff:ffff', '2001:0db8:0001:0002:0:0:0:9', '[2001:db8:1:2::5]']) {
    assert.equal(addressKey(same), net, same);
  }
  assert.notEqual(addressKey('2001:db8:1:3::1'), net);
  assert.equal(addressKey('2001:db8::1'), addressKey('2001:db8:0:0:1::'));
  assert.equal(addressKey('fe80::1%eth0'), addressKey('fe80::2'));
  assert.notEqual(addressKey('::1'), addressKey('2001:db8::1'));
  assert.equal(addressKey('unsinn'), 'unsinn');
});

describe('Computer-Züge', () => {
  const start = (id: string, device: ReturnType<typeof setup>['device']) => {
    const d = device(id, '10.0.0.1');
    const room = d.create('wuerfel', 'solo');
    // Der Computer ist immer dran; was er tut, bestimmt der Test
    room.game.isBotTurn = () => true;
    return { d, room };
  };

  test('ein Fehler im Computer-Zug beendet nicht den Server, und danach geht es weiter', (t) => {
    freeze(t);
    const logged = t.mock.method(console, 'error', () => {});
    const { lobby, device } = setup({ botDelayMs: 100 });
    const { room } = start('geraet-0001', device);
    let steps = 0;
    room.game.botStep = () => { if (++steps === 1) throw new Error('kaputt'); return null; };
    lobby.broadcast(room);
    assert.doesNotThrow(() => t.mock.timers.tick(200));
    assert.equal(steps, 1);
    assert.equal(logged.mock.callCount(), 1);
    lobby.broadcast(room);
    t.mock.timers.tick(200);
    assert.ok(steps > 1);
    lobby.stop();
  });

  test('nach einem teuren Zug ruhen die Computer aller Räume so lange, wie er gerechnet hat', (t) => {
    freeze(t);
    let clock = 0;
    t.mock.method(performance, 'now', () => clock);
    const { lobby, device } = setup({ botDelayMs: 100 });
    const a = start('geraet-0001', device).room;
    const b = start('geraet-0002', device).room;
    const steps: string[] = [];
    a.game.botStep = () => { steps.push('a'); clock += 500; a.game.isBotTurn = () => false; return null; };
    b.game.botStep = () => { steps.push('b'); b.game.isBotTurn = () => false; return null; };
    lobby.broadcast(a);
    lobby.broadcast(b);
    t.mock.timers.tick(100);
    assert.deepEqual(steps, ['a']);
    clock += 500;
    t.mock.timers.tick(500);
    assert.deepEqual(steps, ['a', 'b'], 'aufgeschoben, nicht vergessen');
    lobby.stop();
  });

  test('ein Fehler beim Trennen der Verbindung dringt nicht nach außen', (t) => {
    t.mock.method(console, 'error', () => {});
    const lobby = new Lobby(new RoomStore(), (room) => { if (![...room.players.values()][0].connected) throw new Error('kaputt'); });
    const client = lobby.connect('geraet-0001', { join: () => {}, leave: () => {} });
    client.handle('room:create', { game: 'wuerfel', name: 'Anna' }, () => {});
    assert.doesNotThrow(() => client.disconnect());
  });
});
