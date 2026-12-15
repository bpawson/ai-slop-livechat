// @ts-check
// The chat on the preview, pushed around by hand: drag it to move it, pull an edge or a corner to size it, and it
// lands on a placement (or the side's usual gap) when it comes near one; hold Alt to place it freely. With the keys:
// arrows move it, Shift and the arrows size it, Page Up and Page Down go through the placements. A readout says
// where it is while you move it, and each move has Undo. It writes the same keys as the sliders (side, width,
// margin, top, bottom), so the MP4, the green chat, the watch page and the engine put it exactly here. Clicking it
// on another step opens Style the chat. The maths is src/components/chat/place.js.

import { S, emit, on, persist, drawnOverlay } from './store.js';
import { boxOf, placeOf, drag, nudge, describe } from '../components/chat/place.js';
import { resolveOverlay, PORTRAIT_OVERLAY } from '../components/chat/overlay.js';
import { PLACEMENTS } from './words.js';
import { $, note, say } from './ui.js';

/** @typedef {import('../components/chat/place.js').Box} Box */
/** @typedef {import('../components/chat/place.js').Grip} Grip */

/**
 * @param {HTMLElement} root the Make face
 * @param {{ p: import('./player.js').Player, open: () => void }} o open: brings Style the chat into view
 */
export function lookDrag(root, { p, open }) {
  const screen = /** @type {HTMLElement} */ ($('.mk-screen', root));
  const canvas = /** @type {HTMLCanvasElement} */ ($('canvas', screen));
  const layer = /** @type {HTMLElement} */ ($('[data-grab]', screen));
  const box = /** @type {HTMLElement} */ ($('[data-grab-box]', layer));
  const read = /** @type {HTMLElement} */ ($('[data-grab-read]', box));
  const readStep = /** @type {HTMLElement | null} */ ($('[data-place-read]', root));
  const way = /** @type {HTMLElement | null} */ ($('[data-style-open]', screen));

  const size = () => /** @type {[number, number]} */ ([canvas.width || 1280, canvas.height || 720]);
  const now = () => boxOf(drawnOverlay(), ...size());
  /** The placements that fit this video's shape, as boxes. */
  const snaps = () => {
    const [W, H] = size();
    return PLACEMENTS.filter((pl) => (pl.id === 'upright') === H > W).map((pl) => ({ id: pl.id, name: pl.name, box: boxOf({ ...S.overlay, ...pl.o }, W, H) }));
  };
  /** Where the video's picture is inside the screen (the canvas is letterboxed like the video). */
  function picture() {
    const [W, H] = size(), cw = screen.clientWidth, ch = screen.clientHeight, k = Math.min(cw / W, ch / H);
    return { x: (cw - W * k) / 2, y: (ch - H * k) / 2, w: W * k, h: H * k };
  }
  const named = (/** @type {string | null} */ id) => (id ? PLACEMENTS.find((pl) => pl.id === id)?.name : '') || '';

  /** @param {Box} [b] @param {string | null} [snapped] */
  function paint(b = now(), snapped = null) {
    layer.hidden = !p.chat;
    const words = describe(b) + (snapped ? `. On ${named(snapped)}` : '');
    if (readStep) readStep.textContent = `${words}.`;
    if (layer.hidden) return;
    const c = picture();
    Object.assign(box.style, { left: `${c.x + b.x0 * c.w}px`, top: `${c.y + b.y0 * c.h}px`, width: `${(b.x1 - b.x0) * c.w}px`, height: `${(b.y1 - b.y0) * c.h}px` });
    box.toggleAttribute('data-low', b.y0 < 0.14);
    read.textContent = words;
    // the Style the chat button sits top right, unless the chat is there: then just left of it
    if (way) {
      way.style.right = '';
      const top = c.y + b.y0 * c.h, left = c.x + b.x0 * c.w;
      const under = way.offsetTop + way.offsetHeight > top && way.offsetTop < c.y + b.y1 * c.h && way.offsetLeft + way.offsetWidth > left;
      if (under) way.style.right = `${screen.clientWidth - left + 8}px`;
    }
  }

  /**
   * Puts the chat in box b. On a video the renderer would lay out for upright (resolveOverlay), what you see is
   * written down whole and the layout pinned, so the next draw doesn't move it again.
   * @param {Box} b
   */
  function put(b) {
    const [W, H] = size(), raw = drawnOverlay(), r = resolveOverlay(raw, W, H);
    const pinned = r !== raw ? { ...Object.fromEntries(Object.keys(PORTRAIT_OVERLAY).map((k) => [k, r[k]])), layout: 'landscape' } : {};
    S.overlay = { ...S.overlay, ...pinned, ...placeOf(b) };
    emit('overlay', 'place');
  }
  /** One step you can Undo. @param {Record<string, any>} before */
  function done(before) {
    persist();
    const b = now(), words = describe(b);
    note(`${words}. Your look stays.`, { undo: () => { S.overlay = before; persist(); emit('overlay'); } });
  }

  // ---- the pointer: a mouse, a pen or a finger
  /** @type {{ id: number, grip: Grip, x: number, y: number, start: Box, before: Record<string, any>, moved: boolean, raf: number } | null} */
  let held = null;
  box.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || held) return;
    const grip = /** @type {Grip} */ (/** @type {HTMLElement} */ (e.target).closest('[data-grip]')?.getAttribute('data-grip') || 'move');
    e.preventDefault();
    box.setPointerCapture(e.pointerId);
    box.focus({ preventScroll: true });
    held = { id: e.pointerId, grip, x: e.clientX, y: e.clientY, start: now(), before: { ...S.overlay }, moved: false, raf: 0 };
  });
  box.addEventListener('pointermove', (e) => {
    if (!held || e.pointerId !== held.id) return;
    if (!held.moved && Math.hypot(e.clientX - held.x, e.clientY - held.y) < 4) return;
    held.moved = true;
    box.dataset.dragging = held.grip;
    const c = picture(), h = held;
    const got = drag(h.start, h.grip, (e.clientX - h.x) / c.w, (e.clientY - h.y) / c.h, { snaps: snaps(), snap: !e.altKey });
    cancelAnimationFrame(h.raf);
    h.raf = requestAnimationFrame(() => { put(got.box); paint(got.box, got.snapped); });
  });
  /** @param {PointerEvent} e */
  function letGo(e) {
    if (!held || e.pointerId !== held.id) return;
    const h = held;
    held = null;
    delete box.dataset.dragging;
    if (h.moved) { cancelAnimationFrame(h.raf); requestAnimationFrame(() => { done(h.before); say(describe(now())); }); }
    else if (e.type === 'pointerup' && S.step !== 3) open();
  }
  box.addEventListener('pointerup', letGo);
  box.addEventListener('pointercancel', letGo);
  box.addEventListener('lostpointercapture', letGo);

  // ---- the keys
  /** @type {Record<string, any> | null} */ let burst = null; // the look before a run of key presses: one Undo for all of them
  let quiet = 0;
  box.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey) return;
    if (e.key === 'Escape' && held) {
      e.preventDefault(); S.overlay = held.before; held = null; delete box.dataset.dragging; emit('overlay'); return;
    }
    if (e.key === 'Enter' && S.step !== 3) { e.preventDefault(); open(); return; }
    /** @type {Box | null} */ let b = null;
    if (e.key === 'PageUp' || e.key === 'PageDown') {
      const all = snaps(), cur = now(), here = all.findIndex((s) => ['x0', 'x1', 'y0', 'y1'].every((k) => Math.abs(s.box[k] - cur[k]) < 1e-3));
      const next = all[(here + (e.key === 'PageDown' ? 1 : all.length - (here < 0 ? 0 : 1))) % all.length];
      if (next) b = next.box;
    } else b = nudge(now(), e.key, e.shiftKey);
    if (!b) return;
    e.preventDefault();
    burst ||= { ...S.overlay };
    put(b);
    clearTimeout(quiet);
    const before = burst;
    quiet = window.setTimeout(() => { burst = null; done(before); }, 700);
  });
  box.addEventListener('blur', () => { if (burst) { clearTimeout(quiet); const before = burst; burst = null; done(before); } });

  const ro = new ResizeObserver(() => paint());
  ro.observe(screen);
  p.video.addEventListener('loadedmetadata', () => paint());
  on('overlay', () => { if (!held) paint(); });
  on('chat', () => paint());
  on('me', () => paint());
  paint();
  return { stop: () => { ro.disconnect(); clearTimeout(quiet); } };
}
