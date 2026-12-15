// Page-specific checks: proof that the moved parts actually work in a real browser, not just that the
// page loads. Keyed by path; `settle` runs before the generic audit, `probe` once at the widest width.
import { existsSync } from 'node:fs';
import { FACE_PROBES, homeExtras, phoneBar } from './probes-faces.mjs';
import { MAKE_ON_LOAD } from './allow.mjs';
import { LOGIC_PROBES } from './probes-logic.mjs';
import { BLOCK3D_PROBES } from './probes-block3d.mjs';
import { SHOUTOUT_PROBES } from './probes-shoutouts.mjs';

/** Canvas fingerprint: how many pixels are painted, plus a cheap hash of them. */
const paint = (page) => page.evaluate(() => {
  const c = document.querySelector('[data-chat-overlay] canvas');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let painted = 0, hash = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i]) { painted++; hash = (hash * 31 + d[i - 3] + d[i - 2] * 7 + d[i - 1] * 13) >>> 0; }
  return { painted, hash, w: c.width, h: c.height };
});

// the accounts lane's probes live in their own file (theirs); until it lands there are none
const accounts = new URL('./probes-accounts.mjs', import.meta.url);
const { ACCOUNT_PROBES = {} } = existsSync(accounts) ? await import(accounts.href) : {};
// and the features lane's (Pricing, Plugins, the streamer), the same way
const features = new URL('./probes-features.mjs', import.meta.url);
const { FEATURE_PROBES = {} } = existsSync(features) ? await import(features.href) : {};

// and the make-it-perfect pass's (polish3), the same way
const perfect = new URL('./probes-perfect.mjs', import.meta.url);
const { PERFECT_PROBES = {} } = existsSync(perfect) ? await import(perfect.href) : {};

const twoFrames = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

export const PROBES = {
  // Make asks the server who's signed in on load (only that); the check's static server has no /api, so it 404s
  '/make/': { allow: MAKE_ON_LOAD, probe: phoneBar },
  ...ACCOUNT_PROBES,
  ...FACE_PROBES,
  ...FEATURE_PROBES,
  ...LOGIC_PROBES,   // the flows under abuse: the block on /legal/terms/, Make on /dev/make-face/
  ...PERFECT_PROBES, // the make-it-perfect pass, on /legal/privacy/
  ...BLOCK3D_PROBES, // the real cinder block on /legal/privacy/: takes over, flat at rest, draws only moving, falls back
  // those two and the shout-outs (Make's most-liked pick and pinned comment, in ?demo=1) use /legal/privacy/ as their
  // quiet page: one entry runs each, so none replaces another
  '/legal/privacy/': {
    allow: [...(PERFECT_PROBES['/legal/privacy/']?.allow || []), ...(BLOCK3D_PROBES['/legal/privacy/']?.allow || [])],
    probe: async (page, o) => {
      const lines = [], problems = [];
      for (const p of [PERFECT_PROBES['/legal/privacy/'], BLOCK3D_PROBES['/legal/privacy/'], SHOUTOUT_PROBES]) {
        if (!p?.probe) continue;
        const r = await p.probe(page, o);
        lines.push(...(r?.lines || [])); problems.push(...(r?.problems || []));
      }
      return { lines, problems };
    },
  },

  '/dev/memefx-test/': {
    allow: [/\/memefx\/missing-404\.webp$/], // the texture-404 test asks for it on purpose
    settle: (page) => page.waitForFunction(() => window.__results, null, { timeout: 90_000 }),
    async probe(page) {
      const r = await page.evaluate(() => window.__results);
      const failed = r.results.filter((x) => !x.ok).map((x) => `memefx: ${x.name}: ${x.detail}`);
      return { lines: [`memefx tests: ${r.pass}/${r.total} pass`], problems: r.pass === r.total ? [] : failed };
    },
  },

  '/dev/kitchen-sink/': {
    settle: (page) => page.waitForSelector('[data-chat-overlay][data-mounted]', { timeout: 30_000 }),
    async probe(page, { shots } = {}) {
      const problems = [], lines = [];
      await page.evaluate(() => document.fonts.ready);
      const start = await paint(page);
      await page.evaluate(() => new Promise((r) => { const v = document.querySelector('video'); v.addEventListener('seeked', r, { once: true }); v.currentTime = 30; }));
      await page.waitForTimeout(300); await twoFrames(page);
      const later = await paint(page);
      const fonts = await page.evaluate(() => ({ noto: document.fonts.check('700 20px "Noto Sans"'), faces: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family) }));
      const fontReqs = await page.evaluate(() => performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /font|woff|ttf/.test(n)));
      if (!start.painted) problems.push('chat overlay: nothing drawn at 0:00');
      if (later.hash === start.hash) problems.push('chat overlay: the canvas did not change after seeking to 0:30');
      if (!fonts.noto) problems.push('chat overlay: Noto Sans never loaded');
      const offsite = fontReqs.filter((n) => !n.startsWith(new URL(page.url()).origin));
      if (offsite.length) problems.push(`fonts fetched from elsewhere: ${offsite.join(', ')}`);
      lines.push(`chat overlay: ${start.w}x${start.h} canvas, ${start.painted} px painted, redrawn after seeking to 0:30: ${later.hash !== start.hash ? 'yes' : 'NO'}; fonts loaded: ${[...new Set(fonts.faces)].join(', ') || 'none'}`);
      lines.push(`font files: ${fontReqs.map((n) => n.split('/').pop()).join(', ') || 'none'}`);
      if (shots) await page.screenshot({ path: `${shots}/kitchen-sink-overlay.png` });

      for (const dir of ['left', 'right']) {
        await page.evaluate(() => { document.getElementById('fx-status').textContent = ''; });
        await page.click(`[data-turn="${dir}"]`);
        if (shots && dir === 'left') { await page.waitForTimeout(1400); await page.screenshot({ path: `${shots}/kitchen-sink-cinderblock.png` }); }
        await page.waitForFunction(() => document.getElementById('fx-status').textContent, null, { timeout: 30_000 });
        const state = await page.evaluate(() => ({ a: document.getElementById('screen-a').hidden, b: document.getElementById('screen-b').hidden,
          left: document.querySelectorAll('.memefx-overlay,.memefx-back').length, status: document.getElementById('fx-status').textContent }));
        const want = dir === 'left' ? { a: true, b: false } : { a: false, b: true };
        if (state.a !== want.a || state.b !== want.b || state.left) problems.push(`cinder block ${dir}: screens a hidden=${state.a}, b hidden=${state.b}, ${state.left} leftover nodes`);
        lines.push(`cinder block ${dir}: ${state.status}`);
      }

      await page.click('#extract');
      await page.waitForSelector('#extract-out[data-done]', { timeout: 30_000 });
      const ex = await page.textContent('#extract-out');
      if (!/4 frames grabbed/.test(ex)) problems.push(`extraction: ${ex}`);
      lines.push(`extraction: ${ex}`);
      return { lines, problems };
    },
  },

  // Home and the block: a menu click turns the block to the next face (fetched, pushed, titled, focused), the
  // resting face is flat on the screen plane, and Back turns it home again.
  '/': {
    allow: MAKE_ON_LOAD,   // the probe turns to Make
    async probe(page, { shots } = {}) {
      const problems = [], lines = [];
      const state = () => page.evaluate(() => ({
        path: location.pathname, title: document.title, faces: document.querySelectorAll('[data-face]').length,
        front: document.querySelector('#face')?.dataset.face,
        flat: !document.querySelector('[data-block]').style.transform && !document.querySelector('#face').style.transform,
        focus: document.activeElement?.tagName, current: document.querySelector('[data-menu] [aria-current]')?.textContent,
      }));
      const landed = (face) => page.waitForFunction((f) => document.querySelectorAll('[data-face]').length === 1 && document.querySelector('#face')?.dataset.face === f, face, { timeout: 30_000 });
      const t0 = Date.now();
      await page.click('[data-menu] a[data-to="pricing"]');
      await page.waitForFunction(() => document.querySelectorAll('[data-face]').length === 2, null, { timeout: 10_000 });
      await page.waitForTimeout(800);
      const mid = await page.evaluate(() => document.querySelector('[data-block]').style.transform);
      if (shots) await page.screenshot({ path: `${shots}/block-mid-turn.png` });
      await landed('pricing');
      const ms = Date.now() - t0, at = await state();
      if (!mid) problems.push('block: nothing moved mid-turn');
      if (at.front !== 'pricing' || at.title !== 'Pricing · AI Slop Livechat' || at.focus !== 'H1' || at.current !== 'Pricing') problems.push(`block: after the turn ${JSON.stringify(at)}`);
      if (!at.flat) problems.push('block: the resting face is not flat on the screen plane');
      await page.goBack();
      await landed('home');
      const back = await state();
      if (back.front !== 'home' || !back.flat) problems.push(`block: Back didn't turn home (${JSON.stringify(back)})`);
      lines.push(`block: Home -> Pricing in ${ms} ms (fetch + turn), flat at rest: ${at.flat}, focus on ${at.focus}; Back -> ${back.front}`);
      const more = await homeExtras(page);
      return { lines: [...lines, ...more.lines], problems: [...problems, ...more.problems] };
    },
  },
};
