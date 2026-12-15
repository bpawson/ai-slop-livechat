// memefx core: the stage every transition plays on.
// No dependencies. Everything that moves is a Web Animations API animation of
// transform / opacity (a few wipes animate clip-path), so it runs on the compositor and is
// seekable frame by frame for recordings (see clock below).

// ---------- tiny seeded random ----------
export function rng(seed) {
  let s = (seed >>> 0) || 1;
  const r = () => {
    s |= 0; s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  r.range = (a, b) => a + (b - a) * r();
  r.int = (a, b) => Math.floor(a + (b - a + 1) * r());
  r.pick = (arr) => arr[Math.floor(r() * arr.length)];
  r.seed = seed;
  return r;
}

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
export const easeOut = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
export const easeIn = (t) => Math.pow(clamp(t, 0, 1), 3);
export const easeInOut = (t) => { t = clamp(t, 0, 1); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
export const easeOutBack = (t, k = 1.7) => { t = clamp(t, 0, 1) - 1; return 1 + (k + 1) * t * t * t + k * t * t; };

// ---------- the clock (live, or manual for frame-exact recordings) ----------
// clock.manual = true makes every new run start paused; clock.seek(ms) moves every
// run to that time (cues fire, the run finishes when ms >= its length).
const runs = new Set();
export const clock = {
  manual: false,
  seek(ms) {
    for (const run of [...runs]) run.seek(ms);
  },
  get running() { return runs.size; },
  get length() { let m = 0; for (const r of runs) m = Math.max(m, r.stage.total); return m; },
};

// ---------- reduced motion ----------
export function prefersReducedMotion() {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}

// ---------- inline style save / restore ----------
// The exact style attribute is put back afterwards (not property by property, which would
// re-serialize it), so a screen leaves a run byte-for-byte as it came in.
function saveStyle(el) { return { el, style: el.getAttribute('style') }; }
function restoreStyle(saved) {
  if (saved.style === null) saved.el.removeAttribute('style'); else saved.el.setAttribute('style', saved.style);
}

const isPositioned = (cs) => cs.position !== 'static';

// is el (or an ancestor) position: fixed?
function inFixed(el) {
  for (let a = el; a && a !== document.documentElement; a = a.parentElement) if (getComputedStyle(a).position === 'fixed') return true;
  return false;
}

// Hold the page still during a run: absorb wheel, touch and scroll-key scrolling (not inside
// form fields), give it all back on cleanup.
const SCROLL_KEYS = new Set([' ', 'PageUp', 'PageDown', 'End', 'Home', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
let holds = 0, releaseHold = null;
function holdScroll() {
  if (holds++ === 0) {
    const stop = (e) => { if (e.cancelable) e.preventDefault(); };
    const key = (e) => { const t = e.target; if (SCROLL_KEYS.has(e.key) && !(t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)))) e.preventDefault(); };
    const o = { passive: false, capture: true };
    window.addEventListener('wheel', stop, o); window.addEventListener('touchmove', stop, o); window.addEventListener('keydown', key, o);
    releaseHold = () => { window.removeEventListener('wheel', stop, o); window.removeEventListener('touchmove', stop, o); window.removeEventListener('keydown', key, o); };
  }
  let done = false;
  return () => { if (done) return; done = true; if (--holds === 0 && releaseHold) { releaseHold(); releaseHold = null; } };
}

// the visible box left after every clipping ancestor (null if nothing clips)
function ancestorClip(el) {
  let r = null;
  for (let a = el.parentElement; a && a !== document.body && a !== document.documentElement; a = a.parentElement) {
    const cs = getComputedStyle(a);
    if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
      const b = a.getBoundingClientRect();
      const bl = parseFloat(cs.borderLeftWidth) || 0, bt = parseFloat(cs.borderTopWidth) || 0;
      const br = parseFloat(cs.borderRightWidth) || 0, bb = parseFloat(cs.borderBottomWidth) || 0;
      const box = { left: b.left + bl, top: b.top + bt, right: b.right - br, bottom: b.bottom - bb };
      r = r ? { left: Math.max(r.left, box.left), top: Math.max(r.top, box.top), right: Math.min(r.right, box.right), bottom: Math.min(r.bottom, box.bottom) } : box;
    }
  }
  return r;
}

// Put `el` exactly over a viewport rect, correcting for whatever containing block it ends up in.
function placeOver(el, rect, abs = true) {
  el.style.setProperty('position', abs ? 'absolute' : 'fixed', 'important');
  el.style.setProperty('margin', '0', 'important');
  el.style.setProperty('box-sizing', 'border-box', 'important');
  el.style.setProperty('left', '0px', 'important');
  el.style.setProperty('top', '0px', 'important');
  el.style.setProperty('right', 'auto', 'important');
  el.style.setProperty('bottom', 'auto', 'important');
  el.style.setProperty('width', rect.width + 'px', 'important');
  el.style.setProperty('height', rect.height + 'px', 'important');
  const r = el.getBoundingClientRect();
  el.style.setProperty('left', (rect.left - r.left) + 'px', 'important');
  el.style.setProperty('top', (rect.top - r.top) + 'px', 'important');
}

function div(cls, css = '') {
  const d = document.createElement('div');
  if (cls) d.className = cls;
  if (css) d.style.cssText = css;
  return d;
}

// keyframes from a sampler: f(tMs) -> {transform, opacity, ...}; one frame per `step` ms.
export function sample(total, f, step = 1000 / 60) {
  const n = Math.max(2, Math.ceil(total / step) + 1);
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const t = Math.min(total, i * step);
    const k = f(t);
    k.offset = total ? t / total : i / (n - 1);
    out[i] = k;
  }
  out[0].offset = 0; out[n - 1].offset = 1;
  return out;
}

// keyframes from explicit [tMs, props] pairs (props are held/interpolated between)
export function at(total, pairs, easing) {
  const kf = pairs.map(([t, p]) => ({ ...p, offset: clamp(t / total, 0, 1) }));
  if (kf[0].offset > 0) kf.unshift({ ...pairs[0][1], offset: 0 });
  if (kf[kf.length - 1].offset < 1) kf.push({ ...pairs[pairs.length - 1][1], offset: 1 });
  if (easing) kf.forEach((k, i) => { if (i < kf.length - 1 && !k.easing) k.easing = easing; });
  return kf;
}

// ---------- the stage ----------
// Measures the "from" screen, puts the "to" screen over it, and gives the effect an
// overlay (above both) and a back layer (behind both) at the same rect.
export function makeStage(fromEl, toEl, opts = {}) {
  const saved = [saveStyle(fromEl), saveStyle(toEl)];
  const anims = [];
  const cues = [];
  const extras = [];
  let overlay = null, back = null, destroyed = false;
  // Put everything back and land on the end state. Safe to call any number of times, from
  // anywhere (finished run, interrupted run, failed setup, watchdog).
  const destroy = () => {
    if (destroyed) return; destroyed = true;
    for (const c of cues) if (!c.done) { c.done = true; try { c.fn(); } catch (e) { console.error(e); } }
    for (const fn of extras) { try { fn(); } catch (e) { console.error(e); } }
    // swap in the same task as cancelling, so there is never a frame in between
    for (const a of anims) { try { a.cancel(); } catch {} }
    try { restoreStyle(saved[0]); restoreStyle(saved[1]); } catch (e) { console.error(e); }
    if (opts.hideFrom !== false) fromEl.hidden = true;
    toEl.hidden = false;
    if (overlay) overlay.remove();
    if (back) back.remove();
  };
  try {
    const rect0 = fromEl.getBoundingClientRect();
    const rect = { left: rect0.left, top: rect0.top, width: rect0.width, height: rect0.height };
    const W = Math.max(1, rect.width), H = Math.max(1, rect.height);

    // the "to" screen: show it, absolutely over the "from" rect if it isn't already there
    const toCS = getComputedStyle(toEl);
    if (!isPositioned(toCS) || toCS.position === 'sticky' || toCS.position === 'relative') {
      toEl.style.setProperty('position', 'absolute', 'important');
    }
    toEl.hidden = false;
    if (getComputedStyle(toEl).display === 'none') toEl.style.setProperty('display', 'block', 'important');
    const tr = toEl.getBoundingClientRect();
    if (Math.abs(tr.left - rect.left) > 0.5 || Math.abs(tr.top - rect.top) > 0.5 ||
        Math.abs(tr.width - W) > 0.5 || Math.abs(tr.height - H) > 0.5) {
      placeOver(toEl, rect);
      toEl.style.setProperty('overflow', 'hidden', 'important');
    }

    // overlay above everything, in document coordinates (so a scroll mid-run keeps it glued on)
    overlay = div('memefx-overlay', 'position:absolute;pointer-events:auto;overflow:visible;z-index:2147483000;contain:layout style;');
    overlay.setAttribute('aria-hidden', 'true');
    document.body.appendChild(overlay);
    // screens fixed to the window get a window-fixed overlay (else a scroll would slide it off them)
    const fixed = opts.fixed ?? (inFixed(fromEl) || inFixed(toEl));
    placeOver(overlay, rect, !fixed);
    overlay.style.setProperty('overflow', 'visible', 'important');
    // clip the overlay the way the screens are clipped (any ancestor with overflow other than visible)
    const clipR = ancestorClip(fromEl);
    if (clipR) {
      const x0 = clipR.left - rect.left, y0 = clipR.top - rect.top, x1 = clipR.right - rect.left, y1 = clipR.bottom - rect.top;
      overlay.style.setProperty('clip-path', `polygon(${x0}px ${y0}px, ${x1}px ${y0}px, ${x1}px ${y1}px, ${x0}px ${y1}px)`, 'important');
    }

    // back layer: same stacking context as the screens, painted under them
    if (opts.back !== false) {
      back = div('memefx-back', 'position:absolute;pointer-events:none;opacity:0;');
      back.setAttribute('aria-hidden', 'true');
      const parent = fromEl.parentNode;
      let anchor = fromEl;
      if (toEl.parentNode === parent && (fromEl.compareDocumentPosition(toEl) & Node.DOCUMENT_POSITION_PRECEDING)) anchor = toEl;
      parent.insertBefore(back, anchor);
      placeOver(back, rect);
    }

    // (no paint happens until the effect's first keyframe, which hides toEl as it needs)

    if (opts.holdScroll !== false) extras.push(holdScroll());
    let total = 0;

    const stage = {
      fromEl, toEl, overlay, back, rect, W, H, opts,
      // local helpers
      div(cls, css, parent = overlay) { const d = div(cls, css); parent.appendChild(d); return d; },
      el(tag, css, parent = overlay) { const d = document.createElement(tag); if (css) d.style.cssText = css; parent.appendChild(d); return d; },
      setTotal(ms) { total = ms; },
      get total() { return total; },
      // animate el with keyframes spanning the whole run (offsets 0..1 of total)
      anim(el, keyframes) {
        const a = el.animate(keyframes, { duration: total, fill: 'both', easing: 'linear' });
        anims.push(a);
        return a;
      },
      cue(ms, fn) { cues.push({ ms, fn, done: false }); },
      // order the two screens: 'to' on top (reveals) or 'from' on top (break-aways)
      order(top) {
        for (const [el, z] of [[fromEl, top === 'from' ? 3 : 2], [toEl, top === 'to' ? 3 : 2]]) {
          if (!isPositioned(getComputedStyle(el))) el.style.setProperty('position', 'relative', 'important');
          el.style.setProperty('z-index', String(z), 'important');
        }
        if (back) back.style.setProperty('z-index', '1', 'important');
      },
      face(el) {
        el.style.setProperty('backface-visibility', 'hidden', 'important');
        el.style.setProperty('-webkit-backface-visibility', 'hidden', 'important');
        el.style.setProperty('transform-origin', '50% 50%', 'important');
      },
      onCleanup(fn) { extras.push(fn); },
      destroy,
    };
    stage._internal = { anims, cues };
    return stage;
  } catch (e) { destroy(); throw e; }
}

// Run a built stage: start (or pause for manual clock), fire cues, finish, clean up.
export function runStage(stage) {
  const { anims, cues } = stage._internal;
  const total = stage.total;
  let resolve;
  const done = new Promise((r) => { resolve = r; });
  let finished = false;
  const timers = [];

  const fireUpTo = (ms) => {
    for (const c of cues) if (!c.done && c.ms <= ms) { c.done = true; try { c.fn(); } catch (e) { console.error(e); } }
  };
  const cleanup = () => {
    if (finished) return; finished = true;
    runs.delete(run);
    timers.forEach(clearTimeout);
    try { stage.destroy(); } finally { resolve(); }
  };
  const run = {
    stage,
    seek(ms) {
      for (const a of anims) { a.pause(); a.currentTime = Math.min(ms, total); }
      fireUpTo(ms);
      if (ms >= total) cleanup();
    },
    finish: cleanup,
  };
  runs.add(run);
  stage.run = run;

  if (clock.manual) {
    for (const a of anims) { a.pause(); a.currentTime = 0; }
    fireUpTo(0);
  } else {
    const t0 = performance.now();
    for (const c of cues) {
      if (c.ms <= 0) fireUpTo(0);
      else timers.push(setTimeout(() => fireUpTo(performance.now() - t0 + 1), c.ms));
    }
    timers.push(setTimeout(cleanup, total + 2000)); // watchdog: force-clean if an animation stalls or is dropped
    if (anims.length) Promise.all(anims.map((a) => a.finished)).then(cleanup, () => {});
    else timers.push(setTimeout(cleanup, total));
  }
  return { done, run };
}

// Instant cut (reduced motion, or an unknown name).
export function cut(fromEl, toEl, opts = {}) {
  toEl.hidden = false;
  if (opts.hideFrom !== false) fromEl.hidden = true;
}

// pause / resume any <video> inside an element (for freeze frames)
export function freezeVideos(el) {
  const vids = [...el.querySelectorAll('video')];
  if (el.tagName === 'VIDEO') vids.push(el);
  const was = vids.map((v) => !v.paused);
  vids.forEach((v) => { v.dataset.memefxFrozen = '1'; try { v.pause(); } catch {} });
  return () => vids.forEach((v, i) => { delete v.dataset.memefxFrozen; if (was[i]) v.play().catch(() => {}); });
}

// ---------- shared bits for the simpler effects ----------
// A hard cut at `ms`: "to" appears, "from" disappears, in the same frame.
export function hardCut(st, ms) {
  const T = st.total, e = 0.5;
  st.anim(st.toEl, at(T, [[0, { opacity: 0 }], [ms - e, { opacity: 0 }], [ms, { opacity: 1 }]]));
  st.anim(st.fromEl, at(T, [[0, { opacity: 1 }], [ms - e, { opacity: 1 }], [ms, { opacity: 0 }]]));
}

// decaying camera shake: returns [x, y] px at time t (ms) for a hit at t0
export function shakeAt(t, t0, amp = 10, len = 260, hz = 28, ph = 0) {
  const k = t - t0;
  if (k < 0 || k > len) return [0, 0];
  const d = Math.pow(1 - k / len, 2) * amp;
  return [Math.sin(k / 1000 * 2 * Math.PI * hz + ph) * d, Math.cos(k / 1000 * 2 * Math.PI * hz * 1.3 + ph * 2) * d * 0.7];
}

// a text/box layer in the overlay, invisible until animated
export function layer(st, html, css) {
  const d = st.div('', 'position:absolute;opacity:0;' + css);
  d.innerHTML = html;
  return d;
}

// held values that change instantly: changes = [[ms, value], ...] for one property
export function steps(total, prop, first, changes) {
  const kf = [{ [prop]: first, offset: 0 }];
  let cur = first;
  for (const [ms, v] of changes.filter(([ms]) => ms > 0 && ms < total).sort((a, b) => a[0] - b[0])) {
    kf.push({ [prop]: cur, offset: Math.max(0, ms - 0.5) / total }, { [prop]: v, offset: ms / total });
    cur = v;
  }
  kf.push({ [prop]: cur, offset: 1 });
  return kf;
}
