// sitemap.xml: the public faces, so search engines find every one. The address follows the one domain setting
// (astro.config.mjs `site`, from APP_URL at build). Viewers' own Drop and Watch pages aren't listed: they're theirs.
import type { APIRoute } from 'astro';

const PAGES = ['/', '/make/', '/crowds/', '/plugins/', '/pricing/', '/help/', '/legal/terms/', '/legal/privacy/', '/legal/refunds/'];

export const GET: APIRoute = ({ site }) => {
  const base = String(site || '').replace(/\/$/, '');
  const urls = PAGES.map((p) => `  <url><loc>${base}${p}</loc></url>`).join('\n');
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
  return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
