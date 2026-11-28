// Szybki test dymny działającego serwera: node scripts/smoke.js [adres]
// Wysyła obraz przez HTTP, wysyła wiadomości przez Socket.IO, sprawdza edycję i usuwanie.
const { io } = require('socket.io-client');
const base = process.argv[2] || 'http://localhost:3000';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const emit = (s, ev, d) => new Promise((r) => s.emit(ev, d, r));
const check = (c, msg) => { console.log((c ? 'OK   ' : 'FAIL ') + msg); if (!c) process.exitCode = 1; };

(async () => {
  const mk = (nick) => new Promise((res, rej) => { const s = io(base, { auth: { nick, clientId: nick + '-smoke-client' }, forceNew: true }); s.on('hello', (h) => { s.hello = h; res(s); }); s.on('connect_error', rej); });
  const a = await mk('SmokeAla'), b = await mk('SmokeBartek');
  const room = a.hello.rooms[0].id;
  await emit(a, 'join', room); await emit(b, 'join', room);
  const incoming = new Promise((r) => b.once('message', r));
  const fd = new FormData(); fd.append('image', new Blob([PNG], { type: 'image/png' }), 'x.png');
  const up = await fetch(base + '/api/upload', { method: 'POST', body: fd });
  const upj = await up.json();
  check(up.status === 201 && upj.url, 'upload obrazu -> ' + up.status + ' ' + upj.url);
  const img = await fetch(base + upj.url);
  check(img.status === 200 && img.headers.get('content-type') === 'image/png', 'pobranie obrazu z /uploads');
  const ack = await emit(a, 'message', { room, text: 'Test dymny', image: { url: upj.url } });
  check(ack.ok, 'wysłanie wiadomości z obrazem');
  const m = await incoming;
  check(m.text === 'Test dymny' && m.image.url === upj.url, 'drugi klient dostał wiadomość w czasie rzeczywistym');
  check((await emit(b, 'delete', m.id)).error, 'obcy użytkownik nie może usunąć cudzej wiadomości');
  check((await emit(a, 'edit', { id: m.id, text: 'Po edycji' })).ok, 'edycja własnej wiadomości');
  check((await emit(a, 'delete', m.id)).ok, 'usunięcie własnej wiadomości');
  a.close(); b.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
