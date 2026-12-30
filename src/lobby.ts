// Zentrale Raum- und Lobby-Logik für alle Spiele, unabhängig vom Transport (Socket.IO, Tests …):
// Räume anlegen, per Code/Link beitreten, verlassen, Wiederverbinden, Plätze verwalten,
// Computer-Spieler takten und Spielzüge mit Rechteprüfung an das jeweilige Spiel weitergeben.

import { getGame, isMode } from './games/registry.js';
import { randomInt } from 'node:crypto';
import { isIPv6 } from 'node:net';
import type { ActionResult } from './games/table.js';
import type { Random } from './games/table.js';
import type { SaveStore } from './saves.js';
import { MAX_PLAYERS, publicId, RoomStore, sanitizeName, text, type Room } from './rooms.js';

export type AckResponse =
  | { ok: true; code?: string; game?: string; mode?: string; save?: { summary: string; savedAt: number } | null }
  // gone: den Raum gibt es nicht (mehr) – der Client vergisst ihn dann
  | { ok: false; error: string; gone?: boolean };
export type Ack = (response: AckResponse) => void;

/** Was die Lobby von der Verbindung eines Geräts braucht. */
export interface ClientLink {
  join(code: string): void;
  leave(code: string): void;
  /** Die Spielleitung hat dieses Gerät aus dem Raum entfernt. */
  kicked?(code: string): void;
  /** Adresse des Geräts – für Grenzen gegen Durchprobieren von Raumcodes und Massen-Anlegen von Räumen. */
  ip?: string;
}

/** Zählt Ereignisse je Schlüssel in einem Zeitfenster (z. B. Fehlversuche je Adresse pro Minute). */
export class Limiter {
  private hits = new Map<string, { count: number; until: number }>();

  constructor(private readonly max: number, private readonly windowMs: number) {}

  /** Ist die Grenze schon erreicht? */
  blocked(key: string, now = Date.now()): boolean {
    const hit = this.hits.get(key);
    return !!hit && hit.until > now && hit.count >= this.max;
  }

  note(key: string, now = Date.now(), amount = 1): void {
    if (this.hits.size > 10_000) for (const [k, h] of this.hits) if (h.until <= now) this.hits.delete(k);
    const hit = this.hits.get(key);
    if (hit && hit.until > now) hit.count += amount;
    else this.hits.set(key, { count: amount, until: now + this.windowMs });
  }
}

const TOO_MANY = 'Zu viele Versuche – bitte warte einen Moment.';
/** Nachrichten je Verbindung: so viele auf einmal, danach so viele pro Sekunde. */
const BURST = 60;
const PER_SECOND = 20;
/** Rechen-Budget je Adresse und Minute (Einheiten siehe `effort` in table.ts): 240 Einwürfe oder 20 Profi-Rätsel. */
const EFFORT_PER_MINUTE = 240;
/** Einen gespeicherten Stand fortsetzen: Dabei kann ein ganzes Rätsel neu gebaut werden. */
const RESUME_EFFORT = 12;

/**
 * Schlüssel für Grenzen je Adresse. Ein Anschluss bekommt bei IPv6 ein ganzes /64-Netz und könnte die
 * Adresse beliebig wechseln – darum zählt dort das Netz. In IPv6 verpackte IPv4-Adressen zählen als IPv4.
 */
export function addressKey(address: string): string {
  const ip = address.replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  if (!isIPv6(ip)) return address;
  // Der URL-Parser bringt jede Schreibweise auf eine Form: klein, ohne führende Nullen, höchstens ein „::“
  const [head, tail] = new URL(`http://[${ip}]`).hostname.slice(1, -1).split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right];
  if (groups.slice(0, 5).every((g) => g === '0') && groups[5] === 'ffff') {
    return groups.slice(6).flatMap((g) => [parseInt(g, 16) >> 8, parseInt(g, 16) & 255]).join('.');
  }
  return `${groups.slice(0, 4).join(':')}::/64`;
}

export interface LobbyOptions {
  /** Pause zwischen zwei Schritten eines Computer-Spielers (Animation + „Nachdenken“). */
  botDelayMs?: number;
  /** Speicher für Spielstände („Alleine spielen“ später fortsetzen). */
  saves?: SaveStore;
  /** Zufall fürs Auslosen der Reihenfolge beim Start (Tests legen ihn fest). */
  seatOrder?: Random;
  /** Wie viele Räume eine Adresse gleichzeitig offen haben darf (Standard MAX_ROOMS_PER_ORIGIN). */
  maxRoomsPerIp?: number;
  /** Wie viele Räume eine Adresse pro Minute anlegen darf (Standard 30). */
  maxCreatesPerMinute?: number;
}

/** Zustand eines Raums für die Clients; `viewerId` = Gerät, für das er bestimmt ist (verdeckte Spiele). */
export function roomState(room: Room, rooms: RoomStore, viewerId?: string) {
  return {
    code: room.code,
    type: room.type,
    mode: room.mode,
    // Nach außen nur öffentliche Kennungen – nie die Geräte-IDs selbst (siehe publicId)
    hostId: room.hostId && publicId(room.hostId),
    players: [...room.players.values()].map((p) => ({ id: publicId(p.id), name: p.name, connected: p.connected })),
    game: publicView(room.game.view(rooms.connectedIds(room), viewerId)),
  };
}

function publicView<V extends { seats: { ownerId: string }[] }>(view: V): V {
  return { ...view, seats: view.seats.map((s) => ({ ...s, ownerId: publicId(s.ownerId) })) };
}

export class Lobby {
  /** Offene Verbindungen pro Raum und Gerät – ein Gerät kann mehrere Tabs offen haben. */
  private connections = new Map<string, number>();
  private botTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Je Raum und Gerät: Funktionen, die die offenen Verbindungen aus dem Raum werfen. */
  private evictors = new Map<string, Set<() => void>>();
  private readonly botDelayMs: number;
  private readonly saves?: SaveStore;
  private readonly seatOrder: Random;
  /** Fehlgeschlagene Beitritte je Adresse (Raumcodes durchprobieren) und neue Räume je Adresse. */
  private readonly joinFails = new Limiter(20, 60_000);
  private readonly creates: Limiter;
  private readonly maxRoomsPerIp?: number;
  /** Verbrauchtes Rechen-Budget je Adresse. */
  private readonly efforts = new Limiter(EFFORT_PER_MINUTE, 60_000);
  /** Vorher rechnet kein Computer-Spieler wieder (Uhrzeit) – so bleibt immer Rechenzeit für die Menschen. */
  private botsRestUntil = 0;

  constructor(
    readonly rooms: RoomStore,
    private readonly publish: (room: Room) => void,
    options: LobbyOptions = {},
  ) {
    this.botDelayMs = options.botDelayMs ?? 1100;
    this.saves = options.saves;
    this.creates = new Limiter(options.maxCreatesPerMinute ?? 30, 60_000);
    this.maxRoomsPerIp = options.maxRoomsPerIp;
    this.seatOrder = options.seatOrder ?? randomInt;
  }

  /** Neuen Zustand an alle im Raum senden und ggf. den Computer-Spieler anstoßen. */
  broadcast(room: Room): void {
    this.autosave(room);
    this.publish(room);
    this.scheduleBot(room);
  }

  /**
   * „Alleine spielen“: Stand nach jedem Zug sichern, damit man später weiterspielen kann – auch
   * nach einem Neustart des Servers. Ist das Spiel vorbei, ist auch der Stand erledigt.
   */
  private autosave(room: Room): void {
    if (!this.saves?.enabled || room.mode !== 'alone' || !room.hostId) return;
    if (room.game.phase === 'finished') {
      if (room.saved !== undefined) this.saves.delete(room.hostId, room.type);
      room.saved = undefined;
      return;
    }
    const snapshot = room.game.snapshot();
    if (!snapshot) {
      // Läuft das Spiel, aber es gibt nichts (mehr) zum Weiterspielen, darf kein älterer Stand
      // liegen bleiben – sonst käme man damit hinter den jetzigen Stand zurück.
      if (room.game.phase === 'playing' && room.saved !== undefined) {
        this.saves.delete(room.hostId, room.type);
        room.saved = undefined;
      }
      return;
    }
    const text = JSON.stringify(snapshot.data);
    if (text === room.saved) return;
    room.saved = text;
    this.saves.put(room.hostId, {
      game: room.type,
      name: room.players.get(room.hostId)?.name ?? '',
      savedAt: Date.now(),
      summary: snapshot.summary,
      data: snapshot.data,
    });
  }

  stop(): void {
    for (const timer of this.botTimers.values()) clearTimeout(timer);
    this.botTimers.clear();
  }

  private scheduleBot(room: Room): void {
    if (this.botTimers.has(room.code) || !room.game.isBotTurn()) return;
    // Niemand schaut zu → Computer pausiert, bis jemand zurückkommt.
    if (this.rooms.connectedIds(room).size === 0) return;
    this.setBotTimer(room, this.botDelayMs + (room.game.botPauseMs() * this.botDelayMs) / 1100);
  }

  private setBotTimer(room: Room, delay: number): void {
    const timer = setTimeout(() => {
      this.botTimers.delete(room.code);
      // Hier fängt sonst niemand Fehler ab: Einer in einem einzigen Raum würde den ganzen Server beenden
      try {
        this.runBot(room);
      } catch (error) {
        console.error(`Computer-Zug in Raum ${room.code} (${room.type}) abgebrochen:`, error);
      }
    }, delay);
    timer.unref?.();
    this.botTimers.set(room.code, timer);
  }

  private runBot(room: Room): void {
    if (this.rooms.get(room.code) !== room || !room.game.isBotTurn()) return;
    // Inzwischen sind alle weg → pausieren; beim Wiederbeitritt geht es weiter.
    if (this.rooms.connectedIds(room).size === 0) return;
    const started = performance.now();
    if (started < this.botsRestUntil) return this.setBotTimer(room, this.botsRestUntil - started);
    let error: ActionResult;
    try {
      error = room.game.botStep();
    } finally {
      // So lange, wie der Zug gerechnet hat, ruhen alle Computer: höchstens die halbe Rechenzeit geht an sie
      const now = performance.now();
      this.botsRestUntil = now + (now - started);
    }
    if (error) {
      console.error(`Computer-Zug in Raum ${room.code} fehlgeschlagen: ${error}`);
      return;
    }
    this.broadcast(room);
  }

  /** Neue Verbindung eines Geräts; liefert die Funktionen für eingehende Nachrichten. */
  connect(clientId: string, link: ClientLink) {
    let current: Room | undefined;
    const key = (room: Room) => `${room.code}:${clientId}`;
    const ip = link.ip ?? 'unbekannt';
    let tokens = BURST;
    let refilled = Date.now();
    /** Nachrichten-Bremse je Verbindung: wer den Server flutet, wird ignoriert. */
    const allowed = (): boolean => {
      const now = Date.now();
      tokens = Math.min(BURST, tokens + ((now - refilled) / 1000) * PER_SECOND);
      refilled = now;
      if (tokens < 1) return false;
      tokens--;
      return true;
    };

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
        // Weiterspielen: gespeicherter Stand dieses Geräts (nur „Alleine spielen“)
        const resume = mode === 'alone' && payload.continue === true;
        // Läuft die eigene Partie noch (z. B. in einem anderen Tab), geht es genau dort weiter – so
        // gibt es von einem Spielstand nie zwei laufende Kopien, zwischen denen man wählen könnte.
        const running = resume ? this.rooms.find((r) => r.mode === 'alone' && r.type === definition.id
          && r.hostId === clientId && r.players.has(clientId) && r.game.phase === 'playing') : undefined;
        if (running) {
          enter(running, running.players.get(clientId)!.name, false);
          ack({ ok: true, code: running.code, game: running.type });
          return this.broadcast(running);
        }
        const save = resume ? this.saves?.get(clientId, definition.id) ?? null : null;
        const name = sanitizeName(payload.name) ?? sanitizeName(save?.name);
        // Für „zusammen an einem Gerät“ braucht das Gerät selbst keinen Namen.
        if (!name && mode !== 'local') return ack({ ok: false, error: 'Bitte gib deinen Namen ein.' });
        if (this.creates.blocked(ip)) return ack({ ok: false, error: TOO_MANY });
        if (save && this.efforts.blocked(ip)) return ack({ ok: false, error: TOO_MANY });
        this.creates.note(ip);
        if (save) this.efforts.note(ip, Date.now(), RESUME_EFFORT);
        if (!this.rooms.makeSpace(link.ip, this.maxRoomsPerIp)) return ack({ ok: false, error: 'Gerade sind zu viele Räume offen – bitte versuche es später noch einmal.' });

        const room = this.rooms.create(definition, mode);
        room.origin = link.ip;
        enter(room, name ?? 'Gerät', mode !== 'local');
        if (save && room.game.restore(save.data)) room.saved = JSON.stringify(save.data);
        // Gegen den Computer: so viele Computer-Mitspieler, wie das Spiel vorsieht. „Alleine“ bleibt allein.
        if (mode === 'solo') for (let i = 0; i < (definition.soloBots ?? 1); i++) room.game.addBot(clientId);
        // Spiele für genau eine Person haben nichts einzurichten – es geht gleich los
        if (definition.players.max === 1 && room.game.phase === 'setup') room.game.start(this.seatOrder);
        ack({ ok: true, code: room.code, game: room.type });
        this.broadcast(room);
      },

      'room:join': (payload, ack) => {
        if (!ack) return;
        if (this.joinFails.blocked(ip)) return ack({ ok: false, error: TOO_MANY });
        const room = this.rooms.get(text(payload.code));
        if (!room) {
          this.joinFails.note(ip);
          return ack({ ok: false, error: 'Diesen Raum gibt es nicht (mehr).', gone: true });
        }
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

      // Läuft der Raum noch, in dem dieses Gerät zuletzt war? (Für die Frage „Zurück in deine Partie?“)
      // Fremden Geräten verrät das nichts: ohne eigenen Platz sieht ein Raum aus wie keiner.
      'room:peek': (payload, ack) => {
        const room = this.rooms.get(text(payload.code));
        if (!room || !room.players.has(clientId) || room.banned.has(clientId)) return ack?.({ ok: false, error: 'Kein Raum.' });
        ack?.({ ok: true, game: room.type, mode: room.mode });
      },

      // Gibt es für dieses Gerät einen gespeicherten Stand? (Für die Frage „Weiterspielen?“)
      'save:info': (payload, ack) => {
        const save = this.saves?.get(clientId, text(payload.game)) ?? null;
        ack?.({ ok: true, save: save && { summary: save.summary, savedAt: save.savedAt } });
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
    const ALONE = 'Hier spielst du allein – für Mitspieler wähle eine andere Spielart.';
    /** Nur für die Spielleitung. */
    const lead = (handler: (room: Room, payload: Record<string, unknown>) => ActionResult) =>
      roomAction((room, payload) => (this.rooms.canLead(room, clientId) ? handler(room, payload) : NOT_HOST));
    /** Eigene Plätze darf jede/r ändern, fremde nur die Spielleitung. */
    const seatAction = (handler: (room: Room, seatId: string, payload: Record<string, unknown>) => ActionResult) =>
      roomAction((room, payload) => {
        if (!room.players.has(clientId)) return 'Du bist nicht (mehr) in diesem Raum.';
        const seatId = text(payload.seatId);
        const seat = room.game.seats.find((s) => s.id === seatId);
        if (!seat) return 'Diesen Platz gibt es nicht.';
        if (seat.ownerId !== clientId && !this.rooms.canLead(room, clientId)) return NOT_HOST;
        return handler(room, seatId, payload);
      });

    Object.assign(handlers, {
      'game:addSeat': roomAction((room, { name }) => (room.mode === 'alone' ? ALONE : room.players.has(clientId)
        ? withName(name, (n) => room.game.addSeat(clientId, n))
        : 'Du bist nicht (mehr) in diesem Raum.')),
      'game:addBot': lead((room) => (room.mode === 'alone' ? ALONE : room.game.addBot(clientId))),
      'game:removeSeat': seatAction((room, seatId) => room.game.removeSeat(seatId)),
      'game:renameSeat': seatAction((room, seatId, { name }) => withName(name, (n) => room.game.renameSeat(seatId, n))),
      'game:order': lead((room, { fixed }) => room.game.setFixedOrder(fixed === true)),
      'game:moveSeat': lead((room, { seatId, by }) => room.game.moveSeat(text(seatId), typeof by === 'number' ? by : 0)),
      'game:start': lead((room) => room.game.start(this.seatOrder)),
      'game:restart': lead((room) => room.game.restart()),
      'game:setting': lead((room, { id, value }) => room.game.setSetting(text(id), typeof value === 'number' ? value : NaN)),
      // Beenden darf die Spielleitung – und jede Person im Raum, wenn die Partie hängt, weil die, auf die
      // alle warten, nicht mehr verbunden sind.
      'game:end': roomAction((room) => {
        if (!room.players.has(clientId)) return 'Du bist nicht (mehr) in diesem Raum.';
        const stalled = room.game.stalledBy(this.rooms.connectedIds(room)).length > 0;
        return stalled || this.rooms.canLead(room, clientId) ? room.game.end(stalled) : NOT_HOST;
      }),
      // Spielleitung entfernt ein anderes Gerät samt seinen Plätzen aus dem Raum.
      // Das darf nur sie selbst, nicht ihre Vertretung: Das Entfernen sperrt ein Gerät dauerhaft aus.
      'room:kick': roomAction((room, { playerId }) => {
        if (!this.rooms.isHost(room, clientId)) return NOT_HOST;
        // Der Client kennt andere Geräte nur unter ihrer öffentlichen Kennung
        const id = [...room.players.keys()].find((p) => publicId(p) === text(playerId));
        if (id === clientId) return 'Du kannst dich nicht selbst entfernen – nutze „Verlassen“.';
        if (!id) return 'Dieses Gerät ist nicht (mehr) im Raum.';
        for (const evictor of [...(this.evictors.get(`${room.code}:${id}`) ?? [])]) evictor();
        this.evictors.delete(`${room.code}:${id}`);
        this.connections.delete(`${room.code}:${id}`);
        this.rooms.kick(room, id);
        return null;
      }),
      // Spielzüge: Läuft das Spiel, darf nur das Gerät ziehen, das dran ist.
      'game:move': roomAction((room, payload) => {
        const game = room.game;
        if (!room.players.has(clientId)) return 'Du bist nicht (mehr) in diesem Raum.';
        if (game.phase !== 'playing') return 'Das Spiel läuft nicht.';
        if (!game.canControl(clientId, this.rooms.connectedIds(room), payload)) {
          return game.isBotTurn() ? 'Der Computer ist gerade dran.' : 'Gerade ist jemand anderes dran.';
        }
        const effort = game.effort(payload.type, payload);
        if (effort > 0) {
          if (this.efforts.blocked(ip)) return TOO_MANY;
          this.efforts.note(ip, Date.now(), effort);
        }
        return game.move(payload.type, payload);
      }),
    });

    return {
      handle: (event: string, payload: unknown, ack?: unknown) => {
        const handler = Object.hasOwn(handlers, event) ? handlers[event] : undefined;
        if (!handler) return;
        if (!allowed()) {
          if (typeof ack === 'function') (ack as Ack)({ ok: false, error: TOO_MANY });
          return;
        }
        const data = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
        // Was auch immer ein Client schickt: ein Fehler in einer Nachricht darf nie den Server beenden
        try {
          handler(data, typeof ack === 'function' ? (ack as Ack) : undefined);
        } catch (error) {
          console.error(`Fehler bei „${event}“:`, error);
          if (typeof ack === 'function') (ack as Ack)({ ok: false, error: 'Das hat nicht geklappt.' });
        }
      },
      disconnect: () => {
        const room = detach();
        if (!room) return;
        this.rooms.disconnect(room, clientId);
        // Kommt nicht als Nachricht an, sondern vom Verbindungsabbruch – auch hier darf kein Fehler durch
        try {
          this.broadcast(room);
        } catch (error) {
          console.error(`Fehler beim Trennen in Raum ${room.code}:`, error);
        }
      },
    };
  }
}
