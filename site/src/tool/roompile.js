// @ts-check
// Step 2's room, as a thing you can see move: every chatter is a dot that drops into the room and piles up (the
// audience slider adds or takes them away), regulars are the yellow ones, how funny they are is how much they
// bounce, and now and then one of them says something: a bubble as long as their lines run. Reduced motion
// draws the settled pile. Colours: the block's tokens, read from the page's CSS.

import { reduced } from './ui.js';

const R = 5, GAP = 2, MAX_DOTS = 160;

/** @param {HTMLCanvasElement} canvas */
export function roomPile(canvas) {
  const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  /** @type {{ x: number, y: number, vy: number, tx: number, ty: number, reg: boolean, leaving: boolean }[]} */ let dots = [];
  let want = { chatters: 30, regulars: 0.5, humor: 0.6, chars: 30 };
  /** @type {{ i: number, until: number } | null} */ let talk = null;
  let raf = 0, W = 0, H = 0, ink = { a: '', b: '', c: '', d: '', e: '' };

  function fit() {
    const dpr = devicePixelRatio || 1, w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
    if (w && (canvas.width !== w || canvas.height !== h)) { canvas.width = w; canvas.height = h; }
    W = canvas.width / dpr; H = canvas.height / dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cs = getComputedStyle(canvas), v = (/** @type {string} */ k) => cs.getPropertyValue(k).trim();
    ink = { a: v('--chat'), b: v('--card-line'), c: v('--yellow'), d: v('--chat-ink'), e: v('--chat-head') };
  }
  /** Where the k-th dot rests: rows from the floor up, packed like coins. @param {number} k */
  function slot(k) {
    const per = Math.max(1, Math.floor((W - 2 * GAP) / (2 * R + GAP))), row = Math.floor(k / per), col = k % per;
    return { tx: GAP + R + col * (2 * R + GAP) + (row % 2 ? R : 0), ty: H - R - 2 - row * (2 * R + GAP - 2) };
  }
  function settle() {
    const n = Math.min(MAX_DOTS, want.chatters);
    dots = dots.filter((d) => !d.leaving || d.y > -10);
    const staying = dots.filter((d) => !d.leaving);
    for (let k = staying.length; k < n; k++) staying.push({ x: 0, y: -20 - Math.random() * 120, vy: 0, tx: 0, ty: 0, reg: false, leaving: false });
    staying.slice(n).forEach((d) => { d.leaving = true; d.vy = -4 - Math.random() * 3; });
    const keep = staying.slice(0, n), nReg = Math.round(n * Math.min(0.9, 0.15 + want.regulars * 0.6));
    keep.forEach((d, k) => { const s = slot(k); d.tx = s.tx; d.ty = s.ty; if (d.y < -15) d.x = s.tx; d.reg = k % Math.max(1, Math.round(n / Math.max(1, nReg))) === 0 && k / n < 1; });
    dots = [...keep, ...staying.slice(n)];
  }
  function frame(t = 0) {
    raf = 0;
    g.fillStyle = ink.a; g.fillRect(0, 0, W, H);
    const still = reduced();
    let moving = false;
    const bounce = 0.15 + want.humor * 0.55;
    for (const d of dots) {
      if (still) { d.x = d.tx; d.y = d.leaving ? -99 : d.ty; continue; }
      if (d.leaving) { d.y += d.vy; d.vy -= 0.3; moving = true; continue; }
      d.x += (d.tx - d.x) * 0.2;
      d.vy += 0.5; d.y += d.vy;
      if (d.y > d.ty) { d.y = d.ty; d.vy = Math.abs(d.vy) > 1 ? -d.vy * bounce : 0; }
      if (Math.abs(d.vy) > 0.05 || Math.abs(d.y - d.ty) > 0.5 || Math.abs(d.x - d.tx) > 0.5) moving = true;
    }
    for (const d of dots) {
      if (d.y < -R) continue;
      g.beginPath(); g.arc(d.x, d.y, R, 0, Math.PI * 2);
      g.fillStyle = d.reg ? ink.c : ink.b; g.fill();
    }
    // now and then somebody says something, as long as the room's lines run
    const on = dots.filter((d) => !d.leaving);
    if (!still && on.length && (!talk || t > talk.until)) talk = { i: Math.floor(Math.random() * on.length), until: t + 1400 };
    const who = talk && on[talk.i] ? on[talk.i] : still ? on[0] : null;
    if (who) {
      const bw = Math.min(W - 8, 18 + want.chars * 3.2), bx = Math.min(W - bw - 4, Math.max(4, who.x - 10)), by = Math.max(3, who.y - R - 22);
      g.fillStyle = ink.e; g.fillRect(bx, by, bw, 16);
      g.fillStyle = ink.d; for (let x = bx + 5; x < bx + bw - 8; x += 9) g.fillRect(x, by + 7, 6, 2);
    }
    if (!still && (moving || on.length)) raf = requestAnimationFrame(frame);
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(frame); };
  const ro = new ResizeObserver(() => { fit(); settle(); kick(); });
  ro.observe(canvas);
  let seen = false;
  const io = new IntersectionObserver(([e]) => { seen = !!e?.isIntersecting; if (seen) kick(); else { cancelAnimationFrame(raf); raf = 0; } });
  io.observe(canvas);

  return {
    /** @param {{ chatters: number, regulars: number, humor: number, chars: number }} w */
    set(w) {
      want = w;
      canvas.setAttribute('aria-label', `The room: ${w.chatters} chatters, ${Math.round(Math.min(0.9, 0.15 + w.regulars * 0.6) * 100)}% of them regulars.`);
      if (!W) fit();
      settle(); if (seen) kick();
    },
    stop() { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); },
  };
}
