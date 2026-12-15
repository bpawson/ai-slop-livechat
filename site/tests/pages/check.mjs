// The page checker: builds the site with its dev pages into .check/dist, serves it, and walks every built page through the
// shared crew browser at 360, 768 and 1440 px: axe 0, no sideways scroll, no console errors, no failed
// requests, no broken internal links, every page's share tags and picture (share.mjs), and what each page weighs
// (HTML + CSS + JS, raw and gzipped).
//
//   npm run check:pages               build, then check
//   node tests/pages/check.mjs --no-build --shots <dir>
//   node tests/pages/check.mjs --only /crowds/,/help/   just those pages (the inline-script and link checks too)
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { build, serve, CHECK_DIST } from './serve.mjs';
import { auditPage, brokenLinks } from './audit.mjs';
import { PROBES } from './probes.mjs';
import { shareProblems } from './share.mjs';

const WIDTHS = [360, 768, 1440];
const args = process.argv.slice(2);
const shots = args.includes('--shots') ? args[args.indexOf('--shots') + 1] : null;
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
const PLAYWRIGHT = process.env.PLAYWRIGHT_MODULE || 'playwright';
const WS_FILE = process.env.CREW_BROWSER_WS || `${process.env.HOME}/.cache/crew/browser.ws`;

/** dist/a/b/index.html -> /a/b/ ; dist/404.html -> /404.html */
function pages(dir = CHECK_DIST) {
  const out = [];
  const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (f.endsWith('.html')) out.push(p); } };
  walk(dir);
  return out.map((p) => '/' + relative(dir, p).replace(/(^|\/)index\.html$/, '$1')).filter((p) => !only || only.includes(p)).sort();
}

const kb = (n) => (n / 1024).toFixed(1);
/** A page or probe that throws (a timeout, a missing element) is that page's problem, never the end of the run. */
const crashed = (what, e) => `${what} crashed: ${String(e?.message || e).split('\n')[0]}`;

async function main() {
  if (!args.includes('--no-build')) await build();
  const { origin, stop } = await serve();
  const { chromium } = await import(PLAYWRIGHT);
  const shared = existsSync(WS_FILE);
  const browser = shared ? await chromium.connect(readFileSync(WS_FILE, 'utf8').trim()) : await chromium.launch();
  const failures = [], notes = [], weights = [], links = [];
  try {
    for (const path of pages()) {
      const probe = PROBES[path] || {};
      for (const width of WIDTHS) {
        const ctx = await browser.newContext({ viewport: { width, height: 900 } });
        let problems = [], axe = '-';
        try {
          const r = await auditPage(ctx, origin + path, { allow: probe.allow, settle: probe.settle, weigh: width === 1440 });
          links.push(...r.links);
          axe = String(r.axeCount);
          if (width === 1440) {
            weights.push({ path, ...r.weight });
            if (probe.probe) {
              try {
                const p = await probe.probe(r.page, { shots });
                notes.push(...p.lines.map((l) => `${path}: ${l}`));
                failures.push(...p.problems.map((x) => `${path}: ${x}`));
              } catch (e) { r.problems.push(crashed('the probe', e)); }
            }
          }
          // read the page's problems only now: the probe drives the page on, and what goes wrong then counts too
          problems = r.problems;
        } catch (e) { problems = [crashed('the audit', e)]; }
        finally { await ctx.close(); }
        failures.push(...problems.map((p) => `${path} @${width}: ${p}`));
        console.log(`${problems.length ? 'FAIL' : 'ok  '} ${path} @${width}px  axe ${axe}${problems.length ? `\n${problems.map((p) => `       ${p}`).join('\n')}` : ''}`);
      }
    }
    // each page's share tags and picture; and a face's scripts come along by their src when the block turns to it,
    // so none may be inline
    for (const path of pages()) {
      const file = join(CHECK_DIST, path.endsWith('/') ? path + 'index.html' : path);
      const html = readFileSync(file, 'utf8');
      failures.push(...shareProblems(path, html, CHECK_DIST).map((p) => `${path}: ${p}`));
      const inline = (html.match(/<script(?![^>]*\ssrc=)[^>]*>/g) || []).filter((t) => !/application\/(ld\+)?json/.test(t));
      if (inline.length) failures.push(`${path}: ${inline.length} inline script(s); the block can't bring those along on a turn`);
    }
    const bad = await brokenLinks(links);
    failures.push(...bad.map((b) => `broken link: ${b}`));

    console.log(`\nPage weight (first load, same-origin, KB; media and fonts not counted)\n`);
    console.log('| page | HTML | CSS | JS | total | gzip | files |\n|---|---:|---:|---:|---:|---:|---:|');
    for (const w of weights) console.log(`| ${w.path} | ${kb(w.html)} | ${kb(w.css)} | ${kb(w.js)} | ${kb(w.html + w.css + w.js)} | ${kb(w.gz)} | ${w.files} |`);
    if (notes.length) console.log('\n' + notes.join('\n'));
    console.log(`\n${pages().length} pages x ${WIDTHS.length} widths, ${new Set(links).size} internal links checked, ${bad.length} broken`);
    if (failures.length) { console.log(`\nFAIL: ${failures.length} problem(s)\n` + failures.map((f) => `  - ${f}`).join('\n')); process.exitCode = 1; }
    else console.log('\nPASS: axe 0, no sideways scroll, no console errors, no broken links, share tags and pictures on every page');
  } finally {
    stop();
    if (!shared) await browser.close(); // a shared browser belongs to the crew: only its contexts were ours
  }
}

main().then(() => process.exit(process.exitCode || 0), (e) => { console.error(e); process.exit(1); });
