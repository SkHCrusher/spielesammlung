import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server, type Socket } from 'socket.io';
import { catalog, getGame } from './games/registry.js';
import type { Random } from './games/table.js';
import { Lobby, roomState } from './lobby.js';
import { SaveStore } from './saves.js';
import { publicId, RoomStore, sanitizeClientId } from './rooms.js';

const publicDir = fileURLToPath(new URL('../public', import.meta.url));
const indexHtml = fileURLToPath(new URL('../public/index.html', import.meta.url));

export interface GameServerOptions {
  /** Würfelquelle für Tests; Standard ist ein kryptografisch sicherer Zufall. */
  random?: Random;
  /** Pause zwischen zwei Schritten eines Computer-Spielers. */
  botDelayMs?: number;
  /** Kennung der laufenden Version; ändert sie sich, bieten offene Seiten „Aktualisieren“ an. */
  build?: string;
  /** Ordner für gespeicherte Spielstände; Standard ist DATA_DIR. Ohne Ordner wird nichts gespeichert. */
  dataDir?: string | null;
}

/** Baut HTTP-Server, Socket.IO und Lobby auf – ohne zu lauschen (praktisch für Tests). */
export function createGameServer(options: GameServerOptions = {}) {
  const build = options.build ?? process.env.SOURCE_COMMIT ?? String(Date.now());
  const app = express();
  app.disable('x-powered-by');
  // Sicherheits-Header: nur eigene Skripte und Verbindungen, nicht in fremde Seiten einbettbar
  app.use((_req, res, next) => {
    res.setHeader('Content-Security-Policy', [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      "connect-src 'self' ws: wss:",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "object-src 'none'",
    ].join('; '));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });
  // Offene Seiten fragen hier nach, ob es eine neue Version gibt (Hinweis „Aktualisieren“)
  app.get('/api/version', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ build });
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
  // Nachrichten sind winzig (Name, Raumcode, Spielzug) – große Pakete gar nicht erst annehmen
  const io = new Server(httpServer, { maxHttpBufferSize: 16 * 1024 });
  const rooms = new RoomStore(options.random);
  const saves = new SaveStore(options.dataDir === undefined ? process.env.DATA_DIR : options.dataDir);
  const lobby = new Lobby(rooms, (room) => {
    if (!room.game.privateViews) return void io.to(room.code).emit('room:state', roomState(room, rooms));
    // Verdeckte Spiele (z. B. Schiffe versenken): jedes Gerät bekommt nur, was es sehen darf
    for (const socketId of io.sockets.adapter.rooms.get(room.code) ?? []) {
      const socket = io.sockets.sockets.get(socketId);
      socket?.emit('room:state', roomState(room, rooms, socket.data.clientId));
    }
  }, {
    botDelayMs: options.botDelayMs,
    saves,
  });

  saves.sweep();
  const sweeper = setInterval(() => {
    rooms.sweep();
    saves.sweep();
  }, 10 * 60 * 1000);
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
    // id = öffentliche Kennung dieses Geräts: daran erkennt es sich im Raumzustand wieder
    socket.emit('app:hello', { build, id: publicId(socket.data.clientId) });
    // Hinter dem Proxy (Coolify) steht die echte Adresse als letzter Eintrag in X-Forwarded-For
    const forwarded = String(socket.handshake.headers['x-forwarded-for'] ?? '').split(',').at(-1)?.trim();
    const client = lobby.connect(socket.data.clientId, {
      ip: forwarded || socket.handshake.address,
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
    // Uhrenabgleich: Clients messen damit den Abstand ihrer Uhr zur Serverzeit (z. B. damit der
    // Schieber im Münzschieber auf allen Geräten gleich läuft).
    let timeAsked = 0;
    socket.on('app:time', (ack: unknown) => {
      if (typeof ack === 'function' && ++timeAsked <= 200) ack(Date.now());
    });
    socket.on('disconnect', () => client.disconnect());
  });

  return { app, httpServer, io, rooms, lobby, saves };
}
