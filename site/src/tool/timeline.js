// @ts-check
// The strip under the player: how busy chat is at each moment (bars, the loudest in yellow), real viewers (light
// ticks), pinned lines (a striped band along the top), the best bit (a star) and the playhead. Its colours are the
// block's own tokens, read from the page's CSS. Click or drag to seek; it's a slider for the
// keyboard (arrows 5 s, Shift 1 s, Page keys 30 s, Home, End). Under it, the running jokes as buttons that jump
// to their next beat.

import { perSecond } from './moments.js';
import { h, mmss, say } from './ui.js';

/** The block's tokens (src/styles), as canvas colours. @param {Element} el */
function inks(el) {
  const cs = getComputedStyle(el), v = (/** @type {string} */ k) => cs.getPropertyValue(k).trim();
  return { bg: v('--chat'), bar: v('--card-line'), hot: v('--yellow'), real: v('--chat-ink'), pin: v('--paint'), head: v('--chat-ink') };
}

/**
 * @param {HTMLElement} root  [data-timeline] holds a <canvas>, [data-jokes]
 * @param {import('./player.js').Player} p
 */
export function timeline(root, p) {
  const canvas = /** @type {HTMLCanvasElement} */ (root.querySelector('canvas'));
  const jokes = /** @type {HTMLElement} */ (root.querySelector('[data-jokes]'));
  const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  /** @type {any} */ let chat = null;
  /** @type {number[]} */ let bins = [];
  /** @type {number | null} */ let star = null;
  let INK = inks(root);

  const dur = () => p.duration() || chat?.duration || 0;
  function fit() {
    const w = Math.max(100, Math.round(canvas.clientWidth * devicePixelRatio)), hh = Math.round(canvas.clientHeight * devicePixelRatio);
    if (canvas.width !== w || canvas.height !== hh) { canvas.width = w; canvas.height = hh; }
  }
  function paint(t = p.now()) {
    fit();
    const W = canvas.width, H = canvas.height, D = dur();
    g.fillStyle = INK.bg; g.fillRect(0, 0, W, H);
    if (!D) return;
    const x = (/** @type {number} */ s) => (s / D) * W;
    const top = Math.max(1, ...bins), bw = Math.max(1, W / Math.max(1, bins.length));
    bins.forEach((v, i) => {
      const bh = Math.round((v / top) * (H - 8));
      g.fillStyle = v / top > 0.7 ? INK.hot : INK.bar;
      g.fillRect(Math.floor(i * bw), H - bh, Math.ceil(bw) - (bw > 3 ? 1 : 0), bh);
    });
    g.fillStyle = INK.real;
    for (const m of chat?.messages || []) if (m.kind === 'real') g.fillRect(Math.round(x(m.t)) - 1, 0, 3, H * 0.45);
    g.fillStyle = INK.pin;
    const band = 4 * devicePixelRatio;
    for (const pin of chat?.pinned || []) for (let px = x(pin.t_start); px < x(pin.t_end); px += 3 * band) g.fillRect(px, 0, Math.min(2 * band, x(pin.t_end) - px), band);
    if (star !== null) {
      g.fillStyle = INK.hot; g.font = `${Math.round(H * 0.5)}px Arial`; g.textAlign = 'center'; g.textBaseline = 'top';
      g.fillText('★', x(star), 2);
    }
    g.fillStyle = INK.head; g.fillRect(Math.round(x(t)) - 1, 0, 2 * devicePixelRatio, H);
    canvas.setAttribute('aria-valuemax', String(Math.round(D)));
    canvas.setAttribute('aria-valuenow', String(Math.round(t)));
    canvas.setAttribute('aria-valuetext', `${mmss(t)} of ${mmss(D)}`);
  }

  /** @param {PointerEvent} e */
  const seekAt = (e) => { const r = canvas.getBoundingClientRect(); p.seek(((e.clientX - r.left) / r.width) * dur()); };
  canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); seekAt(e); });
  canvas.addEventListener('pointermove', (e) => { if (canvas.hasPointerCapture(e.pointerId)) seekAt(e); });
  canvas.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 1 : 5, t = p.now();
    const to = { ArrowLeft: t - step, ArrowRight: t + step, ArrowDown: t - step, ArrowUp: t + step, PageUp: t + 30, PageDown: t - 30, Home: 0, End: dur() }[e.key];
    if (to === undefined) return;
    e.preventDefault(); e.stopPropagation(); p.seek(to);
  });
  p.on(paint);
  const ro = new ResizeObserver(() => { INK = inks(root); paint(); });
  ro.observe(canvas);

  function renderJokes() {
    const D = dur();
    const bits = (chat?.plan?.bits || []).map((/** @type {any} */ b) => ({ name: String(b.bit || '').replace(/\s*#\d+$/, ''), beats: (b.beats || []).map((/** @type {any} */ x) => x.t).filter((/** @type {number} */ t) => Number.isFinite(t) && t < D) }))
      .filter((/** @type {any} */ b) => b.name && b.beats.length);
    jokes.hidden = !bits.length;
    jokes.replaceChildren(...(bits.length ? [h('span.mk-jk-h', null, 'Running jokes:')] : []), ...bits.map((/** @type {any} */ b) => h('button.mk-chip', { type: 'button', onclick: () => {
      const next = b.beats.find((/** @type {number} */ t) => t > p.now() + 0.5) ?? b.beats[0];
      p.seek(next); say(`${b.name}, at ${mmss(next)}.`);
    } }, b.name, h('small', null, ` ${b.beats.length} beat${b.beats.length === 1 ? '' : 's'}`))));
  }

  return {
    /** @param {any} c */
    setChat(c) { chat = c; bins = c ? perSecond(c.messages, Math.max(1, dur())) : []; renderJokes(); paint(); },
    /** @param {number | null} t */
    setStar(t) { star = t; paint(); },
    get star() { return star; },
    paint,
    stop: () => ro.disconnect(),
  };
}
