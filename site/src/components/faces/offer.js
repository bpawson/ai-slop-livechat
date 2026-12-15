// @ts-check
// The offer (src/content/offer.json) and fill(): any {{key}} in a string becomes that key's value, so a number like
// the packs' longest video is written once and every sentence that says it follows.
import offer from '../../content/offer.json';

export { offer };
// The site's own domain: astro.config's `site` (the build's APP_URL, the server's same setting), else offer.json's.
// The support address follows it, as the server's legal pages do (support@ that domain).
const host = (() => { try { return new URL(import.meta.env.SITE).hostname.replace(/^www\./, ''); } catch { return offer.site; } })();
/** @type {Record<string, unknown>} */
const VALUES = { ...offer, packs: offer.packsSay, site: host, support: `support@${host}` };
/** @param {string} s */
export const fill = (s) => s.replace(/\{\{(\w+)\}\}/g, (m, k) => (VALUES[k] == null ? m : String(VALUES[k])));
