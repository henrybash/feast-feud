/*
 * Galleries tab: host galleries (one per party) and the collage builder.
 * Steps: 1 Party · 2 Theme · 3 Photos · 4 Collage · 5 Share
 */
(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const A = () => window.Admin;
  const T = window.PartyTheme;
  const C = window.Collage;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const root = () => $('#host');

  const STEPS = [['party', 'Party'], ['theme', 'Theme'], ['photos', 'Photos'], ['collage', 'Collage'], ['share', 'Share']];
  const state = { list: [], days: [], g: null, step: 'party', photos: [], builder: null, imgs: new Map() };

  // ------------------------------------------------------------ helpers
  const api = (u, o) => A().api(u, o);
  const post = (u, b) => A().post(u, b);
  const del = (u) => api(u, { method: 'DELETE' });
  const toast = (m, k, ms) => A().toast(m, k, ms);
  const pad = (n) => String(n).padStart(2, '0');
  const toLocal = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const niceDay = (t) => new Date(t).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  const niceTime = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const longDate = (t) => new Date(t).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  const galleryUrl = (g) => `${location.origin}/g/${g.slug}/`;
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  async function copy(text, what) {
    try { await navigator.clipboard.writeText(text); toast(`${what} copied`, 'ok', 1800); } catch (_) { toast('Copy failed. Select the text and copy it.', 'bad'); }
  }

  // all theme fonts, once (for the font menus and collage previews)
  let fontsLinked = false;
  function linkFonts() {
    if (fontsLinked) return;
    fontsLinked = true;
    const l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = T.googleUrl(T.FONTS.map((f) => f[0]));
    document.head.appendChild(l);
  }

  function loadImg(id) {
    if (!state.imgs.has(id)) {
      state.imgs.set(id, new Promise((resolve) => {
        const img = new Image();
        img.decoding = 'async';
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = `/api/admin/photos/${id}/image`;
      }));
    }
    return state.imgs.get(id);
  }
  // Is a 1200x1800 picture a strip sheet (the same strip twice, side by side) or a portrait single?
  function sheetType(img) {
    const W = img.naturalWidth, H = img.naturalHeight;
    if (!W || Math.abs(H / W - 1.5) > 0.02) return 'single';
    const c = document.createElement('canvas');
    c.width = 40; c.height = 60;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0, 40, 60);
    const d = x.getImageData(0, 0, 40, 60).data;
    let diff = 0;
    for (let y = 0; y < 60; y++) {
      for (let i = 0; i < 20; i++) {
        const a = (y * 40 + i) * 4, b = (y * 40 + i + 20) * 4;
        diff += Math.abs(d[a] - d[b]) + Math.abs(d[a + 1] - d[b + 1]) + Math.abs(d[a + 2] - d[b + 2]);
      }
    }
    return diff / (60 * 20 * 3) < 12 ? 'double' : 'single';
  }
  function applySheet(p, v) {
    p.checked = true;
    p.kind = v === 'double' ? 'strip' : p.w === 1800 && p.h === 1200 ? 'single' : 'photo';
  }
  // Look at any photo the server isn't sure about (once; the answer is saved on the photo).
  async function ensureChecked(list, el) {
    const todo = list.filter((p) => !p.checked);
    if (!todo.length) return;
    const total = todo.length;
    let done = 0;
    const results = {};
    const note = () => { el.innerHTML = `<div class="panel"><p class="muted">Checking which photos are strips and which are singles… ${done}/${total}</p></div>`; };
    note();
    const worker = async () => {
      while (todo.length) {
        const p = todo.shift();
        const img = await loadImg(p.id);
        if (img) { const v = sheetType(img); results[p.id] = v; applySheet(p, v); }
        done++; note();
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    if (Object.keys(results).length) await post('/api/admin/photo-sheets', { results }).catch(() => {});
  }

  // print size by kind (so shot tiles can be cut out with CSS before the image loads)
  const dims = (kind) => (kind === 'strip' ? { naturalWidth: 1200, naturalHeight: 1800 } : kind === 'single' ? { naturalWidth: 1800, naturalHeight: 1200 } : null);
  function cropStyle(p, part) {
    const d = dims(p.kind);
    if (!d) return `--src:url('${p.src}');background-size:cover;background-position:center;aspect-ratio:${p.w || 4}/${p.h || 3}`;
    const r = C.regionFor(d, part);
    const W = d.naturalWidth, H = d.naturalHeight;
    const bx = r.w >= W ? 0 : (r.x / (W - r.w)) * 100, by = r.h >= H ? 0 : (r.y / (H - r.h)) * 100;
    return `--src:url('${p.src}');background-size:${(W / r.w) * 100}% ${(H / r.h) * 100}%;background-position:${bx}% ${by}%;aspect-ratio:${r.w}/${r.h}`;
  }
  // lazy background images
  const io = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { e.target.style.backgroundImage = e.target.style.getPropertyValue('--src'); io.unobserve(e.target); }
  }, { rootMargin: '300px' }) : null;
  function lazy(container) {
    $$('[style*="--src"]', container).forEach((el) => { if (io) io.observe(el); else el.style.backgroundImage = el.style.getPropertyValue('--src'); });
  }

  // ------------------------------------------------------------ list
  async function show() {
    linkFonts();
    if (state.g) return renderEditor();
    root().innerHTML = '<div class="panel"><p class="muted">Loading…</p></div>';
    try {
      [state.list, state.days] = await Promise.all([api('/api/admin/galleries'), api('/api/admin/galleries/day-window')]);
    } catch (e) { root().innerHTML = `<div class="panel"><p class="err">${esc(e.message)}</p></div>`; return; }
    renderList();
  }

  function renderList() {
    const dayOpts = state.days.map((d) => `<option value="${d.day}">${esc(niceDay(d.first))} · ${d.count} photo${d.count === 1 ? '' : 's'} (${esc(niceTime(d.first))}–${esc(niceTime(d.last))})</option>`).join('');
    root().innerHTML = `
      <div class="panel host-new">
        <div class="panel-head"><h2>New host gallery</h2></div>
        <p class="muted">One gallery per party: the host gets a link and a passcode to see and download every photo, plus any collages you make.</p>
        <form id="hg-new" class="host-new-form">
          <label>Party name<input name="title" required maxlength="80" placeholder="Emily's 15th Birthday"></label>
          <label>Which photos <select name="day">${dayOpts || '<option value="">No photos yet</option>'}</select></label>
          <button class="btn primary" type="submit">Create gallery</button>
        </form>
      </div>
      <div class="panel">
        <div class="panel-head"><h2>Galleries</h2></div>
        ${state.list.length ? `<div class="host-cards">${state.list.map(card).join('')}</div>` : '<p class="muted">No galleries yet.</p>'}
      </div>`;
    $('#hg-new').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const day = state.days.find((d) => d.day === f.get('day'));
      const body = { title: f.get('title'), subtitle: day ? longDate(day.first) : '' };
      if (day) { body.from = day.first - 3600e3; body.to = day.last + 3600e3; } else { body.from = Date.now() - 6 * 3600e3; body.to = Date.now() + 6 * 3600e3; }
      const g = await A().act(e.submitter, () => post('/api/admin/galleries', body), 'Gallery created');
      if (g) openGallery(g, 'theme');
    });
    $$('[data-open]', root()).forEach((b) => b.addEventListener('click', () => openGallery(state.list.find((g) => g.id === b.dataset.open))));
  }

  function card(g) {
    const t = T.sanitize(g.theme);
    const cover = (g.collages || [])[0];
    return `<button class="host-card" data-open="${g.id}" style="--c-bg:${t.bg};--c-text:${t.text};--c-accent:${t.accent}">
      <div class="hc-cover">${cover ? `<img src="/api/admin/galleries/${g.id}/collages/${cover.id}.jpg?v=${cover.updatedAt || 0}" alt="" loading="lazy">` : `<span style="font-family:${esc(T.stack(t.titleFont))}">${esc(g.title)}</span>`}</div>
      <div class="hc-body">
        <b>${esc(g.title)}</b>
        <span class="muted">${g.photoCount} photos · ${(g.collages || []).length} collage${(g.collages || []).length === 1 ? '' : 's'}</span>
        <span class="pill ${g.enabled ? 'ok' : ''}">${g.enabled ? 'Shared' : 'Off'}</span>
      </div>
    </button>`;
  }

  function openGallery(g, step) {
    state.g = g;
    state.step = step || 'party';
    state.builder = null;
    state.photos = [];
    renderEditor();
  }

  // ------------------------------------------------------------ editor shell
  async function save(patch, quiet) {
    try {
      state.g = await post(`/api/admin/galleries/${state.g.id}`, patch);
      if (!quiet) toast('Saved', 'ok', 1200);
      return state.g;
    } catch (e) { toast(e.message, 'bad', 5000); return null; }
  }
  async function loadPhotos() { state.photos = await api(`/api/admin/galleries/${state.g.id}/photos`); }

  function renderEditor() {
    const g = state.g;
    const i = STEPS.findIndex(([k]) => k === state.step);
    root().innerHTML = `
      <div class="host-top">
        <button class="btn small ghost" id="hg-back">← All galleries</button>
        <h2 class="host-title">${esc(g.title)}</h2>
        <a class="btn small" href="${esc(galleryUrl(g))}" target="_blank" rel="noopener">Open gallery ↗</a>
      </div>
      <nav class="host-steps">${STEPS.map(([k, l], n) => `<button data-step="${k}" class="${k === state.step ? 'on' : ''} ${n < i ? 'done' : ''}"><span class="n">${n + 1}</span><span class="l">${l}</span></button>`).join('')}</nav>
      <div id="hg-pane" class="host-pane"></div>
      <div class="host-nav">
        ${i > 0 ? `<button class="btn" data-step="${STEPS[i - 1][0]}">← ${STEPS[i - 1][1]}</button>` : '<span></span>'}
        ${i < STEPS.length - 1 ? `<button class="btn primary" data-step="${STEPS[i + 1][0]}">Next: ${STEPS[i + 1][1]} →</button>` : ''}
      </div>`;
    $('#hg-back').addEventListener('click', () => { state.g = null; state.builder = null; show(); });
    $$('[data-step]', root()).forEach((b) => b.addEventListener('click', () => {
      if (state.builder && state.builder.dirty && !confirm('Leave the collage without saving it?')) return;
      state.step = b.dataset.step; state.builder = null; renderEditor(); window.scrollTo({ top: 0, behavior: 'smooth' });
    }));
    ({ party: stepParty, theme: stepTheme, photos: stepPhotos, collage: stepCollage, share: stepShare })[state.step]($('#hg-pane'));
  }

  // ------------------------------------------------------------ 1. party
  function stepParty(el) {
    const g = state.g;
    el.innerHTML = `
      <div class="panel">
        <div class="host-form">
          <label>Party name <input id="p-title" maxlength="80" value="${esc(g.title)}"></label>
          <label>Line under the name <span class="muted">(a date, a place, anything)</span><input id="p-sub" maxlength="120" value="${esc(g.subtitle)}" placeholder="November 8, 2026"></label>
          <label>Link <div class="host-link"><span class="muted">${esc(location.origin)}/g/</span><input id="p-slug" maxlength="50" value="${esc(g.slug)}"></div></label>
        </div>
        <h3>Which photos</h3>
        <p class="muted">Every booth photo taken between these times goes in the gallery (you can hide some in the Photos step).</p>
        <div class="host-form two">
          <label>From <input type="datetime-local" id="p-from" value="${toLocal(g.from)}"></label>
          <label>To <input type="datetime-local" id="p-to" value="${toLocal(g.to)}"></label>
        </div>
        <div class="host-days">${state.days.slice(0, 8).map((d) => `<button class="chip-btn" data-day="${d.day}">${esc(niceDay(d.first))} · ${d.count}</button>`).join('')}</div>
        <p class="host-count" id="p-count">${g.photoCount} photo${g.photoCount === 1 ? '' : 's'} in this gallery${g.hiddenCount ? ` (${g.hiddenCount} hidden)` : ''}</p>
      </div>`;
    const field = (id, key, conv) => $(id, el).addEventListener('change', async (e) => {
      const ng = await save({ [key]: conv ? conv(e.target.value) : e.target.value });
      if (ng) { e.target.value = key === 'from' || key === 'to' ? toLocal(ng[key]) : ng[key]; refreshCount(); $('.host-title').textContent = ng.title; }
    });
    field('#p-title', 'title'); field('#p-sub', 'subtitle'); field('#p-slug', 'slug');
    field('#p-from', 'from', (v) => new Date(v).getTime()); field('#p-to', 'to', (v) => new Date(v).getTime());
    $$('[data-day]', el).forEach((b) => b.addEventListener('click', async () => {
      const d = state.days.find((x) => x.day === b.dataset.day);
      const ng = await save({ from: d.first - 3600e3, to: d.last + 3600e3 });
      if (ng) { $('#p-from', el).value = toLocal(ng.from); $('#p-to', el).value = toLocal(ng.to); refreshCount(); }
    }));
    function refreshCount() { const x = state.g; $('#p-count', el).textContent = `${x.photoCount} photo${x.photoCount === 1 ? '' : 's'} in this gallery${x.hiddenCount ? ` (${x.hiddenCount} hidden)` : ''}`; }
  }

  // ------------------------------------------------------------ 2. theme
  function stepTheme(el) {
    const t = T.sanitize(state.g.theme);
    const fontOpts = (sel, kinds) => T.FONTS.filter((f) => kinds.includes(f[1])).map(([n]) => `<option ${n === sel ? 'selected' : ''} style="font-family:'${n}'">${n}</option>`).join('');
    const colour = (k, l) => `<label class="host-colour">${l}<span><input type="color" data-k="${k}" value="${t[k]}"><code>${t[k]}</code></span></label>`;
    el.innerHTML = `
      <div class="host-theme">
        <div class="panel">
          <h3>Start from</h3>
          <div class="host-presets">${T.PRESETS.map((p, i) => `<button class="host-preset" data-p="${i}" style="background:${p.t.bg};color:${p.t.text};border-color:${p.t.accent}">
            <b style="font-family:'${p.t.titleFont}'">${esc(p.name)}</b><span class="sw">${['text', 'accent', 'soft'].map((k) => `<i style="background:${p.t[k]}"></i>`).join('')}</span></button>`).join('')}</div>
          <h3>Colours</h3>
          <div class="host-colours">${colour('bg', 'Background')}${colour('card', 'Cards')}${colour('text', 'Text')}${colour('accent', 'Accent')}${colour('soft', 'Glow')}</div>
          <h3>Fonts</h3>
          <div class="host-form two">
            <label>Title <select data-k="titleFont">${fontOpts(t.titleFont, ['serif', 'cursive', 'sans-serif'])}</select></label>
            <label>Text <select data-k="bodyFont">${fontOpts(t.bodyFont, ['sans-serif', 'serif'])}</select></label>
          </div>
          <h3>Decoration</h3>
          <div class="chips host-deco">${Object.entries(T.DECOS).map(([k, l]) => `<button data-deco="${k}" class="${t.deco === k ? 'on' : ''}">${l}</button>`).join('')}</div>
          <p class="muted">Used on the gallery page and as the starting look for collages. Contrast check: <b id="t-contrast"></b></p>
        </div>
        <div class="panel host-preview">
          <div class="panel-head"><h2>Gallery preview</h2><span class="muted">what the host sees</span></div>
          <iframe id="t-frame" title="Gallery preview" src="${esc(galleryUrl(state.g))}"></iframe>
        </div>
      </div>`;
    const theme = { ...t };
    const contrast = () => {
      const c = T.contrast(theme.text, theme.bg);
      $('#t-contrast', el).textContent = c >= 4.5 ? `good (${c.toFixed(1)}:1)` : c >= 3 ? `OK for titles (${c.toFixed(1)}:1)` : `too low (${c.toFixed(1)}:1), pick a darker text or lighter background`;
    };
    contrast();
    const reload = debounce(() => { const f = $('#t-frame', el); if (f) f.src = galleryUrl(state.g) + '?t=' + Date.now(); }, 150);
    const persist = debounce(async () => { if (await save({ theme }, true)) reload(); }, 400);
    const update = () => { contrast(); persist(); };
    $$('input[type=color]', el).forEach((i) => i.addEventListener('input', () => { theme[i.dataset.k] = i.value; i.nextElementSibling.textContent = i.value; update(); }));
    $$('select[data-k]', el).forEach((s) => s.addEventListener('change', () => { theme[s.dataset.k] = s.value; update(); }));
    $$('[data-deco]', el).forEach((b) => b.addEventListener('click', () => {
      theme.deco = b.dataset.deco; $$('[data-deco]', el).forEach((x) => x.classList.toggle('on', x === b)); update();
    }));
    $$('[data-p]', el).forEach((b) => b.addEventListener('click', async () => {
      Object.assign(theme, T.PRESETS[b.dataset.p].t);
      state.g.theme = theme;
      if (await save({ theme }, true)) { stepTheme(el); }
    }));
  }

  // ------------------------------------------------------------ 3. photos
  async function stepPhotos(el) {
    el.innerHTML = '<div class="panel"><p class="muted">Loading photos…</p></div>';
    await loadPhotos();
    await ensureChecked(state.photos, el);
    const draw = () => {
      const shownN = state.photos.filter((p) => !p.hidden).length;
      el.innerHTML = `
        <div class="panel">
          <div class="panel-head"><h2>Photos</h2><span class="muted">${shownN} shown${state.photos.length - shownN ? ` · ${state.photos.length - shownN} hidden` : ''}. Tap a photo to hide it from the gallery.</span></div>
          ${state.photos.length ? `<div class="host-pgrid">${state.photos.map((p) => `<button class="hp ${p.hidden ? 'off' : ''}" data-id="${p.id}" title="${esc(niceTime(p.createdAt))}">
            <span class="thumb" style="${cropStyle(p, 'full')}"></span><span class="badge-h">Hidden</span><span class="tm">${esc(niceTime(p.createdAt))}</span></button>`).join('')}</div>`
          : '<p class="muted">No photos in this time window. Change it in the Party step.</p>'}
        </div>`;
      lazy(el);
      $$('.hp', el).forEach((b) => b.addEventListener('click', async () => {
        const p = state.photos.find((x) => x.id === b.dataset.id);
        p.hidden = !p.hidden;
        b.classList.toggle('off', p.hidden);
        if (!(await save({ hide: { id: p.id, hidden: p.hidden } }, true))) { p.hidden = !p.hidden; b.classList.toggle('off', p.hidden); }
      }));
    };
    draw();
  }

  // ------------------------------------------------------------ 4. collage
  async function stepCollage(el) {
    if (state.builder) return builder(el);
    const g = state.g;
    const cs = g.collages || [];
    el.innerHTML = `
      <div class="panel">
        <div class="panel-head"><h2>Collages</h2><button class="btn primary" id="c-new">+ New collage</button></div>
        ${cs.length ? `<div class="host-collages">${cs.map((c, i) => `<div class="hcol">
          <a class="hcol-img" href="/api/admin/galleries/${g.id}/collages/${c.id}.jpg" target="_blank" rel="noopener"><img src="/api/admin/galleries/${g.id}/collages/${c.id}.jpg?v=${c.updatedAt || 0}" alt="" loading="lazy"></a>
          <div class="hcol-body">
            <b>${esc(c.name)}</b>
            <span class="muted">${c.w}×${c.h} px${c.size ? ` · ${(c.size / 1048576).toFixed(1)} MB` : ''}</span>
            <label class="switch"><input type="checkbox" data-ing="${c.id}" ${c.inGallery !== false ? 'checked' : ''}><span></span> Show in gallery</label>
            <div class="row wrap gap">
              <button class="btn small primary" data-edit="${c.id}">Edit</button>
              <a class="btn small" href="/api/admin/galleries/${g.id}/collages/${c.id}.jpg?dl=1">Download</a>
              ${cs.length > 1 ? `<button class="btn small ghost" data-move="${c.id}" data-dir="up" ${i === 0 ? 'disabled' : ''}>↑</button><button class="btn small ghost" data-move="${c.id}" data-dir="down" ${i === cs.length - 1 ? 'disabled' : ''}>↓</button>` : ''}
              <button class="btn small danger" data-del="${c.id}">Delete</button>
            </div>
          </div></div>`).join('')}</div>`
        : '<p class="muted">No collages yet. Make one from your favourite shots; it shows at the top of the gallery and you can download it to send.</p>'}
      </div>`;
    $('#c-new', el).addEventListener('click', () => { state.builder = newBuilder(); builder(el); });
    $$('[data-edit]', el).forEach((b) => b.addEventListener('click', () => {
      const c = cs.find((x) => x.id === b.dataset.edit);
      state.builder = newBuilder(c);
      builder(el);
    }));
    $$('[data-ing]', el).forEach((i) => i.addEventListener('change', async () => {
      const ng = await A().act(null, () => post(`/api/admin/galleries/${g.id}/collages/${i.dataset.ing}`, { inGallery: i.checked }));
      if (ng) state.g = ng;
    }));
    $$('[data-move]', el).forEach((b) => b.addEventListener('click', async () => {
      const ng = await A().act(b, () => post(`/api/admin/galleries/${g.id}/collages/${b.dataset.move}`, { move: b.dataset.dir }));
      if (ng) { state.g = ng; stepCollage(el); }
    }));
    $$('[data-del]', el).forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('Delete this collage? The booth photos are not affected.')) return;
      const ng = await A().act(b, () => del(`/api/admin/galleries/${g.id}/collages/${b.dataset.del}`), 'Collage deleted');
      if (ng) { state.g = ng; stepCollage(el); }
    }));
  }

  function newBuilder(c) {
    const g = state.g;
    const cfg = { ...C.DEFAULTS, title: g.title, subtitle: g.subtitle, ...(c ? c.config : {}) };
    cfg.shots = (cfg.shots || []).map((s) => ({ ...s }));
    return { id: c ? c.id : null, name: c ? c.name : `Collage${(g.collages || []).length ? ` ${(g.collages || []).length + 1}` : ''}`, cfg, dirty: false };
  }

  async function builder(el) {
    const b = state.builder;
    const cfg = b.cfg;
    if (!state.photos.length) { el.innerHTML = '<div class="panel"><p class="muted">Loading photos…</p></div>'; await loadPhotos(); }
    await ensureChecked(state.photos, el);
    const photos = state.photos.filter((p) => !p.hidden);
    const seg = (key, opts) => `<div class="seg-row" data-seg="${key}">${Object.entries(opts).map(([v, l]) => `<button type="button" data-v="${v}" class="${String(cfg[key]) === v ? 'on' : ''}">${l}</button>`).join('')}</div>`;
    const slider = (key, label, min, max, step) => `<label class="host-slider">${label}<input type="range" data-r="${key}" min="${min}" max="${max}" step="${step}" value="${cfg[key]}"></label>`;
    const sw = (key, label) => `<label class="switch"><input type="checkbox" data-sw="${key}" ${cfg[key] ? 'checked' : ''}><span></span> ${label}</label>`;
    el.innerHTML = `
      <div class="host-builder">
        <div class="panel hb-controls">
          <div class="panel-head"><h2>${b.id ? 'Edit collage' : 'New collage'}</h2></div>
          <label>Name <span class="muted">(for you)</span><input id="b-name" maxlength="80" value="${esc(b.name)}"></label>
          <h3>Words</h3>
          <label>Title<input data-t="title" maxlength="80" value="${esc(cfg.title)}" placeholder="Emily's 15th Birthday"></label>
          <label>Line under it<input data-t="subtitle" maxlength="120" value="${esc(cfg.subtitle)}" placeholder="November 8, 2026"></label>
          <div class="field">Title goes ${seg('titlePos', { top: 'Top', bottom: 'Bottom', none: 'Off' })}</div>
          ${slider('titleSize', 'Title size', 0.6, 1.6, 0.05)}
          <h3>Layout</h3>
          ${seg('layout', C.LAYOUTS)}
          <p class="muted hb-hint" id="b-hint"></p>
          <label>Size <select id="b-size">${Object.entries(C.SIZES).map(([k, s]) => `<option value="${k}" ${cfg.size === k ? 'selected' : ''}>${s.name}</option>`).join('')}</select></label>
          <div id="b-orient">${seg('orientation', { portrait: 'Portrait', landscape: 'Landscape' })}</div>
          ${slider('gap', 'Space between', 0, 3, 0.1)}
          <h3>Photo frames</h3>
          ${seg('frame', { card: 'White', accent: 'Accent', text: 'Dark', none: 'None' })}
          ${slider('border', 'Frame width', 0, 3, 0.1)}
          ${slider('radius', 'Rounded corners', 0, 3, 0.1)}
          <div class="host-switches">${sw('shadow', 'Shadows')}${sw('deco', 'Decorations')}${sw('glow', 'Soft glow')}</div>
          <button class="btn small" id="b-shuffle" type="button">↻ Shuffle decorations</button>
          <p class="muted">Colours and fonts come from the gallery theme (Theme step).</p>
        </div>
        <div class="panel hb-preview">
          <div class="panel-head"><h2>Preview</h2><span class="muted" id="b-res"></span></div>
          <div class="hb-canvas"><canvas id="b-canvas"></canvas><p class="hb-empty" id="b-empty">Pick photos below ↓</p></div>
          <div class="row wrap gap hb-actions">
            <button class="btn" id="b-cancel" type="button">Cancel</button>
            <button class="btn" id="b-download" type="button">Download</button>
            <button class="btn primary" id="b-save" type="button">Save to gallery</button>
          </div>
        </div>
      </div>
      <div class="panel">
        <div class="panel-head"><h2>Your picks <span class="muted" id="b-count"></span></h2>
          <div class="row wrap gap"><button class="btn small" id="b-auto" type="button">Pick for me</button><button class="btn small" id="b-shuffle-order" type="button">Shuffle order</button><button class="btn small ghost" id="b-clear" type="button">Clear</button></div></div>
        <div class="hb-tray" id="b-tray"></div>
      </div>
      <div class="panel">
        <div class="panel-head"><h2>Photos from the party</h2><span class="muted">Tap single shots, or a whole strip / print (the first tile of each).</span></div>
        <div class="hb-pick" id="b-pick">${photos.map((p) => {
          const parts = p.kind === 'strip' ? ['full', 0, 1, 2, 3] : p.kind === 'single' ? [0] : ['full'];
          return `<div class="hb-group ${p.kind}"><span class="tm">${esc(niceTime(p.createdAt))}</span><div class="hb-shots">${parts.map((part) => `<button class="shot ${part === 'full' ? 'whole' : ''}" data-id="${p.id}" data-part="${part}" style="${cropStyle(p, part)}" title="${part === 'full' ? 'Whole strip' : 'Shot'}"><b></b></button>`).join('')}</div></div>`;
        }).join('') || '<p class="muted">No photos in this gallery.</p>'}</div>
      </div>`;
    lazy(el);

    const canvas = $('#b-canvas', el);
    let token = 0;
    const HINTS = {
      mosaic: 'Rows of whole photos, nothing cropped.',
      grid: 'Even tiles. Photos are cropped to fit.',
      scrapbook: 'Tilted instant-photo prints. Shuffle for a different scatter.',
      feature: 'Your first pick big, the rest beside it.',
    };
    const kindOf = new Map(state.photos.map((p) => [p.id, p.kind]));
    const items = () => Promise.all(cfg.shots.map(async (s) => ({ img: await loadImg(s.id), part: kindOf.get(s.id) === 'photo' ? 'full' : s.part, kind: kindOf.get(s.id) })));
    async function draw() {
      const my = ++token;
      $('#b-hint', el).textContent = HINTS[cfg.layout] || '';
      $('#b-orient', el).classList.toggle('hidden', !!(C.SIZES[cfg.size] || {}).fixed);
      const size = C.canvasSize(cfg);
      $('#b-res', el).textContent = `${size.w}×${size.h} px · ${cfg.shots.length} photo${cfg.shots.length === 1 ? '' : 's'}`;
      $('#b-empty', el).classList.toggle('hidden', cfg.shots.length > 0);
      const its = await items();
      if (my !== token) return;
      const box = $('.hb-canvas', el);
      const scale = Math.min(1, Math.max(0.12, (box.clientWidth * (window.devicePixelRatio || 1)) / size.w));
      const off = document.createElement('canvas');
      await C.render(off, cfg, state.g.theme, its, { scale });
      if (my !== token) return;
      canvas.width = off.width; canvas.height = off.height;
      canvas.getContext('2d').drawImage(off, 0, 0);
    }
    const redraw = debounce(draw, 60);
    const changed = () => { b.dirty = true; redraw(); };

    function renderTray() {
      $('#b-count', el).textContent = cfg.shots.length ? `(${cfg.shots.length})` : '';
      const byId = new Map(state.photos.map((p) => [p.id, p]));
      $('#b-tray', el).innerHTML = cfg.shots.length ? cfg.shots.map((s, i) => {
        const p = byId.get(s.id);
        return `<div class="tray-item"><span class="tray-img" style="${p ? cropStyle(p, s.part).replace('--src:', 'background-image:') : ''}"></span><span class="n">${i + 1}</span>
          <span class="tray-btns"><button data-mv="${i}" data-d="-1" ${i === 0 ? 'disabled' : ''} aria-label="Move earlier">‹</button><button data-rm="${i}" aria-label="Remove">✕</button><button data-mv="${i}" data-d="1" ${i === cfg.shots.length - 1 ? 'disabled' : ''} aria-label="Move later">›</button></span></div>`;
      }).join('') : '<p class="muted">Nothing picked yet. Tap photos below; they appear here in collage order (‹ › to move).</p>';
      const idx = new Map(cfg.shots.map((s, i) => [`${s.id}|${s.part}`, i + 1]));
      $$('.shot', el).forEach((t) => {
        const n = idx.get(`${t.dataset.id}|${t.dataset.part}`);
        t.classList.toggle('on', !!n);
        t.querySelector('b').textContent = n || '';
      });
    }
    $('#b-tray', el).addEventListener('click', (e) => {
      const mv = e.target.closest('[data-mv]'), rm = e.target.closest('[data-rm]');
      if (mv) { const i = +mv.dataset.mv, j = i + +mv.dataset.d; [cfg.shots[i], cfg.shots[j]] = [cfg.shots[j], cfg.shots[i]]; }
      else if (rm) cfg.shots.splice(+rm.dataset.rm, 1);
      else return;
      renderTray(); changed();
    });
    $('#b-pick', el).addEventListener('click', (e) => {
      const t = e.target.closest('.shot');
      if (!t) return;
      const part = t.dataset.part === 'full' ? 'full' : Number(t.dataset.part);
      const i = cfg.shots.findIndex((s) => s.id === t.dataset.id && s.part === part);
      if (i >= 0) cfg.shots.splice(i, 1);
      else {
        if (cfg.shots.length >= 60) return toast('60 photos is the most for one collage', 'bad');
        cfg.shots.push({ id: t.dataset.id, part });
        loadImg(t.dataset.id);
      }
      renderTray(); changed();
    });
    $('#b-auto', el).addEventListener('click', () => {
      const want = Number(prompt('How many photos?', '12')) || 0;
      if (want < 1) return;
      // spread through the party: one shot per print, evenly spaced, alternating shot positions
      const src = photos;
      const n = Math.min(want, 60, src.length);
      cfg.shots = Array.from({ length: n }, (_, k) => {
        const p = src[Math.floor((k + 0.5) * src.length / n)];
        return { id: p.id, part: p.kind === 'strip' ? k % 4 : p.kind === 'single' ? 0 : 'full' };
      });
      renderTray(); changed();
    });
    $('#b-shuffle-order', el).addEventListener('click', () => {
      for (let i = cfg.shots.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [cfg.shots[i], cfg.shots[j]] = [cfg.shots[j], cfg.shots[i]]; }
      renderTray(); changed();
    });
    $('#b-clear', el).addEventListener('click', () => { if (cfg.shots.length && confirm('Remove all picks?')) { cfg.shots = []; renderTray(); changed(); } });

    $('#b-name', el).addEventListener('input', (e) => { b.name = e.target.value; b.dirty = true; });
    $$('[data-t]', el).forEach((i) => i.addEventListener('input', () => { cfg[i.dataset.t] = i.value; changed(); }));
    $$('[data-seg]', el).forEach((s) => s.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-v]');
      if (!btn) return;
      cfg[s.dataset.seg] = btn.dataset.v;
      $$('button', s).forEach((x) => x.classList.toggle('on', x === btn));
      changed();
    }));
    $$('[data-r]', el).forEach((r) => r.addEventListener('input', () => { cfg[r.dataset.r] = Number(r.value); changed(); }));
    $$('[data-sw]', el).forEach((c) => c.addEventListener('change', () => { cfg[c.dataset.sw] = c.checked; changed(); }));
    $('#b-size', el).addEventListener('change', (e) => { cfg.size = e.target.value; changed(); });
    $('#b-shuffle', el).addEventListener('click', () => { cfg.seed = (cfg.seed || 1) + 1; changed(); });
    $('#b-cancel', el).addEventListener('click', () => {
      if (b.dirty && !confirm('Leave without saving?')) return;
      state.builder = null; stepCollage(el);
    });

    async function full() {
      const out = document.createElement('canvas');
      await C.render(out, cfg, state.g.theme, await items(), { scale: 1 });
      return out;
    }
    $('#b-download', el).addEventListener('click', async (e) => {
      if (!cfg.shots.length) return toast('Pick some photos first', 'bad');
      await A().act(e.currentTarget, async () => {
        const out = await full();
        const blob = await new Promise((r) => out.toBlob(r, 'image/jpeg', 0.93));
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `${state.g.slug}-${(b.name || 'collage').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.jpg`;
        document.body.appendChild(a); a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
      });
    });
    $('#b-save', el).addEventListener('click', async (e) => {
      if (!cfg.shots.length) return toast('Pick some photos first', 'bad');
      const btn = e.currentTarget;
      btn.textContent = 'Saving…';
      const ng = await A().act(btn, async () => {
        const out = await full();
        const image = out.toDataURL('image/jpeg', 0.92);
        return post(`/api/admin/galleries/${state.g.id}/collages`, { id: b.id, name: b.name, w: out.width, h: out.height, config: cfg, image });
      }, 'Collage saved to the gallery');
      btn.textContent = 'Save to gallery';
      if (ng) { state.g = ng; state.builder = null; stepCollage(el); }
    });
    state.redraw = redraw;
    renderTray();
    draw();
  }

  // ------------------------------------------------------------ 5. share
  function stepShare(el) {
    const g = state.g;
    const url = galleryUrl(g);
    const cs = (g.collages || []).filter((c) => c.inGallery !== false);
    const message = () => `Hi! Here are the photos from ${g.title} 🎉

Gallery: ${url}
Passcode: ${g.password}

You can look through everything, save your favourites, or download them all at once.${cs.length ? ' The collage is at the top of the gallery.' : ''}`;
    el.innerHTML = `
      <div class="grid2">
        <div class="panel">
          <div class="panel-head"><h2>Sharing</h2></div>
          <label class="switch"><input type="checkbox" id="s-on" ${g.enabled ? 'checked' : ''}><span></span> Gallery is on</label>
          <p class="muted">${g.enabled ? 'Anyone with the link and passcode can see it.' : 'Off: only you (signed in here) can open it.'}</p>
          <label>Link<div class="host-copy"><input readonly value="${esc(url)}"><button class="btn small" data-copy="${esc(url)}" data-what="Link">Copy</button></div></label>
          <label>Passcode<div class="host-copy"><input id="s-pass" value="${esc(g.password)}" maxlength="60"><button class="btn small" data-copy="${esc(g.password)}" data-what="Passcode">Copy</button><button class="btn small ghost" id="s-new">New</button></div></label>
          <p class="muted">Not case-sensitive. Changing it signs out anyone who already opened the gallery.</p>
          <div class="row wrap gap"><a class="btn" href="${esc(url)}" target="_blank" rel="noopener">Open gallery ↗</a></div>
        </div>
        <div class="panel">
          <div class="panel-head"><h2>Send to the host</h2></div>
          <textarea id="s-msg" rows="9">${esc(message())}</textarea>
          <div class="row wrap gap"><button class="btn primary" id="s-copy-msg">Copy message</button>
            ${cs.map((c) => `<a class="btn" href="/api/admin/galleries/${g.id}/collages/${c.id}.jpg?dl=1">Download ${esc(c.name)}</a>`).join('')}</div>
          <p class="muted">Attach the collage to your email or text, or let them grab it from the gallery.</p>
        </div>
      </div>
      <div class="panel host-danger">
        <div class="panel-head"><h2>Delete gallery</h2></div>
        <p class="muted">Removes this gallery, its link and its collages. The booth photos stay.</p>
        <button class="btn danger" id="s-del">Delete gallery…</button>
      </div>`;
    $$('[data-copy]', el).forEach((b) => b.addEventListener('click', () => copy(b.dataset.copy, b.dataset.what)));
    $('#s-copy-msg', el).addEventListener('click', () => copy($('#s-msg', el).value, 'Message'));
    $('#s-on', el).addEventListener('change', async (e) => { if (await save({ enabled: e.target.checked })) stepShare(el); });
    $('#s-pass', el).addEventListener('change', async (e) => { if (await save({ password: e.target.value })) stepShare(el); else e.target.value = state.g.password; });
    $('#s-new', el).addEventListener('click', async () => { if (confirm('Make a new passcode? The old one stops working.') && await save({ newPassword: true })) stepShare(el); });
    $('#s-del', el).addEventListener('click', async (e) => {
      if (!confirm(`Delete the "${g.title}" gallery and its collages? The booth photos are kept.`)) return;
      if (await A().act(e.currentTarget, () => del(`/api/admin/galleries/${g.id}`), 'Gallery deleted')) { state.g = null; show(); }
    });
  }

  window.addEventListener('resize', () => { if (state.builder && state.redraw) state.redraw(); });
  window.addEventListener('beforeunload', (e) => { if (state.builder && state.builder.dirty) { e.preventDefault(); e.returnValue = ''; } });
  window.AdminHost = { show };
})();
