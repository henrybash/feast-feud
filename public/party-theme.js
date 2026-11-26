/*
 * Party themes for host galleries and collages: presets, Google Fonts and decorations.
 * Shared by the server (gallery pages) and the admin panel (collage builder).
 */
(function (root) {
  const FONTS = [
    // [family, fallback, Google Fonts axis spec ('' = regular only)]
    ['Playfair Display', 'serif', 'ital,wght@0,400;0,600;1,400'],
    ['Cormorant Garamond', 'serif', 'ital,wght@0,400;0,600;1,400'],
    ['Cinzel', 'serif', 'wght@400;600'],
    ['Abril Fatface', 'serif', ''],
    ['Great Vibes', 'cursive', ''],
    ['Parisienne', 'cursive', ''],
    ['Dancing Script', 'cursive', 'wght@400;600'],
    ['Sacramento', 'cursive', ''],
    ['Pacifico', 'cursive', ''],
    ['Lobster', 'cursive', ''],
    ['DM Sans', 'sans-serif', 'ital,wght@0,400;0,600;1,400'],
    ['Montserrat', 'sans-serif', 'ital,wght@0,400;0,600;1,400'],
    ['Poppins', 'sans-serif', 'ital,wght@0,400;0,600;1,400'],
    ['Quicksand', 'sans-serif', 'wght@400;600'],
    ['Josefin Sans', 'sans-serif', 'ital,wght@0,400;0,600;1,400'],
    ['Fredoka', 'sans-serif', 'wght@400;600'],
  ];
  const DECOS = { hearts: 'Hearts', stars: 'Stars', sparkles: 'Sparkles', confetti: 'Confetti', dots: 'Polka dots', none: 'None' };

  const PRESETS = [
    { name: 'Blush & navy', t: { bg: '#fcf1f4', card: '#ffffff', text: '#1b2a4a', accent: '#eab8c6', soft: '#f6d9e1', titleFont: 'Playfair Display', bodyFont: 'DM Sans', deco: 'hearts' } },
    { name: 'Sweet fifteen', t: { bg: '#fff4f7', card: '#ffffff', text: '#7a2048', accent: '#d4a24c', soft: '#f9d3e1', titleFont: 'Great Vibes', bodyFont: 'Montserrat', deco: 'sparkles' } },
    { name: 'Lilac dream', t: { bg: '#f6f1fb', card: '#ffffff', text: '#4b2e83', accent: '#b79ce0', soft: '#e6dcf5', titleFont: 'Parisienne', bodyFont: 'Quicksand', deco: 'stars' } },
    { name: 'Midnight gold', t: { bg: '#12131c', card: '#1d1f2c', text: '#f3e9d2', accent: '#d4af37', soft: '#2b2a3a', titleFont: 'Cinzel', bodyFont: 'Josefin Sans', deco: 'stars' } },
    { name: 'Mint & peach', t: { bg: '#f3fbf7', card: '#ffffff', text: '#2d5a4c', accent: '#f4a582', soft: '#d4f0e5', titleFont: 'Pacifico', bodyFont: 'Poppins', deco: 'confetti' } },
    { name: 'Black & white', t: { bg: '#f5f5f2', card: '#ffffff', text: '#111111', accent: '#9a9a9a', soft: '#e7e7e2', titleFont: 'Cormorant Garamond', bodyFont: 'Montserrat', deco: 'dots' } },
  ];
  const DEFAULT = PRESETS[0].t;

  const HEX = /^#[0-9a-f]{6}$/i;
  const fontNames = FONTS.map((f) => f[0]);
  function sanitize(t) {
    t = t || {};
    const out = {};
    for (const k of ['bg', 'card', 'text', 'accent', 'soft']) out[k] = HEX.test(t[k] || '') ? t[k].toLowerCase() : DEFAULT[k];
    out.titleFont = fontNames.includes(t.titleFont) ? t.titleFont : DEFAULT.titleFont;
    out.bodyFont = fontNames.includes(t.bodyFont) ? t.bodyFont : DEFAULT.bodyFont;
    out.deco = Object.keys(DECOS).includes(t.deco) ? t.deco : DEFAULT.deco;
    return out;
  }
  const stack = (name) => { const f = FONTS.find((x) => x[0] === name) || FONTS[0]; return `"${f[0]}", ${f[1] === 'cursive' ? 'cursive' : f[1] === 'serif' ? 'Georgia, serif' : 'system-ui, sans-serif'}`; };
  function googleUrl(names) {
    const fams = [...new Set(names)].map((n) => FONTS.find((f) => f[0] === n)).filter(Boolean)
      .map(([n, , spec]) => `family=${n.replace(/ /g, '+')}${spec ? `:${spec}` : ''}`);
    return fams.length ? `https://fonts.googleapis.com/css2?${fams.join('&')}&display=swap` : '';
  }

  // colour helpers
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const hex = (a) => '#' + a.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
  const mix = (a, b, t) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * t)); };
  const lum = (h) => { const [r, g, b] = rgb(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  // accent colour that still reads as text on the background
  function accentInk(t) {
    let c = t.accent;
    for (let i = 0; i < 6 && contrast(c, t.bg) < 2.6; i++) c = mix(c, t.text, 0.25);
    return c;
  }

  // ---- decoration shapes (unit size ~1, centred on 0,0) as SVG paths
  const PATHS = {
    heart: 'M0 .78C-.62.3-1 -.06-1 -.42-1 -.72-.76 -.95-.47 -.95-.29 -.95-.11 -.86 0 -.71.11 -.86.29 -.95.47 -.95.76 -.95 1 -.72 1 -.42 1 -.06.62.3 0 .78Z',
    star: 'M0 -1 .29 -.4.95 -.31.47 .15.59 .81 0 .5-.59 .81-.47 .15-.95 -.31-.29 -.4Z',
    sparkle: 'M0 -1C.08 -.35.35 -.08 1 0 .35.08.08.35 0 1-.08.35-.35.08-1 0-.35-.08-.08-.35 0-1Z',
    dot: 'M1 0A1 1 0 1 1-1 0A1 1 0 1 1 1 0Z',
    confetti: 'M-1 -.35H1V.35H-1Z',
  };
  const decoShape = (deco) => ({ hearts: 'heart', stars: 'star', sparkles: 'sparkle', confetti: 'confetti', dots: 'dot' }[deco] || '');

  // deterministic random
  function rng(seed) { let s = (seed >>> 0) || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 100000) / 100000; }; }

  /** Tile of scattered decorations as an SVG (for page backgrounds). */
  function patternSvg(t, size = 240) {
    const shape = decoShape(t.deco);
    if (!shape) return '';
    const r = rng(7);
    const colours = [t.accent, t.soft === t.bg ? t.accent : mix(t.accent, t.bg, 0.35)];
    let out = '';
    const n = t.deco === 'dots' ? 0 : 9;
    if (t.deco === 'dots') {
      for (const [x, y] of [[30, 30], [150, 30], [90, 120], [210, 120], [30, 210], [150, 210]]) out += `<circle cx="${x}" cy="${y}" r="7" fill="${t.accent}" opacity=".22"/>`;
    }
    for (let i = 0; i < n; i++) {
      const x = 10 + r() * (size - 20), y = 10 + r() * (size - 20), s = 5 + r() * 9, rot = Math.round(r() * 360);
      out += `<path d="${PATHS[shape]}" fill="${colours[i % 2]}" opacity=".28" transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${rot}) scale(${s.toFixed(1)})"/>`;
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${out}</svg>`;
  }

  /** CSS variables + background for a gallery page. */
  function css(theme) {
    const t = sanitize(theme);
    const dark = lum(t.bg) < 0.2;
    const svg = patternSvg(t);
    const bgImg = svg ? `url("data:image/svg+xml,${encodeURIComponent(svg)}")` : 'none';
    return `:root {
  --navy: ${t.text}; --pink: ${t.soft}; --pink-deep: ${t.accent}; --blush: ${t.bg}; --surface: ${t.card};
  --accent-ink: ${accentInk(t)}; --deco: ${bgImg};
  --serif: ${stack(t.titleFont)}; --sans: ${stack(t.bodyFont)};
  --shadow: 0 18px 50px ${dark ? 'rgba(0,0,0,.45)' : 'rgba(0,0,0,.10)'};
  color-scheme: ${dark ? 'dark' : 'light'};
}\n`;
  }

  const api = { FONTS, DECOS, PRESETS, DEFAULT, PATHS, sanitize, stack, googleUrl, mix, lum, contrast, accentInk, decoShape, rng, patternSvg, css };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PartyTheme = api;
})(typeof window !== 'undefined' ? window : globalThis);
