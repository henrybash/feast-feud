// Thanksgiving backdrops for the photo booth, painted in code (original artwork, any size).
//   Scenes.list                 [{ id, name }]
//   await Scenes.render(id, w, h)  -> canvas (cached per size)
// Custom uploaded photos use ids like "custom:<file>" and are cover-cropped from /backgrounds/<file>.
(function () {
  const TAU = Math.PI * 2;
  const SERIF = '"Fraunces", Georgia, serif';

  function rng(seed) {      // mulberry32: same picture every time
    let a = seed >>> 0;
    return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const lerp = (a, b, t) => a + (b - a) * t;
  function mk(w, h) { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; }
  function grad(ctx, x0, y0, x1, y1, stops) { const g = ctx.createLinearGradient(x0, y0, x1, y1); stops.forEach(([o, c]) => g.addColorStop(o, c)); return g; }
  function radial(ctx, x, y, r, stops) { const g = ctx.createRadialGradient(x, y, 0, x, y, r); stops.forEach(([o, c]) => g.addColorStop(o, c)); return g; }
  function glow(ctx, x, y, r, color, alpha) { ctx.save(); ctx.globalAlpha = alpha; ctx.fillStyle = radial(ctx, x, y, r, [[0, color], [1, 'rgba(0,0,0,0)']]); ctx.fillRect(x - r, y - r, r * 2, r * 2); ctx.restore(); }
  // draw a layer on its own canvas with some blur (depth of field)
  function layer(w, h, blurPx, paint) {
    const c = mk(w, h);
    paint(c.getContext('2d'));
    if (!blurPx) return c;
    const o = mk(w, h), x = o.getContext('2d');
    x.filter = `blur(${blurPx}px)`;
    x.drawImage(c, 0, 0);
    return o;
  }
  const leaf = (ctx, x, y, s, col, rot) => { if (window.Autumn) Autumn.draw(ctx, x, y, s, col, rot); };
  const LEAF_COLS = ['#c8551b', '#d9a23a', '#8c1c2f', '#b4530f', '#e0b45a', '#a3402a'];

  function pumpkin(ctx, x, y, r, col, rnd) {
    const rw = r * (1.15 + rnd() * 0.2), rh = r * 0.82;
    ctx.save();
    ctx.translate(x, y);
    // ribs
    const ribs = [[-0.62, 0.62], [-0.3, 0.8], [0, 0.88], [0.3, 0.8], [0.62, 0.62]];
    ribs.forEach(([ox, sx], i) => {
      ctx.beginPath();
      ctx.ellipse(ox * rw * 0.62, 0, rw * 0.42 * sx + rw * 0.08, rh, 0, 0, TAU);
      ctx.fillStyle = grad(ctx, ox * rw - rw * 0.4, -rh, ox * rw + rw * 0.4, rh, [[0, shade(col, 0.25)], [0.45, col], [1, shade(col, -0.35)]]);
      ctx.fill();
      ctx.strokeStyle = shade(col, -0.45); ctx.globalAlpha = 0.35; ctx.lineWidth = Math.max(1, r * 0.03); ctx.stroke(); ctx.globalAlpha = 1;
      void i;
    });
    // highlight
    ctx.globalAlpha = 0.18; ctx.fillStyle = '#fff6dc';
    ctx.beginPath(); ctx.ellipse(-rw * 0.25, -rh * 0.45, rw * 0.22, rh * 0.18, -0.4, 0, TAU); ctx.fill(); ctx.globalAlpha = 1;
    // stem
    ctx.fillStyle = '#5b4a1f'; ctx.strokeStyle = '#3d3112'; ctx.lineWidth = Math.max(1, r * 0.03);
    ctx.beginPath();
    ctx.moveTo(-r * 0.1, -rh * 0.85); ctx.quadraticCurveTo(-r * 0.05, -rh * 1.35, r * 0.18, -rh * 1.42);
    ctx.lineTo(r * 0.22, -rh * 1.28); ctx.quadraticCurveTo(r * 0.08, -rh * 1.2, r * 0.1, -rh * 0.85); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
  }
  function shade(hex, amt) {
    const n = parseInt(hex.slice(1), 16);
    let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    const f = (v) => Math.round(amt >= 0 ? v + (255 - v) * amt : v * (1 + amt));
    r = f(r); g = f(g); b = f(b);
    return `rgb(${r},${g},${b})`;
  }

  // ---------------------------------------------------------------- scenes
  const SCENES = {
    // ---- Autumn woods: misty sunlit forest, leaf carpet
    woods(w, h) {
      const rnd = rng(11);
      const out = mk(w, h), ctx = out.getContext('2d');
      ctx.fillStyle = grad(ctx, 0, 0, 0, h, [[0, '#fbe7bf'], [0.45, '#f2c27a'], [0.8, '#d98a45'], [1, '#a9572a']]);
      ctx.fillRect(0, 0, w, h);
      glow(ctx, w * 0.28, h * 0.18, Math.max(w, h) * 0.6, '#fff3cf', 0.9);
      const layers = [
        { n: 16, trunk: '#b98c6a', leafA: 0.35, top: 0.05, bot: 0.78, wMin: 0.012, wMax: 0.022, blur: 0.012, sat: 0.55 },
        { n: 11, trunk: '#8d5f3d', leafA: 0.55, top: -0.02, bot: 0.84, wMin: 0.02, wMax: 0.035, blur: 0.007, sat: 0.8 },
        { n: 7, trunk: '#5a3820', leafA: 0.8, top: -0.1, bot: 0.92, wMin: 0.035, wMax: 0.06, blur: 0.004, sat: 1 },
      ];
      layers.forEach((L, li) => {
        const c = layer(w, h, Math.round(w * L.blur), (x) => {
          // canopy blobs
          for (let i = 0; i < L.n * 14; i++) {
            const cx = rnd() * w, cy = h * (L.top + rnd() * 0.42);
            const r = w * (0.025 + rnd() * 0.05) * (1 + li * 0.25);
            x.globalAlpha = L.leafA * (0.5 + rnd() * 0.5);
            x.fillStyle = LEAF_COLS[(rnd() * LEAF_COLS.length) | 0];
            x.beginPath(); x.arc(cx, cy, r, 0, TAU); x.fill();
          }
          x.globalAlpha = 1;
          // trunks
          for (let i = 0; i < L.n; i++) {
            const tx = (i + 0.2 + rnd() * 0.6) / L.n * w, tw = w * (L.wMin + rnd() * (L.wMax - L.wMin));
            x.fillStyle = grad(x, tx - tw, 0, tx + tw, 0, [[0, shade(L.trunk.length === 7 ? L.trunk : '#5a3820', -0.25)], [0.4, L.trunk], [1, shade(L.trunk, -0.35)]]);
            x.beginPath(); x.moveTo(tx - tw * 0.45, h * (L.top + 0.05)); x.lineTo(tx + tw * 0.45, h * (L.top + 0.05));
            x.lineTo(tx + tw * 0.7, h * L.bot); x.lineTo(tx - tw * 0.7, h * L.bot); x.closePath(); x.fill();
            // a couple of branches
            x.strokeStyle = L.trunk; x.lineWidth = tw * 0.25; x.lineCap = 'round';
            for (let k = 0; k < 2; k++) {
              const by = h * (L.top + 0.1 + rnd() * 0.25), dir = rnd() < 0.5 ? -1 : 1;
              x.beginPath(); x.moveTo(tx, by); x.quadraticCurveTo(tx + dir * tw * 2, by - h * 0.04, tx + dir * tw * 3.2, by - h * 0.09); x.stroke();
            }
          }
          // haze over this layer
          x.globalCompositeOperation = 'source-atop';
          x.fillStyle = `rgba(250,226,180,${0.35 * (1 - L.sat)})`; x.fillRect(0, 0, w, h);
          x.globalCompositeOperation = 'source-over';
        });
        ctx.drawImage(c, 0, 0);
      });
      // soft sun beams through the trees
      const sx = w * 0.28, sy = h * 0.1, L = Math.hypot(w, h) * 1.1;
      const rays = layer(w, h, Math.round(w * 0.012), (x) => {
        x.globalCompositeOperation = 'lighter';
        for (let i = 0; i < 7; i++) {
          const a = 0.55 + i * 0.16 + rnd() * 0.05, spread = 0.035 + rnd() * 0.04;
          x.fillStyle = radial(x, sx, sy, L, [[0, 'rgba(255,236,190,.28)'], [0.6, 'rgba(255,226,170,.08)'], [1, 'rgba(255,226,170,0)']]);
          x.beginPath(); x.moveTo(sx, sy);
          x.lineTo(sx + Math.cos(a - spread) * L, sy + Math.sin(a - spread) * L);
          x.lineTo(sx + Math.cos(a + spread) * L, sy + Math.sin(a + spread) * L);
          x.closePath(); x.fill();
        }
      });
      ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.drawImage(rays, 0, 0); ctx.restore();
      // leaf carpet
      ctx.fillStyle = grad(ctx, 0, h * 0.8, 0, h, [[0, 'rgba(160,80,30,0)'], [0.35, '#a65a26'], [1, '#6e3a18']]);
      ctx.fillRect(0, h * 0.78, w, h * 0.22);
      for (let i = 0; i < 260; i++) {
        const y = h * (0.84 + rnd() * 0.17);
        leaf(ctx, rnd() * w, y, w * (0.012 + rnd() * 0.02) * (y / h), LEAF_COLS[(rnd() * 6) | 0], rnd() * 360);
      }
      // a few falling leaves
      const fall = layer(w, h, Math.round(w * 0.002), (x) => { for (let i = 0; i < 14; i++) leaf(x, rnd() * w, rnd() * h * 0.75, w * (0.015 + rnd() * 0.02), LEAF_COLS[(rnd() * 6) | 0], rnd() * 360); });
      ctx.drawImage(fall, 0, 0);
      return out;
    },

    // ---- Pumpkin patch at sunset
    patch(w, h) {
      const rnd = rng(23);
      const out = mk(w, h), ctx = out.getContext('2d');
      const horizon = h * 0.52;
      ctx.fillStyle = grad(ctx, 0, 0, 0, horizon, [[0, '#7a4a72'], [0.35, '#d0705a'], [0.75, '#f4a24f'], [1, '#fbd38d']]);
      ctx.fillRect(0, 0, w, horizon + 2);
      glow(ctx, w * 0.62, horizon * 0.92, h * 0.55, '#ffe2a0', 0.9);
      ctx.fillStyle = '#fff1c4'; ctx.beginPath(); ctx.arc(w * 0.62, horizon * 0.9, h * 0.06, 0, TAU); ctx.fill();
      // clouds
      const clouds = layer(w, h, Math.round(h * 0.01), (x) => {
        x.fillStyle = 'rgba(255,214,170,.55)';
        for (let i = 0; i < 9; i++) { const cy = horizon * (0.15 + rnd() * 0.45), cx = rnd() * w; for (let k = 0; k < 6; k++) { x.beginPath(); x.ellipse(cx + k * w * 0.035, cy + Math.sin(k) * h * 0.006, w * 0.06, h * 0.014, 0, 0, TAU); x.fill(); } }
      });
      ctx.drawImage(clouds, 0, 0);
      // hills + tree line
      const hills = layer(w, h, Math.round(h * 0.006), (x) => {
        [['#8c4e5a', 0.0, 0.035], ['#6b3a3f', 0.03, 0.05]].forEach(([col, off, amp], k) => {
          x.fillStyle = col; x.beginPath(); x.moveTo(0, h);
          for (let i = 0; i <= 40; i++) { const px = (i / 40) * w; x.lineTo(px, horizon - h * off + Math.sin(i * 0.5 + k * 2) * h * amp - h * 0.02); }
          x.lineTo(w, h); x.fill();
        });
        x.fillStyle = '#4a2a2a';
        for (let i = 0; i < 60; i++) { const tx = rnd() * w, th = h * (0.025 + rnd() * 0.05); x.beginPath(); x.ellipse(tx, horizon - th * 0.2, th * 0.45, th, 0, 0, TAU); x.fill(); }
      });
      ctx.drawImage(hills, 0, 0);
      // field
      ctx.fillStyle = grad(ctx, 0, horizon, 0, h, [[0, '#8a6a33'], [0.4, '#6d4e22'], [1, '#3f2a12']]);
      ctx.fillRect(0, horizon + h * 0.02, w, h);
      // rows of soil
      ctx.strokeStyle = 'rgba(40,25,10,.35)';
      for (let i = 0; i < 14; i++) { const t = i / 14, y = lerp(horizon + h * 0.03, h, t * t); ctx.lineWidth = 1 + t * h * 0.006; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y + h * 0.01); ctx.stroke(); }
      // fence
      const fy = horizon + h * 0.09;
      ctx.fillStyle = '#6a4a2a';
      for (let i = 0; i < 18; i++) { const px = (i / 17) * w; ctx.fillRect(px - h * 0.006, fy - h * 0.07, h * 0.012, h * 0.08); }
      ctx.fillRect(0, fy - h * 0.06, w, h * 0.008); ctx.fillRect(0, fy - h * 0.03, w, h * 0.008);
      // hay bales
      [[0.12, 0.66, 0.11], [0.86, 0.68, 0.12], [0.2, 0.7, 0.09]].forEach(([bx, by, bs]) => {
        const X = bx * w, Y = by * h, S = bs * h;
        ctx.fillStyle = grad(ctx, X, Y - S * 0.5, X, Y + S * 0.5, [[0, '#f2d27a'], [1, '#b98a35']]);
        ctx.beginPath(); ctx.roundRect(X - S, Y - S * 0.55, S * 2, S * 1.1, S * 0.18); ctx.fill();
        ctx.strokeStyle = 'rgba(120,80,20,.5)'; ctx.lineWidth = Math.max(1, S * 0.03);
        for (let k = 1; k < 7; k++) { ctx.beginPath(); ctx.moveTo(X - S + k * S * 0.28, Y - S * 0.5); ctx.lineTo(X - S + k * S * 0.28 + S * 0.05, Y + S * 0.5); ctx.stroke(); }
        ctx.strokeStyle = '#7a4a1a'; ctx.lineWidth = S * 0.05; ctx.beginPath(); ctx.moveTo(X - S * 0.5, Y - S * 0.55); ctx.lineTo(X - S * 0.5, Y + S * 0.55); ctx.moveTo(X + S * 0.5, Y - S * 0.55); ctx.lineTo(X + S * 0.5, Y + S * 0.55); ctx.stroke();
      });
      // pumpkins, far to near
      const items = [];
      for (let i = 0; i < 46; i++) { const t = rnd(); items.push({ t, x: rnd() * w }); }
      items.sort((a, b) => a.t - b.t).forEach(({ t, x }) => {
        const y = lerp(horizon + h * 0.13, h * 1.02, t * t);
        const r = lerp(h * 0.012, h * 0.075, t * t);
        const col = ['#e0722b', '#d4651c', '#ec8a35', '#c8551b', '#f0a050', '#e9d9b8'][(rnd() * 6) | 0];
        ctx.save(); ctx.globalAlpha = 0.25; ctx.fillStyle = '#2a1a0a'; ctx.beginPath(); ctx.ellipse(x + r * 0.2, y + r * 0.7, r * 1.2, r * 0.25, 0, 0, TAU); ctx.fill(); ctx.restore();
        pumpkin(ctx, x, y, r, col, rnd);
      });
      // vines
      ctx.strokeStyle = 'rgba(70,90,30,.7)'; ctx.lineWidth = Math.max(1, h * 0.003);
      for (let i = 0; i < 20; i++) { const y = lerp(horizon + h * 0.15, h, rnd()), x0 = rnd() * w; ctx.beginPath(); ctx.moveTo(x0, y); ctx.bezierCurveTo(x0 + w * 0.05, y - h * 0.02, x0 + w * 0.08, y + h * 0.02, x0 + w * 0.14, y); ctx.stroke(); }
      // gentle depth blur on the whole thing
      return layer(w, h, Math.round(w * 0.0025), (x) => x.drawImage(out, 0, 0));
    },

    // ---- Harvest table: warm wood wall, string lights, leaf wreath, pumpkins and candles
    table(w, h) {
      const rnd = rng(37);
      const wall = layer(w, h, Math.round(w * 0.004), (ctx) => {
        // planks
        const n = Math.max(8, Math.round(w / (h * 0.11)));
        for (let i = 0; i < n; i++) {
          const x = (i / n) * w, pw = w / n;
          const base = ['#6b4226', '#5e3a22', '#73492a', '#664028'][(rnd() * 4) | 0];
          ctx.fillStyle = grad(ctx, x, 0, x + pw, 0, [[0, shade(base, -0.2)], [0.5, base], [1, shade(base, -0.25)]]);
          ctx.fillRect(x, 0, pw + 1, h);
          ctx.strokeStyle = 'rgba(40,20,8,.25)'; ctx.lineWidth = Math.max(1, w * 0.0008);
          for (let k = 0; k < 6; k++) { const gx = x + rnd() * pw; ctx.beginPath(); ctx.moveTo(gx, 0); ctx.bezierCurveTo(gx + pw * 0.1, h * 0.3, gx - pw * 0.1, h * 0.6, gx, h); ctx.stroke(); }
        }
        ctx.fillStyle = radial(ctx, w * 0.5, h * 0.35, Math.max(w, h) * 0.75, [[0, 'rgba(255,190,110,.35)'], [1, 'rgba(20,8,2,.55)']]);
        ctx.fillRect(0, 0, w, h);
        // leaf wreath
        const cx = w * 0.5, cy = h * 0.3, R = h * 0.16;
        for (let i = 0; i < 70; i++) { const a = (i / 70) * TAU, rr = R * (0.88 + rnd() * 0.24); leaf(ctx, cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, h * (0.045 + rnd() * 0.03), LEAF_COLS[(rnd() * 6) | 0], (a * 180 / Math.PI) + 90 + (rnd() - 0.5) * 60); }
        ctx.fillStyle = '#d9a23a'; ctx.beginPath(); ctx.moveTo(cx - R * 0.15, cy + R * 0.95); ctx.lineTo(cx, cy + R * 0.82); ctx.lineTo(cx + R * 0.15, cy + R * 0.95); ctx.lineTo(cx + R * 0.05, cy + R * 1.25); ctx.lineTo(cx - R * 0.05, cy + R * 1.25); ctx.fill();
        // string lights (catenaries)
        [[0.06, 0.07], [0.12, 0.05]].forEach(([sag, top]) => {
          const pts = [];
          for (let i = 0; i <= 60; i++) { const t = i / 60; pts.push([t * w, h * top + Math.sin(t * Math.PI * 3) * 0 + (1 - Math.pow(2 * ((t * 3) % 1) - 1, 2)) * h * sag]); }
          ctx.strokeStyle = 'rgba(30,20,10,.7)'; ctx.lineWidth = Math.max(1, h * 0.002); ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
          pts.forEach(([x, y], i) => { if (i % 2) return; glow(ctx, x, y + h * 0.008, h * 0.05, '#ffcf7a', 0.55); ctx.fillStyle = '#fff1c2'; ctx.beginPath(); ctx.ellipse(x, y + h * 0.01, h * 0.006, h * 0.009, 0, 0, TAU); ctx.fill(); });
        });
      });
      const out = mk(w, h), ctx = out.getContext('2d');
      ctx.drawImage(wall, 0, 0);
      // table
      const ty = h * 0.8;
      ctx.fillStyle = grad(ctx, 0, ty, 0, h, [[0, '#8a5a32'], [0.12, '#6e4424'], [1, '#3e2412']]);
      ctx.fillRect(0, ty, w, h - ty);
      ctx.fillStyle = 'rgba(255,220,170,.18)'; ctx.fillRect(0, ty, w, h * 0.008);
      // runner
      ctx.fillStyle = grad(ctx, 0, ty, 0, h, [[0, '#9a2a35'], [1, '#5e1220']]); ctx.fillRect(w * 0.3, ty, w * 0.4, h - ty);
      ctx.fillStyle = '#d9a23a'; ctx.fillRect(w * 0.3, ty, w * 0.4, h * 0.006);
      // candles
      [0.38, 0.5, 0.62].forEach((cxp, i) => {
        const cx = w * cxp, ch = h * (0.1 + (i === 1 ? 0.04 : 0)), cw = h * 0.035;
        glow(ctx, cx, ty - ch - h * 0.02, h * 0.18, '#ffc766', 0.5);
        ctx.fillStyle = grad(ctx, cx - cw, 0, cx + cw, 0, [[0, '#e9dcc0'], [0.5, '#fff7e6'], [1, '#d8c7a4']]); ctx.fillRect(cx - cw / 2, ty - ch, cw, ch + h * 0.01);
        ctx.fillStyle = '#ffd166'; ctx.beginPath(); ctx.ellipse(cx, ty - ch - h * 0.018, h * 0.008, h * 0.018, 0, 0, TAU); ctx.fill();
        ctx.fillStyle = '#fff6d0'; ctx.beginPath(); ctx.ellipse(cx, ty - ch - h * 0.014, h * 0.004, h * 0.009, 0, 0, TAU); ctx.fill();
      });
      // pumpkins + apples along the table
      [[0.08, 0.075, '#e0722b'], [0.2, 0.05, '#e9d9b8'], [0.82, 0.07, '#d4651c'], [0.93, 0.05, '#f0a050'], [0.27, 0.03, '#c8551b'], [0.73, 0.035, '#ec8a35']].forEach(([px, r, col]) => pumpkin(ctx, w * px, ty + h * 0.005 - r * h * 0.55, r * h, col, rnd));
      for (let i = 0; i < 6; i++) { const ax = w * (0.13 + rnd() * 0.12) + (i > 2 ? w * 0.6 : 0), ar = h * 0.018; ctx.fillStyle = radial(ctx, ax - ar * 0.3, ty - ar * 1.3, ar * 1.4, [[0, '#e5534b'], [1, '#7d1d2c']]); ctx.beginPath(); ctx.arc(ax, ty - ar * 0.9, ar, 0, TAU); ctx.fill(); }
      for (let i = 0; i < 24; i++) leaf(ctx, w * (0.3 + rnd() * 0.4), ty + h * (0.02 + rnd() * 0.15), h * (0.02 + rnd() * 0.02), LEAF_COLS[(rnd() * 6) | 0], rnd() * 360);
      return out;
    },

    // ---- Golden leaves: studio backdrop with bokeh and falling maple leaves
    golden(w, h) {
      const rnd = rng(53);
      const out = mk(w, h), ctx = out.getContext('2d');
      ctx.fillStyle = radial(ctx, w * 0.5, h * 0.42, Math.max(w, h) * 0.8, [[0, '#c98a3a'], [0.45, '#8a3a24'], [1, '#3b160e']]);
      ctx.fillRect(0, 0, w, h);
      const bok = layer(w, h, Math.round(w * 0.006), (x) => {
        x.globalCompositeOperation = 'screen';
        for (let i = 0; i < 70; i++) {
          const r = w * (0.012 + rnd() * 0.04);
          x.globalAlpha = 0.15 + rnd() * 0.3;
          x.fillStyle = ['#ffd98a', '#ffb35c', '#ffe9b8', '#f08a4b'][(rnd() * 4) | 0];
          x.beginPath(); x.arc(rnd() * w, rnd() * h, r, 0, TAU); x.fill();
        }
      });
      ctx.drawImage(bok, 0, 0);
      // far leaves (blurred), then near leaves (sharp)
      ctx.drawImage(layer(w, h, Math.round(w * 0.005), (x) => { for (let i = 0; i < 40; i++) leaf(x, rnd() * w, rnd() * h, w * (0.02 + rnd() * 0.03), LEAF_COLS[(rnd() * 6) | 0], rnd() * 360); }), 0, 0);
      for (let i = 0; i < 16; i++) {
        const side = rnd() < 0.5 ? rnd() * 0.2 : 0.8 + rnd() * 0.2;
        leaf(ctx, side * w, rnd() * h, w * (0.035 + rnd() * 0.04), LEAF_COLS[(rnd() * 6) | 0], rnd() * 360);
      }
      ctx.fillStyle = radial(ctx, w * 0.5, h * 0.5, Math.max(w, h) * 0.75, [[0.55, 'rgba(0,0,0,0)'], [1, 'rgba(20,6,2,.45)']]);
      ctx.fillRect(0, 0, w, h);
      return out;
    },

    // ---- Give Thanks: cream backdrop, leaf garland, script lettering, pumpkins in the corners
    thanks(w, h) {
      const rnd = rng(71);
      const out = mk(w, h), ctx = out.getContext('2d');
      ctx.fillStyle = grad(ctx, 0, 0, 0, h, [[0, '#fbf1de'], [1, '#f1dcbc']]);
      ctx.fillRect(0, 0, w, h);
      // paper texture
      for (let i = 0; i < 1600; i++) { ctx.fillStyle = `rgba(120,80,40,${rnd() * 0.04})`; ctx.fillRect(rnd() * w, rnd() * h, w * 0.002, w * 0.002); }
      ctx.fillStyle = radial(ctx, w * 0.5, h * 0.45, Math.max(w, h) * 0.75, [[0.5, 'rgba(0,0,0,0)'], [1, 'rgba(110,60,20,.28)']]);
      ctx.fillRect(0, 0, w, h);
      // garland (swag) across the top
      const pts = [];
      for (let i = 0; i <= 120; i++) { const t = i / 120; pts.push([t * w, h * 0.04 + Math.sin(t * Math.PI) * h * 0.1 + Math.abs(Math.sin(t * Math.PI * 2)) * h * 0.03]); }
      ctx.strokeStyle = '#7a5a3a'; ctx.lineWidth = Math.max(1, h * 0.004); ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
      pts.forEach(([x, y], i) => { if (i % 2) return; leaf(ctx, x + (rnd() - 0.5) * h * 0.02, y + (rnd() - 0.3) * h * 0.03, h * (0.04 + rnd() * 0.025), LEAF_COLS[(rnd() * 6) | 0], (rnd() - 0.5) * 140 + 180); });
      // lettering
      ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = '#5a3820';
      ctx.font = `italic 400 ${Math.round(h * 0.11)}px ${SERIF}`;
      ctx.fillText('Give Thanks', w * 0.5, h * 0.29);
      ctx.fillStyle = '#c8551b';
      ctx.font = `600 ${Math.round(h * 0.03)}px "Outfit", system-ui, sans-serif`;
      if ('letterSpacing' in ctx) ctx.letterSpacing = `${Math.round(h * 0.012)}px`;
      ctx.fillText('GATHER  ·  GRATEFUL  ·  BLESSED', w * 0.5, h * 0.355);
      if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
      // corner pumpkins and leaves
      [[0.07, 0.93, 0.09, '#e0722b'], [0.17, 0.96, 0.06, '#e9d9b8'], [0.93, 0.93, 0.095, '#d4651c'], [0.83, 0.97, 0.055, '#c8551b']].forEach(([px, py, r, col]) => pumpkin(ctx, px * w, py * h, r * h, col, rnd));
      for (let i = 0; i < 30; i++) { const side = i % 2 ? rnd() * 0.22 : 0.78 + rnd() * 0.22; leaf(ctx, side * w, h * (0.86 + rnd() * 0.14), h * (0.03 + rnd() * 0.03), LEAF_COLS[(rnd() * 6) | 0], rnd() * 360); }
      return out;
    },
  };

  const LIST = [
    { id: 'woods', name: 'Autumn woods' },
    { id: 'patch', name: 'Pumpkin patch' },
    { id: 'table', name: 'Harvest table' },
    { id: 'golden', name: 'Golden leaves' },
    { id: 'thanks', name: 'Give Thanks' },
  ];

  const cache = new Map();
  const images = new Map();
  function loadImage(src) {
    if (!images.has(src)) images.set(src, new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Could not load background ' + src)); i.src = src; }));
    return images.get(src);
  }
  async function fontsReady() {
    if (!document.fonts) return;
    await Promise.all([document.fonts.load(`italic 400 60px ${SERIF}`), document.fonts.load('600 30px "Outfit"')]).catch(() => {});
  }

  /** A backdrop canvas of exactly w x h. id: built-in id, or "custom:<file>". */
  async function render(id, w, h) {
    w = Math.round(w); h = Math.round(h);
    const key = `${id}|${w}x${h}`;
    if (cache.has(key)) return cache.get(key);
    let c;
    if (String(id).startsWith('custom:')) {
      const img = await loadImage('/backgrounds/' + encodeURIComponent(id.slice(7)));
      c = mk(w, h);
      const x = c.getContext('2d');
      const s = Math.max(w / img.naturalWidth, h / img.naturalHeight);
      const dw = img.naturalWidth * s, dh = img.naturalHeight * s;
      x.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
    } else {
      if (!SCENES[id]) throw new Error('Unknown background ' + id);
      await fontsReady();
      c = SCENES[id](w, h);
    }
    if (cache.size > 24) cache.delete(cache.keys().next().value);
    cache.set(key, c);
    return c;
  }

  window.Scenes = { list: LIST, render };
})();
