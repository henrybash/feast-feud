// Host remote: the fun stuff for the people watching the TV.
// Emoji reactions, a sound board, effects (fireworks, spotlight, "Survey says…"), messages and
// countdowns on the TV, and where the sound effects play (TV, this phone, or both).
(function () {
  const $ = (s) => document.querySelector(s);
  const H = () => window.Host;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const EMOJI = ['🦃', '🥧', '😂', '🔥', '👏', '😱', '🤯', '💯', '❤️', '🙈', '🤦', '🎉', '🍗', '🌽', '😬', '🥳', '👀', '🏈'];
  const QUICK = ['🦃', '😂', '👏', '🔥', '😱', '🎉'];
  const SOUNDS = [
    ['drumroll', '🥁', 'Drumroll'], ['rimshot', '🎶', 'Ba-dum-tss'], ['applause', '👏', 'Applause'], ['gobble', '🦃', 'Gobble'],
    ['boing', '🌀', 'Boing'], ['crickets', '🦗', 'Crickets'], ['suspense', '😬', 'Suspense'], ['tada', '✨', 'Ta-da'],
    ['oops', '🙊', 'Oops'], ['horn', '📯', 'Party horn'], ['strike', '❌', 'Wrong buzzer'], ['reveal', '🔔', 'Ding'],
  ];
  const EFFECTS = [
    ['survey', '📋', 'Survey says…', 'drumroll, then reveal an answer'], ['fireworks', '🎆', 'Fireworks', ''], ['confetti', '🎊', 'Confetti', 'paper + leaves'],
    ['party', '💡', 'Party lights', 'lights go wild'], ['shake', '🫨', 'Shake the screen', ''],
    ['spot0', '🔦', 'Spotlight', 'team 1'], ['spot1', '🔦', 'Spotlight', 'team 2'],
  ];
  const PRESETS = ['Happy Thanksgiving! 🦃', 'Grandma is watching 👀', 'Time for pie! 🥧', 'No phones at the table! 📵', 'Halftime! Refill your plates 🍗', 'Recount requested 🧐'];

  // ---------------------------------------------------------------- build
  $('#quick-emoji').innerHTML = QUICK.map((e) => `<button data-em="${e}">${e}</button>`).join('');
  $('#emoji-grid').innerHTML = EMOJI.map((e) => `<button data-em="${e}">${e}</button>`).join('');
  $('#snd-grid').innerHTML = SOUNDS.map(([k, ic, n]) => `<button data-snd="${k}"><b>${ic}</b>${n}</button>`).join('');
  $('#say-presets').innerHTML = PRESETS.map((p) => `<button data-preset="${esc(p)}">${esc(p)}</button>`).join('');
  function drawFx() {
    const d = H() && H().data;
    const teams = d ? d.settings.teams : [{ name: 'Team 1' }, { name: 'Team 2' }];
    $('#fx-grid').innerHTML = EFFECTS.map(([k, ic, n, sub]) => `<button data-fx="${k}"><b>${ic}</b><span>${n}<small>${esc(k === 'spot0' ? teams[0].name : k === 'spot1' ? teams[1].name : sub)}</small></span></button>`).join('');
  }
  drawFx();

  function open(tab) {
    $('#fun-bg').classList.remove('hidden');
    if (tab) showTab(tab);
    drawFx();
  }
  function close() { $('#fun-bg').classList.add('hidden'); }
  function showTab(t) {
    document.querySelectorAll('#fun-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.ft === t));
    document.querySelectorAll('.fun-pane').forEach((p) => p.classList.toggle('hidden', p.dataset.fp !== t));
  }
  $('#fun-open').addEventListener('click', () => open());
  $('#fun-close').addEventListener('click', close);
  $('#fun-bg').addEventListener('click', (e) => { if (e.target.id === 'fun-bg') close(); });
  $('#fun-tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-ft]'); if (b) showTab(b.dataset.ft); });

  // ---------------------------------------------------------------- actions
  const tapped = (b) => { b.classList.remove('hit'); void b.offsetWidth; b.classList.add('hit'); };
  document.addEventListener('click', (e) => {
    const em = e.target.closest('[data-em]');
    if (em) { tapped(em); return H().act('react', { emoji: em.dataset.em, burst: em.closest('#emoji-grid') ? $('#em-big').checked : false }); }
    const s = e.target.closest('[data-snd]');
    if (s) { tapped(s); return H().act('sound', { name: s.dataset.snd }); }
    const f = e.target.closest('[data-fx]');
    if (f) {
      tapped(f);
      const k = f.dataset.fx;
      if (k === 'spot0' || k === 'spot1') return H().act('effect', { name: 'spotlight', team: k === 'spot0' ? 0 : 1 });
      return H().act('effect', { name: k });
    }
    const p = e.target.closest('[data-preset]');
    if (p) { $('#say-text').value = p.dataset.preset; return; }
    const t = e.target.closest('#timer-chips [data-t]');
    if (t) { tapped(t); const n = Number(t.dataset.t); return H().act('bigTimer', n ? { seconds: n } : { cancel: true }); }
  });
  $('#say-banner').addEventListener('click', () => {
    const text = $('#say-text').value.trim();
    if (!text) return H().toast('Type a message first', true);
    H().act('banner', { text }).then(() => H().toast('On the TV'));
  });
  $('#say-full').addEventListener('click', () => {
    const text = $('#say-text').value.trim();
    if (!text) return H().toast('Type a message first', true);
    H().act('overlay', { name: 'text', text }).then(() => { H().toast('Your message is on the TV. Tap “The game” to go back.'); close(); });
  });

  // where sounds play
  $('#snd-out').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-out]');
    if (!b) return;
    try {
      await H().api('/api/feud/settings', { method: 'PUT', body: JSON.stringify({ soundOutput: b.dataset.out, sound: true }) });
      Sfx.unlock(); Sfx.setEnabled(true);
      if (b.dataset.out !== 'board') Sfx.play('reveal');
      H().toast(b.dataset.out === 'host' ? 'Sounds now play on this phone' : b.dataset.out === 'both' ? 'Sounds play on the TV and this phone' : 'Sounds play on the TV');
    } catch (err) { H().toast(err.message, true); }
  });

  // ---------------------------------------------------------------- sounds on this phone
  // Browsers only allow sound after a tap: any tap on the remote unlocks it.
  document.addEventListener('pointerdown', () => Sfx.unlock(), { once: true });
  const SOUND_FOR = { fireworks: 'horn', confetti: 'tada', shake: 'boing', survey: 'surveySays', party: 'horn', spotlight: 'drumroll' };
  let lastFx = null;
  window.HostHooks = window.HostHooks || [];
  window.HostHooks.push((data) => {
    const st = data.settings, fx = data.game.fx;
    document.querySelectorAll('#snd-out [data-out]').forEach((b) => b.classList.toggle('on', b.dataset.out === (st.soundOutput || 'board')));
    const here = st.sound && (st.soundOutput === 'host' || st.soundOutput === 'both');
    Sfx.setEnabled(here); Sfx.setVolume(st.volume);
    if (lastFx === null) { lastFx = fx ? fx.n : 0; return; }
    if (!fx || fx.n === lastFx) return;
    lastFx = fx.n;
    if (!here) return;
    if (fx.type === 'reveal') {
      if (fx.dramatic) {
        Sfx.play('rumble');
        setTimeout(() => { Sfx.play('reveal'); setTimeout(() => Sfx.play(fx.top ? 'gold' : 'congrats'), 380); }, 1250);
      } else if (fx.celebrate) { Sfx.play('reveal'); setTimeout(() => Sfx.play(fx.top ? 'gold' : 'congrats'), 380); }
      else { Sfx.play('reveal'); if (fx.top) setTimeout(() => Sfx.play('gold'), 450); }
      return;
    }
    let name = fx.type;
    if (fx.type === 'sound') name = fx.name;
    else if (fx.type === 'answering') name = 'fmText';
    else if (fx.type === 'effect') name = SOUND_FOR[fx.name] || 'whoosh';
    else if (fx.type === 'react') name = fx.burst ? 'boing' : 'fmText';
    else if (fx.type === 'banner') name = 'whoosh';
    else if (fx.type === 'duplicate') name = 'duplicate';
    Sfx.play(name);
    if (fx.type === 'fmPoints' && fx.crossed) setTimeout(() => Sfx.play('win'), 600);
  });

  window.HostFun = { openSay: () => open('say') };
})();
