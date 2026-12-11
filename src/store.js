// Penyimpanan profil user sederhana berbasis file JSON (cukup untuk prototype).
// Untuk produksi ganti dengan PostgreSQL/Redis; antarmukanya tetap sama.
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

export class UserStore {
  constructor(path) {
    this.path = path;
    mkdirSync(dirname(path), { recursive: true });
    this.users = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
    this.timer = null;
  }

  create() {
    const id = randomUUID();
    this.users[id] = { likes: [], dislikes: [], createdAt: new Date().toISOString() };
    this.save();
    return id;
  }

  get(id) { return this.users[id] || null; }

  update(id, fn) {
    const u = this.users[id];
    if (!u) return null;
    fn(u);
    u.updatedAt = new Date().toISOString();
    this.save();
    return u;
  }

  // Tulis atomik (file sementara lalu rename), di-debounce agar like beruntun tidak menulis berkali-kali.
  save() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 200);
  }

  flush() {
    clearTimeout(this.timer);
    const tmp = this.path + '.tmp';
    writeFileSync(tmp, JSON.stringify(this.users, null, 2));
    renameSync(tmp, this.path);
  }
}
