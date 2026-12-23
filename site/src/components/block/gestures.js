// @ts-check
// Turning the block without the menu: the arrow keys and a sideways swipe go round the sides; scrolling on past the
// end of a face (wheel, trackpad, a finger, Page Down or Space at the bottom) turns to the next face in menu order,
// and past the top turns back. It has to be meant: the face has to have reached its end first, then keep going a
// good way (the ledge under the panel fills while it does). Anything that scrolls or types on its own keeps its
// scrolling and its keys.

/** Typing, sliders, menus and anything that scrolls sideways keep their own arrow keys and swipes. @param {EventTarget | null} t */
function ownsArrows(t) {
  if (!(t instanceof Element)) return false;
  if (t.closest('input, textarea, select, video, audio, [contenteditable=""], [contenteditable="true"], [role="slider"], [role="tablist"], [role="radiogroup"], [role="listbox"], [role="menu"], [role="grid"], [data-keys], dialog')) return true;
  for (let el = /** @type {Element | null} */ (t); el && !el.matches('[data-face]'); el = el.parentElement) {
    const ox = getComputedStyle(el).overflowX;
    if ((ox === 'auto' || ox === 'scroll') && el.scrollWidth > el.clientWidth) return true;
  }
  return false;
}

/** Is the scroll inside something of its own (the Make tool, a chat list, a table) rather than the face's panel? */
function innerScroller(/** @type {EventTarget | null} */ t, /** @type {HTMLElement} */ panel) {
  if (!(t instanceof Element)) return true;
  if (t.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [data-keys], dialog')) return true;
  for (let el = /** @type {Element | null} */ (t); el && el !== panel; el = el.parentElement) {
    const oy = getComputedStyle(el).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 1) return true;
  }
  return !panel.contains(t);
}

const WHEEL = 520;    // px of wheel past the end, after the end was reached
const FINGER = 150;   // px a finger drags on past the end
const SETTLE = 200;   // ms of stillness at the end (no scrolling, no wheel, no drag) before going on counts

/**
 * @param {{ stage: HTMLElement, front: () => HTMLElement, turning: () => boolean,
 *           nudge: (step: number) => void, toward: (href: string) => void }} o
 *   nudge: next or previous round the sides; toward: turn to a ledge's face
 */
export function gestures({ stage, front, turning, nudge, toward }) {
  const panel = () => /** @type {HTMLElement} */ (front().querySelector('[data-panel]'));
  const ledge = (/** @type {'up' | 'down'} */ dir) => /** @type {HTMLElement | null} */ (front().querySelector(`:scope > [data-ledge="${dir}"]`));
  /** where the panel is: at its top, its bottom, both (it doesn't scroll), or neither */
  const ends = () => { const p = panel(); return { top: p.scrollTop <= 1, bottom: p.scrollTop + p.clientHeight >= p.scrollHeight - 1 }; };

  // ---- the pull past the end, shared by the wheel, a finger and the keys
  let pull = 0, dir = /** @type {'up' | 'down' | null} */ (null), idle = 0;
  const show = () => {
    for (const d of /** @type {const} */ (['up', 'down'])) {
      const l = ledge(d);
      if (l) l.style.setProperty('--pull', d === dir ? String(Math.min(1, pull)) : '0');
    }
  };
  const reset = () => { pull = 0; dir = null; show(); };
  /** @param {'up' | 'down'} d @param {number} amount  0..1 of the way */
  function push(d, amount) {
    const l = ledge(d);
    if (!l || turning()) return reset();
    if (dir !== d) { dir = d; pull = 0; }
    pull += amount;
    show();
    clearTimeout(idle);
    idle = window.setTimeout(reset, 700);      // let go for a moment and it springs back
    if (pull >= 1) { reset(); toward(l.dataset.href || '/'); }
  }
  // the end has to be reached, and sat at, before scrolling on counts: the pull starts with the first wheel or drag
  // after a still moment at the end. The stream that got it there (a fling, a trackpad's glide, one long drag) never
  // turns it, however long it runs on.
  let armed = false, lastInput = -Infinity;
  const atEnd = (/** @type {'up' | 'down'} */ d) => {
    const now = performance.now(), still = now - lastInput >= SETTLE, e = ends();
    lastInput = now;
    if (!(d === 'down' ? e.bottom : e.top)) { armed = false; return false; }
    if (still) armed = true;
    return armed;
  };

  stage.addEventListener('wheel', (e) => {
    if (e.ctrlKey || turning() || Math.abs(e.deltaX) > Math.abs(e.deltaY) || innerScroller(e.target, panel())) return;
    const d = e.deltaY > 0 ? 'down' : 'up';
    const px = Math.abs(e.deltaY) * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1);
    if (atEnd(d)) push(d, px / WHEEL); else if (dir) reset();
  }, { passive: true });
  // the panel moving (a glide still running, a #link) isn't sitting still; scroll doesn't bubble, capture sees it
  stage.addEventListener('scroll', (e) => { if (e.target === panel()) { armed = false; lastInput = performance.now(); } }, { passive: true, capture: true });

  // ---- a finger: sideways swipes go round the sides, dragging on past the end turns
  /** @type {{ x: number, y: number, t: number, lastY: number, own: boolean } | null} */
  let sw = null;
  stage.addEventListener('touchstart', (e) => {
    const p = e.touches[0];
    sw = e.touches.length === 1 ? { x: p.clientX, y: p.clientY, t: performance.now(), lastY: p.clientY, own: ownsArrows(e.target) || innerScroller(e.target, panel()) } : null;
  }, { passive: true });
  stage.addEventListener('touchmove', (e) => {
    const p = e.touches[0];
    if (!sw || !p || sw.own || turning()) return;
    const dy = p.clientY - sw.lastY; sw.lastY = p.clientY;
    if (Math.abs(p.clientX - sw.x) > Math.abs(p.clientY - sw.y)) return;   // that's a swipe, not a scroll
    const d = dy < 0 ? 'down' : 'up';
    if (dy && atEnd(d)) push(d, Math.abs(dy) / FINGER);
  }, { passive: true });
  stage.addEventListener('touchend', (e) => {
    const p = e.changedTouches[0];
    if (!sw || !p) return;
    const dx = p.clientX - sw.x, dy = p.clientY - sw.y, dt = performance.now() - sw.t, own = ownsArrows(e.target);
    sw = null;
    if (!own && Math.abs(dx) > 55 && Math.abs(dx) > 1.6 * Math.abs(dy) && dt < 1500) nudge(dx < 0 ? 1 : -1);
    else if (dir) reset();
  }, { passive: true });
  stage.addEventListener('touchcancel', () => { sw = null; reset(); }, { passive: true });

  // ---- keys: the arrows go round; Page Down or Space at the bottom (Page Up or Shift+Space at the top) turn
  addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || ownsArrows(e.target) || turning()) return;
    if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !e.shiftKey) { e.preventDefault(); nudge(e.key === 'ArrowRight' ? 1 : -1); return; }
    const t = /** @type {Element} */ (e.target);
    if (e.key === ' ' && t.closest?.('a, button, summary, label')) return;   // Space presses those
    const d = e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey) ? 'down' : e.key === 'PageUp' || (e.key === ' ' && e.shiftKey) ? 'up' : null;
    if (!d || !ledge(d)) return;
    const e0 = ends();
    if (d === 'down' ? e0.bottom : e0.top) { e.preventDefault(); push(d, 1); }  // already there: this press turns
  });
}
