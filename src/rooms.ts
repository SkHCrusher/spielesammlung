// Room management shared by all games: players join a room via a short code,
// the server is the single source of truth for who is in which room.
//
// Players are identified by a stable client id (kept in the browser's localStorage), not by the
// socket id. That way a phone that locks its screen or loses Wi-Fi for a moment simply reconnects
// and keeps its place in a running game.

import { getGame, type GameDefinition, type Mode } from './games/registry.js';
import type { Random, TableGame } from './games/table.js';

export interface Player {
  id: string; // client id
  name: string;
  connected: boolean;
}

export interface Room {
  code: string;
  players: Map<string, Player>;
  createdAt: number;
  /** Zeitpunkt, seit dem niemand mehr verbunden ist (für das Aufräumen). */
  emptySince: number | null;
  /** Welches Spiel (Eintrag aus dem Spieleverzeichnis). */
  type: string;
  /** solo/local: nur dieses Gerät; online: andere können per Link beitreten. */
  mode: Mode;
  game: TableGame;
  /** Spielleitung: wer den Raum eröffnet hat (startet das Spiel, darf andere entfernen). */
  hostId: string | null;
  /** Geräte, die die Spielleitung entfernt hat – sie können nicht wieder beitreten. */
  banned: Set<string>;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I/O to avoid confusion with 1/0
const CODE_LENGTH = 4;
export const MAX_PLAYERS = 8;
/** Leere Räume bleiben so lange erhalten, damit man nach einem Verbindungsabbruch zurückkommt. */
export const EMPTY_ROOM_TTL_MS = 2 * 60 * 60 * 1000;

export class RoomStore {
  private rooms = new Map<string, Room>();

  constructor(private readonly random?: Random) {}

  create(definition: GameDefinition | string, mode: Mode = 'online'): Room {
    const def = typeof definition === 'string' ? getGame(definition) : definition;
    if (!def) throw new Error(`Unbekanntes Spiel: ${String(definition)}`);
    let code: string;
    do {
      code = Array.from(
        { length: CODE_LENGTH },
        () => CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)],
      ).join('');
    } while (this.rooms.has(code));

    const room: Room = {
      code,
      players: new Map(),
      createdAt: Date.now(),
      emptySince: null,
      type: def.id,
      mode,
      game: def.create(this.random),
      hostId: null,
      banned: new Set(),
    };
    this.rooms.set(code, room);
    return room;
  }

  get(code: string): Room | undefined {
    return this.rooms.get(normalizeCode(code));
  }

  join(room: Room, id: string, name: string): void {
    room.players.set(id, { id, name, connected: true });
    room.emptySince = null;
    if (!room.hostId || !room.players.has(room.hostId)) room.hostId = id;
  }

  /**
   * Darf dieses Gerät leiten (starten, auslosen, andere entfernen)? Die Spielleitung – oder alle,
   * solange sie nicht verbunden ist, damit niemand festsitzt.
   */
  canLead(room: Room, id: string): boolean {
    if (!room.players.has(id)) return false;
    return room.hostId === id || !room.players.get(room.hostId ?? '')?.connected;
  }

  /** Spielleitung entfernt ein Gerät aus dem Raum; es kann nicht wieder beitreten. */
  kick(room: Room, playerId: string): void {
    room.banned.add(playerId);
    this.leave(room, playerId);
  }

  /** Verbindung weg, Platz bleibt erhalten. */
  disconnect(room: Room, playerId: string): void {
    const player = room.players.get(playerId);
    if (player) player.connected = false;
    this.markIfEmpty(room);
  }

  /** Bewusst verlassen: Spieler wird entfernt, in der Einrichtung auch seine Plätze. */
  leave(room: Room, playerId: string): void {
    room.players.delete(playerId);
    room.game.removeSeatsOf(playerId);
    if (room.hostId === playerId) {
      // Leitung geht an das nächste Gerät, bevorzugt an eines, das gerade verbunden ist.
      const next = [...room.players.values()].sort((a, b) => Number(b.connected) - Number(a.connected))[0];
      room.hostId = next?.id ?? null;
    }
    this.markIfEmpty(room);
  }

  connectedIds(room: Room): Set<string> {
    return new Set([...room.players.values()].filter((p) => p.connected).map((p) => p.id));
  }

  /** Löscht Räume, in denen schon länger niemand mehr verbunden ist. */
  sweep(now = Date.now()): void {
    for (const room of this.rooms.values()) {
      if (room.emptySince !== null && now - room.emptySince > EMPTY_ROOM_TTL_MS) {
        this.rooms.delete(room.code);
      }
    }
  }

  private markIfEmpty(room: Room): void {
    const anyoneConnected = [...room.players.values()].some((p) => p.connected);
    if (!anyoneConnected && room.emptySince === null) room.emptySince = Date.now();
  }

  get size(): number {
    return this.rooms.size;
  }
}

export function normalizeCode(code: string): string {
  return String(code ?? '').trim().toUpperCase();
}

export function sanitizeName(name: unknown): string | null {
  const clean = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 20);
  return clean.length > 0 ? clean : null;
}

export function sanitizeClientId(id: unknown): string | null {
  const clean = String(id ?? '');
  return /^[A-Za-z0-9-]{8,64}$/.test(clean) ? clean : null;
}
