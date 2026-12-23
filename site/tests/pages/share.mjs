// Link previews: every page a person can share carries the og: and twitter: tags a chat app reads, with absolute
// links, and its picture is really in the build: a 1200x630 JPEG, small enough for WhatsApp (src/layouts/Share.astro,
// tools/og/render.mjs). Left out: the dev pages, never shared, and v1's old addresses that only send you on
// (public/docs/, how-it-works.html: a link to one previews as the page it moved to).
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const NEEDED = ['og:type', 'og:site_name', 'og:title', 'og:description', 'og:image', 'og:image:type', 'og:image:width', 'og:image:height', 'og:image:alt',
  'twitter:card', 'twitter:title', 'twitter:description', 'twitter:image', 'twitter:image:alt'];
const MAX_BYTES = 300 * 1024;

/** The page's share tags: { 'og:title': '...', ... } (the first of each). @param {string} html */
export function shareTags(html) {
  /** @type {Record<string, string>} */ const out = {};
  for (const m of html.matchAll(/<meta\s+(?:property|name)="((?:og|twitter):[\w:]+)"\s+content="([^"]*)"\s*\/?>/g)) out[m[1]] ??= m[2].replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  return out;
}

/** A JPEG's width and height, from its first frame header. @param {Buffer} b */
export function jpegSize(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1], len = b.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
    i += 2 + len;
  }
  return null;
}

/**
 * What's wrong with a built page's share tags.
 * @param {string} path the page's URL path (/make/) @param {string} html @param {string} dist the build folder
 * @returns {string[]}
 */
export function shareProblems(path, html, dist) {
  if (path.startsWith('/dev/') || /<meta\s+http-equiv="refresh"/i.test(html)) return [];
  const t = shareTags(html), problems = [];
  for (const k of NEEDED) if (!t[k]) problems.push(`no ${k} share tag`);
  if (!path.startsWith('/404') && !t['og:url']) problems.push('no og:url share tag');
  if (t['twitter:card'] && t['twitter:card'] !== 'summary_large_image') problems.push(`twitter:card is ${t['twitter:card']}, not summary_large_image`);
  for (const k of ['og:url', 'og:image', 'twitter:image']) if (t[k] && !/^https:\/\/[^/]+\//.test(t[k])) problems.push(`${k} isn't an absolute https link: ${t[k]}`);
  if (t['og:image'] && t['twitter:image'] && t['og:image'] !== t['twitter:image']) problems.push('og:image and twitter:image differ');
  if (t['og:image']) {
    const at = new URL(t['og:image'], 'https://site.invalid').pathname, file = join(dist, at);
    if (!existsSync(file)) problems.push(`its share picture isn't in the build: ${at}`);
    else {
      const b = readFileSync(file), size = jpegSize(b);
      if (!size || size.width !== 1200 || size.height !== 630) problems.push(`its share picture isn't a 1200x630 JPEG: ${at}`);
      if (b.length > MAX_BYTES) problems.push(`its share picture is ${Math.round(b.length / 1024)} KB (WhatsApp shows at most ${MAX_BYTES / 1024} KB)`);
      if (size && (String(size.width) !== t['og:image:width'] || String(size.height) !== t['og:image:height'])) problems.push('og:image:width/height say another size than the picture');
    }
  }
  return problems;
}
