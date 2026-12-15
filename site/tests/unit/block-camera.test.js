// One camera and one pose for the DOM faces and the real block: blockM() is blockT()'s CSS transform as a matrix,
// viewProj() is the stage's CSS perspective, and block3d.js only tries the real block where it should.
import { describe, it, expect } from 'vitest';
import { plan } from '../../src/effects/memefx/fx/cinderblock.js';
import { rng } from '../../src/effects/memefx/core.js';
import { pose, blockT, blockM, viewProj, project } from '../../src/components/block/motion.js';
import { worthTrying } from '../../src/components/block/block3d.js';

/** The CSS spec's matrices for the functions blockT() uses, applied in order: an independent reading of the string. */
function cssPoint(str, [x, y, z]) {
  const fns = [...str.matchAll(/(translate3d|rotateX|rotateY)\(([^)]*)\)/g)].map((m) => [m[1], m[2].split(',').map((v) => parseFloat(v))]);
  let p = [x, y, z];
  for (const [fn, a] of fns.reverse()) {             // the rightmost function applies first
    if (fn === 'translate3d') p = [p[0] + a[0], p[1] + a[1], p[2] + a[2]];
    else {
      const r = a[0] * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
      p = fn === 'rotateX' ? [p[0], c * p[1] - s * p[2], s * p[1] + c * p[2]] : [c * p[0] + s * p[2], p[1], -s * p[0] + c * p[2]];
    }
  }
  return p;
}
const apply = (m, [x, y, z]) => [0, 1, 2].map((r) => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r]);

describe('the real block shares the DOM block\'s camera', () => {
  const G = { W: 1280, H: 720, left: 80, top: 62 };
  const pl = plan({ W: G.W, H: G.H, dir: 'left', r: rng(42), opts: { speed: 1.6 } });
  for (const kind of ['left', 'right', 'up', 'down']) {
    it(`blockM matches blockT through a ${kind} turn`, () => {
      for (const t of [0, pl.turnStart + 100, (pl.turnStart + pl.landAt) / 2, pl.landAt + 20, pl.total - 1]) {
        const q = pose(pl, t, kind, G, G.W), m = blockM(q, G), css = blockT(q, G);
        for (const p of [[0, 0, 0], [G.W, G.H, 0], [0, 0, -q.D], [G.W / 2, G.H, -q.D / 3]]) {
          const want = cssPoint(css, p), got = apply(m, p);
          // blockT rounds to 2 decimals; the block sits at (left, top) in the stage
          expect(got[0]).toBeCloseTo(want[0] + G.left, 0);
          expect(got[1]).toBeCloseTo(want[1] + G.top, 0);
          expect(got[2]).toBeCloseTo(want[2], 0);
        }
      }
    });
  }

  it('viewProj puts a point on the pixel the CSS perspective does', () => {
    const cam = { SW: 1440, SH: 844, P: 1728, ox: 720, oy: -11 };
    const VP = viewProj(cam);
    for (const p of [[80, 62, 0], [1360, 782, 0], [700, 62, -1280], [1000, 400, -300], [80, 782, 40]]) {
      const c = [0, 1, 2, 3].map((r) => VP[r] * p[0] + VP[4 + r] * p[1] + VP[8 + r] * p[2] + VP[12 + r]);
      const sx = (c[0] / c[3] + 1) / 2 * cam.SW, sy = (1 - c[1] / c[3]) / 2 * cam.SH;
      const [px, py] = project(new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), p, cam);
      expect(sx).toBeCloseTo(px, 3);
      expect(sy).toBeCloseTo(py, 3);
      expect(Math.abs(c[2] / c[3])).toBeLessThan(1);           // inside the depth range
    }
    // nearer is less deep
    const z = (p) => { const c = [2, 3].map((r) => VP[r] * p[0] + VP[4 + r] * p[1] + VP[8 + r] * p[2] + VP[12 + r]); return c[0] / c[1]; };
    expect(z([700, 400, 0])).toBeLessThan(z([700, 400, -500]));
  });
});

describe('when the real block is tried', () => {
  const base = { pick: null, saveData: false, memory: 8, small: false };
  it('tries on an ordinary device', () => expect(worthTrying(base)).toBe(true));
  it('keeps the CSS block with Save-Data on', () => expect(worthTrying({ ...base, saveData: true })).toBe(false));
  it('keeps the CSS block on a phone with under 2 GB', () => expect(worthTrying({ ...base, memory: 1 })).toBe(false));
  it('tries when the browser does not say the memory', () => expect(worthTrying({ ...base, memory: undefined })).toBe(true));
  it('keeps the viewers\' small block CSS, whatever the pick', () => expect(worthTrying({ ...base, pick: '3d', small: true })).toBe(false));
  it('follows a pick', () => {
    expect(worthTrying({ ...base, pick: 'css' })).toBe(false);
    expect(worthTrying({ ...base, pick: '3d', saveData: true, memory: 0.5 })).toBe(true);
  });
});
