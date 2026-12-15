// Pushing the chat around the preview (src/components/chat/place.js): a box and the overlay's keys are the same
// thing both ways, a drag never leaves what the renderer and the watch page take, and it lands on placements.
import { describe, it, expect } from 'vitest';
import { boxOf, placeOf, legal, drag, nudge, describe as say, LIMITS, EDGE, STEP } from '../../src/components/chat/place.js';
import { DEFAULT_OVERLAY, resolveOverlay } from '../../src/components/chat/overlay.js';
import { PLACEMENTS } from '../../src/tool/words.js';

const W = 1280, H = 720;
const close = (a, b) => { for (const k of Object.keys(b)) expect(a[k], k).toBeCloseTo(b[k], 4); };
const ok = (b) => {
  const p = placeOf(b);
  expect(p.width).toBeGreaterThanOrEqual(LIMITS.width[0] - 1e-9); expect(p.width).toBeLessThanOrEqual(LIMITS.width[1] + 1e-9);
  expect(p.margin).toBeGreaterThanOrEqual(-1e-9); expect(p.margin).toBeLessThanOrEqual(LIMITS.margin + 1e-9);
  expect(p.top).toBeGreaterThanOrEqual(0); expect(p.bottom).toBeLessThanOrEqual(1);
  expect(p.bottom - p.top).toBeGreaterThanOrEqual(LIMITS.height - 1e-9);
};
const snaps = PLACEMENTS.filter((p) => p.id !== 'upright').map((p) => ({ id: p.id, box: boxOf({ ...DEFAULT_OVERLAY, ...p.o }, W, H) }));

describe('the chat as a box', () => {
  it('is the overlay\'s own keys, both ways', () => {
    for (const pl of PLACEMENTS) {
      const o = { ...DEFAULT_OVERLAY, ...pl.o };
      close(placeOf(boxOf(o, W, H)), { width: o.width, margin: o.margin, top: o.top, bottom: o.bottom });
      expect(placeOf(boxOf(o, W, H)).side).toBe(o.side);
    }
  });
  it('is where the renderer draws it on an upright video too', () => {
    const r = resolveOverlay(DEFAULT_OVERLAY, 1080, 1920), b = boxOf(DEFAULT_OVERLAY, 1080, 1920);
    close(placeOf(b), { width: r.width, margin: r.margin, top: r.top, bottom: r.bottom });
  });
});

describe('dragging it', () => {
  const start = boxOf(DEFAULT_OVERLAY, W, H);
  it('moves it and keeps its size', () => {
    const { box } = drag(start, 'move', -0.1, 0.05, { snap: false });
    close(box, { x0: start.x0 - 0.1, x1: start.x1 - 0.1, y0: start.y0 + 0.05, y1: start.y1 + 0.05 });
  });
  it('stays inside the video and inside what the watch page keeps, wherever it is pushed', () => {
    for (const grip of ['move', 'l', 'r', 't', 'b', 'tl', 'tr', 'bl', 'br']) {
      for (const [dx, dy] of [[-2, -2], [2, 2], [-0.4, 0], [0.4, 0], [0, 0.6], [-0.3, -0.7], [0.27, 0.13]]) ok(drag(start, grip, dx, dy).box);
    }
  });
  it('goes to the other side when its middle crosses the middle', () => {
    expect(placeOf(drag(start, 'move', -0.6, 0).box).side).toBe('left');
    expect(placeOf(drag(start, 'move', -0.2, 0, { snap: false }).box)).toMatchObject({ side: 'right', margin: LIMITS.margin });
  });
  it('pulls one edge, the others stay', () => {
    const { box } = drag(start, 'l', -0.1, 0, { snap: false });
    close(box, { x0: start.x0 - 0.1, x1: start.x1, y0: start.y0, y1: start.y1 });
    const t = drag(start, 't', 0, -0.1, { snap: false }).box;
    close(t, { y0: start.y0 - 0.1, y1: start.y1 });
    const tiny = drag(start, 'b', 0, -0.9, { snap: false }).box;
    expect(tiny.y1 - tiny.y0).toBeCloseTo(LIMITS.height, 6);
  });
  it('lands on a placement it comes near, and on the side\'s usual gap', () => {
    const tall = snaps.find((s) => s.id === 'tall').box;
    const near = { x0: tall.x0 + 0.02, x1: tall.x1 + 0.02, y0: tall.y0 - 0.01, y1: tall.y1 - 0.01 };
    expect(drag(near, 'move', 0, 0, { snaps })).toEqual({ box: tall, snapped: 'tall' });
    expect(drag(near, 'move', 0, 0, { snaps, snap: false }).snapped).toBe(null);
    const left = drag(start, 'move', -0.75, 0, { snaps: [] }).box;
    expect(left.x0).toBeCloseTo(EDGE, 6);
  });
  it('leaves a box that is fine alone', () => {
    expect(legal(start, 'move')).toEqual(start);
  });
});

describe('the keys', () => {
  const start = boxOf(DEFAULT_OVERLAY, W, H);
  it('arrows move it a step, Shift sizes it from its inside edge', () => {
    close(nudge(start, 'ArrowUp', false), { y0: start.y0 - STEP, y1: start.y1 - STEP, x0: start.x0 });
    close(nudge(start, 'ArrowRight', true), { x0: start.x0 - STEP, x1: start.x1 }); // a right-side chat grows to the left
    close(nudge(start, 'ArrowDown', true), { y0: start.y0, y1: start.y1 + STEP });
    expect(nudge(start, 'a', false)).toBe(null);
  });
  it('says where it is', () => {
    expect(say(start)).toBe('Right side, 23% wide, from 29% to 80% down');
  });
});
