'use strict';
// Photo booth backend: admin panel (/remote-admin), print queue + Windows print agent,
// booth pairing, staff PIN, paper counter, messages, email and host galleries.
// Carried over from the original photo booth (v2.5.4) and mounted into the reunion server.
// The booth screen itself lives at /booth/.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const QRCode = require('qrcode');

const mail = require('./mail');
const { Store } = require('./store');
const { env } = mail;
const VERSION = require('./package.json').version;
const bool = (v, d) => (v === '' || v === undefined ? d : /^(1|true|yes|on)$/i.test(v));

module.exports = function mountBooth(app, opts) {
const PHOTO_DIR = path.resolve(opts.photoDir);
const DISCARD_DIR = path.join(PHOTO_DIR, 'discarded');
const PUBLIC_URL = env('PUBLIC_URL').replace(/\/+$/, '');
const ADMIN_PASSWORD = env('ADMIN_PASSWORD');
const STAFF_PIN = env('STAFF_PIN', '');
const BOOTH_KEY = env('BOOTH_KEY');
const STARTED = Date.now();
const PUBLIC = path.join(__dirname, 'public');
// Background photos uploaded in the admin panel (virtual backgrounds)
const BG_DIR = path.join(path.dirname(PHOTO_DIR), 'backgrounds');
const BUILTIN_SCENES = ['woods', 'patch', 'table', 'golden', 'thanks'];

for (const d of [PHOTO_DIR, DISCARD_DIR, BG_DIR]) fs.mkdirSync(d, { recursive: true });

// ============================================================ settings & store
// .env gives the starting values; anything changed in the admin panel is saved in
// PHOTO_DIR/.booth/settings.json and wins from then on.
const store = new Store(path.join(PHOTO_DIR, '.booth'), {
  features: {
    print: bool(env('FEATURE_PRINT'), true),
    email: bool(env('FEATURE_EMAIL'), true),
    qr: bool(env('FEATURE_QR'), true),
    single: true,
    strip: true,
  },
  timers: [3, 5, 10],
  maxPrintsPerPhoto: parseInt(env('MAX_PRINTS_PER_PHOTO', '2'), 10),
  holdPrints: bool(env('HOLD_PRINTS'), false),   // prints wait until staff/admin presses Print
  locked: false,                                  // booth shows "The booth is closed."
  // Paper counter: set when paper is loaded, goes down by one per printed sheet.
  // remaining = null means "not tracked".
  paper: {
    remaining: env('PAPER_SHEETS') ? parseInt(env('PAPER_SHEETS'), 10) : null,
    total: env('PAPER_SHEETS') ? parseInt(env('PAPER_SHEETS'), 10) : null,
    warnAt: parseInt(env('PAPER_WARN_AT', '10'), 10),
    // What the booth does when it's out of paper:
    //   nothing     = keep going
    //   hide        = hide the Print button (QR / email still work)
    //   maintenance = lock the booth: "Maintenance needed - please ask a staff member"
    onEmpty: ['nothing', 'hide', 'maintenance'].includes(env('PAPER_EMPTY_ACTION')) ? env('PAPER_EMPTY_ACTION') : 'hide',
  },
  // Print footer (see public/booth/layout.js)
  design: {
    footerTitle: env('FOOTER_TITLE', 'Family Reunion'),
    footerSub: env('FOOTER_SUB', 'Thanksgiving 2026'),
    footerStyle: 'script',      // script | classic | caps
    frameColor: 'brown',        // brown | cranberry | pumpkin | gold
    leaves: true,
  },
  // Virtual backgrounds: the booth finds the people and puts a scene behind them.
  backgrounds: {
    enabled: false,
    guestChoice: true,        // guests pick on the booth screen
    allowNone: true,          // ...including "no background"
    scenes: BUILTIN_SCENES.slice(),   // built-in scenes offered (in this order)
    default: 'woods',         // what's selected when a new guest walks up
    custom: [],               // [{ file, name }] uploaded photos, offered too
  },
  mirror: bool(env('MIRROR'), true),
  idleSeconds: parseInt(env('IDLE_SECONDS', '90'), 10),
  smtp: {},
  messages: [],
});
const S = () => store.settings;

// Index photos that exist on disk but have no history yet (e.g. from older versions).
for (const f of fs.readdirSync(PHOTO_DIR)) {
  const id = f.replace(/\.jpg$/, '');
  if (f.endsWith('.jpg') && !store.photo(id)) {
    store.upsertPhoto(id, { kind: 'unknown', createdAt: fs.statSync(path.join(PHOTO_DIR, f)).mtimeMs });
  }
}

// ============================================================ email
let MAIL = null;
const emailHealth = { ok: null, message: 'Not checked yet', at: null };

function reloadMail(reason) {
  MAIL = mail.load(S().smtp);
  MAIL.warnings.forEach((w) => console.warn(`[mail] note: ${w}`));
  if (!MAIL.transporter) {
    Object.assign(emailHealth, { ok: null, message: 'SMTP is not set up', at: Date.now() });
    console.log('[mail] SMTP not configured - email button will be hidden');
    return;
  }
  console.log(`[mail] using ${MAIL.summary}, from ${MAIL.from}${reason ? ` (${reason})` : ''}`);
  checkMail();
}

async function checkMail() {
  if (!MAIL || !MAIL.transporter) return { ok: false, message: 'SMTP is not set up' };
  try {
    await MAIL.transporter.verify();
    const was = emailHealth.ok;
    Object.assign(emailHealth, { ok: true, message: 'Connected and logged in', at: Date.now() });
    if (was !== true) store.log('email_ready', `SMTP login OK (${MAIL.summary})`);
  } catch (e) {
    const msg = mail.explain(e, MAIL.host);
    const was = emailHealth.ok;
    Object.assign(emailHealth, { ok: false, message: msg, at: Date.now() });
    if (was !== false) store.log('email_check_failed', msg, { raw: e.message }, 'error');
  }
  return { ...emailHealth };
}
reloadMail();
setInterval(() => { if (MAIL && MAIL.transporter) checkMail(); }, 10 * 60 * 1000);

const emailAvailable = () => Boolean(S().features.email && MAIL && MAIL.enabled);

async function sendPhotoEmail(id, to, source, base) {
  if (!MAIL || !MAIL.enabled) throw Object.assign(new Error('Email is not set up'), { status: 503 });
  const entry = { to, at: Date.now(), ok: false, source };
  try {
    await MAIL.transporter.sendMail({
      from: MAIL.from,
      to,
      subject: MAIL.subject,
      text: `${MAIL.text}\n\nView or download: ${base}/p/${id}\n`,
      attachments: [{ filename: `thanksgiving-${id}.jpg`, path: fileFor(id), contentType: 'image/jpeg' }],
    });
    entry.ok = true;
    store.touchPhoto(id, (p) => p.emails.push(entry));
    store.log('email_sent', `Emailed ${id} to ${to}`, { photoId: id, to, source });
    if (emailHealth.ok !== true) Object.assign(emailHealth, { ok: true, message: 'Sending works', at: Date.now() });
  } catch (e) {
    entry.error = mail.explain(e, MAIL.host);
    store.touchPhoto(id, (p) => p.emails.push(entry));
    store.log('email_failed', `Email to ${to} failed: ${entry.error}`, { photoId: id, to, source, raw: e.message }, 'error');
    Object.assign(emailHealth, { ok: false, message: entry.error, at: Date.now() });
    throw Object.assign(new Error(entry.error), { status: 502 });
  }
}

// ============================================================ live status (kiosk + print agent)
const ONLINE_MS = 25000;
const kiosk = { lastSeen: 0, online: false, status: {} };
const agent = { lastSeen: 0, online: false, host: '', version: '', printers: [], printer: null };
const jobs = new Map();      // jobId -> job
const queue = [];            // job ids waiting

setInterval(() => {
  const now = Date.now();
  const k = now - kiosk.lastSeen < ONLINE_MS;
  if (k !== kiosk.online) {
    kiosk.online = k;
    store.log(k ? 'kiosk_online' : 'kiosk_offline', k ? 'Booth screen connected' : 'Booth screen stopped responding', {}, k ? 'info' : 'warn');
  }
  const a = now - agent.lastSeen < ONLINE_MS;
  if (a !== agent.online) {
    agent.online = a;
    store.log(a ? 'agent_online' : 'agent_offline', a ? `Print agent connected (${agent.host})` : 'Print agent stopped responding', {}, a ? 'info' : 'warn');
  }
  // Jobs stuck "printing" for 3 minutes are marked failed.
  for (const j of jobs.values()) {
    if (j.status === 'printing' && now - j.updatedAt > 180000) setJob(j, 'failed', 'Timed out waiting for the printer');
  }
  checkOutOfPaper();
  broadcastAdmin('status', statusSnapshot());
}, 5000);

function agentReady() { return agent.online && Date.now() - agent.lastSeen < ONLINE_MS; }

function newJob(photoId, source, hold = false) {
  const status = hold ? 'held' : 'queued';
  const job = { id: crypto.randomBytes(5).toString('hex'), photoId, source, status, createdAt: Date.now(), updatedAt: Date.now(), error: null };
  jobs.set(job.id, job);
  if (!hold) queue.push(job.id);
  store.touchPhoto(photoId, (p) => p.prints.push({ jobId: job.id, at: job.createdAt, status, mode: 'agent', source }));
  if (hold) store.log('print_held', `Print of ${photoId} is waiting for staff approval`, { photoId, jobId: job.id, source });
  else store.log('print_queued', `Print queued for ${photoId}${agentReady() ? '' : ' (print agent offline - will print when it reconnects)'}`, { photoId, jobId: job.id, source }, agentReady() ? 'info' : 'warn');
  return job;
}

function releaseJob(job, by) {
  if (job.status !== 'held') return false;
  job.status = 'queued';
  job.updatedAt = Date.now();
  queue.push(job.id);
  store.touchPhoto(job.photoId, (p) => {
    const rec = p.prints.find((r) => r.jobId === job.id);
    if (rec) rec.status = 'queued';
  });
  store.log('print_released', `Print of ${job.photoId} approved by ${by}`, { photoId: job.photoId, jobId: job.id });
  return true;
}

function setJob(job, status, error) {
  job.status = status;
  job.error = error || null;
  job.updatedAt = Date.now();
  const i = queue.indexOf(job.id);
  if (i >= 0 && status !== 'queued') queue.splice(i, 1);
  store.touchPhoto(job.photoId, (p) => {
    const rec = p.prints.find((r) => r.jobId === job.id);
    if (rec) Object.assign(rec, { status, error: job.error, updatedAt: job.updatedAt });
  });
  if (status === 'done') { store.log('print_done', `Printed ${job.photoId}`, { photoId: job.photoId, jobId: job.id }); usePaper(); }
  if (status === 'failed') store.log('print_failed', `Print of ${job.photoId} failed: ${error}`, { photoId: job.photoId, jobId: job.id }, 'error');
  if (status === 'cancelled') store.log('print_cancelled', `Print of ${job.photoId} cancelled`, { photoId: job.photoId, jobId: job.id }, 'warn');
}

let lastOop = '';
function checkOutOfPaper() {
  const o = outOfPaperState();
  const key = `${o.reason}|${o.hidePrint}|${o.maintenance}`;
  if (key === lastOop) return;
  const was = lastOop;
  lastOop = key;
  if (o.reason) {
    const what = o.maintenance ? 'booth locked: "Maintenance needed"' : o.hidePrint ? 'Print button hidden' : 'no action set';
    store.log('out_of_paper', `${o.reason} - ${what}`, {}, 'error');
  } else if (was && was.split('|')[0]) {
    store.log('paper_ok', 'Paper is back - printing is available again');
  }
  broadcastKiosk('config', kioskConfig());
}

// One sheet per print (a strip sheet and a single both use one 4x6 sheet).
function usePaper() {
  const pp = S().paper || {};
  if (pp.remaining === null || pp.remaining === undefined) return;
  const left = Math.max(0, pp.remaining - 1);
  store.updateSettings({ paper: { remaining: left } });
  if (left === 0) store.log('paper_out', 'Paper counter is at 0: the printer is probably out of paper. Reload it and set the new count.', {}, 'error');
  else if (left === pp.warnAt) store.log('paper_low', `Paper is running low: ${left} sheets left`, {}, 'warn');
}

function printCount(photoId) {
  const p = store.photo(photoId);
  return p ? p.prints.filter((r) => !['failed', 'cancelled'].includes(r.status)).length : 0;
}

function activeMessages() {
  const now = Date.now();
  return (S().messages || []).filter((m) => !m.expiresAt || m.expiresAt > now);
}

// Out of paper? Either the paper counter reached 0, or the printer reports it.
function paperOut() {
  const pp = S().paper || {};
  if (pp.remaining === 0) return 'Out of paper (paper counter is at 0)';
  const pr = agent.online && agent.printer;
  if (pr && /out of paper|paperout|paper out|no paper/i.test(`${pr.status} ${pr.detail}`)) return `Out of paper (printer reports: ${pr.detail || pr.status})`;
  return '';
}
// The booth's current state when it's out of paper, given the chosen action.
function outOfPaperState() {
  const reason = paperOut();
  const action = (S().paper || {}).onEmpty || 'hide';
  return {
    reason,
    hidePrint: Boolean(reason) && action === 'hide',
    maintenance: Boolean(reason) && action === 'maintenance',
  };
}
const printAvailable = () => S().features.print && !outOfPaperState().reason;

function kioskConfig() {
  const s = S();
  return {
    version: VERSION,
    features: {
      print: printAvailable(),
      email: emailAvailable(),
      qr: s.features.qr,
      single: s.features.single,
      strip: s.features.strip,
    },
    timers: s.timers,
    design: s.design,
    backgrounds: s.backgrounds,
    mirror: s.mirror,
    idleSeconds: s.idleSeconds,
    messages: activeMessages(),
    staffPinLength: STAFF_PIN.length,
    locked: Boolean(s.locked),
    maintenance: outOfPaperState().maintenance ? { reason: outOfPaperState().reason } : null,
  };
}

function statusSnapshot() {
  const photos = store.listPhotos();
  const live = photos.filter((p) => !p.discarded);
  const sum = (f) => photos.reduce((a, p) => a + f(p), 0);
  const recentErrors = store.events.filter((e) => e.level === 'error').slice(-25).reverse();
  return {
    version: VERSION,
    startedAt: STARTED,
    now: Date.now(),
    kiosk: { online: kiosk.online, lastSeen: kiosk.lastSeen, ...kiosk.status },
    agent: {
      online: agent.online, lastSeen: agent.lastSeen, host: agent.host, version: agent.version,
      printers: agent.printers, printer: agent.printer,
    },
    email: {
      enabled: S().features.email, configured: Boolean(MAIL && MAIL.enabled), available: emailAvailable(),
      summary: MAIL && MAIL.enabled ? MAIL.summary : '', from: MAIL ? MAIL.from : '', health: { ...emailHealth },
    },
    features: S().features,
    queue: [...jobs.values()].filter((j) => ['held', 'queued', 'printing'].includes(j.status)).sort((a, b) => a.createdAt - b.createdAt),
    holdPrints: S().holdPrints,
    locked: Boolean(S().locked),
    paper: S().paper,
    outOfPaper: outOfPaperState(),
    snapshot: { at: snapshot.at, error: snapshot.error },
    recentJobs: [...jobs.values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, 15),
    counts: {
      photos: live.length,
      strips: live.filter((p) => p.kind === 'strip').length,
      singles: live.filter((p) => p.kind === 'single').length,
      discarded: photos.length - live.length,
      emailsSent: sum((p) => p.emails.filter((e) => e.ok).length),
      emailsFailed: sum((p) => p.emails.filter((e) => !e.ok).length),
      prints: sum((p) => p.prints.filter((r) => ['done', 'sent'].includes(r.status)).length),
      printsFailed: sum((p) => p.prints.filter((r) => r.status === 'failed').length),
      qrShown: sum((p) => p.qrShown || 0),
      views: sum((p) => p.views || 0),
      downloads: sum((p) => p.downloads || 0),
    },
    messages: activeMessages(),
    recentErrors,
    publicUrl: PUBLIC_URL,
  };
}

// ============================================================ live streams (Server-Sent Events)
const adminClients = new Set();
const kioskClients = new Set();

function sse(req, res, set) {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.write('retry: 3000\n\n');
  set.add(res);
  const ping = setInterval(() => res.write(': ping\n\n'), 15000);
  req.on('close', () => { clearInterval(ping); set.delete(res); });
}
function send(set, type, data) {
  const msg = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of set) res.write(msg);
}
const broadcastAdmin = (t, d) => send(adminClients, t, d);
const broadcastKiosk = (t, d) => send(kioskClients, t, d);

store.on('event', (ev) => broadcastAdmin('activity', ev));
store.on('photo', (p) => broadcastAdmin('photo', p));
store.on('settings', () => { broadcastKiosk('config', kioskConfig()); setImmediate(checkOutOfPaper); });

// Timed messages: tell the booth screen when one expires.
setInterval(() => {
  const now = Date.now();
  const all = S().messages || [];
  const keep = all.filter((m) => !m.expiresAt || m.expiresAt > now - 60000);
  if (keep.length !== all.length) store.replaceSetting('messages', keep);
}, 30000);

// ============================================================ helpers
const ID_RE = /^[0-9]{8}-[0-9]{6}-[a-f0-9]{6,12}$/;
const fileFor = (id) => path.join(PHOTO_DIR, `${id}.jpg`);
const discardedFile = (id) => path.join(DISCARD_DIR, `${id}.jpg`);
const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s) && s.length <= 254;
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const baseUrl = (req) => opts.baseUrl(req);
function newId() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${crypto.randomBytes(6).toString('hex')}`;
}
const qrFor = (url) => QRCode.toDataURL(url, { margin: 1, width: 480, color: { dark: '#3b2314', light: '#fffaf0' } });

// Requests that came through the internet (Cloudflare Tunnel or any proxy) vs. the booth itself.
function isRemote(req) {
  if (req.get('cf-connecting-ip') || req.get('cf-ray') || req.get('x-forwarded-for')) return true;
  const ip = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  return !(ip === '::1' || /^127\./.test(ip) || /^10\./.test(ip) || /^192\.168\./.test(ip) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(ip) || /^f[cd][0-9a-f]{2}:/i.test(ip) || /^fe80:/i.test(ip));
}
// The booth screen and print agent may sit on the same network as the server, or reach it
// through the Cloudflare tunnel. Over the internet they must prove they are the booth:
// the browser with a pairing cookie (from /pair-booth), the print agent with the X-Booth-Key header.
const safeEq = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const BOOTH_COOKIE = 'pb_booth';
const boothKeyHmac = () => crypto.createHmac('sha256', store.secret).update(`booth:${BOOTH_KEY}`).digest();
function makeBoothToken() {
  const body = Buffer.from(JSON.stringify({ exp: Date.now() + 365 * 864e5 })).toString('base64url');
  return `${body}.${crypto.createHmac('sha256', boothKeyHmac()).update(body).digest('base64url')}`;
}
function isPairedBooth(req) {
  if (!BOOTH_KEY) return false;
  if (safeEq(req.get('x-booth-key') || '', BOOTH_KEY)) return true;
  const t = readCookie(req, BOOTH_COOKIE);
  const [body, sig] = String(t).split('.');
  if (!body || !sig) return false;
  if (!safeEq(sig, crypto.createHmac('sha256', boothKeyHmac()).update(body).digest('base64url'))) return false;
  try { return JSON.parse(Buffer.from(body, 'base64url').toString()).exp > Date.now(); } catch (_) { return false; }
}
const isBooth = (req) => !isRemote(req) || isPairedBooth(req);
const localOnly = (req, res, next) => (isBooth(req) ? next() : res.status(403).json({ error: 'This computer is not paired as the booth. Open /pair-booth on it first.' }));

// ============================================================ admin auth
const COOKIE = 'pb_admin';
const sessionKey = () => crypto.createHmac('sha256', store.secret).update(`admin:${ADMIN_PASSWORD}`).digest();
function makeToken(ttl = 7 * 864e5) {
  const body = Buffer.from(JSON.stringify({ exp: Date.now() + ttl, n: crypto.randomBytes(6).toString('hex') })).toString('base64url');
  const sig = crypto.createHmac('sha256', sessionKey()).update(body).digest('base64url');
  return `${body}.${sig}`;
}
function validToken(t) {
  if (!t) return false;
  const [body, sig] = String(t).split('.');
  if (!body || !sig) return false;
  const want = crypto.createHmac('sha256', sessionKey()).update(body).digest('base64url');
  if (want.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return false;
  try { return JSON.parse(Buffer.from(body, 'base64url').toString()).exp > Date.now(); } catch (_) { return false; }
}
function readCookie(req, name) {
  const m = (req.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith(name + '='));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : '';
}
const secureReq = (req) => req.secure || req.get('x-forwarded-proto') === 'https' || Boolean(req.get('cf-visitor') && /https/.test(req.get('cf-visitor')));
function requireAdmin(req, res, next) {
  if (!validToken(readCookie(req, COOKIE))) {
    if (!ADMIN_PASSWORD && !isBooth(req)) return res.status(503).json({ error: 'Set ADMIN_PASSWORD in .env to use the admin panel remotely' });
    return res.status(401).json({ error: 'Please sign in' });
  }
  next();
}
const attempts = new Map(); // ip -> { n, until }
const clientIp = (req) => req.get('cf-connecting-ip') || req.socket.remoteAddress || '?';

// ============================================================ app
const noCache = { etag: true, lastModified: true, index: false, setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') };

// The booth screen itself only makes sense on the booth computer (here, or paired over the tunnel).
app.get('/booth', (req, res, next) => (req.originalUrl.split('?')[0] === '/booth' ? res.redirect('/booth/') : next()));
app.get(['/booth/', '/booth/index.html'], (req, res) => {
  if (!isBooth(req)) return res.redirect('/pair-booth');
  res.set('Cache-Control', 'no-cache').sendFile(path.join(PUBLIC, 'booth', 'index.html'));
});
// Old booth settings page: settings live in the admin panel now.
app.get('/booth/settings', (_req, res) => res.redirect('/remote-admin'));
// Pair a computer as the booth (one time). Needs BOOTH_KEY from .env.
app.get('/pair-booth', (req, res) => {
  res.send(page('Set up this booth', `
    <p class="msg">Enter the booth key from the server's <b>.env</b> file (BOOTH_KEY). This computer will then run the photo booth.</p>
    <form id="f" style="display:flex;flex-direction:column;gap:12px;width:min(340px,100%)">
      <input id="k" type="password" placeholder="Booth key" required style="padding:12px 14px;border-radius:12px;border:2px solid #f3c9a4;font:inherit;text-align:center">
      <button class="btn" type="submit" style="border:0;font:inherit;cursor:pointer">Pair this computer</button>
      <p id="m" class="msg" style="color:#a3324f"></p>
    </form>
    <p class="hint"><a href="/remote-admin" style="color:inherit">Looking for the admin panel?</a></p>
    <script>
      document.getElementById('f').addEventListener('submit', async (e) => {
        e.preventDefault();
        const r = await fetch('/api/booth/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: document.getElementById('k').value }) });
        const j = await r.json().catch(() => ({}));
        if (r.ok) location.href = '/booth/'; else document.getElementById('m').textContent = j.error || 'Could not pair';
      });
      // Start-Booth.bat opens /pair-booth#k=<key>: pair straight away.
      const k = new URLSearchParams(location.hash.slice(1)).get('k');
      if (k) { history.replaceState(null, '', location.pathname); document.getElementById('k').value = k; document.getElementById('f').requestSubmit(); }
    </script>`));
});
const pairAttempts = new Map();
app.post('/api/booth/pair', (req, res) => {
  if (!BOOTH_KEY) return res.status(503).json({ error: 'Set BOOTH_KEY in the server .env file (then restart) to pair a booth over the internet.' });
  const ip = clientIp(req);
  const a = pairAttempts.get(ip) || { n: 0, until: 0 };
  if (a.until > Date.now()) return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
  if (!safeEq(String((req.body || {}).key || ''), BOOTH_KEY)) {
    a.n += 1;
    if (a.n >= 8) { a.until = Date.now() + 15 * 60000; a.n = 0; }
    pairAttempts.set(ip, a);
    store.log('booth_pair_failed', `Wrong booth key from ${ip}`, {}, 'warn');
    return res.status(401).json({ error: 'Wrong booth key' });
  }
  pairAttempts.delete(ip);
  res.set('Set-Cookie', `${BOOTH_COOKIE}=${encodeURIComponent(makeBoothToken())}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${365 * 86400}${secureReq(req) ? '; Secure' : ''}`);
  store.log('booth_paired', `A computer was paired as the booth (${ip})`);
  res.json({ ok: true });
});

app.get('/remote-admin', (req, res) => res.set('Cache-Control', 'no-cache').sendFile(path.join(PUBLIC, 'remote-admin', 'index.html')));
app.use('/remote-admin', express.static(path.join(PUBLIC, 'remote-admin'), noCache));
app.use('/fonts/playfair', express.static(path.join(__dirname, 'node_modules/@fontsource/playfair-display'), { maxAge: '7d' }));
app.use('/fonts/dmsans', express.static(path.join(__dirname, 'node_modules/@fontsource/dm-sans'), { maxAge: '7d' }));

// Guest-facing photo files (QR downloads). Discarded photos are never served here.
app.get('/photos/:file', (req, res) => {
  const id = String(req.params.file).replace(/\.jpg$/, '');
  if (!ID_RE.test(id) || !fs.existsSync(fileFor(id))) return res.status(404).send('Not found');
  if (req.query.dl) store.touchPhoto(id, (p) => { p.downloads = (p.downloads || 0) + 1; });
  if (req.query.dl) store.log('download', `Photo ${id} downloaded`, { photoId: id });
  res.set('Cache-Control', 'private, max-age=86400');
  if (req.query.dl) res.attachment(`thanksgiving-${id}.jpg`);
  res.sendFile(fileFor(id));
});

// Mobile download page the QR code points at.
app.get('/p/:id', (req, res) => {
  const { id } = req.params;
  if (!ID_RE.test(id) || !fs.existsSync(fileFor(id))) {
    return res.status(404).send(page('Not found', '<p class="msg">This photo is no longer available.</p>'));
  }
  store.touchPhoto(id, (p) => { p.views = (p.views || 0) + 1; });
  store.log('qr_opened', `Download page opened for ${id}`, { photoId: id });
  const src = `/photos/${id}.jpg`;
  res.send(page('Happy Thanksgiving!', `
    <img src="${src}" alt="Your Thanksgiving photo">
    <a class="btn" href="${src}?dl=1">Save photo</a>
    <p class="hint">On iPhone, press and hold the picture and choose “Save to Photos”.</p>`));
});

// ------------------------------------------------------------ booth screen API (local only)
app.get('/api/config', localOnly, (_req, res) => res.json(kioskConfig()));
app.get('/api/kiosk/stream', localOnly, (req, res) => sse(req, res, kioskClients));

// Live camera snapshot: the admin asks, the booth screen grabs a small frame and posts it back.
const snapshot = { data: null, at: 0, error: '' };
let snapshotWaiters = [];
app.post('/api/kiosk/snapshot', localOnly, (req, res) => {
  const b = req.body || {};
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(b.image || '');
  if (m) Object.assign(snapshot, { data: Buffer.from(m[1], 'base64'), at: Date.now(), error: '' });
  else Object.assign(snapshot, { at: Date.now(), error: String(b.error || 'No camera image').slice(0, 200) });
  const w = snapshotWaiters;
  snapshotWaiters = [];
  w.forEach((fn) => fn());
  res.json({ ok: true });
});

app.post('/api/kiosk/heartbeat', localOnly, (req, res) => {
  const b = req.body || {};
  kiosk.lastSeen = Date.now();
  kiosk.status = {
    screen: String(b.screen || ''), camera: b.camera === true, cameraError: b.cameraError ? String(b.cameraError).slice(0, 200) : '',
    userAgent: String(req.get('user-agent') || '').slice(0, 160), clientVersion: String(b.version || ''),
  };
  if (!kiosk.online) { kiosk.online = true; store.log('kiosk_online', 'Booth screen connected'); }
  res.json({ ok: true });
});

app.post('/api/kiosk/log', localOnly, (req, res) => {
  const b = req.body || {};
  const level = ['info', 'warn', 'error'].includes(b.level) ? b.level : 'info';
  const type = String(b.type || 'kiosk').replace(/[^a-z_]/gi, '').slice(0, 40) || 'kiosk';
  const extra = b.photoId && ID_RE.test(b.photoId) ? { photoId: b.photoId } : {};
  if (type === 'qr_shown' && extra.photoId) store.touchPhoto(extra.photoId, (p) => { p.qrShown = (p.qrShown || 0) + 1; });
  if (type === 'print_browser_done' && extra.photoId) {
    store.touchPhoto(extra.photoId, (p) => {
      const rec = [...p.prints].reverse().find((r) => r.mode === 'browser' && r.status === 'sent-to-browser');
      if (rec) rec.status = 'sent';
    });
  }
  store.log(type, String(b.message || type).slice(0, 300), extra, level);
  res.json({ ok: true });
});

app.post('/api/photos', localOnly, wrap(async (req, res) => {
  const { image, kind } = req.body || {};
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(image || '');
  if (!m) return res.status(400).json({ error: 'Expected a JPEG data URL' });
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length < 1000) return res.status(400).json({ error: 'Image too small' });

  const id = newId();
  await fs.promises.writeFile(fileFor(id), buf);
  const k = ['strip', 'single'].includes(kind) ? kind : 'photo';
  store.upsertPhoto(id, { kind: k, createdAt: Date.now() });
  store.log('photo_taken', `New ${k === 'strip' ? 'strip' : 'photo'} ${id} (${(buf.length / 1024).toFixed(0)} KB)`, { photoId: id, kind: k });

  const viewUrl = `${baseUrl(req)}/p/${id}`;
  res.json({ id, imageUrl: `/photos/${id}.jpg`, viewUrl, qr: await qrFor(viewUrl) });
}));

app.post('/api/photos/:id/email', localOnly, wrap(async (req, res) => {
  const { id } = req.params;
  const to = String((req.body || {}).to || '').trim();
  if (!emailAvailable()) return res.status(503).json({ error: 'Email is turned off right now. Please use the QR code instead.' });
  if (!ID_RE.test(id) || !fs.existsSync(fileFor(id))) return res.status(404).json({ error: 'Photo not found' });
  if (!isEmail(to)) return res.status(400).json({ error: 'That email address does not look right' });
  try {
    await sendPhotoEmail(id, to, 'booth', baseUrl(req));
    res.json({ ok: true });
  } catch (e) {
    res.status(e.status || 502).json({ error: e.message });
  }
}));

// Print request from the booth. Answers with how the booth should print:
//   { mode: 'agent', jobId }  -> the print agent prints it; poll /api/print-jobs/:id
//   { mode: 'browser' }       -> no agent, the booth uses the browser print dialog
app.post('/api/photos/:id/print', localOnly, (req, res) => {
  const { id } = req.params;
  const s = S();
  if (!s.features.print) return res.status(503).json({ error: 'Printing is turned off right now. Please use the QR code instead.' });
  if (paperOut()) return res.status(503).json({ error: 'The printer is out of paper. Please use the QR code, and let a staff member know.' });
  if (!ID_RE.test(id) || !fs.existsSync(fileFor(id))) return res.status(404).json({ error: 'Photo not found' });
  if (s.maxPrintsPerPhoto > 0 && printCount(id) >= s.maxPrintsPerPhoto) {
    return res.status(429).json({ error: `This photo has already been printed ${s.maxPrintsPerPhoto === 1 ? 'once' : `${s.maxPrintsPerPhoto} times`}.` });
  }
  // The print agent prints when it's running; otherwise Chrome prints to the Windows default printer.
  if (!agentReady()) {
    store.touchPhoto(id, (p) => p.prints.push({ jobId: null, at: Date.now(), status: 'sent-to-browser', mode: 'browser', source: 'booth' }));
    store.log('print_browser', `Printing ${id} through Chrome (print agent not running)`, { photoId: id }, 'warn');
    usePaper();
    return res.json({ mode: 'browser' });
  }
  const job = newJob(id, 'booth', s.holdPrints);
  res.json({ mode: 'agent', jobId: job.id, agentOnline: agentReady(), held: s.holdPrints });
});

app.get('/api/print-jobs/:jobId', localOnly, (req, res) => {
  const j = jobs.get(req.params.jobId);
  if (!j) return res.status(404).json({ error: 'Unknown print job' });
  res.json({ ...j, position: queue.indexOf(j.id) });
});

app.post('/api/photos/:id/discard', localOnly, (req, res) => {
  const { id } = req.params;
  if (!ID_RE.test(id)) return res.status(400).json({ error: 'Bad id' });
  discardPhoto(id, 'booth');
  res.json({ ok: true });
});

function discardPhoto(id, by) {
  try { fs.renameSync(fileFor(id), discardedFile(id)); } catch (_) { /* already moved */ }
  store.touchPhoto(id, (p) => { p.discarded = true; p.discardedBy = by; });
  store.log('discarded', `Photo ${id} discarded${by === 'admin' ? ' from the admin panel' : ''}`, { photoId: id });
}

// ------------------------------------------------------------ print agent API (local only)
app.post('/api/agent/heartbeat', localOnly, (req, res) => {
  const b = req.body || {};
  agent.lastSeen = Date.now();
  agent.host = String(b.host || '').slice(0, 80);
  agent.version = String(b.version || '').slice(0, 20);
  agent.printers = Array.isArray(b.printers) ? b.printers.slice(0, 30).map(String) : [];
  const prev = agent.printer;
  agent.printer = b.printer && typeof b.printer === 'object' ? {
    name: String(b.printer.name || ''),
    status: String(b.printer.status || 'Unknown'),
    detail: String(b.printer.detail || '').slice(0, 200),
    jobs: Array.isArray(b.printer.jobs) ? b.printer.jobs.slice(0, 20) : [],
    found: b.printer.found !== false,
  } : null;
  if (!agent.online) { agent.online = true; store.log('agent_online', `Print agent connected (${agent.host})`); }
  const now = agent.printer ? `${agent.printer.found ? agent.printer.status : 'NotFound'}` : 'none';
  const before = prev ? `${prev.found ? prev.status : 'NotFound'}` : 'none';
  if (now !== before) {
    const bad = !agent.printer || !agent.printer.found || !/^(normal|idle|printing|ok)$/i.test(agent.printer.status);
    store.log('printer_status', agent.printer
      ? (agent.printer.found ? `Printer "${agent.printer.name}" is ${agent.printer.status}${agent.printer.detail ? ` - ${agent.printer.detail}` : ''}` : `Printer "${agent.printer.name}" not found on the booth computer`)
      : 'No printer selected', {}, bad ? 'error' : 'info');
  }
  res.json({ ok: true });
});

app.get('/api/agent/next', localOnly, (req, res) => {
  agent.lastSeen = Date.now();
  while (queue.length) {
    const j = jobs.get(queue[0]);
    if (!j || j.status !== 'queued') { queue.shift(); continue; }
    if (!fs.existsSync(fileFor(j.photoId))) { setJob(j, 'failed', 'Photo file is missing'); continue; }
    setJob(j, 'printing');
    store.log('print_started', `Sending ${j.photoId} to the printer`, { photoId: j.photoId, jobId: j.id });
    return res.json({ job: { id: j.id, photoId: j.photoId, imageUrl: `/api/agent/jobs/${j.id}/image` } });
  }
  res.json({ job: null });
});

app.get('/api/agent/jobs/:jobId/image', localOnly, (req, res) => {
  const j = jobs.get(req.params.jobId);
  if (!j || !fs.existsSync(fileFor(j.photoId))) return res.status(404).json({ error: 'Not found' });
  res.sendFile(fileFor(j.photoId));
});

app.post('/api/agent/jobs/:jobId', localOnly, (req, res) => {
  const j = jobs.get(req.params.jobId);
  if (!j) return res.status(404).json({ error: 'Unknown job' });
  const status = String((req.body || {}).status || '');
  if (!['done', 'failed'].includes(status)) return res.status(400).json({ error: 'status must be done or failed' });
  if (j.status === 'cancelled') return res.json({ ok: true });
  setJob(j, status, status === 'failed' ? String(req.body.error || 'Printer error').slice(0, 300) : null);
  res.json({ ok: true });
});

// ------------------------------------------------------------ admin API
app.post('/api/admin/login', (req, res) => {
  if (!ADMIN_PASSWORD) return res.status(503).json({ error: 'Set ADMIN_PASSWORD in .env (then restart) to use the admin panel.' });
  const ip = clientIp(req);
  const a = attempts.get(ip) || { n: 0, until: 0 };
  if (a.until > Date.now()) return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
  const pw = String((req.body || {}).password || '');
  const ok = pw.length === ADMIN_PASSWORD.length && crypto.timingSafeEqual(Buffer.from(pw), Buffer.from(ADMIN_PASSWORD));
  if (!ok) {
    a.n += 1;
    if (a.n >= 8) { a.until = Date.now() + 15 * 60000; a.n = 0; }
    attempts.set(ip, a);
    store.log('admin_login_failed', `Failed admin sign-in from ${ip}`, {}, 'warn');
    return res.status(401).json({ error: 'Wrong password' });
  }
  attempts.delete(ip);
  res.set('Set-Cookie', `${COOKIE}=${encodeURIComponent(makeToken())}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${7 * 86400}${secureReq(req) ? '; Secure' : ''}`);
  store.log('admin_login', `Admin signed in from ${ip}`);
  res.json({ ok: true });
});
app.post('/api/admin/logout', (req, res) => {
  res.set('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
  res.json({ ok: true });
});
// Staff PIN on the booth screen (tap "Booth" three times). Local only; grants an admin session
// for that browser so the staff panel can use the admin API and open the admin panel.
const pinAttempts = { n: 0, until: 0 };
// Returns an error message, or '' when the PIN is right.
function checkPin(req, what) {
  if (!STAFF_PIN) return 'Staff PIN is turned off';
  if (pinAttempts.until > Date.now()) return 'Too many tries. Wait a minute.';
  const pin = String((req.body || {}).pin || '');
  if (safeEq(pin, STAFF_PIN)) { pinAttempts.n = 0; return ''; }
  pinAttempts.n += 1;
  if (pinAttempts.n >= 5) { pinAttempts.until = Date.now() + 60000; pinAttempts.n = 0; }
  store.log('staff_pin_failed', `Wrong code entered on the booth screen (${what})`, {}, 'warn');
  return 'Wrong code';
}

// "The booth is closed." screen: the unlock button asks for the same code.
app.post('/api/booth/unlock', localOnly, (req, res) => {
  const err = checkPin(req, 'unlock booth');
  if (err) return res.status(err === 'Wrong code' ? 401 : 429).json({ error: err });
  if (S().locked) {
    store.updateSettings({ locked: false });
    store.log('booth_unlocked', 'Booth unlocked with the code on the booth screen');
  }
  res.json({ ok: true });
});

app.post('/api/staff/unlock', localOnly, (req, res) => {
  const err = checkPin(req, 'staff panel');
  if (err) return res.status(err === 'Wrong code' ? 401 : 429).json({ error: err === 'Wrong code' ? 'Wrong PIN' : err });
  // 12-hour session cookie (works even if ADMIN_PASSWORD isn't set: the booth computer is trusted)
  res.set('Set-Cookie', `${COOKIE}=${encodeURIComponent(makeToken(12 * 3600e3))}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${12 * 3600}${secureReq(req) ? '; Secure' : ''}`);
  store.log('staff_unlock', 'Staff panel opened on the booth screen');
  res.json({ ok: true });
});

app.get('/api/admin/session', (req, res) => res.json({ signedIn: validToken(readCookie(req, COOKIE)), configured: Boolean(ADMIN_PASSWORD) }));

const admin = express.Router();
admin.use(requireAdmin);

admin.get('/status', (_req, res) => res.json(statusSnapshot()));
admin.get('/stream', (req, res) => { sse(req, res, adminClients); res.write(`event: status\ndata: ${JSON.stringify(statusSnapshot())}\n\n`); });

admin.get('/events', (req, res) => {
  const limit = Math.min(parseInt(req.query.limit, 10) || 200, 1000);
  const before = parseInt(req.query.before, 10) || Infinity;
  res.json(store.events.filter((e) => e.at < before).slice(-limit).reverse());
});

admin.get('/settings', (_req, res) => res.json({ settings: { ...S(), smtp: undefined }, smtp: MAIL ? MAIL.public : {}, smtpEnv: { ...mail.envConfig(), pass: undefined } }));

admin.post('/settings', (req, res) => {
  const b = req.body || {};
  const patch = {};
  const changed = [];
  if (b.features && typeof b.features === 'object') {
    patch.features = {};
    for (const k of ['print', 'email', 'qr', 'single', 'strip']) {
      if (typeof b.features[k] === 'boolean' && b.features[k] !== S().features[k]) {
        patch.features[k] = b.features[k];
        changed.push(`${k} ${b.features[k] ? 'ON' : 'OFF'}`);
      }
    }
    const final = { ...S().features, ...patch.features };
    if (!final.single && !final.strip) {
      return res.status(400).json({ error: 'Keep at least one of Single or Strip turned on' });
    }
  }
  if (Array.isArray(b.timers)) {
    const t = [...new Set(b.timers.map(Number).filter((n) => [3, 5, 10].includes(n)))].sort((x, y) => x - y);
    if (!t.length) return res.status(400).json({ error: 'Keep at least one timer' });
    patch.timers = t; changed.push(`timers ${t.join('/')}s`);
  }
  if (typeof b.holdPrints === 'boolean') { patch.holdPrints = b.holdPrints; changed.push(`hold prints for approval ${b.holdPrints ? 'ON' : 'OFF'}`); }
  if (b.maxPrintsPerPhoto !== undefined) {
    const n = Math.max(0, Math.min(20, parseInt(b.maxPrintsPerPhoto, 10) || 0));
    patch.maxPrintsPerPhoto = n; changed.push(`max prints per photo ${n || 'unlimited'}`);
  }
  if (b.design && typeof b.design === 'object') {
    patch.design = {};
    const str = (v, n) => String(v).replace(/[\u0000-\u001f]/g, '').slice(0, n);
    if (typeof b.design.footerTitle === 'string') patch.design.footerTitle = str(b.design.footerTitle, 60);
    if (typeof b.design.footerSub === 'string') patch.design.footerSub = str(b.design.footerSub, 60);
    if (['script', 'classic', 'caps'].includes(b.design.footerStyle)) patch.design.footerStyle = b.design.footerStyle;
    if (['brown', 'cranberry', 'pumpkin', 'gold'].includes(b.design.frameColor)) patch.design.frameColor = b.design.frameColor;
    if (typeof b.design.leaves === 'boolean') patch.design.leaves = b.design.leaves;
    changed.push('print design');
  }
  if (typeof b.locked === 'boolean' && b.locked !== Boolean(S().locked)) {
    patch.locked = b.locked;
    store.log(b.locked ? 'booth_locked' : 'booth_unlocked', b.locked ? `Booth locked from the ${req.get('x-staff') ? 'staff panel' : 'admin panel'} ("The booth is closed.")` : `Booth unlocked from the ${req.get('x-staff') ? 'staff panel' : 'admin panel'}`, {}, b.locked ? 'warn' : 'info');
  }
  if (typeof b.mirror === 'boolean') { patch.mirror = b.mirror; changed.push(`mirror ${b.mirror ? 'on' : 'off'}`); }
  if (b.backgrounds && typeof b.backgrounds === 'object') {
    const bg = b.backgrounds, cur = S().backgrounds;
    const ids = new Set([...BUILTIN_SCENES, ...cur.custom.map((c) => `custom:${c.file}`)]);
    patch.backgrounds = {};
    for (const k of ['enabled', 'guestChoice', 'allowNone']) if (typeof bg[k] === 'boolean') patch.backgrounds[k] = bg[k];
    if (Array.isArray(bg.scenes)) patch.backgrounds.scenes = [...new Set(bg.scenes.filter((x) => BUILTIN_SCENES.includes(x)))];
    if (typeof bg.default === 'string' && (bg.default === 'none' || ids.has(bg.default))) patch.backgrounds.default = bg.default;
    changed.push(`backgrounds ${bg.enabled === false ? 'OFF' : bg.enabled === true ? 'ON' : 'changed'}`);
  }
  if (b.idleSeconds !== undefined) { patch.idleSeconds = Math.max(0, Math.min(600, parseInt(b.idleSeconds, 10) || 0)); changed.push(`idle ${patch.idleSeconds}s`); }

  let smtpChanged = false;
  if (b.smtp && typeof b.smtp === 'object') {
    const cur = { ...(store.overrides.smtp || {}) };
    for (const k of ['host', 'port', 'secure', 'user', 'pass', 'fromName', 'from', 'subject', 'text']) {
      if (b.smtp[k] === undefined) continue;
      if (k === 'pass' && b.smtp.pass === '') continue;          // blank = keep current password
      cur[k] = k === 'port' ? parseInt(b.smtp.port, 10) || '' : k === 'secure' ? String(b.smtp.secure) : String(b.smtp[k]).slice(0, 500);
    }
    if (b.smtp.reset === true) for (const k of Object.keys(cur)) delete cur[k];
    store.replaceSetting('smtp', cur);   // replace (not merge) so cleared fields go back to .env
    smtpChanged = true;
    changed.push('SMTP settings');
  }
  store.updateSettings(patch);
  if (smtpChanged) reloadMail('changed in admin panel');
  if (changed.length) store.log('settings_changed', `Admin changed: ${changed.join(', ')}`);
  broadcastKiosk('config', kioskConfig());
  res.json({ ok: true, settings: { ...S(), smtp: undefined }, smtp: MAIL ? MAIL.public : {} });
});

admin.post('/smtp/test', wrap(async (_req, res) => {
  if (!MAIL || !MAIL.transporter) return res.json({ ok: false, message: 'SMTP is not set up (no host or sender address).' });
  const r = await checkMail();
  store.log(r.ok ? 'email_test_ok' : 'email_test_failed', `SMTP connection test: ${r.message}`, {}, r.ok ? 'info' : 'error');
  res.json(r);
}));

admin.post('/smtp/send-test', wrap(async (req, res) => {
  const to = String((req.body || {}).to || '').trim();
  if (!isEmail(to)) return res.status(400).json({ error: 'Enter a valid email address' });
  if (!MAIL || !MAIL.transporter) return res.status(400).json({ error: 'SMTP is not set up (no host or sender address).' });
  try {
    const info = await MAIL.transporter.sendMail({
      from: MAIL.from, to, subject: 'Thanksgiving photo booth test email',
      text: `This is a test from the photo booth admin panel (${new Date().toLocaleString()}). If you can read this, email is working.`,
    });
    Object.assign(emailHealth, { ok: true, message: 'Test email sent', at: Date.now() });
    store.log('email_test_sent', `Test email sent to ${to}`);
    res.json({ ok: true, message: `Sent to ${to}. ${info.response || ''}`.trim() });
  } catch (e) {
    const msg = mail.explain(e, MAIL.host);
    Object.assign(emailHealth, { ok: false, message: msg, at: Date.now() });
    store.log('email_test_failed', `Test email to ${to} failed: ${msg}`, { raw: e.message }, 'error');
    res.json({ ok: false, message: msg, raw: e.message });
  }
}));

admin.get('/photos', (req, res) => {
  const show = req.query.show || 'all';
  let list = store.listPhotos();
  if (show === 'kept') list = list.filter((p) => !p.discarded);
  if (show === 'discarded') list = list.filter((p) => p.discarded);
  res.json(list.map((p) => ({ ...p, thumb: `/api/admin/photos/${p.id}/image` })));
});

admin.get('/photos/:id', wrap(async (req, res) => {
  const p = store.photo(req.params.id);
  if (!p) return res.status(404).json({ error: 'Photo not found' });
  const viewUrl = `${baseUrl(req)}/p/${p.id}`;
  res.json({ ...p, image: `/api/admin/photos/${p.id}/image`, viewUrl, qr: await qrFor(viewUrl) });
}));

admin.get('/photos/:id/image', (req, res) => {
  const { id } = req.params;
  if (!ID_RE.test(id)) return res.status(400).end();
  const f = fs.existsSync(fileFor(id)) ? fileFor(id) : discardedFile(id);
  if (!fs.existsSync(f)) return res.status(404).end();
  res.set('Cache-Control', 'private, max-age=3600').sendFile(f);
});

admin.post('/photos/:id/email', wrap(async (req, res) => {
  const { id } = req.params;
  const to = String((req.body || {}).to || '').trim();
  if (!isEmail(to)) return res.status(400).json({ error: 'Enter a valid email address' });
  if (!fs.existsSync(fileFor(id))) return res.status(404).json({ error: 'Photo not found (restore it first if it was discarded)' });
  try { await sendPhotoEmail(id, to, 'admin', baseUrl(req)); res.json({ ok: true }); } catch (e) { res.status(e.status || 502).json({ error: e.message }); }
}));

admin.post('/photos/:id/print', (req, res) => {
  const { id } = req.params;
  if (!fs.existsSync(fileFor(id))) return res.status(404).json({ error: 'Photo not found (restore it first if it was discarded)' });
  const job = newJob(id, 'admin');
  res.json({ ok: true, jobId: job.id, agentOnline: agentReady() });
});

admin.post('/photos/:id/discard', (req, res) => { discardPhoto(req.params.id, 'admin'); res.json({ ok: true }); });
admin.post('/photos/:id/restore', (req, res) => {
  const { id } = req.params;
  try { fs.renameSync(discardedFile(id), fileFor(id)); } catch (_) { /* already there */ }
  store.touchPhoto(id, (p) => { p.discarded = false; });
  store.log('restored', `Photo ${id} restored from the admin panel`, { photoId: id });
  res.json({ ok: true });
});

admin.post('/print-jobs/:jobId/cancel', (req, res) => {
  const j = jobs.get(req.params.jobId);
  if (!j) return res.status(404).json({ error: 'Unknown job' });
  if (['held', 'queued', 'printing'].includes(j.status)) setJob(j, 'cancelled');
  res.json({ ok: true });
});
admin.post('/print-jobs/:jobId/approve', (req, res) => {
  const j = jobs.get(req.params.jobId);
  if (!j) return res.status(404).json({ error: 'Unknown job' });
  if (!releaseJob(j, req.get('x-staff') ? 'staff at the booth' : 'admin')) return res.status(400).json({ error: 'This job is not waiting for approval' });
  res.json({ ok: true, agentOnline: agentReady() });
});
admin.post('/print-jobs/:jobId/retry', (req, res) => {
  const j = jobs.get(req.params.jobId);
  if (!j) return res.status(404).json({ error: 'Unknown job' });
  const nj = newJob(j.photoId, 'admin-retry');
  res.json({ ok: true, jobId: nj.id });
});
admin.post('/print-queue/clear', (_req, res) => {
  for (const j of jobs.values()) if (['held', 'queued'].includes(j.status)) setJob(j, 'cancelled');
  res.json({ ok: true });
});

admin.post('/messages', (req, res) => {
  const b = req.body || {};
  const text = String(b.text || '').trim().slice(0, 200);
  if (!text) return res.status(400).json({ error: 'Write a message first' });
  const minutes = Math.max(0, Math.min(24 * 60, parseFloat(b.minutes) || 0));
  const msg = {
    id: crypto.randomBytes(4).toString('hex'),
    text,
    tone: ['info', 'success', 'warning'].includes(b.tone) ? b.tone : 'info',
    pinned: Boolean(b.pinned) || !minutes,
    createdAt: Date.now(),
    expiresAt: b.pinned || !minutes ? null : Date.now() + minutes * 60000,
  };
  store.replaceSetting('messages', [...(S().messages || []), msg]);
  store.log('message_posted', `Message on booth screen: "${text}" (${msg.pinned ? 'pinned' : `${minutes} min`})`);
  res.json({ ok: true, message: msg });
});
admin.delete('/messages/:mid', (req, res) => {
  const list = (S().messages || []).filter((m) => m.id !== req.params.mid);
  store.replaceSetting('messages', list);
  store.log('message_removed', 'Message removed from booth screen');
  res.json({ ok: true });
});

admin.post('/snapshot', wrap(async (_req, res) => {
  if (!kioskClients.size) return res.status(503).json({ error: 'The booth screen is not connected' });
  const asked = Date.now();
  await new Promise((resolve) => {
    snapshotWaiters.push(resolve);
    setTimeout(resolve, 6000);
    broadcastKiosk('snapshot', {});
  });
  if (snapshot.at < asked) return res.status(504).json({ error: 'The booth screen did not answer in time' });
  if (snapshot.error) return res.status(502).json({ error: snapshot.error });
  res.json({ ok: true, at: snapshot.at, image: `data:image/jpeg;base64,${snapshot.data.toString('base64')}` });
}));

admin.post('/paper', (req, res) => {
  const b = req.body || {};
  const cur = S().paper || {};
  const patch = {};
  if (b.track === false) { patch.remaining = null; patch.total = null; }
  if (b.remaining !== undefined && b.remaining !== null && b.remaining !== '') {
    const n = parseInt(b.remaining, 10);
    if (!(n >= 0 && n <= 10000)) return res.status(400).json({ error: 'Enter a number of sheets' });
    patch.remaining = n;
    if (b.total === undefined) patch.total = Math.max(n, cur.total || 0);
  }
  if (b.total !== undefined && b.total !== null && b.total !== '') {
    const n = parseInt(b.total, 10);
    if (!(n > 0 && n <= 10000)) return res.status(400).json({ error: 'Pack size must be a number' });
    patch.total = n;
  }
  if (b.refill === true) {
    if (!cur.total && !patch.total) return res.status(400).json({ error: 'Set the pack size first' });
    patch.remaining = patch.total || cur.total;
  }
  if (['nothing', 'hide', 'maintenance'].includes(b.onEmpty)) patch.onEmpty = b.onEmpty;
  if (b.warnAt !== undefined && b.warnAt !== '') patch.warnAt = Math.max(0, Math.min(1000, parseInt(b.warnAt, 10) || 0));
  store.updateSettings({ paper: patch });
  const pp = S().paper;
  const who = req.get('x-staff') ? 'staff at the booth' : 'admin';
  store.log('paper_set', pp.remaining === null ? `Paper counter turned off by ${who}` : `Paper set to ${pp.remaining} of ${pp.total} sheets by ${who} (warn at ${pp.warnAt}, when empty: ${pp.onEmpty})`);
  res.json({ ok: true, paper: pp });
});

admin.post('/kiosk/reload', (_req, res) => {
  broadcastKiosk('reload', {});
  store.log('kiosk_reload', 'Admin reloaded the booth screen');
  res.json({ ok: true, screens: kioskClients.size });
});

// Booth computer package: Start-Booth.bat, print agent and booth-settings.txt with this server's
// address and booth key filled in. Admin only (it contains the booth key).
// ---- virtual backgrounds: your own photos (e.g. the family farm)
const BG_FILE_RE = /^[a-f0-9]{12}\.(jpg|png)$/;
admin.post('/backgrounds', (req, res) => {
  const b = req.body || {};
  const m = /^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(b.image || '');
  if (!m) return res.status(400).json({ error: 'Choose a JPG or PNG picture' });
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length < 2000 || buf.length > 15e6) return res.status(400).json({ error: 'That picture is too small or too big (max 15 MB)' });
  const file = `${crypto.randomBytes(6).toString('hex')}.${m[1] === 'png' ? 'png' : 'jpg'}`;
  fs.writeFileSync(path.join(BG_DIR, file), buf);
  const name = String(b.name || 'My background').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40) || 'My background';
  store.updateSettings({ backgrounds: { custom: [...S().backgrounds.custom, { file, name }] } });
  store.log('background_added', `Background "${name}" uploaded`);
  res.json({ ok: true, file, settings: { ...S(), smtp: undefined } });
});
admin.delete('/backgrounds/:file', (req, res) => {
  const { file } = req.params;
  if (!BG_FILE_RE.test(file)) return res.status(400).json({ error: 'Bad file' });
  const bg = S().backgrounds;
  const gone = bg.custom.find((c) => c.file === file);
  const patch = { custom: bg.custom.filter((c) => c.file !== file) };
  if (bg.default === `custom:${file}`) patch.default = bg.scenes[0] || 'none';
  store.updateSettings({ backgrounds: patch });
  fs.rmSync(path.join(BG_DIR, file), { force: true });
  store.log('background_removed', `Background "${gone ? gone.name : file}" removed`);
  res.json({ ok: true, settings: { ...S(), smtp: undefined } });
});
app.get('/backgrounds/:file', (req, res) => {
  const { file } = req.params;
  if (!BG_FILE_RE.test(file) || !fs.existsSync(path.join(BG_DIR, file))) return res.status(404).send('Not found');
  res.set('Cache-Control', 'public, max-age=86400').sendFile(path.join(BG_DIR, file));
});

admin.get('/booth-pc.zip', wrap(async (req, res) => {
  const dir = path.join(__dirname, 'booth-pc');
  const url = PUBLIC_URL || baseUrl(req);
  const settings = [
    '# Booth computer settings (made by the admin panel). Run Start-Booth.bat.',
    '#',
    '# Address of the reunion server:',
    `BOOTH_URL=${url}`,
    '#',
    '# Pairs this computer with the server (must match BOOTH_KEY in the server .env).',
    `BOOTH_KEY=${BOOTH_KEY}`,
    '',
  ].join('\r\n');
  const folder = 'Thanksgiving Booth/';
  const files = ['Start-Booth.bat', 'Start-PrintAgent.bat', 'print-agent.ps1', 'README.txt']
    .map((f) => ({ path: path.join(dir, f), name: folder + f }));
  files.push({ data: Buffer.from(settings, 'utf8'), name: folder + 'booth-settings.txt' });
  store.log('booth_pc_download', `Booth computer files downloaded (server address ${url}${BOOTH_KEY ? '' : ', no booth key set'})`, {}, BOOTH_KEY || !isRemote(req) ? 'info' : 'warn');
  res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="thanksgiving-booth-computer.zip"', 'Cache-Control': 'no-store' });
  await require('./galleries').streamZip(res, files);
}));

// Host galleries (/g/<link>) and collages
require('./galleries').mount(app, admin, { store, PHOTO_DIR, fileFor, ID_RE, readCookie, secureReq, clientIp, isAdmin: (req) => validToken(readCookie(req, COOKIE)) });

app.use('/api/admin', admin);

function page(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<link rel="stylesheet" href="/shared/theme.css">
<style>
  body{min-height:100vh;display:flex;flex-direction:column;align-items:center;padding:28px 16px 40px;gap:18px;text-align:center}
  h1{font:italic 400 2.2rem var(--serif);margin:4px 0 0}
  img{max-width:min(100%,560px);max-height:70vh;background:var(--paper);border-radius:4px;box-shadow:var(--shadow)}
  a.btn{text-decoration:none;background:var(--pumpkin)}
  .hint,.msg{font-size:.92rem;color:var(--muted);max-width:360px}
  .leafrow{display:flex;gap:8px}
</style></head><body><div class="leafrow" id="lr"></div><h1>${title}</h1>${body}
<script src="/shared/leaf.js"></script><script>document.getElementById('lr').innerHTML=Autumn.svg('#d9a23a',28,-30)+Autumn.svg('#c8551b',36,0)+Autumn.svg('#8c1c2f',28,30)</script>
</body></html>`;
}

store.log('server_started', `Booth server v${VERSION} started`);

return {
  version: VERSION,
  summary: () => ({ admin: Boolean(ADMIN_PASSWORD), pairing: Boolean(BOOTH_KEY), staffPin: Boolean(STAFF_PIN), photoDir: PHOTO_DIR }),
};
};
