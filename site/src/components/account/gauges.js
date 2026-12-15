// @ts-check
// The owner panel's instruments: amounts as things in the block's world, never charts. A scale (what came in
// against what the AI cost, tipping to the heavier side), a bin that fills toward the daily cap, a weight on a rail
// with the alarm's notch in it, rows of bricks (a share of a whole, a count, a queue) and a row of slots (what
// OpenAI lets through at once). All of them are aria-hidden drawing: the tile they sit in writes the numbers out.
// The ones that move keep their element between refreshes (set() again), so a new number moves them, not redraws.

import { h } from './ui.js';
import { pile } from '../faces/room.js';
import { brickSize, tip } from './amounts.js';

const NS = 'http://www.w3.org/2000/svg';
/** @param {string} tag @param {Record<string, string | number>} attrs @param {...Element} kids */
const svg = (tag, attrs, ...kids) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v)); e.append(...kids); return e; };

/**
 * A balance: `left` weighs on the left pan, `right` on the right; the heavier one goes down.
 * @returns {{ el: Element, set: (left: number, right: number) => void }}
 */
export function scale() {
  const PX = 120, PY = 28, ARM = 82;
  const beam = svg('g', { class: 'beam' }, svg('rect', { x: PX - ARM - 6, y: PY - 3, width: 2 * ARM + 12, height: 6 }), svg('circle', { cx: PX, cy: PY, r: 5, class: 'pin' }));
  /** @param {number} x */
  const pan = (x) => {
    const weights = svg('g', {});
    const g = svg('g', { class: 'pan' }, svg('path', { d: `M${x} ${PY} L${x - 24} ${PY + 44} M${x} ${PY} L${x + 24} ${PY + 44}`, class: 'cord' }),
      svg('rect', { x: x - 28, y: PY + 44, width: 56, height: 5 }), weights);
    return { g, weights, x };
  };
  const L = pan(PX - ARM), R = pan(PX + ARM);
  const el = svg('svg', { viewBox: '0 0 240 150', class: 'scale', 'aria-hidden': 'true' },
    svg('path', { d: `M${PX} ${PY} L${PX} 138`, class: 'post' }), svg('rect', { x: PX - 34, y: 136, width: 68, height: 8, class: 'foot' }), L.g, R.g, beam);
  /** @param {{ weights: Element, x: number }} p @param {number} n */
  const stack = (p, n) => {
    const out = [];
    for (let i = 0; i < n; i++) { const row = Math.floor(i / 3), col = i % 3; out.push(svg('rect', { x: p.x - 20 + col * 14, y: PY + 36 - row * 9, width: 13, height: 8, class: 'w' })); }
    p.weights.replaceChildren(...out);
  };
  let first = true;
  return { el, set(left, right) {
    const a = tip(left, right), dy = Math.sin((a * Math.PI) / 180) * ARM;
    const lean = () => {
      /** @type {SVGElement} */ (beam).style.transform = `rotate(${a}deg)`;
      /** @type {SVGElement} */ (L.g).style.transform = `translateY(${(-dy).toFixed(1)}px)`;
      /** @type {SVGElement} */ (R.g).style.transform = `translateY(${dy.toFixed(1)}px)`;
    };
    // the first time it's put on the face level, then tips (a frame after it's drawn, so it swings)
    if (first) { first = false; requestAnimationFrame(() => requestAnimationFrame(lean)); } else lean();
    const per = brickSize(Math.max(left, right), 9), n = (/** @type {number} */ v) => (v > 0 ? Math.max(1, Math.round(v / per)) : 0);
    stack(L, Math.min(9, n(left))); stack(R, Math.min(9, n(right)));
  } };
}

/**
 * A bin with the cap as its rim, heaped with bricks to how full it is (0 to 1).
 * @returns {{ el: HTMLElement, set: (full: number) => void, stop: () => void }}
 */
export function bin() {
  const canvas = /** @type {HTMLCanvasElement} */ (h('canvas', { 'aria-hidden': 'true' }));
  let full = 0;
  const p = pile(canvas, { bw: 8, bh: 5, gap: 1, resized: () => draw() });
  const draw = () => { const cap = Math.floor(canvas.clientWidth / 9) * p.fits(); p.heap(Math.round(Math.max(0, Math.min(1, full)) * cap)); };
  const el = h('div', { class: 'bin', 'aria-hidden': 'true' }, canvas);
  return { el, set(f) { full = f; el.classList.toggle('hot', f >= 0.8); if (canvas.clientWidth) draw(); }, stop: p.stop };
}

/**
 * A weight on a rail from 0 to `top`, with a notch where the alarm is.
 * @returns {{ el: HTMLElement, set: (v: number, alarm: number, top: number) => void }}
 */
export function rail() {
  const weight = h('span', { class: 'wt' }), notch = h('span', { class: 'notch' });
  const el = h('div', { class: 'rail', 'aria-hidden': 'true' }, h('span', { class: 'track' }), notch, weight);
  let first = true;
  return { el, set(v, alarm, top) {
    const at = (/** @type {number} */ x) => `${Math.max(0, Math.min(100, (x / (top || 1)) * 100)).toFixed(1)}%`;
    const slide = () => { weight.style.left = at(v); };
    if (first) { first = false; weight.style.left = '0%'; requestAnimationFrame(() => requestAnimationFrame(slide)); } else slide();
    notch.style.left = at(alarm); notch.hidden = !(alarm > 0);
    weight.classList.toggle('over', alarm > 0 && v >= alarm);
  } };
}

/** `of` as a row of 20 bricks, `n` of them solid: a share of a whole. @param {number} n @param {number} of */
export function share(n, of) {
  const k = of > 0 ? Math.round((Math.max(0, n) / of) * 20) : 0;
  return h('span', { class: 'share', 'aria-hidden': 'true' }, Array.from({ length: 20 }, (_, i) => h('i', { class: i < k ? 'on' : null })));
}

/**
 * n bricks in a row (up to `max`, then the rest as "+n"); `kind` hollow for what's waiting. A pile per status, a queue.
 * @param {number} n @param {{ max?: number, kind?: '' | 'hollow' | 'lit' }} [o]
 */
export function brickRow(n, { max = 40, kind = '' } = {}) {
  const v = Math.max(0, Math.floor(Number(n) || 0));
  return h('span', { class: `brow ${kind}`.trim(), 'aria-hidden': 'true' }, Array.from({ length: Math.min(v, max) }, () => h('i')), v > max ? h('b', {}, `+${v - max}`) : null);
}

/**
 * What OpenAI lets through at once: `ceiling` slots, the first `busy` filled, up to `allowed` open, the rest shut.
 * @param {number} busy @param {number} allowed @param {number} ceiling
 */
export function slots(busy, allowed, ceiling) {
  const n = Math.max(0, Math.min(64, Math.floor(ceiling) || 0));
  return h('span', { class: 'slots', 'aria-hidden': 'true' }, Array.from({ length: n }, (_, i) => h('i', { class: i < busy ? 'busy' : i < allowed ? null : 'shut' })));
}

/**
 * What a pack keeps, as bricks of money: `price` dollars long, Stripe's fee hatched and the AI's cost dark from the
 * left, what's left plain; a pack that loses money shows the shortfall as hollow bricks past its end.
 * @param {number} price @param {number} fee @param {number} cost
 * @param {number} per  dollars a brick (the same for every pack on the card, so they compare)
 */
export function keeps(price, fee, cost, per) {
  const n = Math.round(price / per), f = Math.min(n, Math.round(fee / per)), c = Math.min(n, Math.round((fee + cost) / per));
  const short = Math.max(0, Math.round((fee + cost - price) / per));
  return h('span', { class: 'keeps', 'aria-hidden': 'true' },
    Array.from({ length: n }, (_, i) => h('i', { class: i < f ? 'fee' : i < c ? 'cost' : null })), Array.from({ length: Math.min(30, short) }, () => h('i', { class: 'short' })));
}

/**
 * Packs sold, as crates: one stack a pack size, one crate a pack (up to 8, then "+n" on top), a bigger pack a bigger
 * crate. @param {{ minutes: number, n: number }[]} sizes  smallest first
 */
export function crates(sizes) {
  const top = Math.max(1, ...sizes.map((s) => s.minutes)), MAX = 8;
  return h('span', { class: 'crates', 'aria-hidden': 'true' }, sizes.map((s) => {
    const side = Math.round(10 + 12 * Math.sqrt(s.minutes / top));
    // the stack is drawn bottom up (column-reverse), so the "+n" goes last to sit on top
    return h('span', { class: 'crate' }, h('span', { class: 'cs' },
      Array.from({ length: Math.min(MAX, s.n) }, () => h('i', { style: { width: `${side}px`, height: `${Math.round(side * 0.6)}px` } })),
      s.n > MAX ? h('b', {}, `+${s.n - MAX}`) : null), h('span', { class: 'cl' }, `${s.minutes} min`));
  }));
}
