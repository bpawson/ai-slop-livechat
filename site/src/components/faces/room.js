// @ts-check
// Little concrete bricks on one canvas, with a tiny bit of gravity and a bounce, drawn only while something is moving.
// With less motion they're simply there. Two ways to stack them:
//   heap(n)        a room: one pile that fills evenly with a little mess (Home's audience, the owner panel's piles).
//                  Slide the count up and they drop in; down and the top ones hop out.
//   columns(hs)    a wall: one column per thing (a day, a video), hs[i] bricks high, the last one a thinner slab
//                  for a part of a brick. Columns that grow get bricks dropped in; ones that shrink lose their top.
// Every brick has a kind, so a pile can say two things at once (spent and bought, new and old). The canvas is
// always aria-hidden: whoever draws a pile writes its numbers out beside it.
//
//   const r = room(canvas); r.set(120);                                      Home
//   const p = pile(canvas, { bw: 9, bh: 6 }); p.columns([3, 0, 4.5], (i) => 'spent'); p.mark(2);

import { reduced } from '../block/still.js';

const BW = 10, BH = 6, GAP = 1;          // a brick, and the mortar
const G = 0.0022, BOUNCE = 0.28;        // px/ms², and how much of a fall comes back up

/** @typedef {'stone' | 'lit' | 'spent' | 'yellow' | 'ink'} Kind  stone: plain concrete; lit: a yellow top edge (on a wall, the column's top brick); spent: hollow; yellow and ink: solid */
/** @typedef {{ col: number, x: number, y: number, w: number, h: number, vy: number, rest: number, out: boolean, life: number, shade: number, kind: Kind }} Brick */

/**
 * @param {HTMLCanvasElement} canvas
 * @param {{ bw?: number, bh?: number, gap?: number, pitch?: number, resized?: () => void }} [o]  a brick's size and the
 *   mortar, in CSS pixels; pitch: the widest a wall's column gets (a few columns stand together on the left instead
 *   of spreading thin); resized: a wall that depends on the canvas's size is laid out again from here (the first time
 *   with the bricks falling in, after that placed)
 */
export function pile(canvas, { bw = BW, bh = BH, gap = GAP, pitch = Infinity, resized } = {}) {
  const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  const css = getComputedStyle(canvas), tok = (/** @type {string} */ n, /** @type {string} */ d) => css.getPropertyValue(n).trim() || d;
  const COLORS = [tok('--concrete', '#8d8c88'), tok('--dust', '#b3b1aa'), tok('--dust-dark', '#8a8882')];
  const EDGE = tok('--ink', '#141413'), YELLOW = tok('--yellow', '#f5c400');
  /** @type {Brick[]} */ let bricks = [];
  /** @type {number[]} */ let stack = [];
  /** the wall's columns: how many whole bricks and the slab on top, and each column's kind */
  /** @type {number[] | null} */ let wall = null;
  /** @type {(i: number) => Kind} */ let wallKind = () => 'stone';
  let W = 0, H = 0, cols = 1, raf = 0, last = 0, marked = -1, quiet = false;
  // a settled pile is kept as a picture, so moving the mark along a wall redraws one image, not every brick
  const snap = document.createElement('canvas'), sg = /** @type {CanvasRenderingContext2D} */ (snap.getContext('2d'));
  let dirty = true;

  const colW = () => (wall ? Math.min(pitch, W / Math.max(1, wall.length)) : bw + gap);
  const brickW = () => (wall ? Math.max(1, Math.min(bw, colW() - gap)) : bw);

  function size() {
    const dpr = Math.min(2, devicePixelRatio || 1), was = W;
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    dirty = true;
    cols = Math.max(1, Math.floor(W / (bw + gap)));
    if (resized) { if (!W || !H) return; bricks = []; wall = null; stack = new Array(cols).fill(0); quiet = was > 0; resized(); quiet = false; return; }
    if (wall) { const hs = wall; bricks = []; wall = null; columns(hs, wallKind, true); return; }
    // re-pile what's there for the new width
    stack = new Array(cols).fill(0);
    for (const b of bricks.filter((x) => !x.out)) place(b, true);
    draw();
  }

  /** A heap brick: one of the lowest columns (so it fills evenly with a little mess) and where it rests. @param {Brick} b @param {boolean} now */
  function place(b, now) {
    const low = Math.min(...stack);
    const choices = stack.map((h, i) => [h, i]).filter(([h]) => h <= low + 1).map(([, i]) => i);
    b.col = choices[Math.floor(Math.random() * choices.length)];
    b.x = b.col * (bw + gap) + gap;
    b.rest = H - (stack[b.col] + 1) * (bh + gap);
    stack[b.col]++;
    if (now) { b.y = b.rest; b.vy = 0; }
  }

  /** @param {Brick} b */
  function paint(b) {
    const { x, w, h } = b, y = Math.round(b.y);
    g.globalAlpha = b.out ? Math.max(0, b.life) : 1;
    if (b.kind === 'spent') {
      g.strokeStyle = EDGE; g.lineWidth = 1;
      g.strokeRect(x + 0.5, y + 0.5, Math.max(0, w - 1), Math.max(0, h - 1));
    } else {
      g.fillStyle = b.kind === 'yellow' ? YELLOW : b.kind === 'ink' ? EDGE : COLORS[b.shade];
      g.fillRect(x, y, w, h);
      g.fillStyle = b.kind === 'ink' ? COLORS[1] : EDGE;
      if (h > 2) g.fillRect(x, y + h - 1, w, 1);
      if (b.kind === 'lit') { g.fillStyle = YELLOW; g.fillRect(x, y, w, Math.min(2, h)); }
    }
  }

  function draw() {
    if (dirty || raf) {
      g.clearRect(0, 0, W, H);
      for (const b of bricks) paint(b);
      g.globalAlpha = 1;
      if (!raf && canvas.width) { snap.width = canvas.width; snap.height = canvas.height; sg.drawImage(canvas, 0, 0); dirty = false; }
    } else {
      g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, canvas.width, canvas.height); g.drawImage(snap, 0, 0); g.restore();
    }
    if (marked >= 0 && wall && marked < wall.length) {
      // the picked column: a yellow frame round it, from the floor to its top brick, and a notch on the floor
      const top = bricks.filter((b) => b.col === marked && !b.out).reduce((m, b) => Math.min(m, b.rest), H);
      const x = marked * colW() + (colW() - brickW()) / 2;
      g.strokeStyle = YELLOW; g.lineWidth = 2;
      g.strokeRect(x - 1.5, Math.min(top, H - 4) - 1.5, brickW() + 3, H - Math.min(top, H - 4) + 1);
      g.fillStyle = EDGE; g.fillRect(x - 1.5, H - 2, brickW() + 3, 2);
    }
  }

  /** @param {number} now */
  function step(now) {
    const dt = Math.min(32, now - (last || now)); last = now;
    dirty = true;
    let moving = false;
    for (const b of bricks) {
      if (b.out) { b.vy += G * dt; b.y += b.vy * dt; b.life -= dt / 450; moving = true; continue; }
      if (b.y === b.rest && b.vy === 0) continue;
      b.vy += G * dt; b.y += b.vy * dt;
      if (b.y >= b.rest) { b.y = b.rest; b.vy = Math.abs(b.vy) > 0.05 ? -b.vy * BOUNCE : 0; }
      moving = true;
    }
    bricks = bricks.filter((b) => !(b.out && b.life <= 0));
    draw();
    raf = moving ? requestAnimationFrame(step) : 0;
    if (!raf) last = 0;
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(step); };
  /** The top brick hops out (or, with less motion, is simply gone). @param {Brick} b @param {boolean} still */
  const hop = (b, still) => { if (still) bricks.splice(bricks.indexOf(b), 1); else { b.out = true; b.vy = -0.25 - Math.random() * 0.15; } };
  /** @param {Partial<Brick>} o @returns {Brick} */
  const brick = (o) => ({ col: 0, x: 0, y: -bh - Math.random() * 30, w: bw, h: bh, vy: Math.random() * 0.05, rest: 0, out: false, life: 1, shade: Math.floor(Math.random() * 3), kind: 'stone', ...o });

  /**
   * The heap holds n bricks; kindOf(i) says what the i-th one is (in the order they came in), so the newest can be lit.
   * @param {number} n @param {(i: number) => Kind} [kindOf]
   */
  function heap(n, kindOf = () => 'stone') {
    const still = quiet || reduced();
    dirty = true;
    if (wall) { wall = null; bricks = []; marked = -1; stack = new Array(cols).fill(0); }
    let here = bricks.filter((b) => !b.out);
    while (here.length < n) {
      const b = brick({});
      place(b, still);
      bricks.push(b); here.push(b);
    }
    while (here.length > n) {
      // the top of the tallest pile hops out
      const top = here.reduce((a, b) => (b.rest < a.rest ? b : a));
      stack[top.col]--;
      hop(top, still);
      here = here.filter((b) => b !== top);
    }
    here.forEach((b, i) => { b.kind = kindOf(i); });
    if (still) draw(); else kick();
  }

  /**
   * A wall: column i is hs[i] bricks high (2.5 is two bricks and a half-thick slab), never more than fits. The first
   * time, they rain in from the left; after that only what changed moves.
   * @param {number[]} hs @param {(i: number) => Kind} [kindOf] @param {boolean} [now]  place them, no falling
   */
  function columns(hs, kindOf = () => 'stone', now = false) {
    const still = now || quiet || reduced(), first = !wall || wall.length !== hs.length;
    dirty = true;
    if (first) { bricks = []; stack = []; }
    wall = hs.slice(); wallKind = kindOf;
    if (!W || !H) return; // not on the page yet: laid out once it has a size
    const cw = colW(), w = brickW(), fit = Math.max(1, Math.floor(H / (bh + gap)));
    hs.forEach((raw, col) => {
      const v = Math.max(0, Math.min(fit, Number(raw) || 0)), whole = Math.floor(v + 1e-6), part = v - whole;
      const want = whole + (part > 0.05 ? 1 : 0), kind = kindOf(col);
      const x = Math.round(col * cw + (cw - w) / 2);
      const mine = bricks.filter((b) => b.col === col && !b.out).sort((a, b) => b.rest - a.rest); // bottom first
      while (mine.length > want) hop(/** @type {Brick} */ (mine.pop()), still);
      for (let i = 0; i < want; i++) {
        const h = i === whole ? Math.max(2, Math.round(bh * part)) : bh;
        const rest = H - i * (bh + gap) - h;
        let b = mine[i];
        if (!b) {
          b = brick({ col, y: still ? rest : -bh - (first ? col * 4 + i * (bh + gap) * 1.6 : Math.random() * 20) });
          bricks.push(b); mine.push(b);
        }
        Object.assign(b, { x, w, h, rest, kind: kind === 'lit' && i < want - 1 ? 'stone' : kind }); // lit: only its top brick
        if (still) { b.y = rest; b.vy = 0; } else if (b.y > rest) b.y = rest;
      }
    });
    if (still) draw(); else kick();
  }

  /** Frames column i (-1: none). @param {number} i */
  function mark(i) { marked = i; if (!raf) draw(); }
  /** Which column is under x (CSS pixels from the canvas's left). @param {number} x */
  const colAt = (x) => (wall && wall.length ? Math.max(0, Math.min(wall.length - 1, Math.floor(x / colW()))) : -1);
  /** How many bricks stand in a column of this canvas. */
  const fits = () => Math.max(1, Math.floor((H || canvas.clientHeight) / (bh + gap)));

  const ro = new ResizeObserver(() => size());
  ro.observe(canvas);
  if (!resized) size(); // a wall with its own layout waits for the observer's first call, after pile() has returned
  return { heap, columns, mark, colAt, fits, stop() { ro.disconnect(); cancelAnimationFrame(raf); } };
}

/** Home's room: the audience as one heap. @param {HTMLCanvasElement} canvas */
export function room(canvas) {
  const p = pile(canvas);
  return { /** @param {number} n */ set: (n) => p.heap(n), stop: p.stop };
}
