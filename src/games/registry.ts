// Verzeichnis aller Spiele der Sammlung: welche Spielarten jedes Spiel kann und wie es gebaut wird.
// Ein neues Spiel: TableGame erweitern und hier eintragen – Räume, Plätze, Computer-Gegner,
// Einladungslinks und Wiederverbinden kommen automatisch aus dem gemeinsamen Kern.

import type { Random, TableGame } from './table.js';
import { FlunkerbecherGame } from './flunkerbecher/game.js';
import { FlurfunkGame } from './flurfunk/game.js';
import { DoppelkopfGame } from './doppelkopf/game.js';
import { EinundzwanzigGame } from './einundzwanzig/game.js';
import { FlickenlandGame } from './flickenland/game.js';
import { MuenzschieberGame } from './muenzschieber/game.js';
import { SchiffeGame } from './schiffe/game.js';
import { InselfluchtGame } from './inselflucht/game.js';
import { LevelsprungGame } from './levelsprung/game.js';
import { SticheleiGame } from './stichelei/game.js';
import { StoerfallGame } from './stoerfall/game.js';
import { WuerfelGame } from './wuerfel/game.js';

/** alone = ganz allein, solo = gegen den Computer, local = mehrere an einem Gerät, online = Raum mit Einladungslink */
export type Mode = 'alone' | 'solo' | 'local' | 'online';
export const MODES: readonly Mode[] = ['alone', 'solo', 'local', 'online'];

/** Wonach das Regal sortieren lässt. */
export const KINDS = ['Würfel', 'Karten', 'Brett', 'Geschick', 'Rätsel'] as const;
export type Kind = (typeof KINDS)[number];

export interface GameDefinition {
  id: string;
  kind: Kind;
  title: string;
  tagline: string;
  players: { min: number; max: number };
  duration: string;
  modes: readonly Mode[];
  /** Computer-Gegner, die „gegen den Computer“ schon am Tisch sitzen (Standard: 1). */
  soloBots?: number;
  create(random?: Random): TableGame;
}

export const GAMES: Record<string, GameDefinition> = {
  wuerfel: {
    id: 'wuerfel',
    kind: 'Würfel',
    title: 'Würfelglück',
    tagline: 'Fünf Würfel, drei Würfe, dreizehn Felder. Wer füllt den Block am besten?',
    players: { min: 1, max: 6 },
    duration: '20–40 Min.',
    modes: MODES,
    create: (random) => new WuerfelGame(random),
  },
  einundzwanzig: {
    id: 'einundzwanzig',
    kind: 'Karten',
    title: 'Einundzwanzig',
    tagline: 'Alle gegen den Geber: Wer kommt näher an 21, ohne sich zu überkaufen?',
    players: { min: 1, max: 6 },
    duration: '10–30 Min.',
    modes: MODES,
    create: (random) => new EinundzwanzigGame(random),
  },
  muenzschieber: {
    id: 'muenzschieber',
    kind: 'Geschick',
    title: 'Münzschieber',
    tagline: 'Alle am selben Automaten: Münze einwerfen, der Schieber drückt – wer räumt die Kante ab?',
    players: { min: 1, max: 6 },
    duration: '10–20 Min.',
    modes: MODES,
    create: (random) => new MuenzschieberGame(random),
  },
  schiffe: {
    id: 'schiffe',
    kind: 'Brett',
    title: 'Schiffe versenken',
    tagline: 'Flotte verdeckt aufstellen, abwechselnd schießen – wer versenkt zuerst alle Schiffe?',
    players: { min: 2, max: 2 },
    duration: '10–20 Min.',
    modes: ['solo', 'local', 'online'],
    create: (random) => new SchiffeGame(random),
  },
  flickenland: {
    id: 'flickenland',
    kind: 'Brett',
    title: 'Rostland',
    tagline: 'Plättchen für Plättchen wächst eine Welt aus Dampf und Messing – wer baut die größten Städte und die längsten Pfade?',
    players: { min: 1, max: 6 },
    duration: '20–40 Min.',
    modes: MODES,
    create: (random) => new FlickenlandGame(random),
  },
  stichelei: {
    id: 'stichelei',
    kind: 'Karten',
    title: 'Stichelei',
    tagline: 'Jede Runde eine Karte mehr: Sag an, wie viele Stiche du machst – und triff es genau.',
    players: { min: 3, max: 6 },
    duration: '15–30 Min.',
    modes: ['solo', 'online'],
    soloBots: 3,
    create: (random) => new SticheleiGame(random),
  },
  doppelkopf: {
    id: 'doppelkopf',
    kind: 'Karten',
    title: 'Doppelkopf',
    tagline: 'Der Klassiker zu viert: Die beiden Kreuz-Damen spielen zusammen – nur weiß anfangs niemand, wer zu wem gehört. Wer holt 121 Augen?',
    players: { min: 4, max: 4 },
    duration: '20–60 Min.',
    modes: ['solo', 'online'],
    soloBots: 3,
    create: (random) => new DoppelkopfGame(random),
  },
  inselflucht: {
    id: 'inselflucht',
    kind: 'Brett',
    title: 'Inselflucht',
    tagline: 'Gestrandet! Würfelt eure vier Schildkröten einmal rund um die Insel und über den Steg aufs Rettungsfloß – und schickt die anderen zurück ins Lager.',
    players: { min: 2, max: 4 },
    duration: '20–40 Min.',
    modes: ['solo', 'local', 'online'],
    soloBots: 3,
    create: (random) => new InselfluchtGame(random),
  },
  levelsprung: {
    id: 'levelsprung',
    kind: 'Brett',
    title: 'Levelsprung',
    tagline: 'Würfelt euch Level für Level nach oben: Boosts tragen hinauf, Glitches werfen zurück – wer knackt zuerst das letzte Level?',
    players: { min: 2, max: 6 },
    duration: '5–15 Min.',
    modes: ['solo', 'local', 'online'],
    create: (random) => new LevelsprungGame(random),
  },
  stoerfall: {
    id: 'stoerfall',
    kind: 'Brett',
    title: 'Störfall',
    tagline: 'Sabotage auf der Raumstation! Wer aus der Crew war es, in welchem Modul und womit? Würfelt euch durch die Flure, verdächtigt – und klagt als Erste richtig an.',
    players: { min: 2, max: 6 },
    duration: '20–40 Min.',
    modes: ['solo', 'online'],
    soloBots: 2,
    create: (random) => new StoerfallGame(random),
  },
  flunkerbecher: {
    id: 'flunkerbecher',
    kind: 'Würfel',
    title: 'Flunkerbecher',
    tagline: 'Alle würfeln verdeckt und überbieten sich mit Ansagen – bis jemand anzweifelt. Wer falsch liegt, gibt einen Würfel ab. Der letzte Becher gewinnt.',
    players: { min: 2, max: 6 },
    duration: '5–15 Min.',
    modes: ['solo', 'online'],
    soloBots: 2,
    create: (random) => new FlunkerbecherGame(random),
  },
  flurfunk: {
    id: 'flurfunk',
    kind: 'Rätsel',
    title: 'Flurfunk',
    tagline: 'Wer hat den Joghurt aus dem Kühlschrank gegessen? Logikrätsel im Büro: eine Person je Zeile und Spalte, die Hinweise verraten den Rest – jederzeit unterbrechen und später weitermachen.',
    players: { min: 1, max: 1 },
    duration: '5–45 Min.',
    modes: ['alone'],
    create: (random) => new FlurfunkGame(random),
  },
};

export function getGame(id: unknown): GameDefinition | undefined {
  return typeof id === 'string' && Object.hasOwn(GAMES, id) ? GAMES[id] : undefined;
}

export function isMode(value: unknown): value is Mode {
  return typeof value === 'string' && (MODES as readonly string[]).includes(value);
}

/** Öffentliche Beschreibung für die Startseite. */
export function catalog() {
  return Object.values(GAMES).map(({ id, kind, title, tagline, players, duration, modes }) => ({
    id,
    kind,
    title,
    tagline,
    players,
    duration,
    modes,
  }));
}
