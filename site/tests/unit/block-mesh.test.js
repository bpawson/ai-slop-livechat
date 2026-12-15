// The real cinder block's geometry (src/components/block/mesh.js): closed and wound one way at every size the
// window can make (so no cracks, no seams, no inside-out triangles), inside its box, and following the depth.
import { describe, it, expect } from 'vitest';
import { shape, buildMesh, cores, STRIDE } from '../../src/components/block/mesh.js';

const chips = new Uint8Array(2048).map((_, i) => (Math.sin(i / 9) > 0.6 ? 200 : 0));
/** desktop, laptop, tablet, a phone upright and on its side, the smallest the block gets, Help in front (as deep as high) */
const SIZES = [[1280, 720, 1280], [1100, 640, 1100], [748, 840, 748], [370, 680, 370], [700, 230, 700], [300, 220, 300], [1280, 720, 720]];

/** Welds by position and counts each edge both ways. @param {ReturnType<typeof buildMesh>} m @param {number} D */
function edges(m, D) {
  const key = (i) => {
    const o = i * STRIDE, z = m.data[o + 2] + m.data[o + 3] * D;
    return `${m.data[o].toFixed(3)},${m.data[o + 1].toFixed(3)},${z.toFixed(3)}`;
  };
  const keys = Array.from({ length: m.vertices }, (_, i) => key(i));
  const dir = new Map();
  for (let t = 0; t < m.index.length; t += 3) {
    const v = [keys[m.index[t]], keys[m.index[t + 1]], keys[m.index[t + 2]]];
    if (v[0] === v[1] || v[1] === v[2] || v[0] === v[2]) continue;
    for (let k = 0; k < 3; k++) { const e = `${v[k]}|${v[(k + 1) % 3]}`; dir.set(e, (dir.get(e) || 0) + 1); }
  }
  let open = 0, twice = 0;
  for (const [e, n] of dir) {
    const [a, b] = e.split('|');
    if (n > 1) twice++;
    if (!dir.has(`${b}|${a}`)) open++;
  }
  return { open, twice, edges: dir.size };
}

describe('the real cinder block', () => {
  for (const [W, H, D] of SIZES) {
    it(`is closed and wound one way at ${W} x ${H} x ${D}`, () => {
      const s = shape(W, H, D), m = buildMesh(s, chips);
      for (const i of m.index) expect(i).toBeLessThan(m.vertices);
      expect(m.data.every(Number.isFinite)).toBe(true);
      const e = edges(m, D);
      expect(e.open, 'edges with no neighbour (a crack or a T-junction)').toBe(0);
      expect(e.twice, 'edges used twice the same way (a triangle wound inside out)').toBe(0);
    });
  }

  it('stays inside its box, with the chips taken out of the edges, never added', () => {
    const [W, H, D] = [1280, 720, 1280], s = shape(W, H, D), m = buildMesh(s, chips);
    for (let i = 0; i < m.vertices; i++) {
      const o = i * STRIDE, z = m.data[o + 2] + m.data[o + 3] * D;
      expect(m.data[o]).toBeGreaterThanOrEqual(-1e-6); expect(m.data[o]).toBeLessThanOrEqual(W + 1e-6);
      expect(m.data[o + 1]).toBeGreaterThanOrEqual(-1e-6); expect(m.data[o + 1]).toBeLessThanOrEqual(H + 1e-6);
      expect(z).toBeLessThanOrEqual(1e-6); expect(z).toBeGreaterThanOrEqual(-D - 1e-6);
    }
    let worn = 0;
    for (let i = 0; i < m.vertices; i++) if (m.data[i * STRIDE + 16] > 0.1) worn++;
    expect(worn).toBeGreaterThan(50);
  });

  it('keeps its front and its walls when the depth changes (tipping up to Help), and stays closed', () => {
    const s = shape(1280, 720, 1280), m = buildMesh(s, chips);
    for (const D of [1000, 720]) {
      expect(edges(m, D).open).toBe(0);
      for (let i = 0; i < m.vertices; i++) {
        const o = i * STRIDE, z0 = m.data[o + 2] + m.data[o + 3] * 1280, z = m.data[o + 2] + m.data[o + 3] * D;
        if (z0 > -s.band) expect(z).toBeCloseTo(z0, 6);                     // the front stays put
        if (z0 < -1280 + s.band) expect(z - -D).toBeCloseTo(z0 - -1280, 6);  // the back keeps its wall
      }
    }
  });

  it('has two cores going right through, wider at the top than the bottom', () => {
    const s = shape(1280, 720, 1280), [a, b] = cores(s, 0), [c] = cores(s, 720);
    expect(a.x1).toBeLessThan(b.x0);                    // the centre web
    expect(a.x0).toBeGreaterThan(s.band + s.rim);       // room for the end wall's chamfer and the rim
    expect(c.x1 - c.x0).toBeLessThan(a.x1 - a.x0);      // tapered
    expect(c.front).toBeGreaterThan(a.front);
  });
});
