'use strict';
// Small JSON-file store kept next to the photos (PHOTO_DIR/.booth):
//   settings.json  - runtime settings changed from the admin panel (override .env)
//   photos.json    - per-photo history: emails, prints, QR views, downloads
//   events.jsonl   - activity log (append-only)
//   secret         - random key used to sign admin sessions

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');

class Store extends EventEmitter {
  constructor(dir, defaults) {
    super();
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.files = {
      settings: path.join(dir, 'settings.json'),
      photos: path.join(dir, 'photos.json'),
      events: path.join(dir, 'events.jsonl'),
      secret: path.join(dir, 'secret'),
    };
    this.defaults = defaults;
    // Only what was changed in the admin panel is saved, so later .env edits still apply
    // to everything else.
    this.overrides = readJson(this.files.settings, {});
    this._recompute();
    this.photos = readJson(this.files.photos, {});
    this.events = readEvents(this.files.events, 1000);
    this.secret = readOrCreateSecret(this.files.secret);
    this._timers = {};
  }

  // ---------- settings
  updateSettings(patch) {
    deepMerge(this.overrides, clone(patch));
    return this._settingsChanged();
  }
  // Replace one top-level setting outright (arrays/objects that must not be merged).
  replaceSetting(key, value) {
    this.overrides[key] = clone(value);
    return this._settingsChanged();
  }
  _recompute() { this.settings = deepMerge(clone(this.defaults), clone(this.overrides)); }
  _settingsChanged() {
    this._recompute();
    this._save('settings', this.files.settings, () => this.overrides);
    this.emit('settings', this.settings);
    return this.settings;
  }

  // ---------- photos
  photo(id) { return this.photos[id]; }
  upsertPhoto(id, patch) {
    const p = this.photos[id] || (this.photos[id] = {
      id, kind: 'photo', createdAt: Date.now(), discarded: false,
      emails: [], prints: [], qrShown: 0, views: 0, downloads: 0,
    });
    Object.assign(p, patch);
    this._save('photos', this.files.photos, () => this.photos);
    this.emit('photo', p);
    return p;
  }
  touchPhoto(id, fn) {
    const p = this.photos[id];
    if (!p) return null;
    fn(p);
    this._save('photos', this.files.photos, () => this.photos);
    this.emit('photo', p);
    return p;
  }
  listPhotos() {
    return Object.values(this.photos).sort((a, b) => b.createdAt - a.createdAt);
  }

  // ---------- events
  log(type, message, extra = {}, level = 'info') {
    const ev = { id: crypto.randomBytes(5).toString('hex'), at: Date.now(), type, level, message, ...extra };
    this.events.push(ev);
    if (this.events.length > 1000) this.events.splice(0, this.events.length - 1000);
    fs.appendFile(this.files.events, JSON.stringify(ev) + '\n', () => {});
    const tag = level === 'error' ? '[ERROR]' : level === 'warn' ? '[warn]' : '[event]';
    console.log(`${tag} ${type}: ${message}`);
    this.emit('event', ev);
    return ev;
  }

  _save(key, file, get) {
    clearTimeout(this._timers[key]);
    this._timers[key] = setTimeout(() => {
      const tmp = file + '.tmp';
      fs.writeFile(tmp, JSON.stringify(get(), null, 1), (err) => {
        if (!err) fs.rename(tmp, file, () => {});
      });
    }, 300);
  }
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return fallback; }
}
function readEvents(file, max) {
  try {
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n').slice(-max);
    return lines.map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean);
  } catch (_) { return []; }
}
function readOrCreateSecret(file) {
  try { return fs.readFileSync(file, 'utf8').trim(); } catch (_) {
    const s = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(file, s, { mode: 0o600 });
    return s;
  }
}
const clone = (o) => JSON.parse(JSON.stringify(o));
function deepMerge(target, src) {
  for (const [k, v] of Object.entries(src || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && target[k] && typeof target[k] === 'object' && !Array.isArray(target[k])) {
      deepMerge(target[k], v);
    } else if (v !== undefined) {
      target[k] = v;
    }
  }
  return target;
}

module.exports = { Store };
