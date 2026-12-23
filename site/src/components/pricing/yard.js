// @ts-check
// The brick yard under the price calculator: one tower per bucket (Free and each pack), ten minutes to a row, each
// brick one minute. The video's minutes pour in as bricks: the first run black, every run after it grey, so you can
// count how many times a pack holds the video. What doesn't fit tumbles off the top and lies in front. Every brick
// is where the maths puts it; the falling is only how it gets there. With less motion they're simply there.
//
//   const y = yard(listEl);  y.set(buckets, costS);  y.stop();

import { reduced } from '../block/still.js';

const COLS = 10, HEAP = 4 * COLS, G = 2600, BOUNCE = 0.28, POUR_MS = 650, SPILL_MS = 760;

/** @typedef {import('./cost.js').Bucket} Bucket */
/** @typedef {{ y: number, vy: number, a: number, wait: number, gone?: number }} Fall  a brick in a tower: y above its slot */
/** @typedef {{ sx: number, sy: number, tx: number, ty: number, a: number, t: number }} Spill   a brick on its way to the heap */

/** @param {CanvasRenderingContext2D} g @param {number} x @param {number} y @param {number} w @param {number} h @param {number} a @param {string} fill @param {string} edge */
function brick(g, x, y, w, h, a, fill, edge) {
  g.save();
  g.translate(x + w / 2, y + h / 2);
  if (a) g.rotate(a);
  g.fillStyle = fill;
  g.fillRect(-w / 2, -h / 2, w, h);
  // darker is further back: the bottom edge sits in its own shadow
  g.fillStyle = edge;
  g.fillRect(-w / 2, h / 2 - Math.max(1, h * 0.18), w, Math.max(1, h * 0.18));
  g.restore();
}

/** a stable wobble per brick, so the same pour looks the same every time @param {number} i */
const jitter = (i) => { const s = Math.sin(i * 12.9898) * 43758.5453; return s - Math.floor(s); };

/** @param {HTMLElement} list  holds one <li> per bucket, each with a <canvas> */
export function yard(list) {
  const cols = /** @type {HTMLLIElement[]} */ ([...list.children]);
  const css = getComputedStyle(list);
  const tok = (/** @type {string} */ n) => css.getPropertyValue(n).trim();
  const C = { ink: tok('--ink'), edge: tok('--bar'), a: tok('--concrete'), b: tok('--dust'), aEdge: tok('--scroll'), slot: tok('--code'), line: tok('--ink-2') };

  const towers = cols.map((li) => ({
    li, canvas: /** @type {HTMLCanvasElement} */ (li.querySelector('canvas')),
    slots: 0, level: 0, run: 1, spill: 0,
    /** @type {Map<number, Fall>} */ falls: new Map(),
    /** @type {Spill[]} */ spills: [],
    w: 0, h: 0, bw: 0, bh: 0, top: 0, base: 0, dpr: 1,
  }));
  let raf = 0, last = 0;

  function measure() {
    for (const t of towers) {
      const w = t.li.clientWidth;
      if (!w || !t.slots) continue;
      t.dpr = Math.min(2, devicePixelRatio || 1);
      t.bw = (w - 6) / COLS;
      t.bh = t.bw / 2;
      const rows = Math.ceil(t.slots / COLS), heap = t.bh * 4 * 0.92 + 6;
      t.top = t.bh * 1.5;
      t.base = t.top + rows * t.bh + 3;
      t.w = w; t.h = t.base + heap;
      t.canvas.style.width = `${w}px`; t.canvas.style.height = `${t.h}px`;
      t.canvas.width = Math.round(w * t.dpr); t.canvas.height = Math.round(t.h * t.dpr);
    }
  }

  /** the slot's place in the tower, bottom row first @param {any} t @param {number} i */
  const at = (t, i) => ({ x: 3 + (i % COLS) * t.bw, y: t.base - 1 - (Math.floor(i / COLS) + 1) * t.bh });
  /** where the k-th spilled brick lies: loose rows of ten on the ground in front, up to HEAP of them @param {any} t @param {number} k */
  const heapAt = (t, k) => ({
    x: 3 + (k % COLS) * t.bw + (jitter(k) - 0.5) * t.bw * 0.35,
    y: t.h - 3 - (Math.floor(k / COLS) + 1) * t.bh * 0.92,
    a: (jitter(k + 7) - 0.5) * 0.45,
  });

  /** @param {any} t */
  function draw(t) {
    const g = /** @type {CanvasRenderingContext2D} */ (t.canvas.getContext('2d'));
    g.setTransform(t.dpr, 0, 0, t.dpr, 0, 0);
    g.clearRect(0, 0, t.w, t.h);
    const gap = Math.max(0.6, t.bw * 0.07);
    // the empty slots, faint, so the size of the bucket shows before anything's in it
    g.fillStyle = C.slot;
    for (let i = 0; i < t.slots; i++) { const p = at(t, i); g.fillRect(p.x + gap / 2, p.y + gap / 2, t.bw - gap, t.bh - gap); }
    // the outline: three sides, open at the top
    g.strokeStyle = C.line; g.lineWidth = 2;
    g.beginPath(); g.moveTo(1, t.top - t.bh * 0.5); g.lineTo(1, t.base); g.lineTo(t.w - 1, t.base); g.lineTo(t.w - 1, t.top - t.bh * 0.5); g.stroke();
    for (const [i, f] of t.falls) {
      const p = at(t, i);
      if (f.wait > 0) continue;
      const alpha = f.gone === undefined ? 1 : Math.max(0, 1 - f.gone / 160);
      g.globalAlpha = alpha;
      // a brick can hold the end of one run and the start of the next: draw its parts in their own colours
      let x0 = i;
      const x1 = Math.min(i + 1, f.gone === undefined ? t.level : i + 1);
      while (x0 < x1 - 1e-6) {
        const k = Math.floor(x0 / t.run + 1e-9), end = Math.min(x1, (k + 1) * t.run);
        const [fill, edge] = k === 0 ? [C.ink, C.edge] : k % 2 ? [C.a, C.aEdge] : [C.b, C.aEdge];
        const px = p.x + (x0 - i) * t.bw + gap / 2, pw = (end - x0) * t.bw - (end >= i + 1 - 1e-6 ? gap : 0);
        brick(g, px, p.y + gap / 2 - f.y, Math.max(0.5, pw), t.bh - gap, f.a, fill, edge);
        x0 = end;
      }
      g.globalAlpha = 1;
    }
    for (const s of t.spills) {
      if (s.t < 0) continue;
      const u = Math.min(1, s.t), x = s.sx + (s.tx - s.sx) * u;
      // a thrown arc: up a little off the rim, then down onto the heap
      const y = s.sy + (s.ty - s.sy) * u * u - Math.sin(Math.PI * u) * t.bh * 2;
      brick(g, x, y, t.bw - gap, t.bh - gap, s.a * (1 - u) * 6 + s.a, C.ink, C.edge);
    }
  }

  /** @param {number} now */
  function step(now) {
    raf = 0;
    const dt = Math.min(0.05, (now - (last || now)) / 1000);
    last = now;
    let moving = false;
    for (const t of towers) {
      for (const [i, f] of t.falls) {
        if (f.gone !== undefined) { f.gone += dt * 1000; if (f.gone >= 160) t.falls.delete(i); else moving = true; continue; }
        if (f.wait > 0) { f.wait -= dt * 1000; moving = true; continue; }
        if (!f.y && !f.vy && !f.a) continue;
        f.vy += G * dt * (t.bh / 8);
        f.y -= f.vy * dt;
        f.a *= 0.86;
        if (Math.abs(f.a) < 0.002) f.a = 0;
        if (f.y <= 0) { f.y = 0; f.vy = Math.abs(f.vy) * BOUNCE > 40 ? -Math.abs(f.vy) * BOUNCE : 0; }
        moving = true;
      }
      for (const s of t.spills) if (s.t < 1) { s.t = Math.min(1, s.t + dt * 1000 / SPILL_MS); moving = true; }
      draw(t);
    }
    if (moving) raf = requestAnimationFrame(step);
    else last = 0;
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(step); };

  /**
   * Pour this video into every bucket.
   * @param {Bucket[]} buckets @param {number} costS
   */
  function set(buckets, costS) {
    const still = reduced(), run = costS / 60;
    buckets.forEach((b, n) => {
      const t = towers[n];
      if (!t) return;
      const first = !t.slots;
      t.slots = b.capS / 60;
      if (first) measure();
      const level = b.shut ? 0 : b.copies ? Math.min(t.slots, b.copies * run) : Math.min(t.slots, run);
      const was = Math.ceil(t.level - 1e-9), now = Math.ceil(level - 1e-9);
      t.level = level; t.run = run;
      // bricks that are no longer needed lift off; new ones drop in, bottom row first, as one pour
      for (const [i, f] of t.falls) if (i >= now && f.gone === undefined) { if (still) t.falls.delete(i); else f.gone = 0; }
      const fresh = [];
      for (let i = 0; i < now; i++) { const f = t.falls.get(i); if (!f || f.gone !== undefined) fresh.push(i); }
      const spread = Math.min(POUR_MS, fresh.length * 14);
      fresh.forEach((i, k) => {
        const drop = still ? 0 : t.base + t.bh * (2 + jitter(i) * 3);
        t.falls.set(i, { y: drop, vy: 0, a: still ? 0 : (jitter(i + 3) - 0.5) * 0.6, wait: still ? 0 : (k / Math.max(1, fresh.length)) * spread + (was ? 0 : 60) });
      });
      // what doesn't fit: a brick for every minute over, started, thrown off the top onto the heap (the line under
      // the tower says the exact amount; past HEAP bricks the heap just stays that big)
      const spill = Math.min(HEAP, Math.ceil(b.spillS / 60 - 1e-9));
      if (spill !== t.spill) {
        const keep = t.spills.slice(0, spill);
        for (let k = keep.length; k < spill; k++) {
          const h = heapAt(t, k), sx = t.w * (0.2 + jitter(k + 11) * 0.6);
          keep.push({ sx, sy: t.top - t.bh, tx: h.x, ty: h.y, a: h.a, t: still ? 1 : -k * 0.04 });
        }
        t.spills = keep; t.spill = spill;
      }
    });
    if (still) { for (const t of towers) draw(t); } else kick();
  }

  const ro = new ResizeObserver(() => { measure(); for (const t of towers) {
    t.spills.forEach((s, k) => { const h = heapAt(t, k); Object.assign(s, { tx: h.x, ty: h.y, sy: t.top - t.bh }); });
    draw(t);
  } });
  ro.observe(list);

  return { set, stop() { ro.disconnect(); cancelAnimationFrame(raf); raf = 0; } };
}
