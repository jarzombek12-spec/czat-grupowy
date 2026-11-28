'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const http = require('http');
const express = require('express');
const multer = require('multer');
const { Server } = require('socket.io');
const { Store } = require('./store');

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_TEXT = 2000;
const TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };

// Sprawdza „magic bytes”, żeby nie ufać tylko nagłówkowi Content-Type.
function detectImageType(buf) {
  if (buf.length < 12) return null;
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.slice(0, 4).toString('latin1') === 'GIF8') return 'gif';
  if (buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}

function createApp(opts = {}) {
  const dataDir = opts.dataDir || path.join(__dirname, '..', 'data');
  const uploadsDir = opts.uploadsDir || path.join(__dirname, '..', 'uploads');
  const maxUpload = opts.maxUploadBytes || MAX_UPLOAD_BYTES;
  fs.mkdirSync(uploadsDir, { recursive: true });

  const store = new Store(opts.memory ? null : path.join(dataDir, 'db.json'));
  const app = express();
  app.disable('x-powered-by');
  const server = http.createServer(app);
  const io = new Server(server, { maxHttpBufferSize: 1e6 });

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxUpload, files: 1 },
    fileFilter: (req, file, cb) => (TYPES[file.mimetype] ? cb(null, true) : cb(new Error('BAD_TYPE'))),
  });

  app.use(express.static(path.join(__dirname, '..', 'public')));
  app.use('/uploads', express.static(uploadsDir, {
    index: false, dotfiles: 'deny',
    setHeaders: (res) => { res.set('X-Content-Type-Options', 'nosniff'); res.set('Content-Security-Policy', "default-src 'none'"); },
  }));

  app.get('/api/health', (req, res) => res.json({ ok: true }));
  app.get('/api/config', (req, res) => res.json({ maxUploadBytes: maxUpload, maxText: MAX_TEXT }));
  app.get('/api/rooms', (req, res) => res.json(store.rooms()));
  app.get('/api/rooms/:id/messages', (req, res) => {
    if (!store.room(req.params.id)) return res.status(404).json({ error: 'Nie ma takiego pokoju.' });
    res.json(store.messages(req.params.id).map(publicMsg));
  });

  app.post('/api/upload', (req, res) => {
    upload.single('image')(req, res, (err) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: `Plik jest za duży (maks. ${Math.round(maxUpload / 1024 / 1024)} MB).` });
        if (err.message === 'BAD_TYPE') return res.status(415).json({ error: 'Dozwolone formaty: PNG, JPEG, GIF, WebP.' });
        return res.status(400).json({ error: 'Nie udało się wgrać pliku.' });
      }
      if (!req.file) return res.status(400).json({ error: 'Nie wybrano pliku.' });
      const ext = detectImageType(req.file.buffer);
      if (!ext) return res.status(415).json({ error: 'Plik nie jest prawidłowym obrazem.' });
      const name = `${crypto.randomUUID()}.${ext}`;
      fs.writeFile(path.join(uploadsDir, name), req.file.buffer, (e) => {
        if (e) return res.status(500).json({ error: 'Błąd zapisu pliku.' });
        res.status(201).json({ url: `/uploads/${name}`, size: req.file.size });
      });
    });
  });

  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    res.status(500).json({ error: 'Błąd serwera.' });
  });

  const validImageUrl = (url) => typeof url === 'string' && /^\/uploads\/[0-9a-f-]{36}\.(png|jpg|gif|webp)$/.test(url) && fs.existsSync(path.join(uploadsDir, path.basename(url)));
  const cleanupImage = (url) => {
    if (url && !store.imageInUse(url)) fs.unlink(path.join(uploadsDir, path.basename(url)), () => {});
  };
  const authorOf = (clientId) => crypto.createHash('sha256').update(String(clientId)).digest('hex').slice(0, 16);
  const publicMsg = (m) => m;

  io.use((socket, next) => {
    const { clientId, nick } = socket.handshake.auth || {};
    const n = typeof nick === 'string' ? nick.trim() : '';
    if (typeof clientId !== 'string' || clientId.length < 8 || clientId.length > 100) return next(new Error('Brak identyfikatora klienta.'));
    if (n.length < 2 || n.length > 20) return next(new Error('Pseudonim musi mieć od 2 do 20 znaków.'));
    socket.data.nick = n;
    socket.data.authorId = authorOf(clientId);
    next();
  });

  const onlineList = (roomId) => {
    const room = io.sockets.adapter.rooms.get('room:' + roomId);
    const names = new Set();
    if (room) for (const id of room) { const s = io.sockets.sockets.get(id); if (s) names.add(s.data.nick); }
    return [...names].sort();
  };
  const broadcastOnline = (roomId) => { if (roomId) io.to('room:' + roomId).emit('online', { room: roomId, users: onlineList(roomId) }); };

  io.on('connection', (socket) => {
    const { nick, authorId } = socket.data;
    socket.emit('hello', { authorId, nick, rooms: store.rooms() });

    socket.on('join', (roomId, ack) => {
      if (!store.room(roomId)) return ack && ack({ error: 'Nie ma takiego pokoju.' });
      const prev = socket.data.room;
      if (prev) socket.leave('room:' + prev);
      socket.join('room:' + roomId);
      socket.data.room = roomId;
      broadcastOnline(prev); broadcastOnline(roomId);
      ack && ack({ ok: true, messages: store.messages(roomId), users: onlineList(roomId) });
    });

    socket.on('create-room', (name, ack) => {
      const n = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : '';
      if (n.length < 2 || n.length > 30) return ack && ack({ error: 'Nazwa pokoju musi mieć od 2 do 30 znaków.' });
      if (store.roomByName(n)) return ack && ack({ error: 'Pokój o takiej nazwie już istnieje.' });
      const room = store.addRoom(n);
      io.emit('room-created', room);
      ack && ack({ ok: true, room });
    });

    socket.on('message', (payload, ack) => {
      payload = payload || {};
      if (!store.room(payload.room)) return ack && ack({ error: 'Nie ma takiego pokoju.' });
      const text = typeof payload.text === 'string' ? payload.text.trim().slice(0, MAX_TEXT) : '';
      let image = null;
      if (payload.image) {
        if (!validImageUrl(payload.image.url)) return ack && ack({ error: 'Nieprawidłowy obraz.' });
        image = { url: payload.image.url };
      }
      if (!text && !image) return ack && ack({ error: 'Wiadomość jest pusta.' });
      const msg = store.addMessage({ room: payload.room, nick, authorId, type: image ? 'image' : 'text', text, image });
      io.to('room:' + payload.room).emit('message', msg);
      ack && ack({ ok: true, message: msg });
    });

    socket.on('edit', (payload, ack) => {
      payload = payload || {};
      const msg = store.message(payload.id);
      if (!msg) return ack && ack({ error: 'Nie ma takiej wiadomości.' });
      if (msg.authorId !== authorId) return ack && ack({ error: 'Możesz edytować tylko własne wiadomości.' });
      let oldImage = null;
      if (payload.image) { // podmiana obrazu na edytowaną wersję
        if (msg.type !== 'image') return ack && ack({ error: 'To nie jest wiadomość z obrazem.' });
        if (!validImageUrl(payload.image.url)) return ack && ack({ error: 'Nieprawidłowy obraz.' });
        oldImage = msg.image && msg.image.url;
        msg.image = { url: payload.image.url };
      }
      if (typeof payload.text === 'string') {
        const text = payload.text.trim().slice(0, MAX_TEXT);
        if (!text && msg.type === 'text') return ack && ack({ error: 'Wiadomość nie może być pusta.' });
        msg.text = text;
      }
      msg.editedAt = Date.now();
      store.save();
      if (oldImage && oldImage !== msg.image.url) cleanupImage(oldImage);
      io.to('room:' + msg.room).emit('edited', msg);
      ack && ack({ ok: true, message: msg });
    });

    socket.on('delete', (id, ack) => {
      const msg = store.message(id);
      if (!msg) return ack && ack({ error: 'Nie ma takiej wiadomości.' });
      if (msg.authorId !== authorId) return ack && ack({ error: 'Możesz usuwać tylko własne wiadomości.' });
      store.removeMessage(id);
      if (msg.image) cleanupImage(msg.image.url);
      io.to('room:' + msg.room).emit('deleted', { id: msg.id, room: msg.room });
      ack && ack({ ok: true });
    });

    socket.on('typing', () => {
      if (socket.data.room) socket.to('room:' + socket.data.room).emit('typing', { room: socket.data.room, nick });
    });

    socket.on('disconnect', () => broadcastOnline(socket.data.room));
  });

  const close = () => new Promise((resolve) => {
    store.flush();
    io.close(() => resolve());
  });
  return { app, server, io, store, close, uploadsDir };
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '0.0.0.0';
  const { server, store } = createApp({ dataDir: process.env.DATA_DIR, uploadsDir: process.env.UPLOADS_DIR });
  server.listen(port, host, () => console.log(`Czat działa na http://${host}:${port}`));
  const stop = () => { store.flush(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}

module.exports = { createApp, detectImageType };
