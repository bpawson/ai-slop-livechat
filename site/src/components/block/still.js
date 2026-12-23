// @ts-check
// How much things move. "full": the whole grinding turn, clips and films start by themselves. "less": a short gentle
// turn, nothing starts by itself. It starts as "less" when the system asks for reduced motion and "full" otherwise;
// the bar's Motion switch (and the palette) picks either way and it's remembered in this browser. Save-Data on
// means no film or clip starts by itself either, whatever the motion.

const KEY = 'motion';
/** The system's setting; none outside a browser (the unit tests import the tool, which reads this). */
const query = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
const systemLess = () => !!query?.matches;
/** @type {'full' | 'less' | null} what the visitor picked, if they did */
let picked = (() => {
  try { const v = localStorage.getItem(KEY); return v === 'full' || v === 'less' ? v : null; } catch { return null; }
})();
/** @type {Set<(m: 'full' | 'less') => void>} */
const fns = new Set();

/** @returns {'full' | 'less'} */
export const motion = () => picked || (systemLess() ? 'less' : 'full');
/** The gentle version of everything. */
export const reduced = () => motion() === 'less';
/** Don't start videos by themselves: less motion, or the visitor's Save-Data. */
export const holdStill = () => reduced() || /** @type {any} */ (navigator).connection?.saveData === true;

/** @param {'full' | 'less'} m */
export function setMotion(m) {
  picked = m;
  try { localStorage.setItem(KEY, m); } catch { /* private mode: this page only */ }
  mark();
  fns.forEach((f) => f(m));
}
/** CSS can ask too: html[data-move="less"] holds its own animations still. */
const mark = () => { if (typeof document !== 'undefined') document.documentElement.dataset.move = motion(); };
mark();
// the system setting changing while the page is open: the bar's switch and anything listening follow, unless one was picked
query?.addEventListener?.('change', () => { mark(); if (!picked) fns.forEach((f) => f(motion())); });
/** @param {(m: 'full' | 'less') => void} f */
export const onMotion = (f) => { fns.add(f); return () => fns.delete(f); };
