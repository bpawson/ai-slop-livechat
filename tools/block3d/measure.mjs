// How fast the pages are with the real block, against a build without it: first paint, time to usable, the real
// block's takeover, and a turn's frames. Serves each built dist gzipped (like production's Caddy) and drives a
// headless Chromium of its own on the machine's graphics chip (a shared headless one often has software WebGL only),
// at 4x CPU throttling on a slow 4G line (150 ms, 1.6 Mbit/s down, 750 kbit/s up), cache off, median of 5.
//
//   node tools/block3d/measure.mjs <before dist> <after dist>   [CHROMIUM=/usr/bin/chromium] [VK_DEVICE=1002:164e]
//
// Usable: after the load event, the end of the last long task (50 ms or more) before a full second with none.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { join, extname } from 'node:path';

const PLAYWRIGHT = process.env.PLAYWRIGHT_MODULE || 'playwright';
const PAGES = (process.env.PAGES || '/,/make/,/pricing/').split(',');
const RUNS = Number(process.env.RUNS || 5);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2', '.mp4': 'video/mp4', '.bin': 'application/octet-stream' };

function serve(dir) {
  const srv = createServer(async (req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const file = join(dir, p);
    try {
      if (!(await stat(file)).isFile()) throw new Error();
      const type = TYPES[extname(file)] || 'application/octet-stream', body = await readFile(file);
      const zip = /text|javascript|json|svg/.test(type) && /gzip/.test(req.headers['accept-encoding'] || '');
      res.writeHead(200, { 'content-type': type, ...(zip ? { 'content-encoding': 'gzip' } : {}), 'cache-control': 'no-store' });
      res.end(zip ? gzipSync(body) : body);
    } catch { res.writeHead(404); res.end(); }
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r({ origin: `http://127.0.0.1:${srv.address().port}`, close: () => srv.close() })));
}

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

async function one(browser, url) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  await ctx.addInitScript(() => {
    const w = /** @type {any} */ (window);
    w.__lt = [];
    new PerformanceObserver((l) => { for (const e of l.getEntries()) w.__lt.push([e.startTime, e.startTime + e.duration]); }).observe({ type: 'longtask', buffered: true });
    new MutationObserver(() => { if (!w.__took && document.querySelector('[data-stage]')?.dataset.block === '3d') w.__took = performance.now(); })
      .observe(document, { subtree: true, attributes: true, attributeFilter: ['data-block'] });
  });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  let js = 0;
  page.on('response', async (r) => { if (r.request().resourceType() === 'script') js += Number((await r.allHeaders())['content-length'] || 0) || (await r.body().catch(() => Buffer.alloc(0))).length; });
  await page.goto(url, { waitUntil: 'load', timeout: 120_000 });
  await page.waitForTimeout(6000);
  const m = await page.evaluate(() => {
    const w = /** @type {any} */ (window), nav = performance.getEntriesByType('navigation')[0];
    const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime || 0;
    let usable = nav.loadEventEnd;
    for (const [s, e] of w.__lt.sort((a, b) => a[0] - b[0])) { if (s < usable + 1000) usable = Math.max(usable, e); }
    return { fcp, usable, took: w.__took || 0 };
  });
  await ctx.close();
  return { ...m, js };
}

/** A turn's frames (Home to Pricing, or Home to Make on a phone): the gaps between animation frames, 4x CPU. */
async function turn(browser, origin, { width, height, dpr, to }) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr });
  const page = await ctx.newPage();
  await page.goto(origin + '/', { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelector('[data-stage]')?.dataset.block === '3d', null, { timeout: 30_000 }).catch(() => {});
  await page.waitForTimeout(1500);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.evaluate((t) => {
    const w = /** @type {any} */ (window); w.__gaps = []; let last = 0;
    const tick = (n) => { if (last && document.querySelectorAll('[data-face]').length === 2) w.__gaps.push(n - last); last = n; if (!w.__stop) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    document.querySelector(`[data-menu] a[data-to="${t}"]`).click();
  }, to);
  await page.waitForFunction(() => document.querySelectorAll('[data-face]').length === 2, null, { timeout: 15_000 });
  await page.waitForFunction(() => document.querySelectorAll('[data-face]').length === 1, null, { timeout: 30_000 });
  const gaps = await page.evaluate(() => { const w = /** @type {any} */ (window); w.__stop = true; return w.__gaps.slice(1); });   // the first is the fetched face going in
  const real = await page.evaluate(() => document.querySelector('[data-stage]')?.dataset.block === '3d');
  await ctx.close();
  const s = [...gaps].sort((a, b) => a - b), q = (x) => s[Math.floor((s.length - 1) * x)].toFixed(1);
  return `${width}x${height}@${dpr} ${real ? 'real' : 'CSS'} block: ${gaps.length} frames, median ${q(0.5)} ms, 95th ${q(0.95)} ms, worst ${q(1)} ms, ${gaps.filter((g) => g > 20).length} over 20 ms`;
}

async function main() {
  const [before, after] = process.argv.slice(2);
  const { chromium } = await import(PLAYWRIGHT);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || '/usr/bin/chromium', headless: true,
    args: ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--disable-software-rasterizer'],
    env: { ...process.env, ...(process.env.VK_DEVICE ? { MESA_VK_DEVICE_SELECT: process.env.VK_DEVICE, MESA_VK_DEVICE_SELECT_FORCE_DEFAULT_DEVICE: '1' } : {}) },
  });
  try {
    const gpu = await (await browser.newPage()).evaluate(() => { const g = document.createElement('canvas').getContext('webgl2'); const d = g?.getExtension('WEBGL_debug_renderer_info'); return d ? g.getParameter(d.UNMASKED_RENDERER_WEBGL) : 'no WebGL2'; });
    console.log(`graphics: ${gpu}\n\n| page | build | first paint | usable | real block in | JS (raw) |\n|---|---|---:|---:|---:|---:|`);
    for (const [name, dir] of [['before', before], ['after', after]]) {
      const srv = await serve(dir);
      for (const p of PAGES) {
        const rs = [];
        for (let i = 0; i < RUNS; i++) rs.push(await one(browser, srv.origin + p));
        const took = median(rs.map((r) => r.took));
        console.log(`| ${p} | ${name} | ${Math.round(median(rs.map((r) => r.fcp)))} ms | ${Math.round(median(rs.map((r) => r.usable)))} ms | ${took ? Math.round(took) + ' ms' : '-'} | ${(median(rs.map((r) => r.js)) / 1024).toFixed(1)} kB |`);
      }
      if (process.env.TURNS !== '0') for (const v of [{ width: 1440, height: 900, dpr: 1, to: 'pricing' }, { width: 390, height: 844, dpr: 3, to: 'make' }]) console.log(`  turn, ${name}: ${await turn(browser, srv.origin, v)}`);
      srv.close();
    }
  } finally { await browser.close(); }
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
