(function () {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let pin = '';
  try { pin = localStorage.getItem('feudPin') || ''; } catch (_) {}
  let D = null;            // last host view from the server
  let es = null;
  let clockOffset = 0;
  let setsCache = null;

  // ---------------------------------------------------------------- server
  async function api(url, opts = {}) {
    let r;
    try {
      r = await fetch(url, { ...opts, headers: { 'Content-Type': 'application/json', 'X-Host-Pin': pin, ...(opts.headers || {}) } });
    } catch (_) { throw new Error("Can't reach the game server"); }
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && j.pin) { askPin(); throw new Error('PIN needed'); }
    if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
    return j;
  }
  async function act(type, extra = {}) {
    try {
      const j = await api('/api/feud/action', { method: 'POST', body: JSON.stringify({ type, ...extra }) });
      render(j);
      return j;
    } catch (e) { if (e.message !== 'PIN needed') toast(e.message, true); }
  }
  async function loadSet(setId) {
    try { render(await api('/api/feud/load', { method: 'POST', body: JSON.stringify({ setId }) })); } catch (e) { toast(e.message, true); }
  }

  function connect() {
    if (es) es.close();
    es = new EventSource('/api/feud/stream?role=host&pin=' + encodeURIComponent(pin));
    es.addEventListener('state', (e) => { $('#dot').classList.add('ok'); render(JSON.parse(e.data)); });
    es.onerror = () => $('#dot').classList.remove('ok');
  }
  function askPin() { $('#pin').classList.remove('hidden'); setTimeout(() => $('#pin-input').focus(), 50); }
  $('#pin-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    pin = $('#pin-input').value.trim();
    const ok = await fetch('/api/feud/pin', { method: 'POST', headers: { 'X-Host-Pin': pin } }).then((r) => r.json()).then((j) => j.ok).catch(() => false);
    if (!ok) { $('#pin-err').textContent = 'That PIN is not right'; return; }
    try { localStorage.setItem('feudPin', pin); } catch (_) {}
    $('#pin').classList.add('hidden');
    start();
  });

  // ---------------------------------------------------------------- helpers
  const team = (i) => D.settings.teams[i];
  const tBtn = (i, label, act2, extra = '', cls = '') => `<button class="team-btn ${cls}" style="--c:${team(i).color}" data-act="${act2}" data-team="${i}" ${extra}>${label}</button>`;
  const show = (sel, on) => $(sel).classList.toggle('hidden', !on);
  const live = (g) => g.phase === 'round' && g.awarded === null;

  // ---------------------------------------------------------------- render
  function render(data) {
    D = data;
    clockOffset = data.serverNow - Date.now();
    const g = data.game, st = data.settings;
    $('#h-title').textContent = st.title;
    $('#undo').disabled = !data.canUndo;
    $('#m-sound').textContent = `Sound on the board: ${st.sound ? 'on' : 'off'} (tap to change)`;
    const roundTxt = g.roundNo > st.rounds ? `Bonus round ${g.roundNo}` : `Round ${g.roundNo} of ${st.rounds}`;
    $('#h-phase').textContent = `${{ lobby: 'Title screen', round: roundTxt, final: 'Winner screen', fastmoney: 'Fast Feast' }[g.phase]} · ${data.set.title}`;

    renderScores(g, st);
    renderCoach(g, st);
    show('#p-round', g.phase === 'round');
    show('#p-fix', g.phase === 'round');
    show('#p-fm', g.phase === 'fastmoney');
    if (g.phase === 'round') { renderRound(g, st); renderFix(g, st); }
    if (g.phase === 'fastmoney') renderFm(g);
    const tvNow = g.phase === 'lobby' && !g.overlay ? 'title' : (g.overlay || '');
    document.querySelectorAll('[data-ov]').forEach((b) => b.classList.toggle('on', tvNow === b.dataset.ov));
    $('#v-captions').checked = g.captions !== false;
    $('#v-scores').checked = !!g.hideScores;
    (window.HostHooks || []).forEach((f) => { try { f(data); } catch (e) { console.warn(e); } });
  }

  function renderScores(g, st) {
    const playing = live(g) ? (g.steal && g.control != null ? 1 - g.control : g.control) : null;
    $('#scores').innerHTML = [0, 1].map((i) => `
      <button class="score ${playing === i ? 'on' : ''}" style="--c:${st.teams[i].color}" data-score="${i}" title="Tap to change the score">
        <span class="n">${esc(st.teams[i].name)}</span>
        <span class="s">${g.scores[i]}</span>
        ${playing === i ? `<span class="tag">${g.steal ? 'Stealing' : 'Playing'}</span>` : '<span class="tag ghost">Edit</span>'}
      </button>`).join('');
  }
  $('#scores').addEventListener('click', (e) => {
    const b = e.target.closest('[data-score]');
    if (!b) return;
    const i = Number(b.dataset.score);
    sheet(`<h3>${esc(team(i).name)}: <span id="sv-now">${D.game.scores[i]}</span> points</h3>
      <div class="adj-grid">${[-50, -10, -5, -1, 1, 5, 10, 50].map((d) => `<button class="btn ${d < 0 ? 'ghost' : ''}" data-d="${d}">${d > 0 ? '+' : '−'}${Math.abs(d)}</button>`).join('')}</div>
      <div class="set-row"><input id="sv" type="number" inputmode="numeric" placeholder="Type a score"><button class="btn pumpkin" id="sv-ok">Set</button></div>
      <button class="btn ghost wide" data-close>Done</button>`);
    $('#sheet').onclick = async (ev) => {
      const d = ev.target.closest('[data-d]');
      if (d) { await act('adjust', { team: i, delta: Number(d.dataset.d) }); $('#sv-now').textContent = D.game.scores[i]; }
    };
    $('#sv-ok').onclick = async () => { if ($('#sv').value === '') return; await act('setScore', { team: i, value: Number($('#sv').value) }); closeSheet(); };
  });

  // ---------------------------------------------------------------- "what to do now"
  function coach(step, title, text, actions) {
    $('#coach-step').textContent = step;
    $('#coach-title').innerHTML = title;
    $('#coach-text').innerHTML = text;
    const html = actions.join('');
    const box = $('#coach-actions');
    if (box._html !== html) { box.innerHTML = html; box._html = html; }
  }

  function renderCoach(g, st) {
    const box = $('#coach');
    box.className = 'coach';
    if (g.phase === 'lobby' && !(D.set.questions || []).length) {
      coach('Getting started', 'First, add your questions',
        'This question set is empty. Open the <b>editor</b> to write your own survey questions (or import a file), then come back here to start the game.',
        ['<a class="btn pumpkin big-btn" href="/feud/editor">Open the editor ✏️</a>']);
      return;
    }
    if (g.phase === 'lobby') {
      const opts = (setsCache || [{ id: D.set.id, title: D.set.title, questions: D.set.questions }])
        .map((s) => `<option value="${esc(s.id)}" ${s.id === D.set.id ? 'selected' : ''}>${esc(s.title)} (${s.questions.length} questions)</option>`).join('');
      coach('Getting started', 'Ready when you are',
        'The TV shows the title and three simple rules — read them out loud. Split the family into two teams, then start round 1.',
        [`<button class="btn pumpkin big-btn" data-act="startRound">Start round 1 ▶</button>`,
          `<label class="field"><span>Questions</span><select id="set-select">${opts}</select></label>`]);
      if (!setsCache) api('/api/feud/sets').then((s) => { setsCache = s; if (D.game.phase === 'lobby') renderCoach(D.game, D.settings); }).catch(() => {});
      return;
    }
    if (g.phase === 'final') {
      coach('Game over', 'The winner is on the TV 🎉', 'Play the Fast Feast bonus round, go back to the board, or start again.',
        [st.fastMoney ? '<button class="btn pumpkin big-btn" data-act="fmStart">Play Fast Feast ▶</button>' : '',
          '<div class="two"><button class="btn ghost" data-act="backToGame">Back to the board</button><button class="btn ghost" data-act="newGameAsk">New game</button></div>']);
      return;
    }
    if (g.phase === 'fastmoney') return fmCoach(g);

    // ---- a main round
    const q = g.question;
    const step = g.roundNo > st.rounds ? `Bonus round ${g.roundNo}` : `Round ${g.roundNo} of ${st.rounds}${g.multiplier > 1 ? ` · ×${g.multiplier} points` : ''}`;
    const all = q.answers.every((a) => a.revealed);
    if (g.awarded !== null) {
      const last = g.roundNo >= st.rounds;
      const who = g.awarded === 'none' ? 'Nobody scored this round' : `${esc(team(g.awarded).name)} won ${g.lastAward} points`;
      box.classList.add('done');
      coach(step, who, last
        ? `That was the last round. Play the Fast Feast bonus, or show the winner.${q.answers.some((a) => !a.revealed) ? ' You can also reveal the answers nobody got.' : ''}`
        : `Next up: round ${g.roundNo + 1}.${q.answers.some((a) => !a.revealed) ? ' Want to show the answers nobody got first? Tap "Reveal the rest".' : ''}`,
      [last && st.fastMoney ? '<button class="btn pumpkin big-btn" data-act="fmStart">Play Fast Feast ▶</button>' : '',
        `<button class="btn ${last ? 'ghost' : 'pumpkin big-btn'}" data-act="startRound">${last ? 'Play a bonus round' : `Start round ${g.roundNo + 1} ▶`}</button>`,
        `<div class="two">${q.answers.some((a) => !a.revealed) ? '<button class="btn ghost" data-act="revealRest">Reveal the rest</button>' : ''}<button class="btn ${last ? '' : 'ghost'}" data-act="finish">Show the winner</button></div>`]);
      return;
    }
    if (g.qShown === false) {
      box.classList.add('faceoff');
      coach(`${step} · Question`, 'Read the question out loud 🎤',
        `The TV shows it blurred for now: <b>“${esc(q.text)}”</b><br>Build it up, then press <b>Reveal</b> and it types itself onto the screen.`,
        ['<button class="btn pumpkin big-btn" data-act="qReveal">Reveal the question ▶</button>']);
      return;
    }
    if (g.control == null) {
      box.classList.add('faceoff');
      coach(`${step} · Face-off`, 'Face-off: who answered first?',
        'Read the question out loud. One player from each team gets a turn — <b>tap the answer</b> if it\'s on the board, or press <b>Wrong</b>. Then tap the team that won: they play the round.',
        [`<div class="two">${tBtn(0, `${esc(team(0).name)} play`, 'control')}${tBtn(1, `${esc(team(1).name)} play`, 'control')}</div>`]);
      return;
    }
    if (g.steal) {
      const thief = 1 - g.control;
      box.classList.add('steal');
      coach(`${step} · Steal`, `${esc(team(thief).name)} can steal ${g.bank} points`,
        `Three strikes! ${esc(team(thief).name)} talk it over and give <b>one</b> answer. If it's on the board, tap it above first, then press <b>Steal worked</b>.`,
        [`<div class="two">${tBtn(thief, `✓ Steal worked<small>${esc(team(thief).name)} +${g.bank}</small>`, 'award')}${tBtn(g.control, `✕ Missed<small>${esc(team(g.control).name)} +${g.bank}</small>`, 'stealMissed', '', 'outline')}</div>`]);
      return;
    }
    if (all) {
      box.classList.add('cleared');
      coach(step, 'Board cleared! 🎉', `${esc(team(g.control).name)} found every answer. Give them the points.`,
        [tBtn(g.control, `Give ${g.bank} points to ${esc(team(g.control).name)}`, 'award', '', 'big')]);
      return;
    }
    const left = 3 - g.strikes;
    coach(step, `${esc(team(g.control).name)} are playing`,
      `Ask each player in turn. <b>Tap the answer</b> when they get one; press <b>Wrong</b> when they miss (${left} ${left === 1 ? 'strike' : 'strikes'} left before the other team can steal).`,
      [`<button class="btn ghost small" data-act="awardEarly">End the round now and give the points…</button>`]);
  }

  // all coach buttons share one handler
  $('#coach').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const t = b.dataset.act, tm = b.dataset.team != null ? Number(b.dataset.team) : undefined;
    if (t === 'control' || t === 'award') return act(t, { team: tm });
    if (t === 'stealMissed') return stealMissed();
    if (t === 'awardEarly') return awardSheet();
    if (t === 'newGameAsk') return newGameSheet();
    if (t === 'fmStart') return fmPicker();
    if (t === 'qReveal') return act('question', { show: true });
    if (t === 'fmRevealNext' || t === 'fmEnd' || t === 'backToGame' || t === 'finish' || t === 'revealRest' || t === 'startRound') return act(t);
    if (t === 'fmPlayer') return act('fmPlayer', { player: Number(b.dataset.player) });
    if (t === 'fmTimer') return act('fmTimer', { cmd: b.dataset.cmd });
  });
  $('#coach').addEventListener('change', (e) => { if (e.target.id === 'set-select') loadSet(e.target.value).then(() => toast('Questions loaded')); });

  async function stealMissed() {
    const said = $('#said').value.trim();
    $('#said').value = '';
    const owner = D.game.control;
    await act('buzz', { said });
    setTimeout(() => act('award', { team: owner }), said ? 1600 : 900);
  }
  function awardSheet() {
    const g = D.game;
    sheet(`<h3>End round ${g.roundNo} now?</h3><p class="hint">Use this if you're stopping early. Normally a round ends when the board is cleared or after a steal.</p>
      <div class="two">${tBtn(0, `${esc(team(0).name)}<small>+${g.bank}</small>`, 'award')}${tBtn(1, `${esc(team(1).name)}<small>+${g.bank}</small>`, 'award')}</div>
      <button class="btn ghost wide" data-act="noAward">Nobody gets the points</button>
      <button class="btn ghost wide" data-close>Cancel</button>`);
    $('#sheet').onclick = (ev) => {
      const b = ev.target.closest('[data-act]');
      if (!b) return;
      closeSheet();
      if (b.dataset.act === 'noAward') act('noAward'); else act('award', { team: Number(b.dataset.team) });
    };
  }

  // ---------------------------------------------------------------- main round
  function renderRound(g, st) {
    const q = g.question;
    $('#r-label').textContent = g.roundNo > st.rounds ? `Bonus round` : `Round ${g.roundNo}`;
    $('#r-mult').textContent = `×${g.multiplier} points`;
    show('#r-mult', g.multiplier > 1);
    $('#r-question').textContent = q ? q.text : '';
    $('#q-reveal').classList.toggle('hidden', g.qShown !== false);
    $('#q-hide').classList.toggle('hidden', g.qShown === false || g.awarded !== null);
    $('#r-answers').innerHTML = q.answers.map((a, i) => `
      <div class="ans-row">
        <button class="ans ${a.revealed ? 'open' : ''} ${i === 0 ? 'top' : ''}" data-i="${i}">
          <span class="i">${a.revealed ? '✓' : i + 1}</span><span class="t">${esc(a.text)}</span><span class="p">${a.points * g.multiplier}</span>
        </button>
        ${i === 0 && !a.revealed ? `<button class="drum-btn" data-drum="${i}" title="Drumroll, then reveal" aria-label="Drumroll, then reveal ${esc(a.text)}"><b>🥁</b><small>Drum</small></button>` : ''}
      </div>`).join('');
    renderWho(g, st);

    const isLive = live(g);
    const label = !isLive ? 'Buzz' : g.control == null ? 'Wrong (face-off)' : g.steal ? 'Missed the steal' : `Wrong · strike ${g.strikes + 1}`;
    $('#wrong-label').textContent = label;
    $('#wrong').classList.toggle('soft', !isLive);
  }
  // ---- who's answering (team + optional name; recent names become one-tap chips)
  let recent = [];
  try { recent = JSON.parse(localStorage.getItem('feudNames') || '[]'); } catch (_) {}
  function renderWho(g, st) {
    const cur = g.answering;
    show('#who', live(g));
    // the playing team (the one strikes count for) is filled in; the one answering right now glows
    const playing = g.steal && g.control != null ? 1 - g.control : g.control;
    $('#who-teams').innerHTML = [0, 1].map((i) => `<button class="team-btn ${cur && cur.team === i ? 'lit' : ''} ${playing === i ? '' : 'outline'}" style="--c:${st.teams[i].color}" data-who="${i}">🎤 ${esc(st.teams[i].name)}<small>${playing === i ? (g.steal ? 'Stealing' : 'Playing') : g.control == null ? 'Face-off' : 'Tap to switch'}</small></button>`).join('');
    $('#who-chips').innerHTML = recent.map((r, k) => `<button class="${cur && cur.name === r.name && cur.team === r.team ? 'on' : ''}" style="--c:${st.teams[r.team] ? st.teams[r.team].color : '#888'}" data-chip="${k}">${esc(r.name)}</button>`).join('');
  }
  function sayAnswering(team, name) {
    const cur = D.game.answering;
    if (cur && cur.team === team && (cur.name || '') === (name || '')) return act('answering', {});   // tap again = off
    if (name) {
      recent = [{ name, team }, ...recent.filter((r) => r.name.toLowerCase() !== name.toLowerCase())].slice(0, 12);
      try { localStorage.setItem('feudNames', JSON.stringify(recent)); } catch (_) {}
    }
    return act('answering', { team, name });
  }
  $('#who').addEventListener('click', (e) => {
    const t = e.target.closest('[data-who]');
    if (t) { const name = $('#who-name').value.trim(); $('#who-name').value = ''; return sayAnswering(Number(t.dataset.who), name); }
    const c = e.target.closest('[data-chip]');
    if (c) { const r = recent[Number(c.dataset.chip)]; if (r) sayAnswering(r.team, r.name); }
  });
  $('#who-chips').addEventListener('contextmenu', (e) => {      // long-press a name to forget it
    const c = e.target.closest('[data-chip]');
    if (!c) return;
    e.preventDefault();
    recent.splice(Number(c.dataset.chip), 1);
    try { localStorage.setItem('feudNames', JSON.stringify(recent)); } catch (_) {}
    renderWho(D.game, D.settings);
  });
  // how a tapped answer is revealed: plain flip, flip + NAILED IT!, or drumroll first (remembered on this phone)
  const RS_HINT = {
    plain: 'Flips straight away. The #1 answer still gets the gold TOP ANSWER pop.',
    party: 'Flips straight away, then a big NAILED IT! The #1 answer gets the gold TOP ANSWER pop.',
    top: 'Answers flip with a NAILED IT! The #1 answer gets a short drumroll first, then the gold TOP ANSWER pop.',
  };
  let revealStyle = 'top';
  try { revealStyle = localStorage.getItem('feudReveal2') || 'top'; } catch (_) {}
  if (!RS_HINT[revealStyle]) revealStyle = 'top';
  function drawRS() {
    document.querySelectorAll('#reveal-style [data-rs]').forEach((b) => b.classList.toggle('on', b.dataset.rs === revealStyle));
    $('#rs-hint').textContent = RS_HINT[revealStyle] || '';
  }
  drawRS();
  $('#reveal-style').addEventListener('click', (e) => {
    const b = e.target.closest('[data-rs]');
    if (!b) return;
    revealStyle = b.dataset.rs; drawRS();
    try { localStorage.setItem('feudReveal2', revealStyle); } catch (_) {}
  });

  $('#r-answers').addEventListener('click', (e) => {
    const d = e.target.closest('[data-drum]');
    if (d) return act('reveal', { index: Number(d.dataset.drum), dramatic: true });
    const b = e.target.closest('[data-i]');
    if (!b) return;
    const i = Number(b.dataset.i);
    const a = D.game.question.answers[i];
    if (!a.revealed) return act('reveal', { index: i, dramatic: revealStyle === 'top' && i === 0, celebrate: revealStyle !== 'plain' });
    sheet(`<h3>Flip "${esc(a.text)}" back over?</h3><p class="hint">It disappears from the TV${live(D.game) ? ` and ${a.points * D.game.multiplier} points come off the round` : ''}.</p>
      <div class="two"><button class="btn ghost" data-close>Keep it</button><button class="btn cranberry" id="hide-ok">Flip it back</button></div>`);
    $('#hide-ok').onclick = () => { closeSheet(); act('hide', { index: i }); };
  });
  function wrong() {
    const g = D.game;
    const said = $('#said').value.trim();
    $('#said').value = '';
    if (live(g) && g.control != null) return act('strike', { said });
    return act('buzz', { said });
  }
  $('#wrong').addEventListener('click', () => {
    if (live(D.game) && D.game.steal) return stealMissed();
    wrong();
  });
  $('#said').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#wrong').click(); } });

  // ---------------------------------------------------------------- fix panel
  function renderFix(g, st) {
    $('#fx-bank').textContent = g.awarded !== null && g.awarded !== 'none' ? g.lastAward : g.bank;
    $('#fx-strikes').textContent = g.strikes;
    $('#fx-control').innerHTML = [0, 1].map((i) => tBtn(i, esc(team(i).name), 'control', '', g.control === i ? '' : 'outline')).join('');
    $('#fx-noaward').disabled = !live(g);
  }
  $('#p-fix').addEventListener('click', (e) => {
    const g = D.game;
    const bk = e.target.closest('[data-bank]');
    if (bk) {
      const cur = g.awarded !== null && g.awarded !== 'none' ? g.lastAward : g.bank;
      return act('setBank', { value: Math.max(0, cur + Number(bk.dataset.bank)) });
    }
    if (e.target.id === 'fx-bank') {
      sheet(`<h3>Round points</h3><div class="set-row"><input id="bv" type="number" inputmode="numeric" value="${e.target.textContent}"><button class="btn pumpkin" id="bv-ok">Set</button></div><button class="btn ghost wide" data-close>Cancel</button>`);
      $('#bv').select();
      $('#bv-ok').onclick = () => { closeSheet(); act('setBank', { value: Number($('#bv').value) || 0 }); };
      return;
    }
    if (e.target.id === 'fx-strike-minus') return act('setStrikes', { value: g.strikes - 1 });
    if (e.target.id === 'fx-strike-plus') return act('setStrikes', { value: g.strikes + 1 });
    const c = e.target.closest('[data-act="control"]');
    if (c) return act('control', { team: Number(c.dataset.team) });
    if (e.target.id === 'fx-reveal-rest') return act('revealRest');
    if (e.target.id === 'fx-change') return changeQuestion();
    if (e.target.id === 'fx-noaward') return act('noAward');
    if (e.target.id === 'fx-next') return act('startRound');
  });
  $('#r-change').addEventListener('click', changeQuestion);

  function changeQuestion() {
    const g = D.game;
    const started = g.question && g.question.answers.some((a) => a.revealed);
    sheet(`<h3>Change the question</h3>
      <p class="hint">${live(g) ? `Swaps the question for round ${g.roundNo}${started ? ' and clears what\'s on the board' : ''}. Scores stay the same.` : 'Starts the next round with the question you pick.'}</p>
      <div class="qlist">${D.set.questions.map((q) => `<button data-q="${q.i}" class="${q.i === g.qIndex ? 'cur' : g.used.includes(q.i) ? 'used' : ''}"><span class="k">${q.i + 1}</span><span>${esc(q.text)}${q.i === g.qIndex ? ' <i>(now)</i>' : g.used.includes(q.i) ? ' <i>(played)</i>' : ''}</span></button>`).join('')}</div>
      <button class="btn ghost wide" data-close>Cancel</button>`);
    $('#sheet').onclick = (ev) => {
      const b = ev.target.closest('[data-q]');
      if (!b) return;
      closeSheet();
      act('swapQuestion', { qIndex: Number(b.dataset.q) }).then(() => toast('Question changed'));
    };
  }

  // ---------------------------------------------------------------- fast feast
  function fmStage(fm) {
    const p = fm.player;
    const list = fm.entries[p - 1];
    const revealing = list.some((e) => e.shown > 0);
    const allShown = list.every((e) => e.shown >= 2);
    if (fm.done) return 'done';
    if (!revealing) return `answer${p}`;
    if (!allShown) return `reveal${p}`;
    return p === 1 ? 'p1done' : 'p2done';
  }

  function fmCoach(g) {
    const fm = g.fm;
    const stage = fmStage(fm);
    const p = fm.player;
    const at = { answer1: 0, reveal1: 1, p1done: 1, answer2: 2, reveal2: 3, p2done: 3, done: 4 }[stage];
    $('#fm-steps').innerHTML = ['Player 1 answers', 'Show P1', 'Player 2 answers', 'Show P2', 'Result']
      .map((s, i) => `<span class="${i < at ? 'past' : i === at ? 'now' : ''}">${s}</span>`).join('<i>›</i>');
    const need = Math.max(0, fm.target - fm.total);
    const next = (() => {
      const list = fm.entries[p - 1];
      const r = list.findIndex((e) => e.shown < 2);
      if (r < 0) return null;
      const e = list[r];
      return e.shown === 0 ? `Show answer ${r + 1}: ${e.text ? `"${esc(e.text)}"` : '(no answer)'}` : `Show the points: ${e.points}`;
    })();
    const secs = (D.settings.fastMoneySeconds || [20, 25])[p - 1];
    show('#timer-card', stage === 'answer1' || stage === 'answer2');
    if (stage === 'answer1') {
      coach('Fast Feast · Player 1', 'Player 1: answer time',
        `Send Player 2 out of the room. Press <b>Start timer</b> (${secs} s), read each question, and <b>tap what Player 1 says</b> below. Nothing shows on the TV until you reveal.`,
        [`<button class="btn ghost big-btn" data-act="fmRevealNext">Done — show Player 1's answers on TV ▶</button>`]);
    } else if (stage === 'answer2') {
      coach('Fast Feast · Player 2', 'Player 2: answer time',
        `Bring Player 2 back. Press <b>Start timer</b> (${secs} s) and read the same questions. If they say what Player 1 said, press <b>Already said</b> and they answer again. They need <b>${need}</b> points.`,
        [`<button class="btn ghost big-btn" data-act="fmRevealNext">Done — show Player 2's answers on TV ▶</button>`]);
    } else if (stage === 'reveal1' || stage === 'reveal2') {
      coach(`Fast Feast · Show Player ${p}`, `Show Player ${p}'s answers`,
        'Each press shows the next answer, then how many people said it. Build it up!',
        [`<button class="btn pumpkin big-btn reveal-btn" data-act="fmRevealNext">${next} ▶</button>`]);
    } else if (stage === 'p1done') {
      coach('Fast Feast', `Player 1 scored ${fm.total}`, `Player 2 needs <b>${need}</b> more to reach ${fm.target}. Player 1's answers get covered on the TV.`,
        ['<button class="btn pumpkin big-btn" data-act="fmPlayer" data-player="2">Player 2\'s turn ▶</button>']);
    } else if (stage === 'p2done') {
      coach('Fast Feast', `Total: ${fm.total} of ${fm.target}`, fm.total >= fm.target ? 'They made it! Play the celebration.' : 'Not quite — play the result.',
        [`<button class="btn pumpkin big-btn" data-act="fmEnd">${fm.total >= fm.target ? 'Celebrate the win 🎉' : 'Play the result'}</button>`]);
    } else {
      coach('Fast Feast · Done', fm.total >= fm.target ? `They won with ${fm.total}! 🎉` : `${fm.total} points — so close!`, 'Back to the board, show the winner, or play again.',
        ['<div class="two"><button class="btn ghost" data-act="backToGame">Back to the game</button><button class="btn pumpkin" data-act="finish">Show the winner</button></div>']);
    }
  }

  let fmBuilt = null, timerRaf = null;
  function renderFm(g) {
    const fm = g.fm;
    const p = fm.player;
    const stage = fmStage(fm);
    $('#fm-hide').checked = fm.hideP1;
    const key = `${p}:${fm.id}`;
    const box = $('#fm-rows');
    if (fmBuilt !== key) {
      fmBuilt = key;
      box.innerHTML = fm.questions.map((q, i) => `
        <div class="fmq" data-row="${i}">
          <div class="qt"><span class="qn">${i + 1}</span><span>${esc(q.text)}</span><span class="badge"></span><button class="linkbtn swap" data-swap title="Use a different question here">Change</button></div>
          ${p === 2 ? '<div class="other"></div>' : ''}
          <div class="chips">${q.answers.map((a) => `<button data-pick="${esc(a.text)}" data-pts="${a.points}">${esc(a.text)}<b>${a.points}</b></button>`).join('')}</div>
          <div class="entry">
            <input class="e-text" placeholder="Other answer…" maxlength="50">
            <input class="e-pts" type="number" inputmode="numeric" min="0" max="100" placeholder="pts" title="Points">
            ${p === 2 ? '<button class="btn small cranberry dup" data-dup title="They repeated Player 1\'s answer: buzz and they answer again">Already said</button>' : ''}
          </div>
        </div>`).join('');
    }
    fm.questions.forEach((q, i) => {
      const row = box.children[i];
      const e = fm.entries[p - 1][i];
      const t = row.querySelector('.e-text'), pt = row.querySelector('.e-pts');
      const onList = q.answers.some((a) => a.text === e.text);
      if (document.activeElement !== t) t.value = onList || e.text === '—' ? '' : e.text;
      if (document.activeElement !== pt) pt.value = e.text ? e.points : '';
      row.querySelectorAll('[data-pick]').forEach((c) => c.classList.toggle('on', c.dataset.pick === e.text));
      row.classList.toggle('has', !!e.text);
      row.classList.toggle('shown2', e.shown >= 2);
      row.querySelector('.badge').textContent = e.shown >= 2 ? 'on TV ✓' : e.shown === 1 ? 'answer on TV' : e.text ? 'ready' : '';
      if (p === 2) {
        const o = fm.entries[0][i];
        const same = o.text && e.text && o.text.toLowerCase() === e.text.toLowerCase();
        row.querySelector('.other').innerHTML = `Player 1 said: <b>${o.text && o.text !== '—' ? esc(o.text) : 'nothing'}</b>${o.text && o.text !== '—' ? ` (${o.points})` : ''}${same ? ' <span class="warn">— same answer! Press "Already said"</span>' : ''}`;
        row.classList.toggle('same', !!same);
      }
    });
    box.classList.toggle('locked', stage !== `answer${p}` && stage !== `reveal${p}`);
    cancelAnimationFrame(timerRaf);
    tick(fm.timer);
  }
  function tick(tm) {
    const left = tm.running ? Math.max(0, Math.ceil((tm.endsAt - (Date.now() + clockOffset)) / 1000)) : tm.remaining;
    $('#fm-time').textContent = left;
    $('#fm-time').classList.toggle('run', tm.running);
    $('#fm-time').classList.toggle('low', left <= 5);
    const go = $('#fm-go');
    go.textContent = tm.running ? 'Pause' : left <= 0 ? "Time's up!" : tm.remaining < ((D.settings.fastMoneySeconds || [20, 25])[D.game.fm.player - 1]) ? 'Keep going' : 'Start timer';
    go.disabled = !tm.running && left <= 0;
    go.className = `btn big-btn ${tm.running ? '' : 'pumpkin'}`;
    if (tm.running) timerRaf = requestAnimationFrame(() => tick(tm));
  }
  $('#fm-go').addEventListener('click', () => act('fmTimer', { cmd: D.game.fm.timer.running ? 'stop' : 'start' }));
  $('#fm-reset').addEventListener('click', () => act('fmTimer', { cmd: 'reset' }));

  const fmSend = {};
  function sendRow(row, i, text, points) {
    clearTimeout(fmSend[i]);
    return act('fmSet', { player: D.game.fm.player, row: i, text, points });
  }
  $('#fm-rows').addEventListener('input', (e) => {
    const row = e.target.closest('[data-row]');
    if (!row) return;
    const i = Number(row.dataset.row);
    clearTimeout(fmSend[i]);
    fmSend[i] = setTimeout(() => {
      const typed = row.querySelector('.e-text').value.trim();
      const pts = row.querySelector('.e-pts').value;
      const cur = D.game.fm.entries[D.game.fm.player - 1][i];
      if (e.target.classList.contains('e-text')) sendRow(row, i, typed, 0);
      else sendRow(row, i, cur.text || typed || '—', Number(pts) || 0);
    }, 350);
  });
  $('#fm-rows').addEventListener('click', (e) => {
    const row = e.target.closest('[data-row]');
    if (!row) return;
    const i = Number(row.dataset.row);
    const pick = e.target.closest('[data-pick]');
    if (pick) {
      row.querySelector('.e-text').value = '';
      const cur = D.game.fm.entries[D.game.fm.player - 1][i];
      if (cur.text === pick.dataset.pick) return sendRow(row, i, '', 0);          // tap again to clear
      return sendRow(row, i, pick.dataset.pick, Number(pick.dataset.pts));
    }
    if (e.target.closest('[data-swap]')) return fmSwapSheet(i);
    if (e.target.closest('[data-dup]')) {
      const cur = D.game.fm.entries[1][i];
      const said = row.querySelector('.e-text').value.trim() || cur.text || D.game.fm.entries[0][i].text;
      sendRow(row, i, '', 0);
      return act('fmDuplicate', { said: said === '—' ? '' : said });
    }
  });
  // ---- choose the Fast Feast questions
  const refKey = (r) => `${r.list}:${r.i}`;
  function fmQuestionList(selected, single) {
    const g = D.game;
    const item = (list, q) => {
      const k = `${list}:${q.i}`;
      const n = selected.indexOf(k);
      const played = list === 'main' && g.used.includes(q.i);
      return `<button class="pick ${n >= 0 ? 'on' : ''}" data-ref="${k}"><span class="k">${n >= 0 && !single ? n + 1 : '+'}</span><span>${esc(q.text)}${played ? ' <i>(played in a round)</i>' : ''}</span></button>`;
    };
    const fmL = D.set.fastMoney || [];
    return `${fmL.length ? `<div class="pick-h">Fast Feast questions</div>${fmL.map((q) => item('fm', q)).join('')}` : ''}
      <div class="pick-h">Main game questions</div>${D.set.questions.map((q) => item('main', q)).join('')}`;
  }
  function fmPicker(preset) {
    const fmL = D.set.fastMoney || [];
    let sel = (preset && preset.length ? preset : (fmL.length ? fmL.slice(0, 5).map((q) => ({ list: 'fm', i: q.i })) : D.set.questions.filter((q) => !D.game.used.includes(q.i)).slice(0, 5).map((q) => ({ list: 'main', i: q.i }))))
      .map(refKey);
    const draw = () => {
      $('#pick-list').innerHTML = fmQuestionList(sel, false);
      $('#pick-go').textContent = sel.length ? `Start Fast Feast with ${sel.length} question${sel.length === 1 ? '' : 's'} ▶` : 'Pick at least 1 question';
      $('#pick-go').disabled = !sel.length;
    };
    sheet(`<h3>Pick the Fast Feast questions</h3>
      <p class="hint">Tap up to 5. Both players answer the same ones, in the order you tap them. Tap again to remove.</p>
      <div class="qlist picklist" id="pick-list"></div>
      <div class="two"><button class="btn ghost" id="pick-clear">Clear all</button><button class="btn ghost" data-close>Cancel</button></div>
      <button class="btn pumpkin big-btn" id="pick-go"></button>`);
    draw();
    $('#sheet').onclick = (ev) => {
      const b = ev.target.closest('[data-ref]');
      if (b) {
        const k = b.dataset.ref;
        if (sel.includes(k)) sel = sel.filter((x) => x !== k);
        else if (sel.length < 5) sel.push(k);
        else toast('5 questions max — tap one to remove it first', true);
        return draw();
      }
      if (ev.target.id === 'pick-clear') { sel = []; return draw(); }
      if (ev.target.id === 'pick-go' && sel.length) {
        closeSheet();
        fmBuilt = null;
        act('fmStart', { questions: sel.map((k) => { const [list, i] = k.split(':'); return { list, i: Number(i) }; }) });
      }
    };
  }
  function fmSwapSheet(row) {
    const fm = D.game.fm;
    const cur = fm.questions[row];
    const inUse = fm.questions.map((q) => (q.ref ? refKey(q.ref) : ''));
    const answered = fm.entries.some((l) => l[row].text);
    sheet(`<h3>Change question ${row + 1}</h3>
      <p class="hint">Now: "${esc(cur.text)}"${answered ? " Both players' answers to it will be cleared." : ''}</p>
      <div class="qlist picklist" id="pick-list">${fmQuestionList(cur.ref ? [refKey(cur.ref)] : [], true)}</div>
      <button class="btn ghost wide" data-close>Cancel</button>`);
    $('#sheet').onclick = (ev) => {
      const b = ev.target.closest('[data-ref]');
      if (!b) return;
      if (cur.ref && b.dataset.ref === refKey(cur.ref)) return closeSheet();
      if (inUse.includes(b.dataset.ref)) return toast('That one is already in this Fast Feast', true);
      const [list, i] = b.dataset.ref.split(':');
      closeSheet();
      fmBuilt = null;
      act('fmSwapQuestion', { row, ref: { list, i: Number(i) } }).then(() => toast('Question changed'));
    };
  }

  $('#fm-hide').addEventListener('change', (e) => act('fmHideP1', { hide: e.target.checked }));
  document.querySelectorAll('[data-fmp]').forEach((b) => b.addEventListener('click', () => act('fmPlayer', { player: Number(b.dataset.fmp) })));
  $('#fm-exit').addEventListener('click', () => act('backToGame'));
  $('#fm-restart').addEventListener('click', () => {
    sheet(`<h3>Restart Fast Feast?</h3><p class="hint">Clears both players' answers. You can undo this.</p><div class="two"><button class="btn ghost" data-close>Cancel</button><button class="btn cranberry" id="fr-ok">Restart</button></div>`);
    $('#fr-ok').onclick = () => { closeSheet(); fmPicker(D.game.fm.questions.map((q) => q.ref).filter(Boolean)); };
  });

  // ---------------------------------------------------------------- general controls
  // what the TV shows ("My message" asks for the text first, in host-fun.js)
  document.querySelectorAll('[data-ov]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.ov === 'text') return window.HostFun && window.HostFun.openSay();
    act('overlay', { name: b.dataset.ov || null });
  }));
  $('#v-captions').addEventListener('change', (e) => act('view', { captions: e.target.checked }));
  $('#v-scores').addEventListener('change', (e) => act('view', { hideScores: e.target.checked }));
  $('#q-reveal').addEventListener('click', () => act('question', { show: true }));
  $('#q-hide').addEventListener('click', () => act('question', { show: false }));
  $('#undo').addEventListener('click', () => act('undo').then(() => toast('Undone')));
  $('#menu-btn').addEventListener('click', (e) => { e.stopPropagation(); $('#menu').classList.toggle('hidden'); });
  document.addEventListener('click', (e) => { if (!e.target.closest('#menu')) $('#menu').classList.add('hidden'); });
  $('#menu').addEventListener('click', (e) => { if (e.target.closest('a, button')) $('#menu').classList.add('hidden'); });
  $('#m-sound').addEventListener('click', async () => {
    try { await api('/api/feud/settings', { method: 'PUT', body: JSON.stringify({ sound: !D.settings.sound }) }); } catch (e) { toast(e.message, true); }
  });
  $('#m-fm').addEventListener('click', () => fmPicker());
  $('#m-finish').addEventListener('click', () => act('finish'));
  $('#m-new').addEventListener('click', () => { $('#menu').classList.add('hidden'); newGameSheet(); });
  function newGameSheet() {
    sheet(`<h3>Start a new game?</h3><p class="hint">Scores go back to 0 and the TV shows the title screen. You can undo this.</p><div class="two"><button class="btn ghost" data-close>Cancel</button><button class="btn cranberry" id="ng-ok">New game</button></div>`);
    $('#ng-ok').onclick = () => { closeSheet(); setsCache = null; loadSet(D.set.id); };
  }

  function sheet(html) { $('#sheet').onclick = null; $('#sheet').innerHTML = html; $('#sheet-bg').classList.remove('hidden'); }
  function closeSheet() { $('#sheet-bg').classList.add('hidden'); }
  $('#sheet-bg').addEventListener('click', (e) => { if (e.target.id === 'sheet-bg' || e.target.closest('[data-close]')) closeSheet(); });

  let toastT;
  function toast(msg, err) {
    const t = $('#toast');
    t.textContent = msg; t.className = 'toast show' + (err ? ' err' : '');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2400);
  }

  window.Host = { act, api, toast, sheet, closeSheet, get data() { return D; } };

  async function start() {
    try { render(await api('/api/feud/state')); connect(); } catch (e) { if (e.message !== 'PIN needed') toast(e.message, true); }
  }
  start();
})();
