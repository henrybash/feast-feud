(function () {
  const $ = (s) => document.querySelector(s);

  // ---------- password page
  const login = $('#login');
  if (login) {
    login.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = login.querySelector('button');
      btn.disabled = true;
      $('#err').textContent = '';
      try {
        const r = await fetch('login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: $('#pw').value }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'Something went wrong');
        location.reload();
      } catch (err) {
        $('#err').textContent = err.message;
        btn.disabled = false;
        $('#pw').select();
      }
    });
    return;
  }

  // ---------- gallery
  const grid = $('#grid');
  if (!grid) return;
  let photos = [];
  let collages = [];
  let shown = [];
  let filter = 'all';
  let at = -1;

  const when = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  async function load() {
    try {
      const r = await fetch('api/photos');
      if (r.status === 401) return location.reload();
      const j = await r.json();
      photos = j.photos || [];
      collages = (j.collages || []).map((c) => ({ ...c, kind: 'collage' }));
      renderFeatured();
      const kinds = new Set(photos.map((p) => p.kind));
      $('#filter').classList.toggle('hidden', !(kinds.has('strip') && kinds.has('single')));
      render();
    } catch (_) {
      grid.innerHTML = '<p class="empty">Couldn’t load the photos. Refresh to try again.</p>';
    }
  }

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function renderFeatured() {
    const f = $('#featured');
    f.classList.toggle('hidden', !collages.length);
    f.classList.toggle('one', collages.length === 1);
    f.innerHTML = collages.map((c, i) => `<button class="tile" data-c="${i}" aria-label="Open ${esc(c.name)}" style="aspect-ratio:${c.w && c.h ? `${c.w}/${c.h}` : 'auto'}">
      <img src="${esc(c.src)}" alt="${esc(c.name)}" decoding="async"><span class="tag">${collages.length > 1 ? esc(c.name) : 'Collage'}</span></button>`).join('');
  }
  $('#featured').addEventListener('click', (e) => {
    const t = e.target.closest('[data-c]');
    if (t) { shown = collages.concat(photos.filter((p) => filter === 'all' || p.kind === filter)); open(Number(t.dataset.c)); }
  });

  function render() {
    shown = photos.filter((p) => filter === 'all' || p.kind === filter);
    $('#count').textContent = `${photos.length} photo${photos.length === 1 ? '' : 's'}`;
    $('#zip').classList.toggle('hidden', !photos.length);
    if (!shown.length) {
      grid.innerHTML = `<p class="empty">${photos.length ? 'Nothing here.' : 'No photos yet. Check back after the party!'}</p>`;
      return;
    }
    const aspect = (p) => (p.kind === 'strip' ? 1 / 3 : p.w && p.h ? p.w / p.h : 3 / 2);
    grid.innerHTML = shown.map((p, i) => { const a = aspect(p).toFixed(4); return `<button class="tile ${p.kind === 'strip' ? 'strip' : ''}" data-i="${i}" aria-label="Open photo ${i + 1}" style="aspect-ratio:${a};flex:${(a * 100).toFixed(2)} 1 calc(${a} * var(--row))">
      <img src="${p.src}" alt="" loading="lazy" decoding="async"></button>`; }).join('');
  }

  $('#filter').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-k]');
    if (!b) return;
    filter = b.dataset.k;
    document.querySelectorAll('#filter button').forEach((x) => x.classList.toggle('on', x === b));
    render();
  });
  grid.addEventListener('click', (e) => {
    const t = e.target.closest('.tile');
    if (t) { shown = photos.filter((p) => filter === 'all' || p.kind === filter); open(Number(t.dataset.i)); }
  });

  // ---------- lightbox
  const lb = $('#lb');
  let lastFocus = null;
  function open(i) {
    at = (i + shown.length) % shown.length;
    const p = shown[at];
    $('#lb-box').classList.toggle('strip', p.kind === 'strip');
    $('#lb-img').src = p.src;
    $('#lb-img').alt = `Photo ${at + 1}`;
    $('#lb-cap').textContent = `${at + 1} of ${shown.length} · ${when(p.createdAt)}`;
    $('#lb-full').href = `${p.src}?dl=1`;
    $('#lb-full').classList.toggle('hidden', p.kind !== 'strip');
    $('#lb-save').textContent = p.kind === 'strip' ? 'Save strip' : p.kind === 'collage' ? 'Save collage' : 'Save photo';
    if (p.kind === 'collage') $('#lb-cap').textContent = p.name;
    if (lb.classList.contains('hidden')) { lastFocus = document.activeElement; lb.classList.remove('hidden'); $('#lb-close').focus(); }
    document.body.style.overflow = 'hidden';
  }
  function close() {
    lb.classList.add('hidden');
    document.body.style.overflow = '';
    if (lastFocus) lastFocus.focus();
  }
  $('#lb-close').addEventListener('click', close);
  $('#lb-prev').addEventListener('click', () => open(at - 1));
  $('#lb-next').addEventListener('click', () => open(at + 1));
  lb.addEventListener('click', (e) => { if (e.target === lb) close(); });
  document.addEventListener('keydown', (e) => {
    if (lb.classList.contains('hidden')) return;
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowLeft') open(at - 1);
    if (e.key === 'ArrowRight') open(at + 1);
  });
  let touchX = null;
  lb.addEventListener('touchstart', (e) => { touchX = e.touches[0].clientX; }, { passive: true });
  lb.addEventListener('touchend', (e) => {
    if (touchX === null) return;
    const dx = e.changedTouches[0].clientX - touchX;
    if (Math.abs(dx) > 50) open(at + (dx < 0 ? 1 : -1));
    touchX = null;
  });

  // Save: strips are printed two to a sheet, so save just one strip.
  $('#lb-save').addEventListener('click', async () => {
    const p = shown[at];
    const btn = $('#lb-save');
    btn.disabled = true;
    try {
      let blob;
      if (p.kind === 'strip') {
        const img = $('#lb-img');
        if (!img.complete) await new Promise((r) => { img.onload = r; });
        const c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth / 2);
        c.height = img.naturalHeight;
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height, 0, 0, c.width, c.height);
        blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.93));
      } else {
        blob = await (await fetch(p.src)).blob();
      }
      const file = new File([blob], `${p.kind === 'collage' ? 'collage' : 'photo'}-${p.id}.jpg`, { type: 'image/jpeg' });
      // phones: share sheet ("Save image"); computers: download
      if (navigator.canShare && navigator.canShare({ files: [file] }) && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)) {
        await navigator.share({ files: [file] }).catch(() => {});
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = file.name;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      }
    } finally { btn.disabled = false; }
  });

  load();
})();
