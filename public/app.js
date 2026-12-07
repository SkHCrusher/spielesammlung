/* global io */
const socket = io();
const $ = (id) => document.getElementById(id);

const nameInput = $('name');
const codeInput = $('code');
nameInput.value = localStorage.getItem('spieler-name') || '';
codeInput.value = new URLSearchParams(location.search).get('raum') || '';

function showError(message) {
  $('error').textContent = message;
  $('error').hidden = !message;
}

function handleAck(response) {
  if (!response.ok) return showError(response.error);
  showError('');
  localStorage.setItem('spieler-name', nameInput.value.trim());
  history.replaceState(null, '', `?raum=${response.code}`);
  $('lobby').hidden = true;
  $('room').hidden = false;
}

$('create').addEventListener('click', () => {
  socket.emit('room:create', { name: nameInput.value }, handleAck);
});

$('join').addEventListener('click', () => {
  socket.emit('room:join', { name: nameInput.value, code: codeInput.value }, handleAck);
});

$('leave').addEventListener('click', () => {
  socket.emit('room:leave');
  history.replaceState(null, '', '/');
  $('room').hidden = true;
  $('lobby').hidden = false;
});

$('share').addEventListener('click', async () => {
  const link = `${location.origin}/?raum=${$('room-code').textContent}`;
  try {
    if (navigator.share) await navigator.share({ title: 'Spielesammlung', url: link });
    else await navigator.clipboard.writeText(link);
  } catch {
    /* user cancelled */
  }
});

socket.on('room:state', (state) => {
  $('room-code').textContent = state.code;
  const list = $('players');
  list.replaceChildren(
    ...state.players.map((player) => {
      const item = document.createElement('li');
      item.textContent = player.id === socket.id ? `${player.name} (du)` : player.name;
      return item;
    }),
  );
});

socket.on('connect', () => { $('status').textContent = 'Verbunden'; });
socket.on('disconnect', () => { $('status').textContent = 'Verbindung getrennt – verbinde neu …'; });
