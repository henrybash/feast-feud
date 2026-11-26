(function () {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const MULT = { 1: '', 2: 'Double points', 3: 'Triple points', 4: 'Quadruple points', 5: '×5 points' };
  const GLYPHS = 'ABCDEFGHJKLMNPQRSTUVWXYZ#%&@$?*';
  const rndGlyphs = (n) => Array.from({ length: n }, () => (Math.random() < 0.14 ? ' ' : GLYPHS[(Math.random() * GLYPHS.length) | 0])).join('');

  let S = null;            // last state from the server
  let lastFx = null;       // fx counter already handled
  let roundKey = null;     // which round the tiles belong to
  let clockOffset = 0;     // server time - local time
  let lastView = '';
  let holdIdx = null;      // tile waiting for its drumroll
  const shown = { scores: [null, null], bank: null };

  Autumn.fall($('#leaves-bg'), 10);
  $('#logo-leaves').innerHTML = Autumn.svg('#d9a23a', 60, -30) + Autumn.svg('#e0722b', 76, 0) + Autumn.svg('#b52a43', 60, 30);
  $('#tc-leaves').innerHTML = Autumn.svg('#d9a23a', 50, -30) + Autumn.svg('#e0722b', 64, 0) + Autumn.svg('#b52a43', 50, 30);

  // ---------------------------------------------------------------- sound unlock
  const start = $('#start');
  function unlock() {
    Sfx.unlock();
    start.classList.add('hidden');
    if (document.documentElement.requestFullscreen && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
  }
  start.addEventListener('click', unlock);
  document.addEventListener('keydown', (e) => { if (e.key === 'f') unlock(); });
  if (!Sfx.ready) start.classList.remove('hidden');
  // sounds play here unless the host chose "sounds on the host phone"
  const play = (name) => { if (S && S.settings.soundOutput !== 'host') Sfx.play(name); };

  // ---------------------------------------------------------------- live link
  function connect() {
    const es = new EventSource('/api/feud/stream?role=board');
    es.addEventListener('state', (e) => { $('#conn').className = 'conn ok'; render(JSON.parse(e.data)); });
    es.onerror = () => { $('#conn').className = 'conn'; $('#conn').textContent = 'Reconnecting to the game…'; };
  }

  // ---------------------------------------------------------------- marquee bulbs around a frame
  function bulbs(frame, box) {
    const u = parseFloat(getComputedStyle($('#stage')).width) / 100;
    const W = frame.offsetWidth, H = frame.offsetHeight;
    if (!W || !H) return;
    const inset = u * 0.65, step = u * 2.3;
    const pts = [];
    const nx = Math.max(2, Math.round((W - inset * 2) / step)), ny = Math.max(2, Math.round((H - inset * 2) / step));
    for (let i = 0; i < nx; i++) pts.push([inset + (i / nx) * (W - inset * 2), inset]);
    for (let i = 0; i < ny; i++) pts.push([W - inset, inset + (i / ny) * (H - inset * 2)]);
    for (let i = 0; i < nx; i++) pts.push([W - inset - (i / nx) * (W - inset * 2), H - inset]);
    for (let i = 0; i < ny; i++) pts.push([inset, H - inset - (i / ny) * (H - inset * 2)]);
    box.innerHTML = pts.map(([x, y], i) => `<i style="left:${x.toFixed(1)}px;top:${y.toFixed(1)}px;animation-delay:${(-(i % 6) * 0.2).toFixed(2)}s"></i>`).join('');
  }
  function rebulb() { bulbs($('#board-frame'), $('#bulbs')); bulbs($('#fm-frame'), $('#fm-bulbs')); }
  addEventListener('resize', () => { clearTimeout(rebulb.t); rebulb.t = setTimeout(() => { rebulb(); refit(); }, 150); });

  // ---------------------------------------------------------------- render
  function render(data) {
    const first = !S;
    S = data;
    clockOffset = data.serverNow - Date.now();
    const g = data.game, st = data.settings;
    Sfx.setEnabled(st.sound && st.soundOutput !== 'host'); Sfx.setVolume(st.volume);
    document.title = `${st.title} · Board`;
    document.querySelectorAll('.logo').forEach((el) => { el.innerHTML = logoHtml(st.title); });
    $('#mini-logo').innerHTML = logoHtml(st.title);
    $('.blank-logo').innerHTML = logoHtml(st.title);
    document.body.classList.toggle('no-captions', g.captions === false);
    $('#stage').classList.toggle('hide-scores', !!g.hideScores);

    const fm = g.phase === 'fastmoney' && g.fm;
    const view = fm ? 'fm' : 'round';
    $('#round-view').classList.toggle('hidden', !!fm);
    $('#fm-view').classList.toggle('hidden', !fm);
    if (view !== lastView) {
      const el = fm ? $('#fm-view') : $('#round-view');
      el.classList.remove('enter'); void el.offsetWidth; el.classList.add('enter');
      lastView = view;
      setTimeout(rebulb, 50);
    }

    // a drumroll reveal keeps its tile closed until the drumroll is over
    if (!first && g.fx && g.fx.n !== lastFx && g.fx.type === 'reveal' && g.fx.dramatic) holdIdx = g.fx.index;
    renderTeams(g, st, first);
    if (fm) renderFastMoney(g, first); else renderRound(g, st, first);
    renderOverlays(g, st);
    renderBigTimer(g);

    if (!first && g.fx && g.fx.n !== lastFx) effect(g.fx, g, st);
    lastFx = g.fx ? g.fx.n : null;
  }

  function logoHtml(title) {
    const words = String(title || 'Feast Feud').trim().split(/\s+/);
    if (words.length < 2) return esc(words[0]);
    const last = words.pop();
    return `${esc(words.join(' '))} <span>${esc(last)}</span>`;
  }

  function renderTeams(g, st, first) {
    [0, 1].forEach((i) => {
      const el = $(`#team-${i}`);
      el.style.setProperty('--c', st.teams[i].color);
      el.querySelector('.team-name').textContent = st.teams[i].name;
      const playing = g.phase === 'round' && g.awarded === null && g.control != null;
      const stealing = g.steal && g.control != null && g.control !== i;
      el.classList.toggle('on', playing && (g.steal ? stealing : g.control === i));
      el.classList.toggle('stealing', stealing);
      el.querySelector('.team-tag').textContent = stealing ? 'Steal!' : 'Playing';
      countTo(el.querySelector('.team-score'), shown.scores, i, g.scores[i], first);
    });
  }

  function countTo(el, store, key, target, instant) {
    const from = store[key];
    store[key] = target;
    if (instant || from == null || from === target) { el.textContent = target; return; }
    const t0 = performance.now(), dur = Math.min(1600, 400 + Math.abs(target - from) * 6);
    cancelAnimationFrame(el._raf);
    (function step(t) {
      const k = Math.min(1, (t - t0) / dur);
      const e = 1 - Math.pow(1 - k, 3);
      el.textContent = Math.round(from + (target - from) * e);
      if (k < 1) el._raf = requestAnimationFrame(step);
    })(t0);
  }

  // ---------------------------------------------------------------- question (hidden / typewriter)
  const qEl = $('#question');
  let qState = { key: '', shown: null, text: '' };
  let scrambleTimer = null;
  function setQuestion(g, key) {
    const q = g.question;
    if (!q) {
      clearInterval(scrambleTimer);
      const t = g.phase === 'lobby' ? 'Get ready to play!' : '';
      if (qState.text !== t || qState.key !== key) { qEl.className = 'question'; qEl.textContent = t; }
      qState = { key, shown: true, text: t };
      return;
    }
    const isShown = !!q.text;
    if (qState.key === key && qState.shown === isShown && qState.text === (q.text || '')) return;
    const wasHidden = qState.key === key && qState.shown === false;
    qState = { key, shown: isShown, text: q.text || '' };
    clearInterval(scrambleTimer);
    const prevH = qEl.getBoundingClientRect().height;
    clearTimeout(typewriter.t); qEl.classList.remove('morph'); qEl.style.height = ''; qEl.style.minHeight = '';
    if (!isShown) {
      // the host is reading it out: nothing on screen yet, but the space it will take is kept
      // so the board doesn't move when the question types in
      qEl.className = 'question hidden-q';
      qEl.innerHTML = '';
      const lines = linesFor(Math.min(200, q.length || 40));
      if (lines > 2) qEl.style.minHeight = (lines * 1.2) + 'em';
      return;
    }
    if (wasHidden) typewriter(q.text, prevH);
    else { qEl.className = 'question'; qEl.textContent = q.text; }
  }
  // about how many lines a question of n letters needs (typical words, measured in the real question font)
  function linesFor(n) {
    const probe = document.createElement('span');
    probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;font:inherit';
    let t = ''; while (t.length < n) t += 'Name sometin ';
    probe.textContent = t.slice(0, n);
    qEl.appendChild(probe);
    const max = parseFloat(getComputedStyle(qEl).maxWidth) || Infinity;
    const room = Math.min(max, qEl.parentElement.getBoundingClientRect().width) * 0.95;
    const lines = Math.max(1, Math.ceil(probe.getBoundingClientRect().width / room));
    probe.remove();
    return lines;
  }
  // each letter flickers through random glyphs, then lands, unblurring as it goes
  function typewriter(text, prevH) {
    const from = prevH || qEl.getBoundingClientRect().height;
    qEl.className = 'question';
    const chars = [...text];
    const rg = () => GLYPHS[(Math.random() * GLYPHS.length) | 0];
    // letters grouped by word so lines only break between words; each letter is laid out at its
    // real width from the start (the scramble glyph is drawn on top), so the final line count is fixed now
    const words = text.split(' ');
    qEl.innerHTML = `<span class="qt">${words.map((w) => `<span class="w">${[...w].map((c) => `<span class="ch scr" data-g="${rg()}">${esc(c)}</span>`).join('')}</span>`).join('<span class="ch sp"> </span>')}</span>`;
    // if the real question needs a different height than the space kept for it, glide instead of jumping
    const to = qEl.getBoundingClientRect().height;
    if (from > 5 && Math.abs(to - from) > 1) {
      qEl.style.height = from + 'px';
      qEl.classList.add('morph');
      void qEl.offsetWidth;
      qEl.style.height = to + 'px';
      clearTimeout(typewriter.t);
      typewriter.t = setTimeout(() => { qEl.classList.remove('morph'); qEl.style.height = ''; }, 500);
    }
    const spans = qEl.querySelectorAll('.ch');
    const step = Math.max(18, Math.min(45, 1800 / chars.length));
    play('qReveal');
    chars.forEach((c, i) => {
      const s = spans[i];
      if (!s) return;
      [0, 1, 2].forEach((k) => setTimeout(() => { if (c !== ' ') s.dataset.g = rg(); }, i * step + k * 30));
      setTimeout(() => { s.classList.remove('scr'); if (i % 3 === 0 && c !== ' ') play('type'); }, i * step + 110);
    });
  }

  // ---------------------------------------------------------------- round
  function renderRound(g, st) {
    const q = g.question;
    const pill = $('#round-pill');
    if (g.phase === 'round' && g.roundNo) {
      const m = MULT[g.multiplier] || '';
      pill.textContent = `Round ${g.roundNo}${m ? ' · ' + m : ''}`;
      pill.classList.toggle('boost', g.multiplier > 1);
      pill.classList.remove('hidden');
    } else { pill.classList.add('hidden'); }

    const key = `${g.roundNo}:${g.qIndex}`;
    const newRound = key !== roundKey;
    roundKey = key;
    setQuestion(g, key);

    const box = $('#answers');
    const answers = q ? q.answers : [];
    if (newRound || box.children.length !== 8) {
      box.innerHTML = Array.from({ length: 8 }, (_, i) => `
        <div class="tile ${i < answers.length ? '' : 'empty'}" data-i="${i}">
          <div class="flip">
            <div class="face front">${i < answers.length ? `<span class="num">${i + 1}</span>` : ''}</div>
            <div class="face back"><span class="ans"></span><span class="pts"></span></div>
          </div>
        </div>`).join('');
      answers.forEach((a, i) => { if (!a.hidden && i !== holdIdx) openTile(box.children[i], a, false); });
      if (newRound && g.phase === 'round') [...box.children].forEach((t, i) => { t.style.animation = `rise .5s ${(i % 4) * 0.07 + (i >= 4 ? 0.12 : 0)}s both`; });
    } else {
      answers.forEach((a, i) => {
        const tile = box.children[i];
        if (!a.hidden && !tile.classList.contains('open') && i !== holdIdx) openTile(tile, a, true);
        if (a.hidden && tile.classList.contains('open')) tile.classList.remove('open');
      });
    }

    let bankVal = g.awarded !== null && g.awarded !== undefined ? g.lastAward : g.bank;
    if (holdIdx != null && answers[holdIdx] && !answers[holdIdx].hidden && g.awarded === null) bankVal = Math.max(0, bankVal - answers[holdIdx].points);
    countTo($('#bank-num'), shown, 'bank', bankVal, newRound);
    $('#bank').classList.toggle('hidden', g.phase !== 'round');

    const sr = $('#strikes-row');
    const prev = newRound ? 0 : (sr._n || 0);
    sr.innerHTML = g.phase === 'round' ? [0, 1, 2].map((i) => `<span class="x ${i < g.strikes ? '' : 'off'} ${i < g.strikes && i >= prev ? 'new' : ''}">✕</span>`).join('') : '';
    sr._n = g.strikes;

    setCaption($('#caption'), roundCaption(g, st));

    // who's answering right now
    // (a glowing tag just above that team's podium)
    const who = g.phase === 'round' && g.answering;
    [0, 1].forEach((i) => {
      const team = $(`#team-${i}`);
      let tag = team.querySelector('.team-who');
      if (!tag) { tag = document.createElement('div'); tag.className = 'team-who hidden'; team.appendChild(tag); }
      const on = !!who && who.team === i;
      team.classList.toggle('answer', on);
      const html = on ? `🎤 ${who.name ? esc(who.name) : 'Answering…'}` : '';
      if (tag._h !== html) {
        tag._h = html; tag.innerHTML = html;
        tag.classList.toggle('hidden', !on);
        tag.style.animation = 'none'; void tag.offsetWidth; tag.style.animation = '';
      }
    });

    const sb = $('#steal-banner');
    if (g.phase === 'round' && g.steal && g.awarded === null && g.control != null) {
      sb.textContent = `${st.teams[1 - g.control].name} — steal it!`;
      sb.classList.remove('hidden');
    } else sb.classList.add('hidden');
  }

  const tname = (st, i) => `<b>${esc(st.teams[i].name)}</b>`;
  function roundCaption(g, st) {
    if (g.phase !== 'round') return '';
    if (g.awarded === 'none') return 'No points this round.';
    if (g.awarded !== null) return `${tname(st, g.awarded)} win ${g.lastAward} points this round!`;
    if (g.control == null) return 'Face-off! One player from each team — first to name an answer on the board wins the round for their team.';
    if (g.steal) return `${tname(st, 1 - g.control)}: talk it over and give <b>one</b> answer. If it's on the board, you steal all ${g.bank} points!`;
    const left = 3 - g.strikes;
    return `${tname(st, g.control)} are playing — find every answer. A wrong guess is a strike: <b>${left} ${left === 1 ? 'strike' : 'strikes'} left</b>, then the other team can steal.`;
  }
  function setCaption(el, html) {
    if (el._html === html) return;
    el._html = html;
    el.innerHTML = html;
    el.classList.remove('enter'); void el.offsetWidth; el.classList.add('enter');
  }

  function fit(el, base) {
    let k = base;
    el.style.fontSize = `calc(var(--u) * ${k})`;
    while ((el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) && k > base * 0.45) {
      k *= 0.92;
      el.style.fontSize = `calc(var(--u) * ${k.toFixed(3)})`;
    }
  }
  function refit() {
    document.querySelectorAll('.tile.open .ans').forEach((el) => fit(el, 1.85));
    document.querySelectorAll('.fm-row .a.on').forEach((el) => fit(el, 1.9));
  }

  function openTile(tile, a, animate) {
    tile.classList.toggle('gold', tile.dataset.i === '0');      // the #1 answer is golden
    tile.querySelector('.ans').textContent = a.text;
    fit(tile.querySelector('.ans'), 1.85);
    tile.querySelector('.pts').textContent = a.points;
    if (!animate) {
      const f = tile.querySelector('.flip');
      f.style.transition = 'none';
      tile.classList.add('open');
      void f.offsetWidth;
      f.style.transition = '';
    } else {
      tile.classList.add('open', 'shine');
      setTimeout(() => tile.classList.remove('shine'), 1800);
      const r = tile.getBoundingClientRect();
      setTimeout(() => sparks(r.left + r.width / 2, r.top + r.height / 2, 26, r.width * 0.5), 420);
    }
  }

  // ---------------------------------------------------------------- overlays (what the host puts on the TV)
  function renderOverlays(g, st) {
    const ov = g.phase === 'final' ? 'final' : g.phase === 'lobby' && !g.overlay ? 'title' : g.overlay;
    const set = (id, on) => $(id).classList.toggle('hidden', !on);
    set('#ov-title', ov === 'title');
    set('#ov-vs', ov === 'vs');
    set('#ov-scores', ov === 'scores');
    set('#ov-text', ov === 'text');
    set('#ov-blank', ov === 'blank');
    set('#ov-final', ov === 'final');
    $('#logo-sub').textContent = st.subtitle || '';
    $('#vs').innerHTML = `<span class="t" style="--c:${st.teams[0].color}">${esc(st.teams[0].name)}</span><em>vs</em><span class="t" style="--c:${st.teams[1].color}">${esc(st.teams[1].name)}</span>`;
    [0, 1].forEach((i) => {
      const v = $(`#vs-${i}`);
      v.style.setProperty('--c', st.teams[i].color);
      v.querySelector('.n').textContent = st.teams[i].name;
      v.querySelector('.s').textContent = g.hideScores ? '' : `${g.scores[i]} points`;
    });
    if (ov === 'scores') {
      const lead = g.scores[0] === g.scores[1] ? -1 : g.scores[0] > g.scores[1] ? 0 : 1;
      const html = [0, 1].map((i) => `<div class="bs ${lead === i ? 'lead' : ''}" style="--c:${st.teams[i].color}"><div class="n">${esc(st.teams[i].name)}</div><div class="s">${g.hideScores ? '???' : g.scores[i]}</div></div>`).join('');
      if ($('#big-scores')._h !== html) { $('#big-scores').innerHTML = html; $('#big-scores')._h = html; }
    }
    if (ov === 'text') {
      const t = $('#tc-text');
      if (t.textContent !== (g.overlayText || '')) {
        t.textContent = g.overlayText || '';
        t.classList.toggle('long', (g.overlayText || '').length > 60);
        t.style.animation = 'none'; void t.offsetWidth; t.style.animation = '';
      }
    }
    if (ov === 'final') {
      const tie = g.scores[0] === g.scores[1];
      const w = g.scores[0] >= g.scores[1] ? 0 : 1;
      $('#ov-final .win-kicker').textContent = tie ? "It's a tie!" : 'And the winners are…';
      const nm = $('#win-name');
      nm.textContent = tie ? `${st.teams[0].name} & ${st.teams[1].name}` : st.teams[w].name;
      nm.style.setProperty('--c', tie ? 'var(--pumpkin)' : st.teams[w].color);
      $('#win-score').textContent = tie ? `${g.scores[0]} points each` : `${g.scores[w]} to ${g.scores[1 - w]}`;
    }
    document.body.classList.toggle('dim', ov === 'blank');
  }

  // big on-screen countdown the host started
  let btRaf = 0, btLast = null;
  function renderBigTimer(g) {
    const box = $('#big-timer');
    cancelAnimationFrame(btRaf);
    if (!g.bigTimer) { box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    const tm = g.bigTimer;
    (function draw() {
      const left = Math.max(0, (tm.endsAt - (Date.now() + clockOffset)) / 1000);
      const secs = Math.ceil(left);
      $('#bt-secs').textContent = secs;
      $('#bt-bar').style.strokeDashoffset = String(276.5 * (1 - left / tm.seconds));
      box.classList.toggle('low', left <= 3);
      if (secs <= 3 && secs > 0 && secs !== btLast) { btLast = secs; play('tick'); }
      if (left > 0) btRaf = requestAnimationFrame(draw);
    })();
  }

  // ---------------------------------------------------------------- fast feast
  let fmTimerRaf = null, lastTick = null;
  function renderFastMoney(g) {
    const fm = g.fm;
    $('#fm-goal').textContent = fm.target;
    const doneP = (p) => fm.entries[p - 1].every((e) => e.shown >= 2);
    [1, 2].forEach((p) => {
      const col = $(`#fm-col-${p}`);
      col.classList.toggle('dim', p === 2 && fm.player === 1);
      col.classList.toggle('covered', p === 1 && fm.hideP1);
      const answering = fm.player === p && !fm.entries[p - 1].some((e) => e.shown > 0);
      $(`#fm-label-${p}`).classList.toggle('now', answering);
      const rows = fm.entries[p - 1];
      const html = rows.map((e) => {
        if (e.text) return `<div class="fm-row"><div class="a on"><span class="txt">${esc(e.text)}</span></div><div class="p ${e.points != null ? (e.points > 0 ? 'on' : 'zero') : 'locked'}">${e.points != null ? e.points : '<span class="glyphs" data-n="2"></span>'}</div></div>`;
        // not revealed yet: a blurred, scrambled stand-in as long as the real answer
        const n = e.len || 0;
        return `<div class="fm-row"><div class="a ${n ? 'locked' : ''}">${n ? `<span class="glyphs" data-n="${n}"></span>` : ''}</div><div class="p ${n ? 'locked' : ''}">${n ? '<span class="glyphs" data-n="2"></span>' : ''}</div></div>`;
      }).join('');
      if (col._html !== html) {
        col.innerHTML = html; col._html = html;
        col.querySelectorAll('.a.on').forEach((el) => fit(el, 1.9));
        scrambleAll();
      }
    });
    const p = fm.player, secs = (S.settings.fastMoneySeconds || [20, 25])[p - 1];
    const need = Math.max(0, fm.target - fm.total);
    let cap;
    if (fm.done) cap = fm.total >= fm.target ? `<b>You did it!</b> ${fm.total} points — the goal was ${fm.target}.` : `So close! ${fm.total} points — the goal was ${fm.target}.`;
    else if (fm.total >= fm.target) cap = `<b>Goal reached!</b> ${fm.total} points.`;
    else if (p === 1 && !fm.entries[0].some((e) => e.shown)) cap = `<b>Player 1:</b> answer all 5 questions in ${secs} seconds. Together, both players need <b>${fm.target}</b> points.`;
    else if (p === 1 && !doneP(1)) cap = 'Let\'s see how many people agreed with <b>Player 1</b>…';
    else if (p === 1) cap = `Player 1 has ${fm.total} points. Player 2 needs <b>${need}</b> more!`;
    else if (!fm.entries[1].some((e) => e.shown)) cap = `<b>Player 2:</b> ${secs} seconds, same 5 questions — and you can't repeat Player 1's answers. <b>${need}</b> points to go!`;
    else if (!doneP(2)) cap = `Let's see <b>Player 2</b>'s answers — <b>${need}</b> more points to reach ${fm.target}!`;
    else cap = `<b>${need}</b> more points needed to reach ${fm.target}.`;
    setCaption($('#fm-caption'), cap);

    countTo($('#fm-total'), shown, 'fmTotal', fm.total, false);
    $('#fm-total-box').classList.toggle('win', fm.total >= fm.target);
    $('#fm-timer').style.visibility = fm.done || fm.entries[p - 1].some((e) => e.shown > 0) ? 'hidden' : '';
    cancelAnimationFrame(fmTimerRaf);
    drawFmTimer(fm.timer);
  }
  // the hidden answers keep churning so nobody can read them
  // hidden Fast Feast answers: still, blurred placeholder letters. Seeded by position so they stay
  // exactly the same every time the board redraws (no flicker, no churning).
  function seededGlyphs(n, seed) {
    let x = (seed * 2654435761) >>> 0, out = '';
    for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) >>> 0; out += (x >>> 16) % 7 === 0 && i && i < n - 1 ? ' ' : GLYPHS[(x >>> 8) % GLYPHS.length]; }
    return out;
  }
  function scrambleAll() { document.querySelectorAll('.glyphs').forEach((el, k) => { el.textContent = seededGlyphs(+el.dataset.n || 4, k + 1); }); }

  function drawFmTimer(tm) {
    const full = Math.max(1, (S.settings.fastMoneySeconds || [20, 25])[S.game.fm.player - 1]);
    const left = tm.running ? Math.max(0, (tm.endsAt - (Date.now() + clockOffset)) / 1000) : tm.remaining;
    const secs = Math.ceil(left);
    $('#fm-secs').textContent = secs;
    $('#fm-bar').style.strokeDashoffset = String(276.5 * (1 - Math.min(1, left / full)));
    const box = $('#fm-timer');
    box.classList.toggle('running', tm.running);
    box.classList.toggle('low', left <= 5);
    if (tm.running && secs <= 5 && secs > 0 && secs !== lastTick) { lastTick = secs; play('tick'); }
    if (tm.running && left > 0) fmTimerRaf = requestAnimationFrame(() => drawFmTimer(tm));
  }

  // ---------------------------------------------------------------- effects
  function effect(fx, g, st) {
    switch (fx.type) {
      case 'reveal': revealFx(fx, g, st); break;
      case 'answering': play('fmText'); break;
      case 'qReveal': break;                       // the typewriter plays its own sounds
      case 'strike': bigX(fx.buzzOnly ? 1 : fx.count, fx.said ? `<span class="said">“${esc(fx.said)}”</span> is not an answer!` : ''); play('strike'); break;
      case 'switch':
        play('switch');
        if (g.phase === 'fastmoney') announce(`Player ${fx.player}'s turn`, 'var(--pumpkin)');
        else if (fx.team != null) announce(`${st.teams[fx.team].name} are playing`, st.teams[fx.team].color);
        break;
      case 'fmZero': play('fmZero'); if (fx.said) nope(`<span class="said">“${esc(fx.said)}”</span> is not an answer!`); break;
      case 'duplicate': bigX(1, fx.said ? `<span class="said">“${esc(fx.said)}”</span> was already said!<small>Try another answer</small>` : 'Already said!<small>Try another answer</small>'); play('duplicate'); break;
      case 'award': {
        play('award');
        const el = $(`#team-${fx.team}`);
        flyPoints(fx.points, el, () => { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); });
        if (fx.points > 0) {
          const r = el.getBoundingClientRect();
          setTimeout(() => { leafBurst(r.left + r.width / 2, r.top + r.height / 3); sparks(r.left + r.width / 2, r.top + r.height / 3, 60, r.width); }, 650);
          party(2500);
        }
        break;
      }
      case 'win': play('win'); celebrate(); break;
      case 'lose': play('lose'); break;
      case 'fmPoints': play('fmPoints'); if (fx.crossed) setTimeout(() => { play('win'); celebrate(); }, 600); break;
      case 'react': react(fx.emoji, fx.burst); break;
      case 'sound': play(fx.name); break;
      case 'banner': lowerThird(fx.text, fx.tone); play('whoosh'); break;
      case 'timeUp': play('timeUp'); bigX(1); break;
      case 'effect': fun(fx.name, fx.team, st); break;
      default: play(fx.type);
    }
  }

  // ---- answer reveals: plain, drumroll (rumble → flip → CONGRATS!), and the golden #1
  const CHEERS = ['CONGRATS!', 'GOOD ANSWER!', 'NAILED IT!', 'YES!', 'BOOM!', 'GOBBLE YES!'];
  function revealFx(fx, g, st) {
    const bankPop = () => { if (fx.banked) { const b = $('#bank'); b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); } };
    const who = fx.name || (fx.team === 0 || fx.team === 1 ? st.teams[fx.team].name : '');
    const cheer = (tile) => {
      if (fx.top) return goldPop(who, topText(fx.index));
      popText(CHEERS[(Math.random() * CHEERS.length) | 0], who ? `Nice one, ${who}!` : '', false);
      play('congrats');
      if (tile) { const r = tile.getBoundingClientRect(); sparks(r.left + r.width / 2, r.top + r.height / 2, 70, r.width); }
      paperConfetti(0.35);
    };
    if (!fx.dramatic) {
      play('reveal'); bankPop();
      // celebrate = straight flip, then the NAILED IT! pop (the #1 answer always gets the gold one)
      if (fx.celebrate) setTimeout(() => cheer($('#answers').children[fx.index]), 380);
      else if (fx.top) setTimeout(() => goldPop(who, topText(fx.index)), 450);
      return;
    }
    const tile = $('#answers').children[fx.index];
    if (!tile) { holdIdx = null; return; }
    tile.classList.add('suspense');
    document.body.classList.add('suspense');
    const stg = $('#stage'); stg.classList.remove('rumble'); void stg.offsetWidth; stg.classList.add('rumble');
    play('rumble');
    setTimeout(() => {
      document.body.classList.remove('suspense');
      stg.classList.remove('rumble');
      tile.classList.remove('suspense');
      holdIdx = null;
      const a = S.game.question && S.game.question.answers[fx.index];
      if (a && !a.hidden) openTile(tile, a, true);
      const gg = S.game;
      countTo($('#bank-num'), shown, 'bank', gg.awarded !== null && gg.awarded !== undefined ? gg.lastAward : gg.bank, false);
      play('reveal'); bankPop();
      setTimeout(() => cheer(tile), 380);
    }, 1250);
  }
  const topText = (i) => { const a = S.game.question && S.game.question.answers[i]; return a && !a.hidden && a.text ? a.text : ''; };
  function popText(text, sub, gold, extra = {}) {
    const p = $('#pop');
    p.className = `popfx ${gold ? 'gold' : ''}`;
    $('#pop-kicker').textContent = extra.kicker || '';
    $('#pop-text').textContent = text;
    $('#pop-line').textContent = extra.line || '';
    $('#pop-sub').textContent = sub || '';
    // long answers get a smaller size so they always fit
    const n = [...text].length;
    p.style.setProperty('--fs', n <= 10 ? 9 : n <= 16 ? 7 : n <= 24 ? 5.6 : 4.4);
    p.querySelectorAll('.rays, .pop-card, .pop-text, .pop-sub').forEach((el) => { el.style.animation = 'none'; void el.offsetWidth; el.style.animation = ''; });
    clearTimeout(popText.t); popText.t = setTimeout(() => p.classList.add('hidden'), gold ? 2400 : 3500);
  }
  // the #1 answer: "GOALIE" is the top answer!
  function goldPop(who, answer) {
    if (answer) answer = answer.replace(/^["“”'‘’]+|["“”'‘’]+$/g, '');
    if (answer) popText(`“${answer}”`, who ? `Found by ${who}` : '', true, { kicker: '★ Number one ★', line: 'is the top answer!' });
    else popText('TOP ANSWER!', who ? `Found by ${who}` : '', true, { kicker: '★ Number one ★' });
    play('gold');
    const f = $('#goldflash'); f.classList.remove('hidden'); f.style.animation = 'none'; void f.offsetWidth; f.style.animation = '';
    clearTimeout(goldPop.t); goldPop.t = setTimeout(() => f.classList.add('hidden'), 1500);
    goldShower();
    party(1800);
  }
  // golden sparkles raining from the top + bursts in the middle
  function goldShower() {
    const G = ['#fff3c4', '#ffd66e', '#e8ad3a', '#fff'];
    for (let i = 0; i < 160; i++) parts.push({ kind: 'spark', x: Math.random() * innerWidth, y: -20 - Math.random() * innerHeight * 0.4, vx: (Math.random() - 0.5) * 1.5, vy: 2 + Math.random() * 4, g: 0.05, drag: 0.99, s: 1.5 + Math.random() * 2.5, c: G[i % 4], rot: 0, vr: 0, life: 140 + Math.random() * 60 });
    [0.3, 0.5, 0.7].forEach((x, k) => setTimeout(() => { const out = []; burst(innerWidth * x, innerHeight * 0.45, G, out); parts.push(...out); run(); }, k * 220));
    run();
  }

  function fun(name, team, st) {
    if (name === 'fireworks') { play('horn'); fireworks(7); party(4000); }
    else if (name === 'confetti') { play('tada'); paperConfetti(); leafRain(80); }
    else if (name === 'shake') { play('boing'); shake(); }
    else if (name === 'survey') surveySays();
    else if (name === 'party') { party(6000); play('horn'); sparks(innerWidth / 2, innerHeight / 2, 80, innerWidth * 0.6); }
    else if (name === 'spotlight') {
      const el = (team === 0 || team === 1) && !$('#round-view').classList.contains('hidden') ? $(`#team-${team}`) : null;
      const sp = $('#spot');
      if (el) { const r = el.getBoundingClientRect(); sp.style.setProperty('--x', `${r.left + r.width / 2}px`); sp.style.setProperty('--y', `${r.top + r.height / 2}px`); }
      else { sp.style.setProperty('--x', '50%'); sp.style.setProperty('--y', '50%'); }
      sp.classList.remove('hidden'); sp.style.animation = 'none'; void sp.offsetWidth; sp.style.animation = '';
      clearTimeout(fun.t); fun.t = setTimeout(() => sp.classList.add('hidden'), 3200);
      play('drumroll');
      if (team === 0 || team === 1) setTimeout(() => announce(`Spotlight on ${st.teams[team].name}!`, st.teams[team].color), 300);
    }
  }

  function bigX(n, text) {
    const xs = $('#xs');
    xs.innerHTML = Array.from({ length: Math.max(1, Math.min(3, n)) }, () => '<div class="bigx">✕</div>').join('');
    shake();
    clearTimeout(bigX.t);
    bigX.t = setTimeout(() => { xs.innerHTML = ''; }, 1400);
    if (text) nope(text);
  }
  function shake() {
    const s = $('#stage'); s.classList.remove('shake'); void s.offsetWidth; s.classList.add('shake');
    document.body.classList.remove('shake'); void document.body.offsetWidth; document.body.classList.add('shake');
  }
  function nope(html) {
    const el = $('#nope');
    el.innerHTML = html;
    el.classList.remove('hidden'); el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
    clearTimeout(nope.t); nope.t = setTimeout(() => el.classList.add('hidden'), 3200);
  }
  function announce(text, color) {
    const el = $('#announce');
    el.textContent = text;
    el.style.setProperty('--c', color || 'var(--pumpkin)');
    el.classList.remove('hidden'); el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
    clearTimeout(announce.t); announce.t = setTimeout(() => el.classList.add('hidden'), 2600);
  }
  function lowerThird(text, tone) {
    const el = $('#lower-third');
    $('#lt-text').textContent = text;
    el.className = `lower-third ${tone || 'gold'}`;
    const s = $('#lt-text'); s.style.animation = 'none'; void s.offsetWidth; s.style.animation = '';
    clearTimeout(lowerThird.t); lowerThird.t = setTimeout(() => el.classList.add('hidden'), 5600);
  }
  function surveySays() {
    const el = $('#survey');
    el.classList.remove('hidden');
    [...el.children].forEach((c) => { c.style.animation = 'none'; void c.offsetWidth; c.style.animation = ''; });
    play('surveySays');
    clearTimeout(surveySays.t); surveySays.t = setTimeout(() => el.classList.add('hidden'), 2500);
  }
  function party(ms) {
    document.querySelectorAll('.board-frame').forEach((f) => f.classList.add('party'));
    clearTimeout(party.t); party.t = setTimeout(() => document.querySelectorAll('.board-frame').forEach((f) => f.classList.remove('party')), ms);
  }
  // the round's points fly from the bank to the team
  function flyPoints(points, toEl, done) {
    const f = $('#fly');
    if (!points || $('#round-view').classList.contains('hidden')) { done(); return; }
    const from = $('#bank').getBoundingClientRect(), to = toEl.getBoundingClientRect();
    f.textContent = `+${points}`;
    f.classList.remove('hidden');
    const x0 = from.left + from.width / 2, y0 = from.top + from.height / 2, x1 = to.left + to.width / 2, y1 = to.top + to.height / 2;
    const t0 = performance.now(), dur = 750;
    (function step(t) {
      const k = Math.min(1, (t - t0) / dur), e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      const x = x0 + (x1 - x0) * e, y = y0 + (y1 - y0) * e - Math.sin(Math.PI * k) * innerHeight * 0.18;
      f.style.left = '0'; f.style.top = '0';
      f.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) scale(${1 + Math.sin(Math.PI * k) * 0.6})`;
      if (k < 1) requestAnimationFrame(step); else { f.classList.add('hidden'); done(); }
    })(t0);
  }
  function celebrate() { fireworks(9); leafRain(140); paperConfetti(); party(6000); }

  // ---------------------------------------------------------------- emoji reactions
  function react(emoji, burst) {
    const box = $('#reactions');
    const n = burst ? 16 : 5;
    for (let i = 0; i < n; i++) {
      const el = document.createElement('span');
      el.className = 'em';
      el.innerHTML = `<i>${esc(emoji)}</i>`;
      el.style.left = `${5 + Math.random() * 90}%`;
      el.style.setProperty('--s', `${(burst ? 6 : 7) + Math.random() * 6}vh`);
      el.style.setProperty('--d', `${2.6 + Math.random() * 1.6}s`);
      el.style.animationDelay = `${Math.random() * (burst ? 0.9 : 0.5)}s`;
      el.querySelector('i').style.animationDelay = `${-Math.random()}s`;
      box.appendChild(el);
      setTimeout(() => el.remove(), 5200);
    }
    if (burst) {
      const big = document.createElement('span');
      big.className = 'bigem'; big.textContent = emoji;
      box.appendChild(big);
      setTimeout(() => big.remove(), 1700);
      play('boing');
    } else play('fmText');
  }

  // ---------------------------------------------------------------- particles: leaves, sparks, fireworks, paper
  const cv = $('#confetti');
  const cx = cv.getContext('2d');
  let parts = [], raf = null;
  function sizeCanvas() { const d = Math.min(2, devicePixelRatio || 1); cv.width = innerWidth * d; cv.height = innerHeight * d; cx.setTransform(d, 0, 0, d, 0, 0); }
  addEventListener('resize', sizeCanvas); sizeCanvas();
  const SPARK = ['#ffe7a8', '#ffd166', '#ffb35c', '#ff8a4b', '#fff'];
  const PAPER = ['#e8b04b', '#c8551b', '#8c1c2f', '#fffaf0', '#7a8a5c', '#f08a4b'];
  function run() {
    if (raf) return;
    (function frame() {
      cx.clearRect(0, 0, innerWidth, innerHeight);
      const born = [];
      parts = parts.filter((p) => p.life-- > 0 && p.y < innerHeight + 80);
      for (const p of parts) {
        p.vy += p.g; p.vx *= p.drag; p.vy *= p.drag;
        p.x += p.vx + (p.sway ? Math.sin(p.y / 40 + p.ph) * p.sway : 0); p.y += p.vy; p.rot += p.vr;
        if (p.kind === 'leaf') Autumn.draw(cx, p.x, p.y, p.s, p.c, p.rot);
        else if (p.kind === 'paper') {
          cx.save(); cx.translate(p.x, p.y); cx.rotate(p.rot * Math.PI / 180); cx.scale(1, Math.sin(p.rot / 20));
          cx.fillStyle = p.c; cx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); cx.restore();
        } else if (p.kind === 'rocket') {
          cx.fillStyle = '#ffe7a8'; cx.beginPath(); cx.arc(p.x, p.y, 2.5, 0, 7); cx.fill();
          if (p.vy >= -1) { p.life = 0; burst(p.x, p.y, p.c, born); }
          else if (Math.random() < 0.6) born.push(spark(p.x, p.y, 0, 1, '#ffd166', 18, 0.02));
        } else {
          const a = Math.min(1, p.life / 25);
          cx.globalAlpha = a; cx.fillStyle = p.c;
          cx.beginPath(); cx.arc(p.x, p.y, p.s, 0, 7); cx.fill();
          cx.globalAlpha = a * 0.35; cx.beginPath(); cx.arc(p.x, p.y, p.s * 2.6, 0, 7); cx.fill();
          cx.globalAlpha = 1;
        }
      }
      parts.push(...born);
      if (parts.length) raf = requestAnimationFrame(frame);
      else { raf = null; cx.clearRect(0, 0, innerWidth, innerHeight); }
    })();
  }
  const spark = (x, y, vx, vy, c, life, g = 0.06) => ({ kind: 'spark', x, y, vx, vy, g, drag: 0.97, s: 1.6 + Math.random() * 1.8, c, rot: 0, vr: 0, life });
  function burst(x, y, palette, out) {
    const n = 70 + (Math.random() * 40 | 0), sp = 4 + Math.random() * 3;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, v = sp * (0.6 + Math.random() * 0.5);
      out.push(spark(x, y, Math.cos(a) * v, Math.sin(a) * v, palette[(Math.random() * palette.length) | 0], 50 + Math.random() * 30));
    }
  }
  function sparks(x, y, n, spread) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = 2 + Math.random() * 5;
      parts.push(spark(x + (Math.random() - 0.5) * spread, y, Math.cos(a) * v, Math.sin(a) * v - 2, SPARK[(Math.random() * SPARK.length) | 0], 30 + Math.random() * 25, 0.12));
    }
    run();
  }
  function fireworks(n) {
    const palettes = [['#ffe7a8', '#ffd166', '#fff'], ['#ff8a4b', '#ffb35c', '#ffe7a8'], ['#ff5a6e', '#ffd0d8', '#fff'], ['#b8e07a', '#fff3c4', '#ffd166']];
    for (let i = 0; i < n; i++) {
      setTimeout(() => {
        parts.push({ kind: 'rocket', x: innerWidth * (0.15 + Math.random() * 0.7), y: innerHeight + 10, vx: (Math.random() - 0.5) * 2, vy: -(innerHeight / 55 + Math.random() * 4), g: 0.22, drag: 0.995, s: 2, c: palettes[i % palettes.length], rot: 0, vr: 0, life: 200 });
        run();
      }, i * 380 + Math.random() * 200);
    }
  }
  function leafBurst(x, y) {
    for (let i = 0; i < 50; i++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.2, sp = 5 + Math.random() * 10;
      parts.push({ kind: 'leaf', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, g: 0.25, drag: 0.985, s: 18 + Math.random() * 22, rot: Math.random() * 360, vr: (Math.random() - 0.5) * 12, c: Autumn.COLORS[i % 5], sway: 0, ph: 0, life: 260 });
    }
    run();
  }
  function leafRain(n) {
    for (let i = 0; i < n; i++) parts.push({ kind: 'leaf', x: Math.random() * innerWidth, y: -40 - Math.random() * innerHeight, vx: (Math.random() - 0.5) * 2, vy: 2 + Math.random() * 3, g: 0.02, drag: 0.995, s: 22 + Math.random() * 30, rot: Math.random() * 360, vr: (Math.random() - 0.5) * 6, c: Autumn.COLORS[i % 5], sway: 1.2, ph: Math.random() * 6, life: 900 });
    run();
  }
  // paper confetti cannons from both bottom corners
  function paperConfetti(amount = 1) {
    [[0, 1], [innerWidth, -1]].forEach(([x0, dir]) => {
      for (let i = 0; i < Math.round(90 * amount); i++) {
        const ang = (35 + Math.random() * 40) * Math.PI / 180, v = innerHeight / 45 + Math.random() * 10;
        parts.push({ kind: 'paper', x: x0, y: innerHeight * 0.95, vx: Math.cos(ang) * v * dir, vy: -Math.sin(ang) * v, g: 0.3, drag: 0.985, s: 8 + Math.random() * 8, rot: Math.random() * 360, vr: (Math.random() - 0.5) * 30, c: PAPER[(Math.random() * PAPER.length) | 0], sway: 0.6, ph: Math.random() * 6, life: 320 });
      }
    });
    run();
  }

  setTimeout(rebulb, 100);
  connect();
})();
