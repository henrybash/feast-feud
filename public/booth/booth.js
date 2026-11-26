// Thanksgiving booth screen. Same server protocol as the original booth (config stream,
// heartbeat, print agent jobs, staff PIN, lock / maintenance, messages, QR, email).
(function () {
  const $ = (s) => document.querySelector(s);
  const L = window.BoothLayout;

  const state = {
    mode: 'single',
    timer: 3,
    busy: false,
    config: { features: { print: true, email: false, qr: true, single: true, strip: true }, timers: [3, 5, 10], design: {}, mirror: true, idleSeconds: 90, messages: [] },
    cameraOk: false,
    cameraError: '',
    staffOpen: false,
    current: null,      // { dataUrl, printUrl, kind, upload: Promise<{id, qr, viewUrl}> }
    emailFor: null,
    idle: null,
  };

  const video = $('#video');
  const vf = $('#viewfinder');
  const countdownEl = $('#countdown');

  // ---------------------------------------------------------------- server calls
  // Always returns parsed JSON or throws an Error with a readable message, even when the
  // server is down or answers with an HTML error page.
  async function api(url, opts) {
    let r;
    try { r = await fetch(url, opts); } catch (_) {
      throw new Error("Can't reach the booth server. Check it's still running.");
    }
    const text = await r.text();
    let j = null;
    try { j = JSON.parse(text); } catch (_) { /* not JSON */ }
    if (r.ok && j) return j;
    if (j && j.error) throw new Error(j.error);
    const snippet = text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
    throw new Error(`Server error ${r.status}${snippet ? ' — ' + snippet : ''}`);
  }
  const postJson = (url, body) => api(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
  });

  // ---------------------------------------------------------------- setup
  async function init() {
    Autumn.fall($('#leaves-bg'), 12);
    $('#brand-leaf-l').innerHTML = Autumn.svg('#c8551b', 44, -24);
    $('#closed-leaves').innerHTML = Autumn.svg('#d9a23a', 54, -30) + Autumn.svg('#c8551b', 70, 0) + Autumn.svg('#8c1c2f', 54, 30);
    $('#brand-leaf-r').innerHTML = Autumn.svg('#8c1c2f', 44, 24);
    try { applyConfig(await api('/api/config')); } catch (e) { console.warn('config', e); applyConfig({}); }
    bindSegments();
    bindActions();
    $('#closed-unlock').addEventListener('click', () => window.BoothStaff.openPin(state.lockKind === 'maintenance' ? 'staff' : 'unlock'));
    window.BoothStaff.init({ api, postJson, toast, isBusy: () => state.busy });
    connectLive();
    setInterval(heartbeat, 10000);
    await startCamera();
    heartbeat();
  }

  // Settings can change at any time from the admin panel; this re-applies them live.
  function applyConfig(cfg) {
    state.config = { ...state.config, ...cfg, features: { ...state.config.features, ...(cfg.features || {}) } };
    const c = state.config;
    const f = c.features;
    if (c.version) $('#version').textContent = 'v' + c.version;
    const d = c.design || {};
    $('#brand-word').textContent = d.footerTitle || 'Photo Booth';
    $('#brand-sub').textContent = [d.footerSub, 'Photo Booth'].filter(Boolean).join(' · ');
    video.classList.toggle('mirror', c.mirror);
    $('#act-print').classList.toggle('hidden', !f.print);
    $('#act-qr').classList.toggle('hidden', !f.qr);
    $('#act-email').classList.toggle('hidden', !f.email);

    // Format buttons
    const modeSeg = document.querySelector('.seg[data-name="mode"]');
    modeSeg.querySelector('[data-value="single"]').classList.toggle('hidden', !f.single);
    modeSeg.querySelector('[data-value="strip"]').classList.toggle('hidden', !f.strip);
    if (!f[state.mode]) selectSeg('mode', f.single ? 'single' : 'strip');
    modeSeg.closest('.option-group').classList.toggle('hidden', !(f.single && f.strip));

    // Timer buttons
    const timers = (c.timers && c.timers.length ? c.timers : [3, 5, 10]).map(Number);
    document.querySelectorAll('.seg[data-name="timer"] button').forEach((b) => b.classList.toggle('hidden', !timers.includes(Number(b.dataset.value))));
    if (!timers.includes(state.timer)) selectSeg('timer', String(timers[0]));

    renderMessages();
    applyBackgrounds(c.backgrounds);
    applyLock();
    // close an open modal for a feature that was just switched off
    const open = document.querySelector('.pane.on');
    if (open && !$('#modal').classList.contains('hidden')) {
      const pane = open.dataset.pane;
      if ((pane === 'email' && !f.email) || (pane === 'qr' && !f.qr)) closeModal();
    }
    setAspect();
  }

  function selectSeg(name, value) {
    const seg = document.querySelector(`.seg[data-name="${name}"]`);
    seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.dataset.value === value));
    state[name] = name === 'timer' ? parseInt(value, 10) : value;
  }

  // "The booth is closed." Clears any photo on screen so the next guest starts fresh.
  // kind: 'closed' = locked from the admin/staff panel (code unlocks it)
  //       'maintenance' = out of paper; the button opens the staff panel to fix it
  function setLocked(on, kind = 'closed') {
    const was = state.locked;
    state.locked = on;
    state.lockKind = kind;
    $('#closed').classList.toggle('hidden', !on);
    $('#closed').classList.toggle('maintenance', kind === 'maintenance');
    $('#closed-title').innerHTML = kind === 'maintenance' ? 'Maintenance <em>needed</em>' : 'The booth is <em>closed.</em>';
    $('#closed-sub').classList.toggle('hidden', kind !== 'maintenance');
    $('#closed-unlock').textContent = kind === 'maintenance' ? 'Staff' : 'Unlock';
    if (on && !was) {
      if ($('#screen-review').classList.contains('active')) finish();
      closeModal();
    }
  }

  // ---------------------------------------------------------------- live link to the server
  function connectLive() {
    if (!window.EventSource) return;
    const es = new EventSource('/api/kiosk/stream');
    es.addEventListener('config', (e) => { try { applyConfig(JSON.parse(e.data)); } catch (_) {} });
    es.addEventListener('reload', () => location.reload());
    es.addEventListener('snapshot', sendSnapshot);
  }

  // Live camera snapshot for the admin panel: just the camera picture (no overlays), small.
  function sendSnapshot() {
    try {
      if (!state.cameraOk || !video.videoWidth) throw new Error(state.cameraError || 'Camera is not running');
      const frame = L.grabFrame(video, video.videoWidth / video.videoHeight, state.config.mirror);
      const w = Math.min(720, frame.width);
      const c = document.createElement('canvas');
      c.width = w; c.height = Math.round(frame.height * (w / frame.width));
      c.getContext('2d').drawImage(frame, 0, 0, c.width, c.height);
      postJson('/api/kiosk/snapshot', { image: c.toDataURL('image/jpeg', 0.75) }).catch(() => {});
    } catch (e) {
      postJson('/api/kiosk/snapshot', { error: e.message }).catch(() => {});
    }
  }

  function heartbeat() {
    const screen = state.locked ? (state.lockKind === 'maintenance' ? 'maintenance sign' : 'closed sign') : state.staffOpen ? 'staff panel' : $('#screen-review').classList.contains('active') ? 'review' : state.busy ? 'taking photo' : 'camera';
    postJson('/api/kiosk/heartbeat', { screen, camera: state.cameraOk, cameraError: state.cameraError, version: state.config.version }).catch(() => {});
  }

  function report(type, message, extra = {}, level = 'info') {
    postJson('/api/kiosk/log', { type, message, level, ...extra }).catch(() => {});
  }
  window.addEventListener('error', (e) => report('booth_error', `Booth screen error: ${e.message}`, {}, 'error'));
  window.addEventListener('unhandledrejection', (e) => report('booth_error', `Booth screen error: ${(e.reason && e.reason.message) || e.reason}`, {}, 'error'));

  // ---------------------------------------------------------------- banner messages
  let msgTimer;
  function renderMessages() {
    clearTimeout(msgTimer);
    const now = Date.now();
    const list = (state.config.messages || []).filter((m) => !m.expiresAt || m.expiresAt > now);
    const box = $('#banners');
    box.innerHTML = '';
    for (const m of list) {
      const d = document.createElement('div');
      d.className = `banner ${m.tone || 'info'}`;
      d.textContent = m.text;
      box.appendChild(d);
    }
    // make room so the banner never covers the title
    requestAnimationFrame(() => document.documentElement.style.setProperty('--banner-h', list.length ? box.offsetHeight + 'px' : '0px'));
    const next = list.filter((m) => m.expiresAt).map((m) => m.expiresAt).sort((a, b) => a - b)[0];
    if (next) msgTimer = setTimeout(renderMessages, Math.max(500, next - now + 50));
  }

  async function startCamera() {
    $('#camera-error').classList.add('hidden');
    try {
      if (video.srcObject) video.srcObject.getTracks().forEach((t) => t.stop());
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { width: { ideal: 1920 }, height: { ideal: 1080 }, facingMode: 'user' },
      });
      video.srcObject = stream;
      await video.play().catch(() => {});
      state.cameraOk = true;
      state.cameraError = '';
      stream.getVideoTracks().forEach((t) => t.addEventListener('ended', () => {
        state.cameraOk = false;
        state.cameraError = 'Camera disconnected';
        $('#camera-error').classList.remove('hidden');
        report('camera_error', 'The camera was disconnected', {}, 'error');
        heartbeat();
      }));
    } catch (e) {
      console.error(e);
      state.cameraOk = false;
      state.cameraError = `${e.name || 'Error'}: ${e.message || 'camera unavailable'}`;
      $('#camera-error').classList.remove('hidden');
      report('camera_error', `Camera not available - ${state.cameraError}`, {}, 'error');
    }
    heartbeat();
  }

  function setAspect() {
    vf.style.aspectRatio = String(state.mode === 'strip' ? L.STRIP_ASPECT : L.SINGLE_ASPECT);
  }

  // ---------------------------------------------------------------- virtual backgrounds
  // The people are found by MediaPipe (bg/bg.js) and a Thanksgiving scene goes behind them,
  // live in the viewfinder and at full quality in the photo. Set up in the admin panel.
  const bgState = { cfg: null, scene: null, ready: false, failed: false, key: '' };
  const bgReady = new Promise((resolve) => {
    if (window.BoothBG) resolve(window.BoothBG);
    else window.addEventListener('boothbg-ready', () => resolve(window.BoothBG), { once: true });
  });
  function bgOptions(cfg) {
    const names = Object.fromEntries((window.Scenes ? Scenes.list : []).map((s) => [s.id, s.name]));
    const list = (cfg.scenes || []).filter((id) => names[id]).map((id) => ({ id, name: names[id] }));
    (cfg.custom || []).forEach((c) => list.push({ id: `custom:${c.file}`, name: c.name }));
    if (cfg.allowNone !== false && cfg.guestChoice !== false) list.push({ id: 'none', name: 'No background' });
    return list;
  }
  const activeScene = () => (bgState.cfg && bgState.cfg.enabled && bgState.ready && bgState.scene && bgState.scene !== 'none' ? bgState.scene : null);

  function applyBackgrounds(cfg) {
    const on = Boolean(cfg && cfg.enabled) && !bgState.failed;
    bgState.cfg = cfg || null;
    const list = on ? bgOptions(cfg) : [];
    if (on && (!bgState.scene || !list.some((o) => o.id === bgState.scene) || cfg.guestChoice === false)) bgState.scene = cfg.default;
    if (on && !list.some((o) => o.id === bgState.scene)) bgState.scene = list.length ? list[0].id : 'none';
    // picker
    const key = JSON.stringify(list) + cfg?.guestChoice;
    if (key !== bgState.key) {
      bgState.key = key;
      const box = $('#bg-list');
      box.innerHTML = list.map((o) => `<button class="bg-item" data-bg="${o.id}"><div class="th">${o.id === 'none' ? '<span class="none">◯</span>' : ''}</div><span class="n"></span></button>`).join('');
      list.forEach((o, i) => {
        const b = box.children[i];
        b.querySelector('.n').textContent = o.name;
        if (o.id !== 'none' && window.Scenes) Scenes.render(o.id, 192, 120).then((c) => { const k = document.createElement('canvas'); k.width = c.width; k.height = c.height; k.getContext('2d').drawImage(c, 0, 0); b.querySelector('.th').appendChild(k); }).catch(() => {});
      });
    }
    $('#bg-picker').classList.toggle('hidden', !on || cfg.guestChoice === false || list.length < 2);
    markBg();
    if (!on) return showBgView(false);
    if (!bgState.ready) {
      $('#bg-loading').classList.remove('hidden');
      bgReady.then((B) => B.init()).then((st) => {
        $('#bg-loading').classList.add('hidden');
        if (!st.ready) { bgState.failed = true; report('background_error', `Virtual backgrounds could not start: ${st.error}`, {}, 'error'); return applyBackgrounds(bgState.cfg); }
        bgState.ready = true;
        report('background_ready', `Virtual backgrounds ready (${st.live} preview, ${st.still} photos)`);
        applyBackgrounds(bgState.cfg);
      });
      return;
    }
    showBgView(Boolean(activeScene()));
  }
  function markBg() {
    document.querySelectorAll('#bg-list .bg-item').forEach((b) => b.classList.toggle('on', b.dataset.bg === bgState.scene));
  }
  function showBgView(on) {
    const cv = $('#bgview');
    cv.classList.toggle('hidden', !on);
    if (!window.BoothBG) return;
    if (on) BoothBG.startPreview(video, cv, { mirror: () => state.config.mirror, scene: () => activeScene() || 'golden' });
    else BoothBG.stopPreview();
  }
  function resetBackground() {
    if (bgState.cfg && bgState.cfg.enabled && bgState.scene !== bgState.cfg.default) { bgState.scene = bgState.cfg.default; applyBackgrounds(bgState.cfg); }
  }
  $('#bg-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-bg]');
    if (!b || state.busy) return;
    bgState.scene = b.dataset.bg;
    markBg();
    showBgView(Boolean(activeScene()));
  });

  function bindSegments() {
    document.querySelectorAll('.seg').forEach((seg) => {
      seg.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b || state.busy) return;
        selectSeg(seg.dataset.name, b.dataset.value);
        if (seg.dataset.name === 'mode') setAspect();
      });
    });
  }

  // ---------------------------------------------------------------- capture
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  async function countdown(seconds, label) {
    $('#shot-badge').textContent = label || '';
    $('#shot-badge').classList.toggle('hidden', !label);
    for (let n = seconds; n > 0; n--) {
      countdownEl.classList.remove('tick');
      void countdownEl.offsetWidth;
      countdownEl.textContent = n;
      countdownEl.classList.add('tick');
      await wait(1000);
    }
    countdownEl.classList.remove('tick');
    countdownEl.textContent = '';
  }

  function flash() {
    const f = $('#flash');
    f.classList.remove('go'); void f.offsetWidth; f.classList.add('go');
  }

  async function capture() {
    if (state.busy || !video.videoWidth) return;
    state.busy = true;
    $('#capture').disabled = true;
    $('#controls').classList.add('busy');
    $('#bg-picker').classList.add('busy');
    const thumbs = $('#thumbs');
    thumbs.innerHTML = '';

    try {
      const strip = state.mode === 'strip';
      const shots = strip ? 4 : 1;
      const aspect = strip ? L.STRIP_ASPECT : L.SINGLE_ASPECT;
      const frames = [];
      const scene = activeScene();
      // Full-quality cut-out of each shot (runs while the next countdown goes on).
      // If it ever fails, the plain photo is used so the guest still gets a picture.
      const withBg = (frame) => (scene
        ? BoothBG.compose(frame, scene).then((r) => r.canvas).catch((e) => { report('background_error', `Background cut-out failed: ${e.message}`, {}, 'warn'); return frame; })
        : Promise.resolve(frame));

      if (strip) {
        thumbs.classList.remove('hidden');
        for (let i = 0; i < 4; i++) thumbs.insertAdjacentHTML('beforeend', '<div class="t"></div>');
      }

      for (let i = 0; i < shots; i++) {
        await countdown(state.timer, strip ? `${i + 1} of 4` : '');
        flash();
        const frame = L.grabFrame(video, aspect, state.config.mirror);
        const done = withBg(frame);
        frames.push(done);
        if (strip) {
          const img = new Image();
          const slot = thumbs.children[i];
          done.then((f) => { img.src = f.toDataURL('image/jpeg', 0.6); slot.appendChild(img); });
          if (i < shots - 1) {
            countdownEl.innerHTML = `<span class="msg">${['Say "pumpkin pie!"', 'Now a silly one', 'Last one — group hug!'][i]}</span>`;
            await wait(1200);
            countdownEl.textContent = '';
          }
        }
      }
      $('#shot-badge').classList.add('hidden');
      await wait(350);

      if (scene) countdownEl.innerHTML = '<span class="msg">Adding the background…</span>';
      const shotsDone = await Promise.all(frames);
      countdownEl.textContent = '';
      const d = state.config.design || {};
      const opts = { ...d };   // all footer design options from the admin design editor
      const sheet = strip ? await L.renderStrip(shotsDone, opts) : await L.renderSingle(shotsDone[0], opts);
      showReview(sheet, strip ? 'strip' : 'single');
    } catch (e) {
      console.error(e);
      toast('Something went wrong — please try again');
      resetCapture();
    }
  }

  function resetCapture() {
    state.busy = false;
    $('#capture').disabled = false;
    $('#controls').classList.remove('busy');
    $('#bg-picker').classList.remove('busy');
    $('#thumbs').classList.add('hidden');
    $('#thumbs').innerHTML = '';
    $('#shot-badge').classList.add('hidden');
    countdownEl.textContent = '';
    if (!$('#screen-review').classList.contains('active')) applyLock();   // e.g. a capture that failed
  }

  // ---------------------------------------------------------------- review
  function showReview(sheet, kind) {
    const dataUrl = sheet.toDataURL('image/jpeg', 0.93);
    // The printer always gets a portrait 4x6 page; landscape singles are rotated for print.
    let printUrl = dataUrl;
    if (sheet.width > sheet.height) {
      const r = document.createElement('canvas');
      r.width = sheet.height; r.height = sheet.width;
      const ctx = r.getContext('2d');
      ctx.translate(r.width, 0);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(sheet, 0, 0);
      printUrl = r.toDataURL('image/jpeg', 0.95);
    }

    const saving = $('#saving');
    saving.textContent = 'Saving…';
    saving.classList.add('show');
    const upload = postJson('/api/photos', { image: dataUrl, kind }).then((j) => {
      saving.textContent = 'Saved';
      setTimeout(() => saving.classList.remove('show'), 1400);
      return j;
    });
    upload.catch((e) => { saving.textContent = 'Not saved — ' + e.message; });

    state.current = { dataUrl, printUrl, kind, upload };
    $('#result').src = dataUrl;
    $('#result').style.maxWidth = kind === 'strip' ? '' : '100%';
    show('review');
    bumpIdle();
  }

  function show(name) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === `screen-${name}`));
    if (name === 'capture') resetCapture();
  }

  function finish() {
    closeModal();
    clearTimeout(state.idle);
    state.current = null;
    show('capture');
    resetBackground();   // next guest starts on the default background
    applyLock();   // a "Maintenance needed" that waited for this guest shows now
  }

  // A lock from the admin/staff panel shows straight away. "Maintenance needed" (out of paper)
  // waits until the guest on screen has finished, so whoever printed the last sheet can still
  // see their photo, get the QR code or email it. It shows when they press Done or Discard,
  // or when the screen times out back to the camera.
  function guestInSession() {
    return state.busy || $('#screen-review').classList.contains('active');
  }
  function applyLock() {
    const c = state.config;
    if (c.locked) return setLocked(true, 'closed');
    if (c.maintenance) {
      if (state.locked && state.lockKind === 'maintenance') return;
      if (guestInSession()) return;            // try again when they finish
      return setLocked(true, 'maintenance');
    }
    setLocked(false);
  }

  function bumpIdle() {
    clearTimeout(state.idle);
    if (!state.current || !state.config.idleSeconds || state.staffOpen) return;
    state.idle = setTimeout(finish, state.config.idleSeconds * 1000);
  }
  ['pointerdown', 'keydown'].forEach((ev) => document.addEventListener(ev, () => state.current && bumpIdle()));

  // ---------------------------------------------------------------- actions
  function bindActions() {
    $('#capture').addEventListener('click', capture);
    $('#retry-camera').addEventListener('click', startCamera);
    $('#act-print').addEventListener('click', printPhoto);
    $('#act-qr').addEventListener('click', showQr);
    $('#act-email').addEventListener('click', () => { state.emailFor = state.current; openModal('email'); });
    $('#act-discard').addEventListener('click', () => openModal('confirm'));
    $('#act-done').addEventListener('click', finish);
    $('#discard-cancel').addEventListener('click', closeModal);
    $('#discard-yes').addEventListener('click', discard);
    $('#modal-close').addEventListener('click', closeModal);
    $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
    $('#email-send').addEventListener('click', sendEmail);
    $('#email-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendEmail(); });

    // Space / Enter (or a Bluetooth camera remote) triggers the shutter.
    document.addEventListener('keydown', (e) => {
      if (e.target && e.target.tagName === 'INPUT') return;
      if (state.locked || state.staffOpen || !$('#modal').classList.contains('hidden')) { if (e.key === 'Escape') closeModal(); return; }
      if ($('#screen-capture').classList.contains('active') && (e.code === 'Space' || e.key === 'Enter' || e.key === 'AudioVolumeUp')) {
        e.preventDefault();
        capture();
      }
      if (e.key === 'Escape') closeModal();
    });
  }

  // Print button: "Printing…" with a 10 s bar sliding across it, then "Print" fades back.
  // Stops accidental double prints.
  const PRINT_COOLDOWN_MS = 10000;
  let coolTimer = null;
  function setPrintButton(mode) {
    const btn = $('#act-print');
    clearTimeout(coolTimer);
    btn.classList.remove('cooling', 'fade-in');
    if (mode === 'busy') { btn.disabled = true; btn.querySelector('.lbl').textContent = 'Printing…'; return; }
    if (mode === 'cooling') {
      btn.disabled = true;
      btn.querySelector('.lbl').textContent = 'Printing…';
      void btn.offsetWidth;
      btn.classList.add('cooling');
      coolTimer = setTimeout(() => setPrintButton('ready'), PRINT_COOLDOWN_MS);
      return;
    }
    btn.disabled = false;
    btn.querySelector('.lbl').textContent = 'Print';
    void btn.offsetWidth;
    btn.classList.add('fade-in');
  }

  async function printPhoto() {
    const cur = state.current;
    const btn = $('#act-print');
    if (!cur || btn.disabled) return;
    setPrintButton('busy');
    let r;
    try {
      const { id } = await cur.upload;
      cur.id = id;
      r = await postJson(`/api/photos/${id}/print`);
    } catch (e) {
      setPrintButton('ready');
      toast(e.message, 4500);
      return;
    }
    setPrintButton('cooling');
    confetti(btn);
    if (r.mode === 'browser') return browserPrint(cur);
    if (r.held) toast('Your print is waiting for a staff member to send it.', 4500);
    watchJob(r.jobId);
  }

  // A burst of autumn leaves from the Print button.
  function confetti(fromEl) {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const cv = $('#confetti');
    const ctx = cv.getContext('2d');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = innerWidth * dpr; cv.height = innerHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const r = fromEl.getBoundingClientRect();
    const ox = r.left + r.width / 2, oy = r.top + r.height / 2;
    const parts = Array.from({ length: 46 }, (_, i) => {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.3;
      const sp = 6 + Math.random() * 9;
      return { x: ox + (Math.random() - 0.5) * r.width * 0.6, y: oy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 2,
        s: 16 + Math.random() * 16, rot: Math.random() * 360, vr: (Math.random() - 0.5) * 14, c: Autumn.COLORS[i % Autumn.COLORS.length] };
    });
    const start = performance.now();
    cancelAnimationFrame(confetti.raf);
    (function frame(t) {
      const age = t - start;
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      ctx.globalAlpha = Math.max(0, 1 - Math.max(0, age - 1500) / 900);
      for (const p of parts) {
        p.vy += 0.3; p.vx *= 0.98; p.vy *= 0.98; p.x += p.vx; p.y += p.vy; p.rot += p.vr;
        Autumn.draw(ctx, p.x, p.y, p.s, p.c, p.rot);
      }
      ctx.globalAlpha = 1;
      if (age < 2400) confetti.raf = requestAnimationFrame(frame); else ctx.clearRect(0, 0, innerWidth, innerHeight);
    })(start);
  }

  // Follow a print job and tell the guest how it went.
  async function watchJob(jobId) {
    const start = Date.now();
    let last = '';
    while (Date.now() - start < 30 * 60000) {
      await wait(2000);
      let j;
      try { j = await api(`/api/print-jobs/${jobId}`); } catch (_) { continue; }
      if (j.status === last) continue;
      last = j.status;
      if (j.status === 'done') return;
      if (j.status === 'failed') { toast('The printer had a problem. Please use the QR code, and let a staff member know.', 6000); return; }
      if (j.status === 'cancelled') { toast('That print was cancelled.', 3500); return; }
    }
  }

  function browserPrint(cur) {
    const frame = $('#print-frame');
    frame.onload = () => {
      const w = frame.contentWindow;
      const img = frame.contentDocument.querySelector('img');
      w.addEventListener('afterprint', () => report('print_browser_done', 'Browser print dialog finished', { photoId: cur.id }));
      const go = () => setTimeout(() => { w.focus(); w.print(); }, 50);
      if (img.complete) go(); else img.onload = go;
    };
    frame.srcdoc = `<!doctype html><html><head><style>
      @page { size: 4in 6in; margin: 0; }
      html, body { margin: 0; padding: 0; width: 4in; height: 6in; overflow: hidden; }
      img { display: block; width: 4in; height: 6in; }
    </style></head><body><img src="${cur.printUrl}"></body></html>`;
  }

  async function showQr() {
    openModal('qr');
    const img = $('#qr-img');
    img.removeAttribute('src');
    $('#qr-url').textContent = 'Getting your link…';
    try {
      if (!state.current) return;
      const r = await state.current.upload;
      img.src = r.qr;
      $('#qr-url').textContent = 'Point your phone camera here';
      report('qr_shown', `QR code shown for ${r.id}`, { photoId: r.id });
      $('#qr-warn').classList.toggle('hidden', !/\/\/(localhost|127\.0\.0\.1)/.test(r.viewUrl));
    } catch (e) {
      $('#qr-url').textContent = 'Could not create a link: ' + e.message;
    }
  }

  async function sendEmail() {
    const input = $('#email-input');
    const status = $('#email-status');
    const btn = $('#email-send');
    const to = input.value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(to)) {
      status.className = 'small status err';
      status.textContent = 'Please check the email address.';
      return;
    }
    btn.disabled = true;
    status.className = 'small status';
    status.textContent = 'Sending…';
    try {
      const cur = state.emailFor || state.current;
      if (!cur) throw new Error('This photo is no longer open. Please take it again.');
      let id;
      try { ({ id } = await cur.upload); } catch (e) { throw new Error('The photo was not saved, so it cannot be emailed: ' + e.message); }
      clearTimeout(state.idle);   // don't let the idle timer reset the screen mid-send
      await postJson(`/api/photos/${id}/email`, { to });
      status.className = 'small status ok';
      status.textContent = 'Sent! Check your inbox.';
      input.value = '';
      setTimeout(closeModal, 1800);
    } catch (e) {
      status.className = 'small status err';
      status.textContent = e.message;
      console.error('[email]', e);
    } finally {
      btn.disabled = false;
      bumpIdle();
    }
  }

  async function discard() {
    const cur = state.current;
    closeModal();
    try {
      const { id } = await cur.upload;
      await postJson(`/api/photos/${id}/discard`);
    } catch (_) { /* never saved */ }
    toast('Photo discarded');
    finish();
  }

  // ---------------------------------------------------------------- modal
  function openModal(pane) {
    $('#modal').classList.remove('hidden');
    document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('on', p.dataset.pane === pane));
    if (pane === 'email') {
      $('#email-status').textContent = '';
      setTimeout(() => $('#email-input').focus(), 50);
    }
  }
  function closeModal() { $('#modal').classList.add('hidden'); }

  let toastT;
  function toast(msg, ms = 2200) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastT);
    toastT = setTimeout(() => t.classList.remove('show'), ms);
  }
  window.BoothApp = {
    setLocked,
    setStaffOpen: (v) => { state.staffOpen = v; if (v) clearTimeout(state.idle); else bumpIdle(); heartbeat(); },
  };

  init();
})();
