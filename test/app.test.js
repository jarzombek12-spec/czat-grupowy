'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const { io: ioc } = require('socket.io-client');
const { createApp } = require('../src/server');

// 1x1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'czat-'));
const ctx = createApp({ memory: true, uploadsDir: path.join(tmp, 'uploads'), maxUploadBytes: 50 * 1024 });
let url;
const clients = [];

function client(nick, clientId) {
  return new Promise((resolve, reject) => {
    const s = ioc(url, { auth: { nick, clientId: clientId || nick + '-client-id' }, forceNew: true });
    clients.push(s);
    s.on('hello', (h) => { s.hello = h; resolve(s); });
    s.on('connect_error', reject);
  });
}
const emit = (s, ev, data) => new Promise((r) => s.emit(ev, data, r));
const once = (s, ev) => new Promise((r) => s.once(ev, r));

test.before(() => new Promise((r) => ctx.server.listen(0, () => { url = `http://127.0.0.1:${ctx.server.address().port}`; r(); })));
test.after(async () => { clients.forEach((c) => c.close()); await ctx.close(); ctx.server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('REST: lista pokoi i konfiguracja', async () => {
  const rooms = await request(ctx.app).get('/api/rooms').expect(200);
  assert.ok(rooms.body.length >= 2);
  const cfg = await request(ctx.app).get('/api/config').expect(200);
  assert.strictEqual(cfg.body.maxUploadBytes, 50 * 1024);
  await request(ctx.app).get('/api/rooms/nie-ma/messages').expect(404);
});

test('upload: poprawny PNG jest zapisany i dostępny', async () => {
  const res = await request(ctx.app).post('/api/upload').attach('image', PNG, { filename: 'a.png', contentType: 'image/png' }).expect(201);
  assert.match(res.body.url, /^\/uploads\/[0-9a-f-]{36}\.png$/);
  const get = await request(ctx.app).get(res.body.url).expect(200);
  assert.strictEqual(get.headers['content-type'], 'image/png');
  assert.strictEqual(get.headers['x-content-type-options'], 'nosniff');
});

test('upload: odrzuca zły typ, fałszywy obraz, brak pliku i zbyt duży plik', async () => {
  await request(ctx.app).post('/api/upload').attach('image', Buffer.from('hi'), { filename: 'a.txt', contentType: 'text/plain' }).expect(415);
  await request(ctx.app).post('/api/upload').attach('image', Buffer.from('to nie jest obraz wcale'), { filename: 'a.png', contentType: 'image/png' }).expect(415);
  await request(ctx.app).post('/api/upload').expect(400);
  const big = Buffer.concat([PNG, Buffer.alloc(60 * 1024)]);
  const r = await request(ctx.app).post('/api/upload').attach('image', big, { filename: 'b.png', contentType: 'image/png' }).expect(413);
  assert.match(r.body.error, /za duży/);
});

test('socket: odrzuca zbyt krótki pseudonim', async () => {
  await assert.rejects(client('x'), /Pseudonim/);
});

test('socket: wiadomości w czasie rzeczywistym, tylko w obrębie pokoju', async () => {
  const a = await client('Ala'), b = await client('Bartek');
  const rooms = a.hello.rooms;
  const [r1, r2] = [rooms[0].id, rooms[1].id];
  await emit(a, 'join', r1); await emit(b, 'join', r1);
  const c = await client('Cezary'); await emit(c, 'join', r2);
  let leaked = false; c.on('message', () => { leaked = true; });
  const got = once(b, 'message');
  const ack = await emit(a, 'message', { room: r1, text: '  Cześć wszystkim!  ' });
  assert.ok(ack.ok);
  const m = await got;
  assert.strictEqual(m.text, 'Cześć wszystkim!');
  assert.strictEqual(m.nick, 'Ala');
  assert.strictEqual(m.authorId, a.hello.authorId);
  await new Promise((r) => setTimeout(r, 100));
  assert.strictEqual(leaked, false);
  // historia po dołączeniu
  const join = await emit(c, 'join', r1);
  assert.ok(join.messages.some((x) => x.text === 'Cześć wszystkim!'));
  // pusta wiadomość
  assert.ok((await emit(a, 'message', { room: r1, text: '   ' })).error);
});

test('socket: edycja i usuwanie tylko własnych wiadomości', async () => {
  const a = await client('Ala2'), b = await client('Bartek2');
  const room = a.hello.rooms[0].id;
  await emit(a, 'join', room); await emit(b, 'join', room);
  const { message } = await emit(a, 'message', { room, text: 'pierwotna' });
  assert.ok((await emit(b, 'edit', { id: message.id, text: 'włamanie' })).error);
  assert.ok((await emit(b, 'delete', message.id)).error);
  const ev = once(b, 'edited');
  assert.ok((await emit(a, 'edit', { id: message.id, text: 'poprawiona' })).ok);
  const edited = await ev;
  assert.strictEqual(edited.text, 'poprawiona');
  assert.ok(edited.editedAt);
  const del = once(b, 'deleted');
  assert.ok((await emit(a, 'delete', message.id)).ok);
  assert.strictEqual((await del).id, message.id);
  // ten sam clientId po ponownym połączeniu zachowuje prawo własności
  const { message: m2 } = await emit(a, 'message', { room, text: 'druga' });
  const a2 = await client('Ala2', 'Ala2-client-id');
  assert.strictEqual(a2.hello.authorId, a.hello.authorId);
  assert.ok((await emit(a2, 'delete', m2.id)).ok);
});

test('przepływ z obrazem: upload -> wiadomość -> podmiana edytowanym -> usunięcie', async () => {
  const a = await client('Ala3'), b = await client('Bartek3');
  const room = a.hello.rooms[0].id;
  await emit(a, 'join', room); await emit(b, 'join', room);
  const up1 = await request(ctx.app).post('/api/upload').attach('image', PNG, { filename: 'a.png', contentType: 'image/png' }).expect(201);
  const got = once(b, 'message');
  const { message } = await emit(a, 'message', { room, text: 'zobaczcie', image: { url: up1.body.url } });
  const m = await got;
  assert.strictEqual(m.type, 'image'); assert.strictEqual(m.image.url, up1.body.url);
  // nie można podstawić dowolnej ścieżki
  assert.ok((await emit(a, 'message', { room, image: { url: '/uploads/../package.json' } })).error);
  assert.ok((await emit(a, 'message', { room, image: { url: 'http://evil/x.png' } })).error);
  // edytowana wersja zastępuje obraz
  const up2 = await request(ctx.app).post('/api/upload').attach('image', PNG, { filename: 'b.png', contentType: 'image/png' }).expect(201);
  assert.ok((await emit(b, 'edit', { id: message.id, image: { url: up2.body.url } })).error);
  const ev = once(b, 'edited');
  assert.ok((await emit(a, 'edit', { id: message.id, image: { url: up2.body.url } })).ok);
  assert.strictEqual((await ev).image.url, up2.body.url);
  await request(ctx.app).get(up1.body.url).expect(404); // stary plik sprzątnięty
  await request(ctx.app).get(up2.body.url).expect(200);
  assert.ok((await emit(a, 'delete', message.id)).ok);
  await new Promise((r) => setTimeout(r, 100));
  await request(ctx.app).get(up2.body.url).expect(404);
});

test('pokoje: tworzenie, duplikaty, walidacja', async () => {
  const a = await client('Ala4'), b = await client('Bartek4');
  const ev = once(b, 'room-created');
  const res = await emit(a, 'create-room', 'Zażółć gęślą');
  assert.ok(res.ok); assert.strictEqual(res.room.id, 'zazolc-gesla');
  assert.strictEqual((await ev).name, 'Zażółć gęślą');
  assert.ok((await emit(a, 'create-room', 'zażółć gęślą')).error);
  assert.ok((await emit(a, 'create-room', 'x')).error);
});
