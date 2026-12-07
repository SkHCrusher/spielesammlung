// Room management shared by all games: players join a room via a short code,
// the server is the single source of truth for who is in which room.

export interface Player {
  id: string; // socket id
  name: string;
}

export interface Room {
  code: string;
  players: Map<string, Player>;
  createdAt: number;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I/O to avoid confusion with 1/0
const CODE_LENGTH = 4;
export const MAX_PLAYERS = 8;

export class RoomStore {
  private rooms = new Map<string, Room>();

  create(): Room {
    let code: string;
    do {
      code = Array.from(
        { length: CODE_LENGTH },
        () => CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)],
      ).join('');
    } while (this.rooms.has(code));

    const room: Room = { code, players: new Map(), createdAt: Date.now() };
    this.rooms.set(code, room);
    return room;
  }

  get(code: string): Room | undefined {
    return this.rooms.get(normalizeCode(code));
  }

  join(room: Room, player: Player): void {
    room.players.set(player.id, player);
  }

  /** Removes the player from the room and deletes the room once it is empty. */
  leave(room: Room, playerId: string): void {
    room.players.delete(playerId);
    if (room.players.size === 0) {
      this.rooms.delete(room.code);
    }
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
