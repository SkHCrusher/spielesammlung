// Zentrale Raum- und Lobby-Logik für alle Spiele, unabhängig vom Transport (Socket.IO, Tests …):
// Räume anlegen, per Code/Link beitreten, verlassen, Wiederverbinden, Plätze verwalten,
// Computer-Spieler takten und Spielzüge mit Rechteprüfung an das jeweilige Spiel weitergeben.

import { getGame, isMode } from './games/registry.js';
import type { ActionResult } from './games/table.js';
import { MAX_PLAYERS, RoomStore, sanitizeName, type Room } from './rooms.js';

export type AckResponse = { ok: true; code?: string; game?: string } | { ok: false; error: string };
export type Ack = (response: AckResponse) => void;

/** Was die Lobby von der Verbindung eines Geräts braucht. */
export interface ClientLink {
  join(code: string): void;
  leave(code: string): void;
  /** Die Spielleitung hat dieses Gerät aus dem Raum entfernt. */
  kicked?(code: string): void;
}

export interface LobbyOptions {
  /** Pause zwischen zwei Schritten eines Computer-Spielers (Animation + „Nachdenken“). */
  botDelayMs?: number;
}

export function roomState(room: Room, rooms: RoomStore) {
  return {
    code: room.code,
    type: room.type,
    mode: room.mode,
    hostId: room.hostId,
    players: [...room.players.values()].map((p) => ({ id: p.id, name: p.name, connected: p.connected })),
    game: room.game.view(rooms.connectedIds(room)),
  };
}

export class Lobby {
  /** Offene Verbindungen pro Raum und Gerät – ein Gerät kann mehrere Tabs offen haben. */
  private connections = new Map<string, number>();
  private botTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Je Raum und Gerät: Funktionen, die die offenen Verbindungen aus dem Raum werfen. */
  private evictors = new Map<string, Set<() => void>>();
  private readonly botDelayMs: number;

  constructor(
    readonly rooms: RoomStore,
    private readonly publish: (room: Room) => void,
    options: LobbyOptions = {},
  ) {
    this.botDelayMs = options.botDelayMs ?? 1100;
  }

  /** Neuen Zustand an alle im Raum senden und ggf. den Computer-Spieler anstoßen. */
  broadcast(room: Room): void {
    this.publish(room);
    this.scheduleBot(room);
  }

  stop(): void {
    for (const timer of this.botTimers.values()) clearTimeout(timer);
    this.botTimers.clear();
  }

  private scheduleBot(room: Room): void {
    if (this.botTimers.has(room.code) || !room.game.isBotTurn()) return;
    // Niemand schaut zu → Computer pausiert, bis jemand zurückkommt.
    if (this.rooms.connectedIds(room).size === 0) return;
    const timer = setTimeout(() => {
      this.botTimers.delete(room.code);
      if (this.rooms.get(room.code) !== room || !room.game.isBotTurn()) return;
      // Inzwischen sind alle weg → pausieren; beim Wiederbeitritt geht es weiter.
      if (this.rooms.connectedIds(room).size === 0) return;
      const error = room.game.botStep();
      if (error) {
        console.error(`Computer-Zug in Raum ${room.code} fehlgeschlagen: ${error}`);
        return;
      }
      this.broadcast(room);
    }, this.botDelayMs + (room.game.botPauseMs() * this.botDelayMs) / 1100);
    timer.unref?.();
    this.botTimers.set(room.code, timer);
  }

  /** Neue Verbindung eines Geräts; liefert die Funktionen für eingehende Nachrichten. */
  connect(clientId: string, link: ClientLink) {
    let current: Room | undefined;
    const key = (room: Room) => `${room.code}:${clientId}`;

    /** Verbindung vom Raum lösen; liefert den Raum, wenn das Gerät jetzt ganz weg ist. */
    const detach = (): Room | undefined => {
      if (!current) return undefined;
      const room = current;
      current = undefined;
      this.evictors.get(key(room))?.delete(evict);
      link.leave(room.code);
      const left = (this.connections.get(key(room)) ?? 1) - 1;
      if (left > 0) this.connections.set(key(room), left);
      else this.connections.delete(key(room));
      return left > 0 ? undefined : room;
    };

    function evict() {
      if (!current) return;
      const code = current.code;
      detach();
      link.kicked?.(code);
    }

    const enter = (room: Room, name: string, takeSeat: boolean): void => {
      if (current !== room) {
        const previous = detach();
        if (previous) {
          this.rooms.disconnect(previous, clientId);
          this.broadcast(previous);
        }
        this.connections.set(key(room), (this.connections.get(key(room)) ?? 0) + 1);
        if (!this.evictors.has(key(room))) this.evictors.set(key(room), new Set());
        this.evictors.get(key(room))!.add(evict);
        link.join(room.code);
        current = room;
      }
      const isNew = !room.players.has(clientId);
      this.rooms.join(room, clientId, name);
      // Wer neu dazukommt, sitzt automatisch mit am Tisch – entfernen geht jederzeit.
      if (takeSeat && isNew && room.game.phase === 'setup' && !room.game.hasHumanSeatOf(clientId)) {
        room.game.addSeat(clientId, name);
      }
    };

    const handlers: Record<string, (payload: Record<string, unknown>, ack?: Ack) => void> = {
      'room:create': (payload, ack) => {
        if (!ack) return;
        const definition = getGame(payload.game ?? 'wuerfel');
        if (!definition) return ack({ ok: false, error: 'Dieses Spiel gibt es nicht.' });
        const mode = payload.mode ?? 'online';
        if (!isMode(mode) || !definition.modes.includes(mode)) {
          return ack({ ok: false, error: 'Diese Spielart gibt es für dieses Spiel nicht.' });
        }
        const name = sanitizeName(payload.name);
        // Für „zusammen an einem Gerät“ braucht das Gerät selbst keinen Namen.
        if (!name && mode !== 'local') return ack({ ok: false, error: 'Bitte gib deinen Namen ein.' });

        const room = this.rooms.create(definition, mode);
        enter(room, name ?? 'Gerät', mode !== 'local');
        // Gegen den Computer: so viele Computer-Gegner, wie das Spiel vorsieht (Einundzwanzig: keiner – der Geber spielt).
        if (mode === 'solo') for (let i = 0; i < (definition.soloBots ?? 1); i++) room.game.addBot(clientId);
        ack({ ok: true, code: room.code, game: room.type });
        this.broadcast(room);
      },

      'room:join': (payload, ack) => {
        if (!ack) return;
        const room = this.rooms.get(String(payload.code ?? ''));
        if (!room) return ack({ ok: false, error: 'Diesen Raum gibt es nicht (mehr).' });
        if (room.banned.has(clientId)) return ack({ ok: false, error: 'Die Spielleitung hat dich aus diesem Raum entfernt.' });
        const known = room.players.has(clientId);
        // Automatischer Wiedereintritt beim Verbinden nur für Geräte, die schon im Raum waren.
        if (payload.resume && !known) return ack({ ok: false, error: 'Unbekanntes Gerät.' });
        if (room.mode !== 'online' && !known) {
          return ack({ ok: false, error: 'Dieses Spiel läuft nur auf einem Gerät – hier kann niemand beitreten.' });
        }
        const name = sanitizeName(payload.name) ?? (known ? room.players.get(clientId)!.name : null);
        if (!name) return ack({ ok: false, error: 'Bitte gib deinen Namen ein.' });
        if (room.players.size >= MAX_PLAYERS && !known) {
          return ack({ ok: false, error: `Der Raum ist voll (max. ${MAX_PLAYERS} Geräte).` });
        }
        enter(room, name, room.mode === 'online');
        ack({ ok: true, code: room.code, game: room.type });
        this.broadcast(room);
      },

      'room:leave': () => {
        const room = current;
        if (!room) return;
        detach();
        this.rooms.leave(room, clientId);
        this.broadcast(room);
      },
    };

    /** Aktion im aktuellen Raum: ausführen, danach neuen Zustand an alle. */
    const roomAction = (handler: (room: Room, payload: Record<string, unknown>) => ActionResult) =>
      (payload: Record<string, unknown>, ack?: Ack) => {
        const reply: Ack = ack ?? (() => {});
        const room = current;
        if (!room) return reply({ ok: false, error: 'Du bist in keinem Raum.' });
        const error = handler(room, payload);
        if (error) return reply({ ok: false, error });
        this.broadcast(room);
        reply({ ok: true });
      };

    const withName = (name: unknown, then: (clean: string) => ActionResult): ActionResult => {
      const clean = sanitizeName(name);
      return clean ? then(clean) : 'Bitte gib einen Namen ein.';
    };

    const NOT_HOST = 'Das kann nur die Spielleitung.';
    /** Nur für die Spielleitung. */
    const lead = (handler: (room: Room, payload: Record<string, unknown>) => ActionResult) =>
      roomAction((room, payload) => (this.rooms.canLead(room, clientId) ? handler(room, payload) : NOT_HOST));
    /** Eigene Plätze darf jede/r ändern, fremde nur die Spielleitung. */
    const seatAction = (handler: (room: Room, seatId: string, payload: Record<string, unknown>) => ActionResult) =>
      roomAction((room, payload) => {
        const seatId = String(payload.seatId);
        const seat = room.game.seats.find((s) => s.id === seatId);
        if (!seat) return 'Diesen Platz gibt es nicht.';
        if (seat.ownerId !== clientId && !this.rooms.canLead(room, clientId)) return NOT_HOST;
        return handler(room, seatId, payload);
      });

    Object.assign(handlers, {
      'game:addSeat': roomAction((room, { name }) => withName(name, (n) => room.game.addSeat(clientId, n))),
      'game:addBot': lead((room) => room.game.addBot(clientId)),
      'game:removeSeat': seatAction((room, seatId) => room.game.removeSeat(seatId)),
      'game:renameSeat': seatAction((room, seatId, { name }) => withName(name, (n) => room.game.renameSeat(seatId, n))),
      'game:shuffle': lead((room) => room.game.shuffleSeats()),
      'game:start': lead((room) => room.game.start()),
      'game:restart': lead((room) => room.game.restart()),
      'game:setting': lead((room, { id, value }) => room.game.setSetting(String(id), Number(value))),
      'game:end': lead((room) => room.game.end()),
      // Spielleitung entfernt ein anderes Gerät samt seinen Plätzen aus dem Raum.
      'room:kick': lead((room, { playerId }) => {
        const id = String(playerId);
        if (id === clientId) return 'Du kannst dich nicht selbst entfernen – nutze „Verlassen“.';
        if (!room.players.has(id)) return 'Dieses Gerät ist nicht (mehr) im Raum.';
        for (const evictor of [...(this.evictors.get(`${room.code}:${id}`) ?? [])]) evictor();
        this.evictors.delete(`${room.code}:${id}`);
        this.connections.delete(`${room.code}:${id}`);
        this.rooms.kick(room, id);
        return null;
      }),
      // Spielzüge: Läuft das Spiel, darf nur das Gerät ziehen, das dran ist.
      'game:move': roomAction((room, payload) => {
        const game = room.game;
        if (game.phase !== 'playing') return 'Das Spiel läuft nicht.';
        if (!game.canControl(clientId, this.rooms.connectedIds(room), payload)) {
          return game.isBotTurn() ? 'Der Computer ist gerade dran.' : 'Gerade ist jemand anderes dran.';
        }
        return game.move(payload.type, payload);
      }),
    });

    return {
      handle: (event: string, payload: unknown, ack?: unknown) => {
        const handler = Object.hasOwn(handlers, event) ? handlers[event] : undefined;
        if (!handler) return;
        const data = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
        handler(data, typeof ack === 'function' ? (ack as Ack) : undefined);
      },
      disconnect: () => {
        const room = detach();
        if (!room) return;
        this.rooms.disconnect(room, clientId);
        this.broadcast(room);
      },
    };
  }
}
