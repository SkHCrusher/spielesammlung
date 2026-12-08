import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server, type Socket } from 'socket.io';
import { catalog, getGame } from './games/registry.js';
import type { Random } from './games/table.js';
import { Lobby, roomState } from './lobby.js';
import { RoomStore, sanitizeClientId } from './rooms.js';

const publicDir = fileURLToPath(new URL('../public', import.meta.url));
const indexHtml = fileURLToPath(new URL('../public/index.html', import.meta.url));

export interface GameServerOptions {
  /** Würfelquelle für Tests; Standard ist ein kryptografisch sicherer Zufall. */
  random?: Random;
  /** Pause zwischen zwei Schritten eines Computer-Spielers. */
  botDelayMs?: number;
  /** Kennung der laufenden Version; ändert sie sich, laden offene Seiten neu. */
  build?: string;
}

/** Baut HTTP-Server, Socket.IO und Lobby auf – ohne zu lauschen (praktisch für Tests). */
export function createGameServer(options: GameServerOptions = {}) {
  const build = options.build ?? process.env.SOURCE_COMMIT ?? String(Date.now());
  const app = express();
  app.disable('x-powered-by');
  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });
  app.get('/api/games', (_req, res) => {
    res.json(catalog());
  });
  // Seiten und Skripte immer beim Server nachfragen (ETag) – sonst hängen Handys nach einem
  // Update an einer alten Version fest, die nicht mehr zum Server passt.
  const noCache = (res: express.Response) => res.setHeader('Cache-Control', 'no-cache');
  app.use(express.static(publicDir, { setHeaders: noCache }));
  // Eigene Adresse je Spiel, z. B. /wuerfel – die Seite selbst ist dieselbe.
  app.get('/:game', (req, res, next) => {
    if (!getGame(req.params.game)) return next();
    noCache(res);
    res.sendFile(indexHtml);
  });

  const httpServer = createServer(app);
  const io = new Server(httpServer);
  const rooms = new RoomStore(options.random);
  const lobby = new Lobby(rooms, (room) => io.to(room.code).emit('room:state', roomState(room, rooms)), {
    botDelayMs: options.botDelayMs,
  });

  const sweeper = setInterval(() => rooms.sweep(), 10 * 60 * 1000);
  sweeper.unref();
  httpServer.on('close', () => {
    clearInterval(sweeper);
    lobby.stop();
  });

  io.use((socket, next) => {
    const clientId = sanitizeClientId(socket.handshake.auth?.clientId);
    if (!clientId) return next(new Error('Ungültige Geräte-ID'));
    socket.data.clientId = clientId;
    next();
  });

  io.on('connection', (socket: Socket) => {
    socket.emit('app:hello', { build });
    const client = lobby.connect(socket.data.clientId, {
      join: (code) => socket.join(code),
      leave: (code) => socket.leave(code),
      kicked: (code) => socket.emit('room:kicked', { code }),
    });
    // Wiederverbinden (z. B. nach App-Wechsel): sofort zurück in den Raum, noch bevor weitere
    // Nachrichten verarbeitet werden – sonst landet ein schneller Spielzug „in keinem Raum“.
    const resume = socket.handshake.auth?.room;
    if (typeof resume === 'string' && resume) client.handle('room:join', { code: resume, resume: true }, () => {});
    socket.onAny((event: string, ...args: unknown[]) => {
      const ack = typeof args.at(-1) === 'function' ? args.pop() : undefined;
      client.handle(event, args[0], ack);
    });
    socket.on('disconnect', () => client.disconnect());
  });

  return { app, httpServer, io, rooms, lobby };
}
