// "Match my video" (src/components/chat/palette.js): the colours a video is made of, and a look from them that
// always reads.
import { describe, it, expect } from 'vitest';
import { palette, lookFrom, readable, hsl, fromHsl, namesOn, MIXES } from '../../src/components/chat/palette.js';
import { rgb, contrast } from '../../src/components/chat/colors.js';

/** A fake frame: share of pixels per colour. @param {[number[], number][]} parts */
function frame(parts) {
  const px = [];
  for (const [c, n] of parts) for (let i = 0; i < n; i++) px.push(c[0], c[1], c[2], 255);
  return Uint8ClampedArray.from(px);
}
const desert = frame([[[214, 180, 120], 5000], [[90, 150, 220], 3000], [[40, 110, 40], 1200], [[230, 40, 60], 400], [[20, 20, 24], 400]]);

describe('the video\'s colours', () => {
  it('finds the main ones, biggest first', () => {
    const pal = palette(desert, 5);
    expect(pal.length).toBe(5);
    expect(pal[0].hex).toBe('#d6b478');
    expect(pal.map((p) => p.hex)).toContain('#e6283c');
    expect(pal.reduce((s, p) => s + p.share, 0)).toBeCloseTo(1, 6);
    expect(palette(desert, 5)).toEqual(pal); // the same every time
  });
  it('copes with nothing to look at', () => {
    expect(palette(new Uint8ClampedArray(0))).toEqual([]);
    expect(palette(frame([[[0, 0, 0], 50]]))).toHaveLength(1);
    expect(lookFrom([]).patch.panel_color).toMatch(/^#[0-9a-f]{6}$/);
  });
  it('turns hue, saturation and lightness back into the same colour', () => {
    for (const c of [[214, 180, 120], [90, 150, 220], [255, 0, 0], [12, 12, 12]]) {
      const back = fromHsl(...hsl(c));
      back.forEach((v, i) => expect(Math.abs(v - c[i])).toBeLessThanOrEqual(1));
    }
  });
});

describe('a look from them', () => {
  const pal = palette(desert, 5);
  it('always reads, every mix', () => {
    for (let m = 0; m < 9; m++) {
      const { patch } = lookFrom(pal, m);
      expect(contrast(rgb(patch.text_color), rgb(patch.panel_color))).toBeGreaterThanOrEqual(7);
      expect(contrast(rgb(patch.name_colors), rgb(patch.panel_color))).toBeGreaterThanOrEqual(4.5);
      expect(patch.bubble_color).toBe(patch.panel_color);
    }
  });
  it('goes round dark, tinted and light, then the next strong colour', () => {
    expect([0, 1, 2, 3].map((m) => lookFrom(pal, m).mix)).toEqual([...MIXES, 'dark']);
    expect(lookFrom(pal, 0).accent).not.toBe(lookFrom(pal, 3).accent);
    expect(hsl(rgb(lookFrom(pal, 2).patch.panel_color))[2]).toBeGreaterThan(0.8);
  });
  it('names in a colour you pick, still readable', () => {
    const c = namesOn('#203040', '#101010');
    expect(contrast(rgb(c), [16, 16, 16])).toBeGreaterThanOrEqual(4.5);
    expect(readable([255, 255, 255], [0, 0, 0], 7)).toEqual([255, 255, 255]);
  });
});
