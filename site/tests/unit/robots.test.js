// robots.txt and sitemap.xml follow the one domain setting and list only the public faces.
import { describe, it, expect } from 'vitest';
import { GET as robots } from '../../src/pages/robots.txt.ts';
import { GET as sitemap } from '../../src/pages/sitemap.xml.ts';

const site = new URL('https://example.test/');
const call = async (/** @type {any} */ fn) => { const r = await fn({ site }); return { type: r.headers.get('Content-Type'), text: await r.text() }; };

describe('robots.txt and sitemap.xml', () => {
  it('keeps the private parts out and points at the sitemap on the configured domain', async () => {
    const r = await call(robots);
    expect(r.type).toMatch(/^text\/plain/);
    for (const p of ['/api/', '/account/', '/admin/', '/community/', '/dev/']) expect(r.text).toContain(`Disallow: ${p}`);
    expect(r.text).toContain('Sitemap: https://example.test/sitemap.xml');
  });
  it('lists the public faces on the configured domain, and nothing private', async () => {
    const r = await call(sitemap);
    expect(r.type).toMatch(/^application\/xml/);
    for (const p of ['/', '/make/', '/pricing/', '/help/', '/legal/terms/']) expect(r.text).toContain(`<loc>https://example.test${p}</loc>`);
    for (const p of ['/admin/', '/account/', '/api/']) expect(r.text).not.toContain(p);
  });
});
