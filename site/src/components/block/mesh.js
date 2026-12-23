// @ts-check
// The real cinder block's shape, built for the window it's in: the outer shell with chamfered, chipped edges, two
// cores going right through it (tapered, rounded corners, a small chamfer at each rim), the centre web and the end
// walls. Pure maths, no DOM, in block.js's block coordinates: the front face is the z = 0 plane, x right, y down,
// the block goes back to z = -D.
//
// The depth can change while it turns (tipping up to Help, the block goes from as deep as it is wide to as deep as it
// is high), so every vertex says how its z follows the depth: z = za + zb * D (the front stays put, the back moves,
// what's between keeps its place between them). The concrete's texture is laid on in world units, so it never
// stretches, whatever the window.

const { abs, min, max, round, sqrt, PI, cos, sin, ceil } = Math;
const clamp = (/** @type {number} */ v, /** @type {number} */ a, /** @type {number} */ b) => min(b, max(a, v));
const smooth = (/** @type {number} */ e0, /** @type {number} */ e1, /** @type {number} */ x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };

/** Floats per vertex: position (x, y, za, zb), normal, tangent, bitangent, uv, and (ambient, wear, core). */
export const STRIDE = 18;

/**
 * The block's measurements, from its size. Everything scales with the smaller side, so a phone gets the same
 * block as a desktop, only smaller, and the walls always leave room for the chamfers and the cores' rims.
 * @param {number} W @param {number} H @param {number} D
 */
export function shape(W, H, D) {
  const m = min(W, H);
  const c = clamp(m * 0.0055, 1.8, 5);                 // the chamfer on every outer edge
  const chip = clamp(m * 0.02, 4, 14);                 // how far the deepest chip bites past it
  const step = clamp(round(max(W, H, D) / 170), 4, 9); // vertex spacing along an edge (the chips need it)
  const band = c + chip + max(3, step * 0.6);          // the strip along each edge that carries the chamfer and chips
  const rim = clamp(c * 1.3, 2, 6);                    // the chamfer round the top and bottom of each core
  const room = band + rim + 6;
  const shell = max(m * 0.1, room);                    // the front and back walls (top of the block)
  const end = max(W * 0.075, room);                    // the end walls
  const web = max(W * 0.085, 2 * rim + 10);            // the centre web
  const taper = clamp(m * 0.012, 1.5, 9);              // each wall is this much thicker at the bottom
  const coreW = (W - 2 * end - web) / 2, coreD = D - 2 * shell;
  const radius = clamp(min(coreW, coreD) * 0.09, 3, 26);
  const tile = clamp(W * 0.28, 260, 380);               // one tile of the concrete, in px
  return { W, H, D, c, chip, step, band, rim, shell, end, web, taper, radius, tile, chipTile: chip * 160 };
}
/** @typedef {ReturnType<typeof shape>} Shape */

/** The two cores' openings at depth y (0 = top, H = bottom): x0, x1, and how far in from the front and the back.
 *  @param {Shape} s @param {number} y */
export function cores(s, y) {
  const k = s.taper * clamp(y / s.H, 0, 1);
  const e = s.end + k, w = (s.web + 2 * k) / 2, f = s.shell + k;
  return [{ x0: e, x1: s.W / 2 - w, front: f, back: f }, { x0: s.W / 2 + w, x1: s.W - e, front: f, back: f }];
}

/**
 * A line set along one axis: positions, and for z how each follows the depth (zb: 0 tied to the front, -1 to the
 * back, between: in proportion).
 * @typedef {{ v: number[], zb: number[] }} Lines
 */

/** Rows across an edge's strip (from the edge in), shared by every face, so neighbouring faces meet exactly.
 *  @param {Shape} s */
const rows = (s) => [0, s.c * 0.5, s.c, s.c + s.chip * 0.34, s.c + s.chip * 0.67, s.c + s.chip, s.band];

/**
 * Lines along an axis of length L: the edge strips' rows at both ends, `extra` positions (the cores' cells), and
 * evenly spaced ones between, about `step` apart.
 * @param {number} L @param {Shape} s @param {number[]} extra
 */
function axisLines(L, s, extra) {
  const r = rows(s), pts = new Set();
  for (const d of r) { pts.add(d); pts.add(L - d); }
  for (const x of extra) pts.add(x);
  const n = max(1, ceil((L - 2 * s.band) / s.step));
  for (let i = 1; i < n; i++) pts.add(s.band + (L - 2 * s.band) * i / n);
  return [...pts].filter((x) => x >= 0 && x <= L).sort((a, b) => a - b);
}

/**
 * The z lines (z from 0 to -D, given as depth d = -z from 0 to D), each tied to the front, to the back, or
 * between two tied lines in proportion.
 * @param {Shape} s @param {{ d: number, back: boolean }[]} fixed  the cores' cells' lines, each tied to a side
 * @returns {Lines}
 */
function depthLines(s, fixed) {
  const D = s.D, r = rows(s);
  /** @type {{ d: number, back: boolean }[]} */
  const ties = [...r.map((d) => ({ d, back: false })), ...r.map((d) => ({ d: D - d, back: true })), ...fixed];
  ties.sort((a, b) => a.d - b.d);
  const v = [], zb = [];
  /** @param {number} d @param {number} b */
  const push = (d, b) => { if (v.length && abs(-d - v[v.length - 1]) < 1e-6) return; v.push(-d); zb.push(b); };
  for (let i = 0; i < ties.length; i++) {
    const t = ties[i], b0 = t.back ? -1 : 0;
    push(t.d, b0);
    const nx = ties[i + 1];
    if (!nx) break;
    const gap = nx.d - t.d, n = ceil(gap / s.step);
    if (gap < 1e-6 || n < 2) continue;
    // between two ties, in proportion: a front tie and a back tie, the depth stretches the gap; two of a kind, it doesn't
    const b1 = nx.back ? -1 : 0;
    for (let j = 1; j < n; j++) push(t.d + gap * j / n, b0 + (b1 - b0) * j / n);
  }
  return { v, zb };
}

/**
 * Builds the block. `chips` is the chip profile (chips.bin: how deep the bite is along an edge, 0 to 255, one tile).
 * @param {Shape} s @param {Uint8Array | null} chips @param {number} [seed]
 * @returns {{ data: Float32Array, index: Uint32Array, vertices: number, D0: number }}
 */
export function buildMesh(s, chips, seed = 7) {
  const { W, H, D } = s;
  /** @type {number[]} */ const V = [];
  /** @type {number[]} */ const I = [];
  let nv = 0;
  const rnd = mulberry(seed);

  // ---------- the chips: a bite along each of the 12 edges, and a knock off some of the 8 corners ----------
  const prof = chips && chips.length ? chips : new Uint8Array(1);
  const at = (/** @type {number} */ u) => {           // the profile at u (in tiles), smoothly
    const n = prof.length, x = (((u % 1) + 1) % 1) * n, i = Math.floor(x), f = x - i;
    return (prof[i % n] * (1 - f) + prof[(i + 1) % n] * f) / 255;
  };
  /** @type {{ ax: number, a1: number, c1: number, a2: number, c2: number, off: number }[]} */
  const edges = [];
  const lo = [0, 0, -D], hi = [W, H, 0];
  for (let ax = 0; ax < 3; ax++) {
    const a1 = (ax + 1) % 3, a2 = (ax + 2) % 3;
    for (const c1 of [lo[a1], hi[a1]]) for (const c2 of [lo[a2], hi[a2]]) edges.push({ ax, a1, c1, a2, c2, off: rnd() * 97 });
  }
  const corners = [];
  for (const x of [0, W]) for (const y of [0, H]) for (const z of [0, -D]) corners.push({ p: [x, y, z], amp: rnd() < 0.55 ? 0.5 + 0.5 * rnd() : 0 });
  const cmax = s.c + s.chip;
  /** How wide the chamfer is at sharp point p (wider where a chip bites), and how much of that is chip. @param {number[]} p */
  function chamferAt(p) {
    let bite = 0;
    for (const e of edges) {
      const d = abs(p[e.a1] - e.c1) + abs(p[e.a2] - e.c2);
      if (d >= s.band) continue;
      const along = e.ax === 2 ? -p[2] : p[e.ax];
      bite = max(bite, at(along / s.chipTile + e.off) * smooth(s.band, cmax, d));
    }
    for (const k of corners) {
      if (!k.amp) continue;
      const d = abs(p[0] - k.p[0]) + abs(p[1] - k.p[1]) + abs(p[2] - k.p[2]);
      bite = max(bite, k.amp * smooth(s.chip * 3.2, s.chip * 0.8, d));
    }
    return { cc: s.c + s.chip * bite, wear: bite };
  }
  /** The sharp box's surface point moved onto the chamfered, chipped block. @param {number[]} p */
  function carve(p) {
    const { cc, wear } = chamferAt(p);
    const inner = [clamp(p[0], lo[0] + cc, hi[0] - cc), clamp(p[1], lo[1] + cc, hi[1] - cc), clamp(p[2], lo[2] + cc, hi[2] - cc)];
    const o = [p[0] - inner[0], p[1] - inner[1], p[2] - inner[2]];
    const n1 = abs(o[0]) + abs(o[1]) + abs(o[2]), n2 = sqrt(o[0] * o[0] + o[1] * o[1] + o[2] * o[2]);
    const n = n1 * 0.7 + n2 * 0.3;                       // a chamfer with its edges a little worn round
    if (n1 - max(abs(o[0]), abs(o[1]), abs(o[2])) < 1e-9) return { q: p, wear: 0 };   // on a flat: it stays exactly
    const k = cc / n;
    return { q: [inner[0] + o[0] * k, inner[1] + o[1] * k, inner[2] + o[2] * k], wear };
  }

  /**
   * One vertex. z is given with how it follows the depth.
   * @param {number} x @param {number} y @param {number} za @param {number} zb
   * @param {number[]} n @param {number[]} t @param {number[]} b @param {number} u @param {number} v
   * @param {number} ao @param {number} wear @param {number} core
   */
  function vert(x, y, za, zb, n, t, b, u, v, ao, wear, core) {
    V.push(x, y, za, zb, n[0], n[1], n[2], t[0], t[1], t[2], b[0], b[1], b[2], u, v, ao, wear, core);
    return nv++;
  }
  /** A triangle, wound so its normal faces `out` (the side the concrete faces). */
  function tri(/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ c, /** @type {number[]} */ out) {
    const p = (/** @type {number} */ i) => [V[i * STRIDE], V[i * STRIDE + 1], V[i * STRIDE + 2] + V[i * STRIDE + 3] * D];
    const A = p(a), B = p(b), C = p(c);
    const e1 = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], e2 = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
    const nx = e1[1] * e2[2] - e1[2] * e2[1], ny = e1[2] * e2[0] - e1[0] * e2[2], nz = e1[0] * e2[1] - e1[1] * e2[0];
    if (nx * out[0] + ny * out[1] + nz * out[2] < 0) I.push(a, c, b); else I.push(a, b, c);
  }

  // ---------- the cores' cells on the top and bottom faces (each core's opening, rim included) ----------
  const top = cores(s, 0), bot = cores(s, H);
  const cellOf = (/** @type {ReturnType<typeof cores>[0]} */ k) => ({ x0: k.x0 - s.rim, x1: k.x1 + s.rim, f: k.front - s.rim, b: k.back - s.rim });
  const cellsTop = top.map(cellOf), cellsBot = bot.map(cellOf);
  const LX = axisLines(W, s, [...cellsTop, ...cellsBot].flatMap((c) => [c.x0, c.x1]));
  const LY = axisLines(H, s, []);
  const LZ = depthLines(s, [...cellsTop, ...cellsBot].flatMap((c) => [{ d: c.f, back: false }, { d: D - c.b, back: true }]));
  const plain = (/** @type {number[]} */ v) => ({ v, zb: v.map(() => 0) });
  const seedUV = () => [rnd(), rnd()];

  /**
   * One face of the shell: the strip round its edges (a grid, carved into the chamfers and chips) and the flat
   * inside, as `cells` (rectangles in face coordinates; the top and bottom have the cores in theirs).
   * Face coordinates: point = origin + u * U + v * V.
   * @param {{ n: number[], U: number[], Vv: number[], org: number[], lu: Lines, lv: Lines, uz: boolean, vz: boolean, holes?: ReturnType<typeof cellOf>[], yFace?: number }} f
   */
  function face(f) {
    const [su, sv] = seedUV();
    const Lu = f.lu.v, Lv = f.lv.v, nu = Lu.length, nvv = Lv.length;
    const spanU = abs(Lu[nu - 1] - Lu[0]), spanV = abs(Lv[nvv - 1] - Lv[0]);
    const inBand = (/** @type {number} */ x, /** @type {number[]} */ L, /** @type {number} */ span) => abs(x - L[0]) < s.band - 1e-6 || abs(L[L.length - 1] - x) < s.band - 1e-6 || span < 2 * s.band;
    // a point on the face: the sharp position, with z's tie
    const sharp = (/** @type {number} */ i, /** @type {number} */ j) => {
      const p = [f.org[0] + f.U[0] * Lu[i] + f.Vv[0] * Lv[j], f.org[1] + f.U[1] * Lu[i] + f.Vv[1] * Lv[j], f.org[2] + f.U[2] * Lu[i] + f.Vv[2] * Lv[j]];
      const zb = f.uz ? f.lu.zb[i] : f.vz ? f.lv.zb[j] : f.org[2] < -D / 2 ? -1 : 0;
      return { p, zb };
    };
    // z as za + zb * D: the carve moves z only near the front or the back, where the line is tied to that side
    const tieZ = (/** @type {number} */ z, /** @type {number} */ zb) => ({ za: z - zb * D, zb });
    const uvAt = (/** @type {number[]} */ p) => [(p[0] * f.U[0] + p[1] * f.U[1] + p[2] * f.U[2]) / s.tile + su, (p[0] * f.Vv[0] + p[1] * f.Vv[1] + p[2] * f.Vv[2]) / s.tile + sv];
    const groundAO = (/** @type {number} */ y) => f.n[1] === 0 ? 1 - 0.22 * smooth(H * 0.82, H, y) : f.n[1] > 0 ? 0.7 : 1;

    // the strip: grid cells that touch the band
    /** @type {Map<number, number>} */ const ids = new Map();
    const first = nv, normals = new Map();
    const id = (/** @type {number} */ i, /** @type {number} */ j) => {
      const key = i * 4096 + j;
      let k = ids.get(key);
      if (k === undefined) {
        const { p, zb } = sharp(i, j), { q, wear } = carve(p), z = tieZ(q[2], zb), [u, v] = uvAt(p);
        k = vert(q[0], q[1], z.za, z.zb, f.n, f.U, f.Vv, u, v, groundAO(q[1]), wear, 0);
        ids.set(key, k);
      }
      return k;
    };
    const ring = I.length;
    const facing = (f.U[1] * f.Vv[2] - f.U[2] * f.Vv[1]) * f.n[0] + (f.U[2] * f.Vv[0] - f.U[0] * f.Vv[2]) * f.n[1] + (f.U[0] * f.Vv[1] - f.U[1] * f.Vv[0]) * f.n[2];
    for (let i = 0; i < nu - 1; i++) {
      const ub = inBand(Lu[i], Lu, spanU) || inBand(Lu[i + 1], Lu, spanU);
      for (let j = 0; j < nvv - 1; j++) {
        if (!ub && !inBand(Lv[j], Lv, spanV) && !inBand(Lv[j + 1], Lv, spanV)) continue;
        const a = id(i, j), b = id(i + 1, j), c = id(i + 1, j + 1), d = id(i, j + 1);
        // wound by the flat grid's order, not the carved shape's (a chip can tip a tiny triangle near a corner)
        if ((Lu[i + 1] - Lu[i]) * (Lv[j + 1] - Lv[j]) * facing > 0) I.push(a, b, c, a, c, d); else I.push(a, c, b, a, d, c);
      }
    }
    smoothNormals(ring, I.length, first, nv);
    if (spanU < 2 * s.band || spanV < 2 * s.band) return;

    // the flat inside: cells, each a fan from its middle round its edge (the strip's points on the outer sides)
    const uIn0 = Lu[0] + s.band * Math.sign(Lu[nu - 1] - Lu[0]), uIn1 = Lu[nu - 1] - s.band * Math.sign(Lu[nu - 1] - Lu[0]);
    const vIn0 = Lv[0] + s.band * Math.sign(Lv[nvv - 1] - Lv[0]), vIn1 = Lv[nvv - 1] - s.band * Math.sign(Lv[nvv - 1] - Lv[0]);
    const iu = (/** @type {number} */ x) => Lu.findIndex((w) => abs(w - x) < 1e-6), jv = (/** @type {number} */ x) => Lv.findIndex((w) => abs(w - x) < 1e-6);
    const flat = (/** @type {number} */ i, /** @type {number} */ j) => {
      const { p, zb } = sharp(i, j), z = tieZ(p[2], zb), [u, v] = uvAt(p);
      return vert(p[0], p[1], z.za, z.zb, f.n, f.U, f.Vv, u, v, groundAO(p[1]), 0, 0);
    };
    // the cell grid: the inside's edges, plus the cores' cells' sides
    const holes = f.holes || [];
    const us = [uIn0, uIn1, ...holes.flatMap((h) => [h.x0, h.x1])].sort((a, b) => a - b);
    const vs = [vIn0, vIn1, ...holes.flatMap((h) => [-h.f, -(D - h.b)])].sort((a, b) => (f.vz ? b - a : a - b));
    const uniq = (/** @type {number[]} */ a) => a.filter((x, k) => k === 0 || abs(x - a[k - 1]) > 1e-6);
    const U = uniq(us), Vs = uniq(vs);
    const special = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number[]} */ extra) => {
      const lo2 = min(a, b), hi2 = max(a, b);
      return [...new Set([a, b, ...extra.filter((x) => x > lo2 + 1e-6 && x < hi2 - 1e-6)])].sort((x, y) => (a < b ? x - y : y - x));
    };
    // where the cores' cells put points on a side that isn't the strip's: their corners and their arcs' ends
    const specialU = holes.flatMap((h) => [h.x0, h.x1, h.x0 + s.rim + s.radius, h.x1 - s.rim - s.radius]);
    const specialV = holes.flatMap((h) => [-h.f, -(D - h.b), -(h.f + s.rim + s.radius), -(D - h.b - s.rim - s.radius)]);
    for (let a = 0; a < U.length - 1; a++) {
      for (let b = 0; b < Vs.length - 1; b++) {
        const u0 = U[a], u1 = U[a + 1], v0 = Vs[b], v1 = Vs[b + 1];
        const hole = holes.find((h) => abs(h.x0 - u0) < 1e-6 && abs(h.x1 - u1) < 1e-6 && abs(-h.f - (f.vz ? max(v0, v1) : v0)) < 1e-6);
        if (hole) { fillets(f, hole, uvAt); continue; }
        // the cell's edge, round: bottom side (v0) along u, right side (u1) along v, top (v1) back, left (u0) back
        const onStrip = (/** @type {number} */ x, /** @type {number} */ e0, /** @type {number} */ e1) => abs(x - e0) < 1e-6 || abs(x - e1) < 1e-6;
        const sideU = (/** @type {number} */ v, /** @type {boolean} */ fwd) => {
          const pts = onStrip(v, vIn0, vIn1) ? Lu.filter((x) => x >= min(u0, u1) - 1e-6 && x <= max(u0, u1) + 1e-6) : special(u0, u1, specialU);
          const sorted = [...pts].sort((x, y) => x - y);
          return fwd ? sorted : sorted.reverse();
        };
        const sideV = (/** @type {number} */ u, /** @type {boolean} */ fwd) => {
          const pts = onStrip(u, uIn0, uIn1) ? Lv.filter((x) => x >= min(v0, v1) - 1e-6 && x <= max(v0, v1) + 1e-6) : special(v0, v1, specialV);
          const sorted = [...pts].sort((x, y) => (v0 < v1 ? x - y : y - x));
          return fwd ? sorted : sorted.reverse();
        };
        /** @type {number[]} */ const loop = [];
        const add = (/** @type {number} */ u, /** @type {number} */ v) => {
          const i = iu(u), j = jv(v);
          loop.push(i >= 0 && j >= 0 ? flat(i, j) : flatAt(f, u, v, uvAt, groundAO));
        };
        for (const u of sideU(v0, true).slice(0, -1)) add(u, v0);
        for (const v of sideV(u1, true).slice(0, -1)) add(u1, v);
        for (const u of sideU(v1, false).slice(0, -1)) add(u, v1);
        for (const v of sideV(u0, false).slice(0, -1)) add(u0, v);
        const mid = flatAt(f, (u0 + u1) / 2, (v0 + v1) / 2, uvAt, groundAO);
        for (let k = 0; k < loop.length; k++) tri(mid, loop[k], loop[(k + 1) % loop.length], f.n);
      }
    }
  }

  /** A vertex on a face's flat at face coordinates (u, v), for points not on the line sets. */
  function flatAt(/** @type {any} */ f, /** @type {number} */ u, /** @type {number} */ v, /** @type {any} */ uvAt, /** @type {any} */ groundAO) {
    const p = [f.org[0] + f.U[0] * u + f.Vv[0] * v, f.org[1] + f.U[1] * u + f.Vv[1] * v, f.org[2] + f.U[2] * u + f.Vv[2] * v];
    const back = p[2] < -D / 2, za = back ? p[2] + D : p[2], [tu, tv] = uvAt(p);
    return vert(p[0], p[1], za, back ? -1 : 0, f.n, f.U, f.Vv, tu, tv, groundAO(p[1]), 0, 0);
  }

  /** On the top or bottom: the four corners of a core's cell between the cell's square corner and the rim's arc. */
  function fillets(/** @type {any} */ f, /** @type {ReturnType<typeof cellOf>} */ h, /** @type {any} */ uvAt) {
    const y = f.org[1], R = s.radius + s.rim;
    const out = outline(h, R, y, 0);
    // corners of the cell, in the same order as the outline's arcs
    const sq = [[h.x0, -h.f], [h.x1, -h.f], [h.x1, -(D - h.b)], [h.x0, -(D - h.b)]];
    for (let k = 0; k < 4; k++) {
      const [cx, cz] = sq[k], back = cz < -D / 2, [u, v] = uvAt([cx, y, cz]);
      const c = vert(cx, y, back ? cz + D : cz, back ? -1 : 0, f.n, f.U, f.Vv, u, v, 1, 0, 0);
      const arc = out.filter((o) => o.k === k).map((o) => {
        const bk = o.z < -D / 2, [tu, tv] = uvAt([o.x, y, o.z]);
        return vert(o.x, y, bk ? o.z + D : o.z, bk ? -1 : 0, f.n, f.U, f.Vv, tu, tv, 1, 0, 0);
      });
      for (let i = 0; i < arc.length - 1; i++) tri(c, arc[i], arc[i + 1], f.n);
    }
  }

  /**
   * A core's outline: a rounded rectangle round the cell `h` inset by `inset`, corner radius R, at height y. The four
   * arcs (k = 0 front left, 1 front right, 2 back right, 3 back left), each from its start to its end.
   * @param {ReturnType<typeof cellOf>} h @param {number} R @param {number} y @param {number} inset
   */
  function outline(h, R, y, inset) {
    const N = 5, x0 = h.x0 + inset, x1 = h.x1 - inset, zf = -(h.f + inset), zb = -(D - h.b - inset);
    const ctr = [[x0 + R, zf - R], [x1 - R, zf - R], [x1 - R, zb + R], [x0 + R, zb + R]];
    const start = [PI, PI * 1.5, 0, PI * 0.5];   // angles in (x, -z): front left starts pointing -x
    /** @type {{ x: number, z: number, k: number, nx: number, nz: number }[]} */
    const pts = [];
    for (let k = 0; k < 4; k++) {
      for (let i = 0; i <= N; i++) {
        const a = start[k] + (PI / 2) * (i / N), nx = cos(a), nz = -sin(a);
        // arcs go: front left from -x round to +z(front), so the outline runs front left, front right, back right, back left
        pts.push({ x: ctr[k][0] + R * nx, z: ctr[k][1] + R * nz, k, nx, nz });
      }
    }
    return pts;
  }

  // ---------- the six faces ----------
  const lx = plain(LX), ly = plain(LY), lzDown = LZ;                  // z from 0 back to -D
  face({ n: [0, 0, 1], U: [1, 0, 0], Vv: [0, 1, 0], org: [0, 0, 0], lu: lx, lv: ly, uz: false, vz: false });
  face({ n: [0, 0, -1], U: [1, 0, 0], Vv: [0, 1, 0], org: [0, 0, -D], lu: lx, lv: ly, uz: false, vz: false });
  face({ n: [-1, 0, 0], U: [0, 0, 1], Vv: [0, 1, 0], org: [0, 0, 0], lu: lzDown, lv: ly, uz: true, vz: false });
  face({ n: [1, 0, 0], U: [0, 0, 1], Vv: [0, 1, 0], org: [W, 0, 0], lu: lzDown, lv: ly, uz: true, vz: false });
  face({ n: [0, -1, 0], U: [1, 0, 0], Vv: [0, 0, 1], org: [0, 0, 0], lu: lx, lv: lzDown, uz: false, vz: true, holes: cellsTop });
  face({ n: [0, 1, 0], U: [1, 0, 0], Vv: [0, 0, 1], org: [0, H, 0], lu: lx, lv: lzDown, uz: false, vz: true, holes: cellsBot });

  // ---------- the cores: from the top rim, down the tapered walls, to the bottom rim ----------
  const ROWS = 9;
  for (let c = 0; c < 2; c++) {
    const [su, sv] = seedUV();
    /** @type {{ y: number, h: ReturnType<typeof cellOf>, R: number, inset: number }[]} */
    const rs = [{ y: 0, h: cellsTop[c], R: s.radius + s.rim, inset: 0 }];
    for (let r = 0; r <= ROWS; r++) {
      const y = s.rim + (H - 2 * s.rim) * r / ROWS;
      rs.push({ y, h: cellOf(cores(s, y)[c]), R: s.radius, inset: s.rim });
    }
    rs.push({ y: H, h: cellsBot[c], R: s.radius + s.rim, inset: 0 });
    const first = nv, start = I.length;
    /** @type {number[][]} */ const grid = [];
    for (const r of rs) {
      const pts = outline(r.h, r.R, r.y, r.inset);
      let along = 0;
      grid.push(pts.map((o, i) => {
        if (i) along += Math.hypot(o.x - pts[i - 1].x, o.z - pts[i - 1].z);
        const back = o.z < -D / 2, n = [-o.nx, 0, -o.nz];                     // facing into the hole
        const t = [o.nz, 0, -o.nx], depth = r.y / H;
        const ao = 0.42 + 0.58 * (1 - smooth(0, 0.78, depth));          // darker the further down
        return vert(o.x, r.y, back ? o.z + D : o.z, back ? -1 : 0, n, t, [0, 1, 0], along / s.tile + su, r.y / s.tile + sv, ao, 0, c + 1);
      }));
    }
    const ctr = [(cellsTop[c].x0 + cellsTop[c].x1) / 2, H / 2, -D / 2];
    for (let r = 0; r < grid.length - 1; r++) {
      const A = grid[r], B = grid[r + 1], n = A.length;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const px = V[A[i] * STRIDE], pz = V[A[i] * STRIDE + 2] + V[A[i] * STRIDE + 3] * D;
        const into = [ctr[0] - px, 0, ctr[2] - pz];                              // the concrete faces the core's middle
        tri(A[i], A[j], B[j], into); tri(A[i], B[j], B[i], into);
      }
    }
    smoothNormals(start, I.length, first, nv);
  }

  /** Normals averaged over the triangles each vertex is in (only these triangles, these vertices). */
  function smoothNormals(/** @type {number} */ i0, /** @type {number} */ i1, /** @type {number} */ v0, /** @type {number} */ v1) {
    const acc = new Float64Array((v1 - v0) * 3);
    for (let k = i0; k < i1; k += 3) {
      const a = I[k], b = I[k + 1], c = I[k + 2];
      const p = (/** @type {number} */ i) => [V[i * STRIDE], V[i * STRIDE + 1], V[i * STRIDE + 2] + V[i * STRIDE + 3] * D];
      const A = p(a), B = p(b), C = p(c);
      const e1 = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], e2 = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
      const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      for (const i of [a, b, c]) if (i >= v0 && i < v1) for (let q = 0; q < 3; q++) acc[(i - v0) * 3 + q] += n[q];
    }
    for (let i = v0; i < v1; i++) {
      const x = acc[(i - v0) * 3], y = acc[(i - v0) * 3 + 1], z = acc[(i - v0) * 3 + 2], l = Math.hypot(x, y, z);
      if (l < 1e-12) continue;
      V[i * STRIDE + 4] = x / l; V[i * STRIDE + 5] = y / l; V[i * STRIDE + 6] = z / l;
    }
  }

  return { data: new Float32Array(V), index: new Uint32Array(I), vertices: nv, D0: D };
}

/** A small seeded random: the same block every time for the same seed. @param {number} a */
function mulberry(a) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
