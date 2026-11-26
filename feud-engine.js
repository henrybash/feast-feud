// Feast Feud game rules. Pure functions: apply(state, action, ctx) -> new state.
// The server owns the one live game; the host remote sends actions, the board only watches.
//
// ctx = { set, settings } : the loaded question set and the game settings.

const clone = (o) => JSON.parse(JSON.stringify(o));
const clampInt = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

function fresh(settings, setId) {
  return {
    phase: 'lobby',        // lobby | round | final | fastmoney
    setId: setId || null,
    roundNo: 0,            // 1-based once a round starts
    qIndex: null,          // question index in the set for this round
    used: [],              // question indexes already played
    multiplier: 1,
    revealed: [],          // bool per answer
    strikes: 0,
    bank: 0,               // points on the board this round, not yet given to a team
    control: null,         // 0 | 1 : team playing the round
    steal: false,          // three strikes -> the other team may steal
    awarded: null,         // null while the round is live, then 0 | 1 | 'none'
    lastAward: 0,
    scores: [0, 0],
    overlay: null,         // null | 'title' | 'scores' | 'vs' | 'text' | 'blank'
    overlayText: '',       // what the 'text' screen says
    qShown: true,          // false = the host is reading the question; the board shows it blurred
    captions: true,        // the plain-English line under the board
    hideScores: false,     // hide the team scores (e.g. for a surprise)
    bigTimer: null,        // { endsAt, seconds } on-screen countdown the host started
    answering: null,       // { team, name } who's answering right now (highlighted on the TV)
    fm: null,
    fx: { n: 0, type: null },
  };
}

function fx(s, type, extra = {}) {
  s.fx = { n: (s.fx ? s.fx.n : 0) + 1, type, ...extra };
}

const multiplierFor = (settings, roundNo) => {
  const m = settings.multipliers || [];
  return clampInt(m[roundNo - 1] != null ? m[roundNo - 1] : 1, 1, 5, 1);
};

// A Fast Feast question can come from the set's Fast Feast list ('fm') or its main questions ('main').
function fmQuestion(set, ref) {
  if (!ref) return null;
  const list = ref.list === 'main' ? set.questions : set.fastMoney || [];
  const q = list[Number(ref.i)];
  return q ? { text: q.text, answers: q.answers, ref: { list: ref.list === 'main' ? 'main' : 'fm', i: Number(ref.i) } } : null;
}
function defaultFmRefs(set) {
  if (set.fastMoney && set.fastMoney.length) return set.fastMoney.slice(0, 5).map((_, i) => ({ list: 'fm', i }));
  return set.questions.slice(0, 5).map((_, i) => ({ list: 'main', i }));
}

function newFastMoney(set, settings, refs) {
  let qs = (Array.isArray(refs) && refs.length ? refs : defaultFmRefs(set)).slice(0, 5).map((r) => fmQuestion(set, r)).filter(Boolean);
  if (!qs.length) qs = defaultFmRefs(set).map((r) => fmQuestion(set, r)).filter(Boolean);
  const blank = () => qs.map(() => ({ text: '', points: 0, shown: 0 }));   // shown: 0 hidden, 1 text, 2 text + points
  const secs = settings.fastMoneySeconds || [20, 25];
  return {
    id: Math.random().toString(36).slice(2, 8),
    questions: qs,
    player: 1,
    entries: [blank(), blank()],
    hideP1: false,
    timer: { running: false, endsAt: 0, remaining: clampInt(secs[0], 5, 120, 20) },
    target: clampInt(settings.fastMoneyTarget, 50, 500, 200),
  };
}

// What a contestant said for a wrong answer, shown on the board as '"…" is not an answer!'
const said = (v) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, '').trim().slice(0, 50);

const fmTotal = (fm) => fm ? fm.entries.flat().reduce((a, e) => a + (e.shown >= 2 ? e.points : 0), 0) : 0;
const fmTotalAll = (fm) => fm ? fm.entries.flat().reduce((a, e) => a + (Number(e.points) || 0), 0) : 0;

function apply(state, action, ctx) {
  const { set, settings } = ctx;
  let s = clone(state);
  const t = action && action.type;
  const q = s.qIndex != null && set ? set.questions[s.qIndex] : null;
  const live = s.phase === 'round' && s.awarded === null;
  const team = action.team === 1 ? 1 : action.team === 0 ? 0 : null;

  switch (t) {
    case 'newGame': {
      const keepFx = s.fx;
      s = fresh(settings, set && set.id);
      s.fx = keepFx;
      s.overlay = 'title';
      fx(s, 'intro');
      break;
    }
    case 'startRound': {
      if (!set || !set.questions.length) throw new Error('This question set has no questions.');
      let i = action.qIndex != null ? clampInt(action.qIndex, 0, set.questions.length - 1, 0) : null;
      if (i == null) {
        i = set.questions.findIndex((_, k) => !s.used.includes(k));
        if (i < 0) throw new Error('Every question in this set has been played. Pick one from the list or add more in the editor.');
      }
      s.roundNo += 1;
      s.qIndex = i;
      if (!s.used.includes(i)) s.used.push(i);
      s.multiplier = multiplierFor(settings, s.roundNo);
      s.revealed = set.questions[i].answers.map(() => false);
      Object.assign(s, { phase: 'round', strikes: 0, bank: 0, control: null, steal: false, awarded: null, lastAward: 0, overlay: null, qShown: !settings.hideQuestions, answering: null });
      fx(s, 'round');
      break;
    }
    case 'reveal': {
      if (!q) break;
      const i = clampInt(action.index, 0, q.answers.length - 1, 0);
      if (s.revealed[i]) break;
      s.revealed[i] = true;
      const pts = (Number(q.answers[i].points) || 0) * s.multiplier;
      if (live) s.bank += pts;
      // dramatic = drumroll + rumble before it flips; top = the #1 answer (golden)
      fx(s, 'reveal', { index: i, banked: live, dramatic: action.dramatic === true, celebrate: action.celebrate === true, top: i === 0, team: s.answering ? s.answering.team : null, name: s.answering ? s.answering.name : '' });
      s.answering = null;
      break;
    }
    case 'revealRest': {
      if (!q) break;
      s.revealed = s.revealed.map(() => true);
      fx(s, 'revealRest');
      break;
    }
    case 'strike': {
      if (!live) break;
      s.strikes = Math.min(3, s.strikes + 1);
      if (s.strikes >= 3 && s.control != null) s.steal = true;
      fx(s, 'strike', { count: s.strikes, said: said(action.said) });
      s.answering = null;
      break;
    }
    case 'clearStrikes': {
      s.strikes = 0; s.steal = false;
      break;
    }
    case 'setStrikes': {      // fix strikes any time (e.g. a strike given by mistake)
      if (s.phase !== 'round') break;
      s.strikes = clampInt(action.value, 0, 3, s.strikes);
      s.steal = s.strikes >= 3 && s.control != null && s.awarded === null;
      break;
    }
    case 'buzz': {            // a single wrong-answer X with no strike (face-off, steal miss)
      fx(s, 'strike', { count: 1, buzzOnly: true, said: said(action.said) });
      break;
    }
    case 'control': {
      if (team == null) break;
      if (s.control === team) break;
      s.control = team;
      if (s.strikes >= 3) s.steal = true;
      // keep "who's answering" in step: a highlight on the other team moves to the team now playing
      if (s.answering && s.answering.team !== team && !s.steal) s.answering = { team, name: '' };
      fx(s, 'switch', { team });
      break;
    }
    case 'hide': {            // flip an answer back over (tapped by mistake); takes its points off the bank
      if (!q) break;
      const i = clampInt(action.index, 0, q.answers.length - 1, 0);
      if (!s.revealed[i]) break;
      s.revealed[i] = false;
      if (live) s.bank = Math.max(0, s.bank - (Number(q.answers[i].points) || 0) * s.multiplier);
      break;
    }
    case 'setBank': {         // edit the round points on the board any time
      if (s.phase !== 'round') break;
      if (s.awarded !== null && s.awarded !== 'none') {
        // the round was already given to a team: move the difference with it
        const v = clampInt(action.value, 0, 99999, s.lastAward);
        s.scores[s.awarded] = Math.max(0, s.scores[s.awarded] + (v - s.lastAward));
        s.lastAward = v;
      } else s.bank = clampInt(action.value, 0, 99999, s.bank);
      break;
    }
    case 'swapQuestion': {    // change the question of the current round (round number stays)
      if (!set || !set.questions.length) break;
      const i = clampInt(action.qIndex, 0, set.questions.length - 1, 0);
      if (s.phase !== 'round' || s.awarded !== null) {
        return apply(s, { type: 'startRound', qIndex: i }, ctx);
      }
      if (s.qIndex != null && s.qIndex !== i && !s.revealed.some(Boolean)) s.used = s.used.filter((k) => k !== s.qIndex);
      s.qIndex = i;
      if (!s.used.includes(i)) s.used.push(i);
      s.revealed = set.questions[i].answers.map(() => false);
      Object.assign(s, { strikes: 0, bank: 0, steal: false, qShown: !settings.hideQuestions });
      fx(s, 'round');
      break;
    }
    case 'award': {
      if (s.phase !== 'round' || s.awarded !== null || team == null) break;
      s.scores[team] += s.bank;
      s.lastAward = s.bank;
      s.awarded = team;
      s.bank = 0;
      s.steal = false;
      s.answering = null;
      fx(s, 'award', { team, points: s.lastAward });
      break;
    }
    case 'noAward': {
      if (s.phase !== 'round' || s.awarded !== null) break;
      s.awarded = 'none'; s.lastAward = 0; s.bank = 0; s.steal = false;
      break;
    }
    case 'adjust': {
      if (team == null) break;
      s.scores[team] = Math.max(0, s.scores[team] + clampInt(action.delta, -9999, 9999, 0));
      break;
    }
    case 'setScore': {
      if (team == null) break;
      s.scores[team] = clampInt(action.value, 0, 99999, s.scores[team]);
      break;
    }
    case 'overlay': {
      s.overlay = ['title', 'scores', 'vs', 'text', 'blank'].includes(action.name) ? action.name : null;
      if (s.overlay === 'text') s.overlayText = String(action.text || s.overlayText || '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').slice(0, 160);
      if (s.overlay) fx(s, s.overlay === 'vs' ? 'intro' : 'whoosh');
      break;
    }
    case 'answering': {       // highlight who's answering: a team, optionally with a name
      if (team == null) { s.answering = null; break; }
      s.answering = { team, name: String(action.name || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 30) };
      // picking who's answering also makes that team the playing team (strikes then count for them).
      // During a steal the other team is only highlighted, so the steal isn't cancelled.
      if (live && !s.steal && s.control !== team) {
        s.control = team;
        if (s.strikes >= 3) s.steal = true;
      }
      fx(s, 'answering', { team, name: s.answering.name });
      break;
    }
    case 'question': {        // show / hide the question on the board (typewriter reveal)
      s.qShown = action.show !== false;
      if (s.qShown) fx(s, 'qReveal');
      break;
    }
    case 'view': {            // board options: captions, scores
      if (typeof action.captions === 'boolean') s.captions = action.captions;
      if (typeof action.hideScores === 'boolean') s.hideScores = action.hideScores;
      break;
    }
    case 'react': {           // emoji reaction floating up the TV
      const emoji = String(action.emoji || '').slice(0, 8);
      if (emoji) fx(s, 'react', { emoji, burst: action.burst === true });
      break;
    }
    case 'sound': {           // sound board
      fx(s, 'sound', { name: String(action.name || '').replace(/[^a-zA-Z]/g, '').slice(0, 20) });
      break;
    }
    case 'effect': {          // fireworks, spotlight, shake, survey says...
      fx(s, 'effect', { name: String(action.name || '').replace(/[^a-zA-Z]/g, '').slice(0, 20), team });
      break;
    }
    case 'banner': {          // a message across the bottom of the TV for a few seconds
      const text = String(action.text || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 120);
      if (text) fx(s, 'banner', { text, tone: ['gold', 'red', 'green'].includes(action.tone) ? action.tone : 'gold' });
      break;
    }
    case 'bigTimer': {        // big countdown on the TV (thinking time for a face-off or steal)
      if (action.cancel) { s.bigTimer = null; break; }
      const secs = clampInt(action.seconds, 3, 120, 10);
      s.bigTimer = { endsAt: (ctx.now || Date.now()) + secs * 1000, seconds: secs };
      fx(s, 'timerStart');
      break;
    }
    case 'finish': {
      s.phase = 'final'; s.overlay = null;
      fx(s, 'win');
      break;
    }
    case 'backToGame': {
      s.phase = s.qIndex != null ? 'round' : 'lobby'; s.overlay = null;
      break;
    }

    // ------------------------------------------------------------ fast money
    case 'fmStart': {
      if (!set) break;
      s.phase = 'fastmoney'; s.overlay = null;
      s.fm = newFastMoney(set, settings, action.questions);
      fx(s, 'round');
      break;
    }
    case 'fmSwapQuestion': {  // replace one Fast Feast question; clears both players' answers for it
      if (!s.fm || !set) break;
      const row = clampInt(action.row, 0, s.fm.questions.length - 1, 0);
      const q2 = fmQuestion(set, action.ref);
      if (!q2) throw new Error('That question is not in this set.');
      s.fm.questions[row] = q2;
      s.fm.entries.forEach((list) => { list[row] = { text: '', points: 0, shown: 0 }; });
      break;
    }
    case 'fmSet': {
      if (!s.fm) break;
      const p = action.player === 2 ? 1 : 0;
      const row = clampInt(action.row, 0, s.fm.questions.length - 1, 0);
      const e = s.fm.entries[p][row];
      if (action.text != null) e.text = String(action.text).slice(0, 60);
      if (action.points != null) e.points = clampInt(action.points, 0, 100, 0);
      break;
    }
    case 'fmShow': {
      if (!s.fm) break;
      const p = action.player === 2 ? 1 : 0;
      const row = clampInt(action.row, 0, s.fm.questions.length - 1, 0);
      const e = s.fm.entries[p][row];
      const before = fmTotal(s.fm);
      e.shown = clampInt(action.level != null ? action.level : e.shown + 1, 0, 2, 0);
      if (p === 0 && e.shown) s.fm.hideP1 = false;
      if (e.shown === 1) fx(s, 'fmText');
      if (e.shown === 2) {
        const total = fmTotal(s.fm);
        fx(s, e.points > 0 ? 'fmPoints' : 'fmZero', { player: p + 1, row, crossed: before < s.fm.target && total >= s.fm.target, said: e.points > 0 || e.text === '—' ? '' : said(e.text) });
      }
      break;
    }
    case 'fmDuplicate': {
      fx(s, 'duplicate', { said: said(action.said) });
      break;
    }
    // One button for the whole reveal: each press shows the next answer, then its points.
    case 'fmRevealNext': {
      if (!s.fm) break;
      const p = s.fm.player - 1;
      const list = s.fm.entries[p];
      const row = list.findIndex((e) => e.shown < 2);
      if (row < 0) break;
      if (p === 1) s.fm.hideP1 = false;        // Player 1's answers come back once Player 2 is done
      if (s.fm.timer.running) s.fm.timer = { ...s.fm.timer, running: false, endsAt: 0, remaining: 0 };
      const e = list[row];
      // no answer given: show the dash and the 0 in one press
      if (!e.text || e.text === '—') { e.text = '—'; e.points = 0; return apply(s, { type: 'fmShow', player: p + 1, row, level: 2 }, ctx); }
      return apply(s, { type: 'fmShow', player: p + 1, row, level: e.shown + 1 }, ctx);
    }
    case 'fmPlayer': {
      if (!s.fm) break;
      const next = action.player === 2 ? 2 : 1;
      if (next === s.fm.player) break;
      s.fm.player = next;
      s.fm.hideP1 = s.fm.player === 2;
      const secs = settings.fastMoneySeconds || [20, 25];
      s.fm.timer = { running: false, endsAt: 0, remaining: clampInt(secs[s.fm.player - 1], 5, 120, 20) };
      fx(s, 'switch', { player: next });
      break;
    }
    case 'fmHideP1': {
      if (s.fm) s.fm.hideP1 = !!action.hide;
      break;
    }
    case 'fmTimer': {
      if (!s.fm) break;
      const tm = s.fm.timer;
      const now = ctx.now || Date.now();
      if (tm.running) tm.remaining = Math.max(0, Math.ceil((tm.endsAt - now) / 1000));
      if (action.cmd === 'start' && !tm.running && tm.remaining > 0) { tm.running = true; tm.endsAt = now + tm.remaining * 1000; fx(s, 'timerStart'); }
      else if (action.cmd === 'stop') { tm.running = false; tm.endsAt = 0; }
      else if (action.cmd === 'reset') {
        const secs = settings.fastMoneySeconds || [20, 25];
        Object.assign(tm, { running: false, endsAt: 0, remaining: clampInt(secs[s.fm.player - 1], 5, 120, 20) });
      }
      break;
    }
    case 'fmEnd': {
      if (!s.fm) break;
      const win = fmTotal(s.fm) >= s.fm.target;
      fx(s, win ? 'win' : 'lose');
      s.fm.done = true;
      break;
    }
    default:
      throw new Error(`Unknown action "${t}"`);
  }
  return s;
}

// What the big screen gets: answers it hasn't revealed are blanked out, and fast-money
// entries only show what the host has revealed.
function boardView(state, ctx) {
  const { set } = ctx;
  const s = clone(state);
  const q = s.qIndex != null && set ? set.questions[s.qIndex] : null;
  s.question = q ? {
    text: s.qShown ? q.text : '',
    length: q.text.length,
    answers: q.answers.map((a, i) => (s.revealed[i] ? { text: a.text, points: (Number(a.points) || 0) * s.multiplier } : { hidden: true })),
  } : null;
  if (s.fm) {
    s.fm.questions = s.fm.questions.map((x) => ({ text: x.text }));
    s.fm.entries = s.fm.entries.map((list, p) => list.map((e) => {
      const hidden = p === 0 && s.fm.hideP1;
      // nothing to read, just how long the hidden answer is (shown blurred and scrambled)
      const len = e.text && e.text !== '—' ? Math.min(18, e.text.length) : 0;
      return { text: e.shown >= 1 && !hidden ? e.text : '', points: e.shown >= 2 && !hidden ? e.points : null, shown: e.shown, len, covered: hidden };
    }));
    s.fm.total = fmTotal(state.fm);
  }
  return s;
}

function hostView(state, ctx) {
  const s = clone(state);
  const q = s.qIndex != null && ctx.set ? ctx.set.questions[s.qIndex] : null;
  s.question = q ? { text: q.text, answers: q.answers.map((a, i) => ({ text: a.text, points: (Number(a.points) || 0), revealed: !!s.revealed[i] })) } : null;
  if (s.fm) { s.fm.total = fmTotal(s.fm); s.fm.totalAll = fmTotalAll(s.fm); }
  return s;
}

module.exports = { fresh, apply, boardView, hostView, fmTotal };
