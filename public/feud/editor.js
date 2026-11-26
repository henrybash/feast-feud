(function () {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const PALETTE = ['#c8551b', '#7d1d2c', '#d9a23a', '#5a3820', '#7a8a5c', '#2f5d62', '#8a4f9e', '#1f4e8c'];
  let pin = '';
  try { pin = localStorage.getItem('feudPin') || ''; } catch (_) {}

  let sets = [];
  let set = null;          // working copy of the selected set
  let settings = null;     // working copy of the game settings
  let dirtySet = false, dirtySettings = false;

  async function api(url, opts = {}) {
    let r;
    try { r = await fetch(url, { ...opts, headers: { 'Content-Type': 'application/json', 'X-Host-Pin': pin } }); }
    catch (_) { throw new Error("Can't reach the game server"); }
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && j.pin) {
      const p = prompt('Host PIN');
      if (p != null) { pin = p.trim(); try { localStorage.setItem('feudPin', pin); } catch (_) {} return api(url, opts); }
    }
    if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
    return j;
  }

  function toast(msg, err) {
    const t = $('#toast');
    t.textContent = msg; t.className = 'toast show' + (err ? ' err' : '');
    clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2600);
  }
  function markDirty(which) {
    if (which === 'set') dirtySet = true; else dirtySettings = true;
    $('#savebar').classList.add('dirty');
    $('#save-status').textContent = 'Unsaved changes';
  }
  function markClean() {
    dirtySet = dirtySettings = false;
    $('#savebar').classList.remove('dirty');
    $('#save-status').textContent = 'All changes saved';
  }
  addEventListener('beforeunload', (e) => { if (dirtySet || dirtySettings) { e.preventDefault(); e.returnValue = ''; } });

  // ---------------------------------------------------------------- tabs
  $('#tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (!b) return;
    document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('on', x === b));
    $('#tab-questions').classList.toggle('hidden', b.dataset.tab !== 'questions');
    $('#tab-settings').classList.toggle('hidden', b.dataset.tab !== 'settings');
  });

  // ---------------------------------------------------------------- sets
  function fillSetSelect() {
    $('#set-select').innerHTML = sets.map((s) => `<option value="${esc(s.id)}">${esc(s.title)} · ${s.questions.length} questions${settings && settings.setId === s.id ? '  (in play)' : ''}</option>`).join('');
    if (set) $('#set-select').value = set.id;
  }
  function selectSet(id) {
    const s = sets.find((x) => x.id === id) || sets[0];
    set = JSON.parse(JSON.stringify(s));
    fillSetSelect();
    renderSet();
  }
  $('#set-select').addEventListener('change', (e) => {
    if (dirtySet && !confirm('You have unsaved changes to this set. Switch anyway and lose them?')) { e.target.value = set.id; return; }
    dirtySet = false; if (!dirtySettings) markClean();
    selectSet(e.target.value);
  });

  function renderSet() {
    $('#set-title').value = set.title;
    $('#questions').innerHTML = set.questions.map((q, i) => qCard(q, i, 'questions')).join('') || '<p class="hint">No questions yet.</p>';
    $('#fastmoney').innerHTML = set.fastMoney.map((q, i) => qCard(q, i, 'fastMoney')).join('') || '<p class="hint">No Fast Feast questions — the bonus round will use the first 5 main questions.</p>';
    $('#add-fm').disabled = set.fastMoney.length >= 5;
  }
  function qCard(q, i, list) {
    const total = q.answers.reduce((a, x) => a + (Number(x.points) || 0), 0);
    const len = set[list].length;
    return `
      <div class="qcard ${list === 'fastMoney' ? 'fm' : ''}" data-list="${list}" data-q="${i}">
        <div class="qhead">
          <span class="qnum">${i + 1}</span>
          <textarea class="q-text" rows="1" maxlength="200" placeholder="Name something…">${esc(q.text)}</textarea>
          <div class="qtools">
            <button class="icon" data-move="-1" title="Move up" ${i === 0 ? 'disabled' : ''}>↑</button>
            <button class="icon" data-move="1" title="Move down" ${i === len - 1 ? 'disabled' : ''}>↓</button>
            <button class="icon del" data-delq title="Delete question">✕</button>
          </div>
        </div>
        <div class="alist">
          ${q.answers.map((a, k) => `
            <div class="arow" data-a="${k}">
              <span class="k">${k + 1}</span>
              <input class="a-text" maxlength="60" value="${esc(a.text)}" placeholder="Answer">
              <input class="a-pts" type="number" min="0" max="100" value="${a.points}" placeholder="Points">
              <button class="icon del" data-dela title="Remove answer">✕</button>
            </div>`).join('')}
        </div>
        <div class="afoot">
          <button class="linkbtn" data-adda ${q.answers.length >= 8 ? 'disabled' : ''}>+ Add answer</button>
          <button class="linkbtn" data-sort>Sort by points</button>
          <span class="total ${total > 100 ? 'warn' : ''}">${q.answers.length} answers · ${total} points${total > 100 ? ' (more than 100 surveyed)' : ''}</span>
        </div>
      </div>`;
  }
  function where(el) {
    const card = el.closest('[data-q]');
    if (!card) return {};
    const list = card.dataset.list, i = Number(card.dataset.q);
    const row = el.closest('[data-a]');
    return { card, list, i, q: set[list][i], k: row ? Number(row.dataset.a) : null };
  }

  $('#set-title').addEventListener('input', (e) => { set.title = e.target.value; markDirty('set'); });
  const qWrap = document.querySelector('#tab-questions');
  qWrap.addEventListener('input', (e) => {
    const w = where(e.target);
    if (!w.q) return;
    if (e.target.classList.contains('q-text')) w.q.text = e.target.value;
    if (e.target.classList.contains('a-text')) w.q.answers[w.k].text = e.target.value;
    if (e.target.classList.contains('a-pts')) {
      w.q.answers[w.k].points = Math.max(0, Math.min(100, Number(e.target.value) || 0));
      const total = w.q.answers.reduce((a, x) => a + (Number(x.points) || 0), 0);
      const t = w.card.querySelector('.total');
      t.textContent = `${w.q.answers.length} answers · ${total} points${total > 100 ? ' (more than 100 surveyed)' : ''}`;
      t.classList.toggle('warn', total > 100);
    }
    markDirty('set');
  });
  qWrap.addEventListener('click', (e) => {
    const w = where(e.target);
    if (!w.q) return;
    const arr = set[w.list];
    if (e.target.closest('[data-move]')) {
      const d = Number(e.target.closest('[data-move]').dataset.move);
      const j = w.i + d;
      if (j < 0 || j >= arr.length) return;
      [arr[w.i], arr[j]] = [arr[j], arr[w.i]];
    } else if (e.target.closest('[data-delq]')) {
      if ((w.q.text || w.q.answers.length) && !confirm(`Delete "${w.q.text || 'this question'}"?`)) return;
      arr.splice(w.i, 1);
    } else if (e.target.closest('[data-dela]')) {
      w.q.answers.splice(w.k, 1);
    } else if (e.target.closest('[data-adda]')) {
      if (w.q.answers.length >= 8) return;
      w.q.answers.push({ text: '', points: 0 });
      markDirty('set'); renderSet();
      const rows = document.querySelectorAll(`[data-list="${w.list}"][data-q="${w.i}"] .a-text`);
      rows[rows.length - 1].focus();
      return;
    } else if (e.target.closest('[data-sort]')) {
      w.q.answers.sort((a, b) => b.points - a.points);
    } else return;
    markDirty('set');
    renderSet();
  });
  function addQuestion(list) {
    set[list].push({ text: '', answers: [{ text: '', points: 0 }, { text: '', points: 0 }, { text: '', points: 0 }, { text: '', points: 0 }] });
    markDirty('set'); renderSet();
    const cards = document.querySelectorAll(`[data-list="${list}"] .q-text`);
    cards[cards.length - 1].focus();
    cards[cards.length - 1].scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  $('#add-q').addEventListener('click', () => addQuestion('questions'));
  $('#add-fm').addEventListener('click', () => { if (set.fastMoney.length < 5) addQuestion('fastMoney'); });

  async function createSet(body, msg) {
    const s = await api('/api/feud/sets', { method: 'POST', body: JSON.stringify(body) });
    sets.push(s);
    selectSet(s.id);
    toast(msg);
  }
  $('#set-new').addEventListener('click', async () => {
    if (dirtySet && !confirm('Leave this set without saving?')) return;
    dirtySet = false;
    try { await createSet({ title: 'New question set', questions: [], fastMoney: [] }, 'New set created'); addQuestion('questions'); } catch (e) { toast(e.message, true); }
  });
  $('#set-dup').addEventListener('click', async () => {
    try { await createSet({ ...set, id: undefined, title: set.title + ' (copy)' }, 'Copy made'); dirtySet = false; markClean(); } catch (e) { toast(e.message, true); }
  });
  $('#set-delete').addEventListener('click', async () => {
    if (sets.length <= 1) return toast('Keep at least one question set', true);
    if (!confirm(`Delete the set "${set.title}" and all its questions? This can't be undone (export it first to keep a copy).`)) return;
    try {
      await api(`/api/feud/sets/${encodeURIComponent(set.id)}`, { method: 'DELETE' });
      sets = sets.filter((s) => s.id !== set.id);
      settings = await api('/api/feud/settings');
      dirtySet = false; markClean();
      selectSet(settings.setId);
      toast('Set deleted');
    } catch (e) { toast(e.message, true); }
  });
  $('#set-export').addEventListener('click', () => {
    const data = { app: 'feast-feud', version: 1, title: set.title, questions: set.questions, fastMoney: set.fastMoney };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (set.title || 'questions').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });

  // ---------------------------------------------------------------- import
  const dlg = $('#dialog-bg');
  $('#set-import').addEventListener('click', () => { $('#import-text').value = ''; dlg.classList.remove('hidden'); });
  $('#import-cancel').addEventListener('click', () => dlg.classList.add('hidden'));
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.classList.add('hidden'); });
  $('#import-file').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    $('#import-text').value = await f.text();
    e.target.value = '';
  });

  // Plain text: blocks separated by blank lines; first line = question, then "Answer 38" lines.
  function parseText(txt) {
    const blocks = txt.replace(/\r/g, '').split(/\n\s*\n/).map((b) => b.split('\n').map((l) => l.trim()).filter(Boolean)).filter((b) => b.length);
    return blocks.map((lines) => ({
      text: lines[0].replace(/^(q(uestion)?\s*\d*\s*[:.)-]|\d+\s*[.)])\s*/i, ''),
      answers: lines.slice(1).map((l) => {
        const m = /^(?:\d+\s*[.)]\s*)?(.*?)[\s,;:|–-]+(\d{1,3})\s*(?:pts?|points?)?$/i.exec(l);
        return m ? { text: m[1].trim(), points: Number(m[2]) } : { text: l.replace(/^\d+\s*[.)]\s*/, ''), points: 0 };
      }).slice(0, 8),
    }));
  }
  function parseImport(raw) {
    const txt = raw.trim();
    if (!txt) throw new Error('Paste some questions or choose a file first.');
    if (/^[[{]/.test(txt)) {
      let j;
      try { j = JSON.parse(txt); } catch (e) { throw new Error('That JSON file could not be read: ' + e.message); }
      if (Array.isArray(j)) j = j.length && j[0].questions ? j[0] : { questions: j };
      if (j.sets && Array.isArray(j.sets)) j = j.sets[0];
      if (!j || !Array.isArray(j.questions)) throw new Error('No "questions" list found in that file.');
      return { title: j.title, questions: j.questions, fastMoney: j.fastMoney || [] };
    }
    return { questions: parseText(txt), fastMoney: [] };
  }
  const norm = (q) => ({ text: String(q.text || q.question || '').trim(), answers: (q.answers || []).map((a) => (typeof a === 'string' ? { text: a, points: 0 } : { text: String(a.text || a.answer || ''), points: Math.max(0, Math.min(100, Math.round(Number(a.points) || 0))) })).filter((a) => a.text).slice(0, 8) });
  $('#import-go').addEventListener('click', async () => {
    try {
      const data = parseImport($('#import-text').value);
      const qs = data.questions.map(norm).filter((q) => q.text);
      const fm = (data.fastMoney || []).map(norm).filter((q) => q.text);
      if (!qs.length && !fm.length) throw new Error('No questions found. Check the format above.');
      if ($('#import-mode').value === 'new') {
        await createSet({ title: data.title || 'Imported questions', questions: qs, fastMoney: fm.slice(0, 5) }, `Imported ${qs.length} questions into a new set`);
      } else {
        set.questions.push(...qs);
        set.fastMoney = set.fastMoney.concat(fm).slice(0, 5);
        markDirty('set'); renderSet();
        toast(`Added ${qs.length} questions — press Save to keep them`);
      }
      dlg.classList.add('hidden');
    } catch (e) { toast(e.message, true); }
  });

  // ---------------------------------------------------------------- settings
  function renderSettings() {
    const s = settings;
    $('#s-title').value = s.title;
    $('#s-subtitle').value = s.subtitle;
    $('#teams').innerHTML = s.teams.map((t, i) => `
      <div class="team-row" data-team="${i}">
        <label class="field"><span>Team ${i + 1} name</span><input class="t-name" maxlength="28" value="${esc(t.name)}"></label>
        <input type="color" class="t-color" value="${t.color}" title="Pick any colour">
        <div class="swatches" style="grid-column:1/-1">${PALETTE.map((c) => `<button type="button" data-c="${c}" class="${c === t.color ? 'on' : ''}" style="background:${c}" title="${c}"></button>`).join('')}</div>
      </div>`).join('');
    $('#s-rounds').value = s.rounds;
    renderMults();
    $('#s-fm').checked = s.fastMoney;
    $('#s-fm-target').value = s.fastMoneyTarget;
    $('#s-fm-s1').value = s.fastMoneySeconds[0];
    $('#s-fm-s2').value = s.fastMoneySeconds[1];
    $('#s-sound').checked = s.sound;
    $('#s-out').value = s.soundOutput || 'board';
    $('#s-hideq').checked = s.hideQuestions !== false;
    $('#s-volume').value = s.volume;
    Sfx.setVolume(s.volume);
  }
  function renderMults() {
    const s = settings;
    while (s.multipliers.length < s.rounds) s.multipliers.push(1);
    s.multipliers = s.multipliers.slice(0, s.rounds);
    $('#mults').innerHTML = s.multipliers.map((m, i) => `
      <div class="mrow" data-r="${i}"><b>Round ${i + 1}</b>
        <div class="chips">${[1, 2, 3].map((v) => `<button type="button" data-m="${v}" class="${m === v ? 'on' : ''}">${v === 1 ? 'Normal' : v === 2 ? 'Double' : 'Triple'}</button>`).join('')}</div>
      </div>`).join('');
  }
  const sWrap = $('#tab-settings');
  sWrap.addEventListener('input', (e) => {
    const t = e.target, s = settings;
    if (t.id === 's-title') s.title = t.value;
    else if (t.id === 's-subtitle') s.subtitle = t.value;
    else if (t.classList.contains('t-name')) s.teams[Number(t.closest('[data-team]').dataset.team)].name = t.value;
    else if (t.classList.contains('t-color')) {
      const row = t.closest('[data-team]');
      s.teams[Number(row.dataset.team)].color = t.value;
      row.querySelectorAll('[data-c]').forEach((b) => b.classList.toggle('on', b.dataset.c === t.value));
    } else if (t.id === 's-rounds') { s.rounds = Math.max(1, Math.min(20, Number(t.value) || 1)); renderMults(); }
    else if (t.id === 's-fm') s.fastMoney = t.checked;
    else if (t.id === 's-fm-target') s.fastMoneyTarget = Number(t.value) || 200;
    else if (t.id === 's-fm-s1') s.fastMoneySeconds[0] = Number(t.value) || 20;
    else if (t.id === 's-fm-s2') s.fastMoneySeconds[1] = Number(t.value) || 25;
    else if (t.id === 's-sound') s.sound = t.checked;
    else if (t.id === 's-out') s.soundOutput = t.value;
    else if (t.id === 's-hideq') s.hideQuestions = t.checked;
    else if (t.id === 's-volume') { s.volume = Number(t.value); Sfx.setVolume(s.volume); }
    else return;
    markDirty('settings');
  });
  sWrap.addEventListener('click', (e) => {
    const c = e.target.closest('[data-c]');
    if (c) {
      const row = c.closest('[data-team]');
      settings.teams[Number(row.dataset.team)].color = c.dataset.c;
      row.querySelector('.t-color').value = c.dataset.c;
      row.querySelectorAll('[data-c]').forEach((b) => b.classList.toggle('on', b === c));
      return markDirty('settings');
    }
    const m = e.target.closest('[data-m]');
    if (m) {
      settings.multipliers[Number(m.closest('[data-r]').dataset.r)] = Number(m.dataset.m);
      renderMults();
      return markDirty('settings');
    }
    const snd = e.target.closest('[data-s]');
    if (snd) { Sfx.unlock(); Sfx.setEnabled(true); Sfx.play(snd.dataset.s); }
  });

  // ---------------------------------------------------------------- save
  function problems() {
    const bad = [];
    const check = (list, label) => set[list].forEach((q, i) => {
      if (!q.text.trim()) bad.push(`${label} ${i + 1} has no question text`);
      else if (q.answers.filter((a) => a.text.trim()).length < 1) bad.push(`${label} ${i + 1} has no answers`);
    });
    check('questions', 'Question'); check('fastMoney', 'Fast Feast question');
    return bad;
  }
  async function save() {
    const bad = problems();
    if (bad.length) { toast(bad[0], true); return false; }
    try {
      $('#save').disabled = true;
      if (dirtySet) {
        const saved = await api(`/api/feud/sets/${encodeURIComponent(set.id)}`, { method: 'PUT', body: JSON.stringify(set) });
        sets = sets.map((s) => (s.id === saved.id ? saved : s));
        set = JSON.parse(JSON.stringify(saved));
        renderSet();
      }
      if (dirtySettings) { settings = await api('/api/feud/settings', { method: 'PUT', body: JSON.stringify(settings) }); renderSettings(); }
      fillSetSelect();
      markClean();
      toast('Saved');
      return true;
    } catch (e) { toast(e.message, true); return false; }
    finally { $('#save').disabled = false; }
  }
  $('#save').addEventListener('click', save);
  addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); save(); } });
  $('#play-set').addEventListener('click', async () => {
    if ((dirtySet || dirtySettings) && !(await save())) return;
    if (!confirm(`Start a new game with "${set.title}"? Scores reset to 0.`)) return;
    try {
      await api('/api/feud/load', { method: 'POST', body: JSON.stringify({ setId: set.id }) });
      settings = await api('/api/feud/settings');
      fillSetSelect();
      toast('New game ready — the board shows the title screen');
    } catch (e) { toast(e.message, true); }
  });

  // ---------------------------------------------------------------- start
  (async function init() {
    try {
      [sets, settings] = await Promise.all([api('/api/feud/sets'), api('/api/feud/settings')]);
      selectSet(settings.setId);
      renderSettings();
    } catch (e) { toast(e.message, true); }
  })();
})();
