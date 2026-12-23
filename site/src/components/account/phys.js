// @ts-check
// What the signed-in faces share for showing amounts as things (bricks, blocks, weights) rather than tables:
// the "Show as a list" switch (one choice for every face, remembered in this browser) and a wall you can drag along
// to pick one of its columns (the sizes and sums are in amounts.js). The drawings are always aria-hidden; every
// number they show is written out next to them, and the list form is the same facts as plain text.

import { h } from './ui.js';

const KEY = 'slop_as_list';
/** @type {Set<(on: boolean) => void>} */
const fns = new Set();

/** Has this browser asked for lists instead of piles? */
export function asList() {
  try { return localStorage.getItem(KEY) === 'on'; } catch { return false; }
}
/** @param {boolean} on */
function setList(on) {
  try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* this page only */ }
  fns.forEach((f) => f(on));
}

/**
 * The switch, and `root` marked with data-view="list" or "things" whenever it changes (here or on another face's
 * switch). CSS shows one or the other: [data-view="list"] .things { display: none } and the reverse.
 * @param {HTMLElement} root @param {(on: boolean) => void} [changed]
 * @returns {{ el: HTMLElement, stop: () => void }}
 */
export function listSwitch(root, changed) {
  const box = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', role: 'switch' }));
  const apply = (/** @type {boolean} */ on) => { box.checked = on; root.dataset.view = on ? 'list' : 'things'; changed?.(on); };
  box.addEventListener('change', () => setList(box.checked));
  fns.add(apply);
  apply(asList());
  return { el: h('label', { class: 'check aslist' }, box, ' Show as a list'), stop: () => { fns.delete(apply); } };
}

/**
 * A wall you can drag along: pointer down or moving on the canvas picks the column under it, and so does the range
 * input beside it (arrow keys, Home, End, a screen reader). `picked(i)` gets every change; the input's
 * aria-valuetext should be set there. Cheap on a slow phone: the canvas is measured once when the pointer arrives
 * (never on each move, which would force a layout after the words changed), moves are taken once a frame, and a
 * move within the same column does nothing.
 * @param {HTMLCanvasElement} canvas @param {{ colAt: (x: number) => number, mark: (i: number) => void }} p
 * @param {HTMLInputElement} range @param {(i: number) => void} picked
 * @param {{ listen?: boolean }} [o]  listen: false when several walls share one range, which then has one listener
 *   of its own, and `picked` marks every wall
 */
export function scrub(canvas, p, range, picked, { listen = true } = {}) {
  const go = (/** @type {number} */ i) => { if (i < 0) return; range.value = String(i); if (listen) p.mark(i); picked(i); };
  let down = false, left = 0, x = 0, raf = 0;
  const measure = () => { left = canvas.getBoundingClientRect().left; };
  const at = (/** @type {PointerEvent} */ e) => {
    x = e.clientX;
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; const i = p.colAt(x - left); if (String(i) !== range.value) go(i); });
  };
  const onEnter = () => measure();
  const onDown = (/** @type {PointerEvent} */ e) => { down = true; measure(); canvas.setPointerCapture?.(e.pointerId); x = e.clientX; go(p.colAt(x - left)); };
  const onMove = (/** @type {PointerEvent} */ e) => { if (down || e.pointerType === 'mouse') at(e); };
  const onUp = () => { down = false; };
  const onInput = () => go(+range.value);
  canvas.addEventListener('pointerenter', onEnter);
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  if (listen) range.addEventListener('input', onInput);
  return { go, stop() { cancelAnimationFrame(raf); range.removeEventListener('input', onInput); } };
}
