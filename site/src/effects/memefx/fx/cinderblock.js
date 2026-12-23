// The cinder block ("stone sliding" transition, May 2022 on; free to recreate as a technique).
// The current screen turns into the front face of a heavy concrete block, holds, then drags
// round 90 degrees with stick-slip stutters to show the next screen on the side face, lands
// with a thud and a dust puff. One shared timeline drives the motion, the dust and the sound.
// Texture: our own generated concrete (site/public/memefx). Sound: synthesized below.

import { sample, at, clamp, lerp, smooth, easeOut, easeInOut } from '../core.js';
import { noiseSrc, filt, gain, chain, curve, thunk, room } from '../audio.js';

export const id = 'cinderblock';
export const name = 'Cinder block';
export const meme = 'The "stone sliding" transition: the screen turns into a concrete block and grinds round to the next one.';
export const directions = ['left', 'right'];

const ASSET = (f) => `/memefx/${f}`; // site/public/memefx, served from the site root
export const TEX = { face: ASSET('concrete-face.webp'), top: ASSET('concrete-top.webp') };

let faceImg = null;
let ready = null;
// Load both textures (4 s limit). Resolves true, or false if either fails, in which case the
// transition cuts straight to the end state and the next call tries again.
export function preload() {
  if (!ready) {
    const load = (src) => new Promise((res) => {
      const im = new Image(); im.decoding = 'async';
      const t = setTimeout(() => res(null), 4000);
      im.onload = () => { clearTimeout(t); res(im.naturalWidth ? im : null); };
      im.onerror = () => { clearTimeout(t); res(null); };
      im.src = src;
    });
    ready = Promise.all([load(TEX.face), load(TEX.top)]).then(([f, t]) => {
      if (f && t) { faceImg = f; return true; }
      ready = null; return false;
    });
  }
  return ready;
}
// Forget loaded textures (after changing TEX, and in tests).
export function resetTextures() { ready = null; faceImg = null; rimCache.clear(); }

// ---------- the shared timeline ----------
export function plan({ W, H, dir = 'left', r, opts = {} }) {
  const s = dir === 'right' ? 1 : -1;           // sign of the turn angle
  const speed = clamp(opts.speed || 1, 0.4, 3);
  const hold = 420 / speed;
  const turn = r.range(2000, 2250) / speed;
  const settle = 230 / speed;
  const dolly = 320 / speed;
  const turnStart = hold, landAt = hold + turn, settleEnd = landAt + settle, total = settleEnd + dolly;

  // stick-slip stalls (3 to 5), spread across the middle of the turn
  const n = r.int(3, 5);
  const stalls = [];
  for (let i = 0; i < n; i++) {
    const u = 0.13 + 0.72 * (i + 0.5) / n + r.range(-0.045, 0.045);
    const w = r.range(60, 120) / speed;
    stalls.push({ start: turnStart + u * turn, end: turnStart + u * turn + w, kick: r.range(0.9, 1.5) });
  }
  // velocity on a 1 ms grid across the turn: slow heavy start, arrives still moving (so it thuds)
  const N = Math.ceil(turn);
  const v = new Float32Array(N + 1);
  for (let i = 0; i <= N; i++) {
    const t = turnStart + i, u = i / N;
    let m = Math.pow(Math.sin(Math.PI * Math.min(u, 0.999) * 0.9), 1.15) + 0.015;
    for (const st of stalls) {
      const e = 12;
      let w = 0;
      if (t >= st.start - e && t <= st.end + e) w = t < st.start ? 0.5 - 0.5 * Math.cos(Math.PI * (t - st.start + e) / e) : t > st.end ? 0.5 + 0.5 * Math.cos(Math.PI * (t - st.end) / e) : 1;
      m *= 1 - 0.97 * w;
      const j = t - st.end;
      if (j > 0 && j < 90) m += st.kick * Math.sin(Math.PI * j / 90) * Math.pow(Math.sin(Math.PI * Math.min(u, 0.999) * 0.9), 0.6);
    }
    v[i] = m;
  }
  const p = new Float32Array(N + 1);
  let acc = 0, vmax = 0;
  for (let i = 0; i <= N; i++) { acc += v[i]; p[i] = acc; if (v[i] > vmax) vmax = v[i]; }
  for (let i = 0; i <= N; i++) { p[i] /= acc; v[i] /= vmax; }

  // jitter phases
  const ph = [r() * 6.28, r() * 6.28, r() * 6.28, r() * 6.28];
  return { s, W, H, hold, turn, settle, dolly, turnStart, landAt, settleEnd, total, stalls, v, p, ph, seed: r.seed,
    D0: W * 0.3, c: W * 0.05, P: clamp(W * 1.05, 700, 1500), pull1: W * 0.06, pullMax: W * 0.27, tiltMax: -14, lower: H * 0.13 };
}

// geometry at time t (ms): everything else is derived from this
function pose(pl, t) {
  const { s, W, turnStart, landAt, settleEnd, total, turn, p, v } = pl;
  let prog = 0, vel = 0;
  if (t >= landAt) prog = 1;
  else if (t > turnStart) { const i = Math.min(p.length - 1, Math.floor(t - turnStart)); prog = p[i]; vel = v[i]; }
  let theta = s * 90 * prog;
  // landing overshoot (~1 degree, settles in ~200 ms)
  if (t > landAt) { const k = t - landAt; theta += s * 2.1 * Math.sin(2 * Math.PI * k / 190) * Math.exp(-k / 62); }

  const g = smooth(prog);
  const D = lerp(pl.D0, W, g);
  const zp = -(pl.c * (1 - g) + D / 2);
  const xp = 0; // pivot stays put; the box centre slides back onto it as the turn ends

  // dolly: sink in during the hold, further back mid-turn, then push forward to land full size
  let pull;
  if (t < turnStart) pull = pl.pull1 * easeOut(t / (turnStart * 0.8));
  else if (t < landAt) pull = pl.pull1 + (pl.pullMax - pl.pull1) * Math.pow(Math.sin(Math.PI * prog), 0.8);
  else if (t < settleEnd) pull = pl.pull1;
  else pull = pl.pull1 * (1 - easeInOut((t - settleEnd) / (total - settleEnd)));
  const k = clamp(pull / pl.pullMax, 0, 1);                  // 0 at rest, 1 fully pulled back
  const tilt = pl.tiltMax * k;

  // drag sideways a little, grind jitter, and a shake on the thud
  let tx = s * 0.045 * W * Math.sin(Math.PI * prog);
  let ty = pl.lower * k;
  const gr = (t > turnStart && t < landAt) ? (0.35 + 0.65 * vel) : 0;
  const sec = t / 1000;
  tx += gr * 1.4 * (Math.sin(sec * 2 * Math.PI * 23 + pl.ph[0]) * 0.6 + Math.sin(sec * 2 * Math.PI * 41 + pl.ph[1]) * 0.4);
  ty += gr * 1.6 * (Math.sin(sec * 2 * Math.PI * 29 + pl.ph[2]) * 0.6 + Math.sin(sec * 2 * Math.PI * 53 + pl.ph[3]) * 0.4);
  for (const st of pl.stalls) { const k = t - st.end; if (k > 0 && k < 80) ty += 2.2 * Math.sin(Math.PI * k / 80) * Math.exp(-k / 40); }
  if (t > landAt) { const k = t - landAt; ty += 3.2 * Math.sin(2 * Math.PI * k / 46) * Math.exp(-k / 55); }
  return { theta, D, zp, xp, pull, tilt, tx, ty, prog, vel };
}

const f2 = (n) => Math.round(n * 100) / 100;
function camera(pl, q) {
  return `perspective(${f2(pl.P)}px) translate3d(${f2(q.tx + q.xp)}px, ${f2(q.ty)}px, ${f2(q.zp - q.pull)}px) rotateX(${f2(q.tilt)}deg) rotateY(${f2(q.theta)}deg)`;
}

// project a box-local point to rect pixels (for dust)
function project(pl, q, x, y, z) {
  const th = q.theta * Math.PI / 180, ti = q.tilt * Math.PI / 180;
  let X = x * Math.cos(th) + z * Math.sin(th), Z = -x * Math.sin(th) + z * Math.cos(th), Y = y;
  const Y2 = Y * Math.cos(ti) - Z * Math.sin(ti); const Z2 = Y * Math.sin(ti) + Z * Math.cos(ti);
  X += q.tx + q.xp; const Yc = Y2 + q.ty; const Zc = Z2 + q.zp - q.pull;
  const k = pl.P / (pl.P - Zc);
  return [pl.W / 2 + X * k, pl.H / 2 + Yc * k];
}

// Lambert light from above, on the side the new face comes from
function lights(pl, q) {
  const th = q.theta * Math.PI / 180, ti = q.tilt * Math.PI / 180;
  const L = [-pl.s * 0.45, -0.55, 0.7];
  const amb = 0.18;
  const b = (n) => amb + (1 - amb) * Math.max(0, n[0] * L[0] + n[1] * L[1] + n[2] * L[2]);
  const rest = b([0, 0, 1]);
  const front = b([Math.sin(th), 0, Math.cos(th)]);
  const side = b([-pl.s * Math.cos(th), 0, pl.s * Math.sin(th)]);
  const top = b([0, -Math.cos(ti), -Math.sin(ti)]);
  const sh = (x) => f2(clamp(1 - x / rest, 0, 0.78));
  return { front: sh(front), side: sh(side), top: clamp(sh(top) - 0.05, 0, 0.88) };
}

// ---------- the chipped concrete rim (drawn once per size, copied per face) ----------
const rimCache = new Map();
function rimCanvas(W, H, r) {
  const scale = Math.min(1.5, (window.devicePixelRatio || 1), 1100 / Math.max(W, H) * 1.5);
  const cw = Math.round(W * scale), ch = Math.round(H * scale);
  const key = cw + 'x' + ch;
  let src = rimCache.get(key);
  if (!src) {
    src = document.createElement('canvas'); src.width = cw; src.height = ch;
    const g = src.getContext('2d');
    const band = Math.max(5, Math.min(cw, ch) * 0.024);
    // jagged inner edge, with a few deeper chips
    const pts = [];
    const chips = [];
    for (let i = 0; i < 7; i++) chips.push({ u: r(), side: r.int(0, 3), w: r.range(0.02, 0.06), d: r.range(1.6, 3.4) });
    const edge = (side, u) => {
      let extra = 0;
      for (const c of chips) if (c.side === side) { const k = Math.abs(u - c.u) / c.w; if (k < 1) extra = Math.max(extra, (1 - k * k) * c.d); }
      return band * (1 + (r() - 0.5) * 0.7 + extra);
    };
    const steps = 90;
    for (let i = 0; i < steps; i++) { const u = i / steps; pts.push([u * cw, edge(0, u)]); }
    for (let i = 0; i < steps; i++) { const u = i / steps; pts.push([cw - edge(1, u), u * ch]); }
    for (let i = 0; i < steps; i++) { const u = i / steps; pts.push([cw - u * cw, ch - edge(2, u)]); }
    for (let i = 0; i < steps; i++) { const u = i / steps; pts.push([edge(3, u), ch - u * ch]); }
    const path = new Path2D();
    path.rect(0, 0, cw, ch);
    path.moveTo(pts[0][0], pts[0][1]);
    for (let i = pts.length - 1; i >= 0; i--) path.lineTo(pts[i][0], pts[i][1]);
    path.closePath();
    // the concrete texture: faint over the picture (it reads as printed on the block), solid on the rim
    let pat = '#8d8c88';
    if (faceImg && faceImg.naturalWidth) {
      pat = g.createPattern(faceImg, 'repeat');
      const k = Math.max(cw, ch) * 0.6 / faceImg.naturalWidth;
      if (pat.setTransform) pat.setTransform(new DOMMatrix().scale(k));
    }
    g.save(); g.fillStyle = pat; g.globalAlpha = 0.36; g.fillRect(0, 0, cw, ch); g.restore();
    g.save(); g.globalCompositeOperation = 'destination-out'; g.fill(path, 'evenodd'); g.restore();
    g.save(); g.fillStyle = pat; g.fill(path, 'evenodd'); g.restore();
    // inner edge: a dark lip so the face reads as set into the concrete
    g.save();
    const inner = new Path2D(); inner.moveTo(pts[0][0], pts[0][1]); for (const q of pts) inner.lineTo(q[0], q[1]); inner.closePath();
    g.strokeStyle = 'rgba(20,20,18,0.55)'; g.lineWidth = Math.max(1.5, scale * 1.4); g.stroke(inner);
    g.strokeStyle = 'rgba(255,255,250,0.18)'; g.lineWidth = Math.max(1, scale * 0.8); g.translate(-scale, -scale); g.stroke(inner);
    g.restore();
    // outer bevel: lit top/left, shadowed bottom/right
    const bw = Math.max(2, band * 0.35);
    let gr = g.createLinearGradient(0, 0, 0, bw); gr.addColorStop(0, 'rgba(255,255,250,0.35)'); gr.addColorStop(1, 'rgba(255,255,250,0)');
    g.fillStyle = gr; g.fillRect(0, 0, cw, bw);
    gr = g.createLinearGradient(0, 0, bw, 0); gr.addColorStop(0, 'rgba(255,255,250,0.25)'); gr.addColorStop(1, 'rgba(255,255,250,0)');
    g.fillStyle = gr; g.fillRect(0, 0, bw, ch);
    gr = g.createLinearGradient(0, ch, 0, ch - bw); gr.addColorStop(0, 'rgba(0,0,0,0.45)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, ch - bw, cw, bw);
    gr = g.createLinearGradient(cw, 0, cw - bw, 0); gr.addColorStop(0, 'rgba(0,0,0,0.35)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(cw - bw, 0, bw, ch);
    // chipped corners: knock a few bites out of the very edge (dark broken aggregate)
    g.fillStyle = 'rgba(40,40,38,0.85)';
    for (let i = 0; i < 6; i++) {
      const cx = r() < 0.5 ? r.range(0, cw * 0.08) : r.range(cw * 0.92, cw);
      const cy = r() < 0.5 ? r.range(0, ch * 0.1) : r.range(ch * 0.9, ch);
      const rad = band * r.range(0.25, 0.6);
      g.beginPath();
      for (let k = 0; k < 7; k++) { const a = k / 7 * Math.PI * 2; const rr = rad * r.range(0.5, 1.1); g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); }
      g.closePath(); g.fill();
    }
    rimCache.set(key, src);
  }
  const c = document.createElement('canvas');
  c.width = src.width; c.height = src.height;
  c.getContext('2d').drawImage(src, 0, 0);
  c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;opacity:0;';
  return c;
}

// ---------- build ----------
export function build(st, pl, r) {
  const { W, H, fromEl, toEl } = st;
  const total = pl.total;
  st.setTotal(total);
  if (st.back) st.back.style.background = st.opts.backColor || '#0c0c0b';

  st.face(fromEl); st.face(toEl);
  const faceCss = (w, h) => `position:absolute;left:${(W - w) / 2}px;top:${(H - h) / 2}px;width:${w}px;height:${h}px;backface-visibility:hidden;-webkit-backface-visibility:hidden;transform-origin:50% 50%;overflow:hidden;`;
  const mkFace = (w, h) => {
    const f = st.div('mfx-face', faceCss(w, h));
    const rim = rimCanvas(w, h, r); f.appendChild(rim);   // texture + chipped rim, one layer
    const shade = st.div('', 'position:absolute;inset:0;background:#000;opacity:0;', f);
    return { f, rim, shade };
  };
  // top face (decor): the hollow cores, seen from above
  const top = st.div('mfx-top', faceCss(W, W) + `background:url("${TEX.top}") center/100% 100% no-repeat;`);
  const topShade = st.div('', 'position:absolute;inset:0;background:#000;opacity:0;', top);
  st.div('', 'position:absolute;left:0;right:0;bottom:0;height:3px;background:linear-gradient(rgba(255,255,250,0),rgba(255,255,250,.35));', top);
  const front = mkFace(W, H);
  const side = mkFace(W, H);

  const s = pl.s;
  // box-local transforms (box centre sits c in front of the pivot)
  const boxC = (q) => pl.c * (1 - smooth(q.prog)) + 0; // pivot->centre offset shrinks to 0 so the end is exact
  const frontT = (q) => `${camera(pl, q)} translateZ(${f2(boxC(q) + q.D / 2)}px)`;
  const sideT = (q) => `${camera(pl, q)} translate3d(${f2(-s * W / 2)}px, 0px, ${f2(boxC(q))}px) rotateY(${-s * 90}deg) scaleX(${f2(q.D / W * 1000) / 1000})`;
  const topT = (q) => `${camera(pl, q)} translate3d(0px, ${f2(-H / 2)}px, ${f2(boxC(q))}px) rotateX(90deg) scaleY(${f2(q.D / W * 1000) / 1000})`;

  const poses = [];
  const kf = (fn) => sample(total, (t) => { const q = poses[Math.round(t * 1000)] || (poses[Math.round(t * 1000)] = pose(pl, t)); return fn(q, t); });
  // texture / rim / back opacity envelopes
  const rimA = (t) => t < 30 ? 0 : t < 300 ? easeOut((t - 30) / 270) : t < pl.settleEnd ? 1 : 1 - easeInOut((t - pl.settleEnd) / pl.dolly);
  const backA = (t) => t < 220 ? t / 220 : t < pl.settleEnd + pl.dolly * 0.7 ? 1 : 1 - (t - pl.settleEnd - pl.dolly * 0.7) / (pl.dolly * 0.3);

  st.anim(fromEl, kf((q) => ({ transform: frontT(q) })));
  st.anim(front.f, kf((q) => ({ transform: frontT(q) })));
  st.anim(toEl, kf((q) => ({ transform: sideT(q) })));
  st.anim(side.f, kf((q) => ({ transform: sideT(q) })));
  st.anim(top, kf((q) => ({ transform: topT(q) })));
  st.anim(front.rim, kf((q, t) => ({ opacity: f2(rimA(t)) })));
  st.anim(side.rim, kf((q, t) => ({ opacity: f2(t < pl.settleEnd ? Math.max(rimA(t), t > 30 ? 1 : 0) : rimA(t)) })));
  st.anim(front.shade, kf((q) => ({ opacity: lights(pl, q).front })));
  st.anim(side.shade, kf((q) => ({ opacity: lights(pl, q).side })));
  st.anim(topShade, kf((q) => ({ opacity: lights(pl, q).top })));
  if (st.back) st.anim(st.back, kf((q, t) => ({ opacity: f2(clamp(backA(t), 0, 1)) })));

  // dust: grains fall off the leading bottom corner at each lurch, and a puff when it lands
  const dust = (t0, x, y, vx, vy, size, life, color, blur) => {
    const d = st.div('', `position:absolute;left:0;top:0;width:${size}px;height:${size}px;margin:${-size / 2}px 0 0 ${-size / 2}px;border-radius:50%;background:${blur ? `radial-gradient(closest-side, ${color}, rgba(170,168,160,0))` : color};opacity:0;`);
    const pairs = [];
    const steps = 6;
    for (let i = 0; i <= steps; i++) {
      const k = i / steps, tt = k * life / 1000;
      const px = x + vx * tt, py = y + vy * tt + 0.5 * 900 * tt * tt * (blur ? 0.15 : 1);
      const o = i === 0 ? 0 : (blur ? 0.55 : 0.9) * (1 - k);
      pairs.push([t0 + k * life, { transform: `translate3d(${f2(px)}px, ${f2(py)}px, 0) scale(${f2(blur ? 0.6 + k * 1.6 : 1)})`, opacity: f2(o) }]);
    }
    pairs.unshift([t0 - 1, { transform: pairs[0][1].transform, opacity: 0 }]);
    pairs.push([t0 + life + 1, { transform: pairs[pairs.length - 1][1].transform, opacity: 0 }]);
    st.anim(d, at(total, pairs.filter(([t]) => t >= 0 && t <= total)));
  };
  const lead = (t) => { const q = pose(pl, t); return project(pl, q, -s * W / 2, H / 2, boxC(q) + q.D / 2); };
  for (const stl of pl.stalls) {
    const [x, y] = lead(stl.end + 10);
    for (let i = 0; i < 3; i++) dust(stl.end + i * 18, x + r.range(-10, 10), y - 2, r.range(-40, 40) + s * 30, r.range(-60, 10), r.range(2, 4.5), r.range(420, 650), r() < 0.5 ? '#a19f99' : '#7c7a75', 0);
  }
  for (let i = 0; i < 3; i++) { const t0 = pl.turnStart + r.range(0.15, 0.9) * pl.turn; const [x, y] = lead(t0); dust(t0, x + r.range(-6, 6), y, r.range(-30, 30), r.range(-30, 0), r.range(1.5, 3), r.range(400, 600), '#8e8c86', 0); }
  const landY = H - 2;
  for (let i = 0; i < 7; i++) { const x = r.range(0.04, 0.96) * W; dust(pl.landAt + r.range(0, 40), x, landY, r.range(-120, 120), r.range(-110, -30), r.range(2, 5), r.range(450, 700), r() < 0.5 ? '#b3b1aa' : '#8a8882', 0); }
  for (let i = 0; i < 4; i++) { const x = r.range(0.08, 0.92) * W; dust(pl.landAt + r.range(0, 60), x, landY - 6, r.range(-90, 90), r.range(-70, -20), r.range(26, 54), r.range(600, 800), 'rgba(170,168,160,0.55)', 8); }
}

// ---------- the sound: rock grind, ONE timeline with the motion ----------
export function sound(c, out, t0, pl) {
  // deterministic per plan (so live and the offline render are the same)
  let seed = (pl.seed * 9301 + 49297) >>> 0;
  const r = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const sec = (ms) => t0 + ms / 1000;
  const bus = gain(c, 1);
  const dry = gain(c, 0.86); const wet = gain(c, 0.16); const rm = room(c, 0.07);
  bus.connect(dry); dry.connect(out); bus.connect(rm); rm.connect(wet); wet.connect(out);

  // a soft knock as the screen sets into concrete
  thunk(c, bus, sec(40), { f0: 150, f1: 85, dur: 0.06, level: 0.22, noiseLevel: 0.22, lp: 1800, decay: 0.12 });

  const startMs = pl.turnStart - 30, endMs = pl.landAt + 320;
  const dur = (endMs - startMs) / 1000;
  const R = 500; // control rate (Hz) for the gain curves
  const n = Math.ceil(dur * R);
  const speedAt = (ms) => { if (ms <= pl.turnStart || ms >= pl.landAt) return 0; return pl.v[Math.min(pl.v.length - 1, Math.floor(ms - pl.turnStart))]; };
  const envAt = (ms) => { const a = clamp((ms - startMs) / 150, 0, 1); const d = ms > pl.landAt ? clamp(1 - (ms - pl.landAt) / 300, 0, 1) : 1; return a * d; };
  // irregular stick-slip bursts, 8 to 25 Hz, 40-60% depth
  const bursts = []; for (let tt = startMs; tt < endMs; tt += 1000 / (8 + 17 * r())) bursts.push(tt);
  const pulseAt = (ms) => { let b = 0; for (const x of bursts) { const k = (ms - x) / 14; if (k > -3 && k < 3) b = Math.max(b, Math.exp(-k * k)); } return 0.5 + 0.5 * b; };
  const gA = new Float32Array(n), gC = new Float32Array(n), fC = new Float32Array(n), gD = new Float32Array(n), fB = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const ms = startMs + i * 1000 / R;
    const v = speedAt(ms), e = envAt(ms);
    const u = clamp((ms - pl.turnStart) / pl.turn, 0, 1);
    const tail = ms > pl.landAt ? 0.35 : 0;
    gA[i] = e * (0.12 + 0.88 * Math.max(v, tail * 0.5)) * pulseAt(ms) * 1.35;
    gC[i] = e * 0.32 * v;
    fC[i] = 300 + 400 * v * (u < 0.5 ? 1 : 0.75);
    gD[i] = e * 0.42 * Math.sin(Math.PI * u);
    fB[i] = u < 0.5 ? 1500 + 2500 * smooth(u * 2) : 4000 - 2000 * smooth((u - 0.5) * 2);
  }
  // A) rumble
  const a = noiseSrc(c, 'brown', sec(startMs), sec(endMs), r);
  const aF = filt(c, 'bandpass', 230, 1.3); const aF2 = filt(c, 'lowpass', 600, 0.7);
  const aG = gain(c); chain(a, aF, aF2, aG, bus); curve(aG.gain, gA, sec(startMs), dur);
  // B) grit: sparse gravel grains rendered into a buffer, then highpassed and swept
  const sr = c.sampleRate, len = Math.ceil(dur * sr);
  const gb = c.createBuffer(1, len, sr); const gd = gb.getChannelData(0);
  const grain = (ms, amp, decayMs) => {
    const i0 = Math.floor((ms - startMs) / 1000 * sr), k = decayMs / 1000 * sr;
    for (let i = 0; i < k * 5 && i0 + i < len; i++) if (i0 + i >= 0) gd[i0 + i] += (r() * 2 - 1) * amp * Math.exp(-i / k);
  };
  for (let ms = startMs; ms < pl.landAt; ) {
    const v = speedAt(ms);
    const rate = 40 + 80 * v;
    ms += -Math.log(1 - r()) * 1000 / rate;
    if (v > 0.08) grain(ms, (0.25 + 0.75 * r()) * Math.pow(v, 0.7) * envAt(ms), 2 + 4 * r());
  }
  for (const st of pl.stalls) for (let k = 0; k < 9; k++) grain(st.end + r() * 45, 0.6 + 0.4 * r(), 2 + 4 * r()); // the lurch
  for (let k = 0; k < 14; k++) grain(pl.landAt + r() * 70, 0.5 + 0.5 * r(), 3 + 4 * r());           // crunch on landing
  const b = c.createBufferSource(); b.buffer = gb;
  const bH = filt(c, 'highpass', 1500, 0.7); const bF = filt(c, 'bandpass', 2000, 1.3); const bL = filt(c, 'lowpass', 6500, 0.7); const bG = gain(c, 0.5);
  chain(b, bH, bF, bL, bG, bus); curve(bF.frequency, fB, sec(startMs), dur); b.start(sec(startMs));
  // C) scrape tone (resonant, follows the turn speed)
  const cs = noiseSrc(c, 'pink', sec(startMs), sec(endMs), r);
  const cF = filt(c, 'bandpass', 400, 6); const cG = gain(c);
  chain(cs, cF, cG, bus); curve(cF.frequency, fC, sec(startMs), dur); curve(cG.gain, gC, sec(startMs), dur);
  // D) sub swell
  const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = 48 + 14 * r();
  const oG = gain(c); chain(o, oG, bus); curve(oG.gain, gD, sec(startMs), dur); o.start(sec(startMs)); o.stop(sec(endMs));
  // the closing thunk
  thunk(c, bus, sec(pl.landAt), { f0: 72, f1: 40, dur: 0.12, level: 1.0, noiseLevel: 0.6, lp: 800, decay: 0.32 });
  return pl.total / 1000 + 0.4;
}
