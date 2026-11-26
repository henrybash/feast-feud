// Virtual backgrounds for the booth: find the people with MediaPipe (runs in the browser,
// models served from this server, no internet needed) and put a Thanksgiving scene behind them.
//
//   BoothBG.init()                         load the models (call once, early)
//   BoothBG.startPreview(video, canvas, o) live preview in the viewfinder; o = { mirror: () => bool, scene: () => id }
//   BoothBG.stopPreview()
//   await BoothBG.compose(frame, sceneId)  full-quality cut-out of a captured frame -> { canvas }
//
// Two models, because each fails differently:
//   - the multi-class model draws clean outlines and hair, but can leave torsos and arms "grey"
//     (half see-through), especially people partly behind someone;
//   - the selfie model gives solid bodies but also grabs chairs and furniture.
// So: detailed outline + solid body from the selfie model only near people the detailed model
// found, holes inside people filled, the inside of each person forced fully solid, and only a thin
// edge band left soft (refined against the photo with a guided filter for hair).
import { FilesetResolver, ImageSegmenter } from '/vendor/mediapipe/vision_bundle.mjs';

const MODELS = '/booth/bg/models/';
const DETAILED = 'selfie_multiclass_256x256.tflite';
const SOLID = 'selfie_segmenter.tflite';
let fileset = null;
const seg = { liveD: null, liveS: null, stillD: null, stillS: null };
const status = { ready: false, error: '', live: '', still: '' };

function mk(w, h) { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; }

async function create(model, mode) {
  fileset = fileset || await FilesetResolver.forVisionTasks('/vendor/mediapipe/wasm');
  const opts = (delegate) => ({
    baseOptions: { modelAssetPath: MODELS + model, delegate },
    runningMode: mode, outputCategoryMask: false, outputConfidenceMasks: true,
  });
  try {
    return { s: await ImageSegmenter.createFromOptions(fileset, opts('GPU')), delegate: 'GPU' };
  } catch (e) {
    console.warn('[bg] GPU not available, using CPU:', e && e.message);
    return { s: await ImageSegmenter.createFromOptions(fileset, opts('CPU')), delegate: 'CPU' };
  }
}

let initing = null;
function init() {
  if (initing) return initing;
  initing = (async () => {
    try {
      const [ld, ls, sd, ss] = await Promise.all([create(DETAILED, 'VIDEO'), create(SOLID, 'VIDEO'), create(DETAILED, 'IMAGE'), create(SOLID, 'IMAGE')]);
      Object.assign(seg, { liveD: ld.s, liveS: ls.s, stillD: sd.s, stillS: ss.s });
      status.live = `${ld.delegate}, both models`;
      status.still = sd.delegate;
      status.ready = true;
    } catch (e) {
      status.error = (e && e.message) || String(e);
      console.error('[bg] could not start background removal', e);
    }
    return status;
  })();
  return initing;
}

// Person probability (0..1) from a segmenter result. Multi-class: 1 - background.
function personMask(result) {
  const masks = result.confidenceMasks || [];
  if (!masks.length) return null;
  const m = masks[0];
  const w = m.width, h = m.height;
  const src = m.getAsFloat32Array();
  const out = new Float32Array(w * h);
  if (masks.length > 1) for (let i = 0; i < out.length; i++) out[i] = 1 - src[i];   // [0] = background
  else out.set(src);                                                                  // selfie: [0] = person
  masks.forEach((x) => x.close && x.close());
  return { w, h, data: out };
}

const smooth = (lo, hi, v) => { const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo))); return t * t * (3 - 2 * t); };

// Bilinear sample of a float mask (mw x mh) at normalised (u, v).
function sampleMask(m, mw, mh, u, v) {
  const x = Math.min(mw - 1, Math.max(0, u * mw - 0.5)), y = Math.min(mh - 1, Math.max(0, v * mh - 0.5));
  const x0 = x | 0, y0 = y | 0, x1 = Math.min(mw - 1, x0 + 1), y1 = Math.min(mh - 1, y0 + 1), fx = x - x0, fy = y - y0;
  const a = m[y0 * mw + x0], b = m[y0 * mw + x1], c = m[y1 * mw + x0], d = m[y1 * mw + x1];
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}
function resample(m, tw, th) {
  const out = new Float32Array(tw * th);
  for (let y = 0, i = 0; y < th; y++) for (let x = 0; x < tw; x++, i++) out[i] = sampleMask(m.data, m.w, m.h, (x + 0.5) / tw, (y + 0.5) / th);
  return out;
}

// Mean over a (2r+1)^2 box, edges clamped (integral image).
function boxBlur(src, w, h, r) {
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) { row += src[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row; }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      out[y * w + x] = (I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
    }
  }
  return out;
}

// Detailed outline + solid body (only close to people the detailed model found).
function fuse(d, s, w, h) {
  const B = new Float32Array(w * h);
  for (let i = 0; i < B.length; i++) B[i] = d[i] > 0.5 ? 1 : 0;
  const near = boxBlur(B, w, h, Math.max(2, Math.round(Math.max(w, h) * 0.018)));
  const out = new Float32Array(w * h);
  // the solid model only counts where the detailed one already sees some person (d > 0.15)
  // or right next to it, so it fills grey torsos/arms but doesn't grab chairs further out
  for (let i = 0; i < out.length; i++) out[i] = Math.max(d[i], s[i] * smooth(0.15, 0.45, near[i]) * smooth(0.04, 0.2, d[i] + near[i] * 0.2));
  return out;
}

// Fill holes inside people: low pixels that can't be reached from the picture's edge.
// Only fills smaller holes (a real gap between two people stays open).
function fillHoles(p, w, h, maxFrac = 0.05) {
  const n = w * h, seen = new Uint8Array(n), q = new Int32Array(n);
  let head = 0, tail = 0;
  const push = (i) => { if (!seen[i] && p[i] < 0.5) { seen[i] = 1; q[tail++] = i; } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (head < tail) {
    const i = q[head++], x = i % w;
    if (x > 0) push(i - 1); if (x < w - 1) push(i + 1); if (i >= w) push(i - w); if (i < n - w) push(i + w);
  }
  const max = n * maxFrac;
  for (let s = 0; s < n; s++) {
    if (seen[s] || p[s] >= 0.5) continue;
    head = 0; tail = 0; seen[s] = 1; q[tail++] = s;           // one hole
    while (head < tail) {
      const i = q[head++], x = i % w;
      const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i < n - w ? i + w : -1];
      for (const j of nb) if (j >= 0 && !seen[j] && p[j] < 0.5) { seen[j] = 1; q[tail++] = j; }
    }
    if (tail <= max) for (let k = 0; k < tail; k++) p[q[k]] = Math.max(p[q[k]], 0.95);
  }
  return p;
}

// ---------------------------------------------------------------- live preview
const live = { on: false, raf: 0, prev: null, maskC: null, fg: null, video: null, canvas: null, o: null, lastTs: 0, fps: 0, frames: 0, t0: 0, slow: 0, slowFrames: 0, lightOnly: false };

function startPreview(video, canvas, o) {
  stopPreview();
  Object.assign(live, { on: true, video, canvas, o, prev: null, maskC: null, fg: mk(2, 2), frames: 0, t0: performance.now() });
  const tick = () => {
    if (!live.on) return;
    live.raf = requestAnimationFrame(tick);
    try { liveFrame(); } catch (e) { console.warn('[bg] preview', e); }
  };
  live.raf = requestAnimationFrame(tick);
}
function stopPreview() { live.on = false; cancelAnimationFrame(live.raf); }

function liveFrame() {
  const { video, canvas, o } = live;
  if (!seg.liveS || !video.videoWidth || video.readyState < 2) return;
  const r = canvas.getBoundingClientRect();
  const dpr = Math.min(1.5, window.devicePixelRatio || 1);
  const W = Math.min(1280, Math.round(r.width * dpr)), H = Math.round(W * (r.height / Math.max(1, r.width)));
  if (!W || !H) return;
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }

  const vw = video.videoWidth, vh = video.videoHeight;
  const mw = 192, mh = Math.max(1, Math.round(192 * vh / vw));      // work on a small mask
  let ts = performance.now();
  if (ts <= live.lastTs) ts = live.lastTs + 1;
  live.lastTs = ts;
  const t0 = performance.now();
  let d = null, s = null;
  if (!live.lightOnly) seg.liveD.segmentForVideo(video, ts, (res) => { const m = personMask(res); if (m) d = resample(m, mw, mh); });
  seg.liveS.segmentForVideo(video, ts, (res) => { const m = personMask(res); if (m) s = resample(m, mw, mh); });
  if (!s) return;
  const p = fillHoles(d ? fuse(d, s, mw, mh) : s, mw, mh);
  // smooth over time (less flicker), then a soft contrast curve
  if (!live.prev || live.prev.length !== p.length) live.prev = p.slice();
  const pv = live.prev;
  for (let i = 0; i < pv.length; i++) pv[i] = pv[i] * 0.4 + p[i] * 0.6;
  if (!live.maskC || live.maskC.width !== mw || live.maskC.height !== mh) live.maskC = mk(mw, mh);
  const mc = live.maskC.getContext('2d');
  const img = mc.createImageData(mw, mh);
  for (let i = 0; i < pv.length; i++) img.data[i * 4 + 3] = smooth(0.35, 0.75, pv[i]) * 255;
  mc.putImageData(img, 0, 0);

  // slow computer? keep only the light model for the preview (photos still use both)
  // (the first ~3 seconds are always slow while the GPU warms up, so they don't count)
  const took = performance.now() - t0;
  live.count = (live.count || 0) + 1;
  if (live.count > 90) {
    live.slow = live.slow ? live.slow * 0.95 + took * 0.05 : took;
    if (!live.lightOnly && live.slow > 40 && ++live.slowFrames > 60) { live.lightOnly = true; status.live += ' → light only (slow computer)'; }
  }

  // the part of the camera image the viewfinder shows (object-fit: cover)
  const aspect = W / H;
  let cw = vw, ch = vh;
  if (vw / vh > aspect) cw = vh * aspect; else ch = vw / aspect;
  const cx = (vw - cw) / 2, cy = (vh - ch) / 2;

  const fg = live.fg;
  if (fg.width !== W || fg.height !== H) { fg.width = W; fg.height = H; }
  const f = fg.getContext('2d');
  f.globalCompositeOperation = 'source-over';
  f.clearRect(0, 0, W, H);
  f.save();
  if (o.mirror()) { f.translate(W, 0); f.scale(-1, 1); }
  f.drawImage(video, cx, cy, cw, ch, 0, 0, W, H);
  f.globalCompositeOperation = 'destination-in';
  f.filter = `blur(${Math.max(1, W / 700).toFixed(1)}px)`;
  f.drawImage(live.maskC, cx / vw * mw, cy / vh * mh, cw / vw * mw, ch / vh * mh, 0, 0, W, H);
  f.filter = 'none';
  f.restore();

  const ctx = canvas.getContext('2d');
  const bg = sceneCache.get(`${o.scene()}|${W}x${H}`);
  if (bg) ctx.drawImage(bg, 0, 0);
  else { ctx.fillStyle = '#3b2314'; ctx.fillRect(0, 0, W, H); loadScene(o.scene(), W, H); }
  ctx.drawImage(fg, 0, 0);

  live.frames++;
  const now = performance.now();
  if (now - live.t0 > 2000) { live.fps = Math.round(live.frames * 1000 / (now - live.t0)); live.frames = 0; live.t0 = now; }
}

const sceneCache = new Map();
const sceneLoading = new Set();
function loadScene(id, w, h) {
  const key = `${id}|${w}x${h}`;
  if (sceneLoading.has(key)) return;
  sceneLoading.add(key);
  window.Scenes.render(id, w, h).then((c) => { sceneCache.set(key, c); }).catch((e) => console.warn('[bg] scene', e)).finally(() => sceneLoading.delete(key));
}

// ---------------------------------------------------------------- full-quality cut-out
// Fast guided filter (He et al.): the soft edge follows the real photo (hair, shoulders).
function guided(I, p, w, h, r, eps) {
  const n = w * h;
  const Ip = new Float32Array(n), II = new Float32Array(n);
  for (let i = 0; i < n; i++) { Ip[i] = I[i] * p[i]; II[i] = I[i] * I[i]; }
  const mI = boxBlur(I, w, h, r), mp = boxBlur(p, w, h, r), mIp = boxBlur(Ip, w, h, r), mII = boxBlur(II, w, h, r);
  const a = new Float32Array(n), b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const cov = mIp[i] - mI[i] * mp[i], v = mII[i] - mI[i] * mI[i];
    a[i] = cov / (v + eps); b[i] = mp[i] - a[i] * mI[i];
  }
  const ma = boxBlur(a, w, h, r), mb = boxBlur(b, w, h, r);
  const q = new Float32Array(n);
  for (let i = 0; i < n; i++) q[i] = ma[i] * I[i] + mb[i];
  return q;
}

/** Cut the people out of `frame` (canvas) and put them on `sceneId`. Returns { canvas, alpha } */
async function compose(frame, sceneId) {
  await init();
  if (!seg.stillD) throw new Error(status.error || 'Background removal is not available');
  const W = frame.width, H = frame.height;

  // 1) both models
  const md = personMask(seg.stillD.segment(frame));
  const ms = personMask(seg.stillS.segment(frame));

  // 2) work at up to 720 px: fuse, fill holes, refine the edge against the photo
  const S = Math.min(1, 720 / Math.max(W, H));
  const ww = Math.round(W * S), wh = Math.round(H * S);
  const small = mk(ww, wh), sx = small.getContext('2d', { willReadFrequently: true });
  sx.drawImage(frame, 0, 0, ww, wh);
  const px = sx.getImageData(0, 0, ww, wh).data;
  const I = new Float32Array(ww * wh);
  for (let i = 0; i < I.length; i++) I[i] = (0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]) / 255;
  const P = fillHoles(fuse(resample(md, ww, wh), resample(ms, ww, wh), ww, wh), ww, wh);
  const r = Math.max(2, Math.round(Math.max(ww, wh) / 110));
  const q = guided(I, P, ww, wh, r, 6e-4);

  // 3) inside a person = fully solid; well outside = background (unless the photo shows hair
  //    there); only a thin band along the outline stays soft
  const B = new Float32Array(ww * wh);
  for (let i = 0; i < B.length; i++) B[i] = P[i] > 0.5 ? 1 : 0;
  const band = boxBlur(B, ww, wh, Math.max(2, Math.round(r * 0.9)));
  const A = new Float32Array(ww * wh);
  for (let i = 0; i < A.length; i++) {
    const e = band[i];
    const soft = smooth(0.22, 0.85, Math.min(1, Math.max(0, q[i] * 0.8 + P[i] * 0.2)));
    A[i] = e > 0.985 ? 1 : e < 0.015 ? smooth(0.6, 0.9, q[i]) * 0.9 : soft;
  }

  // colour decontamination: near the edge, use the person's own nearby colour so the old
  // background doesn't glow through
  const Wt = new Float32Array(ww * wh), Rw = new Float32Array(ww * wh), Gw = new Float32Array(ww * wh), Bw = new Float32Array(ww * wh);
  for (let i = 0; i < Wt.length; i++) {
    const wgt = A[i] > 0.9 ? 1 : 0;
    Wt[i] = wgt; Rw[i] = px[i * 4] * wgt; Gw[i] = px[i * 4 + 1] * wgt; Bw[i] = px[i * 4 + 2] * wgt;
  }
  const r2 = Math.max(3, Math.round(r * 1.5));
  const sW = boxBlur(Wt, ww, wh, r2), sR = boxBlur(Rw, ww, wh, r2), sG = boxBlur(Gw, ww, wh, r2), sB = boxBlur(Bw, ww, wh, r2);
  const CR = new Float32Array(ww * wh), CG = new Float32Array(ww * wh), CB = new Float32Array(ww * wh), CK = new Float32Array(ww * wh);
  for (let i = 0; i < CR.length; i++) {
    const s = sW[i];
    if (s > 0.02) { CR[i] = sR[i] / s; CG[i] = sG[i] / s; CB[i] = sB[i] / s; CK[i] = 1; }
  }

  // 4) composite at full size
  const out = mk(W, H), ox = out.getContext('2d', { willReadFrequently: true });
  const bg = await window.Scenes.render(sceneId, W, H);
  ox.drawImage(bg, 0, 0);
  const bgData = ox.getImageData(0, 0, W, H);
  let fgData;
  const fx = frame.getContext ? frame.getContext('2d', { willReadFrequently: true }) : null;
  if (fx) fgData = fx.getImageData(0, 0, W, H);
  else { const t = mk(W, H); t.getContext('2d').drawImage(frame, 0, 0); fgData = t.getContext('2d').getImageData(0, 0, W, H); }

  // blurred scene for light-wrap, and its average colour for gentle colour matching
  const bs = mk(Math.round(W / 8), Math.round(H / 8)), bx = bs.getContext('2d', { willReadFrequently: true });
  bx.filter = 'blur(3px)'; bx.drawImage(bg, 0, 0, bs.width, bs.height);
  const bb = bx.getImageData(0, 0, bs.width, bs.height).data;
  let ar = 0, ag = 0, ab = 0;
  for (let i = 0; i < bb.length; i += 4) { ar += bb[i]; ag += bb[i + 1]; ab += bb[i + 2]; }
  const n = bb.length / 4; ar /= n; ag /= n; ab /= n;
  const lum = (ar + ag + ab) / 3 || 1;
  const tint = [ar / lum, ag / lum, ab / lum].map((t) => 1 + (Math.min(1.3, Math.max(0.75, t)) - 1) * 0.1);

  const F = fgData.data, Bk = bgData.data;
  const bw = bs.width, bh = bs.height;
  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / H;
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W;
      const a = sampleMask(A, ww, wh, u, v);
      if (a <= 0.002) continue;
      const i = (y * W + x) * 4;
      let r0 = F[i], g0 = F[i + 1], b0 = F[i + 2];
      if (a < 0.97 && sampleMask(CK, ww, wh, u, v) > 0.5) {
        const t = Math.min(1, (1 - a) * 1.15) * 0.9;
        r0 = r0 * (1 - t) + sampleMask(CR, ww, wh, u, v) * t;
        g0 = g0 * (1 - t) + sampleMask(CG, ww, wh, u, v) * t;
        b0 = b0 * (1 - t) + sampleMask(CB, ww, wh, u, v) * t;
      }
      let r1 = r0 * tint[0], g1 = g0 * tint[1], b1 = b0 * tint[2];
      const edge = a * (1 - a) * 4;
      if (edge > 0.01) {
        const j = (Math.min(bh - 1, (v * bh) | 0) * bw + Math.min(bw - 1, (u * bw) | 0)) * 4;
        const k = edge * 0.3;
        r1 = r1 * (1 - k) + bb[j] * k; g1 = g1 * (1 - k) + bb[j + 1] * k; b1 = b1 * (1 - k) + bb[j + 2] * k;
      }
      Bk[i] = Bk[i] * (1 - a) + r1 * a;
      Bk[i + 1] = Bk[i + 1] * (1 - a) + g1 * a;
      Bk[i + 2] = Bk[i + 2] * (1 - a) + b1 * a;
    }
  }
  ox.putImageData(bgData, 0, 0);
  return { canvas: out, alpha: { data: A, w: ww, h: wh } };
}

window.BoothBG = {
  init, startPreview, stopPreview, compose, status,
  get fps() { return live.fps; },
  preloadScene: (id, w, h) => loadScene(id, Math.round(w), Math.round(h)),
};
window.dispatchEvent(new Event('boothbg-ready'));
