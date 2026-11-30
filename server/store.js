// Keeps players and matches in one JSON file, so a restart loses nothing.
// Writes are batched and atomic (write a temp file, then rename over the old one).
import fs from 'node:fs';
import path from 'node:path';

export class Store {
  constructor(dir, { delayMs = 1500 } = {}) {
    this.file = dir ? path.join(dir, 'railhead.json') : null;
    this.delayMs = delayMs;
    this.data = { v: 1, seq: 0, users: {}, matches: {} };
    this.timer = null;
    if (this.file) {
      fs.mkdirSync(dir, { recursive: true });
      if (fs.existsSync(this.file)) {
        try { const d = JSON.parse(fs.readFileSync(this.file, 'utf8')); if (d && d.v === 1) this.data = d; } catch (err) {
          // Never start from a file we cannot read: keep it aside rather than overwrite it.
          const aside = this.file + '.unreadable-' + Date.now();
          fs.renameSync(this.file, aside);
          console.error(`Could not read ${this.file}; moved it to ${aside} and started fresh.`, err.message);
        }
      }
    }
  }
  nextId(prefix) { this.data.seq++; this.dirty(); return prefix + this.data.seq.toString(36) + Math.random().toString(36).slice(2, 6); }
  dirty() {
    if (!this.file || this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.flush(); }, this.delayMs);
    if (this.timer.unref) this.timer.unref();
  }
  flush() {
    if (!this.file) return;
    clearTimeout(this.timer); this.timer = null;
    const tmp = this.file + '.tmp';
    try { fs.writeFileSync(tmp, JSON.stringify(this.data)); fs.renameSync(tmp, this.file); } catch (err) { console.error('Could not save game data:', err.message); }
  }
}
