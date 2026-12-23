// @ts-check
// Green-screen exports: the chat drawn on pure #00FF00 so a creator can key it out in OBS or an editor.
// OBS's Chroma Key at its defaults (Similarity 400, Smoothness 80) removes every colour whose chroma is
// within 0.48 of the key, however dark or bright it is, so a see-through panel (dark green on the key) or a
// green name vanishes and the text floats. greenOverlay() asks the renderer for a solid panel and for every
// colour it draws to sit at least KEY_SAFE away from the key, its soft edges included (blendDistance).
// slopchat/green.py is the same maths (tests/test_green.py checks they agree colour for colour).

import { rgb as rgbOf, hex } from './colors.js';

export const GREEN = '#00FF00';

// OBS obs-filters chroma key: BT.709 video-range Cb/Cr of 0..1 RGB, distance in the (Cr, Cb) plane
const CB = [-0.100644, -0.338572, 0.439216, 0.501961];
const CR = [0.439216, -0.398942, -0.040274, 0.501961];
/** Greys sit 0.523 from green; OBS's default cut-off plus its soft edge is 0.48. */
export const KEY_SAFE = 0.5;

/** @param {number[]} rgb 0..255 @returns {[number, number]} */
const chroma = ([r, g, b]) => [CR[0] * r / 255 + CR[1] * g / 255 + CR[2] * b / 255 + CR[3],
  CB[0] * r / 255 + CB[1] * g / 255 + CB[2] * b / 255 + CB[3]];
/** not hypot: sqrt rounds the same in Python, so green.py agrees exactly */
const len = (/** @type {number} */ x, /** @type {number} */ y) => Math.sqrt(x * x + y * y);

/** How far a colour is from the key, as OBS measures it. @param {number[]} rgb @param {string} [key] */
export function keyDistance(rgb, key = GREEN) {
  const [a, b] = chroma(rgb), [ka, kb] = chroma(rgbOf(key));
  return len(a - ka, b - kb);
}

/**
 * The nearest the key gets to the colour or any mix of it with a grey (its soft edge on a dark panel, or the
 * colour sample 4:2:0 video shares between it and its neighbours). Every grey has the same chroma, so that's the
 * line from the colour to neutral; for a yellow it dips closer to green than the yellow itself.
 * @param {number[]} rgb @param {string} [key]
 */
export function blendDistance(rgb, key = GREEN) {
  const [a, b] = chroma(rgb), [ka, kb] = chroma(rgbOf(key));
  const dx = CR[3] - a, dy = CB[3] - b, dd = dx * dx + dy * dy;
  const t = dd ? Math.min(1, Math.max(0, ((ka - a) * dx + (kb - b) * dy) / dd)) : 0;
  return len(a + t * dx - ka, b + t * dy - kb);
}

const KR = 0.2126, KB = 0.0722; // BT.709 luma weights
const clamp = (/** @type {number} */ v) => Math.min(255, Math.max(0, Math.round(v)));
const luma = (/** @type {number[]} */ c) => KR * c[0] + (1 - KR - KB) * c[1] + KB * c[2];
/** chroma() backwards at a given brightness (luma 0..255). @returns {number[]} */
function fromChroma(/** @type {number} */ y, /** @type {number} */ cr, /** @type {number} */ cb) {
  const pr = (cr - CR[3]) * 255 / 224, pb = (cb - CB[3]) * 255 / 224;
  const r = y + 2 * (1 - KR) * pr * 255, b = y + 2 * (1 - KB) * pb * 255;
  return [r, (y - KR * r - KB * b) / (1 - KR - KB), b];
}

/**
 * The colour itself when it and its mixes with greys stay KEY_SAFE from the key (blendDistance), else the least
 * change that does. First its chroma is pushed straight away from the key at the same brightness (the hue turns
 * a little, the label's yellow goes a touch warmer, but it stays as strong); a colour that can't go that way (a
 * bright green) is mixed toward the grey of its own brightness instead (it stays as light or dark as it was, it
 * just loses its green).
 * @param {number[]} rgb 0..255 @param {string} [key] @returns {number[]}
 */
export function keySafeRgb(rgb, key = GREEN) {
  if (blendDistance(rgb, key) >= KEY_SAFE) return rgb;
  const y = luma(rgb), d0 = keyDistance(rgb, key);
  const [ca, cb] = chroma(rgb), [ka, kb] = chroma(rgbOf(key));
  if (d0 > 1e-6) {
    for (let i = 0; i < 60; i++) {
      const f = (Math.max(d0, KEY_SAFE) + i * 0.004) / d0, out = fromChroma(y, ka + (ca - ka) * f, kb + (cb - kb) * f).map(clamp);
      if (Math.abs(luma(out) - y) >= 24) break; // out of range at this brightness
      if (blendDistance(out, key) >= KEY_SAFE) return out;
    }
  }
  const a = [ca - ka, cb - kb], d = [CR[3] - ca, CB[3] - cb]; // to the key, and on to neutral
  const dd = d[0] * d[0] + d[1] * d[1], ad = a[0] * d[0] + a[1] * d[1], aa = a[0] * a[0] + a[1] * a[1];
  let k = dd ? (-ad + Math.sqrt(Math.max(0, ad * ad - dd * (aa - KEY_SAFE * KEY_SAFE)))) / dd : 1;
  for (;;) { // past the key's circle the rest of the way to grey stays outside it; rounding can land a hair short
    const out = rgb.map((v) => Math.round(v + Math.min(1, k) * (y - v)));
    if (k >= 1 || blendDistance(out, key) >= KEY_SAFE) return out;
    k += 0.01;
  }
}

/** keySafeRgb for '#rrggbb'. @param {string} h @param {string} [key] */
export const keySafe = (h, key = GREEN) => hex(keySafeRgb(rgbOf(h), key));

/**
 * What the renderer draws with on the key: a resolved overlay with key_color set gets key-safe colours and
 * (key_solid, the default) an opaque panel and bubbles. Without key_color it comes back as it was.
 * @template {Record<string, any>} O
 * @param {O} o @returns {O}
 */
export function keyedOverlay(o) {
  if (!o.key_color) return o;
  const k = (/** @type {string} */ h) => keySafe(h, o.key_color);
  // the label's own yellow stays exact (its letters' soft edges dip to 0.483, still whole in OBS: see overlay.js
  // _base); a plate or ink someone picked is made key-safe like every other colour
  const exact = (/** @type {string | undefined} */ h, /** @type {string} */ dflt) => (!h || h.toLowerCase() === dflt ? dflt : k(h));
  const solid = o.key_solid !== false;
  return {
    ...o, panel_color: k(o.panel_color), bubble_color: k(o.bubble_color), text_color: k(o.text_color),
    outline_color: k(o.outline_color), label_color: exact(o.label_color, '#f5c400'), label_ink: exact(o.label_ink, '#000000'), name_colors: o.name_colors.startsWith('#') ? k(o.name_colors) : o.name_colors,
    ...(solid ? { opacity: o.opacity > 0 ? 1 : 0, bubble_opacity: o.bubble_opacity > 0 ? 1 : 0 } : {}),
  };
}

/**
 * Makes every drawn pixel of a canvas key-safe (for what isn't drawn in a colour we chose: emoji).
 * @param {OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D} g @param {string} [key]
 */
export function keySafePixels(g, key = GREEN) {
  const { width: w, height: h } = g.canvas;
  if (!w || !h) return;
  const im = g.getImageData(0, 0, w, h), d = im.data, memo = new Map();
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue;
    const p = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
    let c = memo.get(p);
    if (!c) { c = keySafeRgb([d[i], d[i + 1], d[i + 2]], key); memo.set(p, c); }
    d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2];
  }
  g.putImageData(im, 0, 0);
}

/**
 * The overlay settings for drawing on the key colour (fill the frame with GREEN, then ov.draw).
 * solid: panels and bubbles fully opaque, so the chat keeps its ground after keying (default).
 * @template {Record<string, any>} O
 * @param {O} overlay @param {{ solid?: boolean }} [opts]
 * @returns {O & { key_color: string, key_solid: boolean }}
 */
export function greenOverlay(overlay, { solid = true } = {}) {
  return { ...overlay, key_color: GREEN, key_solid: solid };
}
