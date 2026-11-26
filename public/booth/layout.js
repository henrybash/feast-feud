/*
 * Print layouts at 300 DPI (adapted from the original booth).
 *
 *  Strip sheet  : 4in x 6in portrait (1200 x 1800 px) = two identical 2x6 strips.
 *                 Coloured edge round the paper and a coloured band down the middle (cut
 *                 through its centre -> each strip keeps an edge of the same width).
 *                 Photos sit on warm cream; a Thanksgiving footer goes under them.
 *  Single sheet : 6in x 4in landscape (1800 x 1200 px), same mat + edge + footer.
 *
 *  Footer (from booth settings):
 *    footerTitle  e.g. "Family Reunion"        footerSub  e.g. "Thanksgiving 2026"
 *    footerStyle  'script' | 'classic' | 'caps'
 *    frameColor   'brown' | 'cranberry' | 'pumpkin' | 'gold'
 *    leaves       maple leaves either side of the title
 */
(function () {
  const FRAMES = { brown: '#3b2314', cranberry: '#7d1d2c', pumpkin: '#c0501a', gold: '#c48f2c' };
  const CREAM = '#fdf6ea';
  const INK = '#3b2314';
  const PUMPKIN = '#c0501a';
  const CRANBERRY = '#8c1c2f';
  const GOLD = '#d39a32';
  const SERIF = '"Fraunces", Georgia, serif';
  const SANS = '"Outfit", system-ui, sans-serif';

  const EDGE = 30;       // long sides + the centre cut band
  // Borderless printers trim more off the 6in direction, so the ends get a thicker band.
  const EDGE_END = 66;

  const STRIP = { W: 1200, H: 1800, side: 36, top: 34, gap: 22, photoAspect: 4 / 3 };
  const SINGLE = { W: 1800, H: 1200, top: 50, footer: 150, photoAspect: 16 / 10 };

  function fontsReady() {
    if (!document.fonts) return Promise.resolve();
    return Promise.all([
      document.fonts.load(`italic 400 60px ${SERIF}`),
      document.fonts.load(`600 60px ${SERIF}`),
      document.fonts.load(`600 30px ${SANS}`),
      document.fonts.load(`700 30px ${SANS}`),
    ]).catch(() => {});
  }

  function cover(ctx, src, x, y, w, h) {
    const sw = src.videoWidth || src.naturalWidth || src.width;
    const sh = src.videoHeight || src.naturalHeight || src.height;
    const target = w / h;
    let cw = sw, ch = sh;
    if (sw / sh > target) cw = sh * target; else ch = sw / target;
    ctx.drawImage(src, (sw - cw) / 2, (sh - ch) / 2, cw, ch, x, y, w, h);
  }

  function grabFrame(video, aspect, mirror) {
    const sw = video.videoWidth, sh = video.videoHeight;
    let cw = sw, ch = sh;
    if (sw / sh > aspect) cw = Math.round(sh * aspect); else ch = Math.round(sw / aspect);
    const c = document.createElement('canvas');
    c.width = cw; c.height = ch;
    const ctx = c.getContext('2d');
    if (mirror) { ctx.translate(cw, 0); ctx.scale(-1, 1); }
    ctx.drawImage(video, (sw - cw) / 2, (sh - ch) / 2, cw, ch, 0, 0, cw, ch);
    return c;
  }

  // A small cluster of three maple leaves (gold behind, pumpkin + cranberry in front).
  function leafCluster(ctx, cx, cy, s, flip) {
    const d = flip ? -1 : 1;
    window.Autumn.draw(ctx, cx - d * s * 0.32, cy - s * 0.12, s * 0.78, GOLD, d * -38);
    window.Autumn.draw(ctx, cx + d * s * 0.28, cy - s * 0.08, s * 0.72, CRANBERRY, d * 34);
    window.Autumn.draw(ctx, cx, cy + s * 0.08, s * 0.9, PUMPKIN, d * -6);
  }

  /*
   * Footer centred on (cx, mid). f = sizes: { title, sub, gap, leaf, maxW }
   */
  function drawFooter(ctx, cx, mid, opts, f) {
    const title = String(opts.footerTitle || '').trim();
    const sub = String(opts.footerSub || '').trim();
    const style = ['script', 'classic', 'caps'].includes(opts.footerStyle) ? opts.footerStyle : 'script';
    const leaves = opts.leaves !== false;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';

    if (!title && !sub) {
      if (leaves) leafCluster(ctx, cx, mid, f.leaf * 1.2, false);
      ctx.restore();
      return;
    }

    const maxW = f.maxW - (leaves ? 2 * (f.leaf + f.gap) : 0);
    const fit = (text, font, size, spacing) => {
      let s = size;
      const set = () => { ctx.font = font(s); if ('letterSpacing' in ctx) ctx.letterSpacing = spacing ? `${Math.round(s * spacing)}px` : '0px'; };
      set();
      while (ctx.measureText(text).width > maxW && s > 14) { s -= 2; set(); }
      return s;
    };

    const titleFont = style === 'script' ? (s) => `italic 400 ${s}px ${SERIF}`
      : style === 'classic' ? (s) => `600 ${s}px ${SERIF}` : (s) => `700 ${s}px ${SANS}`;
    const titleText = style === 'caps' ? title.toUpperCase() : title;
    const titleSpacing = style === 'caps' ? 0.12 : 0;
    const titleSize = style === 'caps' ? f.title * 0.68 : f.title;
    const subText = sub.toUpperCase();

    // measure both lines, then centre the block on `mid`
    let ts = 0, ss = 0, tw = 0, sw = 0;
    if (title) { ts = fit(titleText, titleFont, titleSize, titleSpacing); tw = ctx.measureText(titleText).width; }
    if (sub) { ss = fit(subText, (s) => `600 ${s}px ${SANS}`, f.sub, 0.26); sw = ctx.measureText(subText).width; }
    const tAsc = ts * 0.72, sAsc = ss * 0.72;
    const between = title && sub ? f.gap * 0.55 : 0;
    const block = (title ? tAsc + ts * 0.16 : 0) + between + (sub ? sAsc : 0);
    let y = mid - block / 2;

    if (title) {
      ctx.font = titleFont(ts);
      if ('letterSpacing' in ctx) ctx.letterSpacing = titleSpacing ? `${Math.round(ts * titleSpacing)}px` : '0px';
      ctx.fillStyle = INK;
      y += tAsc;
      ctx.fillText(titleText, cx, y);
      y += ts * 0.16 + between;
    }
    if (sub) {
      ctx.font = `600 ${ss}px ${SANS}`;
      if ('letterSpacing' in ctx) ctx.letterSpacing = `${Math.round(ss * 0.26)}px`;
      ctx.fillStyle = PUMPKIN;
      y += sAsc;
      // letterSpacing adds a trailing space; nudge so the visible text is centred
      ctx.fillText(subText, cx + Math.round(ss * 0.13), y);
    }
    if (leaves) {
      const half = Math.max(tw, sw) / 2;
      leafCluster(ctx, cx - half - f.gap - f.leaf / 2, mid, f.leaf, false);
      leafCluster(ctx, cx + half + f.gap + f.leaf / 2, mid, f.leaf, true);
    }
    ctx.restore();
  }

  function stripPhotoRect(i, offsetX) {
    const innerW = STRIP.W / 2 - EDGE * 2;
    const w = innerW - STRIP.side * 2;
    const h = Math.round(w / STRIP.photoAspect);
    return { x: offsetX + STRIP.side, y: EDGE_END + STRIP.top + i * (h + STRIP.gap), w, h };
  }

  function photoShadow(ctx, r) {
    ctx.save();
    ctx.fillStyle = 'rgba(59,35,20,.12)';
    ctx.fillRect(r.x - 3, r.y - 3, r.w + 6, r.h + 6);
    ctx.restore();
  }

  async function renderStrip(frames, opts = {}) {
    await fontsReady();
    const c = document.createElement('canvas');
    c.width = STRIP.W; c.height = STRIP.H;
    const ctx = c.getContext('2d');
    ctx.fillStyle = FRAMES[opts.frameColor] || FRAMES.brown;
    ctx.fillRect(0, 0, STRIP.W, STRIP.H);
    const panelW = STRIP.W / 2 - EDGE * 2;
    const offsets = [EDGE, STRIP.W / 2 + EDGE];
    ctx.fillStyle = CREAM;
    offsets.forEach((ox) => ctx.fillRect(ox, EDGE_END, panelW, STRIP.H - EDGE_END * 2));

    for (const ox of offsets) {
      let last;
      frames.forEach((f, i) => { const r = stripPhotoRect(i, ox); photoShadow(ctx, r); cover(ctx, f, r.x, r.y, r.w, r.h); last = r; });
      drawFooter(ctx, ox + panelW / 2, (last.y + last.h + STRIP.H - EDGE_END) / 2 + 2, opts,
        { title: 58, sub: 22, gap: 16, leaf: 46, maxW: panelW - 40 });
    }
    return c;
  }

  async function renderSingle(frame, opts = {}) {
    await fontsReady();
    const c = document.createElement('canvas');
    c.width = SINGLE.W; c.height = SINGLE.H;
    const ctx = c.getContext('2d');
    ctx.fillStyle = FRAMES[opts.frameColor] || FRAMES.brown;
    ctx.fillRect(0, 0, SINGLE.W, SINGLE.H);
    ctx.fillStyle = CREAM;
    ctx.fillRect(EDGE_END, EDGE, SINGLE.W - EDGE_END * 2, SINGLE.H - EDGE * 2);
    const h = SINGLE.H - EDGE * 2 - SINGLE.top - SINGLE.footer;
    const w = Math.round(h * SINGLE.photoAspect);
    const r = { x: Math.round((SINGLE.W - w) / 2), y: EDGE + SINGLE.top, w, h };
    photoShadow(ctx, r);
    cover(ctx, frame, r.x, r.y, r.w, r.h);
    drawFooter(ctx, SINGLE.W / 2, r.y + h + SINGLE.footer / 2 + 2, opts,
      { title: 64, sub: 24, gap: 22, leaf: 54, maxW: 1200 });
    return c;
  }

  window.BoothLayout = { renderStrip, renderSingle, grabFrame, STRIP_ASPECT: STRIP.photoAspect, SINGLE_ASPECT: SINGLE.photoAspect };
})();
