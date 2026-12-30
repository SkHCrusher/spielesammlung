// Room management shared by all games: players join a room via a short code,
// the server is the single source of truth for who is in which room.
//
// Players are identified by a stable client id (kept in the browser's localStorage), not by the
// socket id. That way a phone that locks its screen or loses Wi-Fi for a moment simply reconnects
// and keeps its place in a running game.

import { createHash, randomBytes, randomInt } from 'node:crypto';
import { deserialize, serialize } from 'node:v8';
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
  /** Von welcher Adresse der Raum eröffnet wurde (für die Obergrenze je Adresse; wird nie gesichert). */
  origin?: string;
  /** Zuletzt gespeicherter Stand (als Text) – nur für Räume, deren Spiel gespeichert wird. */
  saved?: string;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I/O to avoid confusion with 1/0
const CODE_LENGTH = 4;
export const MAX_PLAYERS = 8;
/** Obergrenze offener Räume – darüber werden zuerst verlassene Räume geräumt, sonst gibt es keinen neuen. */
export const MAX_ROOMS = 2000;
/** So viele offene Räume darf eine Adresse haben – sonst könnte sie allein die Räume aller anderen verdrängen. */
export const MAX_ROOMS_PER_ORIGIN = 50;
/** Format der Raumsicherung – ändert es sich, werden ältere Sicherungen nicht mehr geladen. */
const DUMP_VERSION = 1;

/**
 * Öffentliche Kennung eines Geräts. Die Geräte-ID selbst ist das „Passwort“ eines Geräts (damit
 * kommt es nach einem Verbindungsabbruch zurück) und verlässt den Server nie – andere im Raum
 * sehen nur diese abgeleitete Kennung und können sich damit nicht als jemand anderes ausgeben.
 */
const ID_SALT = randomBytes(16);
const publicIds = new Map<string, string>();
export function publicId(clientId: string): string {
  let id = publicIds.get(clientId);
  if (!id) {
    id = createHash('sha256').update(ID_SALT).update(clientId).digest('hex').slice(0, 16);
    if (publicIds.size > 50_000) publicIds.clear();
    publicIds.set(clientId, id);
  }
  return id;
}
/** Leere Räume bleiben so lange erhalten, damit man nach einem Verbindungsabbruch zurückkommt. */
export const EMPTY_ROOM_TTL_MS = 2 * 60 * 60 * 1000;

export class RoomStore {
  private rooms = new Map<string, Room>();

  constructor(private readonly random?: Random) {}

  /**
   * Platz für einen weiteren Raum? Räumt dafür notfalls den am längsten verlassenen Raum. Hat die Adresse
   * selbst schon zu viele offen, weicht nur einer von ihren eigenen – nie der von jemand anderem.
   */
  makeSpace(origin?: string, maxPerOrigin = MAX_ROOMS_PER_ORIGIN): boolean {
    const own = origin === undefined ? [] : this.all().filter((room) => room.origin === origin);
    if (own.length >= maxPerOrigin) return this.evictOldest(own);
    return this.rooms.size < MAX_ROOMS || this.evictOldest(this.rooms.values());
  }

  /** Löscht den am längsten verlassenen dieser Räume; false, wenn in allen noch jemand ist. */
  private evictOldest(candidates: Iterable<Room>): boolean {
    let oldest: Room | undefined;
    for (const room of candidates) {
      if (room.emptySince !== null && (!oldest || room.emptySince < oldest.emptySince!)) oldest = room;
    }
    if (!oldest) return false;
    this.rooms.delete(oldest.code);
    return true;
  }

  create(definition: GameDefinition | string, mode: Mode = 'online'): Room {
    const def = typeof definition === 'string' ? getGame(definition) : definition;
    if (!def) throw new Error(`Unbekanntes Spiel: ${String(definition)}`);
    let code: string;
    do {
      // Kryptografischer Zufall: Raumcodes lassen sich nicht vorhersagen
      code = Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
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

  /** Erster Raum, auf den die Bedingung zutrifft. */
  find(match: (room: Room) => boolean): Room | undefined {
    for (const room of this.rooms.values()) if (match(room)) return room;
    return undefined;
  }

  join(room: Room, id: string, name: string): void {
    room.players.set(id, { id, name, connected: true });
    room.emptySince = null;
    if (!room.hostId || !room.players.has(room.hostId)) room.hostId = id;
  }

  /**
   * Darf dieses Gerät leiten (starten, auslosen, andere entfernen)? Die Spielleitung – oder alle,
   * solange sie nicht verbunden ist, damit niemand festsitzt. Andere Geräte aussperren darf die
   * Vertretung nicht (siehe `isHost`): Ein kurzer Funkaussetzer der Spielleitung genügte sonst dafür.
   */
  canLead(room: Room, id: string): boolean {
    if (!room.players.has(id)) return false;
    return room.hostId === id || !room.players.get(room.hostId ?? '')?.connected;
  }

  /** Ist dieses Gerät selbst die Spielleitung – nicht nur die Vertretung? */
  isHost(room: Room, id: string): boolean {
    return room.players.has(id) && room.hostId === id;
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

  /** Alle offenen Räume. */
  all(): Room[] {
    return [...this.rooms.values()];
  }

  /**
   * Sichert alle offenen Räume samt Spielstand – damit laufende Partien einen Neustart des Servers
   * (z. B. ein Update) überstehen. Ein Raum, der sich nicht sichern lässt, wird ausgelassen.
   */
  dump(): Buffer {
    const list: Buffer[] = [];
    for (const room of this.rooms.values()) {
      try {
        list.push(serialize({
          code: room.code,
          players: [...room.players.values()].map((p) => ({ id: p.id, name: p.name })),
          createdAt: room.createdAt,
          type: room.type,
          mode: room.mode,
          hostId: room.hostId,
          banned: [...room.banned],
          saved: room.saved,
          game: room.game.freeze(),
        }));
      } catch (error) {
        console.error(`Raum ${room.code} (${room.type}) lässt sich nicht sichern:`, error);
      }
    }
    return serialize({ version: DUMP_VERSION, rooms: list });
  }

  /**
   * Lädt gesicherte Räume. Niemand ist danach verbunden – die Geräte melden sich von selbst wieder
   * an ihrem Platz. Liefert die Zahl der wiederhergestellten Räume; Unlesbares wird übergangen.
   */
  load(dump: Uint8Array, now = Date.now()): number {
    let count = 0;
    try {
      const data = deserialize(dump) as { version?: number; rooms?: Buffer[] };
      if (data?.version !== DUMP_VERSION || !Array.isArray(data.rooms)) return 0;
      for (const entry of data.rooms) {
        try {
          const saved = deserialize(entry) as {
            code: string; players: { id: string; name: string }[]; createdAt: number; type: string; mode: Mode;
            hostId: string | null; banned: string[]; saved?: string; game: Record<string, unknown>;
          };
          const def = getGame(saved.type);
          if (!def || this.rooms.has(saved.code) || this.rooms.size >= MAX_ROOMS) continue;
          const game = def.create(this.random);
          game.thaw(saved.game);
          this.rooms.set(saved.code, {
            code: saved.code,
            players: new Map(saved.players.map((p) => [p.id, { id: p.id, name: p.name, connected: false }])),
            createdAt: saved.createdAt,
            emptySince: now,
            type: saved.type,
            mode: saved.mode,
            game,
            hostId: saved.hostId,
            banned: new Set(saved.banned),
            saved: saved.saved,
          });
          count++;
        } catch (error) {
          console.error('Ein gesicherter Raum ließ sich nicht wiederherstellen:', error);
        }
      }
    } catch (error) {
      console.error('Gesicherte Räume sind unlesbar:', error);
    }
    return count;
  }
}

/**
 * Text aus einer Nachricht vom Client: nur echte Texte (und Zahlen) zählen. Alles andere wird zum
 * leeren Text – ein untergeschobenes Objekt darf den Server nicht aus dem Tritt bringen.
 */
export function text(value: unknown): string {
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
}

export function normalizeCode(code: unknown): string {
  return text(code).trim().toUpperCase().slice(0, 16);
}

export function sanitizeName(name: unknown): string | null {
  const clean = text(name).slice(0, 200).replace(/\s+/g, ' ').trim().slice(0, 20);
  return clean.length > 0 ? clean : null;
}

export function sanitizeClientId(id: unknown): string | null {
  const clean = text(id);
  return /^[A-Za-z0-9-]{8,64}$/.test(clean) ? clean : null;
}
