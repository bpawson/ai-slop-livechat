// @ts-check
// The hype map under the watch page's video: the chat's loudness over the whole video (hype.js), a mark on each of
// the loudest moments and on every real viewer comment. The marks are buttons, one tab stop (the arrow keys, Home
// and End walk them); a click anywhere else on the strip seeks there. Two marks of a kind closer than a 26 px
// target merge into one that says how many. Nothing is drawn while the strip is off screen or the time is still.

import { hypeOf } from './hype.js';
import { h } from '../account/ui.js';

const NS = 'http://www.w3.org/2000/svg';

/**
 * @param {HTMLElement} strip  an empty, hidden element
 * @param {any} chat
 * @param {{ fmt: (t: number) => string, jump: (t: number, say?: string) => void }} o  fmt: chat time -> "1:23" on the video
 * @returns {{ update: (t: number, playing: boolean) => void } | null}
 */
export function hypeMap(strip, chat, { fmt, jump }) {
  if ((chat?.messages || []).length < 3) return null;
  const H = hypeOf(chat);
  const svg = (/** @type {string} */ cls) => { const s = document.createElementNS(NS, 'svg'); s.setAttribute('class', `hm-svg ${cls}`); s.setAttribute('aria-hidden', 'true'); s.setAttribute('preserveAspectRatio', 'none');
    for (const k of ['area', 'line']) { const p = document.createElementNS(NS, 'path'); p.setAttribute('class', `hm-${k}`); s.append(p); } return s; };
  const time = h('span', { class: 'hm-time' }, '0:00');
  const played = h('div', { class: 'hm-played', 'aria-hidden': 'true' }, svg(''));
  const head = h('i', { class: 'hm-head', 'aria-hidden': 'true' });
  const tip = h('div', { class: 'hm-tip', 'aria-hidden': 'true', hidden: true });
  const track = h('div', { class: 'hm-track', role: 'group', 'aria-label': 'Chat hype map: jump to the loudest moments and to real ✅ comments' }, svg(''), played, head, tip);
  strip.replaceChildren(h('div', { class: 'hm-chip', 'aria-hidden': 'true' }, h('b', {}, 'Replay'), time), track);
  const marks = [...H.peaks.map((p) => ({ t: p.t, at: p.at, kind: 'peak', text: p.why })),
    ...H.reals.map((r) => ({ t: Math.max(0, r.t - 1), at: r.t, kind: 'real', text: `${r.user} ✅ “${r.text}”` }))].sort((a, b) => a.at - b.at);
  const label = (/** @type {typeof marks[0]} */ m, more = 0) => `Jump to ${fmt(m.t)}: ${m.text}${more ? ` (and ${more} more here)` : ''}`;
  const btns = marks.map((m, i) => {
    const b = h('button', { type: 'button', class: `hm-mark ${m.kind}`, tabindex: i === 0 ? '0' : '-1' },
      h('span', { 'aria-hidden': 'true' }, m.kind === 'peak' ? '▲' : ''));
    b.style.setProperty('--x', (m.at / Math.max(1, H.n - 1)).toFixed(4));
    b.addEventListener('click', (e) => { e.stopPropagation(); jump(m.t, label(m).replace(/^Jump to/, 'Jumped to')); });
    const show = () => {
      const more = Number(b.dataset.n || 1) - 1;
      tip.textContent = `${fmt(m.t)}, ${m.text}${more ? ` (+${more})` : ''}`; tip.hidden = false;
      tip.style.setProperty('--tx', `${Math.round(b.getBoundingClientRect().left + b.offsetWidth / 2 - track.getBoundingClientRect().left)}px`);
    };
    b.addEventListener('pointerenter', show); b.addEventListener('focus', show);
    b.addEventListener('pointerleave', () => { if (document.activeElement !== b) tip.hidden = true; });
    b.addEventListener('blur', () => { tip.hidden = true; });
    track.append(b);
    return b;
  });
  track.addEventListener('keydown', (e) => {
    const on = btns.filter((b) => !b.hidden), i = on.indexOf(/** @type {HTMLElement} */ (document.activeElement));
    const j = /** @type {Record<string, number>} */ ({ ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: on.length - 1 })[e.key];
    if (i < 0 || j === undefined) return;
    e.preventDefault();
    const k = Math.max(0, Math.min(on.length - 1, j));
    on[i].tabIndex = -1; on[k].tabIndex = 0; on[k].focus();
  });
  track.addEventListener('click', (e) => { const r = track.getBoundingClientRect(); jump(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * H.n); });

  // the curve, once per size (sqrt lifts the quiet parts so the shape reads at 50 px tall)
  const lvl = (/** @type {number} */ t) => Math.sqrt(H.dens[Math.max(0, Math.min(H.n - 1, Math.round(t)))] || 0);
  let last = NaN, visible = true;
  function draw() {
    const w = Math.max(1, track.clientWidth), hgt = Math.max(1, track.clientHeight), top = 9, base = hgt - 13, amp = base - top;
    const X = (/** @type {number} */ t) => (t / Math.max(1, H.n - 1)) * w, Y = (/** @type {number} */ t) => base - lvl(t) * amp;
    const step = Math.max(1, Math.ceil(H.n / w));
    let line = '';
    for (let i = 0; i < H.n; i += step) line += `${line ? 'L' : 'M'}${X(i).toFixed(1)},${Y(i).toFixed(1)}`;
    for (const s of strip.querySelectorAll('.hm-svg')) {
      s.setAttribute('viewBox', `0 0 ${w} ${hgt}`);
      /** @type {Element} */ (s.querySelector('.hm-area')).setAttribute('d', `${line}L${w},${base}L0,${base}Z`);
      /** @type {Element} */ (s.querySelector('.hm-line')).setAttribute('d', line);
    }
    /** @type {Record<string, number>} */ const lastX = { peak: -99, real: -99 };
    /** @type {Record<string, { b: HTMLElement, m: typeof marks[0], n: number }>} */ const lead = {};
    btns.forEach((b, i) => {
      const m = marks[i], x = X(m.at);
      b.style.top = `${Math.round(m.kind === 'peak' ? Math.max(-6, Y(m.at) - 14) : base - 6)}px`;
      const merge = x - lastX[m.kind] < 26;
      b.hidden = merge;
      if (merge) { const L = lead[m.kind]; L.n++; L.b.dataset.n = String(L.n); L.b.setAttribute('aria-label', label(L.m, L.n - 1)); if (m.kind === 'real') /** @type {Element} */ (L.b.firstChild).textContent = String(L.n); return; }
      lastX[m.kind] = x; lead[m.kind] = { b, m, n: 1 };
      delete b.dataset.n; b.setAttribute('aria-label', label(m));
      if (m.kind === 'real') /** @type {Element} */ (b.firstChild).textContent = '';
    });
    if (!btns.some((b) => !b.hidden && b.tabIndex === 0)) { btns.forEach((b) => { b.tabIndex = -1; }); const f = btns.find((b) => !b.hidden); if (f) f.tabIndex = 0; }
    last = NaN;
  }
  new ResizeObserver(draw).observe(track);
  if ('IntersectionObserver' in window) new IntersectionObserver((es) => { visible = es.some((e) => e.isIntersecting); last = NaN; }).observe(strip);
  strip.hidden = false;
  draw();
  return {
    update(t, playing) {
      if (!visible || t === last) return;
      last = t;
      const x = Math.max(0, Math.min(1, t / H.n));
      head.style.transform = `translateX(${(x * track.clientWidth).toFixed(1)}px)`;
      played.style.clipPath = `inset(0 ${((1 - x) * 100).toFixed(2)}% 0 0)`;
      const s = fmt(t);
      if (time.textContent !== s) time.textContent = s;
      strip.classList.toggle('paused', !playing);
    },
  };
}
