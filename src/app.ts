import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server, type Socket } from 'socket.io';
import {
  MAX_PLAYERS,
  RoomStore,
  isGameType,
  sanitizeClientId,
  sanitizeName,
  type Room,
} from './rooms.js';
import type { ActionResult } from './games/wuerfel/game.js';

const publicDir = fileURLToPath(new URL('../public', import.meta.url));

export interface GameServerOptions {
  /** Würfelquelle für Tests; Standard ist ein kryptografisch sicherer Zufall. */
  random?: (min: number, max: number) => number;
}

/** Baut HTTP-Server, Socket.IO und Raumverwaltung auf – ohne zu lauschen (praktisch für Tests). */
export function createGameServer(options: GameServerOptions = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });
  app.use(express.static(publicDir));

  const httpServer = createServer(app);
  const io = new Server(httpServer);
  const rooms = new RoomStore(options.random);
  const sweeper = setInterval(() => rooms.sweep(), 10 * 60 * 1000);
  sweeper.unref();
  httpServer.on('close', () => clearInterval(sweeper));

  type Ack = (response: { ok: true; code?: string } | { ok: false; error: string }) => void;

  /** Offene Verbindungen pro Raum und Gerät – ein Gerät kann mehrere Tabs offen haben. */
  const socketCounts = new Map<string, number>();
  const countKey = (room: Room, clientId: string) => `${room.code}:${clientId}`;

  function broadcastRoom(room: Room): void {
    const connected = rooms.connectedIds(room);
    io.to(room.code).emit('room:state', {
      code: room.code,
      players: [...room.players.values()].map((p) => ({ id: p.id, name: p.name, connected: p.connected })),
      game: room.game.view(connected),
    });
  }

  io.use((socket, next) => {
    const clientId = sanitizeClientId(socket.handshake.auth?.clientId);
    if (!clientId) return next(new Error('Ungültige Geräte-ID'));
    socket.data.clientId = clientId;
    next();
  });

  io.on('connection', (socket: Socket) => {
    const clientId: string = socket.data.clientId;
    let current: Room | undefined;

    function detach(): Room | undefined {
      if (!current) return undefined;
      const room = current;
      current = undefined;
      socket.leave(room.code);
      const key = countKey(room, clientId);
      const left = (socketCounts.get(key) ?? 1) - 1;
      if (left > 0) socketCounts.set(key, left);
      else socketCounts.delete(key);
      return left > 0 ? undefined : room;
    }

    function enter(room: Room, name: string): void {
      if (current !== room) {
        const previous = detach();
        if (previous) {
          rooms.disconnect(previous, clientId);
          broadcastRoom(previous);
        }
        const key = countKey(room, clientId);
        socketCounts.set(key, (socketCounts.get(key) ?? 0) + 1);
        socket.join(room.code);
        current = room;
      }
      const isNew = !room.players.has(clientId);
      rooms.join(room, clientId, name);
      // Wer neu dazukommt, sitzt automatisch mit am Tisch – entfernen geht jederzeit.
      if (isNew && room.game.phase === 'setup' && !room.game.hasSeatOf(clientId)) {
        room.game.addSeat(clientId, name);
      }
    }

    socket.on('room:create', (payload: { name?: unknown; game?: unknown }, ack: Ack) => {
      if (typeof ack !== 'function') return;
      const name = sanitizeName(payload?.name);
      if (!name) return ack({ ok: false, error: 'Bitte gib deinen Namen ein.' });
      const type = payload?.game ?? 'wuerfel';
      if (!isGameType(type)) return ack({ ok: false, error: 'Dieses Spiel gibt es nicht.' });

      const room = rooms.create(type);
      enter(room, name);
      ack({ ok: true, code: room.code });
      broadcastRoom(room);
    });

    socket.on('room:join', (payload: { code?: unknown; name?: unknown }, ack: Ack) => {
      if (typeof ack !== 'function') return;
      const name = sanitizeName(payload?.name);
      if (!name) return ack({ ok: false, error: 'Bitte gib deinen Namen ein.' });

      const room = rooms.get(String(payload?.code ?? ''));
      if (!room) return ack({ ok: false, error: 'Diesen Raum gibt es nicht (mehr).' });
      if (room.players.size >= MAX_PLAYERS && !room.players.has(clientId)) {
        return ack({ ok: false, error: `Der Raum ist voll (max. ${MAX_PLAYERS} Geräte).` });
      }

      enter(room, name);
      ack({ ok: true, code: room.code });
      broadcastRoom(room);
    });

    socket.on('room:leave', () => {
      const room = current;
      if (!room) return;
      detach();
      rooms.leave(room, clientId);
      broadcastRoom(room);
    });

    socket.on('disconnect', () => {
      const room = detach();
      if (!room) return;
      rooms.disconnect(room, clientId);
      broadcastRoom(room);
    });

    // ---- Spielaktionen ---------------------------------------------------------------------------

    /** Führt eine Spielaktion aus und verteilt danach den neuen Zustand an alle im Raum. */
    function gameAction(
      event: string,
      handler: (room: Room, payload: Record<string, unknown>) => ActionResult,
    ): void {
      socket.on(event, (payload: unknown, ack?: Ack) => {
        const reply: Ack = typeof ack === 'function' ? ack : () => {};
        const room = current;
        if (!room) return reply({ ok: false, error: 'Du bist in keinem Raum.' });
        const data = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
        const error = handler(room, data);
        if (error) return reply({ ok: false, error });
        broadcastRoom(room);
        reply({ ok: true });
      });
    }

    const notYourTurn = 'Gerade ist jemand anderes dran.';

    gameAction('game:addSeat', (room, { name }) => {
      const clean = sanitizeName(name);
      if (!clean) return 'Bitte gib einen Namen ein.';
      return room.game.addSeat(clientId, clean);
    });
    gameAction('game:removeSeat', (room, { seatId }) => room.game.removeSeat(String(seatId)));
    gameAction('game:renameSeat', (room, { seatId, name }) => {
      const clean = sanitizeName(name);
      if (!clean) return 'Bitte gib einen Namen ein.';
      return room.game.renameSeat(String(seatId), clean);
    });
    gameAction('game:shuffle', (room) => room.game.shuffleSeats());
    gameAction('game:start', (room) => room.game.start());
    gameAction('game:restart', (room) => room.game.restart());
    /** Spielzüge: Läuft das Spiel, darf nur das Gerät ziehen, das dran ist. */
    const onTurn = (room: Room, move: () => ActionResult): ActionResult =>
      room.game.phase !== 'playing' || room.game.canControl(clientId, rooms.connectedIds(room)) ? move() : notYourTurn;
    gameAction('game:roll', (room) => onTurn(room, () => room.game.roll()));
    gameAction('game:hold', (room, { index }) => onTurn(room, () => room.game.toggleHold(index)));
    gameAction('game:score', (room, { category }) => onTurn(room, () => room.game.score(category)));
  });

  return { app, httpServer, io, rooms };
}
