// robots.txt: search engines may read the public faces; the tool's private parts and the API stay out.
// The address follows the one domain setting (astro.config.mjs `site`, from APP_URL at build).
import type { APIRoute } from 'astro';

export const GET: APIRoute = ({ site }) => {
  const base = String(site || '').replace(/\/$/, '');
  const body = [
    'User-agent: *',
    'Disallow: /api/',
    'Disallow: /account/',
    'Disallow: /admin/',
    'Disallow: /community/',
    'Disallow: /dev/',
    'Allow: /',
    '',
    `Sitemap: ${base}/sitemap.xml`,
    '',
  ].join('\n');
  return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
