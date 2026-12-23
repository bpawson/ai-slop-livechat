// @ts-check
// Where everything sits during a turn, as pure maths: no DOM. The timeline is the memefx cinder block's own
// (fx/cinderblock.js plan(): the stick-slip stalls, the overshoot, the thud); this only says what the block's
// transform, the incoming face's slot and each face's shading are at time t.
//
// Block coordinates: the front face is the z = 0 plane, x right, y down, the block goes back to z = -D.

import { clamp, lerp, smooth, easeOut, easeInOut } from '../../effects/memefx/core.js';

/** @typedef {{ W: number, H: number }} Size */
/** @typedef {'left' | 'right' | 'up' | 'down'} Kind  left: the right side comes round to the front; up: the bottom comes up */
/** @typedef {'front' | 'right' | 'left' | 'bottom' | 'top' | 'back'} Slot */

/** Two decimals is plenty for a transform and keeps the strings short. @param {number} n */
export const f2 = (n) => Math.round(n * 100) / 100;

/** Which slot the incoming face sits on for each kind of turn. @type {Record<Kind, Slot>} */
export const SLOT_IN = { left: 'right', right: 'left', up: 'bottom', down: 'top' };
/** The faces with a page on them, as bits, for the real block's shadow round each painted panel (gl.js). @type {Record<Slot, number>} */
export const PAGE = { front: 1, right: 2, left: 4, bottom: 8, top: 16, back: 0 };

/**
 * A face's transform on the block. Side faces are D deep (scaled from a W-wide face), top and bottom are W x D.
 * @param {Slot} slot @param {number} D @param {Size} g
 */
export function slotT(slot, D, { W, H }) {
  const sx = f2(D / W * 1000) / 1000, sy = f2(D / H * 1000) / 1000;
  switch (slot) {
    case 'front': return '';
    case 'right': return `translate3d(${W}px,0,0) rotateY(90deg) scale3d(${sx},1,1)`;
    case 'left': return `translate3d(0,0,${f2(-D)}px) rotateY(-90deg) scale3d(${sx},1,1)`;
    case 'bottom': return `translate3d(0,${H}px,0) rotateX(-90deg) scale3d(1,${sy},1)`;
    case 'top': return `translate3d(0,0,${f2(-D)}px) rotateX(90deg) scale3d(1,${sy},1)`;
    case 'back': return `translate3d(${W}px,0,${f2(-D)}px) rotateY(180deg)`;
  }
}

/** @type {Record<Slot, number[]>} */
const NORMAL = { front: [0, 0, 1], right: [1, 0, 0], left: [-1, 0, 0], bottom: [0, 1, 0], top: [0, -1, 0], back: [0, 0, -1] };
const LIGHT = (() => { const v = [-0.3, -0.75, 0.6], n = Math.hypot(...v); return v.map((x) => x / n); })();

/**
 * How dark a face is (0 = as lit as the resting front face) once the block has turned theta round y and alpha
 * round x. A light from the upper left, a little ambient.
 * @param {Slot} slot @param {number} theta @param {number} alpha  degrees
 */
export function shadeFor(slot, theta, alpha) {
  const [x, y, z] = NORMAL[slot], th = theta * Math.PI / 180, al = alpha * Math.PI / 180;
  const x1 = x * Math.cos(th) + z * Math.sin(th), z1 = -x * Math.sin(th) + z * Math.cos(th);
  const y2 = y * Math.cos(al) - z1 * Math.sin(al), z2 = y * Math.sin(al) + z1 * Math.cos(al);
  const lit = (/** @type {number[]} */ n) => 0.2 + 0.8 * Math.max(0, n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2]);
  return f2(clamp(1 - lit([x1, y2, z2]) / lit([0, 0, 1]), 0, 0.8));
}

/**
 * The pose at t ms on a cinder block plan: how far round, how far it's pulled back, the tilt and the grind.
 * @param {any} pl  plan() from fx/cinderblock.js, plus pl.ph (4 jitter phases, from the plan)
 * @param {number} t @param {Kind} kind @param {Size} g @param {number} restD  the depth at rest
 */
export function pose(pl, t, kind, { W, H }, restD) {
  let prog = 0, vel = 0;
  if (t >= pl.landAt) prog = 1;
  else if (t > pl.turnStart) { const i = Math.min(pl.p.length - 1, Math.floor(t - pl.turnStart)); prog = pl.p[i]; vel = pl.v[i]; }
  const s = kind === 'left' || kind === 'down' ? -1 : 1;
  let ang = s * 90 * prog;
  if (t > pl.landAt) { const k = t - pl.landAt; ang += s * 2.1 * Math.sin(2 * Math.PI * k / 190) * Math.exp(-k / 62); }
  const side = kind === 'left' || kind === 'right';
  const pull1 = W * 0.05, pullMax = W * (side ? 0.3 : 0.26);
  let pull;
  if (t < pl.turnStart) pull = pull1 * easeOut(t / (pl.turnStart * 0.8));
  else if (t < pl.landAt) pull = pull1 + (pullMax - pull1) * Math.pow(Math.sin(Math.PI * prog), 0.8);
  else if (t < pl.settleEnd) pull = pull1;
  else pull = pull1 * (1 - easeInOut((t - pl.settleEnd) / (pl.total - pl.settleEnd)));
  const k = clamp(pull / pullMax, 0, 1);
  const tilt = side ? -10 * k : 0;
  let tx = side ? -s * 0.04 * W * Math.sin(Math.PI * prog) : 0;
  let ty = (side ? H * 0.1 : H * 0.04) * k;
  // the grind: two small shakes in x and y while it's moving, scaled by how fast
  const gr = t > pl.turnStart && t < pl.landAt ? 0.35 + 0.65 * vel : 0, sec = t / 1000, ph = pl.ph;
  tx += gr * 1.4 * (Math.sin(sec * 2 * Math.PI * 23 + ph[0]) * 0.6 + Math.sin(sec * 2 * Math.PI * 41 + ph[1]) * 0.4);
  ty += gr * 1.6 * (Math.sin(sec * 2 * Math.PI * 29 + ph[2]) * 0.6 + Math.sin(sec * 2 * Math.PI * 53 + ph[3]) * 0.4);
  for (const st of pl.stalls) { const j = t - st.end; if (j > 0 && j < 80) ty += 2.2 * Math.sin(Math.PI * j / 80) * Math.exp(-j / 40); }
  if (t > pl.landAt) { const j = t - pl.landAt; ty += 3.2 * Math.sin(2 * Math.PI * j / 46) * Math.exp(-j / 55); }
  // tipping up to the bottom face, the depth goes from the width to the height (the bottom is W x H deep)
  const D = kind === 'up' ? lerp(W, H, smooth(prog)) : restD;
  return { prog, pull, tilt, tx, ty, D, theta: side ? ang : 0, phi: side ? 0 : ang };
}

/** The block's transform for a pose: pull back, then turn round its own centre. @param {ReturnType<typeof pose>} q @param {Size} g */
export function blockT(q, { W, H }) {
  return `translate3d(${f2(q.tx)}px,${f2(q.ty)}px,${f2(-q.pull)}px) translate3d(${W / 2}px,${H / 2}px,${f2(-q.D / 2)}px) `
    + `rotateX(${f2(q.tilt)}deg) rotateX(${f2(q.phi)}deg) rotateY(${f2(q.theta)}deg) translate3d(${-W / 2}px,${-H / 2}px,${f2(q.D / 2)}px)`;
}

// ---------- the same pose as matrices, for the real block (WebGL): one camera and one pose for the DOM and the concrete ----------

/** @typedef {Float32Array} Mat4  column-major, like DOMMatrix.toFloat32Array() */

/** @param {Mat4} a @param {Mat4} b @returns {Mat4} a * b */
export function mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
    o[c * 4 + r] = s;
  }
  return o;
}
/** @param {number} x @param {number} y @param {number} z */
export const translate = (x, y, z) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
/** CSS rotateX (y down, z towards the viewer). @param {number} deg */
export const rotateX = (deg) => { const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]); };
/** CSS rotateY. @param {number} deg */
export const rotateY = (deg) => { const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]); };

/**
 * blockT() as a matrix, after the block's place in the stage (left, top): block coordinates to stage pixels. With no
 * pose, the block at rest.
 * @param {ReturnType<typeof pose> | null} q @param {Size & { left: number, top: number }} g
 */
export function blockM(q, { W, H, left, top }) {
  const at = translate(left, top, 0);
  if (!q) return at;
  let m = mul(at, translate(q.tx, q.ty, -q.pull));
  m = mul(m, translate(W / 2, H / 2, -q.D / 2));
  m = mul(m, rotateX(q.tilt)); m = mul(m, rotateX(q.phi)); m = mul(m, rotateY(q.theta));
  return mul(m, translate(-W / 2, -H / 2, q.D / 2));
}

/**
 * The stage's CSS perspective as a camera: stage pixels (x right, y down, z towards the viewer, the screen at z = 0)
 * to clip space, so a point lands on the very pixel the browser puts a DOM face's point on.
 * @param {{ SW: number, SH: number, P: number, ox: number, oy: number }} c  the stage's size, its perspective, its origin
 */
export function viewProj({ SW, SH, P, ox, oy }) {
  const zn = P * 0.9, zf = -8 * P;                    // the nearest and the furthest anything gets
  const a = -(2 - (zn + zf) / P) / (zn - zf), b = (1 - zf / P) - a * zf;
  return new Float32Array([
    2 / SW, 0, 0, 0,
    0, -2 / SH, 0, 0,
    -(2 * ox - SW) / (SW * P), -(SH - 2 * oy) / (SH * P), a, -1 / P,
    -1, 1, b, 1,
  ]);
}

/** Where a point in block coordinates lands on the stage, under matrix m and the stage's perspective.
 *  @param {Mat4} m @param {number[]} p @param {{ P: number, ox: number, oy: number }} c */
export function project(m, [x, y, z], { P, ox, oy }) {
  const X = m[0] * x + m[4] * y + m[8] * z + m[12], Y = m[1] * x + m[5] * y + m[9] * z + m[13], Z = m[2] * x + m[6] * y + m[10] * z + m[14];
  const w = 1 - Z / P;
  return [ox + (X - ox) / w, oy + (Y - oy) / w];
}
