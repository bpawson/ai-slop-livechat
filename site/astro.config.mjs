// The new AI Slop Livechat site. Plain static HTML out of the box; any page can still
// load whatever JavaScript it needs (the tool, the meme transitions, WebGL, sound).
import { defineConfig } from 'astro/config';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Dev-only pages (src/dev/pages/*.astro, served at /dev/<name>/): the kitchen sink and the memefx test
// run. They exist under `astro dev` and in check builds (SITE_DEV_PAGES=1); a production build never
// compiles them, so nothing of theirs ships.
const devPages = {
  name: 'dev-pages',
  hooks: {
    'astro:config:setup': ({ command, injectRoute }) => {
      if (command !== 'dev' && process.env.SITE_DEV_PAGES !== '1') return;
      for (const file of readdirSync(new URL('./src/dev/pages/', import.meta.url))) {
        if (file.endsWith('.astro')) injectRoute({ pattern: `/dev/${file.slice(0, -6)}`, entrypoint: `./src/dev/pages/${file}` });
      }
    },
  },
};

// A page's scripts import other chunks, and those import more: left alone the browser finds each layer only when the
// one above it has arrived, one round trip per layer (three on Make, on a slow phone network 0.5 s or more). After
// the build, every page gets a <link rel="modulepreload"> for each chunk its scripts import statically, so they all
// set off at once. Dynamic imports (the video toolkit, Easy setup, Shorts, the demo) stay where they are, unloaded.
const IMPORTS = /(?:\bfrom|\bimport)\s*["'](\.\/[^"']+\.js)["']/g;
const modulePreload = {
  name: 'module-preload',
  hooks: {
    'astro:build:done': async ({ dir }) => {
      const { readFile, writeFile, readdir } = await import('node:fs/promises');
      const root = fileURLToPath(dir), assets = join(root, '_astro');
      /** @type {Map<string, string[]>} */ const deps = new Map();
      for (const f of await readdir(assets)) {
        if (!f.endsWith('.js')) continue;
        const code = await readFile(join(assets, f), 'utf8');
        deps.set(f, [...new Set([...code.matchAll(IMPORTS)].map((m) => m[1].slice(2)))]);
      }
      const graph = (/** @type {string} */ f, seen = new Set()) => { for (const d of deps.get(f) || []) if (!seen.has(d)) { seen.add(d); graph(d, seen); } return seen; };
      const pages = [];
      const walk = async (/** @type {string} */ d) => { for (const e of await readdir(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) await walk(p); else if (e.name.endsWith('.html')) pages.push(p); } };
      await walk(root);
      for (const page of pages) {
        const html = await readFile(page, 'utf8');
        const entries = [...html.matchAll(/<script type="module" src="\/_astro\/([^"]+\.js)"/g)].map((m) => m[1]);
        const all = new Set(entries.flatMap((e) => [...graph(e)]));
        for (const e of entries) all.delete(e);
        if (!all.size) continue;
        const links = [...all].sort().map((f) => `<link rel="modulepreload" href="/_astro/${f}">`).join('');
        await writeFile(page, html.replace('</head>', `${links}</head>`));
      }
    },
  },
};

// The site's own address, for what must be absolute (the share tags): APP_URL, the server's same setting (the
// Dockerfile passes Railway's variable to this build), else the product's domain in offer.json.
const offer = JSON.parse(readFileSync(new URL('./src/content/offer.json', import.meta.url), 'utf8'));
const appUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
if (appUrl && !/^https?:\/\/[^/\s]+$/.test(appUrl)) throw new Error(`APP_URL must be just the site's origin, e.g. https://${offer.site} (got ${appUrl})`);

export default defineConfig({
  site: appUrl || `https://${offer.site}`,
  output: 'static',
  trailingSlash: 'always',
  build: { format: 'directory' },
  compressHTML: true,
  integrations: [devPages, modulePreload],
  // Every script is its own file, never inlined: the block brings a face's scripts along by their src when it
  // turns to it, and the server's CSP then needs no hashes for them.
  vite: { build: { assetsInlineLimit: 0 } },
  devToolbar: { enabled: false },
});
