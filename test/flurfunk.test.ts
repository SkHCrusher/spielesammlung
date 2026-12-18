import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { FlurfunkGame, MAX_OPEN } from '../src/games/flurfunk/game.js';
import { countSolutions, generate, generateFull, holds, LEVEL_SIZES, sensible, storyOf, storyTitle, THINGS, VERSION, type Puzzle } from '../src/games/flurfunk/puzzle.js';

const DEVICES = new Set(['dev-a']);

describe('Flurfunk: Rätsel-Generator', () => {
  test('jedes Rätsel ist gültig: eine Person je Zeile und Spalte, alle Hinweise wahr, genau eine Lösung', () => {
    for (const n of [6, 7]) for (const level of [1, 2, 3, 4]) for (let seed = 1; seed <= 6; seed++) {
      const full = generateFull(seed * 991, n, level);
      const p = full.puzzle;
      const where = `${n}×${n}, Stufe ${level}, Startzahl ${seed * 991}`;
      assert.equal(p.people.length, n);
      assert.deepEqual([...new Set(p.solution.map((cell) => Math.floor(cell / n)))].sort((a, b) => a - b), [...Array(n).keys()], `Zeilen – ${where}`);
      assert.deepEqual([...new Set(p.solution.map((cell) => cell % n))].sort((a, b) => a - b), [...Array(n).keys()], `Spalten – ${where}`);
      // Niemand steht außerhalb des Grundrisses oder auf gesperrten Möbeln
      for (const cell of p.solution) {
        assert.ok(p.room[cell] >= 0, where);
        const thing = p.things.find((t) => t.cells.includes(cell));
        assert.ok(!thing || THINGS[thing.type].sit, where);
      }
      // Die betroffene Person ist mit genau einer anderen im Raum – die war's
      const mates = p.solution.flatMap((cell, e) => (e !== p.victim && p.room[cell] === p.room[p.solution[p.victim]] ? [e] : []));
      assert.deepEqual(mates, [p.culprit], where);
      assert.ok(full.cons.every((con) => holds(full.world, con, p.solution)), `alle Hinweise stimmen – ${where}`);
      assert.equal(countSolutions(full), 1, `genau eine Lösung – ${where}`);
      // Jede Person außer der betroffenen hat mindestens einen Hinweis; keiner ist schwerer als die Stufe erlaubt
      for (let e = 0; e < n; e++) assert.equal(p.clues.some((c) => c.who === e), e !== p.victim, where);
      assert.ok(p.clues.every((c) => c.tier <= Math.max(level, 2)), where);
      if (level >= 3) assert.ok(p.clues.some((c) => c.tier >= 3), `Bezüge zwischen Personen ab „Schwer“ – ${where}`);
    }
  });

  test('dieselbe Startzahl ergibt dasselbe Rätsel – andere Größe oder Stufe ein anderes', () => {
    assert.deepEqual(generate(4711, 8, 3), generate(4711, 8, 3));
    assert.notDeepEqual(generate(4711, 8, 3).room, generate(4712, 8, 3).room);
    assert.notDeepEqual(generate(4711, 8, 3).solution, generate(4711, 8, 2).solution);
  });

  test('große Grundrisse: bis 12×12, Räume in freien Formen, Umriss nicht immer quadratisch, Möbel über mehrere Felder', () => {
    let notched = 0;
    let long = 0;
    let outside = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const started = Date.now();
      const p = generate(seed * 577, 12, 1 + (seed % 4));
      assert.ok(Date.now() - started < 3000, 'schnell genug für den Server');
      assert.equal(p.room.length, 144);
      assert.ok(p.rooms.length >= 6 && p.rooms.length <= 11, `${p.rooms.length} Räume`);
      if (p.room.includes(-1)) notched++;
      if (p.things.some((t) => t.cells.length > 1)) long++;
      if (p.rooms.some((r) => r.outside)) outside++;
      // Jeder Raum hängt zusammen
      p.rooms.forEach((_, id) => {
        const cells = p.room.flatMap((v, i) => (v === id ? [i] : []));
        const seen = new Set([cells[0]]);
        const todo = [cells[0]];
        while (todo.length) {
          const cell = todo.pop()!;
          for (const next of [cell - 12, cell + 12, cell % 12 ? cell - 1 : -1, cell % 12 < 11 ? cell + 1 : -1]) {
            if (next >= 0 && next < 144 && p.room[next] === id && !seen.has(next)) { seen.add(next); todo.push(next); }
          }
        }
        assert.equal(seen.size, cells.length, `Raum ${p.rooms[id].name} hängt zusammen`);
      });
    }
    assert.ok(notched >= 6 && long >= 6 && outside === 8, JSON.stringify({ notched, long, outside }));
  });
});

/** Fenster an Feldern, auf denen etwas steht, das das Feld sperrt. */
const blockedWindows = (p: Puzzle) => p.windows.filter((w) => p.things.some((t) => t.cells.includes(w.cell) && !THINGS[t.type].sit)).length;

describe('Flurfunk: Raumplanung', () => {
  test('vor einem Fenster steht nichts, was das Feld sperrt – kein Regal, keine Pflanze', () => {
    let windows = 0;
    for (let seed = 1; seed <= 30; seed++) {
      for (const [n, level] of [[6, 1], [8, 2], [10, 4]]) {
        const p = generate(seed * 31, n, level);
        assert.equal(blockedWindows(p), 0, `Startzahl ${seed * 31}, ${n}×${n}`);
        windows += p.windows.length;
      }
    }
    assert.ok(windows > 100, 'Fenster gibt es weiterhin');
  });
});

describe('Flurfunk: Hinweise ergeben Sinn', () => {
  /** Hinweise „im Raum X, aber nicht neben einem Y“, bei denen es im Raum X gar kein Y gibt. */
  const hollow = (p: Puzzle) => p.clues.filter((clue) => {
    const m = /\*(.+?)\*, aber \*nicht neben (.+?)\*/.exec(clue.text);
    if (!m) return false;
    const room = p.rooms.findIndex((_, id) => m[1] === ROOM_IN[p.rooms[id].name]);
    const type = (Object.keys(THINGS) as (keyof typeof THINGS)[]).find((t) => THINGS[t].dat === m[2])!;
    assert.ok(room >= 0 && type, clue.text);
    return !p.things.some((t) => t.type === type && t.cells.some((cell) => p.room[cell] === room));
  });
  const ROOM_IN: Record<string, string> = {
    Großraumbüro: 'im Großraumbüro', Teeküche: 'in der Teeküche', Besprechung: 'im Besprechungsraum', Empfang: 'am Empfang', Kopierraum: 'im Kopierraum', Chefbüro: 'im Chefbüro',
    Lager: 'im Lager', Archiv: 'im Archiv', Kantine: 'in der Kantine', Flur: 'im Flur', Werkstatt: 'in der Werkstatt', Parkplatz: 'auf dem Parkplatz', Innenhof: 'im Innenhof',
    Terrasse: 'auf der Terrasse', Raucherecke: 'in der Raucherecke',
  };

  test('„im Raum, aber nicht neben …“ nennt nur Möbel, die in diesem Raum stehen', () => {
    let seen = 0;
    let before = 0;
    for (let seed = 1; seed <= 60; seed++) {
      for (const [n, level] of [[8, 2], [9, 3]]) {
        const p = generate(seed * 13, n, level);
        assert.deepEqual(hollow(p).map((c) => c.text), [], `Startzahl ${seed * 13}, ${n}×${n}`);
        seen += p.clues.filter((c) => c.text.includes('aber *nicht neben')).length;
        before += hollow(generate(seed * 13, n, level, 3)).length;
      }
    }
    assert.ok(seen > 5, `solche Hinweise gibt es weiterhin (${seen})`);
    assert.ok(before > 0, 'bis Stand 3 kam das vor – diese Fälle bleiben, wie sie waren');
  });
});

describe('Flurfunk: Räume sind sinnvoll eingerichtet', () => {
  /** Was an der Einrichtung nicht passt – unabhängig vom Generator nachgerechnet. */
  const flaws = (p: Puzzle): string[] => {
    const n = p.n;
    const typeAt = new Map<number, keyof typeof THINGS>();
    for (const thing of p.things) for (const cell of thing.cells) typeAt.set(cell, thing.type);
    const around = (cell: number) => [[-1, 0], [0, 1], [1, 0], [0, -1]].flatMap(([dr, dc]) => {
      const [r, c] = [Math.floor(cell / n) + dr, (cell % n) + dc];
      return r >= 0 && c >= 0 && r < n && c < n && p.room[r * n + c] === p.room[cell] ? [r * n + c] : [];
    });
    const open = (cell: number) => !typeAt.has(cell) || THINGS[typeAt.get(cell)!].sit;
    const reach = (cell: number) => around(cell).some(open);
    const found: string[] = [];
    p.rooms.forEach((room, id) => {
      const cells = p.room.flatMap((value, cell) => (value === id ? [cell] : []));
      const walk = cells.filter(open);
      const seen = new Set(walk.slice(0, 1));
      const todo = walk.slice(0, 1);
      while (todo.length) for (const o of around(todo.pop()!)) if (open(o) && !seen.has(o)) { seen.add(o); todo.push(o); }
      if (seen.size !== walk.length) found.push(`${room.name}: abgeschnittene Felder`);
      for (const cell of cells) {
        const type = typeAt.get(cell);
        if (!type) continue;
        const atWall = around(cell).length < 4;
        const atTable = around(cell).some((o) => typeAt.get(o) === 'table');
        if (['shelf', 'printer', 'coffee', 'sofa'].includes(type) && !atWall) found.push(`${room.name}: ${THINGS[type].name} mitten im Raum`);
        // Eine Bank steht an der Wand oder an einem Tisch
        if (type === 'bench' && !atWall && !atTable) found.push(`${room.name}: ${THINGS[type].name} mitten im Raum`);
        if (type === 'plant' && !room.outside && !atWall) found.push(`${room.name}: Pflanze mitten im Raum`);
        if (!THINGS[type].sit && type !== 'table' && type !== 'car' && !reach(cell)) found.push(`${room.name}: ${THINGS[type].name} ohne Platz davor`);
      }
    });
    for (const thing of p.things) if (thing.type === 'car' && !thing.cells.some(reach)) found.push('Auto ohne Platz daneben');
    // Tische: aneinanderstoßende Felder sind eine Platte; höchstens ein Drittel ihrer Felder ist zugestellt
    const grouped = new Set<number>();
    for (const [cell, type] of typeAt) {
      if (type !== 'table' || grouped.has(cell)) continue;
      const group = [cell];
      grouped.add(cell);
      for (let k = 0; k < group.length; k++) for (const o of around(group[k])) if (typeAt.get(o) === 'table' && !grouped.has(o)) { grouped.add(o); group.push(o); }
      if (group.filter((c) => !reach(c)).length > Math.floor(group.length / 3)) found.push(`${p.rooms[p.room[cell]].name}: Tisch ohne Platz davor`);
    }
    // Vor einem Fenster steht nichts, was das Feld sperrt
    for (const w of p.windows) if (!open(w.cell)) found.push('Möbel vor einem Fenster');
    return found;
  };

  test('an jedes Möbelstück kommt man heran, nichts steht mitten im Raum oder vor einem Fenster, keine Nische ist abgeschnitten', () => {
    let before = 0;
    let chairs = 0;
    let atTable = 0;
    for (let seed = 1; seed <= 40; seed++) {
      for (const [n, level] of [[6, 1], [7, 2], [9, 3], [11, 3], [12, 4]]) {
        const p = generate(seed * 17, n, level);
        assert.deepEqual(flaws(p), [], `Startzahl ${seed * 17}, ${n}×${n}`);
        if (n <= 9) before += flaws(generate(seed * 17, n, level, 4)).length;
        // Stühle stehen am Tisch, wenn es im Raum einen gibt
        for (const thing of p.things.filter((t) => t.type === 'chair')) {
          const cell = thing.cells[0];
          const tables = p.things.filter((t) => t.type === 'table' && p.room[t.cells[0]] === p.room[cell]).flatMap((t) => t.cells);
          if (tables.length === 0) continue;
          chairs++;
          if (tables.some((t) => Math.abs(Math.floor(t / n) - Math.floor(cell / n)) + Math.abs((t % n) - (cell % n)) === 1)) atTable++;
        }
      }
    }
    assert.ok(before > 0, 'bis Stand 4 kam das vor – diese Fälle bleiben, wie sie waren');
    assert.ok(chairs > 50 && atTable / chairs > 0.9, `Stühle am Tisch: ${atTable} von ${chairs}`);
  });

  test('an jedem Tisch kann man sitzen, und jeder Raum hat, was ihn ausmacht', () => {
    const MARK: Record<string, keyof typeof THINGS> = { Großraumbüro: 'table', Teeküche: 'coffee', Kopierraum: 'printer', Lager: 'shelf', Archiv: 'shelf', Besprechung: 'table', Kantine: 'table' };
    let tables = 0;
    let seated = 0;
    let rooms = 0;
    let marked = 0;
    for (let seed = 1; seed <= 40; seed++) {
      for (const [n, level] of [[7, 2], [9, 3], [11, 3]]) {
        const p = generate(seed * 17, n, level);
        const typeAt = new Map<number, keyof typeof THINGS>();
        for (const thing of p.things) for (const cell of thing.cells) typeAt.set(cell, thing.type);
        const around = (cell: number) => [[-1, 0], [0, 1], [1, 0], [0, -1]].flatMap(([dr, dc]) => {
          const [r, c] = [Math.floor(cell / n) + dr, (cell % n) + dc];
          return r >= 0 && c >= 0 && r < n && c < n && p.room[r * n + c] === p.room[cell] ? [r * n + c] : [];
        });
        p.rooms.forEach((room, id) => {
          if (!MARK[room.name] || p.room.filter((value) => value === id).length < 4) return;
          rooms++;
          if (p.things.some((t) => t.type === MARK[room.name] && p.room[t.cells[0]] === id)) marked++;
        });
        // Tische in Räumen, in denen es Stühle oder Bänke gibt: An der Platte steht eine Sitzgelegenheit
        const grouped = new Set<number>();
        for (const [cell, type] of typeAt) {
          if (type !== 'table' || grouped.has(cell) || ['Lager', 'Empfang'].includes(p.rooms[p.room[cell]].name)) continue;
          const group = [cell];
          grouped.add(cell);
          for (let k = 0; k < group.length; k++) for (const o of around(group[k])) if (typeAt.get(o) === 'table' && !grouped.has(o)) { grouped.add(o); group.push(o); }
          tables++;
          if (group.some((c) => around(c).some((o) => typeAt.has(o) && THINGS[typeAt.get(o)!].sit))) seated++;
        }
      }
    }
    assert.ok(tables > 100 && seated / tables > 0.95, `Tische mit Sitzplatz: ${seated} von ${tables}`);
    assert.ok(rooms > 100 && marked / rooms > 0.95, `Räume mit ihrem Kennzeichen: ${marked} von ${rooms}`);
  });

  test('die Räume bleiben eingerichtet: etwa ein Drittel der Felder trägt ein Möbelstück', () => {
    let things = 0;
    let cells = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const p = generate(seed * 17, 8, 2);
      things += p.things.reduce((sum, t) => sum + t.cells.length, 0);
      cells += p.room.filter((id) => id >= 0).length;
    }
    assert.ok(things / cells > 0.25 && things / cells < 0.42, String(things / cells));
  });
});

describe('Flurfunk: „Leicht“ geht Schritt für Schritt auf', () => {
  test('immer hat eine Person nur noch genau ein mögliches Feld – ohne Zeilen-Schlüsse und ohne Ausprobieren', () => {
    for (const n of [6, 7]) {
      for (let seed = 1; seed <= 25; seed++) {
        const full = generateFull(seed * 919, n, 1);
        const { puzzle: p, world, cons } = full;
        const where = `Startzahl ${seed * 919}, ${n}×${n}`;
        const own = Array.from({ length: n }, () => Array.from(world.free, (v) => v === 1));
        for (const con of cons) {
          assert.equal(con.k, 'cells', `nur direkte Hinweise – ${where}`);
          if (con.k === 'cells') own[con.who] = own[con.who].map((ok, cell) => ok && con.cells[cell] === 1);
        }
        const place = new Array<number>(n).fill(-1);
        for (let step = 0; step < n; step++) {
          const taken = place.filter((cell) => cell >= 0);
          const left = (e: number) => own[e].map((ok, cell) => (ok && !taken.some((t) => Math.floor(t / n) === Math.floor(cell / n) || t % n === cell % n) ? cell : -1)).filter((cell) => cell >= 0);
          const next = place.findIndex((cell, e) => cell < 0 && left(e).length === 1);
          assert.ok(next >= 0, `Schritt ${step + 1}: Niemand hat genau ein Feld – ${where}`);
          place[next] = left(next)[0];
        }
        assert.deepEqual(place, p.solution, where);
        assert.equal(countSolutions(full), 1, where);
      }
    }
  });
});

describe('Flurfunk: Schreibtisch und Fälle', () => {
  /** Startzahlen kommen aus `seeds`, Größen aus `sizes` – ohne Vorgabe die kleinste der Stufe. */
  function desk(seeds: number[] = [11, 22, 33], sizes: number[] = []) {
    const queue = [...seeds];
    const game = new FlurfunkGame((min, max) => (max > 100 ? queue.shift() ?? 5 : Math.max(min, Math.min(max - 1, sizes.shift() ?? min))));
    game.addSeat('dev-a', 'Anna');
    assert.equal(game.start(), null);
    return game;
  }
  const view = (game: FlurfunkGame) => game.view(DEVICES, 'dev-a');

  test('neuer Fall: Grundriss, Personen und Hinweise kommen an – die Lösung nicht', () => {
    const game = desk();
    assert.deepEqual([view(game).cases, view(game).active], [[], null]);
    assert.match(game.move('new', { level: 5 }) ?? '', /Stufe/);
    assert.match(game.move('new', {}) ?? '', /Stufe/);
    assert.equal(game.move('new', { level: 1 }), null);
    const c = view(game).active!;
    assert.deepEqual([c.n, c.level, c.placed, c.solved, c.culprit, c.tip], [6, 1, 0, false, null, null]);
    assert.equal(c.people.length, 6);
    assert.ok(c.clues.length >= 5);
    assert.match(c.story, /\?$/, 'der Fall endet mit der Frage, wer es war');
    assert.ok(c.story.length > 80, 'und sagt, warum das ein Problem ist');
    assert.ok(!('solution' in c));
    assert.ok(!JSON.stringify(view(game)).includes('"solution"'));
    assert.deepEqual(c.place, [-1, -1, -1, -1, -1, -1]);
  });

  test('die Stufe bestimmt die Größe: ausgelost aus dem Bereich der Stufe, eine mitgeschickte Größe zählt nicht', () => {
    assert.deepEqual(LEVEL_SIZES, [[6, 7], [7, 9], [9, 11], [10, 12]]);
    // Gewünscht: 6, 99 (über dem Bereich), 10, 12, 3 (unter dem Bereich)
    const game = desk([1, 2, 3, 4, 5], [6, 99, 10, 12, 3]);
    for (const level of [1, 2, 3, 4, 4]) assert.equal(game.move('new', { level, size: 8 }), null);
    assert.deepEqual(view(game).cases.map((c) => [c.level, c.n]), [[1, 6], [2, 9], [3, 10], [4, 12], [4, 10]]);
    assert.deepEqual(view(game).levelSizes, LEVEL_SIZES);
    // Mit echtem Zufall bleibt jede Stufe in ihrem Bereich
    const real = new FlurfunkGame();
    real.addSeat('dev-a', 'Anna');
    real.start();
    for (let i = 0; i < MAX_OPEN; i++) real.move('new', { level: (i % 4) + 1 });
    for (const c of real.view(DEVICES, 'dev-a').cases) {
      const [min, max] = LEVEL_SIZES[c.level - 1];
      assert.ok(c.n >= min && c.n <= max, `Stufe ${c.level}: ${c.n}`);
    }
  });

  test('eintragen, prüfen, Tipp und abschließen', () => {
    const game = desk();
    game.move('new', { level: 1 });
    const solution = game.solution();
    const blocked = view(game).active!.things.find((t) => !THINGS[t.type].sit)!.cells[0];
    assert.match(game.move('place', { person: 0, cell: blocked }) ?? '', /kann niemand stehen/);
    assert.match(game.move('place', { person: 9, cell: solution[0] }) ?? '', /Person gibt es nicht/);
    assert.match(game.move('check', {}) ?? '', /Setze erst jemanden/);
    // Person 0 kommt auf das Feld von Person 1 – falsch
    assert.equal(game.move('place', { person: 0, cell: solution[1] }), null);
    assert.equal(game.move('check', {}), null);
    assert.deepEqual([view(game).active!.wrong, view(game).active!.helps], [1, 1]);
    // Wer ein besetztes Feld bekommt, verdrängt die andere Person
    assert.equal(game.move('place', { person: 1, cell: solution[1] }), null);
    assert.deepEqual(view(game).active!.place.slice(0, 2), [-1, solution[1]]);
    assert.equal(view(game).active!.wrong, null, 'nach einer Änderung gilt das Prüfergebnis nicht mehr');
    // Kreuze: nur auf freien Feldern, und sie verschwinden, wenn dort jemand hinkommt
    assert.match(game.move('cross', { cell: solution[1] }) ?? '', /steht schon jemand/);
    assert.equal(game.move('cross', { cell: solution[2] }), null);
    assert.deepEqual(view(game).active!.cross, [solution[2]]);
    assert.equal(game.move('place', { person: 2, cell: solution[2] }), null);
    assert.deepEqual(view(game).active!.cross, []);
    assert.equal(game.move('tick', { clue: 0 }), null);
    assert.deepEqual(view(game).active!.ticks, [0]);
    assert.match(game.move('close', {}) ?? '', /alle Personen/);
    // Tipps setzen die Fehlenden
    for (let i = 0; i < 3; i++) assert.equal(game.move('hint', {}), null);
    assert.equal(view(game).active!.placed, 5);
    // Die letzte Person falsch gesetzt: Abschließen geht nicht
    const last = view(game).active!.place.indexOf(-1);
    const free = view(game).active!.room.findIndex((room, cell) => room >= 0 && !solution.includes(cell) && !view(game).active!.things.some((t) => t.cells.includes(cell)));
    assert.equal(game.move('place', { person: last, cell: free }), null);
    assert.match(game.move('close', {}) ?? '', /geht noch nicht auf/);
    assert.equal(game.move('hint', {}), null);
    assert.match(game.move('hint', {}) ?? '', /stehen schon richtig/);
    assert.equal(game.move('close', {}), null);
    const done = view(game).active!;
    assert.deepEqual([done.solved, done.helps, view(game).solvedTotal], [true, 5, 1]);
    assert.equal(done.people[done.culprit!] !== undefined && done.culprit !== done.victim, true);
    assert.equal(done.room[solution[done.culprit!]], done.room[solution[done.victim]]);
    assert.match(game.move('place', { person: 0, cell: solution[1] }) ?? '', /schon gelöst/);
    // Zurück am Schreibtisch ist der gelöste Fall weg – nur die Zahl bleibt, auch im Spielstand
    assert.equal(game.move('desk', {}), null);
    assert.deepEqual([view(game).cases, view(game).solvedTotal], [[], 1]);
    assert.match(game.move('open', { id: 1 }) ?? '', /gibt es nicht/);
    const saved = JSON.parse(JSON.stringify(game.snapshot()!.data));
    assert.deepEqual([saved.cases, saved.solved], [[], 1]);
    // Ältere Spielstände mit liegengebliebenen gelösten Fällen werden beim Laden aufgeräumt
    game.move('new', { level: 1 });
    const old = JSON.parse(JSON.stringify(game.snapshot()!.data));
    old.cases.push({ ...old.cases[0], id: 7, solved: true });
    old.active = null;
    old.nextId = 8;
    const later = new FlurfunkGame();
    later.addSeat('dev-a', 'Anna');
    assert.equal(later.restore(old), true);
    assert.deepEqual(later.view(DEVICES, 'dev-a').cases.map((c) => c.id), [2]);
  });

  test('mehrere Fälle liegen nebeneinander: zurück zum Schreibtisch, anderen Fall öffnen, weglegen', () => {
    const game = desk();
    game.move('new', { level: 1 });
    const first = game.solution();
    game.move('place', { person: 0, cell: first[0] });
    assert.equal(game.move('desk', {}), null);
    assert.equal(view(game).active, null);
    assert.match(game.move('place', { person: 0, cell: first[0] }) ?? '', /Öffne zuerst/);
    game.move('new', { level: 3 });
    assert.deepEqual(view(game).cases.map((c) => [c.id, c.n, c.level, c.placed]), [[1, 6, 1, 1], [2, 9, 3, 0]]);
    assert.equal(game.move('open', { id: 1 }), null);
    assert.deepEqual(view(game).active!.place[0], first[0]);
    assert.match(game.move('open', { id: 9 }) ?? '', /gibt es nicht/);
    assert.equal(game.move('drop', { id: 1 }), null);
    assert.deepEqual([view(game).active, view(game).cases.map((c) => c.id)], [null, [2]]);
    for (let i = 1; i < MAX_OPEN; i++) assert.equal(game.move('new', { level: 1 }), null);
    assert.match(game.move('new', { level: 1 }) ?? '', /schon 12 offene Fälle/);
  });

  test('später weiterspielen: Der Stand enthält alle Fälle mit Eintragungen und kommt genauso zurück', () => {
    const game = desk();
    assert.equal(game.snapshot(), null, 'ein leerer Schreibtisch ist kein Spielstand');
    game.move('new', { level: 2 });
    const solution = game.solution();
    game.move('place', { person: 3, cell: solution[3] });
    game.move('cross', { cell: solution[0] });
    game.move('tick', { clue: 1 });
    game.move('desk', {});
    game.move('new', { level: 4 });
    const saved = game.snapshot()!;
    assert.equal(saved.summary, '2 offene Fälle · 0 gelöst');
    const copy = JSON.parse(JSON.stringify(saved.data));

    const later = new FlurfunkGame((min, max) => (max > 100 ? 77 : min));
    later.addSeat('dev-a', 'Anna');
    assert.equal(later.restore(copy), true);
    assert.equal(later.phase, 'playing');
    assert.deepEqual(view(later).cases, view(game).cases);
    assert.equal(later.move('open', { id: 1 }), null);
    const c = view(later).active!;
    assert.deepEqual([c.place[3], c.cross, c.ticks], [solution[3], [solution[0]], [1]]);
    assert.deepEqual(later.solution(), solution, 'dasselbe Rätsel wie vorher');
    // Neue Fälle bekommen keine vergebene Nummer
    later.move('new', { level: 1 });
    assert.deepEqual(view(later).cases.map((x) => x.id), [1, 2, 3]);

    // Kaputtes wird abgelehnt, Fälle eines älteren Generators fallen weg
    const fresh = () => { const g = new FlurfunkGame(); g.addSeat('dev-a', 'Anna'); return g; };
    for (const broken of [null, {}, { ...copy, v: 2 }, { ...copy, cases: [{ ...copy.cases[0], place: [0] }] }, { ...copy, cases: [{ ...copy.cases[0], n: 40 }] },
      { ...copy, cases: [copy.cases[0], copy.cases[0]] }, { ...copy, nextId: 'x' }]) {
      assert.equal(fresh().restore(broken), false);
    }
    const old = fresh();
    assert.equal(old.restore({ ...copy, cases: [{ ...copy.cases[0], v: VERSION + 1 }, copy.cases[1]] }), true);
    assert.deepEqual(view(old).cases.map((x) => x.id), [2], 'unbekannter Generator-Stand fällt weg');
  });

  test('Hinweise einer Person ergänzen sich: keiner wiederholt nur die anderen, „entweder – oder“ lässt beides offen', () => {
    const cells = (...on: number[]) => Uint8Array.from({ length: 6 }, (_, i) => (on.includes(i) ? 1 : 0));
    // „im Raum (0,1,2)“ und dazu „nicht neben einem Tisch (alles außer 5)“: Der zweite schließt nichts mehr aus
    assert.equal(sensible([{ who: 0, cells: cells(0, 1, 2), alts: [] }, { who: 0, cells: cells(0, 1, 2, 3, 4), alts: [] }], 0), false);
    assert.equal(sensible([{ who: 0, cells: cells(0, 1, 2), alts: [] }, { who: 0, cells: cells(1, 2, 3, 4), alts: [] }], 0), true);
    // „sechste Spalte (4,5)“ und „entweder Raum A (0,4) oder Raum B (1,2)“: In der Spalte liegt nur Raum A
    const col = { who: 0, cells: cells(4, 5), alts: [] };
    assert.equal(sensible([col, { who: 0, cells: cells(0, 1, 2, 4), alts: [cells(0, 4), cells(1, 2)] }], 0), false);
    assert.equal(sensible([col, { who: 0, cells: cells(0, 4, 5, 2), alts: [cells(0, 4), cells(5, 2)] }], 0), false, 'schließt in der Spalte nichts aus');
    assert.equal(sensible([{ who: 0, cells: cells(3, 4, 5), alts: [] }, { who: 0, cells: cells(0, 4, 5, 2), alts: [cells(0, 4), cells(5, 2)] }], 0), true);
    // Hinweise anderer Personen spielen dabei keine Rolle; ein einzelner Hinweis ist immer in Ordnung
    assert.equal(sensible([col, { who: 1, cells: cells(4, 5), alts: [] }], 0), true);

    // Der Generator hält das ein – auf allen Stufen
    let old = 0;
    for (let level = 1; level <= 4; level++) {
      for (let i = 0; i < 12; i++) {
        const n = LEVEL_SIZES[level - 1][i % 2];
        const full = generateFull(1000 + i * 977 + level, n, level);
        full.puzzle.people.forEach((p, e) => assert.equal(sensible(full.narrowings, e), true, `Stufe ${level}, Fall ${i}: ${p.name}`));
        const before = generateFull(1000 + i * 977 + level, n, level, 6);
        if (before.puzzle.people.some((_, e) => !sensible(before.narrowings, e))) old++;
      }
    }
    assert.ok(old > 0, 'bis Stand 6 kam das vor – ältere Fälle bleiben trotzdem, wie sie waren');
  });

  test('Fall-Geschichten aus Bausteinen: viele verschiedene, jede vollständig – und zur Startzahl immer dieselbe', () => {
    const texts = new Set<string>();
    const titles = new Set<string>();
    for (let i = 1; i <= 1500; i++) {
      const seed = (i * 7919) % (2 ** 31 - 1);
      const story = storyOf(seed);
      assert.deepEqual(storyOf(seed), story, 'gleiche Startzahl, gleiche Geschichte');
      assert.equal(storyTitle(seed), story.title);
      assert.match(story.title, /^Der [A-ZÄÖÜ][a-zäöüß]+-Fall$/);
      // genau eine Stelle für die betroffene Person, sonst kein offener Platzhalter
      assert.equal(story.text.split('{gen}').length, 2, story.text);
      assert.doesNotMatch(story.text.replace('{gen}', '') + story.tip, /[{}]/);
      // Die Frage steht als eigener Satz am Schluss – so trennt die Oberfläche sie ab
      assert.match(story.text, /[.!?…“] Wer [^.!?]+\?$/, story.text);
      assert.match(story.tip, /^[A-ZÄÖÜ„].*\.$/);
      texts.add(story.text);
      titles.add(story.title);
    }
    assert.ok(titles.size >= 40, `${titles.size} Titel`);
    assert.ok(texts.size >= 200, `${texts.size} Texte`);
    // Der Gegenstand aus dem Titel kommt im Text vor und passt in der Form (der/die/das, ihn/sie/es)
    const one = [...Array(400).keys()].map((i) => storyOf(i * 104729 + 5)).find((s) => s.title === 'Der Lasagne-Fall')!;
    assert.match(one.text, /^Die Lasagne \{gen\} ist weg/);
    assert.doesNotMatch(one.text, /\bihn\b|\ber\b/);
    // Fälle älterer Stände behalten ihre feste Geschichte
    assert.equal(storyTitle(0, 5), 'Der Joghurt-Fall');
    assert.equal(storyOf(9, 5).text, storyOf(0, 5).text);
    // Das Rätsel selbst trägt die Geschichte mit der betroffenen Person
    const p = generate(4711, 6, 1);
    assert.equal(p.title, storyTitle(4711));
    assert.equal(p.story, storyOf(4711).text.replace('{gen}', p.people[p.victim].gen));
    assert.equal(generate(4711, 6, 1, 5).title, storyTitle(4711, 5));
  });

  test('ältere Fälle bleiben, wie sie waren: Jeder Fall wird mit seinem Generator-Stand wieder gebaut', () => {
    const game = desk([4711]);
    game.move('new', { level: 1 });
    const data = JSON.parse(JSON.stringify(game.snapshot()!.data));
    assert.equal(data.cases[0].v, VERSION);
    data.cases[0].v = 1;
    const old = new FlurfunkGame();
    old.addSeat('dev-a', 'Anna');
    assert.equal(old.restore(data), true);
    old.move('open', { id: 1 });
    assert.deepEqual(old.solution(), generate(4711, 6, 1, 1).solution);
    assert.deepEqual(old.view(DEVICES, 'dev-a').active!.clues.map((c) => c.text), generate(4711, 6, 1, 1).clues.map((c) => c.text));
    assert.notDeepEqual(generate(4711, 6, 1, 1).clues, generate(4711, 6, 1).clues, 'der neue Stand baut „Leicht“ anders');
    for (const level of [2, 3, 4]) assert.deepEqual(generate(4711, 9, level, 1), generate(4711, 9, level, 2), 'Stand 2 änderte nur „Leicht“');
    // Stand 2 hatte noch Fenster hinter Möbeln – solche Fälle bleiben, wie sie waren
    assert.ok(blockedWindows(generate(31, 6, 1, 2)) > 0);
  });
});
