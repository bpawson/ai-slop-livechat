// Link previews: the page checker's share check (tests/pages/share.mjs) and the pictures it checks against
// (public/og/, painted by tools/og/render.mjs from content/share.json).
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync, mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shareTags, shareProblems, jpegSize } from '../pages/share.mjs';
import share from '../../src/content/share.json';

const PUBLIC = fileURLToPath(new URL('../../public/', import.meta.url));
const tags = (img = 'https://x.example/og/make.jpg', w = '1200') => [
  ['og:type', 'website'], ['og:site_name', 'AI Slop Livechat'], ['og:title', 'Make'], ['og:description', 'd'], ['og:url', 'https://x.example/make/'],
  ['og:image', img], ['og:image:type', 'image/jpeg'], ['og:image:width', w], ['og:image:height', '630'], ['og:image:alt', 'a'],
  ['twitter:card', 'summary_large_image'], ['twitter:title', 'Make'], ['twitter:description', 'd'], ['twitter:image', img], ['twitter:image:alt', 'a'],
].map(([k, v]) => `<meta ${k.startsWith('og') ? 'property' : 'name'}="${k}" content="${v}">`).join('');

describe('the share pictures', () => {
  it('are there for every face in share.json: 1200x630 JPEGs, small enough for WhatsApp', () => {
    for (const id of Object.keys(share.pictures)) {
      const file = `${PUBLIC}og/${id}.jpg`;
      expect(existsSync(file), id).toBe(true);
      const b = readFileSync(file);
      expect(jpegSize(b), id).toEqual({ width: 1200, height: 630 });
      expect(b.length, id).toBeLessThan(300 * 1024);
    }
  });
});

describe('the share check', () => {
  const dist = mkdtempSync(join(tmpdir(), 'share-'));
  mkdirSync(join(dist, 'og'));
  writeFileSync(join(dist, 'og', 'make.jpg'), readFileSync(`${PUBLIC}og/make.jpg`));
  it('reads the tags', () => {
    expect(shareTags('<meta property="og:title" content="A &quot;b&quot; &amp; c"><meta name="twitter:card" content="x" />')).toEqual({ 'og:title': 'A "b" & c', 'twitter:card': 'x' });
  });
  it('passes a complete page', () => { expect(shareProblems('/make/', tags(), dist)).toEqual([]); });
  it('names what is missing or wrong', () => {
    expect(shareProblems('/make/', '<title>x</title>', dist)).toContain('no og:image share tag');
    expect(shareProblems('/make/', tags('/og/make.jpg'), dist)).toContain("og:image isn't an absolute https link: /og/make.jpg");
    expect(shareProblems('/make/', tags('https://x.example/og/gone.jpg'), dist)).toContain("its share picture isn't in the build: /og/gone.jpg");
    expect(shareProblems('/make/', tags(undefined, '1000'), dist)).toContain('og:image:width/height say another size than the picture');
    expect(shareProblems('/make/', tags().replace('summary_large_image', 'summary'), dist)).toContain('twitter:card is summary, not summary_large_image');
  });
  it("leaves out the dev pages and the old addresses that send you on; the missing page needs no address", () => {
    expect(shareProblems('/dev/kitchen/', '', dist)).toEqual([]);
    expect(shareProblems('/docs/', '<meta name="robots" content="noindex"><meta http-equiv="refresh" content="0; url=/help/">', dist)).toEqual([]);
    expect(shareProblems('/404.html', tags().replace(/<meta property="og:url"[^>]*>/, ''), dist)).toEqual([]);
  });
});
