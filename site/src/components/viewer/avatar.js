// @ts-check
// A creator's avatar on the viewers' pages: their https image, or their initial on their colour (dark letters on a
// light colour, white on a dark one). Only an API-checked #rrggbb colour and an https:// image are used.

import { h } from '../account/ui.js';

const HEX = /^#[0-9a-f]{6}$/i;
/** WCAG relative luminance. @param {string} hex */
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** @param {{ display_name?: string | null, handle?: string, avatar_url?: string | null, avatar_color?: string | null }} p @param {'big' | 'small'} [size] */
export function avatar(p, size = 'small') {
  const color = HEX.test(p.avatar_color || '') ? String(p.avatar_color) : '#f5c400';
  const initial = ((p.display_name || p.handle || '?').trim()[0] || '?').toUpperCase();
  const el = h('span', { class: `av ${size}`, 'aria-hidden': 'true', style: { background: color, color: luminance(color) > 0.179 ? '#000' : '#fff' } });
  if (p.avatar_url && /^https:\/\//.test(p.avatar_url)) {
    const img = h('img', { src: p.avatar_url, alt: '', referrerpolicy: 'no-referrer', onerror: () => { img.remove(); el.textContent = initial; } });
    el.append(img);
  } else el.textContent = initial;
  return el;
}
