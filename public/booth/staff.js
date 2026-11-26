/*
 * Staff panel on the booth screen.
 * Tap the word "Booth" in the title three times -> PIN pad -> print queue, recent photos,
 * and the full admin panel.
 */
(function () {
  const $ = (s) => document.querySelector(s);
  let ctx;                 // { api, postJson, toast, isBusy }
  let pin = '';
  let pinLength = 4;
  let refreshTimer = null;
  let tab = 'queue';
  let pinMode = 'staff';   // 'staff' = open staff panel, 'unlock' = reopen a closed booth

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const time = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const staffPost = (url, body) => ctx.api(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Staff': '1' }, body: JSON.stringify(body || {}),
  });

  function init(c) {
    ctx = c;
    let taps = 0;
    let tapTimer;
    $('#brand-word').addEventListener('click', () => {
      taps += 1;
      clearTimeout(tapTimer);
      tapTimer = setTimeout(() => { taps = 0; }, 1500);
      if (taps >= 3) { taps = 0; openPin(); }
    });
    ctx.api('/api/config').then((cfg) => { if (cfg.staffPinLength) pinLength = cfg.staffPinLength; }).catch(() => {});

    // PIN pad
    $('#pinpad').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const k = b.dataset.k;
      if (k === 'back') pin = pin.slice(0, -1);
      else if (k === 'cancel') return closePin();
      else if (pin.length < 12) pin += k;
      renderPin();
      if (pin.length >= pinLength && k !== 'back') submitPin();
    });

    $('#staff-close').addEventListener('click', closeStaff);
    $('#staff-lock').addEventListener('click', async () => {
      try {
        await staffPost('/api/admin/settings', { locked: true });
        closeStaff();
        window.BoothApp.setLocked(true);
      } catch (e) { ctx.toast(e.message, 4000); }
    });
    $('#staff-tabs').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-tab]');
      if (b) showTab(b.dataset.tab);
    });
    $('#staff').addEventListener('click', onAction);
    $('#staff').addEventListener('change', onToggle);
  }

  // ------------------------------------------------------------ PIN
  function openPin(mode = 'staff') {
    pinMode = mode;
    $('#pin-title').innerHTML = mode === 'unlock' ? 'Unlock the <em>booth</em>' : 'Staff <em>access</em>';
    pin = '';
    renderPin();
    $('#pin-msg').textContent = '';
    $('#pin').classList.remove('hidden');
    window.BoothApp.setStaffOpen(true);
  }
  function closePin() {
    $('#pin').classList.add('hidden');
    if ($('#staff').classList.contains('hidden')) window.BoothApp.setStaffOpen(false);
  }
  function renderPin() {
    const n = Math.max(pinLength, pin.length);
    $('#pin-dots').innerHTML = Array.from({ length: n }, (_, i) => `<span class="${i < pin.length ? 'on' : ''}"></span>`).join('');
  }
  async function submitPin() {
    const tryPin = pin;
    try {
      if (pinMode === 'unlock') {
        await ctx.postJson('/api/booth/unlock', { pin: tryPin });
        $('#pin').classList.add('hidden');
        window.BoothApp.setLocked(false);
        window.BoothApp.setStaffOpen(false);
        return;
      }
      await ctx.postJson('/api/staff/unlock', { pin: tryPin });
      $('#pin').classList.add('hidden');
      openStaff();
    } catch (e) {
      pin = '';
      renderPin();
      $('#pin-msg').textContent = e.message;
      const box = $('#pin .pin-box');
      box.classList.remove('shake'); void box.offsetWidth; box.classList.add('shake');
    }
  }

  // ------------------------------------------------------------ staff panel
  function openStaff() {
    $('#staff').classList.remove('hidden');
    window.BoothApp.setStaffOpen(true);
    showTab('queue');
  }
  function closeStaff() {
    $('#staff').classList.add('hidden');
    clearInterval(refreshTimer);
    window.BoothApp.setStaffOpen(false);
  }
  function showTab(t) {
    // Admin panel opens full screen in this window (it has a "Back to booth" button).
    if (t === 'admin') { location.href = '/remote-admin?from=booth'; return; }
    tab = t;
    document.querySelectorAll('#staff-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
    document.querySelectorAll('#staff .staff-pane').forEach((p) => p.classList.toggle('hidden', p.dataset.pane !== t));
    clearInterval(refreshTimer);
    if (t === 'queue') { loadQueue(); refreshTimer = setInterval(loadQueue, 3000); }
    if (t === 'photos') loadPhotos();
  }

  function printerLine(st) {
    const a = st.agent || {};
    if (!a.online) return { cls: 'bad', text: 'Print agent is not running — start booth-pc\\Start-Booth.bat (prints go through Chrome meanwhile)' };
    const p = a.printer;
    if (!p || !p.found) return { cls: 'bad', text: (p && p.detail) || 'No Windows default printer' };
    const ok = /^(normal|idle|printing)$/i.test(p.status);
    return { cls: ok ? 'ok' : 'bad', text: `${p.name}: ${p.status}${p.detail ? ' — ' + p.detail : ''}` };
  }

  function paperLine(pp) {
    if (!pp || pp.remaining === null || pp.remaining === undefined) return '';
    const cls = pp.remaining === 0 ? 'bad' : pp.remaining <= pp.warnAt ? 'warn' : 'ok';
    const text = pp.remaining === 0 ? 'Paper: counter is at 0. Load a new pack.' : `Paper: ${pp.remaining} of ${pp.total || '?'} sheets left`;
    return `<div class="printer-line ${cls} paper-line"><span>${esc(text)}</span>
      ${pp.total ? `<button class="sbtn" data-act="refill">New pack loaded (${pp.total})</button>` : ''}</div>`;
  }

  const STATUS_LABEL = { held: 'Waiting for you', queued: 'Queued', printing: 'Printing', done: 'Printed', failed: 'Failed', cancelled: 'Cancelled' };

  function jobRow(j, inQueue) {
    const actions = [];
    if (j.status === 'held') actions.push(`<button class="sbtn primary" data-act="approve" data-job="${j.id}">Print</button>`);
    if (['held', 'queued', 'printing'].includes(j.status)) actions.push(`<button class="sbtn" data-act="cancel" data-job="${j.id}">Cancel</button>`);
    if (!inQueue && ['failed', 'cancelled', 'done'].includes(j.status)) actions.push(`<button class="sbtn" data-act="retry" data-job="${j.id}">${j.status === 'done' ? 'Print again' : 'Retry'}</button>`);
    return `<div class="job">
      <img src="/api/admin/photos/${esc(j.photoId)}/image" alt="">
      <div class="job-info">
        <div><span class="pill ${esc(j.status)}">${STATUS_LABEL[j.status] || esc(j.status)}</span> <span class="muted">${time(j.createdAt)} · ${esc(j.source)}</span></div>
        ${j.error ? `<div class="err">${esc(j.error)}</div>` : ''}
      </div>
      <div class="job-actions">${actions.join('')}</div>
    </div>`;
  }

  async function loadQueue() {
    let st;
    try { st = await ctx.api('/api/admin/status'); } catch (e) {
      $('#staff-queue').innerHTML = `<p class="err">${esc(e.message)}</p>`;
      if (/sign in/i.test(e.message)) closeStaff();
      return;
    }
    const pl = printerLine(st);
    const held = st.queue.filter((j) => j.status === 'held').length;
    const recent = st.recentJobs.filter((j) => !['held', 'queued', 'printing'].includes(j.status));
    $('#staff-queue').innerHTML = `
      ${st.outOfPaper && st.outOfPaper.reason ? `<div class="printer-line bad">${esc(st.outOfPaper.reason)}${st.outOfPaper.maintenance ? ' — the booth shows “Maintenance needed” until paper is back' : st.outOfPaper.hidePrint ? ' — the Print button is hidden' : ''}. Load paper, then press “New pack loaded”.</div>` : ''}
      <div class="printer-line ${pl.cls}">${esc(pl.text)}</div>
      ${paperLine(st.paper)}
      <div class="toggles">
        <label class="switch"><input type="checkbox" data-set="print" ${st.features.print ? 'checked' : ''}><span></span> Printing on</label>
        <label class="switch"><input type="checkbox" data-set="holdPrints" ${st.holdPrints ? 'checked' : ''}><span></span> Hold prints until I press Print</label>
      </div>
      <div class="sec-head"><h4>Print queue (${st.queue.length})</h4>
        ${held ? `<button class="sbtn primary" data-act="approve-all">Print all waiting (${held})</button>` : ''}
        ${st.queue.length ? '<button class="sbtn" data-act="clear">Clear queue</button>' : ''}</div>
      ${st.queue.length ? st.queue.map((j) => jobRow(j, true)).join('') : '<p class="muted">Nothing waiting to print.</p>'}
      <div class="sec-head"><h4>Recent prints</h4></div>
      ${recent.length ? recent.map((j) => jobRow(j, false)).join('') : '<p class="muted">No prints yet.</p>'}`;
  }

  async function loadPhotos() {
    $('#staff-photos').innerHTML = '<p class="muted">Loading…</p>';
    try {
      const list = (await ctx.api('/api/admin/photos?show=kept')).slice(0, 40);
      $('#staff-photos').innerHTML = list.length ? `<div class="sgrid">${list.map((p) => {
        const printed = p.prints.filter((r) => ['done', 'sent'].includes(r.status)).length;
        return `<div class="scard">
          <img src="${esc(p.thumb)}" alt="">
          <div class="muted">${time(p.createdAt)} · ${p.kind === 'strip' ? 'Strip' : 'Single'}${printed ? ` · printed ${printed}×` : ''}</div>
          <button class="sbtn primary" data-act="print-photo" data-photo="${esc(p.id)}">Print</button>
        </div>`;
      }).join('')}</div>` : '<p class="muted">No photos yet.</p>';
    } catch (e) {
      $('#staff-photos').innerHTML = `<p class="err">${esc(e.message)}</p>`;
    }
  }

  async function onAction(e) {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    b.disabled = true;
    try {
      if (act === 'approve') await staffPost(`/api/admin/print-jobs/${b.dataset.job}/approve`);
      if (act === 'cancel') await staffPost(`/api/admin/print-jobs/${b.dataset.job}/cancel`);
      if (act === 'retry') await staffPost(`/api/admin/print-jobs/${b.dataset.job}/retry`);
      if (act === 'clear') await staffPost('/api/admin/print-queue/clear');
      if (act === 'refill') { await staffPost('/api/admin/paper', { refill: true }); ctx.toast('Paper count reset'); }
      if (act === 'approve-all') {
        const st = await ctx.api('/api/admin/status');
        for (const j of st.queue.filter((x) => x.status === 'held')) await staffPost(`/api/admin/print-jobs/${j.id}/approve`);
      }
      if (act === 'print-photo') {
        const r = await staffPost(`/api/admin/photos/${b.dataset.photo}/print`);
        ctx.toast(r.agentOnline ? 'Sent to the printer' : 'Queued — the print agent is offline', 3000);
      }
      if (tab === 'queue') loadQueue();
    } catch (err) {
      ctx.toast(err.message, 4000);
    } finally {
      b.disabled = false;
    }
  }

  async function onToggle(e) {
    const input = e.target.closest('input[data-set]');
    if (!input) return;
    const key = input.dataset.set;
    const body = key === 'print' ? { features: { print: input.checked } } : { [key]: input.checked };
    try { await staffPost('/api/admin/settings', body); ctx.toast('Saved'); } catch (err) { ctx.toast(err.message, 4000); input.checked = !input.checked; }
    loadQueue();
  }

  window.BoothStaff = { init, openPin };
})();
