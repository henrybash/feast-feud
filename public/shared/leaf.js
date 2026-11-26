// Shared autumn artwork: one maple leaf outline (100 x 100 box) used by the screens (SVG)
// and the 300 DPI prints (canvas Path2D), plus a gentle falling-leaves background.
(function () {
  const R = [[50, 1], [57.5, 17], [66, 12], [62, 35], [75, 25], [78, 31], [97, 27], [88, 43], [94, 48], [70, 59], [80, 71], [59, 67], [52.5, 75]];
  const right = R.map(([x, y]) => `${x} ${y}`);
  const left = R.slice(1).reverse().map(([x, y]) => `${100 - x} ${y}`);
  const MAPLE = `M${right.join(' L')} L53.5 99 L46.5 99 L47.5 75 L${left.join(' L')} Z`;
  const VEINS = 'M50 92 L50 14 M50 70 L76 38 M50 70 L24 38 M50 74 L70 66 M50 74 L30 66';

  const COLORS = ['#c8551b', '#d9a23a', '#8c1c2f', '#b4530f', '#e0b45a'];

  function svg(color, size, rot) {
    return `<svg class="leaf" viewBox="0 0 100 100" width="${size}" height="${size}" style="transform:rotate(${rot || 0}deg)" aria-hidden="true">` +
      `<path d="${MAPLE}" fill="${color}" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>` +
      `<path d="${VEINS}" stroke="rgba(255,250,240,.45)" stroke-width="2.2" fill="none" stroke-linecap="round"/></svg>`;
  }

  /** Draw a maple leaf on a canvas, centred at (cx, cy), `size` px tall. */
  function draw(ctx, cx, cy, size, color, rotDeg) {
    const p = new Path2D(MAPLE);
    const v = new Path2D(VEINS);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(((rotDeg || 0) * Math.PI) / 180);
    const k = size / 100;
    ctx.scale(k, k);
    ctx.translate(-50, -52);
    ctx.fillStyle = color; ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.lineJoin = 'round';
    ctx.fill(p); ctx.stroke(p);
    ctx.strokeStyle = 'rgba(255,250,240,.5)'; ctx.lineWidth = 2.4; ctx.lineCap = 'round';
    ctx.stroke(v);
    ctx.restore();
  }

  /** Slow falling leaves behind the page content. */
  function fall(container, count) {
    if (!container || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
    const n = count || 14;
    let html = '';
    for (let i = 0; i < n; i++) {
      const size = 18 + Math.random() * 30;
      const dur = 14 + Math.random() * 16;
      const delay = -Math.random() * dur;
      const left = Math.random() * 100;
      const sway = 30 + Math.random() * 70;
      html += `<span class="faller" style="left:${left}%;--dur:${dur}s;--delay:${delay}s;--sway:${sway}px;--spin:${Math.random() < 0.5 ? -1 : 1}">` +
        svg(COLORS[i % COLORS.length], size, Math.random() * 360) + '</span>';
    }
    container.innerHTML = html;
  }

  window.Autumn = { MAPLE, VEINS, COLORS, svg, draw, fall };
})();
