/*
 * Collage renderer. Draws a themed collage of booth shots onto a canvas at print resolution.
 *
 * Booth photos are saved as finished prints, so single shots are cut back out of them:
 *   strip sheet 1200x1800 : two identical strips, 4 shots each (476x357 at x=62, y=98 + i*379)
 *   single      1800x1200 : one shot (1555x972 at x=123, y=86)
 */
(function () {
  const T = window.PartyTheme;

  const SIZES = {
    '4x6': { name: '4×6 print', w: 1800, h: 1200 },
    '5x7': { name: '5×7 print', w: 2100, h: 1500 },
    '8x10': { name: '8×10 print', w: 3000, h: 2400 },
    '11x14': { name: '11×14 print', w: 4200, h: 3300 },
    square: { name: 'Square (Instagram)', w: 3000, h: 3000, fixed: true },
    story: { name: 'Phone / story', w: 2560, h: 1440 },
  };
  const LAYOUTS = { mosaic: 'Mosaic', grid: 'Grid', scrapbook: 'Scrapbook', feature: 'Feature' };

  const DEFAULTS = {
    size: '8x10', orientation: 'portrait', layout: 'mosaic',
    title: '', subtitle: '', titlePos: 'top', titleSize: 1,
    gap: 1, border: 1, radius: 0.5, shadow: true, deco: true, glow: true,
    frame: 'card', seed: 1, shots: [],
  };

  // where the shots are on a saved print
  function regions(img) {
    const W = img.naturalWidth, H = img.naturalHeight, inset = 3;
    if (W === 1200 && H === 1800) {
      return [0, 1, 2, 3].map((i) => ({ x: 62 + inset, y: 98 + i * 379 + inset, w: 476 - inset * 2, h: 357 - inset * 2 }));
    }
    if (W === 1800 && H === 1200) return [{ x: 123 + inset, y: 86 + inset, w: 1555 - inset * 2, h: 972 - inset * 2 }];
    return [{ x: 0, y: 0, w: W, h: H }];
  }
  function wholeRegion(img) {
    const W = img.naturalWidth, H = img.naturalHeight;
    if (W === 1200 && H === 1800) return { x: 0, y: 0, w: 600, h: 1800 };   // one of the two strips
    return { x: 0, y: 0, w: W, h: H };
  }
  // kind: 'strip' | 'single' | 'photo' (a photo is always used whole)
  function regionFor(img, part, kind) {
    if (kind === 'photo') return { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight };
    if (part === 'full') return wholeRegion(img);
    const r = regions(img);
    return r[Math.min(r.length - 1, Math.max(0, Number(part) || 0))];
  }

  function canvasSize(cfg) {
    const s = SIZES[cfg.size] || SIZES['8x10'];
    const land = Math.max(s.w, s.h), short = Math.min(s.w, s.h);
    return cfg.orientation === 'landscape' ? { w: land, h: short } : { w: short, h: land };
  }

  // ---------------------------------------------------------------- layouts
  // Each returns [{ x, y, w, h, rot }] boxes for items with aspect ratios `asp`.

  // Justified rows: every photo whole, rows fill the width.
  function mosaic(asp, A, gap) {
    const n = asp.length;
    let best = null;
    for (let k = 1; k <= n; k++) {
      const total = asp.reduce((a, b) => a + b, 0);
      const target = total / k;
      const rows = [];
      let cur = [], sum = 0;
      for (let i = 0; i < n; i++) {
        cur.push(i); sum += asp[i];
        const rowsLeft = k - rows.length - 1;       // rows still to fill after this one
        const itemsLeft = n - i - 1;
        if (rowsLeft > 0 && itemsLeft >= rowsLeft && (itemsLeft === rowsLeft || sum + (asp[i + 1] || 0) / 2 > target)) { rows.push(cur); cur = []; sum = 0; }
      }
      if (cur.length) rows.push(cur);
      const hs = rows.map((r) => (A.w - gap * (r.length - 1)) / r.reduce((a, i) => a + asp[i], 0));
      const totalH = hs.reduce((a, b) => a + b, 0) + gap * (rows.length - 1);
      const f = Math.min(1, A.h / totalH);
      const covered = rows.reduce((a, r, ri) => a + r.reduce((b, i) => b + asp[i] * hs[ri] * hs[ri], 0), 0) * f * f;
      if (!best || covered > best.covered) best = { rows, hs, totalH, f, covered };
    }
    const { rows, hs, totalH, f } = best;
    const boxes = [];
    let y = A.y + (A.h - totalH * f) / 2;
    rows.forEach((r, ri) => {
      const h = hs[ri] * f;
      const rowW = r.reduce((a, i) => a + asp[i] * h, 0) + gap * (r.length - 1);
      let x = A.x + (A.w - rowW) / 2;
      for (const i of r) { const w = asp[i] * h; boxes[i] = { x, y, w, h, rot: 0 }; x += w + gap; }
      y += h + gap;
    });
    return boxes;
  }

  // Even tiles (photos are cropped to fit).
  function grid(asp, A, gap) {
    const n = asp.length;
    const want = asp.slice().sort((a, b) => a - b)[Math.floor(n / 2)] || 4 / 3;
    let best = null;
    for (let c = 1; c <= n; c++) {
      const r = Math.ceil(n / c);
      if (best && r * c - n >= c) continue;
      const cw = (A.w - gap * (c - 1)) / c, ch = (A.h - gap * (r - 1)) / r;
      // cells close to the photos' shape, then the biggest
      let w = cw, h = ch;
      if (cw / ch > want * 1.25) w = ch * want * 1.25; else if (cw / ch < want / 1.25) h = cw / (want / 1.25);
      const score = w * h * n;
      if (!best || score > best.score) best = { c, r, w, h, score };
    }
    const { c, r, w, h } = best;
    const totalH = r * h + (r - 1) * gap;
    const boxes = [];
    for (let i = 0; i < n; i++) {
      const row = Math.floor(i / c), col = i % c;
      const inRow = row === r - 1 ? n - row * c : c;
      const rowW = inRow * w + (inRow - 1) * gap;
      boxes.push({ x: A.x + (A.w - rowW) / 2 + col * (w + gap), y: A.y + (A.h - totalH) / 2 + row * (h + gap), w, h, rot: 0, crop: true });
    }
    return boxes;
  }

  // Tilted instant-photo prints scattered over a loose grid.
  function scrapbook(asp, A, gap, rnd) {
    const g = grid(asp, A, gap * 1.6);
    return g.map((b, i) => {
      const a = asp[i];
      let w = b.w * 0.92, h = w / a;
      if (h > b.h * 0.92) { h = b.h * 0.92; w = h * a; }
      return { x: b.x + (b.w - w) / 2 + (rnd() - 0.5) * b.w * 0.08, y: b.y + (b.h - h) / 2 + (rnd() - 0.5) * b.h * 0.08, w, h, rot: (rnd() - 0.5) * 0.16, polaroid: true };
    });
  }

  // First photo big, the rest beside it.
  function feature(asp, A, gap) {
    if (asp.length < 3) return mosaic(asp, A, gap);
    const land = A.w >= A.h;
    // the big photo gets the space its shape needs (up to ~60%), the rest share what's left
    const bw = land ? Math.min(A.w * 0.62, A.h * asp[0]) : A.w;
    const bh = land ? A.h : Math.min(A.h * 0.6, A.w / asp[0]);
    const big = { x: A.x, y: A.y, w: bw, h: bh };
    const rest = land ? { x: A.x + bw + gap, y: A.y, w: A.w - bw - gap, h: A.h } : { x: A.x, y: A.y + bh + gap, w: A.w, h: A.h - bh - gap };
    const b0 = mosaic([asp[0]], big, gap)[0];
    const others = mosaic(asp.slice(1), rest, gap);
    // pull the two parts together so there's no big hole between them
    if (land) {
      const minX = Math.min(...others.map((b) => b.x));
      const shift = (minX - (b0.x + b0.w) - gap) / 2;
      b0.x += shift; others.forEach((b) => { b.x -= shift; });
    } else {
      const minY = Math.min(...others.map((b) => b.y));
      const shift = (minY - (b0.y + b0.h) - gap) / 2;
      b0.y += shift; others.forEach((b) => { b.y -= shift; });
    }
    return [b0, ...others];
  }

  // ---------------------------------------------------------------- drawing
  function rr(ctx, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function drawImg(ctx, img, reg, x, y, w, h, crop) {
    let { x: sx, y: sy, w: sw, h: sh } = reg;
    if (crop) {
      const t = w / h;
      if (sw / sh > t) { const nw = sh * t; sx += (sw - nw) / 2; sw = nw; } else { const nh = sw / t; sy += (sh - nh) / 2; sh = nh; }
    }
    ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
  }

  function decorations(ctx, W, H, t, s, rnd, avoid) {
    const shape = T.decoShape(t.deco);
    if (!shape) return;
    const p = new Path2D(T.PATHS[shape]);
    const cols = [t.accent, T.mix(t.accent, t.bg, 0.4), T.mix(t.accent, t.text, 0.25)];
    const n = shape === 'dot' ? 70 : 46;
    for (let i = 0; i < n; i++) {
      const x = rnd() * W, y = rnd() * H;
      if (avoid.some((b) => x > b.x - 10 * s && x < b.x + b.w + 10 * s && y > b.y - 10 * s && y < b.y + b.h + 10 * s)) continue;
      const size = (shape === 'dot' ? 6 + rnd() * 10 : 10 + rnd() * 18) * s;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rnd() * Math.PI * 2);
      ctx.scale(size, size);
      ctx.globalAlpha = 0.35 + rnd() * 0.45;
      ctx.fillStyle = cols[i % cols.length];
      ctx.fill(p);
      ctx.restore();
    }
  }

  async function fontsReady(t, cfg) {
    if (!document.fonts) return;
    const px = 80;
    await Promise.all([
      document.fonts.load(`400 ${px}px "${t.titleFont}"`, cfg.title || 'A'),
      document.fonts.load(`400 ${px}px "${t.bodyFont}"`, cfg.subtitle || 'A'),
      document.fonts.load(`600 ${px}px "${t.bodyFont}"`, cfg.subtitle || 'A'),
    ]).catch(() => {});
  }

  /**
   * cfg: collage settings (DEFAULTS), theme: party theme, items: [{ img, part }]
   * opts.scale: draw smaller for previews (1 = full size)
   */
  async function render(canvas, cfg, theme, items, opts = {}) {
    cfg = { ...DEFAULTS, ...cfg };
    const t = T.sanitize(theme);
    await fontsReady(t, cfg);
    const full = canvasSize(cfg);
    const k = opts.scale || 1;
    const W = Math.round(full.w * k), H = Math.round(full.h * k);
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    const s = Math.min(W, H) / 1000;          // design unit
    const rnd = T.rng(cfg.seed * 7919 + 13);

    // background
    ctx.fillStyle = t.bg;
    ctx.fillRect(0, 0, W, H);
    if (cfg.glow) {
      for (const [cx, cy, r] of [[0, 0, 0.75], [W, H, 0.7]]) {
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(W, H) * r);
        g.addColorStop(0, t.soft); g.addColorStop(1, T.mix(t.soft, t.bg, 1) + '00');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
      }
    }

    // title band
    const margin = 46 * s;
    const ts = 92 * s * (Number(cfg.titleSize) || 1);
    const num = (v, d) => (Number.isFinite(Number(v)) && v !== '' ? Number(v) : d);
    const hasTitle = cfg.titlePos !== 'none' && (cfg.title || cfg.subtitle);
    const band = hasTitle ? (cfg.title ? ts * 1.25 : 0) + (cfg.subtitle ? 44 * s : 0) + 36 * s : 0;
    const area = { x: margin, y: margin + (cfg.titlePos === 'top' ? band : 0), w: W - margin * 2, h: H - margin * 2 - band };

    const gap = 16 * s * num(cfg.gap, 1);
    const ready = items.filter((it) => it.img && it.img.naturalWidth);
    const regs = ready.map((it) => regionFor(it.img, it.part, it.kind));
    const polaroidish = cfg.layout === 'scrapbook';
    const asp = regs.map((r) => r.w / r.h);
    let boxes = [];
    if (ready.length) {
      const fn = { mosaic, grid, scrapbook, feature }[cfg.layout] || mosaic;
      boxes = fn(asp, area, gap, rnd);
    }

    if (cfg.deco) decorations(ctx, W, H, t, s, T.rng(cfg.seed * 31 + 7), boxes);

    // photos
    const bw = cfg.frame === 'none' ? 0 : 10 * s * num(cfg.border, 1);
    const rad = 14 * s * num(cfg.radius, 0.5);
    const frameCol = cfg.frame === 'accent' ? t.accent : cfg.frame === 'text' ? t.text : t.card;
    boxes.forEach((b, i) => {
      const img = ready[i].img;
      ctx.save();
      ctx.translate(b.x + b.w / 2, b.y + b.h / 2);
      if (b.rot) ctx.rotate(b.rot);
      const pw = b.w, ph = b.h;
      // instant-photo frame: thicker at the bottom
      const fb = polaroidish ? Math.max(bw, 12 * s) : bw;
      const fbot = polaroidish ? fb * 3.2 : bw;
      const fx = -pw / 2 - fb, fy = -ph / 2 - fb, fw = pw + fb * 2, fh = ph + fb + fbot;
      const r = polaroidish ? 4 * s : rad;
      if (cfg.shadow) {
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,.22)';
        ctx.shadowBlur = 22 * s;
        ctx.shadowOffsetY = 7 * s;
        rr(ctx, fx, fy, fw, fh, r + fb);
        ctx.fillStyle = (fb ? (polaroidish ? '#ffffff' : frameCol) : '#000');
        ctx.fill();
        ctx.restore();
      }
      if (fb) { rr(ctx, fx, fy, fw, fh, r + fb * 0.6); ctx.fillStyle = polaroidish ? '#ffffff' : frameCol; ctx.fill(); }
      ctx.save();
      rr(ctx, -pw / 2, -ph / 2, pw, ph, r);
      ctx.clip();
      drawImg(ctx, img, regs[i], -pw / 2, -ph / 2, pw, ph, b.crop);
      ctx.restore();
      ctx.restore();
    });

    // title
    if (hasTitle) {
      const top = cfg.titlePos === 'top';
      let y = top ? margin + 6 * s : H - margin - band + 30 * s;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      if (cfg.title) {
        let size = ts;
        const setF = () => { ctx.font = `400 ${size}px ${T.stack(t.titleFont)}`; };
        setF();
        while (ctx.measureText(cfg.title).width > W - margin * 2 && size > 20 * s) { size -= 2 * s; setF(); }
        const m = ctx.measureText(cfg.title);
        const asc = m.actualBoundingBoxAscent || size * 0.75;
        y += Math.max(asc, size * 0.8);
        ctx.fillStyle = t.text;
        ctx.fillText(cfg.title, W / 2, y);
        y += size * 0.32;
      }
      if (cfg.subtitle) {
        const sz = 30 * s;
        ctx.font = `600 ${sz}px ${T.stack(t.bodyFont)}`;
        if ('letterSpacing' in ctx) ctx.letterSpacing = `${Math.round(sz * 0.2)}px`;
        const sub = cfg.subtitle.toUpperCase();
        const lineY = y + sz * 1.05;
        ctx.fillStyle = T.accentInk(t);
        ctx.fillText(sub, W / 2, lineY);
        const tw = ctx.measureText(sub).width;
        if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
        ctx.fillStyle = t.accent;
        const lw = Math.min(90 * s, (W - tw) / 2 - margin - 20 * s);
        if (lw > 10 * s) {
          ctx.fillRect(W / 2 - tw / 2 - 24 * s - lw, lineY - sz * 0.38, lw, Math.max(2, 2.5 * s));
          ctx.fillRect(W / 2 + tw / 2 + 24 * s, lineY - sz * 0.38, lw, Math.max(2, 2.5 * s));
        }
      }
    }
    return canvas;
  }

  window.Collage = { render, regions, regionFor, wholeRegion, canvasSize, SIZES, LAYOUTS, DEFAULTS };
})();
