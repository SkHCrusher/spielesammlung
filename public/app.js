/* global io, Wuerfel */
// Gerüst der Spielesammlung: Verbindung, Startseite, Räume. Das Spiel selbst zeichnet wuerfel.js.

const $ = (id) => document.getElementById(id);

function getClientId() {
  let id = localStorage.getItem('geraete-id');
  if (!id) {
    id = (crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);
    localStorage.setItem('geraete-id', id);
  }
  return id;
}

const clientId = getClientId();
const socket = io({ auth: { clientId } });

const app = {
  clientId,
  room: null, // letzter room:state
  roomCode: null, // Raum, in dem wir sind (auch während eines Verbindungsabbruchs)

  /** Schickt eine Aktion an den Server; Fehler erscheinen als Hinweis. */
  emit(event, payload = {}) {
    return new Promise((resolve) => {
      socket.timeout(8000).emit(event, payload, (err, response) => {
        if (err) {
          app.toast('Keine Antwort vom Server – bitte nochmal versuchen.', 'error');
          return resolve(false);
        }
        if (!response.ok) app.toast(response.error, 'error');
        resolve(response.ok);
      });
    });
  },

  toast(message, kind = 'info', duration = 2600) {
    const el = $('toast');
    el.textContent = message;
    el.className = `toast show ${kind}`;
    clearTimeout(app._toastTimer);
    app._toastTimer = setTimeout(() => { el.className = 'toast'; }, duration);
  },

  playerName(id) {
    return app.room?.players.find((p) => p.id === id)?.name ?? 'jemand';
  },

  inviteLink() {
    return `${location.origin}/?raum=${app.roomCode}`;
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
    } catch {
      /* abgebrochen */
    }
  },
};
window.app = app;

// ---- Ansichten ---------------------------------------------------------------------------------

function showView(id) {
  for (const view of document.querySelectorAll('.view')) view.hidden = view.id !== id;
  $('room-tools').hidden = id === 'home';
  document.body.dataset.view = id;
}

function showError(message) {
  $('error').textContent = message;
  $('error').hidden = !message;
}

const nameInput = $('name');
const codeInput = $('code');
nameInput.value = localStorage.getItem('spieler-name') || '';
const invitedCode = (new URLSearchParams(location.search).get('raum') || '').toUpperCase();

if (invitedCode) {
  $('invite-panel').hidden = false;
  $('invite-code').textContent = invitedCode;
  codeInput.value = invitedCode;
}

function requireName() {
  const name = nameInput.value.trim();
  if (!name) {
    showError('Bitte gib zuerst deinen Namen ein.');
    nameInput.focus();
    return null;
  }
  localStorage.setItem('spieler-name', name);
  return name;
}

function enteredRoom(code) {
  showError('');
  app.roomCode = code;
  localStorage.setItem('letzter-raum', code);
  history.replaceState(null, '', `?raum=${code}`);
  $('room-code').textContent = code;
}

function backHome() {
  app.roomCode = null;
  app.room = null;
  localStorage.removeItem('letzter-raum');
  history.replaceState(null, '', '/');
  $('invite-panel').hidden = true;
  Wuerfel.reset();
  showView('home');
}

function join(code, name) {
  socket.emit('room:join', { code, name }, (response) => {
    if (!response.ok) {
      if (app.roomCode) backHome();
      return showError(response.error);
    }
    enteredRoom(response.code);
  });
}

for (const button of document.querySelectorAll('[data-create]')) {
  button.addEventListener('click', () => {
    const name = requireName();
    if (!name) return;
    socket.emit('room:create', { name, game: button.dataset.create }, (response) => {
      if (!response.ok) return showError(response.error);
      enteredRoom(response.code);
    });
  });
}

$('join').addEventListener('click', () => {
  const name = requireName();
  if (name) join(codeInput.value.trim().toUpperCase(), name);
});
codeInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('join').click(); });
$('join-invite').addEventListener('click', () => {
  const name = requireName();
  if (name) join(invitedCode, name);
});

$('leave').addEventListener('click', () => {
  const playing = app.room?.game?.phase === 'playing';
  if (playing && !confirm('Raum verlassen? Deine Plätze bleiben im Spiel und können von anderen weitergespielt werden.')) return;
  socket.emit('room:leave');
  backHome();
});
$('brand').addEventListener('click', (e) => {
  if (!app.roomCode) return;
  e.preventDefault();
  $('leave').click();
});

$('share').addEventListener('click', () => app.share());
$('open-rules').addEventListener('click', () => $('rules-dialog').showModal());

// ---- Verbindung --------------------------------------------------------------------------------

socket.on('room:state', (state) => {
  if (!app.roomCode || state.code !== app.roomCode) return;
  app.room = state;
  Wuerfel.render(state, app);
  showView(state.game.phase === 'setup' ? 'setup' : 'game');
});

socket.on('connect', () => {
  $('status').textContent = '';
  const name = localStorage.getItem('spieler-name');
  // Nach einem Verbindungsabbruch automatisch wieder in den Raum.
  if (app.roomCode && name) return join(app.roomCode, name);
  // Seite neu geladen, während man in einem Raum war → direkt zurück.
  if (invitedCode && name && localStorage.getItem('letzter-raum') === invitedCode) join(invitedCode, name);
});
socket.on('disconnect', () => { $('status').textContent = 'Verbindung getrennt – verbinde neu …'; });
socket.on('connect_error', () => { $('status').textContent = 'Keine Verbindung zum Server …'; });

// iOS friert Tabs im Hintergrund ein bzw. stellt sie aus dem Verlauf-Cache wieder her.
// Beim Zurückkommen sofort neu verbinden, statt auf den nächsten automatischen Versuch zu warten.
function reconnectIfNeeded() {
  if (document.visibilityState === 'visible' && !socket.connected) socket.connect();
}
document.addEventListener('visibilitychange', reconnectIfNeeded);
window.addEventListener('pageshow', (e) => { if (e.persisted) reconnectIfNeeded(); });

showView('home');
