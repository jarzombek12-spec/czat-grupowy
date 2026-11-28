'use strict';
const fs = require('fs');
const path = require('path');

// Prosty magazyn danych w pliku JSON (bez zewnętrznej bazy).
class Store {
  constructor(file) {
    this.file = file;
    this.data = { rooms: [], messages: [], seq: 0 };
    this._timer = null;
    if (file) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (fs.existsSync(file)) {
        try { this.data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { console.error('Nie można odczytać bazy, startuję od zera:', e.message); }
      }
    }
    if (!this.data.rooms.length) {
      this.data.rooms.push({ id: 'ogolny', name: 'ogólny', createdAt: Date.now() });
      this.data.rooms.push({ id: 'luzne-rozmowy', name: 'luźne rozmowy', createdAt: Date.now() });
      this.save();
    }
  }
  save() {
    if (!this.file) return;
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.flush(), 200);
  }
  flush() {
    if (!this.file) return;
    clearTimeout(this._timer);
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.file);
  }
  rooms() { return this.data.rooms; }
  room(id) { return this.data.rooms.find((r) => r.id === id); }
  addRoom(name) {
    let id = slugify(name) || 'pokoj';
    const base = id; let i = 2;
    while (this.room(id)) id = `${base}-${i++}`;
    const room = { id, name, createdAt: Date.now() };
    this.data.rooms.push(room);
    this.save();
    return room;
  }
  roomByName(name) { return this.data.rooms.find((r) => r.name.toLowerCase() === name.toLowerCase()); }
  messages(roomId, limit = 200) {
    return this.data.messages.filter((m) => m.room === roomId).slice(-limit);
  }
  message(id) { return this.data.messages.find((m) => m.id === id); }
  addMessage(m) {
    const msg = { id: ++this.data.seq, createdAt: Date.now(), editedAt: null, ...m };
    this.data.messages.push(msg);
    this.save();
    return msg;
  }
  removeMessage(id) {
    const i = this.data.messages.findIndex((m) => m.id === id);
    if (i >= 0) { this.data.messages.splice(i, 1); this.save(); }
  }
  imageInUse(url) { return this.data.messages.some((m) => m.image && m.image.url === url); }
}

function slugify(s) {
  return s.toLowerCase()
    .replace(/ł/g, 'l')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}

module.exports = { Store, slugify };
