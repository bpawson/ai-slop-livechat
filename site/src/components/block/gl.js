// @ts-check
// The real block's renderer: WebGL2 and two small shaders of its own, no library. It draws the concrete (mesh.js's
// shape, Blender's maps from tools/block3d/) and the shadow it sits in, on a canvas under the DOM faces, with the
// same camera as the stage's CSS perspective, so the face in front (real DOM, flat at rest) sits exactly on it.
// It draws only when asked: while the block moves, when the window changes. Nothing at rest.

import { shape, buildMesh, STRIDE } from './mesh.js';
import { viewProj } from './motion.js';

const MAPS = { color: '/memefx/block/concrete.webp', height: '/memefx/block/height.webp', chips: '/memefx/block/chips.bin' };
/** The light, the same one motion.js's shadeFor() lights the DOM faces' panels with (upper left, a little ambient). */
const LIGHT = (() => { const v = [-0.3, -0.75, 0.6], n = Math.hypot(...v); return v.map((x) => x / n); })();
const LIT_FRONT = 0.2 + 0.8 * LIGHT[2];
/** Software WebGL (no graphics chip): the CSS block is quicker there. */
const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render/i;

const BLOCK_VS = `#version 300 es
layout(location=0) in vec4 aPos; layout(location=1) in vec3 aNor; layout(location=2) in vec3 aTan;
layout(location=3) in vec3 aBit; layout(location=4) in vec2 aUV; layout(location=5) in vec3 aEx;
uniform mat4 uVP, uM; uniform float uD, uD0, uTile;
out vec3 vP, vW, vN, vT, vB, vNl, vEx; out vec2 vUV;
void main() {
  vec3 p = vec3(aPos.x, aPos.y, aPos.z + aPos.w * uD);
  vec4 w = uM * vec4(p, 1.0);
  mat3 R = mat3(uM);
  vP = p; vW = w.xyz; vN = R * aNor; vT = R * aTan; vB = R * aBit; vNl = aNor; vEx = aEx;
  vUV = aUV + vec2(aTan.z, aBit.z) * (aPos.w * (uD - uD0)) / uTile;
  gl_Position = uVP * w;
}`;

const BLOCK_FS = `#version 300 es
precision highp float;
uniform sampler2D uCol, uHgt;
uniform vec3 uL, uLl, uEye; uniform vec4 uC0, uC1; uniform float uBump, uLit0, uTexel, uD;
uniform vec2 uWH, uRim; uniform int uPages;
in vec3 vP, vW, vN, vT, vB, vNl, vEx; in vec2 vUV;
out vec4 o;
float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vnoise(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
// round a painted panel (a page on this face): the concrete just outside its edge is in its shadow, so it sits in
// the block, not on it. Pages: 1 front, 2 right, 4 left, 8 bottom, 16 top (the faces carrying a page right now).
float panel(vec3 p, vec3 n) {
  vec2 q, size, inset; int bit;
  float kx = uD / uWH.x, ky = uD / uWH.y;
  if (n.z > 0.9) { bit = 1; q = p.xy; size = uWH; inset = uRim; }
  else if (n.x > 0.9) { bit = 2; q = vec2(-p.z, p.y); size = vec2(uD, uWH.y); inset = vec2(uRim.x * kx, uRim.y); }
  else if (n.x < -0.9) { bit = 4; q = vec2(p.z + uD, p.y); size = vec2(uD, uWH.y); inset = vec2(uRim.x * kx, uRim.y); }
  else if (n.y > 0.9) { bit = 8; q = vec2(p.x, -p.z); size = vec2(uWH.x, uD); inset = vec2(uRim.x, uRim.y * ky); }
  else if (n.y < -0.9) { bit = 16; q = vec2(p.x, p.z + uD); size = vec2(uWH.x, uD); inset = vec2(uRim.x, uRim.y * ky); }
  else return 1.0;
  if ((uPages & bit) == 0) return 1.0;
  vec2 d = max(inset - q, q - (size - inset));
  return 1.0 - 0.32 * (1.0 - smoothstep(0.0, 4.5, max(d.x, d.y)));
}
// inside a core: does the light get down to here through the opening at the top? (x0, x1, front z, back z)
float shaft(vec3 p, vec4 c) {
  if (uLl.y >= -0.01) return 0.0;
  float t = -p.y / uLl.y; vec3 q = p + t * uLl;
  float m = min(min(q.x - c.x, c.y - q.x), min(c.z - q.z, q.z - c.w));
  float pen = 1.5 + t * 0.03;
  return smoothstep(-pen, pen, m);
}
void main() {
  vec3 Ng = normalize(vN), T = normalize(vT), B = normalize(vB);
  float h0 = texture(uHgt, vUV).r;
  float hx = texture(uHgt, vUV + vec2(uTexel, 0.0)).r - texture(uHgt, vUV - vec2(uTexel, 0.0)).r;
  float hy = texture(uHgt, vUV + vec2(0.0, uTexel)).r - texture(uHgt, vUV - vec2(0.0, uTexel)).r;
  vec3 N = normalize(Ng - (T * hx + B * hy) * uBump);
  vec3 alb = texture(uCol, vUV).rgb;
  // the whole block's slow unevenness (so the tile never shows), a bloom of salt here and there, dust on what faces up
  float big = vnoise(vP / 520.0) * 0.6 + vnoise(vP / 160.0 + 7.1) * 0.4;
  alb *= 0.92 + 0.16 * big;
  // handling grime and weather: soft darker blotches, a little more of them low down where the ground splashes
  float grime = smoothstep(0.5, 0.85, vnoise(vP / 110.0 + 11.3)) * (0.5 + 0.5 * smoothstep(0.4, 1.0, vP.y / uWH.y));
  alb *= 1.0 - 0.12 * grime * (0.6 + 0.4 * h0);
  float salt = smoothstep(0.66, 0.9, vnoise(vP / 260.0 + 3.3)) * smoothstep(0.35, 0.75, h0);
  alb = mix(alb, vec3(0.84, 0.83, 0.8), salt * 0.2);
  alb = mix(alb, alb * 0.9 + 0.1, smoothstep(0.5, 1.0, -vNl.y) * 0.35);
  // a fresh chip shows the paler, rougher stuff inside
  float wear = clamp(vEx.y, 0.0, 1.0);
  alb = mix(alb, alb * 1.07 + 0.035, wear);
  float ao = vEx.x * panel(vP, vNl);
  float sun = 1.0;
  if (vEx.z > 0.5) sun = shaft(vP, vEx.z < 1.5 ? uC0 : uC1);
  float dif = max(dot(N, uL), 0.0) * sun;
  // the sky lights what faces up a little more than what faces down (so the bumps show in the shade too), and the
  // light off the far walls fills the cores: a hole in a block is dark, never black
  float amb = 0.2 - 0.09 * N.y + 0.12 * step(0.5, vEx.z);
  float lit = (amb * ao + 0.8 * dif * mix(1.0, ao, 0.4)) / uLit0;
  vec3 V = normalize(uEye - vW), H = normalize(uL + V);
  float spec = pow(max(dot(N, H), 0.0), 20.0) * 0.045 * sun * (0.6 + 0.4 * h0);
  o = vec4(alb * lit + spec, 1.0);
}`;

// the shadow the block sits in: a dark pool on the floor, worked out from where the block's foot is
const FLOOR_VS = `#version 300 es
layout(location=0) in vec2 aXZ;
uniform mat4 uVP; uniform float uY;
out vec3 vW;
void main() { vW = vec3(aXZ.x, uY, aXZ.y); gl_Position = uVP * vec4(vW, 1.0); }`;
const FLOOR_FS = `#version 300 es
precision highp float;
uniform mat4 uMi; uniform vec2 uSize; uniform float uSoft;
in vec3 vW; out vec4 o;
void main() {
  vec3 p = (uMi * vec4(vW, 1.0)).xyz;
  vec2 q = vec2(p.x - uSize.x * 0.5, p.z + uSize.y * 0.5), d = abs(q) - uSize * 0.5;
  float sd = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
  float a = 0.82 * (1.0 - smoothstep(-uSoft * 0.4, uSoft, sd)) + 0.28 * exp(-max(sd, 0.0) / (uSize.x * 0.1));
  o = vec4(0.0, 0.0, 0.0, clamp(a, 0.0, 0.9));
}`;

/** @typedef {{ W: number, H: number, P: number, left: number, top: number, SW: number, SH: number, ox: number, oy: number, rx: number, ry: number }} View */
/** @typedef {Awaited<ReturnType<typeof createReal>>} Real */

/**
 * Makes the real block, or null when this device shouldn't have it (no WebGL2, software WebGL, a map that won't
 * load). `force`: draw it even with software WebGL (the page checker's browser has no graphics chip).
 * @param {{ force?: boolean, onLost: () => void }} o
 */
export async function createReal({ force = false, onLost }) {
  const canvas = document.createElement('canvas');
  canvas.className = 'real';
  canvas.setAttribute('aria-hidden', 'true');
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: true, depth: true, stencil: false, failIfMajorPerformanceCaveat: !force, powerPreference: 'default' });
  if (!gl) return null;
  if (!force) {
    let name = String(gl.getParameter(gl.RENDERER) || '');
    if (/^webkit webgl$/i.test(name)) { const dbg = gl.getExtension('WEBGL_debug_renderer_info'); if (dbg) name = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || ''); }
    if (SOFTWARE.test(name)) return null;
  }
  const block = program(gl, BLOCK_VS, BLOCK_FS), floor = program(gl, FLOOR_VS, FLOOR_FS);
  if (!block || !floor) return null;

  const fetched = await Promise.all([image(MAPS.color), image(MAPS.height), fetch(MAPS.chips).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null)]);
  const [colorImg, heightImg, chipBuf] = fetched;
  if (!colorImg || !heightImg || !chipBuf || gl.isContextLost()) return null;
  const chips = new Uint8Array(chipBuf);
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  /** @param {ImageBitmap} img @param {number} unit @param {boolean} one */
  const texture = (img, unit, one) => {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, one ? gl.R8 : gl.RGBA8, one ? gl.RED : gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    img.close();
  };
  const hgtSize = heightImg.width;
  texture(colorImg, 0, false);
  texture(heightImg, 1, true);

  // the block's buffers (rebuilt when the window changes size) and the floor's one quad
  const vao = gl.createVertexArray(), vbo = gl.createBuffer(), ibo = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
  const F = 4;
  [[0, 4, 0], [1, 3, 4], [2, 3, 7], [3, 3, 10], [4, 2, 13], [5, 3, 15]].forEach(([loc, n, off]) => {
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, n, gl.FLOAT, false, STRIDE * F, off * F);
  });
  const fvao = gl.createVertexArray(), fvbo = gl.createBuffer();
  gl.bindVertexArray(fvao);
  gl.bindBuffer(gl.ARRAY_BUFFER, fvbo);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  let count = 0, built = '', dpr = 1;
  /** @type {ReturnType<typeof shape> | null} */ let s = null;
  /** @type {View | null} */ let view = null;
  let VP = new Float32Array(16);
  let lost = false;
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; onLost(); });

  /**
   * The window changed (or this is the first time): the canvas's pixels, the camera, and the block's shape for a
   * W x H front and depth D (rebuilt only when those change).
   * @param {View} v @param {number} D
   */
  function size(v, D) {
    if (lost) return;
    view = v;
    // the concrete never needs more than 1.5 pixels a CSS pixel (the text is the DOM's, always sharp)
    dpr = Math.min(1.5, devicePixelRatio || 1);
    const w = Math.round(v.SW * dpr), h = Math.round(v.SH * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    VP = viewProj(v);
    const key = `${v.W}x${v.H}x${D}`;
    if (key === built) return;
    built = key;
    s = shape(v.W, v.H, D);
    const m = buildMesh(s, chips);
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, m.data, gl.STATIC_DRAW);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.index, gl.STATIC_DRAW);
    count = m.index.length;
    gl.bindVertexArray(fvao);
    gl.bindBuffer(gl.ARRAY_BUFFER, fvbo);
    const x0 = -v.SW, x1 = 2 * v.SW, z0 = -4 * Math.max(v.W, D), z1 = v.P * 0.6;
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([x0, z0, x1, z0, x0, z1, x1, z1]), gl.STATIC_DRAW);
    gl.bindVertexArray(null);
  }

  /**
   * One frame: the block at model matrix M (block coordinates to stage pixels), D deep, with pages on the faces in
   * `pages` (motion.js's PAGE bits).
   * @param {Float32Array} M @param {number} D @param {number} pages
   */
  function draw(M, D, pages) {
    if (lost || !s || !view) return;
    const v = view, sh = s;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const Mi = invertRigid(M);
    // the floor's shadow, under everything
    gl.useProgram(floor.p);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniformMatrix4fv(floor.u.uVP, false, VP);
    gl.uniformMatrix4fv(floor.u.uMi, false, Mi);
    gl.uniform1f(floor.u.uY, v.top + v.H);
    gl.uniform2f(floor.u.uSize, v.W, D);
    gl.uniform1f(floor.u.uSoft, 10 + v.W * 0.02);
    gl.bindVertexArray(fvao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    // the block
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.frontFace(gl.CW);
    gl.useProgram(block.p);
    const u = block.u;
    gl.uniformMatrix4fv(u.uVP, false, VP);
    gl.uniformMatrix4fv(u.uM, false, M);
    gl.uniform1f(u.uD, D);
    gl.uniform1f(u.uD0, sh.D);
    gl.uniform1f(u.uTile, sh.tile);
    gl.uniform3f(u.uL, LIGHT[0], LIGHT[1], LIGHT[2]);
    // the light in the block's own coordinates (for the cores' shafts): the inverse of the turn
    gl.uniform3f(u.uLl, Mi[0] * LIGHT[0] + Mi[4] * LIGHT[1] + Mi[8] * LIGHT[2], Mi[1] * LIGHT[0] + Mi[5] * LIGHT[1] + Mi[9] * LIGHT[2], Mi[2] * LIGHT[0] + Mi[6] * LIGHT[1] + Mi[10] * LIGHT[2]);
    gl.uniform3f(u.uEye, v.ox, v.oy, v.P);
    const k = coreRects(sh, D);
    gl.uniform4f(u.uC0, k[0][0], k[0][1], k[0][2], k[0][3]);
    gl.uniform4f(u.uC1, k[1][0], k[1][1], k[1][2], k[1][3]);
    gl.uniform1f(u.uBump, 2.2 * hgtSize / sh.tile);
    gl.uniform1f(u.uTexel, 1 / hgtSize);
    gl.uniform1f(u.uLit0, LIT_FRONT);
    gl.uniform2f(u.uWH, v.W, v.H);
    gl.uniform2f(u.uRim, v.rx, v.ry);
    gl.uniform1i(u.uPages, pages);
    gl.uniform1i(u.uCol, 0);
    gl.uniform1i(u.uHgt, 1);
    gl.bindVertexArray(vao);
    gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, 0);
    gl.bindVertexArray(null);
  }

  function destroy() {
    canvas.remove();
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }

  return { canvas, size, draw, destroy, lost: () => lost, stats: () => ({ triangles: count / 3, dpr, maps: hgtSize }) };
}

/** The cores' openings at the top, in block coordinates: x0, x1, the front z and the back z. @param {any} s @param {number} D */
function coreRects(s, D) {
  const e = s.end, w = s.web / 2, f = -s.shell, b = -D + s.shell;
  return [[e, s.W / 2 - w, f, b], [s.W / 2 + w, s.W - e, f, b]];
}

/** The inverse of a turn-and-move matrix (no scale): transpose the turn, undo the move. @param {Float32Array} m */
function invertRigid(m) {
  const o = new Float32Array(16);
  o[0] = m[0]; o[1] = m[4]; o[2] = m[8];
  o[4] = m[1]; o[5] = m[5]; o[6] = m[9];
  o[8] = m[2]; o[9] = m[6]; o[10] = m[10];
  o[12] = -(o[0] * m[12] + o[4] * m[13] + o[8] * m[14]);
  o[13] = -(o[1] * m[12] + o[5] * m[13] + o[9] * m[14]);
  o[14] = -(o[2] * m[12] + o[6] * m[13] + o[10] * m[14]);
  o[15] = 1;
  return o;
}

/** @param {string} src */
async function image(src) {
  try {
    const r = await fetch(src);
    if (!r.ok) return null;
    return await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  } catch { return null; }
}

/** @param {WebGL2RenderingContext} gl @param {string} vs @param {string} fs */
function program(gl, vs, fs) {
  const p = gl.createProgram();
  for (const [type, src] of /** @type {const} */ ([[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]])) {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    gl.attachShader(p, sh);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null;
  /** @type {Record<string, WebGLUniformLocation | null>} */
  const u = {};
  for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) {
    const info = gl.getActiveUniform(p, i);
    if (info) u[info.name] = gl.getUniformLocation(p, info.name);
  }
  return { p, u };
}
