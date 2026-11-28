(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const LS = window.localStorage;
  let socket = null, me = null, currentRoom = null, rooms = [], pendingBlob = null, pendingUrl = null;
  let cfg = { maxUploadBytes: 5 * 1024 * 1024 };
  const typingTimers = {};

  let clientId = LS.getItem('clientId');
  if (!clientId) { clientId = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()); LS.setItem('clientId', clientId); }

  fetch('/api/config').then((r) => r.json()).then((c) => { cfg = c; }).catch(() => {});

  /* ---- Pomocnicze ---- */
  let toastTimer;
  window.showToast = function (msg, err) {
    const t = $('toast'); t.textContent = msg; t.classList.toggle('err', !!err); t.classList.remove('hidden');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), 4000);
  };
  const fmtTime = (ts) => new Date(ts).toLocaleString('pl-PL', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });
  const mb = (b) => (b / 1024 / 1024).toFixed(b >= 1048576 * 10 ? 0 : 1);

  /* ---- Logowanie ---- */
  $('loginForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const nick = $('nick').value.trim();
    if (nick.length < 2) { $('loginError').textContent = 'Pseudonim musi mieć co najmniej 2 znaki.'; return; }
    LS.setItem('nick', nick);
    connect(nick);
  });
  $('logoutBtn').onclick = () => {
    if (socket) socket.disconnect();
    LS.removeItem('nick'); me = null; currentRoom = null;
    $('app').classList.add('hidden'); $('login').classList.remove('hidden');
    $('nick').value = ''; $('nick').focus();
  };

  function connect(nick) {
    if (socket) socket.disconnect();
    socket = io({ auth: { clientId, nick } });
    socket.on('connect_error', (err) => {
      if (!me) {
        $('loginError').textContent = err.message || 'Nie udało się połączyć.';
        $('app').classList.add('hidden'); $('login').classList.remove('hidden');
        LS.removeItem('nick');
      }
      $('conn').classList.remove('on');
    });
    socket.on('connect', () => {
      $('conn').classList.add('on');
      if (me && currentRoom) joinRoom(currentRoom, true); // ponowne dołączenie po utracie połączenia
    });
    socket.on('disconnect', () => $('conn').classList.remove('on'));
    socket.on('hello', (h) => {
      const first = !me;
      me = h; rooms = h.rooms;
      $('meNick').textContent = h.nick;
      $('login').classList.add('hidden'); $('app').classList.remove('hidden');
      renderRooms();
      if (first) {
        const saved = LS.getItem('room');
        joinRoom(rooms.find((r) => r.id === saved) ? saved : rooms[0].id);
      }
    });
    socket.on('room-created', (room) => { if (!rooms.find((r) => r.id === room.id)) rooms.push(room); renderRooms(); });
    socket.on('message', (m) => { if (m.room === currentRoom) { addMessage(m); scrollDown(true); } });
    socket.on('edited', (m) => { if (m.room === currentRoom) updateMessage(m); });
    socket.on('deleted', ({ id, room }) => { if (room === currentRoom) { const el = document.querySelector(`[data-id="${id}"]`); if (el) el.remove(); } });
    socket.on('online', ({ room, users }) => { if (room === currentRoom) renderOnline(users); });
    socket.on('typing', ({ room, nick: who }) => {
      if (room !== currentRoom) return;
      typingTimers[who] = Date.now() + 2500;
      renderTyping(); setTimeout(renderTyping, 2600);
    });
  }

  /* ---- Pokoje ---- */
  function renderRooms() {
    const ul = $('rooms'); ul.innerHTML = '';
    rooms.forEach((r) => {
      const li = document.createElement('li'); if (r.id === currentRoom) li.className = 'active';
      const b = document.createElement('button'); b.textContent = r.name;
      b.onclick = () => { joinRoom(r.id); closeSidebar(); };
      li.appendChild(b); ul.appendChild(li);
    });
  }
  function joinRoom(id, silent) {
    socket.emit('join', id, (res) => {
      if (!res || res.error) return showToast((res && res.error) || 'Nie udało się dołączyć.', true);
      currentRoom = id; LS.setItem('room', id);
      $('roomTitle').textContent = rooms.find((r) => r.id === id).name;
      $('messages').innerHTML = '';
      res.messages.forEach(addMessage);
      if (!res.messages.length) { const s = document.createElement('div'); s.className = 'sys'; s.id = 'emptyHint'; s.textContent = 'Brak wiadomości. Napisz pierwszą!'; $('messages').appendChild(s); }
      renderOnline(res.users); renderRooms(); scrollDown(false);
    });
  }
  $('newRoomBtn').onclick = () => {
    const name = prompt('Nazwa nowego pokoju (2–30 znaków):');
    if (!name) return;
    socket.emit('create-room', name, (res) => {
      if (res.error) return showToast(res.error, true);
      if (!rooms.find((r) => r.id === res.room.id)) rooms.push(res.room);
      joinRoom(res.room.id); closeSidebar();
    });
  };
  function renderOnline(users) {
    const ul = $('online'); ul.innerHTML = '';
    users.forEach((u) => { const li = document.createElement('li'); li.textContent = u + (u === me.nick ? ' (Ty)' : ''); ul.appendChild(li); });
  }
  function renderTyping() {
    const now = Date.now();
    const names = Object.keys(typingTimers).filter((n) => typingTimers[n] > now);
    $('typing').textContent = names.length ? `${names.join(', ')} ${names.length > 1 ? 'piszą' : 'pisze'}…` : '';
  }

  /* ---- Wiadomości ---- */
  function scrollDown(onlyIfNear) {
    const el = $('messages');
    if (onlyIfNear && el.scrollHeight - el.scrollTop - el.clientHeight > 250) return;
    el.scrollTop = el.scrollHeight;
  }
  function buildMessage(m) {
    const mine = m.authorId === me.authorId;
    const el = document.createElement('div');
    el.className = 'msg' + (mine ? ' mine' : ''); el.dataset.id = m.id;
    const meta = document.createElement('div'); meta.className = 'meta';
    const who = document.createElement('b'); who.textContent = m.nick;
    const when = document.createElement('span'); when.textContent = fmtTime(m.createdAt);
    meta.append(who, when);
    if (m.editedAt) { const ed = document.createElement('span'); ed.textContent = '(edytowano)'; meta.appendChild(ed); }
    el.appendChild(meta);
    if (m.text) { const body = document.createElement('div'); body.className = 'body'; body.textContent = m.text; el.appendChild(body); }
    if (m.image) {
      const img = document.createElement('img'); img.className = 'pic'; img.src = m.image.url; img.alt = 'Obraz od ' + m.nick; img.loading = 'lazy';
      img.onclick = () => { $('lightboxImg').src = m.image.url; $('lightbox').classList.remove('hidden'); };
      img.onload = () => scrollDown(true);
      el.appendChild(img);
    }
    const act = document.createElement('div'); act.className = 'actions';
    if (m.image) act.appendChild(btn('🖼️ Edytuj obraz', () => editSentImage(m, mine)));
    if (mine) {
      if (m.text || m.type === 'text') act.appendChild(btn('Edytuj tekst', () => editText(m, el)));
      const d = btn('Usuń', () => { if (confirm('Usunąć tę wiadomość?')) socket.emit('delete', m.id, (r) => r && r.error && showToast(r.error, true)); }); d.classList.add('del');
      act.appendChild(d);
    }
    if (act.children.length) el.appendChild(act);
    return el;
  }
  function btn(label, fn) { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.onclick = fn; return b; }
  function addMessage(m) {
    const hint = $('emptyHint'); if (hint) hint.remove();
    $('messages').appendChild(buildMessage(m));
  }
  function updateMessage(m) {
    const old = document.querySelector(`[data-id="${m.id}"]`);
    if (old) old.replaceWith(buildMessage(m));
  }
  function editText(m, el) {
    const body = el.querySelector('.body');
    const box = document.createElement('div'); box.className = 'editbox';
    const input = document.createElement('input'); input.value = m.text; input.maxLength = 2000;
    const save = () => socket.emit('edit', { id: m.id, text: input.value }, (r) => { if (r && r.error) showToast(r.error, true); });
    const ok = btn('Zapisz', save), no = btn('Anuluj', () => updateMessage(m));
    input.onkeydown = (e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') updateMessage(m); };
    box.append(input, ok, no);
    if (body) body.replaceWith(box); else el.querySelector('.meta').after(box);
    input.focus();
  }

  /* ---- Wysyłanie ---- */
  async function uploadBlob(blob) {
    if (blob.size > cfg.maxUploadBytes) throw new Error(`Plik jest za duży (maks. ${mb(cfg.maxUploadBytes)} MB).`);
    const fd = new FormData(); fd.append('image', blob, 'obraz.' + (blob.type === 'image/jpeg' ? 'jpg' : 'png'));
    const r = await fetch('/api/upload', { method: 'POST', body: fd });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Nie udało się wgrać obrazu.');
    return j.url;
  }
  const emitP = (ev, data) => new Promise((resolve, reject) => socket.emit(ev, data, (r) => (r && r.error ? reject(new Error(r.error)) : resolve(r))));

  $('composer').addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = $('text').value.trim();
    if (!text && !pendingBlob) return;
    const submitBtn = e.target.querySelector('button[type=submit]'); submitBtn.disabled = true;
    try {
      let image = null;
      if (pendingBlob) image = { url: await uploadBlob(pendingBlob) };
      await emitP('message', { room: currentRoom, text, image });
      $('text').value = ''; clearPending();
    } catch (err) { showToast(err.message, true); }
    submitBtn.disabled = false; $('text').focus();
  });
  let lastTyping = 0;
  $('text').addEventListener('input', () => { if (Date.now() - lastTyping > 1500) { lastTyping = Date.now(); socket && socket.emit('typing'); } });

  /* ---- Obrazy: wybór, drag&drop, wklejanie ---- */
  const OK_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
  function setPending(file) {
    if (!file) return;
    if (!OK_TYPES.includes(file.type)) return showToast('Dozwolone formaty: PNG, JPEG, GIF, WebP.', true);
    if (file.size > cfg.maxUploadBytes) return showToast(`Plik jest za duży (maks. ${mb(cfg.maxUploadBytes)} MB).`, true);
    clearPending();
    pendingBlob = file; pendingUrl = URL.createObjectURL(file);
    $('pendingImg').src = pendingUrl; $('pending').classList.remove('hidden');
  }
  function clearPending() {
    if (pendingUrl) URL.revokeObjectURL(pendingUrl);
    pendingBlob = pendingUrl = null; $('pending').classList.add('hidden'); $('fileInput').value = '';
  }
  $('attachBtn').onclick = () => $('fileInput').click();
  $('fileInput').onchange = (e) => setPending(e.target.files[0]);
  $('pendingRemove').onclick = clearPending;
  $('pendingEdit').onclick = () => {
    if (!pendingBlob) return;
    ImageEditor.open({
      source: pendingBlob, maxBytes: cfg.maxUploadBytes,
      actions: [{ label: 'Gotowe – użyj edytowanego obrazu', primary: true, run: async (blob) => { setPending(new File([blob], 'edytowany', { type: blob.type })); } }],
    });
  };
  let dragDepth = 0;
  const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  window.addEventListener('dragenter', (e) => { if (hasFiles(e)) { dragDepth++; $('dropHint').classList.remove('hidden'); } });
  window.addEventListener('dragleave', (e) => { if (hasFiles(e) && --dragDepth <= 0) { dragDepth = 0; $('dropHint').classList.add('hidden'); } });
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); dragDepth = 0; $('dropHint').classList.add('hidden');
    if (me) setPending(e.dataTransfer.files[0]);
  });
  window.addEventListener('paste', (e) => {
    const f = [...(e.clipboardData ? e.clipboardData.files : [])].find((x) => x.type.startsWith('image/'));
    if (f && me) setPending(f);
  });

  /* ---- Edycja obrazu po wysłaniu ---- */
  function editSentImage(m, mine) {
    const actions = [{
      label: 'Wyślij jako nową wiadomość', primary: !mine,
      run: async (blob) => { const url = await uploadBlob(blob); await emitP('message', { room: currentRoom, text: '', image: { url } }); },
    }];
    if (mine) actions.unshift({
      label: 'Zastąp obraz w mojej wiadomości', primary: true,
      run: async (blob) => { const url = await uploadBlob(blob); await emitP('edit', { id: m.id, image: { url } }); },
    });
    ImageEditor.open({ source: m.image.url, maxBytes: cfg.maxUploadBytes, actions });
  }

  /* ---- Interfejs ---- */
  $('lightbox').onclick = () => $('lightbox').classList.add('hidden');
  const closeSidebar = () => { $('sidebar').classList.remove('open'); $('backdrop').classList.add('hidden'); };
  $('menuBtn').onclick = () => { $('sidebar').classList.add('open'); $('backdrop').classList.remove('hidden'); };
  $('backdrop').onclick = closeSidebar;

  const saved = LS.getItem('nick');
  if (saved) { $('nick').value = saved; connect(saved); } else $('nick').focus();
})();
