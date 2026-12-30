import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server, type Socket } from 'socket.io';
import { catalog, getGame } from './games/registry.js';
import type { Random } from './games/table.js';
import { addressKey, Limiter, Lobby, roomState } from './lobby.js';
import { SaveStore } from './saves.js';
import { publicId, RoomStore, sanitizeClientId } from './rooms.js';

const publicDir = fileURLToPath(new URL('../public', import.meta.url));
const indexHtml = fileURLToPath(new URL('../public/index.html', import.meta.url));

export interface GameServerOptions {
  /** Würfelquelle für Tests; Standard ist ein kryptografisch sicherer Zufall. */
  random?: Random;
  /** Zufall fürs Auslosen der Reihenfolge beim Start; Standard ist echter Zufall. */
  seatOrder?: Random;
  /** Pause zwischen zwei Schritten eines Computer-Spielers. */
  botDelayMs?: number;
  /** Kennung der laufenden Version; ändert sie sich, bieten offene Seiten „Aktualisieren“ an. */
  build?: string;
  /** Ordner für gespeicherte Spielstände; Standard ist DATA_DIR. Ohne Ordner wird nichts gespeichert. */
  dataDir?: string | null;
  /** Abstand, in dem offene Räume gesichert werden (Standard 5 Sekunden). */
  roomSaveMs?: number;
  /** Wie viele Verbindungen eine Adresse gleichzeitig offen haben darf (Standard 60). */
  maxConnectionsPerIp?: number;
  /** Wie viele neue Verbindungen eine Adresse pro Minute aufbauen darf (Standard 300). */
  maxConnectsPerMinute?: number;
  /** Wie viele Räume eine Adresse gleichzeitig offen haben darf (Standard 50). */
  maxRoomsPerIp?: number;
  /** Wie viele Räume eine Adresse pro Minute anlegen darf (Standard 30). */
  maxCreatesPerMinute?: number;
}

/** Baut HTTP-Server, Socket.IO und Lobby auf – ohne zu lauschen (praktisch für Tests). */
const OUTDATED = 'Es gibt eine neue Version – bitte aktualisiere die Seite, um weiterzuspielen.';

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
    // Ausgeliefert wird über HTTPS (Proxy davor): Browser sollen künftig nur noch so kommen
    res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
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
    seatOrder: options.seatOrder,
    maxRoomsPerIp: options.maxRoomsPerIp,
    maxCreatesPerMinute: options.maxCreatesPerMinute,
  });

  // Offene Räume sichern: So übersteht eine laufende Partie einen Neustart des Servers (z. B. ein Update).
  // Gesichert wird regelmäßig und beim Beenden; beim Start wird die letzte Sicherung geladen.
  const dataDir = options.dataDir === undefined ? process.env.DATA_DIR : options.dataDir;
  const roomFile = saves.enabled && dataDir ? join(dataDir, 'raeume.bin') : null;
  if (roomFile && existsSync(roomFile)) {
    try {
      const count = rooms.load(readFileSync(roomFile));
      if (count) console.log(`${count} offene Räume wiederhergestellt`);
    } catch (error) {
      console.error('Gesicherte Räume konnten nicht geladen werden:', error);
    }
  }
  let lastDump = '';
  const saveRooms = (): void => {
    if (!roomFile) return;
    try {
      const dump = rooms.dump();
      const mark = createHash('sha1').update(dump).digest('hex');
      if (mark === lastDump) return;
      writeFileSync(`${roomFile}.tmp`, dump);
      renameSync(`${roomFile}.tmp`, roomFile);
      lastDump = mark;
    } catch (error) {
      console.error('Offene Räume konnten nicht gesichert werden:', error);
    }
  };
  const roomSaver = setInterval(saveRooms, options.roomSaveMs ?? 5000);
  roomSaver.unref();

  saves.sweep();
  const sweeper = setInterval(() => {
    rooms.sweep();
    saves.sweep();
  }, 10 * 60 * 1000);
  sweeper.unref();
  httpServer.on('close', () => {
    clearInterval(sweeper);
    clearInterval(roomSaver);
    lobby.stop();
  });

  // Hinter dem Proxy (Coolify) steht die echte Adresse als letzter Eintrag in X-Forwarded-For
  const addressOf = (socket: Socket): string =>
    addressKey(String(socket.handshake.headers['x-forwarded-for'] ?? '').split(',').at(-1)?.trim() || socket.handshake.address);
  // Grenzen je Adresse: Jede Verbindung hat ihre eigene Nachrichten-Bremse – ohne diese Grenzen
  // ließe sie sich mit beliebig vielen Verbindungen umgehen.
  const maxOpen = options.maxConnectionsPerIp ?? 60;
  const connects = new Limiter(options.maxConnectsPerMinute ?? 300, 60_000);
  const open = new Map<string, number>();

  io.use((socket, next) => {
    const ip = addressOf(socket);
    if (connects.blocked(ip) || (open.get(ip) ?? 0) >= maxOpen) return next(new Error('Zu viele Verbindungen – bitte warte einen Moment.'));
    connects.note(ip);
    const clientId = sanitizeClientId(socket.handshake.auth?.clientId);
    if (!clientId) return next(new Error('Ungültige Geräte-ID'));
    socket.data.clientId = clientId;
    // Mit welcher Version die Seite geladen wurde (beim ersten Verbinden noch unbekannt = frisch geladen)
    const loaded = socket.handshake.auth?.build;
    socket.data.build = typeof loaded === 'string' && loaded ? loaded.slice(0, 80) : build;
    next();
  });

  io.on('connection', (socket: Socket) => {
    // id = öffentliche Kennung dieses Geräts: daran erkennt es sich im Raumzustand wieder
    socket.emit('app:hello', { build, id: publicId(socket.data.clientId) });
    const ip = addressOf(socket);
    open.set(ip, (open.get(ip) ?? 0) + 1);
    const client = lobby.connect(socket.data.clientId, {
      ip,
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
      // Seite älter als der Server: Sie kennt womöglich andere Regeln – erst aktualisieren, dann weiterspielen
      if (event.startsWith('game:') && socket.data.build !== build) {
        if (typeof ack === 'function') ack({ ok: false, error: OUTDATED, outdated: true });
        return;
      }
      client.handle(event, args[0], ack);
    });
    // Uhrenabgleich: Clients messen damit den Abstand ihrer Uhr zur Serverzeit (z. B. damit der
    // Schieber im Münzschieber auf allen Geräten gleich läuft).
    let timeAsked = 0;
    socket.on('app:time', (ack: unknown) => {
      if (typeof ack === 'function' && ++timeAsked <= 200) ack(Date.now());
    });
    socket.on('disconnect', () => {
      const left = (open.get(ip) ?? 1) - 1;
      if (left > 0) open.set(ip, left);
      else open.delete(ip);
      client.disconnect();
    });
  });

  return { app, httpServer, io, rooms, lobby, saves, saveRooms };
}
