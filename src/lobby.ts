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
    players: [...room.players.values()].map((p) => ({ id: p.id, name: p.name, connected: p.connected })),
    game: room.game.view(rooms.connectedIds(room)),
  };
}

export class Lobby {
  /** Offene Verbindungen pro Raum und Gerät – ein Gerät kann mehrere Tabs offen haben. */
  private connections = new Map<string, number>();
  private botTimers = new Map<string, ReturnType<typeof setTimeout>>();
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
    }, this.botDelayMs);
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
      link.leave(room.code);
      const left = (this.connections.get(key(room)) ?? 1) - 1;
      if (left > 0) this.connections.set(key(room), left);
      else this.connections.delete(key(room));
      return left > 0 ? undefined : room;
    };

    const enter = (room: Room, name: string, takeSeat: boolean): void => {
      if (current !== room) {
        const previous = detach();
        if (previous) {
          this.rooms.disconnect(previous, clientId);
          this.broadcast(previous);
        }
        this.connections.set(key(room), (this.connections.get(key(room)) ?? 0) + 1);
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
        if (mode === 'solo') room.game.addBot(clientId);
        ack({ ok: true, code: room.code, game: room.type });
        this.broadcast(room);
      },

      'room:join': (payload, ack) => {
        if (!ack) return;
        const room = this.rooms.get(String(payload.code ?? ''));
        if (!room) return ack({ ok: false, error: 'Diesen Raum gibt es nicht (mehr).' });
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

    Object.assign(handlers, {
      'game:addSeat': roomAction((room, { name }) => withName(name, (n) => room.game.addSeat(clientId, n))),
      'game:addBot': roomAction((room) => room.game.addBot(clientId)),
      'game:removeSeat': roomAction((room, { seatId }) => room.game.removeSeat(String(seatId))),
      'game:renameSeat': roomAction((room, { seatId, name }) =>
        withName(name, (n) => room.game.renameSeat(String(seatId), n))),
      'game:shuffle': roomAction((room) => room.game.shuffleSeats()),
      'game:start': roomAction((room) => room.game.start()),
      'game:restart': roomAction((room) => room.game.restart()),
      // Spielzüge: Läuft das Spiel, darf nur das Gerät ziehen, das dran ist.
      'game:move': roomAction((room, payload) => {
        const game = room.game;
        if (game.phase !== 'playing') return 'Das Spiel läuft nicht.';
        if (!game.canControl(clientId, this.rooms.connectedIds(room))) {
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
