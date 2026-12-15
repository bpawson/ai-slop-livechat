// @ts-check
// A picture that stays put while the block turns under it, then moves to where the next face shows the same thing.
// Try it free on Home: the clip's frame (picture and chat) holds still in the air while the block grinds round to
// Make, and lands as Make's player, so you never lose the moment you were watching. Transform and opacity only.

import { reduced } from './still.js';

const LAND_MS = 420, FADE_MS = 160;

/**
 * Lift a copy of `from` (a frame holding a <video> and maybe a chat <canvas> over it) off the page.
 * @param {HTMLElement} from
 * @returns {{ land: (to: Element | null) => void } | null}
 */
export function hold(from) {
  if (reduced()) return null;
  const video = from.querySelector('video'), over = from.querySelector('canvas');
  const r = from.getBoundingClientRect();
  if (!video || video.readyState < 2 || !r.width) return null;
  const dpr = Math.min(2, devicePixelRatio || 1);
  const snap = document.createElement('canvas');
  snap.className = 'held';
  snap.width = Math.round(r.width * dpr); snap.height = Math.round(r.height * dpr);
  const g = /** @type {CanvasRenderingContext2D} */ (snap.getContext('2d'));
  try {
    g.drawImage(video, 0, 0, snap.width, snap.height);
    if (over) g.drawImage(over, 0, 0, snap.width, snap.height);
  } catch { return null; }   // a picture we may not read: no copy, just the turn
  Object.assign(snap.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  snap.setAttribute('aria-hidden', 'true');
  document.body.append(snap);
  return {
    land(to) {
      if (!to || !to.getBoundingClientRect().width) { fade(); return; }
      // the target is read again every frame: the face is still settling (its loading line goes, a notice comes)
      // while the picture flies, and it has to land where the player ends up, not where it was at the start
      const t0 = performance.now();
      const step = (/** @type {number} */ now) => {
        const p = Math.min(1, (now - t0) / LAND_MS), e = 1 - (1 - p) ** 3, t = to.getBoundingClientRect();
        snap.style.transform = `translate(${(t.left - r.left) * e}px, ${(t.top - r.top) * e}px) scale(${1 + (t.width / r.width - 1) * e}, ${1 + (t.height / r.height - 1) * e})`;
        if (p < 1) requestAnimationFrame(step); else { snap.dataset.landed = ''; fade(); }
      };
      requestAnimationFrame(step);
    },
  };
  function fade() {
    snap.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS, fill: 'forwards' }).finished.then(() => snap.remove(), () => snap.remove());
  }
}
