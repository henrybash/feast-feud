// Feast Feud sound effects, made live with WebAudio (no audio files, nothing copyrighted).
(function () {
  let ac = null, master = null, volume = 0.8, enabled = true;

  function ctx() {
    if (!ac) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ac = new AC();
      master = ac.createGain();
      master.gain.value = volume;
      const comp = ac.createDynamicsCompressor();
      master.connect(comp); comp.connect(ac.destination);
    }
    if (ac.state === 'suspended') ac.resume();
    return ac;
  }
  const NOTE = (n) => 440 * Math.pow(2, (n - 69) / 12);   // MIDI note -> Hz

  // One shaped oscillator note.
  function tone(freq, start, dur, { type = 'sine', gain = 0.3, attack = 0.005, release = null, slideTo = null, filter = null, detune = 0 } = {}) {
    const a = ac;
    const o = a.createOscillator();
    const g = a.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, start);
    o.detune.value = detune;
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, start + dur);
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(gain, start + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, start + (release || dur));
    let node = o;
    if (filter) { const f = a.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = filter; o.connect(f); node = f; }
    node.connect(g); g.connect(master);
    o.start(start); o.stop(start + (release || dur) + 0.05);
  }

  function noise(start, dur, { gain = 0.2, from = 800, to = 3000, q = 1.2 } = {}) {
    const a = ac;
    const len = Math.ceil(a.sampleRate * dur);
    const buf = a.createBuffer(1, len, a.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = a.createBufferSource(); src.buffer = buf;
    const f = a.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = q;
    f.frequency.setValueAtTime(from, start); f.frequency.exponentialRampToValueAtTime(to, start + dur);
    const g = a.createGain();
    g.gain.setValueAtTime(0.0001, start); g.gain.exponentialRampToValueAtTime(gain, start + dur * 0.3); g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    src.connect(f); f.connect(g); g.connect(master);
    src.start(start); src.stop(start + dur + 0.05);
  }

  // A bell: fundamental + inharmonic partials with long decay.
  function bell(freq, t, gain = 0.25, dur = 1.4) {
    tone(freq, t, dur, { type: 'sine', gain, release: dur });
    tone(freq * 2.01, t, dur * 0.6, { type: 'sine', gain: gain * 0.35, release: dur * 0.6 });
    tone(freq * 3.02, t, dur * 0.35, { type: 'sine', gain: gain * 0.15, release: dur * 0.35 });
  }

  // ---- drum kit (synthesised): snare = noise crack + body thump, kick, cymbal crash
  let noiseBuf = null;
  function noiseBuffer() {
    if (noiseBuf) return noiseBuf;
    const len = ac.sampleRate * 2;
    noiseBuf = ac.createBuffer(1, len, ac.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return noiseBuf;
  }
  function burstNoise(t, dur, gain, type, freq, q = 0.7) {
    const src = ac.createBufferSource(); src.buffer = noiseBuffer();
    const f = ac.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(master);
    src.start(t, Math.random() * 1.5); src.stop(t + dur + 0.02);
  }
  function snare(t, vel = 1) {
    burstNoise(t, 0.13 + vel * 0.05, 0.22 * vel, 'highpass', 1800);           // the wires
    burstNoise(t, 0.06, 0.12 * vel, 'bandpass', 4200, 1.2);                   // the crack
    const o = ac.createOscillator(), g = ac.createGain();                     // the drum body
    o.type = 'triangle'; o.frequency.setValueAtTime(230, t); o.frequency.exponentialRampToValueAtTime(160, t + 0.06);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.16 * vel, t + 0.003); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + 0.1);
  }
  function kick(t, vel = 1) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.25);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.5 * vel, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + 0.5);
  }
  function crash(t, vel = 1) {
    burstNoise(t, 2.4, 0.2 * vel, 'highpass', 5000);
    burstNoise(t, 1.2, 0.1 * vel, 'bandpass', 8500, 0.8);
    // metallic shimmer: a few detuned square partials, filtered high
    [2.71, 3.97, 5.43, 7.11].forEach((m) => {
      const o = ac.createOscillator(), f = ac.createBiquadFilter(), g = ac.createGain();
      o.type = 'square'; o.frequency.value = 410 * m;
      f.type = 'highpass'; f.frequency.value = 6000;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.025 * vel, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
      o.connect(f); f.connect(g); g.connect(master); o.start(t); o.stop(t + 1.7);
    });
  }

  function melody(notes, t0, step, opts) {
    notes.forEach((n, i) => { if (n != null) tone(NOTE(n), t0 + i * step, step * 1.6, opts); });
  }

  const sounds = {
    // answer flips over: a quick card "flip" and a bright two-note ding
    reveal(t) {
      noise(t, 0.12, { gain: 0.12, from: 2500, to: 6000 });
      bell(NOTE(84), t + 0.05, 0.22, 1.1);
      bell(NOTE(91), t + 0.13, 0.18, 1.3);
    },
    revealRest(t) { noise(t, 0.25, { gain: 0.1, from: 1500, to: 5000 }); bell(NOTE(79), t + 0.05, 0.12, 0.8); },
    // wrong answer: a harsh, low buzzer
    strike(t) {
      [0, 7, -5].forEach((d) => tone(NOTE(40), t, 0.85, { type: 'sawtooth', gain: 0.16, attack: 0.01, release: 0.85, filter: 2200, detune: d * 10 }));
      tone(NOTE(28), t, 0.85, { type: 'square', gain: 0.1, release: 0.85, filter: 900 });
    },
    // points go to a team: rising arpeggio + sparkle
    award(t) {
      melody([72, 76, 79, 84], t, 0.09, { type: 'triangle', gain: 0.22 });
      bell(NOTE(88), t + 0.38, 0.2, 1.6);
      bell(NOTE(91), t + 0.5, 0.15, 1.6);
      for (let i = 0; i < 6; i++) bell(NOTE(96 + (i % 3) * 3), t + 0.55 + i * 0.07, 0.05, 0.4);
    },
    // new round / fast money starts
    round(t) {
      noise(t, 0.4, { gain: 0.1, from: 300, to: 3000 });
      melody([67, 72, 76, 79], t + 0.1, 0.11, { type: 'triangle', gain: 0.2 });
      tone(NOTE(48), t + 0.1, 0.6, { type: 'sine', gain: 0.18 });
    },
    // title screen: an original little fanfare
    intro(t) {
      const seq = [67, null, 72, 74, 76, null, 72, 76, 79, null, null, 84];
      melody(seq, t, 0.12, { type: 'triangle', gain: 0.2 });
      melody(seq.map((n) => (n ? n - 12 : n)), t, 0.12, { type: 'sine', gain: 0.12 });
      [48, 55, 60].forEach((n) => tone(NOTE(n), t + 1.32, 1.4, { type: 'sawtooth', gain: 0.05, filter: 1400, release: 1.4 }));
      bell(NOTE(84), t + 1.32, 0.18, 1.8);
    },
    // turn passes to another team / player: a soft wooden "tock" and a gentle swish, quiet on purpose
    switch(t) {
      noise(t, 0.28, { gain: 0.035, from: 900, to: 2600, q: 0.7 });
      tone(NOTE(69), t + 0.04, 0.09, { type: 'sine', gain: 0.07, slideTo: NOTE(64) });
      tone(NOTE(76), t + 0.13, 0.12, { type: 'sine', gain: 0.05 });
    },
    // the "not an answer" banner: a short low thud under the buzzer
    nope(t) { tone(NOTE(36), t, 0.25, { type: 'sine', gain: 0.12, slideTo: NOTE(31) }); },
    whoosh(t) { noise(t, 0.45, { gain: 0.14, from: 400, to: 4000, q: 0.8 }); },
    fmText(t) { tone(NOTE(76), t, 0.12, { type: 'square', gain: 0.07, filter: 3000 }); },
    fmPoints(t) { bell(NOTE(88), t, 0.2, 1); tone(NOTE(76), t, 0.3, { type: 'triangle', gain: 0.1 }); },
    fmZero(t) { tone(NOTE(43), t, 0.5, { type: 'sawtooth', gain: 0.14, filter: 1200, slideTo: NOTE(36) }); },
    duplicate(t) { sounds.strike(t); tone(NOTE(40), t + 0.9, 0.3, { type: 'sawtooth', gain: 0.12, filter: 2000 }); },
    timerStart(t) { tone(NOTE(84), t, 0.12, { type: 'sine', gain: 0.18 }); },
    tick(t) { tone(NOTE(96), t, 0.04, { type: 'square', gain: 0.05, filter: 5000 }); },
    timeUp(t) { [0, 6].forEach((d) => tone(NOTE(45), t, 1.2, { type: 'sawtooth', gain: 0.15, filter: 1800, detune: d * 10, release: 1.2 })); },
    win(t) {
      const seq = [72, 76, 79, 84, null, 79, 84, 88, null, 91];
      melody(seq, t, 0.13, { type: 'triangle', gain: 0.2 });
      melody(seq.map((n) => (n ? n - 12 : n)), t, 0.13, { type: 'square', gain: 0.04, filter: 2000 });
      [60, 64, 67, 72].forEach((n) => tone(NOTE(n), t + 1.3, 2.2, { type: 'sawtooth', gain: 0.045, filter: 1800, release: 2.2 }));
      for (let i = 0; i < 10; i++) bell(NOTE(96 + (i % 4) * 2), t + 1.3 + i * 0.09, 0.05, 0.5);
    },
    // a sad descending trombone-ish "wah wah wah waaah"
    lose(t) {
      [[58, 0.4], [57, 0.4], [56, 0.4], [55, 1.2]].reduce((at, [n, d]) => {
        tone(NOTE(n), at, d, { type: 'sawtooth', gain: 0.13, filter: 900, attack: 0.04, slideTo: d > 1 ? NOTE(n - 1) : null });
        return at + d + 0.05;
      }, t);
    },
    undo(t) { tone(NOTE(72), t, 0.1, { type: 'sine', gain: 0.08, slideTo: NOTE(64) }); },

    // ---------------------------------------------------------------- sound board
    // a real-sounding snare roll: alternating sticks that speed up and swell, then kick + cymbal crash
    drumroll(t, len = 3) {
      let x = 0, hand = 0;
      while (x < len) {
        const k = x / len;
        const vel = (0.22 + 0.78 * Math.pow(k, 1.6)) * (hand ? 0.85 : 1) * (0.9 + Math.random() * 0.2);
        snare(t + x, vel);
        const rate = 13 + k * 13;                         // strokes per second
        x += (1 / rate) * (0.92 + Math.random() * 0.16);
        hand ^= 1;
      }
      snare(t + len, 1.25);
      kick(t + len, 1);
      crash(t + len, 1);
    },
    // ba-dum-tss
    rimshot(t) {
      noise(t, 0.08, { gain: 0.2, from: 1800, to: 1800, q: 1 }); tone(NOTE(55), t, 0.12, { type: 'triangle', gain: 0.15, slideTo: NOTE(50) });
      noise(t + 0.2, 0.08, { gain: 0.2, from: 1800, to: 1800, q: 1 }); tone(NOTE(48), t + 0.2, 0.18, { type: 'triangle', gain: 0.2, slideTo: NOTE(43) });
      noise(t + 0.45, 1.1, { gain: 0.18, from: 6000, to: 9000, q: 0.5 });
    },
    // a room clapping
    applause(t, len = 3) {
      for (let i = 0; i < 320; i++) {
        const x = Math.random() * len;
        const env = Math.min(1, x / 0.4) * Math.min(1, (len - x) / 1.2);
        noise(t + x, 0.025 + Math.random() * 0.02, { gain: (0.03 + Math.random() * 0.06) * env, from: 900 + Math.random() * 900, to: 1600 + Math.random() * 1600, q: 1.4 });
      }
    },
    // gobble gobble!
    gobble(t) {
      [0, 0.75].forEach((off) => {
        for (let k = 0; k < 11; k++) {
          const f = 420 + Math.random() * 300 + (k % 2 ? 160 : 0);
          tone(f, t + off + k * 0.042, 0.05, { type: 'sawtooth', gain: 0.09, filter: 2600, slideTo: f * 0.8 });
        }
      });
    },
    boing(t) {
      tone(180, t, 0.12, { type: 'triangle', gain: 0.22, slideTo: 720 });
      tone(720, t + 0.12, 0.55, { type: 'triangle', gain: 0.2, slideTo: 160 });
    },
    crickets(t) {
      for (let r = 0; r < 4; r++) for (let p = 0; p < 3; p++) tone(4300, t + r * 0.55 + p * 0.05, 0.03, { type: 'sine', gain: 0.06 });
    },
    // low rising drone with a pulse
    suspense(t) {
      tone(NOTE(38), t, 3, { type: 'sawtooth', gain: 0.07, filter: 700, slideTo: NOTE(44), attack: 0.4, release: 3 });
      tone(NOTE(50), t, 3, { type: 'sine', gain: 0.05, slideTo: NOTE(56), attack: 0.4, release: 3 });
      for (let i = 0; i < 6; i++) tone(NOTE(31), t + i * 0.5, 0.3, { type: 'sine', gain: 0.18 });
    },
    tada(t) {
      tone(NOTE(72), t, 0.12, { type: 'triangle', gain: 0.2 });
      [72, 76, 79, 84].forEach((n) => tone(NOTE(n), t + 0.14, 1.2, { type: 'triangle', gain: 0.1, release: 1.2 }));
      bell(NOTE(96), t + 0.14, 0.12, 1.2);
    },
    oops(t) { tone(760, t, 0.5, { type: 'triangle', gain: 0.18, slideTo: 230 }); tone(380, t + 0.05, 0.5, { type: 'sine', gain: 0.08, slideTo: 115 }); },
    // party horn chord
    horn(t) {
      [65, 69, 72, 77].forEach((n, i) => tone(NOTE(n), t + i * 0.01, 0.9, { type: 'sawtooth', gain: 0.06, filter: 2400, attack: 0.03, release: 0.9 }));
      tone(NOTE(53), t, 0.9, { type: 'square', gain: 0.04, filter: 900, release: 0.9 });
    },
    // the question typing itself onto the board
    type(t) { tone(NOTE(98) + Math.random() * 200, t, 0.015, { type: 'square', gain: 0.025, filter: 6000 }); },
    qReveal(t) { noise(t, 0.35, { gain: 0.08, from: 600, to: 5000, q: 0.8 }); bell(NOTE(84), t + 0.05, 0.1, 0.8); },
    surveySays(t) { sounds.drumroll(t, 1.8); },
    // drumroll with a low rumble under it (for drumroll reveals)
    rumble(t) {
      sounds.drumroll(t, 1.2);
      tone(NOTE(28), t, 1.2, { type: 'sawtooth', gain: 0.045, filter: 200, attack: 0.3, release: 1.2 });
    },
    // a good answer: ta-da + a little cheer
    congrats(t) {
      sounds.tada(t);
      for (let i = 0; i < 90; i++) { const x = 0.1 + Math.random() * 1.2; noise(t + x, 0.03, { gain: 0.03 * Math.min(1, (1.3 - x) * 2), from: 1000, to: 2200, q: 1.3 }); }
    },
    // the #1 answer: shimmering golden fanfare
    gold(t) {
      [72, 76, 79, 84, 88, 91].forEach((n, i) => bell(NOTE(n), t + i * 0.07, 0.14, 1.6));
      [60, 67, 72, 76].forEach((n) => tone(NOTE(n), t + 0.42, 2.2, { type: 'sawtooth', gain: 0.045, filter: 2200, release: 2.2 }));
      for (let i = 0; i < 16; i++) bell(NOTE(98 + (i % 5) * 2), t + 0.5 + i * 0.06, 0.04, 0.5);
      noise(t + 0.4, 1.6, { gain: 0.06, from: 6000, to: 10000, q: 0.6 });
    },
  };

  window.Sfx = {
    unlock() { ctx(); },
    get ready() { return !!ac && ac.state === 'running'; },
    setEnabled(v) { enabled = !!v; },
    setVolume(v) { volume = Math.max(0, Math.min(1, Number(v) || 0)); if (master) master.gain.value = volume; },
    play(name) {
      if (!enabled || !sounds[name]) return;
      const a = ctx();
      if (!a) return;
      try { sounds[name](a.currentTime + 0.02); } catch (e) { console.warn('sfx', name, e); }
    },
    names: Object.keys(sounds),
  };
})();
