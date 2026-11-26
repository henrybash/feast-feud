// Thanksgiving Family Reunion: photo booth + Feast Feud game show, one small Node server.
//
//   /               start page with links and phone QR codes
//   /booth/         the photo booth (on the booth computer: localhost, or paired via /pair-booth)
//   /remote-admin   booth admin panel: print queue, print agent, paper, design, photos, galleries
//   /feud/board     Feast Feud big screen (TV / projector)
//   /feud/host      host remote (phone or laptop)
//   /feud/editor    question sets, teams, rounds, sounds

// Settings from .env when running with npm start (Docker passes them in).
try { process.loadEnvFile(require('path').join(__dirname, '.env')); } catch (_) { /* no .env */ }

// Keep the party going whatever happens; log instead of crashing.
process.on('unhandledRejection', (e) => console.error('[error] unhandled rejection:', e));
process.on('uncaughtException', (e) => console.error('[error] uncaught exception:', e));

const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const QRCode = require('qrcode');
const engine = require('./feud-engine');
const DEFAULT_SET = require('./feud-default');

const PORT = Number(process.env.PORT) || 3000;
const DATA = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const PHOTOS = path.join(DATA, 'photos');
const HOST_PIN = String(process.env.HOST_PIN || '').trim();
fs.mkdirSync(PHOTOS, { recursive: true });

// ------------------------------------------------------------------ tiny JSON store
function readJson(name, fallback) {
  try { return JSON.parse(fs.readFileSync(path.join(DATA, name), 'utf8')); } catch (_) { return fallback; }
}
function writeJson(name, value) {
  const file = path.join(DATA, name);
  fs.writeFileSync(file + '.tmp', JSON.stringify(value, null, 2));
  fs.renameSync(file + '.tmp', file);
}

// ------------------------------------------------------------------ live updates (Server-Sent Events)
const channels = new Map();   // name -> Set<{res, role}>
function subscribe(name, req, res, role, first) {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.write('retry: 1500\n\n');
  const client = { res, role };
  if (!channels.has(name)) channels.set(name, new Set());
  channels.get(name).add(client);
  first(client);
  const ping = setInterval(() => res.write(': ping\n\n'), 20000);
  req.on('close', () => { clearInterval(ping); channels.get(name).delete(client); });
}
function send(client, event, data) { client.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); }
function publish(name, event, dataFor) {
  for (const c of channels.get(name) || []) send(c, event, typeof dataFor === 'function' ? dataFor(c) : dataFor);
}

// ------------------------------------------------------------------ phone links
function lanAddress() {
  const skip = /vEthernet|WSL|Docker|VirtualBox|VMware|Hyper-V|Loopback|vbox|utun|tailscale|zerotier/i;
  const found = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' && a.family !== 4) continue;
      if (a.internal || a.address.startsWith('169.254.')) continue;
      // Virtual adapters (VirtualBox 192.168.56.x, VMware, Hyper-V) usually sit on x.x.x.1;
      // a laptop on real Wi-Fi almost never does (that's the router).
      const virtualish = /\.1$/.test(a.address) || /^192\.168\.56\./.test(a.address);
      found.push({ name, address: a.address, score: (skip.test(name) ? 10 : 0) + (virtualish ? 5 : 0) + (/wi-?fi|wlan|wireless/i.test(name) ? -1 : 0) + (/^192\.168\./.test(a.address) ? 0 : /^10\./.test(a.address) ? 1 : 2) });
    }
  }
  found.sort((a, b) => a.score - b.score);
  return found[0] ? found[0].address : null;
}
function baseUrl(req) {
  const fixed = (process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
  if (fixed) return fixed;
  const host = (req && req.headers.host) || `localhost:${PORT}`;
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(host)) return `${req.protocol}://${host}`;
  const ip = lanAddress();
  return ip ? `http://${ip}:${PORT}` : `http://localhost:${PORT}`;
}
const qr = (text) => QRCode.toDataURL(text, { margin: 1, width: 520, color: { dark: '#3b2314', light: '#fffaf0' } });

// ------------------------------------------------------------------ feud data
const FEUD_DEFAULTS = {
  title: 'Feast Feud',
  subtitle: 'Thanksgiving Family Reunion',
  setId: DEFAULT_SET.id,
  teams: [{ name: 'The Turkeys', color: '#c8551b' }, { name: 'The Pilgrims', color: '#7d1d2c' }],
  rounds: 5,
  multipliers: [1, 1, 1, 2, 3],
  sound: true,
  volume: 0.8,
  fastMoney: true,
  fastMoneyTarget: 200,
  fastMoneySeconds: [20, 25],
  soundOutput: 'board',     // board | host | both: where the sound effects play
  hideQuestions: true,      // new questions start blurred until the host reveals them
};
function feudSettings() {
  const s = { ...FEUD_DEFAULTS, ...readJson('feud-settings.json', {}) };
  s.teams = [0, 1].map((i) => ({ ...FEUD_DEFAULTS.teams[i], ...((s.teams || [])[i] || {}) }));
  return s;
}
function cleanFeudSettings(b) {
  const cur = feudSettings();
  const str = (v, n, d) => { const x = String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, '').trim().slice(0, n); return x || d; };
  const int = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  const color = (v, d) => (/^#[0-9a-f]{6}$/i.test(v || '') ? v.toLowerCase() : d);
  const out = { ...cur };
  if ('title' in b) out.title = str(b.title, 40, FEUD_DEFAULTS.title);
  if ('subtitle' in b) out.subtitle = str(b.subtitle, 80, '');
  if ('setId' in b && sets().some((x) => x.id === b.setId)) out.setId = b.setId;
  if (Array.isArray(b.teams)) out.teams = [0, 1].map((i) => ({
    name: str(b.teams[i] && b.teams[i].name, 28, cur.teams[i].name),
    color: color(b.teams[i] && b.teams[i].color, cur.teams[i].color),
  }));
  if ('rounds' in b) out.rounds = int(b.rounds, 1, 20, cur.rounds);
  if (Array.isArray(b.multipliers)) out.multipliers = b.multipliers.slice(0, 20).map((m) => int(m, 1, 5, 1));
  while (out.multipliers.length < out.rounds) out.multipliers.push(1);
  out.multipliers = out.multipliers.slice(0, out.rounds);
  if ('sound' in b) out.sound = !!b.sound;
  if (['board', 'host', 'both'].includes(b.soundOutput)) out.soundOutput = b.soundOutput;
  if ('hideQuestions' in b) out.hideQuestions = !!b.hideQuestions;
  if ('volume' in b) out.volume = Math.min(1, Math.max(0, Number(b.volume) || 0));
  if ('fastMoney' in b) out.fastMoney = !!b.fastMoney;
  if ('fastMoneyTarget' in b) out.fastMoneyTarget = int(b.fastMoneyTarget, 50, 500, cur.fastMoneyTarget);
  if (Array.isArray(b.fastMoneySeconds)) out.fastMoneySeconds = [0, 1].map((i) => int(b.fastMoneySeconds[i], 5, 120, cur.fastMoneySeconds[i]));
  return out;
}

function sets() {
  let list = readJson('feud-sets.json', null);
  if (!Array.isArray(list) || !list.length) { list = [cleanSet(DEFAULT_SET)]; writeJson('feud-sets.json', list); }
  return list;
}
function cleanQuestion(q) {
  if (!q || typeof q !== 'object') throw new Error('Each question needs text and answers.');
  const text = String(q.text || q.question || '').trim().slice(0, 200);
  const answers = (Array.isArray(q.answers) ? q.answers : [])
    .map((a) => (typeof a === 'string' ? { text: a, points: 0 } : a))
    .map((a) => ({ text: String((a && (a.text || a.answer)) || '').trim().slice(0, 60), points: Math.min(100, Math.max(0, Math.round(Number(a && a.points) || 0))) }))
    .filter((a) => a.text)
    .slice(0, 8);
  return { text, answers };
}
function cleanSet(s) {
  if (!s || typeof s !== 'object') throw new Error('That is not a question set.');
  const questions = (Array.isArray(s.questions) ? s.questions : []).map(cleanQuestion).filter((q) => q.text);
  const fastMoney = (Array.isArray(s.fastMoney) ? s.fastMoney : []).map(cleanQuestion).filter((q) => q.text).slice(0, 5);
  const id = /^[a-z0-9-]{3,40}$/.test(s.id || '') ? s.id : 'set-' + crypto.randomBytes(4).toString('hex');
  return { id, title: String(s.title || 'Untitled set').trim().slice(0, 60) || 'Untitled set', questions, fastMoney, updatedAt: Date.now() };
}
const currentSet = () => { const list = sets(); const id = feudSettings().setId; return list.find((x) => x.id === id) || list[0]; };

// ------------------------------------------------------------------ the live game
let game = readJson('feud-game.json', null) || engine.fresh(feudSettings(), currentSet().id);
const history = [];
function ctx() {
  const settings = feudSettings();
  const list = sets();
  const set = list.find((x) => x.id === game.setId) || currentSet();
  return { settings, set, now: Date.now() };
}
function viewFor(role) {
  const c = ctx();
  const view = role === 'host' ? engine.hostView(game, c) : engine.boardView(game, c);
  return {
    game: view,
    settings: c.settings,
    set: role === 'host' ? {
      id: c.set.id, title: c.set.title,
      questions: c.set.questions.map((q, i) => ({ i, text: q.text, n: q.answers.length })),
      fastMoney: (c.set.fastMoney || []).map((q, i) => ({ i, text: q.text, n: q.answers.length })),
    } : { id: c.set.id, title: c.set.title },
    serverNow: Date.now(),
    canUndo: history.length > 0,
  };
}
function broadcastGame() { publish('feud', 'state', (client) => viewFor(client.role)); }
function saveGame() { try { writeJson('feud-game.json', game); } catch (e) { console.error('save game', e.message); } }

// Timers: the server ends them so every screen agrees.
setInterval(() => {
  if (game.bigTimer && Date.now() >= game.bigTimer.endsAt) {
    game.bigTimer = null;
    game.fx = { n: game.fx.n + 1, type: 'timeUp' };
    saveGame(); broadcastGame();
  }
  const tm = game.fm && game.fm.timer;
  if (tm && tm.running && Date.now() >= tm.endsAt) {
    tm.running = false; tm.remaining = 0; tm.endsAt = 0;
    game.fx = { n: game.fx.n + 1, type: 'timeUp' };
    saveGame(); broadcastGame();
  }
}, 250);

// ------------------------------------------------------------------ app
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', false);
app.use(express.json({ limit: '30mb' }));

const hostOk = (req) => !HOST_PIN || req.get('x-host-pin') === HOST_PIN || req.query.pin === HOST_PIN;
function hostOnly(req, res, next) {
  if (hostOk(req)) return next();
  res.status(401).json({ error: 'Wrong host PIN', pin: true });
}
const wrap = (fn) => (req, res) => {
  try { const r = fn(req, res); if (r && r.catch) r.catch((e) => res.status(400).json({ error: e.message })); }
  catch (e) { res.status(400).json({ error: e.message }); }
};

// fonts from npm, served locally (works with no internet at the reunion)
app.use('/fonts/fraunces', express.static(path.join(__dirname, 'node_modules/@fontsource/fraunces'), { maxAge: '30d' }));
app.use('/fonts/outfit', express.static(path.join(__dirname, 'node_modules/@fontsource/outfit'), { maxAge: '30d' }));
// MediaPipe (people cut-out for booth backgrounds), served locally
app.use('/vendor/mediapipe', express.static(path.join(__dirname, 'node_modules/@mediapipe/tasks-vision'), { maxAge: '7d' }));

const page = (file) => (req, res) => res.sendFile(path.join(__dirname, 'public', file));
// (Express matches "/booth" and "/booth/" as one route, so check the real URL to avoid a loop.)
app.get('/feud', (req, res) => res.redirect('/feud/board'));
app.get('/feud/board', page('feud/board.html'));
app.get('/feud/host', page('feud/host.html'));
app.get('/feud/editor', page('feud/editor.html'));
// Booth backend + admin panel (before the static files so /booth/ checks pairing first)
const booth = require('./booth-server')(app, { photoDir: PHOTOS, baseUrl });
app.use(express.static(path.join(__dirname, 'public'), { index: 'index.html', extensions: ['html'] }));

app.get('/api/info', wrap(async (req, res) => {
  const base = baseUrl(req);
  res.json({
    base, lan: lanAddress(), port: PORT, hostPin: !!HOST_PIN,
    booth: booth.summary(),
    qr: { host: await qr(base + '/feud/host'), board: await qr(base + '/feud/board'), admin: await qr(base + '/remote-admin') },
  });
}));

// ---------------- feud
app.get('/api/feud/stream', (req, res) => {
  const role = req.query.role === 'host' && hostOk(req) ? 'host' : 'board';
  subscribe('feud', req, res, role, (c) => send(c, 'state', viewFor(role)));
});
app.get('/api/feud/state', hostOnly, (req, res) => res.json(viewFor('host')));
app.post('/api/feud/action', hostOnly, wrap((req, res) => {
  const action = req.body || {};
  if (action.type === 'undo') {
    if (!history.length) throw new Error('Nothing to undo');
    const prev = history.pop();
    prev.fx = { n: game.fx.n + 1, type: 'undo' };   // keep the counter moving so the board refreshes
    game = prev;
  } else {
    const next = engine.apply(game, action, ctx());
    // fun / cosmetic actions don't make an undo step (picking who's answering only does when it changed the playing team)
    const cosmetic = ['fmSet', 'fmTimer', 'react', 'sound', 'effect', 'banner', 'bigTimer', 'view'].includes(action.type)
      || (action.type === 'answering' && next.control === game.control);
    if (!cosmetic) { history.push(game); if (history.length > 60) history.shift(); }
    game = next;
  }
  saveGame();
  broadcastGame();
  res.json(viewFor('host'));
}));
app.post('/api/feud/pin', (req, res) => res.json({ ok: hostOk(req) }));

app.get('/api/feud/settings', (req, res) => res.json(feudSettings()));
app.put('/api/feud/settings', hostOnly, wrap((req, res) => {
  const s = cleanFeudSettings(req.body || {});
  writeJson('feud-settings.json', s);
  broadcastGame();
  res.json(s);
}));
app.get('/api/feud/sets', hostOnly, (req, res) => res.json(sets()));
app.post('/api/feud/sets', hostOnly, wrap((req, res) => {
  const body = req.body || {};
  const list = sets();
  const s = cleanSet({ ...body, id: list.some((x) => x.id === body.id) ? undefined : body.id });
  list.push(s);
  writeJson('feud-sets.json', list);
  res.json(s);
}));
app.put('/api/feud/sets/:id', hostOnly, wrap((req, res) => {
  const list = sets();
  const i = list.findIndex((x) => x.id === req.params.id);
  if (i < 0) throw new Error('That question set no longer exists.');
  list[i] = cleanSet({ ...req.body, id: req.params.id });
  writeJson('feud-sets.json', list);
  if (game.setId === req.params.id) broadcastGame();
  res.json(list[i]);
}));
app.delete('/api/feud/sets/:id', hostOnly, wrap((req, res) => {
  const list = sets();
  if (list.length <= 1) throw new Error('Keep at least one question set.');
  const next = list.filter((x) => x.id !== req.params.id);
  writeJson('feud-sets.json', next);
  const st = feudSettings();
  if (st.setId === req.params.id) writeJson('feud-settings.json', { ...st, setId: next[0].id });
  res.json({ ok: true });
}));
app.post('/api/feud/sets/:id/restore-default', hostOnly, wrap((req, res) => {
  const list = sets();
  const fresh = cleanSet({ ...DEFAULT_SET, id: 'thanksgiving-' + crypto.randomBytes(2).toString('hex'), title: DEFAULT_SET.title + ' (fresh copy)' });
  list.push(fresh);
  writeJson('feud-sets.json', list);
  res.json(fresh);
}));
// Start a new game with the set chosen in the editor / host.
app.post('/api/feud/load', hostOnly, wrap((req, res) => {
  const st = cleanFeudSettings({ setId: req.body && req.body.setId });
  writeJson('feud-settings.json', st);
  history.push(game);
  game = engine.apply(game, { type: 'newGame' }, { ...ctx(), set: sets().find((x) => x.id === st.setId) });
  game.setId = st.setId;
  saveGame(); broadcastGame();
  res.json(viewFor('host'));
}));

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, _next) => {
  console.error(`[error] ${req.method} ${req.path}:`, err.message);
  if (res.headersSent) return;
  const status = err.status || err.statusCode || 500;
  res.status(status).json({ error: status === 413 ? 'Photo too large' : status === 400 ? 'Bad request' : 'Something went wrong on the server' });
});

// Port already taken: say what to do instead of a stack trace. If the thing on that port
// is this app (e.g. started earlier in another window, or the Docker container), say so.
function portInUse() {
  const other = PORT === 3000 ? 3001 : PORT + 1;
  const tips = () => {
    console.error(`\n  Port ${PORT} is already in use by another program.\n`);
    console.error('  Either stop that program, or start the reunion on another port:\n');
    console.error(process.platform === 'win32'
      ? `    $env:PORT = "${other}"; npm start          (PowerShell)\n`
      : `    PORT=${other} npm start\n`);
    console.error(process.platform === 'win32'
      ? `  To see what is using it:  netstat -ano | findstr :${PORT}\n`
      : `  To see what is using it:  sudo ss -ltnp 'sport = :${PORT}'\n`);
    console.error(`  (With another port, use http://localhost:${other} everywhere instead of :${PORT}.)\n`);
    process.exit(1);
  };
  require('http').get({ host: '127.0.0.1', port: PORT, path: '/api/info', timeout: 1500 }, (r) => {
    let body = '';
    r.on('data', (d) => { body += d; });
    r.on('end', () => {
      let j = null;
      try { j = JSON.parse(body); } catch (_) { /* not us */ }
      if (j && j.qr && j.qr.host) {
        console.error(`\n  The Thanksgiving Reunion server is already running on port ${PORT}.`);
        console.error(`  Open http://localhost:${PORT} — no need to start it again.`);
        console.error('  (To restart it, close the other window / press Ctrl+C there first.)\n');
        process.exit(1);
      }
      tips();
    });
  }).on('error', tips).on('timeout', function () { this.destroy(); });
}

const server = app.listen(PORT, () => {
  const ip = lanAddress();
  console.log('\n  Thanksgiving Reunion is running\n');
  console.log(`  On this laptop:   http://localhost:${PORT}`);
  if (ip) console.log(`  Phones / TV:      http://${ip}:${PORT}   (same Wi-Fi)`);
  console.log(`\n  Photo booth  http://localhost:${PORT}/booth/`);
  console.log(`  Game board   http://localhost:${PORT}/feud/board`);
  console.log(`  Host remote  ${ip ? `http://${ip}:${PORT}` : `http://localhost:${PORT}`}/feud/host${HOST_PIN ? '   (PIN required)' : ''}`);
  console.log(`  Editor       http://localhost:${PORT}/feud/editor`);
  const b = booth.summary();
  console.log(`  Booth admin  http://localhost:${PORT}/remote-admin${b.admin ? '' : '   (set ADMIN_PASSWORD to sign in from other computers)'}`);
  console.log(`  Booth pairing ${b.pairing ? 'on: booth computers open /pair-booth' : 'off: set BOOTH_KEY to run the booth from another computer'}\n`);
});
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') return portInUse();
  if (e.code === 'EACCES') { console.error(`\n  Not allowed to use port ${PORT}. Pick a port above 1024, e.g. PORT=3001.\n`); process.exit(1); }
  throw e;
});
