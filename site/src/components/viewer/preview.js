// @ts-check
// "See it in chat": while a viewer types, their line sits at the bottom of a small AI SLOP LIVECHAT panel drawn by
// the real renderer, with the real-viewer ✅, so they see what they're making. The AI lines are the creator's own
// (page.preview, from their newest published chat), else a sample. The renderer loads only once the form is near
// the screen. Motion answers typing and nothing else: the line slides in once.

import { reduced } from '../block/still.js';

/** @typedef {{ style?: string, label?: string, overlay?: object, lines: { user: string, text: string, avatar?: string, role?: string }[] }} Source */

const HEX = /^#[0-9a-f]{6}$/i;
/** @type {Source} */
const SAMPLE = { style: 'brainrot', label: 'Brain-rot', lines: [
  { user: 'theDeluluLord', text: 'bro see em?', avatar: '#ff5722' },
  { user: 'sigmaMain420', text: 'it’s always ohio pathing', avatar: '#795548' },
  { user: 'mogger.gamer', text: 'mid? no wait that was actually tuff', avatar: '#3f51b5' },
  { user: 'tuff.gremlin', text: 'loot on ground, free dopamine', avatar: '#03a9f4', role: 'member' },
  { user: 'CrustyGod', text: 'rope climb supremacy', avatar: '#9c27b0' },
  { user: 'bombardiroKid36', text: 'called it called it', avatar: '#4caf50' },
  { user: 'ratio_demon', text: 'LETS GOOO', avatar: '#e91e63' },
] };
const YOU_AT = 30, SLIDE_MS = 320;

/**
 * @param {HTMLElement} wrap  holds a <canvas>
 * @param {{ name: HTMLInputElement, text: HTMLTextAreaElement }} fields
 * @param {Source | undefined} given
 * @returns {() => void} stop
 */
export function preview(wrap, fields, given) {
  const canvas = /** @type {HTMLCanvasElement | null} */ (wrap.querySelector('canvas'));
  if (!canvas) return () => {};
  const src = given?.lines && given.lines.length >= 3 ? given : SAMPLE;
  let started = false, stopped = false, raf = 0, ro = /** @type {ResizeObserver | null} */ (null), ov = /** @type {any} */ (null);
  const off = () => { io?.disconnect(); fields.name.form?.removeEventListener('focusin', start); };
  const start = () => {
    if (started) return;
    started = true; off();
    import('../chat/overlay.js').then(({ ChatOverlay }) => { if (!stopped) run(ChatOverlay); }).catch(() => { wrap.hidden = true; });
  };
  const io = 'IntersectionObserver' in window ? new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) start(); }, { rootMargin: '240px 0px' }) : null;
  if (io) io.observe(wrap); else start();
  fields.name.form?.addEventListener('focusin', start);

  /** @param {any} ChatOverlay */
  async function run(ChatOverlay) {
    const cv = /** @type {HTMLCanvasElement} */ (canvas), ctx = /** @type {CanvasRenderingContext2D} */ (cv.getContext('2d'));
    const crowd = src.lines.map((l) => ({ name: l.user, role: l.role === 'member' || l.role === 'mod' ? l.role : 'viewer', ...(HEX.test(l.avatar || '') ? { avatar: l.avatar } : {}) }));
    const messages = src.lines.map((l, i) => ({ t: 2 + i * 2, user: l.user, text: l.text, kind: 'ai' }));
    const chat = { style: src.style, label: src.label, crowd,
      messages: [...messages, { t: YOU_AT, user: 'you', text: 'typing...', kind: 'real' }] };
    ov = new ChatOverlay(chat, { ...(src.overlay || {}), layout: 'landscape', side: 'left', width: 1, top: 0, bottom: 1, margin: 0, radius: 0,
      animate: true, anim: 'scroll', anim_ms: SLIDE_MS, timestamps: false, fade_top: true, label: 'AI SLOP LIVECHAT', sublabel: 'Preview, AI-generated' });
    const YOU = ov.msgs.length - 1, S = { shown: false, t0: 0 };
    if (HEX.test(ov.o.panel_color || '')) wrap.style.background = ov.o.panel_color;
    const size = () => {
      const dpr = Math.min(2, devicePixelRatio || 1), r = wrap.getBoundingClientRect();
      const W = Math.max(1, Math.round(r.width * dpr)), H = Math.max(1, Math.round(r.height * dpr));
      if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
      ov.o.font_scale = (13.5 * dpr) * 1080 / ((ov.o.text_size || 21) * Math.min(W, H)); // about 13.5 CSS px, as on the watch page
      ov.resize(W, H, true);
    };
    const sync = () => {
      const n = fields.name.value.trim().slice(0, 22), m = fields.text.value.trim(), row = ov.msgs[YOU], who = n || 'you';
      if (row.user !== who) { ov.roles[who] = { name: who, role: 'real', avatar: '#c99a1e' }; row.user = who; }
      row.text = m || 'typing...';
      ov.rows.delete(YOU); // rows are cached by index: measure only this one again
      return !!(n || m);
    };
    const paint = (/** @type {number} */ t) => { ctx.clearRect(0, 0, cv.width, cv.height); ov.draw(ctx, t); };
    const still = () => paint(S.shown ? YOU_AT + 5 : YOU_AT - 1);
    const update = () => {
      const has = sync(), slide = has && !S.shown;
      S.shown = has;
      cancelAnimationFrame(raf); raf = 0;
      if (!slide || reduced()) { still(); return; }
      S.t0 = performance.now();
      const step = (/** @type {number} */ now) => { const p = Math.min(1, (now - S.t0) / SLIDE_MS); paint(YOU_AT + p * (SLIDE_MS / 1000)); raf = p < 1 ? requestAnimationFrame(step) : 0; };
      raf = requestAnimationFrame(step);
    };
    fields.text.addEventListener('input', update);
    fields.name.addEventListener('input', update);
    await ov.ready();
    if (stopped) return;
    size();
    S.shown = sync(); // a remembered name is already there: no entrance for it
    still();
    ro = new ResizeObserver(() => { size(); if (!raf) still(); });
    ro.observe(wrap);
  }

  return () => { stopped = true; off(); cancelAnimationFrame(raf); ro?.disconnect(); ov?.destroy?.(); };
}
