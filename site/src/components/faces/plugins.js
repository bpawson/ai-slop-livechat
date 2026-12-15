// @ts-check
// Build time only: the plugin rows (src/content/plugins.json), their icons (public/icons, our own; Discord and
// YouTube are plain text labels, never their logos), and which films exist yet.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import content from '../../content/plugins.json';
import { fill } from './offer.js';

/** @typedef {{ id: string, group: string, name: string, what: string, steps: string[], paid?: boolean, long?: string, code?: string, status?: string, films?: string[], do?: string, ref?: string }} Row */
/** @typedef {{ id: string, title: string, what: string, needs?: string, src?: string, poster?: string }} Film */

/** @type {Record<string, string>} */
const ICON = { drop: 'drop', discord: 'discord-text', youtube: 'youtube-text', webhook: 'webhook', paste: 'paste', premiere: 'premiere',
  inchat: 'inchat', mp4: 'export', green: 'greenscreen', obs: 'greenscreen', shorts: 'shorts', json: 'chatjson', watch: 'watch', cli: 'cli' };

/** @param {string} id */
export const icon = (id) => `/icons/${ICON[id] || 'link'}.svg`;
/** Discord and YouTube are their names in a box; the icon already says the word. @param {string} id */
export const isWord = (id) => ICON[id]?.endsWith('-text') || false;

export const groups = content.groups;
// the offer's {{keys}} (the site's address, and so on) filled once here, for every face that reads a row
export const rows = /** @type {Row[]} */ (content.rows).map((r) => ({ ...r, what: fill(r.what), ...(r.long ? { long: fill(r.long) } : {}), steps: (r.steps || []).map(fill) }));
/** @param {string} id */
export const row = (id) => /** @type {Row} */ (rows.find((r) => r.id === id));

/** A film is there once its file is in public/media/plugins/<id>.mp4 (the videos lane drops them in). */
const publicDir = join(process.cwd(), 'public');
export const films = /** @type {Film[]} */ (content.films).map((f) => {
  const own = `/media/plugins/${f.id}.mp4`;
  const src = existsSync(join(publicDir, own)) ? own : f.src && existsSync(join(publicDir, f.src)) ? f.src : undefined;
  const poster = src && existsSync(join(publicDir, src.replace(/\.mp4$/, '.jpg'))) ? src.replace(/\.mp4$/, '.jpg') : undefined;
  return { ...f, src, poster };
});
/** A row's films, filmed or not. @param {Row} r */
export const filmsOf = (r) => (r.films || []).map((id) => /** @type {Film} */ (films.find((f) => f.id === id)));
