// @ts-check
// "Match my video": the colours a video is made of (a few frames' pixels, grouped with k-means), and a chat look
// made from them: the panel from the video's own main colour, the names in its strongest colour, the text and the
// names always readable on the panel (contrast at least 7:1 and 4.5:1). Pure maths, no DOM: src/tool/look-mine.js
// reads the frames; tests/unit/chat-palette.test.js checks it.

import { rgb, hex, contrast } from './colors.js';

/** @typedef {{ hex: string, rgb: number[], share: number, h: number, s: number, l: number }} Swatch */

/** @param {number[]} c 0..255 @returns {[number, number, number]} hue 0..360, saturation and lightness 0..1 */
export function hsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
/** @param {number} h @param {number} s @param {number} l @returns {number[]} 0..255 */
export function fromHsl(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [r, g, b].map((v) => Math.min(255, Math.max(0, Math.round((v + m) * 255))));
}

/**
 * The main colours of some pixels (RGBA, as getImageData gives them), biggest share first.
 * @param {ArrayLike<number>} px @param {number} [k] @returns {Swatch[]}
 */
export function palette(px, k = 6) {
  /** @type {number[][]} */ const pts = [];
  const step = Math.max(1, Math.floor(px.length / 4 / 6000)) * 4;
  for (let i = 0; i + 3 < px.length; i += step) if (px[i + 3] > 127) pts.push([px[i], px[i + 1], px[i + 2]]);
  if (!pts.length) return [];
  const d2 = (/** @type {number[]} */ a, /** @type {number[]} */ b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  // seeds: the average, then each next one the pixel farthest from those so far (the same every time)
  const mean = [0, 1, 2].map((j) => pts.reduce((s, p) => s + p[j], 0) / pts.length);
  const cs = [mean];
  while (cs.length < Math.min(k, pts.length)) {
    let far = pts[0], best = -1;
    for (const p of pts) { const d = Math.min(...cs.map((c) => d2(p, c))); if (d > best) { best = d; far = p; } }
    if (best <= 0) break;
    cs.push([...far]);
  }
  /** @type {number[]} */ let who = [];
  for (let it = 0; it < 10; it++) {
    who = pts.map((p) => { let bi = 0, bd = Infinity; cs.forEach((c, i) => { const d = d2(p, c); if (d < bd) { bd = d; bi = i; } }); return bi; });
    const sum = cs.map(() => [0, 0, 0, 0]);
    pts.forEach((p, i) => { const s = sum[who[i]]; s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3]++; });
    sum.forEach((s, i) => { if (s[3]) cs[i] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]]; });
  }
  const n = cs.map((_, i) => who.filter((w) => w === i).length);
  return cs.map((c, i) => {
    const r = c.map(Math.round), [h, s, l] = hsl(r);
    return { hex: hex(r), rgb: r, share: n[i] / pts.length, h, s, l };
  }).filter((s) => s.share > 0).sort((a, b) => b.share - a.share);
}

/**
 * The colour moved lighter or darker (its hue kept) until it reads at min on bg.
 * @param {number[]} c @param {number[]} bg @param {number} min @returns {number[]}
 */
export function readable(c, bg, min) {
  if (contrast(c, bg) >= min) return c;
  const [h, s, l] = hsl(c), up = hsl(bg)[2] < 0.5;
  for (let k = 1; k <= 50; k++) {
    const out = fromHsl(h, s, Math.min(1, Math.max(0, l + (up ? 1 : -1) * k * 0.02)));
    if (contrast(out, bg) >= min) return out;
  }
  return up ? [255, 255, 255] : [0, 0, 0];
}

/** The three ways a palette becomes a look; "Mix again" goes round them. */
export const MIXES = Object.freeze(['dark', 'tinted', 'light']);

/**
 * A look from a video's palette: the overlay colours to set (the rest of the look stays yours).
 * @param {Swatch[]} pal @param {number} [mix] which of MIXES (any whole number goes round)
 * @returns {{ patch: Record<string, string>, accent: string, mix: string }}
 */
export function lookFrom(pal, mix = 0) {
  const kind = MIXES[((mix % MIXES.length) + MIXES.length) % MIXES.length];
  const main = pal[0] || { h: 0, s: 0, l: 0.1 };
  const strong = pal.filter((p) => p.s >= 0.3 && p.l >= 0.18 && p.l <= 0.86).sort((a, b) => b.share * b.s - a.share * a.s);
  const vivid = strong.length ? strong : [...pal].sort((a, b) => b.s - a.s);
  const acc = vivid[Math.floor(mix / MIXES.length) % Math.max(1, vivid.length)] || { h: 50, s: 0, l: 0.7 };
  const panel = kind === 'light' ? fromHsl(main.h, Math.min(0.3, main.s), 0.94)
    : kind === 'tinted' ? fromHsl(acc.h, Math.min(0.55, Math.max(0.25, acc.s)), 0.13)
      : fromHsl(main.h, Math.min(0.4, main.s), 0.08);
  const dark = kind !== 'light';
  const text = readable(fromHsl(main.h, 0.12, dark ? 0.94 : 0.1), panel, 7);
  const names = readable(fromHsl(acc.h, Math.min(1, Math.max(0.55, acc.s)), dark ? 0.62 : 0.36), panel, 4.5);
  const outline = fromHsl(main.h, Math.min(0.4, main.s), dark ? 0.04 : 0.98);
  return {
    patch: { panel_color: hex(panel), bubble_color: hex(panel), text_color: hex(text), name_colors: hex(names), outline_color: hex(outline) },
    accent: hex(names), mix: kind,
  };
}

/** Names in this colour, made readable on the panel (a swatch picked by hand). @param {string} c @param {string} panel */
export const namesOn = (c, panel) => hex(readable(rgb(c), rgb(panel), 4.5));
