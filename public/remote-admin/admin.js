(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tm = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
  const tshort = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const ago = (t) => {
    if (!t) return 'never';
    const s = Math.round((Date.now() - t) / 1000);
    if (s < 5) return 'just now';
    if (s < 60) return `${s}s ago`;
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    return `${Math.round(s / 3600)} h ago`;
  };

  const state = { status: null, settings: null, smtp: null, events: [], photos: [], filter: 'all', photoFilter: 'kept', view: 'overview', unseenErrors: 0, es: null, drawer: null };

  // ------------------------------------------------------------ API
  async function api(url, opts = {}) {
    let r;
    try { r = await fetch(url, { credentials: 'same-origin', ...opts }); } catch (_) { throw new Error("Can't reach the booth. It may be offline or the tunnel is down."); }
    const text = await r.text();
    let j = null;
    try { j = JSON.parse(text); } catch (_) { /* not JSON */ }
    if (r.status === 401) { showLogin(); throw new Error((j && j.error) || 'Please sign in'); }
    if (r.ok && j) return j;
    throw new Error((j && j.error) || `Server error ${r.status}`);
  }
  const post = (url, body) => api(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });

  function toast(msg, kind = '', ms = 3500) {
    const t = document.createElement('div');
    t.className = `toast ${kind}`;
    t.textContent = msg;
    $('#toasts').appendChild(t);
    setTimeout(() => t.remove(), ms);
  }
  async function act(btn, fn, okMsg) {
    if (btn) btn.disabled = true;
    try { const r = await fn(); if (okMsg) toast(okMsg, 'ok'); return r; } catch (e) { toast(e.message, 'bad', 6000); } finally { if (btn) btn.disabled = false; }
  }

  // ------------------------------------------------------------ auth
  // Opened from the booth's staff panel: offer a way back to the booth screen.
  const fromBooth = new URLSearchParams(location.search).get('from') === 'booth';
  if (fromBooth) document.querySelectorAll('.back-booth').forEach((b) => b.classList.remove('hidden'));

  function showLogin(note) {
    $('#loading').classList.add('hidden');
    $('#app').classList.add('hidden');
    $('#login').classList.remove('hidden');
    if (note) $('#login-note').textContent = note;
    if (state.es) { state.es.close(); state.es = null; }
    setTimeout(() => $('#login-pass').focus(), 50);
  }
  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#login-err').textContent = '';
    try {
      await post('/api/admin/login', { password: $('#login-pass').value });
      $('#login-pass').value = '';
      start();
    } catch (err) { $('#login-err').textContent = err.message; }
  });
  $('#logout').addEventListener('click', async () => { await post('/api/admin/logout').catch(() => {}); showLogin('Signed out.'); });

  async function boot() {
    $('#loading').classList.remove('hidden');
    $('#loading-text').textContent = 'Loading…';
    $('#loading-retry').classList.add('hidden');
    // Never sit on a blank page: if the server doesn't answer, say so.
    const slow = setTimeout(() => {
      $('#loading-text').textContent = 'The booth server is taking a while to answer…';
      $('#loading-retry').classList.remove('hidden');
    }, 8000);
    try {
      const s = await api('/api/admin/session');
      clearTimeout(slow);
      if (s.signedIn) return start();
      showLogin(s.configured ? 'Sign in to manage the photo booth.' : 'Set ADMIN_PASSWORD in the booth’s .env file (then restart) to sign in remotely.');
    } catch (e) {
      clearTimeout(slow);
      $('#loading-text').textContent = e.message;
      $('#loading-retry').classList.remove('hidden');
    }
  }
  $('#loading-retry').addEventListener('click', boot);
  window.addEventListener('error', (e) => {
    // A script error while still loading would otherwise leave a blank page.
    if (!$('#loading').classList.contains('hidden')) {
      $('#loading-text').textContent = `Something went wrong loading the admin panel: ${e.message}`;
      $('#loading-retry').classList.remove('hidden');
    }
  });

  async function start() {
    $('#loading').classList.add('hidden');
    $('#login').classList.add('hidden');
    $('#app').classList.remove('hidden');
    await Promise.all([loadStatus(), loadSettings(), loadEvents()]).catch((e) => toast(e.message, 'bad'));
    connect();
    route();
  }

  // ------------------------------------------------------------ live connection
  function connect() {
    if (state.es) state.es.close();
    const es = new EventSource('/api/admin/stream');
    state.es = es;
    es.onopen = () => $('#live').classList.remove('off');
    es.onerror = () => {
      $('#live').classList.add('off');
      // If the session expired the stream keeps failing; check once.
      api('/api/admin/session').then((s) => { if (!s.signedIn) showLogin('Your session ended. Please sign in again.'); }).catch(() => {});
    };
    es.addEventListener('status', (e) => { state.status = JSON.parse(e.data); renderStatus(); });
    es.addEventListener('activity', (e) => {
      const ev = JSON.parse(e.data);
      state.events.unshift(ev);
      state.events.length = Math.min(state.events.length, 1000);
      addFeedItem(ev, true);
      if (ev.level === 'error') {
        toast(ev.message, 'bad', 7000);
        if (state.view !== 'activity') { state.unseenErrors += 1; renderBadge(); }
      }
      if (/^(print_|email_|discarded|restored|photo_taken|qr_|download)/.test(ev.type)) debounceRefresh();
    });
    es.addEventListener('photo', (e) => {
      const p = JSON.parse(e.data);
      const i = state.photos.findIndex((x) => x.id === p.id);
      if (i >= 0) state.photos[i] = { ...state.photos[i], ...p };
      if (state.drawer === p.id) openPhoto(p.id, true);
    });
  }
  let refreshT;
  function debounceRefresh() {
    clearTimeout(refreshT);
    refreshT = setTimeout(() => { loadStatus(); if (state.view === 'photos') loadPhotos(); }, 600);
  }

  // ------------------------------------------------------------ navigation
  $('#nav').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-view]');
    if (b) location.hash = b.dataset.view;
  });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-goto]');
    if (!b) return;
    if (b.dataset.filter) setFilter(b.dataset.filter);
    location.hash = b.dataset.goto;
  });
  window.addEventListener('hashchange', route);
  function route() {
    const v = (location.hash || '#overview').slice(1);
    state.view = ['overview', 'activity', 'photos', 'galleries', 'messages', 'design', 'backgrounds', 'settings'].includes(v) ? v : 'overview';
    $$('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.view === state.view));
    $$('.view').forEach((s) => s.classList.toggle('hidden', s.dataset.view !== state.view));
    if (state.view === 'activity') { state.unseenErrors = 0; renderBadge(); renderFeed(); }
    if (state.view === 'photos') loadPhotos();
    if (state.view === 'messages') renderMessages();
    if (state.view === 'settings') renderSettings();
    if (state.view === 'design' && window.AdminDesign) window.AdminDesign.show();
    if (state.view === 'galleries' && window.AdminHost) window.AdminHost.show();
    if (state.view === 'backgrounds' && window.AdminBackgrounds) window.AdminBackgrounds.show();
  }
  function renderBadge() {
    const b = $('#err-badge');
    b.textContent = state.unseenErrors;
    b.classList.toggle('hidden', !state.unseenErrors);
  }

  // ------------------------------------------------------------ overview
  async function loadStatus() { state.status = await api('/api/admin/status'); renderStatus(); }

  function healthCard(k, cls, v, d) {
    return `<div class="card ${cls}"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div><div class="d">${d}</div></div>`;
  }

  function renderStatus() {
    const st = state.status;
    if (!st) return;
    const k = st.kiosk;
    const a = st.agent;
    const p = a.printer;
    const e = st.email;

    // Booth screen
    let kc = 'ok', kv = 'Online', kd = `Showing: ${esc(k.screen || '—')} · last seen ${ago(k.lastSeen)}`;
    if (st.locked) { kc = 'warn'; kv = 'Locked'; kd = `Showing “The booth is closed.” · last seen ${ago(k.lastSeen)}`; }
    else if (st.outOfPaper && st.outOfPaper.maintenance) { kc = 'bad'; kv = 'Maintenance'; kd = `${esc(st.outOfPaper.reason)} · showing “Maintenance needed”`; }
    if (!k.online) { kc = 'bad'; kv = 'Offline'; kd = `Last seen ${ago(k.lastSeen)}. Is the booth browser open?`; }
    else if (!k.camera) { kc = 'bad'; kv = 'Camera problem'; kd = esc(k.cameraError || 'Camera not available'); }

    // Printer
    let pc = 'ok', pv = 'Ready', pd = '';
    if (!st.features.print) { pc = 'warn'; pv = 'Turned off'; pd = 'Guests can’t print. Turn on in Quick controls.'; }
    else if (!a.online) { pc = 'bad'; pv = 'Agent offline'; pd = `Print agent last seen ${ago(a.lastSeen)}. Prints go through Chrome to the Windows default printer, with no status here.`; }
    else if (!p || !p.found) { pc = 'bad'; pv = 'No printer'; pd = esc((p && p.detail) || 'No Windows default printer on the booth computer'); }
    else {
      const good = /^(normal|idle|printing)$/i.test(p.status);
      pc = good ? 'ok' : 'bad'; pv = good ? (p.status === 'Normal' ? 'Ready' : p.status) : p.status;
      pd = `${esc(p.name)}${p.detail ? ' — ' + esc(p.detail) : ''} · ${p.jobs.length} in Windows queue`;
    }
    if (st.queue.length) pd += ` · ${st.queue.length} waiting here`;

    // Email
    let ec = 'ok', ev = 'Ready', ed = esc(e.summary);
    if (!e.enabled) { ec = 'warn'; ev = 'Turned off'; ed = 'Email button is hidden on the booth.'; }
    else if (!e.configured) { ec = 'warn'; ev = 'Not set up'; ed = 'Add SMTP details in Settings.'; }
    else if (e.health.ok === false) { ec = 'bad'; ev = 'Problem'; ed = esc(e.health.message); }
    else if (e.health.ok === null) { ec = 'warn'; ev = 'Not checked'; }
    if (e.health.at && e.configured) ed += ` · checked ${ago(e.health.at)}`;

    // QR
    const qc = st.features.qr ? 'ok' : 'warn';
    const qd = st.publicUrl ? `Links use ${esc(st.publicUrl)}` : 'PUBLIC_URL not set — phones must be on the booth Wi-Fi';

    // Paper
    const pp = st.paper || {};
    let ppc = 'ok', ppv = '', ppd = '';
    if (pp.remaining === null || pp.remaining === undefined) { ppc = 'warn'; ppv = 'Not counted'; ppd = 'Set the sheets loaded below to track paper.'; }
    else {
      ppv = `${pp.remaining} sheet${pp.remaining === 1 ? '' : 's'} left`;
      ppd = `of ${pp.total || '?'} · warns at ${pp.warnAt}`;
      if (pp.remaining === 0) { ppc = 'bad'; ppv = 'Out of paper?'; ppd = 'Counter reached 0. Reload paper and press “New pack loaded”.'; }
      else if (pp.remaining <= pp.warnAt) ppc = 'warn';
    }

    if (st.outOfPaper && st.outOfPaper.reason) {
      ppc = 'bad'; ppv = 'Out of paper';
      ppd = `${esc(st.outOfPaper.reason)} · ${st.outOfPaper.maintenance ? 'booth shows “Maintenance needed”' : st.outOfPaper.hidePrint ? 'Print button hidden' : 'no action set'}`;
    }

    $('#health').innerHTML =
      healthCard('Booth screen', kc, kv, kd) +
      healthCard('Printer', pc, pv, pd) +
      healthCard('Paper', ppc, ppv, ppd) +
      healthCard('Email', ec, ev, ed) +
      healthCard('QR code', st.publicUrl ? qc : 'warn', st.features.qr ? 'On' : 'Turned off', qd);

    renderQuick();
    renderLock();
    renderPaper();
    renderQueue();

    const errs = st.recentErrors.slice(0, 6);
    $('#errors').innerHTML = errs.length
      ? `<ul class="feed">${errs.map((x) => `<li class="lvl-error"><time>${tshort(x.at)}</time><div class="msg">${esc(x.message)}</div></li>`).join('')}</ul>`
      : '<p class="empty">No errors. 🎉</p>';

    const c = st.counts;
    const stat = (n, l) => `<div class="stat"><b>${n}</b><span>${l}</span></div>`;
    $('#stats').innerHTML = stat(c.photos, 'photos kept') + stat(c.strips, 'strips') + stat(c.singles, 'singles') +
      stat(c.prints, 'prints') + stat(c.emailsSent, 'emails sent') + stat(c.qrShown, 'QR codes shown') +
      stat(c.views, 'QR pages opened') + stat(c.downloads, 'downloads') + stat(c.discarded, 'discarded') +
      (c.emailsFailed ? stat(c.emailsFailed, 'emails failed') : '') + (c.printsFailed ? stat(c.printsFailed, 'prints failed') : '');

    if (state.view === 'messages') renderMessageList();
  }

  const FEATURES = [['print', 'Printing'], ['email', 'Email'], ['qr', 'QR code'], ['single', 'Single photo'], ['strip', 'Strip of 4']];
  function featureSwitches(container, features) {
    container.innerHTML = FEATURES.map(([k, l]) =>
      `<label class="switch off-red"><input type="checkbox" data-feature="${k}" ${features[k] ? 'checked' : ''}><span></span> ${l}</label>`).join('');
  }
  function renderQuick() {
    const q = $('#quick');
    if (q.contains(document.activeElement)) return;
    featureSwitches(q, state.status.features);
    q.insertAdjacentHTML('beforeend', `<label class="switch"><input type="checkbox" data-hold="1" ${state.status.holdPrints ? 'checked' : ''}><span></span> Hold prints for approval</label>`);
  }
  async function onFeatureToggle(e) {
    const input = e.target;
    if (input.dataset.feature) {
      const ok = await act(null, () => post('/api/admin/settings', { features: { [input.dataset.feature]: input.checked } }),
        `${FEATURES.find((f) => f[0] === input.dataset.feature)[1]} turned ${input.checked ? 'on' : 'off'}`);
      if (!ok) input.checked = !input.checked;
      else { state.settings = ok.settings; loadStatus(); }
    }
    if (input.dataset.hold) {
      const ok = await act(null, () => post('/api/admin/settings', { holdPrints: input.checked }), input.checked ? 'Prints will wait for approval' : 'Prints go straight to the printer');
      if (!ok) input.checked = !input.checked; else { state.settings = ok.settings; loadStatus(); }
    }
  }
  $('#quick').addEventListener('change', onFeatureToggle);
  $('#feat').addEventListener('change', onFeatureToggle);

  // ------------------------------------------------------------ paper
  function renderPaper() {
    const pp = state.status.paper || {};
    const tracked = pp.remaining !== null && pp.remaining !== undefined;
    const pct = tracked && pp.total ? Math.max(0, Math.min(100, (pp.remaining / pp.total) * 100)) : 0;
    const bar = $('#paper-bar');
    bar.style.width = `${pct}%`;
    bar.className = !tracked ? '' : pp.remaining === 0 ? 'bad' : pp.remaining <= pp.warnAt ? 'warn' : 'ok';
    const pill = $('#paper-pill');
    pill.className = `pill ${!tracked ? '' : pp.remaining === 0 ? 'bad' : pp.remaining <= pp.warnAt ? 'warn' : 'ok'}`;
    pill.textContent = !tracked ? 'Not counted' : pp.remaining === 0 ? 'Empty' : pp.remaining <= pp.warnAt ? 'Low' : 'OK';
    $('#paper-text').innerHTML = tracked ? `<b>${pp.remaining}</b> of ${pp.total || '?'} sheets left` : 'Paper is not being counted.';
    // don't overwrite a field while someone is typing in it
    const panel = $('#paper-left').closest('.panel');
    if (!panel.contains(document.activeElement)) {
      $('#paper-left').value = tracked ? pp.remaining : '';
      $('#paper-total').value = pp.total || '';
      $('#paper-warn').value = pp.warnAt ?? 10;
      $('#paper-onempty').value = pp.onEmpty || 'hide';
    }
  }
  async function paperPost(btn, body, msg) {
    const r = await act(btn, () => post('/api/admin/paper', body), msg);
    if (r) { state.status.paper = r.paper; renderPaper(); loadStatus(); }
  }
  $('#paper-save').addEventListener('click', (e) => paperPost(e.currentTarget, {
    remaining: $('#paper-left').value, total: $('#paper-total').value, warnAt: $('#paper-warn').value, onEmpty: $('#paper-onempty').value,
  }, 'Paper settings saved'));
  $('#paper-onempty').addEventListener('change', (e) => paperPost(null, { onEmpty: e.target.value }, 'Saved'));
  $('#paper-refill').addEventListener('click', (e) => paperPost(e.currentTarget, {
    refill: true, total: $('#paper-total').value, warnAt: $('#paper-warn').value,
  }, 'Paper reset to a full pack'));
  $('#paper-off').addEventListener('click', (e) => paperPost(e.currentTarget, { track: false }, 'Paper counter off'));

  // ------------------------------------------------------------ live camera
  let camTimer = null;
  let camBusy = false;
  async function refreshCam(btn) {
    if (camBusy) return;
    camBusy = true;
    if (btn) btn.disabled = true;
    try {
      const r = await post('/api/admin/snapshot');
      $('#cam-img').src = r.image;
      $('#cam-img').classList.remove('hidden');
      $('#cam-empty').classList.add('hidden');
      $('#cam-time').textContent = `Taken ${new Date(r.at).toLocaleTimeString()}`;
    } catch (e) {
      $('#cam-time').textContent = e.message;
      if (btn) toast(e.message, 'bad');
    } finally {
      camBusy = false;
      if (btn) btn.disabled = false;
    }
  }
  $('#cam-refresh').addEventListener('click', (e) => refreshCam(e.currentTarget));
  $('#cam-auto').addEventListener('change', (e) => {
    clearInterval(camTimer);
    if (e.target.checked) {
      refreshCam();
      // only while this page is visible and on Overview
      camTimer = setInterval(() => { if (!document.hidden && state.view === 'overview') refreshCam(); }, 4000);
    }
  });

  function renderLock() {
    const locked = Boolean(state.status.locked);
    const oop = state.status.outOfPaper || {};
    $('#lockbar').classList.toggle('locked', locked || oop.maintenance || oop.hidePrint);
    if (oop.maintenance && !locked) {
      $('#lock-title').textContent = 'Maintenance needed';
      $('#lock-sub').textContent = `${oop.reason}. The booth shows “Maintenance needed — please ask a staff member” until paper is reloaded and the counter is reset.`;
    } else if (oop.hidePrint && !locked) {
      $('#lock-title').textContent = 'Print button hidden';
      $('#lock-sub').textContent = `${oop.reason}. Guests can still use the QR code and email. Reload paper and reset the counter to bring printing back.`;
    } else {
      $('#lock-title').textContent = locked ? 'The booth is locked' : 'The booth is open';
      $('#lock-sub').textContent = locked
        ? `Guests see “The booth is closed.”${oop.reason ? ` (Also: ${oop.reason}.)` : ''} Staff can reopen it on the booth with the code, or press Unlock here.`
        : 'Lock it to show “The booth is closed.” on the booth screen. Staff can reopen it there with the code.';
    }
    $('#lock-btn').textContent = locked ? 'Unlock booth' : 'Lock booth';
  }
  $('#lock-btn').addEventListener('click', async (e) => {
    const lock = !state.status.locked;
    if (lock && !confirm('Lock the booth? Guests will see “The booth is closed.” until it is unlocked.')) return;
    const r = await act(e.currentTarget, () => post('/api/admin/settings', { locked: lock }), lock ? 'Booth locked' : 'Booth unlocked');
    if (r) { state.settings = r.settings; await loadStatus(); }
  });

  $('#reload-kiosk').addEventListener('click', (e) => act(e.currentTarget, async () => {
    const r = await post('/api/admin/kiosk/reload');
    if (!r.screens) throw new Error('No booth screen is connected right now');
  }, 'Booth screen reloading'));

  const STATUS = { held: 'Waiting for approval', queued: 'Queued', printing: 'Printing', done: 'Printed', failed: 'Failed', cancelled: 'Cancelled' };
  function renderQueue() {
    const st = state.status;
    const held = st.queue.filter((j) => j.status === 'held').length;
    $('#queue-actions').innerHTML = (held ? `<button class="btn small primary" data-q="approve-all">Print all waiting (${held})</button>` : '') +
      (st.queue.length ? '<button class="btn small danger" data-q="clear">Clear queue</button>' : '');
    const recent = st.recentJobs.filter((j) => !['held', 'queued', 'printing'].includes(j.status)).slice(0, 8);
    const row = (j) => `<div class="job">
        <img src="/api/admin/photos/${esc(j.photoId)}/image" alt="" data-photo="${esc(j.photoId)}" loading="lazy">
        <div class="info"><span class="pill ${esc(j.status)}">${STATUS[j.status] || esc(j.status)}</span>
          <span class="muted">${tshort(j.createdAt)} · from ${esc(j.source)}</span>
          ${j.error ? `<div class="err">${esc(j.error)}</div>` : ''}</div>
        <div class="acts">
          ${j.status === 'held' ? `<button class="btn small primary" data-q="approve" data-job="${j.id}">Print</button>` : ''}
          ${['held', 'queued', 'printing'].includes(j.status) ? `<button class="btn small" data-q="cancel" data-job="${j.id}">Cancel</button>` : ''}
          ${['failed', 'cancelled'].includes(j.status) ? `<button class="btn small" data-q="retry" data-job="${j.id}">Retry</button>` : ''}
        </div></div>`;
    $('#queue').innerHTML = (st.queue.length ? st.queue.map(row).join('') : '<p class="empty">Nothing waiting to print.</p>') +
      (recent.length ? `<h3>Recent</h3>${recent.map(row).join('')}` : '');
  }
  $('#queue').addEventListener('click', queueClick);
  $('#queue-actions').addEventListener('click', queueClick);
  async function queueClick(e) {
    const img = e.target.closest('img[data-photo]');
    if (img) return openPhoto(img.dataset.photo);
    const b = e.target.closest('button[data-q]');
    if (!b) return;
    const q = b.dataset.q;
    await act(b, async () => {
      if (q === 'approve') await post(`/api/admin/print-jobs/${b.dataset.job}/approve`);
      if (q === 'cancel') await post(`/api/admin/print-jobs/${b.dataset.job}/cancel`);
      if (q === 'retry') await post(`/api/admin/print-jobs/${b.dataset.job}/retry`);
      if (q === 'clear') { if (!confirm('Cancel everything waiting to print?')) return; await post('/api/admin/print-queue/clear'); }
      if (q === 'approve-all') for (const j of state.status.queue.filter((x) => x.status === 'held')) await post(`/api/admin/print-jobs/${j.id}/approve`);
      await loadStatus();
    });
  }

  // ------------------------------------------------------------ activity feed
  async function loadEvents() { state.events = await api('/api/admin/events?limit=500'); renderFeed(); }
  const CATS = {
    error: (e) => e.level === 'error',
    photo: (e) => /^(photo_taken|discarded|restored)/.test(e.type),
    print: (e) => /^print|^printer|^agent/.test(e.type),
    email: (e) => /^email/.test(e.type),
    qr: (e) => /^(qr_|download)/.test(e.type),
    system: (e) => /^(kiosk|server|settings|admin|staff|message|camera|booth)/.test(e.type),
  };
  function setFilter(f) {
    state.filter = f;
    $$('#feed-filter button').forEach((b) => b.classList.toggle('on', b.dataset.f === f));
    renderFeed();
  }
  $('#feed-filter').addEventListener('click', (e) => { const b = e.target.closest('button[data-f]'); if (b) setFilter(b.dataset.f); });
  const pass = (ev) => state.filter === 'all' || (CATS[state.filter] && CATS[state.filter](ev));
  function feedItem(ev, isNew) {
    const tag = ev.type.replace(/_/g, ' ');
    const link = ev.photoId ? ` <a href="#" data-photo="${esc(ev.photoId)}">view photo</a>` : '';
    return `<li class="lvl-${esc(ev.level)}${isNew ? ' new' : ''}"><time>${tm(ev.at)}</time><div class="msg"><span class="tag">${esc(tag)}</span>${esc(ev.message)}${link}</div></li>`;
  }
  function renderFeed() {
    const list = state.events.filter(pass).slice(0, 400);
    $('#feed').innerHTML = list.length ? list.map((e) => feedItem(e)).join('') : '<li class="empty">Nothing here yet.</li>';
  }
  function addFeedItem(ev, isNew) {
    if (state.view !== 'activity' || !pass(ev)) return;
    const f = $('#feed');
    const empty = $('.empty', f);
    if (empty) empty.remove();
    f.insertAdjacentHTML('afterbegin', feedItem(ev, isNew));
  }
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-photo]');
    if (a) { e.preventDefault(); openPhoto(a.dataset.photo); }
  });

  // ------------------------------------------------------------ photos
  async function loadPhotos() {
    try { state.photos = await api(`/api/admin/photos?show=${state.photoFilter}`); } catch (e) { return toast(e.message, 'bad'); }
    renderPhotos();
  }
  $('#photo-filter').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-f]');
    if (!b) return;
    state.photoFilter = b.dataset.f;
    $$('#photo-filter button').forEach((x) => x.classList.toggle('on', x === b));
    loadPhotos();
  });
  $('#photo-search').addEventListener('input', renderPhotos);
  function renderPhotos() {
    const q = $('#photo-search').value.trim().toLowerCase();
    const list = state.photos.filter((p) => !q || p.emails.some((m) => m.to.toLowerCase().includes(q)));
    $('#photos').innerHTML = list.length ? list.map((p) => {
      const sent = p.emails.filter((m) => m.ok).length;
      const failed = p.emails.filter((m) => !m.ok).length;
      const printed = p.prints.filter((r) => ['done', 'sent'].includes(r.status)).length;
      return `<button class="ph ${p.discarded ? 'discarded' : ''}" data-id="${esc(p.id)}">
        <img src="${esc(p.thumb)}" alt="" loading="lazy">
        <div class="meta"><span>${tshort(p.createdAt)} · ${p.kind === 'strip' ? 'Strip' : p.kind === 'single' ? 'Single' : 'Photo'}</span>
          <span class="icons">
            ${printed ? `<span class="pill ok">🖨 ${printed}</span>` : ''}
            ${sent ? `<span class="pill ok">✉ ${sent}</span>` : ''}
            ${failed ? `<span class="pill bad">✉ ${failed} failed</span>` : ''}
            ${p.views ? `<span class="pill">QR ${p.views}</span>` : ''}
            ${p.discarded ? '<span class="pill warn">discarded</span>' : ''}
          </span></div></button>`;
    }).join('') : '<p class="empty">No photos yet.</p>';
  }
  $('#photos').addEventListener('click', (e) => { const b = e.target.closest('.ph'); if (b) openPhoto(b.dataset.id); });

  async function openPhoto(id, refresh) {
    let p;
    try { p = await api(`/api/admin/photos/${id}`); } catch (e) { return toast(e.message, 'bad'); }
    state.drawer = id;
    const emails = p.emails.length ? `<ul class="hist">${p.emails.slice().reverse().map((m) =>
      `<li><span class="pill ${m.ok ? 'ok' : 'bad'}">${m.ok ? 'sent' : 'failed'}</span> <b>${esc(m.to)}</b> <span class="muted">${tshort(m.at)} · ${esc(m.source || '')}</span>${m.error ? `<span class="err">${esc(m.error)}</span>` : ''}</li>`).join('')}</ul>` : '<p class="muted">Not emailed.</p>';
    const prints = p.prints.length ? `<ul class="hist">${p.prints.slice().reverse().map((r) =>
      `<li><span class="pill ${esc(r.status)}">${esc(STATUS[r.status] || r.status)}</span> <span class="muted">${tshort(r.at)} · ${esc(r.mode)} · ${esc(r.source || '')}</span>${r.error ? `<span class="err">${esc(r.error)}</span>` : ''}</li>`).join('')}</ul>` : '<p class="muted">Not printed.</p>';
    $('#drawer-body').innerHTML = `
      <img class="d-img" src="${esc(p.image)}" alt="">
      <div class="d-qr">
        <img src="${p.qr}" alt="QR code">
        <div><div class="muted">Guest download link</div><a href="${esc(p.viewUrl)}" target="_blank" rel="noopener">${esc(p.viewUrl)}</a>
          <div class="row gap wrap" style="margin-top:8px">
            <button class="btn small" data-d="copy">Copy link</button>
            <a class="btn small" href="${esc(p.image)}" download="photobooth-${esc(p.id)}.jpg">Download</a>
          </div></div>
      </div>
      <dl class="kv">
        <dt>Taken</dt><dd>${new Date(p.createdAt).toLocaleString()}</dd>
        <dt>Type</dt><dd>${p.kind === 'strip' ? 'Strip of 4' : p.kind === 'single' ? 'Single' : 'Photo'}</dd>
        <dt>QR shown</dt><dd>${p.qrShown || 0}× on the booth · page opened ${p.views || 0}× · downloaded ${p.downloads || 0}×</dd>
        <dt>Status</dt><dd>${p.discarded ? '<span class="pill warn">Discarded</span>' : '<span class="pill ok">Kept</span>'}</dd>
        <dt>ID</dt><dd class="muted">${esc(p.id)}</dd>
      </dl>
      <h3>Emails</h3>${emails}
      <div class="row gap wrap"><input id="d-email" type="email" placeholder="Send to…" style="flex:1 1 200px;width:auto"><button class="btn primary" data-d="email">Send</button></div>
      <h3>Prints</h3>${prints}
      <div class="row gap wrap">
        ${p.discarded ? '<button class="btn" data-d="restore">Restore photo</button>' : '<button class="btn primary" data-d="print">Print now</button><button class="btn danger" data-d="discard">Discard</button>'}
      </div>`;
    if (!refresh) $('#drawer').classList.remove('hidden');
  }
  $('#drawer-close').addEventListener('click', closeDrawer);
  $('#drawer').addEventListener('click', (e) => { if (e.target.id === 'drawer') closeDrawer(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(); });
  function closeDrawer() { $('#drawer').classList.add('hidden'); state.drawer = null; }
  $('#drawer-body').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-d]');
    if (!b) return;
    const id = state.drawer;
    const d = b.dataset.d;
    if (d === 'copy') { const a = $('#drawer-body .d-qr a'); navigator.clipboard.writeText(a.href).then(() => toast('Link copied', 'ok'), () => toast(a.href)); return; }
    if (d === 'email') {
      const to = $('#d-email').value.trim();
      await act(b, () => post(`/api/admin/photos/${id}/email`, { to }), `Sent to ${to}`);
    }
    if (d === 'print') {
      const r = await act(b, () => post(`/api/admin/photos/${id}/print`));
      if (r) toast(r.agentOnline ? 'Sent to the printer queue' : 'Queued — but the print agent is offline', r.agentOnline ? 'ok' : 'bad');
    }
    if (d === 'discard') { if (!confirm('Discard this photo? Its QR link will stop working. You can restore it later.')) return; await act(b, () => post(`/api/admin/photos/${id}/discard`), 'Photo discarded'); }
    if (d === 'restore') await act(b, () => post(`/api/admin/photos/${id}/restore`), 'Photo restored');
    openPhoto(id, true);
    loadStatus();
    if (state.view === 'photos') loadPhotos();
  });

  // ------------------------------------------------------------ messages
  function renderMessages() { renderMessageList(); updatePreview(); }
  function renderMessageList() {
    const list = (state.status && state.status.messages) || [];
    $('#msg-list').innerHTML = list.length ? list.map((m) => `<div class="msg-item">
        <span class="pill ${m.tone === 'warning' ? 'bad' : m.tone === 'success' ? 'ok' : ''}">${m.pinned ? 'Pinned' : `until ${tshort(m.expiresAt)}`}</span>
        <span class="t">${esc(m.text)}</span>
        <button class="btn small danger" data-mid="${esc(m.id)}">Remove</button></div>`).join('') : '<p class="empty">No messages on the booth screen.</p>';
  }
  function updatePreview() {
    const p = $('#msg-preview');
    p.textContent = $('#msg-text').value.trim() || 'Preview of your message';
    p.className = `preview-banner ${$('#msg-tone').value}`;
  }
  $('#msg-text').addEventListener('input', updatePreview);
  $('#msg-tone').addEventListener('change', updatePreview);
  $('#msg-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const minutes = Number($('#msg-dur').value);
    const r = await act(e.submitter, () => post('/api/admin/messages', { text: $('#msg-text').value, tone: $('#msg-tone').value, minutes, pinned: !minutes }), 'Message is on the booth screen');
    if (r) { $('#msg-text').value = ''; updatePreview(); await loadStatus(); renderMessageList(); }
  });
  $('#msg-list').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-mid]');
    if (!b) return;
    await act(b, () => api(`/api/admin/messages/${b.dataset.mid}`, { method: 'DELETE' }), 'Message removed');
    await loadStatus(); renderMessageList();
  });

  // ------------------------------------------------------------ settings
  async function loadSettings() {
    const r = await api('/api/admin/settings');
    state.settings = r.settings;
    state.smtp = r.smtp;
  }
  function renderSettings() {
    const s = state.settings;
    if (!s) return;
    featureSwitches($('#feat'), s.features);
    $$('#timers input').forEach((i) => { i.checked = s.timers.includes(Number(i.value)); });
    $('#set-mirror').checked = s.mirror;
    $('#set-idle').value = s.idleSeconds;
    $('#set-maxprints').value = s.maxPrintsPerPhoto;
    $('#set-hold').checked = s.holdPrints;
    const m = state.smtp || {};
    $('#smtp-host').value = m.host || '';
    $('#smtp-port').value = m.port || '';
    $('#smtp-secure').value = String(Boolean(m.secure));
    $('#smtp-user').value = m.user || '';
    $('#smtp-pass').value = '';
    $('#smtp-pass').placeholder = m.hasPass ? '(saved — leave blank to keep)' : '(none)';
    $('#smtp-fromname').value = m.fromName || '';
    $('#smtp-subject').value = m.subject || '';
    $('#smtp-text').value = m.text || '';
    renderSmtpHealth();
  }
  function renderSmtpHealth() {
    const e = state.status && state.status.email;
    const el = $('#smtp-health');
    if (!e) return;
    const h = e.health;
    el.className = `pill ${!e.configured ? 'warn' : h.ok ? 'ok' : h.ok === false ? 'bad' : 'warn'}`;
    el.textContent = !e.configured ? 'Not set up' : h.ok ? 'Working' : h.ok === false ? 'Problem' : 'Not checked';
  }
  $('#timers').addEventListener('change', async () => {
    const timers = $$('#timers input').filter((i) => i.checked).map((i) => Number(i.value));
    const r = await act(null, () => post('/api/admin/settings', { timers }), 'Timers saved');
    if (r) state.settings = r.settings; else renderSettings();
  });
  $('#set-mirror').addEventListener('change', async (e) => {
    const r = await act(null, () => post('/api/admin/settings', { mirror: e.target.checked }), 'Saved');
    if (r) state.settings = r.settings;
  });
  $('#set-idle').addEventListener('change', async (e) => {
    const r = await act(null, () => post('/api/admin/settings', { idleSeconds: e.target.value }), 'Saved');
    if (r) state.settings = r.settings;
  });
  $('#save-print').addEventListener('click', async (e) => {
    const r = await act(e.currentTarget, () => post('/api/admin/settings', {
      maxPrintsPerPhoto: $('#set-maxprints').value, holdPrints: $('#set-hold').checked,
    }), 'Printing settings saved');
    if (r) { state.settings = r.settings; loadStatus(); }
  });
  $('#smtp-port').addEventListener('change', () => {
    const p = Number($('#smtp-port').value);
    if (p === 465) $('#smtp-secure').value = 'true';
    if ([25, 587, 2525].includes(p)) $('#smtp-secure').value = 'false';
  });
  $('#smtp-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await act(e.submitter, () => post('/api/admin/settings', { smtp: {
      host: $('#smtp-host').value.trim(), port: $('#smtp-port').value, secure: $('#smtp-secure').value,
      user: $('#smtp-user').value.trim(), pass: $('#smtp-pass').value,
      fromName: $('#smtp-fromname').value, subject: $('#smtp-subject').value, text: $('#smtp-text').value,
    } }), 'Email settings saved — checking the connection…');
    if (r) { state.settings = r.settings; state.smtp = r.smtp; renderSettings(); setTimeout(testSmtp, 300); }
  });
  $('#smtp-reset').addEventListener('click', async (e) => {
    if (!confirm('Forget the email settings saved here and go back to the .env file values?')) return;
    const r = await act(e.currentTarget, () => post('/api/admin/settings', { smtp: { reset: true } }), 'Back to .env settings');
    if (r) { state.smtp = r.smtp; renderSettings(); }
  });
  async function testSmtp(btn) {
    const out = $('#smtp-result');
    out.className = 'result';
    out.textContent = 'Testing…';
    const r = await act(btn, () => post('/api/admin/smtp/test'));
    if (r) { out.className = `result ${r.ok ? 'ok' : 'bad'}`; out.textContent = r.ok ? '✓ ' + r.message : '✕ ' + r.message; }
    else out.textContent = '';
    loadStatus().then(renderSmtpHealth);
  }
  $('#smtp-test').addEventListener('click', (e) => testSmtp(e.currentTarget));
  $('#smtp-send').addEventListener('click', async (e) => {
    const out = $('#smtp-result');
    out.className = 'result';
    out.textContent = 'Sending…';
    const r = await act(e.currentTarget, () => post('/api/admin/smtp/send-test', { to: $('#smtp-to').value.trim() }));
    if (r) { out.className = `result ${r.ok ? 'ok' : 'bad'}`; out.textContent = (r.ok ? '✓ ' : '✕ ') + r.message; }
    else out.textContent = '';
    loadStatus().then(renderSmtpHealth);
  });

  // refresh relative times
  setInterval(() => { if (state.status && state.view === 'overview') renderStatus(); }, 15000);

  // for the design editor (design.js)
  window.Admin = { api, post, act, toast, esc, getSettings: () => state.settings, setSettings: (s) => { state.settings = s; } };

  boot();
})();
