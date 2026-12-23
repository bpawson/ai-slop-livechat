// One page at one width: console errors, failed requests, sideways scroll, axe, the links on it, and
// (at the widest width) what it weighs.
import { gzipSync } from 'node:zlib';

const AXE = new URL('../../../tools/vendor/axe-core/axe.min.js', import.meta.url).pathname;
const WEIGHED = { document: 'html', stylesheet: 'css', script: 'js' };

/**
 * @param {import('playwright').BrowserContext} ctx
 * @param {string} url
 * @param {{ allow?: RegExp[], settle?: (page: any) => Promise<void>, weigh?: boolean }} opts
 */
export async function auditPage(ctx, url, { allow = [], settle, weigh = false } = {}) {
  const page = await ctx.newPage();
  const origin = new URL(url).origin;
  const allowed = (u = '') => allow.some((re) => re.test(u));
  const problems = [];
  const bodies = [];
  page.on('console', (m) => { if (m.type() === 'error' && !allowed(m.location()?.url)) problems.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  page.on('requestfailed', (r) => { if (!allowed(r.url()) && !/ERR_ABORTED/.test(r.failure()?.errorText || '')) problems.push(`request failed: ${r.url()} ${r.failure()?.errorText}`); });
  page.on('response', (r) => {
    if (r.status() >= 400 && !allowed(r.url())) problems.push(`HTTP ${r.status()}: ${r.url()}`);
    const kind = WEIGHED[r.request().resourceType()];
    if (weigh && kind && r.url().startsWith(origin) && r.status() === 200) bodies.push(r.body().then((b) => ({ kind, url: r.url(), bytes: b.length, gz: gzipSync(b, { level: 9 }).length })).catch(() => null));
  });

  const res = await page.goto(url, { waitUntil: 'load' });
  if (!res || (res.status() !== 200 && !url.endsWith('/404.html'))) problems.push(`page answered ${res?.status()}`);
  await page.waitForTimeout(600); // idle-time imports land
  if (settle) await settle(page);

  const layout = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: window.innerWidth }));
  if (layout.scroll > layout.width) problems.push(`sideways scroll: ${layout.scroll}px wide in a ${layout.width}px window`);

  await page.addScriptTag({ path: AXE });
  const axe = await page.evaluate(async () => {
    const r = await /** @type {any} */ (window).axe.run(document, { resultTypes: ['violations'] });
    return r.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.length}x ${v.help}`);
  });
  problems.push(...axe.map((v) => `axe: ${v}`));

  const links = await page.evaluate(() => {
    const out = new Set();
    const attrs = [['a', 'href'], ['link', 'href'], ['script', 'src'], ['img', 'src'], ['source', 'src'], ['video', 'src'], ['video', 'poster'], ['track', 'src']];
    for (const [tag, attr] of attrs) for (const el of document.querySelectorAll(`${tag}[${attr}]`)) out.add(new URL(el.getAttribute(attr), location.href).href);
    const missing = [...document.querySelectorAll('a[href^="#"]')].map((a) => a.getAttribute('href').slice(1)).filter((id) => id && !document.getElementById(id));
    return { urls: [...out], missing };
  });
  problems.push(...links.missing.map((id) => `link to #${id}, which isn't on the page`));

  const weight = { html: 0, css: 0, js: 0, gz: 0, files: 0 };
  for (const b of (await Promise.all(bodies)).filter(Boolean)) { weight[b.kind] += b.bytes; weight.gz += b.gz; weight.files++; }
  return { page, problems, axeCount: axe.length, links: links.urls.filter((u) => u.startsWith(origin)), weight };
}

/** Every internal URL answers (a Range request, so a video costs one byte), and every #fragment on another page
 *  (/help/#green-screen, /make/#spot-audience) is an id on that page. */
export async function brokenLinks(urls) {
  const bad = [];
  const all = [...new Set(urls)];
  await pool([...new Set(all.map((u) => u.split('#')[0]))], async (u) => {
    const res = await ask(u, { headers: { Range: 'bytes=0-0' } });
    if (!res || (res.status !== 200 && res.status !== 206)) bad.push(`${res?.status ?? 'no answer'} ${u}`);
    await res?.body?.cancel().catch(() => {});
  });
  /** @type {Map<string, string[]>} */
  const frags = new Map();
  for (const u of all) {
    const [page, frag] = u.split('#');
    if (frag) frags.set(page, [...(frags.get(page) || []), decodeURIComponent(frag)]);
  }
  await pool([...frags], async ([page, ids]) => {
    const res = await ask(page);
    if (!res?.ok || !/text\/html/.test(res.headers.get('content-type') || '')) return;
    const have = new Set([...(await res.text()).matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
    for (const id of ids) if (!have.has(id)) bad.push(`no #${id} on ${page}`);
  });
  return bad.sort();
}

/** The checker's own server is one small process: a few requests at a time, never all of them at once. */
const AT_ONCE = 6;
/** @template T @param {T[]} items @param {(x: T) => Promise<void>} fn */
async function pool(items, fn) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => { while (next < items.length) await fn(items[next++]); }));
}

/** One request that a busy machine can't fail: no answer in 15 s (or the connection dropped) is asked again, up to
 *  three times in all, a little later each time; any answer, a 404 too, counts at once. Null only if it never answered. */
async function ask(url, init = {}) {
  for (let i = 0; i < 3; i++) {
    try { return await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) }); }
    catch { await new Promise((r) => setTimeout(r, 500 * (i + 1))); }
  }
  return null;
}
