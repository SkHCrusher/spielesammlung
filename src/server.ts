import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server } from 'socket.io';
import { MAX_PLAYERS, RoomStore, sanitizeName, type Room } from './rooms.js';

const PORT = Number(process.env.PORT ?? 3000);
const publicDir = fileURLToPath(new URL('../public', import.meta.url));

const app = express();
app.disable('x-powered-by');
app.get('/health', (_req, res) => {
  res.json({ ok: true });
});
app.use(express.static(publicDir));

const httpServer = createServer(app);
const io = new Server(httpServer);
const rooms = new RoomStore();

type Ack = (response: { ok: true; code: string } | { ok: false; error: string }) => void;

function broadcastRoom(room: Room): void {
  io.to(room.code).emit('room:state', {
    code: room.code,
    players: [...room.players.values()].map((p) => ({ id: p.id, name: p.name })),
  });
}

io.on('connection', (socket) => {
  let current: Room | undefined;

  function leaveCurrent(): void {
    if (!current) return;
    const room = current;
    current = undefined;
    socket.leave(room.code);
    rooms.leave(room, socket.id);
    broadcastRoom(room);
  }

  function enter(room: Room, name: string): void {
    leaveCurrent();
    rooms.join(room, { id: socket.id, name });
    socket.join(room.code);
    current = room;
    broadcastRoom(room);
  }

  socket.on('room:create', (payload: { name?: unknown }, ack: Ack) => {
    if (typeof ack !== 'function') return;
    const name = sanitizeName(payload?.name);
    if (!name) return ack({ ok: false, error: 'Bitte gib einen Namen ein.' });

    const room = rooms.create();
    enter(room, name);
    ack({ ok: true, code: room.code });
  });

  socket.on('room:join', (payload: { code?: unknown; name?: unknown }, ack: Ack) => {
    if (typeof ack !== 'function') return;
    const name = sanitizeName(payload?.name);
    if (!name) return ack({ ok: false, error: 'Bitte gib einen Namen ein.' });

    const room = rooms.get(String(payload?.code ?? ''));
    if (!room) return ack({ ok: false, error: 'Diesen Raum gibt es nicht.' });
    if (room.players.size >= MAX_PLAYERS && !room.players.has(socket.id)) {
      return ack({ ok: false, error: `Der Raum ist voll (max. ${MAX_PLAYERS}).` });
    }

    enter(room, name);
    ack({ ok: true, code: room.code });
  });

  socket.on('room:leave', leaveCurrent);
  socket.on('disconnect', leaveCurrent);
});

httpServer.listen(PORT, () => {
  console.log(`Spielesammlung läuft auf Port ${PORT}`);
});

function shutdown(): void {
  io.close();
  httpServer.close(() => process.exit(0));
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
