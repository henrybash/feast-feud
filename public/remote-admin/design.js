/*
 * Print design editor: the Thanksgiving footer under the photos, with a live preview.
 * Uses the same layout code the booth prints with (/booth/layout.js), so the preview matches the print.
 */
(function () {
  const $ = (s) => document.querySelector(s);
  const L = window.BoothLayout;
  const A = () => window.Admin;

  const FRAMES = [
    { v: 'brown', hex: '#3b2314', name: 'Brown' },
    { v: 'cranberry', hex: '#7d1d2c', name: 'Cranberry' },
    { v: 'pumpkin', hex: '#c0501a', name: 'Pumpkin' },
    { v: 'gold', hex: '#c48f2c', name: 'Gold' },
  ];
  const DEFAULTS = { footerTitle: 'Family Reunion', footerSub: 'Thanksgiving 2026', footerStyle: 'script', frameColor: 'brown', leaves: true };

  let d = { ...DEFAULTS };      // what's being edited
  let saved = null;             // what's saved on the server
  let frames = null;
  let previewMode = 'strip';
  let built = false;

  // Sample "photos" for the preview: warm gradients with a simple silhouette and a leaf.
  function sampleFrames() {
    const tints = [['#f3c9a4', '#c8551b'], ['#f2d58e', '#8c1c2f'], ['#e9d3b0', '#5a3820'], ['#f6dcb8', '#d9a23a']];
    return tints.map(([a, b], i) => {
      const c = document.createElement('canvas');
      c.width = 640; c.height = 480;
      const x = c.getContext('2d');
      const g = x.createLinearGradient(0, 0, 640, 480);
      g.addColorStop(0, a); g.addColorStop(1, b);
      x.fillStyle = g; x.fillRect(0, 0, 640, 480);
      x.fillStyle = 'rgba(255,250,240,.45)';
      const cx = 220 + i * 60;
      x.beginPath(); x.arc(cx, 200, 62, 0, 7); x.fill();
      x.beginPath(); x.ellipse(cx, 470, 130, 150, 0, Math.PI, 0); x.fill();
      x.beginPath(); x.arc(cx + 150, 230, 50, 0, 7); x.fill();
      x.beginPath(); x.ellipse(cx + 150, 480, 100, 130, 0, Math.PI, 0); x.fill();
      if (window.Autumn) Autumn.draw(x, 80, 80, 70, 'rgba(255,250,240,.55)', -20);
      return c;
    });
  }

  function build() {
    $('#design-controls').innerHTML = `
      <section class="dgroup">
        <h3>Text</h3>
        <label>Title line <span class="muted">(blank = none)</span>
          <input id="d-title" maxlength="60" placeholder="e.g. Family Reunion"></label>
        <label>Second line <span class="muted">(small capitals, blank = none)</span>
          <input id="d-sub" maxlength="60" placeholder="e.g. Thanksgiving 2026"></label>
        <div class="field"><span>Title style</span>
          <div class="seg-row" id="d-style">
            <button type="button" data-v="script"><em>Script</em></button>
            <button type="button" data-v="classic">Classic</button>
            <button type="button" data-v="caps">ALL CAPS</button>
          </div>
        </div>
      </section>
      <section class="dgroup">
        <h3>Frame &amp; leaves</h3>
        <div class="field"><span>Frame colour (edge of the paper and the cut line)</span>
          <div class="swatches" id="sw-frame">${FRAMES.map((f) => `<button type="button" class="swatch" data-v="${f.v}" title="${f.name}" style="--c:${f.hex}"></button>`).join('')}</div>
        </div>
        <div class="switches"><label class="switch"><input type="checkbox" id="d-leaves"><span></span> Maple leaves beside the text</label></div>
      </section>
      <div class="row gap wrap design-actions">
        <button type="button" class="btn primary" id="d-save">Save design</button>
        <button type="button" class="btn" id="d-revert">Undo changes</button>
        <button type="button" class="btn ghost" id="d-defaults">Back to default</button>
      </div>
      <p class="muted" id="d-state"></p>`;

    $('#design-controls').addEventListener('input', onInput);
    $('#design-controls').addEventListener('change', onInput);
    $('#design-controls').addEventListener('click', onClick);
    $('#preview-mode').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-v]');
      if (!b) return;
      previewMode = b.dataset.v;
      document.querySelectorAll('#preview-mode button').forEach((x) => x.classList.toggle('on', x === b));
      render();
    });
    built = true;
  }

  function fill() {
    $('#d-title').value = d.footerTitle || '';
    $('#d-sub').value = d.footerSub || '';
    document.querySelectorAll('#d-style button').forEach((b) => b.classList.toggle('on', b.dataset.v === (d.footerStyle || 'script')));
    document.querySelectorAll('#sw-frame .swatch').forEach((b) => b.classList.toggle('on', b.dataset.v === (d.frameColor || 'brown')));
    $('#d-leaves').checked = d.leaves !== false;
    markDirty();
  }

  function onInput(e) {
    const t = e.target;
    if (t.id === 'd-title') d.footerTitle = t.value;
    if (t.id === 'd-sub') d.footerSub = t.value;
    if (t.id === 'd-leaves') d.leaves = t.checked;
    markDirty();
    scheduleRender();
  }

  async function onClick(e) {
    const sw = e.target.closest('#sw-frame .swatch');
    if (sw) { d.frameColor = sw.dataset.v; fill(); scheduleRender(); return; }
    const st = e.target.closest('#d-style button');
    if (st) { d.footerStyle = st.dataset.v; fill(); scheduleRender(); return; }
    if (e.target.id === 'd-revert') { d = { ...DEFAULTS, ...saved }; fill(); render(); }
    if (e.target.id === 'd-defaults') { d = { ...DEFAULTS }; fill(); render(); }
    if (e.target.id === 'd-save') {
      const r = await A().act(e.target, () => A().post('/api/admin/settings', { design: d }), 'Design saved: new photos will use it');
      if (r) { A().setSettings(r.settings); saved = { ...r.settings.design }; d = { ...DEFAULTS, ...saved }; markDirty(); }
    }
  }

  function markDirty() {
    const dirty = saved && JSON.stringify({ ...DEFAULTS, ...saved }) !== JSON.stringify({ ...DEFAULTS, ...d });
    $('#d-state').textContent = dirty ? 'Unsaved changes: the booth still uses the saved design.' : 'Saved. This is what the booth prints.';
    $('#d-save').disabled = !dirty;
  }

  let rt;
  function scheduleRender() { clearTimeout(rt); rt = setTimeout(render, 80); }

  async function render() {
    if (!frames) frames = sampleFrames();
    const sheet = previewMode === 'strip' ? await L.renderStrip(frames, { ...d }) : await L.renderSingle(frames[0], { ...d });
    const cv = $('#design-preview');
    cv.width = sheet.width; cv.height = sheet.height;
    cv.getContext('2d').drawImage(sheet, 0, 0);
    cv.classList.toggle('landscape', sheet.width > sheet.height);
    // close-up of the footer at full size
    const z = $('#design-zoom');
    const ctx = z.getContext('2d');
    if (previewMode === 'strip') {
      z.width = 600; z.height = 300;
      ctx.drawImage(sheet, 0, sheet.height - 300, 600, 300, 0, 0, 600, 300);
    } else {
      z.width = 1200; z.height = 260;
      ctx.drawImage(sheet, (sheet.width - 1200) / 2, sheet.height - 260, 1200, 260, 0, 0, 1200, 260);
    }
  }

  function show() {
    if (!built) build();
    const s = A().getSettings();
    if (!s) return;
    if (!saved || JSON.stringify(saved) !== JSON.stringify(s.design)) {
      saved = { ...s.design };
      d = { ...DEFAULTS, ...saved };
    }
    fill();
    render();
  }

  window.AdminDesign = { show };
})();
