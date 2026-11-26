/*
 * Admin: virtual backgrounds. Turn it on, choose which scenes guests can pick and the default,
 * upload your own photos, and try the cut-out on the booth camera or any photo.
 */
(function () {
  const $ = (s) => document.querySelector(s);
  const A = () => window.Admin;
  let built = false;

  const bg = () => (A().getSettings() || {}).backgrounds || { enabled: false, scenes: [], custom: [] };

  async function save(patch, msg) {
    const r = await A().act(null, () => A().post('/api/admin/settings', { backgrounds: patch }), msg);
    if (r) { A().setSettings(r.settings); render(); }
    return r;
  }

  function cards() {
    const s = bg();
    const built = (window.Scenes ? Scenes.list : []).map((x) => ({ id: x.id, name: x.name, offered: s.scenes.includes(x.id), custom: false }));
    const mine = (s.custom || []).map((c) => ({ id: `custom:${c.file}`, file: c.file, name: c.name, offered: true, custom: true }));
    return [...built, ...mine];
  }

  function render() {
    const s = bg();
    $('#bg-enabled').checked = Boolean(s.enabled);
    $('#bg-guest').checked = s.guestChoice !== false;
    $('#bg-none').checked = s.allowNone !== false;
    $('#bg-none').disabled = s.guestChoice === false;
    const esc = A().esc;
    const list = cards();
    $('#bg-grid').innerHTML = list.map((c) => `
      <div class="bg-card ${c.offered ? '' : 'off'} ${s.default === c.id ? 'def' : ''}" data-id="${esc(c.id)}">
        <div class="bg-th" data-th="${esc(c.id)}"></div>
        <div class="bg-meta">
          <b>${esc(c.name)}</b>
          <div class="row gap">
            ${c.custom ? '<button class="btn small ghost" data-del>Remove</button>' : `<label class="check"><input type="checkbox" data-offer ${c.offered ? 'checked' : ''}> Offer</label>`}
            <button class="btn small ${s.default === c.id ? 'primary' : 'ghost'}" data-def title="Selected when a new guest walks up">${s.default === c.id ? '★ Default' : '☆ Make default'}</button>
          </div>
        </div>
      </div>`).join('');
    list.forEach((c) => {
      Scenes.render(c.id, 320, 200).then((cv) => {
        const k = document.createElement('canvas'); k.width = cv.width; k.height = cv.height; k.getContext('2d').drawImage(cv, 0, 0);
        const el = document.querySelector(`[data-th="${CSS.escape(c.id)}"]`); if (el) el.appendChild(k);
      }).catch(() => {});
    });
  }

  function build() {
    $('#bg-enabled').addEventListener('change', (e) => save({ enabled: e.target.checked }, e.target.checked ? 'Backgrounds are on at the booth' : 'Backgrounds are off: normal photos'));
    $('#bg-guest').addEventListener('change', (e) => save({ guestChoice: e.target.checked }, 'Saved'));
    $('#bg-none').addEventListener('change', (e) => save({ allowNone: e.target.checked }, 'Saved'));
    $('#bg-grid').addEventListener('click', async (e) => {
      const card = e.target.closest('[data-id]');
      if (!card) return;
      const id = card.dataset.id;
      if (e.target.closest('[data-def]')) {
        const s = bg();
        const patch = { default: id };
        if (!id.startsWith('custom:') && !s.scenes.includes(id)) patch.scenes = [...s.scenes, id];
        return save(patch, 'Default background saved');
      }
      if (e.target.closest('[data-del]')) {
        if (!confirm('Remove this background?')) return;
        const r = await A().act(null, () => A().api(`/api/admin/backgrounds/${encodeURIComponent(id.slice(7))}`, { method: 'DELETE' }), 'Background removed');
        if (r) { A().setSettings(r.settings); render(); }
      }
    });
    $('#bg-grid').addEventListener('change', (e) => {
      const box = e.target.closest('[data-offer]');
      if (!box) return;
      const id = e.target.closest('[data-id]').dataset.id;
      const s = bg();
      const order = Scenes.list.map((x) => x.id);
      const scenes = box.checked ? [...new Set([...s.scenes, id])].sort((a, b) => order.indexOf(a) - order.indexOf(b)) : s.scenes.filter((x) => x !== id);
      const patch = { scenes };
      if (!box.checked && s.default === id) patch.default = scenes[0] || (s.custom[0] ? `custom:${s.custom[0].file}` : 'none');
      save(patch, 'Saved');
    });
    $('#bg-upload').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (!f) return;
      try {
        const img = await loadFile(f);
        const s = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        const name = (f.name || 'My background').replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').slice(0, 40);
        const r = await A().act(null, () => A().post('/api/admin/backgrounds', { image: c.toDataURL('image/jpeg', 0.9), name }), 'Background added: guests can pick it now');
        if (r) { A().setSettings(r.settings); render(); }
      } catch (err) { A().toast(err.message, 'bad'); }
    });
    $('#bg-try').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      $('#bg-try-msg').textContent = 'Asking the booth camera for a picture…';
      try {
        const r = await A().post('/api/admin/snapshot');
        await tryOn(await loadSrc(r.image));
      } catch (err) { $('#bg-try-msg').textContent = err.message; }
      btn.disabled = false;
    });
    $('#bg-try-file').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (f) { try { await tryOn(await loadFile(f)); } catch (err) { $('#bg-try-msg').textContent = err.message; } }
    });
    built = true;
  }

  async function tryOn(img) {
    $('#bg-try-msg').textContent = 'Finding the people…';
    const s = bg();
    const scene = s.default && s.default !== 'none' ? s.default : (s.scenes[0] || 'golden');
    const max = 1600, k = Math.min(1, max / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
    const c = document.createElement('canvas');
    c.width = Math.round((img.naturalWidth || img.width) * k); c.height = Math.round((img.naturalHeight || img.height) * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    if (!window.BoothBG) throw new Error('Background removal is still loading. Try again in a moment.');
    const t0 = performance.now();
    const r = await BoothBG.compose(c, scene);
    const out = $('#bg-try-out');
    out.width = r.canvas.width; out.height = r.canvas.height;
    out.getContext('2d').drawImage(r.canvas, 0, 0);
    out.classList.remove('hidden');
    const name = (cards().find((x) => x.id === scene) || {}).name || scene;
    $('#bg-try-msg').textContent = `With “${name}” (${Math.round(performance.now() - t0)} ms on this computer).`;
  }

  const loadSrc = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Could not read that picture')); i.src = src; });
  const loadFile = (f) => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => loadSrc(fr.result).then(res, rej); fr.onerror = () => rej(new Error('Could not read that file')); fr.readAsDataURL(f); });

  function show() {
    if (!A().getSettings()) return;
    if (!built) build();
    render();
  }

  window.AdminBackgrounds = { show };
})();
