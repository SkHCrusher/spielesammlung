/* global io */
// Gemeinsamer Rahmen der Spielesammlung: Spieleregal, Spielseite mit Spielarten, Lobby,
// Räume, Verbindung und Ergebnis. Die einzelnen Spiele melden sich mit Sammlung.registerGame an
// und zeichnen nur ihren Spieltisch – alles andere kommt von hier.

window.Sammlung = (() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const COLORS = ['#f6c453', '#5ec8f2', '#f2708a', '#7ee0a1', '#b892ff', '#ff9f5a'];

  /** Symbol für „alleine spielen“ (eine Person) – für Spiele, deren Solo ohne Computer-Gegner startet. */
  const ALONE_ICON = '<circle cx="12" cy="8" r="3.5"/><path d="M5 20c1.2-3.6 3.8-5.5 7-5.5s5.8 1.9 7 5.5"/>';

  const MODES = {
    alone: {
      title: 'Alleine spielen',
      text: 'Nur du – in Ruhe und im eigenen Tempo.',
      lobbyTitle: 'Alleine spielen',
      lobbyLead: 'Du spielst allein.',
      icon: ALONE_ICON,
    },
    solo: {
      title: 'Gegen den Computer',
      text: 'Du gegen Computer-Gegner – jederzeit, ohne zu warten.',
      lobbyTitle: 'Gegen den Computer',
      lobbyLead: 'Wie viele Computer-Gegner sollen mitspielen?',
      icon: '<rect x="5" y="8" width="14" height="11" rx="3"/><path d="M12 4v4M9 13h.01M15 13h.01" stroke-width="2.6"/>',
    },
    local: {
      title: 'Zusammen an einem Gerät',
      text: 'Ein Handy, mehrere Personen – reihum weitergeben.',
      lobbyTitle: 'Wer spielt mit?',
      lobbyLead: 'Tragt alle ein, die an diesem Gerät mitspielen. Computer-Gegner gehen auch.',
      icon: '<rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M11 18h2"/><path d="M2.5 15c1-1.6 2.2-2.4 3.5-2.4M21.5 15c-1-1.6-2.2-2.4-3.5-2.4"/>',
    },
    online: {
      title: 'Online mit Freunden',
      text: 'Jede Person am eigenen Handy – per Link oder Code.',
      lobbyTitle: 'Warten auf Mitspieler',
      lobbyLead: 'Schick den Link oder den Code an deine Freunde. Wer beitritt, erscheint hier.',
      icon: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    },
  };

  // ---- Speicher (kann im privaten Modus fehlen) --------------------------------------------------
  const store = {
    get(key) { try { return localStorage.getItem(key); } catch { return null; } },
    set(key, value) { try { localStorage.setItem(key, value); } catch { /* egal */ } },
    remove(key) { try { localStorage.removeItem(key); } catch { /* egal */ } },
  };

  function getClientId() {
    let id = store.get('geraete-id');
    if (!id) {
      id = crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
      store.set('geraete-id', id);
    }
    return id;
  }

  const persons = (p) => (p.max === 1 ? '1 Person' : p.min === p.max ? `${p.min} Personen` : `${p.min}–${p.max} Personen`);
  const games = {}; // angemeldete Spielmodule
  let catalog = []; // Spiele laut Server
  let socket;
  let build = null;
  let finishDismissed = false;
  let toastTimer;
  /** Abstand der eigenen Uhr zur Serverzeit (performance.now() − Serverzeit), aus der schnellsten Messung. */
  let clockOffset = null;
  let clockRtt = Infinity;

  /** Misst ein paar Mal die Laufzeit zum Server; die schnellste Antwort ergibt die genaueste Uhr. */
  function syncClock(rounds = 6) {
    if (!socket?.connected || rounds <= 0) return;
    const sent = performance.now();
    socket.timeout(3000).emit('app:time', (error, serverTime) => {
      const now = performance.now();
      if (!error && typeof serverTime === 'number' && now - sent <= clockRtt) {
        clockRtt = now - sent;
        clockOffset = (sent + now) / 2 - serverTime;
      }
      setTimeout(() => syncClock(rounds - 1), 200);
    });
  }

  const app = {
    /**
     * Serverzeit jetzt (ms) – oder null, solange der Abgleich noch läuft. Für alles, was auf allen
     * Geräten im selben Moment gleich aussehen soll.
     */
    serverNow() {
      return clockOffset === null ? null : performance.now() - clockOffset;
    },
    /** Öffentliche Kennung dieses Geräts (vom Server) – so heißt es im Raumzustand (hostId, ownerId, players). */
    clientId: null,
    room: null, // letzter room:state
    roomCode: null,
    esc,

    registerGame(module) {
      games[module.id] = module;
    },

    /**
     * Schickt eine Aktion an den Server; Fehler erscheinen als Hinweis.
     * `quiet`: kommt keine Antwort (Funkloch), gibt es keinen Hinweis und `null` statt `false` –
     * für Spiele, die es dann von selbst noch einmal versuchen.
     */
    async emit(event, payload = {}, { quiet = false } = {}) {
      // Nach einem App-Wechsel kurz warten, bis die Verbindung wieder steht, statt einen Fehler zu zeigen.
      if (!(await whenSynced())) {
        if (quiet) return null;
        app.toast('Keine Verbindung zum Server – bitte gleich nochmal versuchen.', 'error');
        return false;
      }
      return new Promise((resolve) => {
        socket.timeout(quiet ? 5000 : 8000).emit(event, payload, (err, response) => {
          if (err) {
            if (!quiet) app.toast('Keine Antwort vom Server – bitte nochmal versuchen.', 'error');
            // Die Leitung ist vermutlich tot, ohne dass es schon bemerkt wurde (Funkloch, Server neu
            // gestartet): neu verbinden – dabei kommt auch der aktuelle Stand wieder.
            if (socket.connected) socket.disconnect().connect();
            return resolve(quiet ? null : false);
          }
          if (!response.ok) app.toast(response.error, 'error');
          resolve(response.ok);
        });
      });
    },

    move(type, payload = {}, options) {
      return app.emit('game:move', { ...payload, type }, options);
    },

    toast(message, kind = 'info', duration = 2600) {
      const el = $('toast');
      el.textContent = message;
      el.className = `toast show ${kind}`;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { el.className = 'toast'; }, duration);
    },

    // ---- Hilfen für Spielmodule -----------------------------------------------------------------
    /** Jeder Platz behält seine Farbe – auch wenn die Reihenfolge ausgelost wird. */
    seatColor(seatId) {
      const color = app.seat(seatId)?.color ?? 0;
      return COLORS[color % COLORS.length];
    },
    seat(seatId) {
      return app.room?.game.seats.find((s) => s.id === seatId);
    },
    seatName(seatId) {
      return app.seat(seatId)?.name ?? '';
    },
    /** Name eines Platzes, fett und sicher für HTML – für Statuszeilen der Spiele. */
    seatLabel(seatId) {
      return `<b>${esc(app.seatName(seatId))}</b>`;
    },
    /** Der eigene Platz an diesem Gerät (der erste, falls es mehrere sind) – oder null beim Zuschauen. */
    mySeatId() {
      return app.room?.game.seats.find((s) => !s.bot && s.ownerId === app.clientId)?.id ?? null;
    },
    /** Welche der neun Stellen (3×3, zeilenweise ab 0) bei welcher Augenzahl ein Auge zeigen. */
    PIPS: { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] },
    /** Würfelfläche als neun Stellen, die mit Auge tragen die Klasse „on“ (0 = leer). */
    dieFace(value) {
      return Array.from({ length: 9 }, (_, i) => `<i class="${value && app.PIPS[value].includes(i) ? 'on' : ''}"></i>`).join('');
    },
    /** Läuft gerade ein Zug über `once`? Solange bleiben Knöpfe gesperrt. */
    sending: false,
    /** Wie `move`, aber nie zweimal gleichzeitig (Schutz vor Doppeltippen). Ergebnis: true bei Erfolg. */
    async once(type, payload = {}) {
      if (app.sending) return false;
      app.sending = true;
      try {
        return await app.move(type, payload);
      } finally {
        app.sending = false;
      }
    },
    avatar(seat, size = '') {
      const inner = seat.bot
        ? '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="8" width="14" height="11" rx="3" fill="currentColor"/><path d="M12 3.5v4.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><circle cx="9.5" cy="13.5" r="1.5" fill="var(--c)"/><circle cx="14.5" cy="13.5" r="1.5" fill="var(--c)"/></svg>'
        : esc(seat.name.slice(0, 1).toUpperCase());
      return `<span class="avatar ${size} ${seat.bot ? 'bot' : ''}" style="--c:${app.seatColor(seat.id)}">${inner}</span>`;
    },
    /** Darf dieses Gerät gerade ziehen? Nur für eigene Plätze – ist jemand weg, warten alle (wie auf dem Server). */
    canAct() {
      const seat = app.seat(app.room?.game.currentSeatId);
      return !!seat && !seat.bot && seat.ownerId === app.clientId;
    },
    /** Sitzen mehrere Menschen an diesem Gerät? Dann „Handy weitergeben“ anzeigen. */
    sharedDevice() {
      return (app.room?.game.seats.filter((s) => !s.bot && s.ownerId === app.clientId).length ?? 0) > 1;
    },
    /** Leitet dieses Gerät den Raum? (Gleiche Regel wie auf dem Server: oder die Leitung ist offline.) */
    isHost() {
      const room = app.room;
      if (!room) return false;
      if (room.hostId === app.clientId) return true;
      return !room.players.some((p) => p.id === room.hostId && p.connected);
    },
    hostName() {
      return app.playerName(app.room?.hostId);
    },
    playerName(id) {
      return app.room?.players.find((p) => p.id === id)?.name ?? 'jemand';
    },
    inviteLink() {
      return `${location.origin}/${app.room?.type ?? ''}?raum=${app.roomCode}`;
    },
    async share() {
      const url = app.inviteLink();
      try {
        if (navigator.share && matchMedia('(pointer: coarse)').matches) {
          await navigator.share({ title: 'Spiel mit!', text: `Komm in meinen Raum ${app.roomCode}:`, url });
        } else {
          await navigator.clipboard.writeText(url);
          app.toast('Einladungslink kopiert');
        }
      } catch { /* abgebrochen */ }
    },
    ALONE_ICON,
    showFinish,
    /** Spielmodule melden damit, dass ihre Animation fertig ist (siehe holdFinish). */
    finishReady: () => maybeShowFinish(),
    confetti,
    scrollToTop: () => scrollToTop(),
    restart: () => app.emit('game:restart'),
    start,
  };

  // ---- Navigation ------------------------------------------------------------------------------

  function route() {
    const path = location.pathname.replace(/^\/+|\/+$/g, '');
    const gameId = games[path] ? path : null;
    const invite = (new URLSearchParams(location.search).get('raum') || '').toUpperCase();
    return { gameId, invite };
  }

  function navigate(url) {
    history.pushState(null, '', url);
    render();
  }

  function setTheme(gameId) {
    if (gameId) document.body.dataset.game = gameId;
    else delete document.body.dataset.game;
  }

  function showView(id) {
    // Neue Ansicht (z. B. Spiel startet, neue Runde) beginnt immer oben.
    if (document.body.dataset.view !== id) scrollToTop();
    for (const view of document.querySelectorAll('.view')) view.hidden = view.id !== id;
    document.body.dataset.view = id;
    const inRoom = id === 'lobby' || id === 'play';
    $('room-tools').hidden = !inRoom;
    $('share').hidden = !inRoom || app.room?.mode !== 'online';
  }

  function scrollToTop() {
    window.scrollTo(0, 0);
    // iOS setzt die Position nach dem Umbau des Layouts manchmal zurück – einmal nachziehen.
    requestAnimationFrame(() => window.scrollTo(0, 0));
  }

  /** Zeigt je nach Zustand die passende Ansicht. */
  function render() {
    if (app.roomCode && app.room) return renderRoom();
    const { gameId, invite } = route();
    setTheme(gameId);
    if (gameId) {
      renderGamePage(gameId, invite);
      showView('game-page');
    } else {
      renderShelf();
      if (invite) $('code').value = invite;
      showView('home');
    }
    scrollToTop();
  }

  // ---- Spieleregal -----------------------------------------------------------------------------

  /** Filter im Regal: für wie viele Personen (0 = egal), welche Art ('' = alle), nur an einem Gerät. Bleibt beim Zurückkommen. */
  const KINDS = ['Würfel', 'Karten', 'Brett', 'Geschick', 'Rätsel'];
  let shelfFilter = { persons: 0, kind: '', local: false };
  /** Ist die Auswahl aufgeklappt? Zu Beginn nicht – das Regal soll oben nicht viel Platz verlieren. */
  let shelfOpen = false;
  try { shelfFilter = { ...shelfFilter, ...JSON.parse(sessionStorage.getItem('regal-filter') ?? '{}') }; } catch { /* egal */ }

  /** Passt ein Spiel zum Filter? Allein = ganz allein oder gegen den Computer; sonst muss die Personenzahl an den Tisch passen. */
  function onShelf(g) {
    const { persons: n, kind, local } = shelfFilter;
    if (kind && g.kind !== kind) return false;
    if (local && !g.modes.includes('local')) return false;
    if (n === 1) return g.modes.includes('alone') || g.modes.includes('solo');
    if (n > 1) return g.players.min <= n && n <= g.players.max && (g.modes.includes('local') || g.modes.includes('online'));
    return true;
  }

  function renderShelf() {
    const known = catalog.filter((g) => games[g.id]);
    const shown = known.filter(onShelf);
    const chip = (group, value, label, on) => `<button type="button" class="fchip ${on ? 'on' : ''}" data-filter="${group}" data-value="${value}" aria-pressed="${on}">${label}</button>`;
    const active = shelfFilter.persons || shelfFilter.kind || shelfFilter.local;
    const on = (shelfFilter.persons ? 1 : 0) + (shelfFilter.kind ? 1 : 0) + (shelfFilter.local ? 1 : 0);
    // Nur eine schmale Zeile: Anzahl und ein Knopf – die Auswahl klappt erst auf Wunsch auf
    $('shelf-filter').innerHTML = `
      <div class="fbar">
        <p class="fcount" id="shelf-count" role="status">${active ? `${shown.length} von ${known.length} Spielen` : `${known.length} Spiele`}${
          active ? ' · <button type="button" class="flink" data-filter="reset">zurücksetzen</button>' : ''}</p>
        <button type="button" class="fchip ftoggle ${on ? 'on' : ''}" id="shelf-filter-toggle" data-filter="toggle" aria-expanded="${shelfOpen}" aria-controls="shelf-filter-body">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18l-7 8.500V19l-4 2v-7.500Z" fill="currentColor"/></svg>Filter${on ? ` <b>${on}</b>` : ''}</button>
      </div>
      <div class="fbody" id="shelf-filter-body" ${shelfOpen ? '' : 'hidden'}>
        <div class="frow" role="group" aria-label="Wie viele spielen mit?"><span class="flabel">Wir sind</span>
          ${[1, 2, 3, 4, 5, 6].map((n) => chip('persons', n, n === 1 ? 'allein' : `zu ${n}.`, shelfFilter.persons === n)).join('')}</div>
        <div class="frow" role="group" aria-label="Art des Spiels"><span class="flabel">Lust auf</span>
          ${KINDS.filter((kind) => known.some((g) => g.kind === kind)).map((kind) => chip('kind', kind, kind, shelfFilter.kind === kind)).join('')}
          ${chip('local', '1', 'an einem Gerät', shelfFilter.local)}</div>
      </div>`;
    $('shelf').innerHTML = shown.map((g) => `
      <a class="box" href="/${g.id}" data-link data-game="${g.id}">
        <div class="box-art"><div class="box-art-in">${games[g.id].art ?? ''}</div></div>
        <div class="box-info">
          <h3>${esc(g.title)}</h3>
          <p class="meta"><span>${persons(g.players)}</span><span>${esc(g.duration)}</span></p>
          <p class="box-tag">${esc(g.tagline)}</p>
        </div>
      </a>`).join('') || '<p class="shelf-empty">Dazu passt gerade kein Spiel – nimm einen Filter heraus.</p>';
  }

  $('shelf-filter').addEventListener('click', (event) => {
    const button = event.target.closest('[data-filter]');
    if (!button) return;
    const { filter, value } = button.dataset;
    // Ein zweiter Tipp auf denselben Filter nimmt ihn wieder heraus
    if (filter === 'toggle') shelfOpen = !shelfOpen;
    else if (filter === 'reset') shelfFilter = { persons: 0, kind: '', local: false };
    else if (filter === 'persons') shelfFilter.persons = shelfFilter.persons === Number(value) ? 0 : Number(value);
    else if (filter === 'kind') shelfFilter.kind = shelfFilter.kind === value ? '' : value;
    else shelfFilter.local = !shelfFilter.local;
    try { sessionStorage.setItem('regal-filter', JSON.stringify(shelfFilter)); } catch { /* egal */ }
    renderShelf();
    document.querySelector(`#shelf-filter [data-filter="${filter}"]${value ? `[data-value="${value}"]` : ''}`)?.focus();
  });

  // ---- Spielseite ------------------------------------------------------------------------------

  function renderGamePage(gameId, invite) {
    // Zurück im Regal ist der Filter wieder zugeklappt (die Auswahl selbst bleibt)
    shelfOpen = false;
    const info = catalog.find((g) => g.id === gameId);
    const module = games[gameId];
    $('game-art').innerHTML = module.art ?? '';
    $('game-title').textContent = info?.title ?? module.title;
    $('game-tagline').textContent = info?.tagline ?? '';
    $('game-meta').innerHTML = info ? `<span>${persons(info.players)}</span><span>${esc(info.duration)}</span>` : '';
    $('rules-inline').innerHTML = module.rules ?? '';

    // Der eigene Raum (Rückkehr nach Neuladen) ist keine Einladung – gleich geht es von selbst zurück
    if (invite && store.get('letzter-raum') === invite) invite = '';
    $('invite-panel').hidden = !invite;
    $('invite-code').textContent = invite;
    $('invite-name').value = store.get('spieler-name') || '';
    $('modes-title').textContent = invite ? 'Oder lieber selbst etwas starten?' : 'Wie wollt ihr spielen?';

    const modes = info?.modes ?? ['local'];
    $('game-code-form').hidden = Boolean(invite) || !modes.includes('online');
    $('modes').innerHTML = modes.map((mode) => `
      <button class="mode" data-mode="${mode}" type="button">
        <span class="mode-icon"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${modeText(gameId, mode, 'icon')}</svg></span>
        <span class="mode-text"><strong>${modeText(gameId, mode, 'title')}</strong><span>${modeText(gameId, mode, 'text')}</span></span>
        <span class="mode-go" aria-hidden="true">→</span>
      </button>`).join('');
  }

  /** Texte einer Spielart (title, text, lobbyTitle, lobbyLead, icon) – ein Spiel kann sie anpassen (module.modeTexts). */
  function modeText(gameId, mode, key) {
    return games[gameId]?.modeTexts?.[mode]?.[key] ?? MODES[mode][key];
  }

  /** Einstellungen des Spiels (z. B. Spieldauer): wählt die Spielleitung, alle sehen sie. */
  function renderSettings(game, host, hidden = []) {
    const specs = (game.settingSpecs ?? []).filter((s) => !hidden.includes(s.id));
    $('lobby-settings').hidden = specs.length === 0;
    // Schalter derselben Gruppe (z. B. erlaubte Seitenwetten) stehen zusammen: antippen = an/aus
    const groups = [...new Set(specs.filter((s) => s.group).map((s) => s.group))];
    const toggles = groups.map((group) => `
      <div class="setting">
        <span class="setting-label">${esc(group)}</span>
        <div class="toggles" role="group" aria-label="${esc(group)}">
          ${specs.filter((s) => s.group === group).map((spec) => `<button type="button" class="${game.settings[spec.id] ? 'on' : ''}"
            data-setting="${esc(spec.id)}" data-value="${game.settings[spec.id] ? 0 : 1}" ${host ? '' : 'disabled'}
            aria-pressed="${!!game.settings[spec.id]}">${esc(spec.label)}</button>`).join('')}
        </div>
      </div>`).join('');
    $('lobby-settings').innerHTML = specs.filter((s) => !s.group).map((spec) => `
      <div class="setting">
        <span class="setting-label">${esc(spec.label)}</span>
        <div class="segmented" role="group" aria-label="${esc(spec.label)}">
          ${spec.options.map((o) => `<button type="button" class="${game.settings[spec.id] === o.value ? 'on' : ''}"
            data-setting="${esc(spec.id)}" data-value="${o.value}" ${host ? '' : 'disabled'}
            aria-pressed="${game.settings[spec.id] === o.value}">${esc(o.label)}</button>`).join('')}
        </div>
      </div>`).join('') + toggles;
  }

  /** Fragt einmal nach dem Namen und merkt ihn sich. */
  function askName() {
    return new Promise((resolve) => {
      const dialog = $('name-dialog');
      $('name-input').value = store.get('spieler-name') || '';
      dialog.returnValue = '';
      dialog.showModal();
      $('name-input').focus();
      dialog.addEventListener('close', () => {
        const name = $('name-input').value.trim();
        if (dialog.returnValue !== 'ok' || !name) return resolve(null);
        store.set('spieler-name', name);
        resolve(name);
      }, { once: true });
    });
  }

  const ROOM_LOST = 'Deine Partie läuft nicht mehr – der Raum wurde inzwischen geschlossen.';

  /**
   * Gibt es für „Alleine spielen“ einen gespeicherten Stand? Dann fragen: weiterspielen oder neu?
   * `lost`: Die eigene Partie gibt es nicht mehr (z. B. nach einem Neustart des Servers) – dann wird
   * nur gefragt, wenn es einen Stand gibt; sonst bleibt es beim Hinweis (`quiet`: auch der entfällt).
   */
  function askContinue(gameId, lost = false, quiet = false) {
    return new Promise((resolve) => {
      socket.timeout(3000).emit('save:info', { game: gameId }, (error, response) => {
        const save = !error && response?.ok ? response.save : null;
        // Manche Spiele (module.alwaysContinue) setzen ihren Stand ohne Rückfrage fort – dort geht nie etwas verloren
        if (save && games[gameId]?.alwaysContinue) return resolve('continue');
        if (!save) {
          if (lost && !quiet) app.toast(ROOM_LOST, 'info', 5000);
          return resolve(lost ? null : 'new');
        }
        const day = new Date(save.savedAt).toLocaleDateString('de-DE', { day: 'numeric', month: 'long' });
        $('save-text').textContent = `${lost ? 'Deine Partie von vorhin läuft nicht mehr. ' : ''}Dein Spielstand vom ${day}: ${save.summary}.`;
        const dialog = $('save-dialog');
        dialog.returnValue = '';
        dialog.showModal();
        // Esc schließt ohne Auswahl → nichts tun
        dialog.addEventListener('close', () => resolve(dialog.returnValue || null), { once: true });
      });
    });
  }

  async function createRoom(gameId, mode, { lost = false, quiet = false } = {}) {
    let name = null;
    let resume = false;
    if (mode === 'alone') {
      const choice = await askContinue(gameId, lost, quiet);
      if (!choice) return;
      resume = choice === 'continue';
    }
    // Beim Weiterspielen gilt der Name von damals
    if (catalog.find((g) => g.id === gameId)?.players.max === 1) {
      // Wer ohnehin allein am Tisch sitzt, muss sich nicht vorstellen
      name = store.get('spieler-name') || 'Du';
    } else if (mode !== 'local' && !resume) {
      name = await askName();
      if (!name) return;
    }
    socket.emit('room:create', { game: gameId, mode, name, continue: resume }, (response) => {
      if (!response.ok) return app.toast(response.error, 'error');
      enteredRoom(response.code, response.game);
    });
  }

  /**
   * `silent`: automatische Rückkehr in den eigenen Raum (Wiederverbinden, Neuladen, App neu geöffnet).
   * `resume`: nur zurück, wenn das Gerät dort schon bekannt ist – nie neu beitreten.
   */
  function join(code, name, { silent = false, resume = false, done } = {}) {
    socket.emit('room:join', resume ? { code, name, resume: true } : { code, name }, (response) => {
      done?.();
      if (!response.ok) {
        const info = lastRoomInfo();
        // Den Raum vergessen – auch in der Adresse: sonst stünde dort eine Einladung in einen toten Raum
        if (app.roomCode) leftRoom();
        else if (silent || response.gone) forgetRoom(code);
        if (!silent) app.toast(response.error, 'error', 4000);
        render();
        // Wer die App nur neu öffnet (kein Raum in der Adresse), bekommt keinen Hinweis auf Verflossenes
        if (silent) roomLost(info, resume);
        return;
      }
      enteredRoom(response.code, response.game);
    });
  }

  /** Spiel und Spielart des Raums, in dem dieses Gerät zuletzt war. */
  function lastRoomInfo() {
    const [type, mode] = (store.get('letzter-raum-art') || '').split(':');
    return type && mode ? { type, mode } : null;
  }

  function forgetRoom(code) {
    if (store.get('letzter-raum') === code) {
      store.remove('letzter-raum');
      store.remove('letzter-raum-art');
    }
    if (route().invite === code.toUpperCase()) history.replaceState(null, '', location.pathname);
  }

  /** Die eigene Partie gibt es nicht mehr: sagen, was los ist – und einen Spielstand gleich anbieten. */
  function roomLost(info, quiet = false) {
    if (info?.mode === 'alone' && games[info.type]) return void createRoom(info.type, 'alone', { lost: true, quiet });
    if (!quiet) app.toast(ROOM_LOST, 'info', 5000);
  }

  function enteredRoom(code, gameId) {
    app.roomCode = code;
    store.set('letzter-raum', code);
    history.replaceState(null, '', `/${gameId}?raum=${code}`);
    $('room-code').textContent = code;
  }

  function leftRoom() {
    const type = app.room?.type;
    app.roomCode = null;
    app.room = null;
    renderAway(null);
    renderOutdated();
    finishDismissed = false;
    store.remove('letzter-raum');
    store.remove('letzter-raum-art');
    for (const module of Object.values(games)) module.reset?.();
    history.replaceState(null, '', type ? `/${type}` : '/');
  }

  // ---- Raum: Lobby oder Spiel ------------------------------------------------------------------

  // ---- Jemand ist weg ---------------------------------------------------------------------------
  /** Auf wen gerade alle warten (Platz-IDs als Text) – und der Timer, der kurze Aussetzer übergeht. */
  let awayKey = '';
  let awayTimer = null;
  let awayEndTimer = null;

  function resetAwayEnd() {
    clearTimeout(awayEndTimer);
    $('away-end').textContent = 'Partie beenden';
    delete $('away-end').dataset.sure;
  }

  /**
   * Wartebildschirm: Die Partie hängt, weil die Person, die dran ist, nicht verbunden ist. Niemand spielt
   * für sie; wer nicht warten will, beendet die Partie. Kurze Aussetzer (App-Wechsel) melden sich nicht.
   */
  function renderAway(state) {
    const veil = $('away-veil');
    const ids = state?.game.phase === 'playing' ? state.game.away ?? [] : [];
    const key = ids.join(',');
    if (key === awayKey) return;
    awayKey = key;
    clearTimeout(awayTimer);
    resetAwayEnd();
    if (!key) {
      veil.hidden = true;
      return;
    }
    const names = ids.map((id) => app.seatName(id));
    const who = names.length > 1 ? `${names.slice(0, -1).join(', ')} und ${names.at(-1)}` : names[0];
    $('away-title').textContent = `${who} ${names.length > 1 ? 'sind' : 'ist'} gerade nicht da`;
    $('away-text').textContent = `Es geht weiter, sobald ${who} zurück ${names.length > 1 ? 'sind' : 'ist'}. Niemand kann für andere spielen.`;
    if (veil.hidden) awayTimer = setTimeout(() => { if (awayKey) veil.hidden = false; }, 1500);
  }

  // ---- Klappmodus: Gerät in der Mitte geknickt – oben steht das Spielfeld, unten liegt die Bedienung ----
  // Automatisch, wenn der Browser den Knick meldet (Viewport Segments / Device Posture); sonst von Hand
  // über den Knopf in der Kopfzeile. Die Wahl von Hand gilt, bis sich die Haltung des Geräts ändert.
  const FOLD_SEGMENTS = '(vertical-viewport-segments: 2)';
  const FOLD_POSTURE = '(device-posture: folded) and (orientation: portrait)';
  /** Groß und hochkant genug, dass zwei Hälften Sinn ergeben – dann gibt es den Knopf auch ohne Meldung des Browsers. */
  const FOLD_ROOMY = '(min-width: 560px) and (min-height: 700px) and (orientation: portrait) and (pointer: coarse)';
  /**
   * Sieht nach einem aufgeklappten Faltgerät aus: hochkant, fast quadratisch, schmaler als jedes Tablet, nur Finger.
   * Manche Browser melden den Knick nicht – dann gilt der Klappmodus hier als Vorgabe (der Knopf schaltet ihn ab).
   */
  const FOLD_LIKELY = '(min-width: 600px) and (max-width: 740px) and (min-aspect-ratio: 62/100) and (max-aspect-ratio: 80/100) and (pointer: coarse) and (hover: none)';
  const foldAuto = () => matchMedia(FOLD_SEGMENTS).matches || matchMedia(FOLD_POSTURE).matches || matchMedia(FOLD_LIKELY).matches;
  function applyFold() {
    const auto = foldAuto();
    const choice = store.get('fold');
    // Von Hand eingeschaltet gilt nur dort, wo zwei Hälften Platz haben – auf dem kleinen Bildschirm bleibt alles wie gewohnt
    const roomy = auto || matchMedia(FOLD_ROOMY).matches;
    const on = (choice === 'on' && roomy) || (choice !== 'off' && auto);
    document.documentElement.classList.toggle('fold', on);
    const button = $('fold-toggle');
    button.hidden = !(auto || on || matchMedia(FOLD_ROOMY).matches);
    button.setAttribute('aria-pressed', String(on));
    document.documentElement.style.setProperty('--fold-head', `${Math.ceil(document.querySelector('.topbar').getBoundingClientRect().height)}px`);
    // Meldet der Browser zwei Bildschirmteile übereinander, gelten deren Ränder – sonst die Mitte
    const parts = (window.viewport ?? window.visualViewport)?.segments;
    const split = parts?.length === 2 && parts[1].top >= parts[0].bottom - 1 && parts[1].top > 0;
    for (const [name, value] of [['--fold-a-end', split ? parts[0].bottom : null], ['--fold-b-start', split ? parts[1].top : null]]) {
      if (value === null) document.documentElement.style.removeProperty(name);
      else document.documentElement.style.setProperty(name, `${Math.round(value)}px`);
    }
    // Zum Nachsehen am Gerät: Adresse mit #klapp öffnen – zeigt, was der Browser über den Knick meldet
    if (location.hash === '#klapp') {
      let box = $('fold-info');
      if (!box) {
        box = document.createElement('pre');
        box.id = 'fold-info';
        box.style.cssText = 'position:fixed;left:8px;right:8px;bottom:8px;z-index:99;margin:0;padding:10px;border-radius:12px;background:#000c;color:#fff;font:12px/1.4 ui-monospace,monospace;white-space:pre-wrap;pointer-events:none';
        document.body.append(box);
      }
      box.textContent = [
        `Klappmodus: ${on ? 'an' : 'aus'} (Wahl: ${choice ?? 'automatisch'})`,
        `Haltung: ${navigator.devicePosture?.type ?? 'nicht gemeldet'} · folded: ${matchMedia('(device-posture: folded)').matches}`,
        `Bildschirmteile: ${parts ? Array.from(parts, (r) => `${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}×${Math.round(r.height)}`).join(' | ') : 'nicht gemeldet'}`,
        `übereinander: ${matchMedia(FOLD_SEGMENTS).matches} · nebeneinander: ${matchMedia('(horizontal-viewport-segments: 2)').matches}`,
        `sieht nach Faltgerät aus: ${matchMedia(FOLD_LIKELY).matches}`,
        `Fenster: ${window.innerWidth}×${window.innerHeight} · ${matchMedia('(orientation: portrait)').matches ? 'hoch' : 'quer'}`,
      ].join('\n');
    }
    // Unten ist Platz: Karten, Würfel und Knöpfe werden größer, je mehr die Hälfte hergibt
    const scale = Math.max(1, Math.min(1.6, window.innerWidth / 520, (window.innerHeight / 2) / 370));
    document.documentElement.style.setProperty('--fold-scale', scale.toFixed(3));
    // Spiele, die ihre Größe selbst ausrechnen (Automat, Schiffe), messen neu
    if (document.documentElement.dataset.fold !== String(on)) {
      document.documentElement.dataset.fold = String(on);
      // … und der Tisch wird neu gezeichnet: Manche Spiele zeigen im Klappmodus unten mehr Knöpfe
      requestAnimationFrame(() => {
        if (app.room && document.body.dataset.view === 'play') renderRoom();
        window.dispatchEvent(new Event('resize'));
      });
    }
  }
  function bindFold() {
    $('fold-toggle').addEventListener('click', () => {
      const on = document.documentElement.classList.contains('fold');
      store.set('fold', on ? 'off' : 'on');
      applyFold();
    });
    for (const query of [FOLD_SEGMENTS, FOLD_POSTURE]) {
      // Aufgeklappt oder zugeklappt: Die Haltung des Geräts schlägt eine ältere Wahl von Hand
      matchMedia(query).addEventListener('change', () => { store.remove('fold'); applyFold(); });
    }
    matchMedia(FOLD_ROOMY).addEventListener('change', applyFold);
    matchMedia(FOLD_LIKELY).addEventListener('change', applyFold);
    window.addEventListener('resize', applyFold);
    new ResizeObserver(() => requestAnimationFrame(applyFold)).observe(document.querySelector('.topbar'));
    applyFold();
  }

  function bindAway() {
    $('away-end').addEventListener('click', () => {
      const button = $('away-end');
      if (!button.dataset.sure) {
        // Erst nachfragen: Beenden gilt für alle
        button.dataset.sure = '1';
        button.textContent = 'Wirklich für alle beenden?';
        awayEndTimer = setTimeout(resetAwayEnd, 4000);
        return;
      }
      resetAwayEnd();
      app.emit('game:end');
    });
  }

  function renderRoom() {
    const state = app.room;
    setTheme(state.type);
    renderAway(state);
    renderOutdated();
    const module = games[state.type];
    $('rules-dialog-body').innerHTML = module?.rules ?? '';
    if (state.game.phase === 'setup') {
      orderPending = true;
      hideOrder();
      renderLobby(state);
      if ($('finish-dialog').open) $('finish-dialog').close();
      finishDismissed = false;
      module?.reset?.();
      showView('lobby');
      return;
    }
    if (!$('play').dataset.mounted || $('play').dataset.mounted !== state.type) {
      module.mount($('play'), app);
      $('play').dataset.mounted = state.type;
    }
    showView('play');
    module.render(state, app);
    if (orderPending) {
      orderPending = false;
      if (state.game.phase === 'playing') showOrder(state.game);
    }
    // Neue Runde startet nur die Spielleitung
    $('play-again').hidden = !app.isHost();
    $('finish-wait').hidden = app.isHost();
    $('finish-wait').textContent = `${app.hostName()} kann eine neue Runde starten.`;
    maybeShowFinish();
    renderFinishBack();
  }

  // Beim Start kurz zeigen, wer in welcher Reihenfolge dran ist – nur, wenn man den Start miterlebt hat
  let orderPending = false;
  let orderTimer = 0;
  function showOrder(game) {
    if (game.seats.length < 2) return;
    $('order-title').textContent = game.fixedOrder ? 'Reihenfolge' : 'Reihenfolge ausgelost';
    $('order-list').innerHTML = game.seats.map((seat, i) => `<li style="--c:${app.seatColor(seat.id)};--i:${i}">
      <span class="order-no">${i + 1}.</span>${app.avatar(seat, 'sm')}<span class="order-name">${esc(seat.name)}</span></li>`).join('');
    $('order-veil').hidden = false;
    clearTimeout(orderTimer);
    orderTimer = setTimeout(hideOrder, 3800);
  }
  function hideOrder() {
    clearTimeout(orderTimer);
    $('order-veil').hidden = true;
  }

  /** Wer das Ergebnis ansieht, kommt über diesen Knopf zurück zur Siegerehrung (nochmal spielen, zum Regal). */
  function renderFinishBack() {
    $('finish-back').hidden = !(app.room?.game.phase === 'finished' && finishDismissed && !$('finish-dialog').open);
  }

  /** Ergebnis zeigen, sobald das Spiel vorbei ist – Spiele mit Animation dürfen kurz zurückhalten (holdFinish). */
  function maybeShowFinish() {
    const state = app.room;
    if (!state || state.game.phase !== 'finished' || finishDismissed || $('finish-dialog').open) return;
    if (games[state.type]?.holdFinish?.()) return;
    showFinish();
  }

  function renderLobby(state) {
    const game = state.game;
    const info = catalog.find((g) => g.id === state.type);
    $('lobby-game').textContent = info?.title ?? '';
    $('lobby-title').textContent = modeText(state.type, state.mode, 'lobbyTitle');
    $('lobby-lead').textContent = modeText(state.type, state.mode, 'lobbyLead');

    const online = state.mode === 'online';
    $('invite-box').hidden = !online;
    // Zwei haben je einen Raum eröffnet? Solange niemand sonst da ist, geht es von hier direkt in den anderen.
    $('switch-form').hidden = !(online && game.phase === 'setup' && game.seats.every((seat) => seat.bot || seat.ownerId === app.clientId));
    $('invite-code-big').textContent = state.code;
    $('invite-link').textContent = app.inviteLink().replace(/^https?:\/\//, '');

    const n = game.seats.length;
    const host = app.isHost();
    const fixed = !!game.fixedOrder;
    $('seat-list').innerHTML = game.seats.map((seat, i) => {
      let device = '';
      if (seat.bot) device = 'Computer';
      else if (online) device = seat.ownerId === app.clientId ? 'an diesem Gerät' : `Handy von ${esc(app.playerName(seat.ownerId))}`;
      if (online && !seat.bot && seat.ownerId === state.hostId) device += ' <span class="host-tag">leitet</span>';
      const offline = !seat.bot && online && !seat.ownerConnected;
      const own = seat.ownerId === app.clientId;
      // Fremde Handys entfernt die Spielleitung als Ganzes aus dem Raum.
      // (nur sie selbst, nicht die Vertretung, solange sie offline ist – wie auf dem Server)
      const kick = online && state.hostId === app.clientId && !own && !seat.bot;
      const editable = own || host;
      return `<li class="seat" style="--c:${app.seatColor(seat.id)}">
        <span class="seat-no">${fixed ? i + 1 : '·'}</span>
        ${app.avatar(seat, 'lg')}
        <div class="seat-text"><strong>${esc(seat.name)}</strong>
          ${device ? `<span class="seat-device ${offline ? 'offline' : ''}">${device}${offline ? ' <span class="off-tag">offline</span>' : ''}</span>` : ''}</div>
        ${fixed && host && n > 1 ? `<span class="seat-move"><button class="icon-btn subtle" data-move="${seat.id}" data-by="-1" ${i === 0 ? 'disabled' : ''} aria-label="${esc(seat.name)} nach vorn">▲</button>
          <button class="icon-btn subtle" data-move="${seat.id}" data-by="1" ${i === n - 1 ? 'disabled' : ''} aria-label="${esc(seat.name)} nach hinten">▼</button></span>` : ''}
        ${editable ? `<button class="icon-btn subtle" data-rename=""${seat.id}" title="Namen ändern" aria-label="${esc(seat.name)} umbenennen">✎</button>` : ''}
        ${kick ? `<button class="icon-btn subtle" data-kick="${seat.ownerId}" title="Aus dem Raum entfernen" aria-label="${esc(seat.name)} aus dem Raum entfernen">✕</button>`
          : editable ? `<button class="icon-btn subtle" data-remove="${seat.id}" title="Entfernen" aria-label="${esc(seat.name)} entfernen">✕</button>` : ''}
      </li>`;
    }).join('') || '<li class="seat empty">Noch niemand dabei – tragt unten eure Namen ein.</li>';

    const full = n >= game.maxSeats;
    const alone = state.mode === 'alone';
    const solo = state.mode === 'solo' || alone;
    $('add-seat').hidden = full || solo;
    $('add-seat-label').textContent = online ? 'Person an diesem Gerät hinzufügen' : 'Person hinzufügen';
    $('add-bot').hidden = full || !host || alone;
    $('add-bot').lastChild.textContent = solo && game.seats.some((s) => s.bot) ? ' Noch ein Computer' : ' Computer dazu';
    $('lobby-order').hidden = n < 2;
    for (const button of $('lobby-order').querySelectorAll('[data-order]')) {
      const on = (button.dataset.order === '1') === fixed;
      button.classList.toggle('on', on);
      button.setAttribute('aria-pressed', String(on));
      button.disabled = !host;
    }
    $('order-hint').textContent = fixed
      ? `Gespielt wird in der Reihenfolge der Liste${host ? ' – mit den Pfeilen verschiebst du die Plätze' : ''}.`
      : 'Wer anfängt und wer danach kommt, wird bei jedem Start neu ausgelost.';
    $('start').hidden = !host;
    // Ein Spiel kann Einstellungen ausblenden, die in dieser Spielart nichts bewirken: alle (true) oder einzelne (Liste)
    const hide = games[state.type]?.hideSettings?.(state);
    renderSettings(game, host, Array.isArray(hide) ? hide : []);
    if (hide === true) $('lobby-settings').hidden = true;
    $('start').disabled = n < game.minSeats || !game.seats.some((s) => !s.bot);
    const humans = game.seats.filter((s) => !s.bot).length;
    const bots = n - humans;
    $('lobby-hint').textContent = n === 0 ? ''
      : n === 1 ? (bots ? 'Ohne Menschen geht es nicht.' : games[state.type]?.soloHint ?? 'Eine Person – du spielst allein auf Rekordjagd.')
      : `${humans} ${humans === 1 ? 'Person' : 'Personen'}${bots ? ` und ${bots} Computer` : ''}`;
    if (!host) $('lobby-hint').textContent = `${app.hostName()} leitet das Spiel und startet, sobald alle da sind.`;
  }

  // ---- Ergebnis --------------------------------------------------------------------------------

  const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  /**
   * Konfetti aus der Mitte eines Elements. Liegt als Popover in der obersten Ebene,
   * damit es auch über offenen Dialogen fliegt.
   */
  function confetti(origin, { count = 60, spread = 1 } = {}) {
    if (reducedMotion()) return;
    const colors = [...COLORS, '#ffffff'];
    const layer = document.createElement('div');
    layer.className = 'confetti';
    layer.setAttribute('aria-hidden', 'true');
    const rect = origin.getBoundingClientRect();
    layer.style.setProperty('--ox', `${rect.left + rect.width / 2}px`);
    layer.style.setProperty('--oy', `${rect.top + rect.height * 0.4}px`);
    for (let i = 0; i < count; i++) {
      const piece = document.createElement('i');
      const angle = Math.random() * Math.PI * 2;
      const power = (120 + Math.random() * 220) * spread;
      piece.style.setProperty('--dx', `${Math.cos(angle) * power}px`);
      piece.style.setProperty('--dy', `${Math.sin(angle) * power - 160}px`);
      piece.style.setProperty('--rot', `${Math.random() * 720 - 360}deg`);
      piece.style.setProperty('--delay', `${Math.random() * 120}ms`);
      piece.style.setProperty('--dur', `${1300 + Math.random() * 900}ms`);
      piece.style.background = colors[i % colors.length];
      if (i % 3 === 0) piece.style.borderRadius = '50%';
      layer.append(piece);
    }
    document.body.append(layer);
    if (layer.showPopover) {
      layer.popover = 'manual';
      layer.showPopover();
    }
    setTimeout(() => layer.remove(), 2600);
  }

  /** Zählt die Punkte im Ergebnis von 0 hoch. */
  function countUp(el, target, delay, format = String) {
    if (reducedMotion()) return;
    el.textContent = format(0);
    const start = performance.now() + delay;
    const step = (now) => {
      const t = Math.min(1, Math.max(0, (now - start) / 900));
      el.textContent = t < 1 ? format(Math.round(target * (1 - (1 - t) ** 3))) : format(target);
      if (t < 1 && el.isConnected) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function showFinish() {
    const game = app.room.game;
    const ranking = game.ranking ?? [];
    if (!ranking.length) return;
    const best = ranking[0].total;
    const winners = ranking.filter((r) => r.total === best).map((r) => app.seatName(r.seatId));
    const humans = game.seats.filter((s) => !s.bot);
    const solo = game.seats.length === 1;
    const unit = games[app.room.type]?.unit ?? 'Punkte';
    // Spiele können Beträge selbst formatieren (z. B. „79,50 €“)
    const format = games[app.room.type]?.formatTotal;
    $('winner-line').textContent = solo
      ? `${format ? format(best) : `${best} ${unit}`}!`
      : winners.length > 1 ? `${winners.join(' & ')} gewinnen!`
      : humans.length === 1 && winners[0] === humans[0].name ? 'Du hast gewonnen!'
      : `${winners[0]} gewinnt!`;
    const medals = ['🥇', '🥈', '🥉'];
    let place = 0;
    const detail = games[app.room.type]?.rankingDetail;
    // Eigene Zeile unter dem Namen (fertiges HTML des Spiels), z. B. ein Punktestreifen
    const extra = games[app.room.type]?.rankingExtra;
    $('podium').innerHTML = ranking.map((r, i) => {
      if (i === 0 || r.total !== ranking[i - 1].total) place = i;
      const seat = app.seat(r.seatId);
      const won = r.total === best;
      // Gewinner: Krone fällt auf den Avatar. Verlierer: kleine Regenwolke.
      const badge = won
        ? '<span class="crown" aria-hidden="true">👑</span>'
        : '<span class="rain" aria-hidden="true"><span class="cloud">☁️</span><i></i><i></i><i></i></span>';
      return `<li class="${won ? 'winner' : 'loser'}" style="--i:${i}"><span class="place">${medals[place] ?? `${place + 1}.`}</span>
        <span class="podium-avatar">${app.avatar(seat)}${solo ? '' : badge}</span><span class="pname">${esc(seat.name)}</span>
        <span class="pdetail">${detail ? esc(detail(r.seatId, app.room) ?? '') : ''}</span><b data-total="${r.total}">${format ? format(r.total) : r.total}</b>${extra ? `<span class="pextra">${extra(r.seatId, app.room) ?? ''}</span>` : ''}</li>`;
    }).join('');
    const dialog = $('finish-dialog');
    dialog.showModal();
    // Fokus auf den Dialog selbst – sonst zeigt Safari einen blauen Rahmen um den ersten Knopf.
    dialog.focus();
    $('podium').querySelectorAll('b[data-total]').forEach((el, i) => countUp(el, Number(el.dataset.total), 250 + i * 140, format ?? String));
    setTimeout(() => {
      if (dialog.open) confetti($('podium').querySelector('.winner') ?? dialog, { count: 90, spread: 1.2 });
    }, 450);
  }

  // ---- Eingaben --------------------------------------------------------------------------------

  function bind() {
    document.addEventListener('click', (e) => {
      const link = e.target.closest('a[data-link]');
      if (!link || e.metaKey || e.ctrlKey) return;
      e.preventDefault();
      if (app.roomCode) return $('leave').click();
      navigate(link.getAttribute('href'));
    });
    window.addEventListener('popstate', () => { if (!app.roomCode) render(); });

    // Beitreten per Code: Startseite, Spielseite und – statt des eigenen, noch leeren Raums – in der Lobby
    for (const [form, input] of [['code-form', 'code'], ['game-code-form', 'game-code'], ['switch-form', 'switch-code']]) {
      $(form).addEventListener('submit', async (e) => {
        e.preventDefault();
        const code = $(input).value.trim().toUpperCase();
        if (code.length !== 4) return app.toast('Der Code hat vier Buchstaben.', 'error');
        if (code === app.roomCode) return app.toast('Das ist dein eigener Raum – gib den Code der anderen ein.', 'error');
        const name = (app.roomCode && store.get('spieler-name')) || await askName();
        if (!name) return;
        if (app.roomCode) {
          socket.emit('room:leave');
          leftRoom();
        }
        $(input).value = '';
        join(code, name);
      });
    }

    $('invite-panel').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = $('invite-name').value.trim();
      if (!name) return $('invite-name').focus();
      store.set('spieler-name', name);
      join($('invite-code').textContent, name);
    });

    $('modes').addEventListener('click', (e) => {
      const button = e.target.closest('[data-mode]');
      if (button) createRoom(route().gameId, button.dataset.mode);
    });

    $('add-seat').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = $('seat-name');
      const name = input.value.trim();
      if (!name) return input.focus();
      // Nur leeren, wenn inzwischen nichts Neues getippt wurde
      if (await app.emit('game:addSeat', { name }) && input.value.trim() === name) input.value = '';
      input.focus();
    });
    $('add-bot').addEventListener('click', () => app.emit('game:addBot'));
    $('lobby-order').addEventListener('click', (e) => {
      const button = e.target.closest('[data-order]');
      if (button && !button.disabled) app.emit('game:order', { fixed: button.dataset.order === '1' });
    });
    $('start').addEventListener('click', () => app.emit('game:start'));
    $('lobby-settings').addEventListener('click', (e) => {
      const button = e.target.closest('[data-setting]');
      if (button && !button.disabled) app.emit('game:setting', { id: button.dataset.setting, value: Number(button.dataset.value) });
    });
    $('share-lobby').addEventListener('click', () => app.share());
    $('share').addEventListener('click', () => app.share());
    $('open-rules').addEventListener('click', () => {
      const dialog = $('rules-dialog');
      dialog.showModal();
      // Immer am Anfang der Hilfe beginnen, nicht dort, wo man zuletzt war.
      dialog.scrollTop = 0;
      dialog.querySelector('.icon-btn').blur();
    });
    // „Abbrechen“ ist kein Absende-Button, sonst würde Enter/„Los“ auf der Tastatur abbrechen.
    document.addEventListener('click', (e) => {
      const close = e.target.closest('[data-close]');
      if (close) close.closest('dialog')?.close('cancel');
    });

    $('seat-list').addEventListener('click', (e) => {
      const move = e.target.closest('[data-move]');
      if (move) return app.emit('game:moveSeat', { seatId: move.dataset.move, by: Number(move.dataset.by) });
      const remove = e.target.closest('[data-remove]');
      if (remove) return app.emit('game:removeSeat', { seatId: remove.dataset.remove });
      const kick = e.target.closest('[data-kick]');
      if (kick) {
        const name = app.playerName(kick.dataset.kick);
        if (!confirm(`${name} aus dem Raum entfernen? Alle Plätze von diesem Handy fallen weg, und es kann nicht wieder beitreten.`)) return;
        return app.emit('room:kick', { playerId: kick.dataset.kick }).then((ok) => ok && app.toast(`${name} wurde entfernt`));
      }
      const rename = e.target.closest('[data-rename]');
      if (rename) {
        $('rename-input').value = app.seatName(rename.dataset.rename);
        $('rename-dialog').dataset.seat = rename.dataset.rename;
        $('rename-dialog').showModal();
        $('rename-input').select();
      }
    });
    $('rename-dialog').addEventListener('close', () => {
      const dialog = $('rename-dialog');
      const name = $('rename-input').value.trim();
      if (dialog.returnValue === 'ok' && name) app.emit('game:renameSeat', { seatId: dialog.dataset.seat, name });
    });

    $('leave').addEventListener('click', () => {
      if (!app.roomCode) return;
      const playing = app.room?.game.phase === 'playing';
      if (playing && !confirm('Spiel verlassen?')) return;
      socket.emit('room:leave');
      leftRoom();
      render();
    });

    $('view-result').addEventListener('click', () => { finishDismissed = true; $('finish-dialog').close(); });
    $('finish-dialog').addEventListener('cancel', () => { finishDismissed = true; });
    $('finish-dialog').addEventListener('close', renderFinishBack);
    $('finish-back').addEventListener('click', () => {
      finishDismissed = false;
      maybeShowFinish();
      renderFinishBack();
    });
    $('finish-leave').addEventListener('click', () => {
      $('finish-dialog').close();
      $('leave').click();
    });
    $('play-again').addEventListener('click', () => {
      finishDismissed = true;
      $('finish-dialog').close();
      app.restart();
    });
  }

  // ---- Verbindung ------------------------------------------------------------------------------

  /** Verbunden und (falls im Raum) wieder im Raum angekommen? */
  let synced = false;
  let syncWaiters = [];
  function setSynced(value) {
    synced = value;
    document.body.classList.toggle('syncing', !value);
    if (value) {
      for (const resolve of syncWaiters) resolve(true);
      syncWaiters = [];
    }
  }
  function whenSynced(timeout = 8000) {
    if (synced) return Promise.resolve(true);
    if (!socket.connected) socket.connect();
    return new Promise((resolve) => {
      syncWaiters.push(resolve);
      setTimeout(() => resolve(synced), timeout);
    });
  }

  /** Erster Verbindungsaufbau nach dem Laden der Seite? */
  let freshStart = true;
  /** „Weitermachen“ wurde gewählt, die Antwort des Servers steht noch aus – reißt die Verbindung, wird neu gefragt. */
  let returning = null;

  /** Raum, in den das Gerät beim (Wieder-)Verbinden direkt zurück soll. */
  function resumeCode() {
    if (app.roomCode) return app.roomCode;
    if (returning) return returning;
    const { invite } = route();
    const last = store.get('letzter-raum');
    if (invite) return last === invite ? invite : null;
    // App neu geöffnet (die installierte App startet immer auf der Startseite): nicht von selbst
    // zurück – erst fragen (offerReturn).
    return null;
  }

  /**
   * App neu geöffnet, und dieses Gerät war zuletzt in einem Raum: fragen, ob es dorthin zurückgehen
   * soll. Gibt es den Raum nicht mehr, bleibt es beim gespeicherten Stand (roomLost).
   */
  function offerReturn(code, tries = 3) {
    const info = lastRoomInfo();
    socket.timeout(3000).emit('room:peek', { code }, (error, response) => {
      setSynced(true);
      // keine Antwort (langsame Verbindung): noch einmal fragen; sonst beim nächsten Öffnen
      if (error) return void (tries > 1 && offerReturn(code, tries - 1));
      // Inzwischen woanders gelandet (Spiel gestartet, Einladung geöffnet)? Dann nicht dazwischenfunken.
      if (app.roomCode || store.get('letzter-raum') !== code) return;
      if (!response?.ok) {
        forgetRoom(code);
        return roomLost(info, true);
      }
      const title = catalog.find((g) => g.id === response.game)?.title ?? games[response.game]?.title ?? 'einem Spiel';
      $('back-text').textContent = `Deine Partie ${title} läuft noch. Möchtest du dort weitermachen?`;
      const dialog = $('back-dialog');
      dialog.returnValue = '';
      dialog.showModal();
      dialog.addEventListener('close', () => {
        if (dialog.returnValue === 'continue') {
          returning = code;
          return join(code, store.get('spieler-name'), { silent: true, resume: true, done: () => { returning = null; } });
        }
        // Nein (oder Esc): die Partie vergessen, damit die Frage nicht bei jedem Öffnen wiederkommt.
        // Ein Spiel alleine bleibt gespeichert und wird beim nächsten „Alleine spielen“ wieder angeboten.
        forgetRoom(code);
      }, { once: true });
    });
  }

  // ---- Neue Version --------------------------------------------------------------------------
  /** Version, für die der Hinweis weggeklickt wurde – sie meldet sich bis zum Neuladen nicht mehr. */
  let updateDismissed = null;

  /** Zeigt den Hinweis, wenn der Server eine andere Version meldet als die geladene Seite. */
  function offerUpdate(serverBuild) {
    if (!build || !serverBuild || serverBuild === build) return;
    outdated = true;
    renderOutdated();
    if (serverBuild === updateDismissed || app.roomCode) return;
    $('update-bar').dataset.build = serverBuild;
    $('update-bar').hidden = false;
  }

  /**
   * Im Raum gilt: alle auf derselben Version, sonst greifen womöglich verschiedene Regeln. Wer eine ältere
   * Seite offen hat, kann erst nach dem Aktualisieren weiterspielen (der Server lehnt seine Züge ab) – oder geht.
   */
  let outdated = false;
  function renderOutdated() {
    const block = outdated && !!app.roomCode;
    $('update-veil').hidden = !block;
    if (block) {
      $('update-bar').hidden = true;
      for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
    }
  }

  /** Fragt den Server nach seiner Version – beim Zurückkehren in die App und ab und zu zwischendurch. */
  async function checkVersion() {
    if (document.hidden || !build) return;
    try {
      const response = await fetch('/api/version', { cache: 'no-store' });
      if (response.ok) offerUpdate((await response.json()).build);
    } catch { /* offline: beim nächsten Mal */ }
  }

  function bindUpdate() {
    const reload = () => {
      // Erst trennen: Antworten, die jetzt noch eintreffen, sollen den gemerkten Raum nicht anfassen –
      // nach dem Neuladen geht es geordnet zurück (oder zum gespeicherten Stand).
      socket?.disconnect();
      location.reload();
    };
    $('update-now').addEventListener('click', reload);
    $('update-veil-now').addEventListener('click', reload);
    $('update-veil-leave').addEventListener('click', () => {
      // Raum verlassen und das Regal gleich in der neuen Version laden
      socket?.emit('room:leave');
      leftRoom();
      socket?.disconnect();
      location.href = '/';
    });
    $('update-later').addEventListener('click', () => {
      updateDismissed = $('update-bar').dataset.build;
      $('update-bar').hidden = true;
    });
    document.addEventListener('visibilitychange', checkVersion);
    window.addEventListener('pageshow', checkVersion);
    setInterval(checkVersion, 5 * 60 * 1000);
  }

  function connect() {
    bindUpdate();
    bindAway();
    bindFold();
    // auth als Funktion: wird bei jedem Wiederverbinden neu gelesen, inkl. aktuellem Raum.
    // Die Geräte-ID aus dem Speicher ist geheim (damit kommt das Gerät zurück in seinen Raum) – sie
    // geht nur an den Server; andere sehen nur die öffentliche Kennung aus app:hello.
    const secret = getClientId();
    socket = io({ auth: (cb) => cb({ clientId: secret, room: resumeCode(), build: build ?? undefined }) });

    socket.on('app:hello', (hello) => {
      // Neue Version auf dem Server → Hinweis mit „Aktualisieren“ (kein Neuladen ohne Zutun).
      if (build) offerUpdate(hello.build);
      else build = hello.build;
      app.clientId = hello.id;
    });

    socket.on('room:state', (state) => {
      if (!app.roomCode || state.code !== app.roomCode) return;
      const info = `${state.type}:${state.mode}`;
      if (store.get('letzter-raum-art') !== info) store.set('letzter-raum-art', info);
      app.room = state;
      renderRoom();
    });

    socket.on('room:kicked', ({ code }) => {
      if (code !== app.roomCode) return;
      leftRoom();
      render();
      app.toast('Die Spielleitung hat dich aus dem Raum entfernt.');
    });

    socket.on('connect', () => {
      $('status').textContent = '';
      clockRtt = Infinity; // neue Verbindung, neu messen (die alte Uhr gilt, bis eine Messung da ist)
      syncClock();
      // Der Server hat uns schon wieder in den Raum gesetzt (auth.room); join holt Zustand und Bestätigung.
      const code = resumeCode();
      const asked = freshStart && !route().invite ? store.get('letzter-raum') : null;
      freshStart = false;
      if (asked) return offerReturn(asked);
      if (!code) return setSynced(true);
      join(code, store.get('spieler-name'), { silent: true, done: () => { returning = null; setSynced(true); } });
    });
    socket.on('disconnect', () => {
      setSynced(false);
      $('status').textContent = 'Verbindung getrennt – verbinde neu …';
    });
    socket.on('connect_error', () => { $('status').textContent = 'Keine Verbindung zum Server …'; });

    // iOS friert Tabs im Hintergrund ein. Beim Zurückkommen sofort neu verbinden.
    const reconnectIfNeeded = () => {
      if (document.visibilityState === 'visible' && !socket.connected) socket.connect();
    };
    document.addEventListener('visibilitychange', reconnectIfNeeded);
    window.addEventListener('pageshow', (e) => { if (e.persisted) reconnectIfNeeded(); });
  }

  async function start() {
    // Beim Zurück/Neuladen nicht an alte Scrollpositionen springen – wir steuern das selbst.
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    bind();
    try {
      catalog = await (await fetch('/api/games')).json();
    } catch {
      catalog = Object.values(games).map((g) => ({ id: g.id, title: g.title, tagline: '', players: { min: 1, max: 6 }, duration: '', modes: ['local'] }));
    }
    connect();
    render();
  }

  return app;
})();
