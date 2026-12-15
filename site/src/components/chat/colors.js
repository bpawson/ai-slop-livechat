// @ts-check
// Chatter colours, the same maths as slopchat/render.py, so a chatter keeps their colour in the browser
// preview and in the exported MP4.

// The AI SLOP LIVECHAT label: the site's flat safety-yellow plate with its darker bottom edge, black text (12:1)
export const LABEL = Object.freeze({ plate: '#f5c400', edge: '#d9ad00', ink: '#000000' });
/** [on dark, on light] per role */
export const ROLE_COLORS = Object.freeze({
  viewer: ['#b0b0b0', '#606068'], member: ['#ff85df', '#b0137f'], mod: ['#7896ff', '#2852d6'], real: ['#ffd666', '#b07400'],
  creator: ['#f5c400', '#946800'], // the creator reads as the label's safety yellow (a dark ochre on light panels, 5:1)
});
export const VIVID = Object.freeze({
  dark: ['#ff4f4f', '#4f8bff', '#3ddc6a', '#ff7a3d', '#9acd32', '#ff4500', '#2ec27e', '#daa520', '#d2691e',
    '#5f9ea0', '#1e90ff', '#ff69b4', '#a26bff', '#00e68a', '#ffd23f'],
  light: ['#c81e1e', '#1d4ed8', '#15803d', '#c2410c', '#4d7c0f', '#b91c1c', '#047857', '#a16207', '#9a3412',
    '#0e7490', '#1d4ed8', '#be185d', '#6d28d9', '#047857', '#a16207'],
});

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();

/** Same as zlib.crc32 in render.py. @param {string} str @returns {number} */
export function crc32(str) {
  let c = 0xffffffff;
  for (const b of new TextEncoder().encode(str)) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** @param {string} h #rrggbb @returns {number[]} */
export const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
/** @param {number[]} c 0..255 @returns {string} */
export const hex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');

/** WCAG relative luminance of 0..255 RGB. @param {number[]} c */
export function luminance(c) {
  const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** WCAG contrast ratio, 1 to 21. @param {number[]} a @param {number[]} b */
export function contrast(a, b) {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Paid plans pick the label's colours; its letters always stay at least this far from the plate. */
export const LABEL_CONTRAST = 7;
/**
 * The label as drawn: the colours asked for when the letters read at LABEL_CONTRAST on the plate; else black or
 * white letters, whichever reads better, and if even that falls short the plate is lightened (black letters) or
 * darkened (white ones) just enough. The edge is the plate 11.5% darker. render.py label_colors is the same maths.
 * @param {string} [plate] @param {string} [ink] @returns {{ plate: string, edge: string, ink: string, fixed: boolean }}
 */
export function labelColors(plate = LABEL.plate, ink = LABEL.ink) {
  const ok = /^#[0-9a-f]{6}$/i;
  if (!ok.test(plate)) plate = LABEL.plate;
  if (!ok.test(ink)) ink = LABEL.ink;
  let p = rgb(plate), i = rgb(ink);
  const fixed = contrast(p, i) < LABEL_CONTRAST;
  if (fixed) {
    const black = [0, 0, 0], white = [255, 255, 255];
    i = contrast(p, black) >= contrast(p, white) ? black : white;
    const to = i === black ? 255 : 0, from = rgb(plate);
    for (let k = 1; k <= 50 && contrast(p, i) < LABEL_CONTRAST; k++) p = from.map((v) => Math.floor(v + ((to - v) * k) / 50 + 0.5));
  }
  return { plate: hex(p), edge: hex(p.map((v) => v - Math.floor(v * 0.115 + 0.5))), ink: hex(i), fixed };
}
/** @param {string} h */
export const isLight = (h) => { const [r, g, b] = rgb(h); return 0.2126 * r + 0.7152 * g + 0.0722 * b > 150; };
/** @param {string} h @param {number} a */
export const rgba = (h, a) => `rgba(${rgb(h).join(',')},${a})`;

/**
 * A chatter's name colour.
 * @param {string} user
 * @param {string} role       viewer | member | mod | real | creator
 * @param {string} mode       'role', 'vivid' or a fixed '#rrggbb'
 * @param {boolean} light     drawn on a light panel
 */
export function nameColor(user, role, mode, light) {
  const li = light ? 1 : 0;
  const roles = /** @type {Record<string, string[]>} */ (ROLE_COLORS);
  if (role === 'real' || role === 'creator') return roles[role][li]; // they always read as themselves
  if (mode === 'vivid') { const pal = VIVID[light ? 'light' : 'dark']; return pal[crc32(user) % pal.length]; }
  if (mode.startsWith('#')) return mode;
  return (roles[role] || roles.viewer)[li];
}
