// @ts-check
// Where the chat sits, as a box you can push around: the panel as fractions of the video (x0, y0) to (x1, y1), and
// back to the overlay's own keys (side, width, margin, top, bottom), so dragging it on the preview is exactly the
// same as moving the sliders. Moves and resizes stay inside what the renderer, the watch page and the sliders take
// (LIMITS), and land on a placement when they come close to one. No DOM here: src/tool/look-drag.js does the
// pointer, touch and keys; tests/unit/chat-place.test.js checks the maths.

import { resolveOverlay } from './overlay.js';

/** What a box may be: width and margin as fractions of the video's width, top and bottom of its height. */
export const LIMITS = Object.freeze({ width: [0.12, 0.9], margin: 0.2, top: 0.9, bottom: 0.1, height: 0.1 });
/** How close (a fraction of the video) a box has to come to a placement, or to the edge, to land on it. */
export const SNAP = 0.03;
/** The edge gap a box lands on near the side (the default margin). */
export const EDGE = 0.012;
/** One arrow key press. */
export const STEP = 0.01;

/** @typedef {{ x0: number, y0: number, x1: number, y1: number }} Box */
/** @typedef {{ side: 'left' | 'right', width: number, margin: number, top: number, bottom: number }} Place */
/** @typedef {'move' | 'l' | 'r' | 't' | 'b' | 'tl' | 'tr' | 'bl' | 'br'} Grip */

const r4 = (/** @type {number} */ v) => Math.round(v * 1e4) / 1e4;
const clamp = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.min(hi, Math.max(lo, v));

/** The panel's box on a W x H video (upright videos resolved as the renderer does). @param {Record<string, any>} o @param {number} W @param {number} H @returns {Box} */
export function boxOf(o, W, H) {
  const r = resolveOverlay(o, W, H);
  const x0 = r.side === 'left' ? r.margin : 1 - r.margin - r.width;
  return { x0, y0: r.top, x1: x0 + r.width, y1: r.bottom };
}

/** Which side a box is on: the side its middle is nearer. @param {Box} b */
export const sideOf = (b) => ((b.x0 + b.x1) / 2 < 0.5 ? 'left' : 'right');

/** A box as the overlay's keys. @param {Box} b @returns {Place} */
export function placeOf(b) {
  const side = sideOf(b);
  return { side, width: r4(b.x1 - b.x0), margin: r4(side === 'left' ? b.x0 : 1 - b.x1), top: r4(b.y0), bottom: r4(b.y1) };
}

/**
 * Makes a box one the overlay can be: inside the video, at least LIMITS wide and tall, no wider than LIMITS, no more
 * than LIMITS.margin from its side. grip says which edges were moving (those give way; a moved box slides instead).
 * @param {Box} b @param {Grip} grip @returns {Box}
 */
export function legal(b, grip) {
  let { x0, y0, x1, y1 } = b;
  const [wMin, wMax] = LIMITS.width;
  if (grip === 'move') {
    const w = clamp(x1 - x0, wMin, wMax), h = clamp(y1 - y0, LIMITS.height, 1);
    x0 = clamp(x0, 0, 1 - w); y0 = clamp(y0, 0, 1 - h);
    if (sideOf({ x0, y0, x1: x0 + w, y1 }) === 'left') x0 = Math.min(x0, LIMITS.margin); else x0 = Math.max(x0, 1 - LIMITS.margin - w);
    return { x0, y0, x1: x0 + w, y1: y0 + h };
  }
  const L = grip.includes('l'), R = grip.includes('r'), T = grip.includes('t'), B = grip.includes('b');
  if (L) x0 = clamp(x0, Math.max(0, x1 - wMax), x1 - wMin);
  if (R) x1 = clamp(x1, x0 + wMin, Math.min(1, x0 + wMax));
  if (T) y0 = clamp(y0, 0, Math.min(LIMITS.top, y1 - LIMITS.height));
  if (B) y1 = clamp(y1, Math.max(LIMITS.bottom, y0 + LIMITS.height), 1);
  if (sideOf({ x0, y0, x1, y1 }) === 'left') x0 = Math.min(x0, LIMITS.margin); else x1 = Math.max(x1, 1 - LIMITS.margin);
  return { x0, y0, x1, y1 };
}

/**
 * The box a drag gives: the start box moved (or one edge or corner of it pulled) by dx, dy (fractions of the video),
 * made legal, then landed on a placement or the side's edge when it's within SNAP of one.
 * @param {Box} start @param {Grip} grip @param {number} dx @param {number} dy
 * @param {{ snaps?: { id: string, box: Box }[], snap?: boolean }} [o]
 * @returns {{ box: Box, snapped: string | null }}
 */
export function drag(start, grip, dx, dy, { snaps = [], snap = true } = {}) {
  const b = { ...start };
  if (grip === 'move') { b.x0 += dx; b.x1 += dx; b.y0 += dy; b.y1 += dy; }
  if (grip.includes('l')) b.x0 += dx;
  if (grip.includes('r')) b.x1 += dx;
  if (grip.includes('t')) b.y0 += dy;
  if (grip.includes('b')) b.y1 += dy;
  let box = legal(b, grip);
  if (!snap) return { box, snapped: null };
  const near = (/** @type {number} */ a, /** @type {number} */ c, k = 1) => Math.abs(a - c) < SNAP * k;
  for (const s of snaps) {
    const t = s.box;
    const hit = grip === 'move'
      ? near(box.x0, t.x0) && near(box.y0, t.y0) && near(box.x1 - box.x0, t.x1 - t.x0, 2) && near(box.y1 - box.y0, t.y1 - t.y0, 2)
      : near(box.x0, t.x0) && near(box.x1, t.x1) && near(box.y0, t.y0) && near(box.y1, t.y1);
    if (hit) return { box: { ...t }, snapped: s.id };
  }
  // near the side: the usual small gap
  const w = box.x1 - box.x0;
  if (sideOf(box) === 'left' && box.x0 < SNAP && (grip === 'move' || grip.includes('l'))) box = { ...box, x0: EDGE, x1: grip === 'move' ? EDGE + w : box.x1 };
  if (sideOf(box) === 'right' && 1 - box.x1 < SNAP && (grip === 'move' || grip.includes('r'))) box = { ...box, x1: 1 - EDGE, x0: grip === 'move' ? 1 - EDGE - w : box.x0 };
  return { box, snapped: null };
}

/**
 * One key press on the chat: arrows move it a STEP; with Shift, Left and Right make it narrower and wider (its
 * outside edge stays put) and Up and Down move its bottom edge. Returns null for any other key.
 * @param {Box} b @param {string} key @param {boolean} shift @returns {Box | null}
 */
export function nudge(b, key, shift) {
  const d = /** @type {Record<string, [number, number]>} */ ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] })[key];
  if (!d) return null;
  const [dx, dy] = [d[0] * STEP, d[1] * STEP];
  if (!shift) return drag(b, 'move', dx, dy, { snap: false }).box;
  if (dy) return drag(b, 'b', 0, dy, { snap: false }).box;
  return sideOf(b) === 'right' ? drag(b, 'l', -dx, 0, { snap: false }).box : drag(b, 'r', dx, 0, { snap: false }).box;
}

const pc = (/** @type {number} */ v) => `${Math.round(v * 100)}%`;
/** The readout: where it is, in words. @param {Box} b */
export function describe(b) {
  return `${sideOf(b) === 'left' ? 'Left' : 'Right'} side, ${pc(b.x1 - b.x0)} wide, from ${pc(b.y0)} to ${pc(b.y1)} down`;
}
