// @ts-check
// A face's script runs once per face that comes round, not once per page load: the block fetches the next
// page and puts its face on the side turning in, so the same module can meet many copies of its face.
//
//   import { onFace } from '../block/faces.js';
//   onFace('home', (el) => { ...wire up el...; return () => { ...stop it... }; });
//
// The init runs when the face lands in front (or at once if it's already there) and its cleanup when the
// face is turned away and thrown out. While the block moves, videos in both faces hold still.

/** @typedef {(el: HTMLElement) => (void | (() => void))} Init */

/** @type {Map<string, Set<Init>>} */
const inits = new Map();
/** @type {WeakMap<HTMLElement, { ran: Set<Init>, stops: (() => void)[] }>} */
const live = new WeakMap();

/** @param {HTMLElement} el @param {Init} init */
function run(el, init) {
  const l = live.get(el);
  if (!l || l.ran.has(init)) return;
  l.ran.add(init);
  try { const stop = init(el); if (typeof stop === 'function') l.stops.push(stop); } catch (e) { console.error(e); }
}

/** Register what a face needs when it lands. @param {string} name  its data-face @param {Init} init */
export function onFace(name, init) {
  if (!inits.has(name)) inits.set(name, new Set());
  /** @type {Set<Init>} */ (inits.get(name)).add(init);
  for (const el of document.querySelectorAll(`[data-face="${name}"]`)) run(/** @type {HTMLElement} */ (el), init);
}

/** The block: this face is in front now. @param {HTMLElement} el */
export function mount(el) {
  if (!live.has(el)) live.set(el, { ran: new Set(), stops: [] });
  for (const init of inits.get(el.dataset.face || '') || []) run(el, init);
}

/** The block: this face has gone; stop whatever it started. @param {HTMLElement} el */
export function unmount(el) {
  const l = live.get(el);
  if (!l) return;
  live.delete(el);
  for (const stop of l.stops) { try { stop(); } catch (e) { console.error(e); } }
}
