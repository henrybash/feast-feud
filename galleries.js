'use strict';
/*
 * Host galleries: one per party, at /g/<link>, behind a passcode, in the party's theme.
 * Each gallery covers the booth photos taken in a time window (minus any you hide),
 * plus collages made in the admin panel (saved in PHOTO_DIR/collages).
 *
 * Saved in PHOTO_DIR/.booth/galleries.json.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Theme = require('./public/party-theme.js');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const GID_RE = /^[a-f0-9]{10}$/;
const CID_RE = /^c[a-f0-9]{12}$/;
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/;
const RESERVED = ['api', 'new', 'admin'];

// ---- minimal ZIP writer (stored, no compression: JPEGs are already compressed)
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function dosTime(d) {
  return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2), date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
}
async function streamZip(res, files) {
  const central = [];
  let offset = 0;
  const write = (b) => new Promise((r) => { if (!res.write(b)) res.once('drain', r); else r(); });
  for (const f of files) {
    const data = f.data || await fs.promises.readFile(f.path).catch(() => null);
    if (!data) continue;
    const name = Buffer.from(f.name, 'utf8');
    const crc = crc32(data);
    const { time, date } = dosTime(f.date || new Date());
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(0, 8);
    h.writeUInt16LE(time, 10); h.writeUInt16LE(date, 12); h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(name.length, 26); h.writeUInt16LE(0, 28);
    await write(h); await write(name); await write(data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(0, 10);
    c.writeUInt16LE(time, 12); c.writeUInt16LE(date, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(name.length, 28); c.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([c, name]));
    offset += 30 + name.length + data.length;
  }
  const cd = Buffer.concat(central);
  const e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(central.length, 8); e.writeUInt16LE(central.length, 10);
  e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(offset, 16);
  await write(cd); await write(e);
  res.end();
}

// easy-to-read passcodes: word + number, e.g. "petal-4821"
const WORDS = ['petal', 'party', 'sparkle', 'glitter', 'confetti', 'balloon', 'candle', 'cupcake', 'velvet', 'ribbon', 'starry', 'dance', 'bloom', 'golden', 'lilac', 'sunny', 'disco', 'pearl', 'cherry', 'maple'];
const newPass = () => `${WORDS[crypto.randomInt(WORDS.length)]}-${crypto.randomInt(1000, 10000)}`;
const slugify = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, '');

// Width/height from a JPEG's header (no image library needed).
function jpegSize(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(65536);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    let i = 2;
    while (i + 9 < n) {
      if (buf[i] !== 0xff) { i++; continue; }
      const m = buf[i + 1];
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7) || m === 0xff) { i++; continue; }
      const len = buf.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
      i += 2 + len;
    }
  } catch (_) { /* unreadable */ } finally { if (fd !== undefined) fs.closeSync(fd); }
  return null;
}

function mount(app, admin, ctx) {
  const { store, PHOTO_DIR, fileFor, ID_RE, readCookie, secureReq, clientIp, isAdmin } = ctx;
  const FILE = path.join(store.dir, 'galleries.json');
  const COLLAGE_DIR = path.join(PHOTO_DIR, 'collages');
  fs.mkdirSync(COLLAGE_DIR, { recursive: true });
  const collageFile = (cid) => path.join(COLLAGE_DIR, `${cid}.jpg`);

  // What a photo really is. A strip sheet is 1200x1800 with the same strip twice (shown as one
  // strip). A single can also be a 1200x1800 portrait sheet, so the size alone isn't enough:
  // the admin panel looks at each picture once (are the left and right halves the same?) and
  // saves the answer on the photo as p.sheet = 'double' | 'single'.
  const sizes = new Map();
  const sizeOf = (id) => { if (!sizes.has(id)) sizes.set(id, jpegSize(fileFor(id))); return sizes.get(id); };
  function shape(p) {
    const d = sizeOf(p.id);
    const w = d ? d.w : 0, h = d ? d.h : 0;
    let kind;
    if (p.sheet === 'double') kind = 'strip';
    else if (p.sheet === 'single') kind = w === 1800 && h === 1200 ? 'single' : 'photo';
    else if (w === 1800 && h === 1200) kind = 'single';
    else if (w === 1200 && h === 1800) kind = p.kind === 'single' ? 'photo' : 'strip';   // best guess until checked
    else kind = 'photo';
    // only a 1200x1800 picture the booth didn't label as a strip needs a look in the admin panel
    return { kind, w, h, checked: Boolean(p.sheet) || p.kind === 'strip' || !(w === 1200 && h === 1800) };
  }

  // results of the admin panel's look at each picture
  admin.post('/photo-sheets', (req, res) => {
    const r = (req.body || {}).results || {};
    let n = 0;
    for (const [id, v] of Object.entries(r)) {
      if (!ID_RE.test(id) || !['double', 'single'].includes(v)) continue;
      if (store.touchPhoto(id, (p) => { p.sheet = v; })) n++;
    }
    res.json({ ok: true, saved: n });
  });

  let list = [];
  try { list = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (_) { list = []; }
  if (!Array.isArray(list)) list = [];
  function save() {
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(list, null, 1));
    fs.renameSync(tmp, FILE);
  }
  const byId = (gid) => list.find((g) => g.id === gid);
  const bySlug = (slug) => list.find((g) => g.slug === slug);

  // photos that belong to a gallery
  function photosOf(g, { includeHidden = false } = {}) {
    const hidden = new Set(g.hidden || []);
    return store.listPhotos()
      .filter((p) => !p.discarded && ID_RE.test(p.id) && p.createdAt >= (g.from || 0) && p.createdAt <= (g.to || Infinity))
      .filter((p) => includeHidden || !hidden.has(p.id))
      .filter((p) => fs.existsSync(fileFor(p.id)))
      .sort((a, b) => a.createdAt - b.createdAt);
  }
  const publicCollages = (g) => (g.collages || []).filter((c) => c.inGallery !== false && fs.existsSync(collageFile(c.id)));

  function view(g) {
    const all = photosOf(g, { includeHidden: true });
    const hidden = new Set(g.hidden || []);
    return { ...g, photoCount: all.filter((p) => !hidden.has(p.id)).length, hiddenCount: all.filter((p) => hidden.has(p.id)).length };
  }

  // ============================================================ admin API
  admin.get('/galleries', (_req, res) => res.json(list.map(view)));

  admin.get('/galleries/day-window', (req, res) => {
    // photos grouped by day, to help pick the party's time window
    const days = {};
    for (const p of store.listPhotos()) {
      if (p.discarded) continue;
      const d = new Date(p.createdAt);
      const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const x = days[k] || (days[k] = { day: k, count: 0, first: p.createdAt, last: p.createdAt });
      x.count++; x.first = Math.min(x.first, p.createdAt); x.last = Math.max(x.last, p.createdAt);
    }
    res.json(Object.values(days).sort((a, b) => b.first - a.first));
  });

  function uniqueSlug(base, except) {
    let s = slugify(base) || 'party';
    if (RESERVED.includes(s)) s = `${s}-party`;
    let n = 2, out = s;
    while (list.some((g) => g.slug === out && g.id !== except)) out = `${s}-${n++}`;
    return out;
  }

  admin.post('/galleries', (req, res) => {
    const b = req.body || {};
    const title = String(b.title || '').trim().slice(0, 80) || 'Party photos';
    const g = {
      id: crypto.randomBytes(5).toString('hex'),
      slug: uniqueSlug(b.slug || title),
      title,
      subtitle: String(b.subtitle || '').trim().slice(0, 120),
      from: Number(b.from) || 0,
      to: Number(b.to) || Date.now(),
      password: newPass(),
      enabled: true,
      theme: Theme.sanitize(b.theme),
      hidden: [],
      collages: [],
      createdAt: Date.now(),
    };
    list.unshift(g);
    save();
    store.log('gallery_created', `Host gallery "${g.title}" created (/g/${g.slug})`);
    res.json(view(g));
  });

  admin.post('/galleries/:gid', (req, res) => {
    const g = byId(req.params.gid);
    if (!g) return res.status(404).json({ error: 'Gallery not found' });
    const b = req.body || {};
    if ('title' in b) g.title = String(b.title || '').trim().slice(0, 80) || 'Party photos';
    if ('subtitle' in b) g.subtitle = String(b.subtitle || '').trim().slice(0, 120);
    if ('slug' in b) {
      const s = slugify(b.slug);
      if (!SLUG_RE.test(s) || RESERVED.includes(s)) return res.status(400).json({ error: 'Use letters, numbers and dashes for the link' });
      if (list.some((x) => x.slug === s && x.id !== g.id)) return res.status(400).json({ error: 'Another gallery already uses that link' });
      g.slug = s;
    }
    if ('from' in b) g.from = Math.max(0, Number(b.from) || 0);
    if ('to' in b) g.to = Math.max(0, Number(b.to) || Date.now());
    if ('password' in b) {
      const p = String(b.password || '').trim();
      if (p.length < 4 || p.length > 60) return res.status(400).json({ error: 'The passcode needs 4 to 60 characters' });
      g.password = p;
    }
    if (b.newPassword) g.password = newPass();
    if ('enabled' in b) g.enabled = Boolean(b.enabled);
    if ('theme' in b) g.theme = Theme.sanitize(b.theme);
    if (Array.isArray(b.hidden)) g.hidden = b.hidden.filter((id) => ID_RE.test(id)).slice(0, 5000);
    if (b.hide && ID_RE.test(b.hide.id)) {
      const h = new Set(g.hidden || []);
      if (b.hide.hidden) h.add(b.hide.id); else h.delete(b.hide.id);
      g.hidden = [...h];
    }
    g.updatedAt = Date.now();
    save();
    res.json(view(g));
  });

  admin.delete('/galleries/:gid', (req, res) => {
    const g = byId(req.params.gid);
    if (!g) return res.status(404).json({ error: 'Gallery not found' });
    for (const c of g.collages || []) fs.promises.unlink(collageFile(c.id)).catch(() => {});
    list = list.filter((x) => x !== g);
    save();
    store.log('gallery_deleted', `Host gallery "${g.title}" deleted (booth photos are kept)`);
    res.json({ ok: true });
  });

  // photos in the window (hidden ones included, flagged)
  admin.get('/galleries/:gid/photos', (req, res) => {
    const g = byId(req.params.gid);
    if (!g) return res.status(404).json({ error: 'Gallery not found' });
    const hidden = new Set(g.hidden || []);
    res.json(photosOf(g, { includeHidden: true }).map((p) => ({ id: p.id, ...shape(p), createdAt: p.createdAt, hidden: hidden.has(p.id), src: `/api/admin/photos/${p.id}/image` })));
  });

  // ---- collages
  function decodeJpeg(image) {
    const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(image || '');
    if (!m) return null;
    const buf = Buffer.from(m[1], 'base64');
    return buf.length > 1000 && buf[0] === 0xff && buf[1] === 0xd8 ? buf : null;
  }
  admin.post('/galleries/:gid/collages', async (req, res, next) => {
    try {
      const g = byId(req.params.gid);
      if (!g) return res.status(404).json({ error: 'Gallery not found' });
      const b = req.body || {};
      const buf = decodeJpeg(b.image);
      if (!buf) return res.status(400).json({ error: 'Expected a JPEG image' });
      g.collages = g.collages || [];
      let c = b.id && CID_RE.test(b.id) ? g.collages.find((x) => x.id === b.id) : null;
      if (!c) {
        c = { id: 'c' + crypto.randomBytes(6).toString('hex'), createdAt: Date.now(), inGallery: true };
        g.collages.push(c);
      }
      await fs.promises.writeFile(collageFile(c.id), buf);
      Object.assign(c, {
        name: String(b.name || '').trim().slice(0, 80) || 'Collage',
        w: Number(b.w) || 0, h: Number(b.h) || 0,
        config: b.config && typeof b.config === 'object' ? b.config : {},
        updatedAt: Date.now(), size: buf.length,
      });
      save();
      store.log('collage_saved', `Collage "${c.name}" saved for ${g.title} (${(buf.length / 1048576).toFixed(1)} MB)`);
      res.json(view(g));
    } catch (e) { next(e); }
  });
  admin.post('/galleries/:gid/collages/:cid', (req, res) => {
    const g = byId(req.params.gid);
    const c = g && (g.collages || []).find((x) => x.id === req.params.cid);
    if (!c) return res.status(404).json({ error: 'Collage not found' });
    const b = req.body || {};
    if ('inGallery' in b) c.inGallery = Boolean(b.inGallery);
    if ('name' in b) c.name = String(b.name || '').trim().slice(0, 80) || 'Collage';
    if (b.move === 'up' || b.move === 'down') {
      const i = g.collages.indexOf(c), j = i + (b.move === 'up' ? -1 : 1);
      if (j >= 0 && j < g.collages.length) [g.collages[i], g.collages[j]] = [g.collages[j], g.collages[i]];
    }
    save();
    res.json(view(g));
  });
  admin.delete('/galleries/:gid/collages/:cid', (req, res) => {
    const g = byId(req.params.gid);
    const c = g && (g.collages || []).find((x) => x.id === req.params.cid);
    if (!c) return res.status(404).json({ error: 'Collage not found' });
    g.collages = g.collages.filter((x) => x !== c);
    fs.promises.unlink(collageFile(c.id)).catch(() => {});
    save();
    res.json(view(g));
  });
  admin.get('/galleries/:gid/collages/:file', (req, res) => {
    const g = byId(req.params.gid);
    const cid = String(req.params.file).replace(/\.jpg$/, '');
    if (!g || !CID_RE.test(cid) || !(g.collages || []).some((x) => x.id === cid) || !fs.existsSync(collageFile(cid))) return res.status(404).end();
    res.set('Cache-Control', 'no-cache');
    if (req.query.dl) res.attachment(`${g.slug}-collage.jpg`);
    res.sendFile(collageFile(cid));
  });

  // ============================================================ public gallery
  const cookieName = (g) => `pb_g_${g.id}`;
  const key = (g) => crypto.createHmac('sha256', store.secret).update(`gallery:${g.id}:${g.password}`).digest();
  const sign = (g, body) => crypto.createHmac('sha256', key(g)).update(body).digest('base64url');
  function authed(req, g) {
    if (isAdmin(req)) return true;          // you can always look at your own galleries
    if (!g.enabled) return false;
    const [body, sig] = String(readCookie(req, cookieName(g))).split('.');
    if (!body || !sig) return false;
    const want = sign(g, body);
    if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return false;
    try { return JSON.parse(Buffer.from(body, 'base64url').toString()).exp > Date.now(); } catch (_) { return false; }
  }
  const tries = new Map();

  const titleHtml = (t) => {
    const w = String(t).split(/\s+/);
    return w.length > 1 ? `${esc(w.slice(0, -1).join(' '))} <em>${esc(w[w.length - 1])}</em>` : `<em>${esc(t)}</em>`;
  };
  const decoIcon = (t) => {
    const shape = Theme.decoShape(t.deco) || 'heart';
    return `<svg class="deco-ic" viewBox="-1.1 -1.1 2.2 2.2" aria-hidden="true"><path d="${Theme.PATHS[shape === 'confetti' ? 'sparkle' : shape]}"/></svg>`;
  };
  function shell(g, title, body, script) {
    const t = Theme.sanitize(g.theme);
    const fonts = Theme.googleUrl([t.titleFont, t.bodyFont]);
    return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${esc(title)}</title>
${fonts ? `<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="${esc(fonts)}">` : ''}
<style>${Theme.css(t)}</style>
<link rel="stylesheet" href="/host-gallery.css">
</head><body>${body}${script ? `<script src="/host-gallery.js"></script>` : ''}</body></html>`;
  }
  const notFound = (res) => res.status(404).type('html').send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Not found</title><body style="font-family:system-ui;display:grid;place-items:center;min-height:90vh;color:#1b2a4a"><p>This gallery isn't available.</p></body>`);

  function gal(req, res, next) {
    const g = bySlug(String(req.params.slug || '').toLowerCase());
    if (!g || (!g.enabled && !isAdmin(req))) return notFound(res);
    req.gallery = g;
    next();
  }
  const guard = (req, res, next) => (authed(req, req.gallery) ? next() : res.status(401).json({ error: 'Enter the passcode' }));

  app.get('/g/:slug', gal, (req, res) => {
    const g = req.gallery;
    if (!req.originalUrl.split('?')[0].endsWith('/')) return res.redirect(301, `/g/${g.slug}/`);
    res.set('Cache-Control', 'no-store');
    const t = Theme.sanitize(g.theme);
    const sub = g.subtitle ? `<p class="date">${esc(g.subtitle)}</p>` : '';
    if (!authed(req, g)) {
      return res.type('html').send(shell(g, g.title, `
<main class="home">
  <form class="home-card" id="login">
    ${decoIcon(t)}
    <h1>${titleHtml(g.title)}</h1>
    ${sub}
    <p class="lead">Enter the passcode to see the photos.</p>
    <input id="pw" type="text" autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="Passcode" required autofocus>
    <button class="btn" type="submit">Open the gallery</button>
    <p class="err" id="err" role="alert"></p>
  </form>
</main>`, true));
    }
    res.type('html').send(shell(g, g.title, `
${!g.enabled ? '<div class="preview-note">Preview: this gallery is turned off, so only you can see it.</div>' : ''}
<header class="g-head">
  <div class="g-title">${decoIcon(t)}<h1>${titleHtml(g.title)}</h1>${sub}</div>
  <div class="g-actions">
    <span class="count" id="count"></span>
    <a class="btn" id="zip" href="download.zip">Download all</a>
  </div>
</header>
<section class="featured hidden" id="featured" aria-label="Collages"></section>
<nav class="g-filter hidden" id="filter" aria-label="Show">
  <button data-k="all" class="on">All</button><button data-k="strip">Strips</button><button data-k="single">Singles</button>
</nav>
<main class="g-grid" id="grid" aria-live="polite"><p class="empty">Loading photos…</p></main>
<div class="lightbox hidden" id="lb" role="dialog" aria-modal="true" aria-label="Photo">
  <button class="lb-close" id="lb-close" aria-label="Close">✕</button>
  <button class="lb-nav prev" id="lb-prev" aria-label="Previous">‹</button>
  <figure><div class="lb-box" id="lb-box"><img id="lb-img" alt=""></div><figcaption><span id="lb-cap"></span>
    <span class="lb-btns"><button class="btn small" id="lb-save">Save photo</button><a class="btn small ghost" id="lb-full" download>Print file</a></span></figcaption></figure>
  <button class="lb-nav next" id="lb-next" aria-label="Next">›</button>
</div>`, true));
  });

  app.post('/g/:slug/login', gal, (req, res) => {
    const g = req.gallery;
    const ip = clientIp(req);
    const now = Date.now();
    const t = (tries.get(ip) || []).filter((x) => now - x < 900000);
    if (t.length >= 10) return res.status(429).json({ error: 'Too many tries. Wait a few minutes.' });
    const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, '');
    const a = crypto.createHash('sha256').update(norm((req.body || {}).password)).digest();
    const b = crypto.createHash('sha256').update(norm(g.password)).digest();
    if (!crypto.timingSafeEqual(a, b)) {
      t.push(now); tries.set(ip, t);
      return res.status(401).json({ error: "That passcode isn't right" });
    }
    tries.delete(ip);
    const body = Buffer.from(JSON.stringify({ exp: now + 60 * 864e5 })).toString('base64url');
    res.set('Set-Cookie', `${cookieName(g)}=${body}.${sign(g, body)}; Path=/g/${g.slug}/; HttpOnly; SameSite=Lax; Max-Age=${60 * 86400}${secureReq(req) ? '; Secure' : ''}`);
    store.log('gallery_login', `Someone opened the "${g.title}" gallery (${ip})`);
    res.json({ ok: true });
  });

  app.get('/g/:slug/api/photos', gal, guard, (req, res) => {
    const g = req.gallery;
    res.set('Cache-Control', 'no-store').json({
      title: g.title,
      collages: publicCollages(g).map((c) => ({ id: c.id, name: c.name, w: c.w, h: c.h, src: `collage/${c.id}.jpg?v=${c.updatedAt || 0}` })),
      photos: photosOf(g).map((p) => ({ id: p.id, ...shape(p), createdAt: p.createdAt, src: `photo/${p.id}.jpg` })),
    });
  });

  app.get('/g/:slug/photo/:file', gal, guard, (req, res) => {
    const id = String(req.params.file).replace(/\.jpg$/, '');
    if (!ID_RE.test(id) || !photosOf(req.gallery).some((p) => p.id === id)) return res.status(404).send('Not found');
    res.set('Cache-Control', 'private, max-age=604800');
    if (req.query.dl) res.attachment(`photo-${id}.jpg`);
    res.sendFile(fileFor(id));
  });

  app.get('/g/:slug/collage/:file', gal, guard, (req, res) => {
    const cid = String(req.params.file).replace(/\.jpg$/, '');
    if (!CID_RE.test(cid) || !publicCollages(req.gallery).some((c) => c.id === cid)) return res.status(404).send('Not found');
    res.set('Cache-Control', 'private, max-age=3600');
    if (req.query.dl) res.attachment(`${req.gallery.slug}-collage.jpg`);
    res.sendFile(collageFile(cid));
  });

  app.get('/g/:slug/download.zip', gal, guard, async (req, res) => {
    const g = req.gallery;
    const photos = photosOf(g);
    const collages = publicCollages(g);
    store.log('gallery_zip', `"${g.title}" gallery: all ${photos.length} photos downloaded (${clientIp(req)})`);
    res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${g.slug}-photos.zip"`, 'Cache-Control': 'no-store' });
    await streamZip(res, [
      ...collages.map((c, i) => ({ path: collageFile(c.id), name: `collage${collages.length > 1 ? `-${i + 1}` : ''}.jpg`, date: new Date(c.updatedAt || c.createdAt) })),
      ...photos.map((p, i) => ({ path: fileFor(p.id), name: `${String(i + 1).padStart(3, '0')}-${shape(p).kind}-${p.id}.jpg`, date: new Date(p.createdAt) })),
    ]);
  });

  return { list: () => list };
}

module.exports = { mount, slugify, streamZip };
