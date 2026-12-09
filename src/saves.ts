// Gespeicherte Spielstände: je Gerät und Spiel eine kleine Datei im Datenordner (DATA_DIR).
// So übersteht ein Solo-Spiel auch einen Neustart des Servers. Ohne Datenordner wird nichts gespeichert.

import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, statSync, unlinkSync } from 'node:fs';
import { rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface SaveRecord {
  game: string;
  /** Name, unter dem gespielt wurde. */
  name: string;
  savedAt: number;
  /** Kurzbeschreibung für „Weiterspielen?“ (z. B. „37 Münzen · Runde 12“). */
  summary: string;
  /** Der Spielstand selbst – was das Spiel mit snapshot() geliefert hat. */
  data: unknown;
}

/** Stände, die so lange niemand angefasst hat, werden gelöscht. */
export const SAVE_TTL_MS = 180 * 24 * 60 * 60 * 1000;

/** Mehr Stände werden nicht aufbewahrt – die ältesten weichen zuerst (Schutz vor vollgeschriebener Platte). */
export const MAX_SAVES = 20_000;

export class SaveStore {
  private dir: string | null;
  /** Laufende Schreibvorgänge je Datei – nacheinander, damit der neueste Stand gewinnt. */
  private writes = new Map<string, Promise<void>>();

  constructor(dir: string | null | undefined) {
    this.dir = dir || null;
    if (!this.dir) return;
    try {
      mkdirSync(this.dir, { recursive: true });
    } catch (error) {
      console.error(`Datenordner ${this.dir} nicht nutzbar – Spielstände werden nicht gespeichert:`, error);
      this.dir = null;
    }
  }

  get enabled(): boolean {
    return this.dir !== null;
  }

  /** Dateiname ohne Rückschluss auf die Geräte-ID. */
  private file(clientId: string, game: string): string {
    return join(this.dir!, `${createHash('sha256').update(`${game}:${clientId}`).digest('hex')}.json`);
  }

  get(clientId: string, game: string): SaveRecord | null {
    if (!this.dir) return null;
    try {
      const record = JSON.parse(readFileSync(this.file(clientId, game), 'utf8')) as Partial<SaveRecord> | null;
      if (!record || record.game !== game || typeof record.name !== 'string' || typeof record.summary !== 'string'
        || typeof record.savedAt !== 'number') return null;
      return record as SaveRecord;
    } catch {
      return null; // keine Datei oder unlesbar
    }
  }

  put(clientId: string, record: SaveRecord): void {
    if (!this.dir) return;
    const file = this.file(clientId, record.game);
    const body = JSON.stringify(record);
    this.queue(file, async () => {
      await writeFile(`${file}.tmp`, body);
      await rename(`${file}.tmp`, file);
    });
  }

  delete(clientId: string, game: string): void {
    if (!this.dir) return;
    const file = this.file(clientId, game);
    this.queue(file, () => unlink(file).catch(() => {}));
  }

  private queue(file: string, task: () => Promise<void>): void {
    const next = (this.writes.get(file) ?? Promise.resolve()).then(task).catch((error) => {
      console.error('Spielstand konnte nicht gespeichert werden:', error);
    });
    this.writes.set(file, next);
    void next.then(() => {
      if (this.writes.get(file) === next) this.writes.delete(file);
    });
  }

  /** Wartet, bis alles geschrieben ist (vor dem Beenden und in Tests). */
  async flush(): Promise<void> {
    await Promise.all(this.writes.values());
  }

  /** Löscht lange nicht mehr benutzte Stände – und die ältesten, wenn es zu viele werden. */
  sweep(now = Date.now(), max = MAX_SAVES): void {
    if (!this.dir) return;
    try {
      const kept: { file: string; mtime: number }[] = [];
      for (const name of readdirSync(this.dir)) {
        if (!name.endsWith('.json')) continue;
        const file = join(this.dir, name);
        const mtime = statSync(file).mtimeMs;
        if (now - mtime > SAVE_TTL_MS) unlinkSync(file);
        else kept.push({ file, mtime });
      }
      if (kept.length > max) {
        kept.sort((a, b) => a.mtime - b.mtime);
        for (const { file } of kept.slice(0, kept.length - max)) unlinkSync(file);
      }
    } catch (error) {
      console.error('Aufräumen der Spielstände fehlgeschlagen:', error);
    }
  }
}
