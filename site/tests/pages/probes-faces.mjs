// The public faces actually work, not just load: each probe runs once at 1440 after the generic audit.
import { MAKE_ON_LOAD } from './allow.mjs';

const landed = (page, face) => page.waitForFunction((f) => document.querySelectorAll('[data-face]').length === 1
  && document.querySelector('#face')?.dataset.face === f, face, { timeout: 30_000 });

/** A cheap fingerprint of Home's clip canvas, to see the chat change. */
const canvasHash = (page) => page.evaluate(() => {
  const c = document.querySelector('.clip canvas');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let h = 0, n = 0;
  for (let i = 3; i < d.length; i += 16) if (d[i]) { n++; h = (h * 31 + d[i - 3] + d[i - 2] * 7) >>> 0; }
  return `${n}:${h}`;
});

export const FACE_PROBES = {
  '/crowds/': {
    // the 8 chats follow the one clip's clock; "Use this crowd" turns to Make with that crowd asked for
    allow: MAKE_ON_LOAD,
    async probe(page) {
      const problems = [];
      await page.waitForTimeout(600);
      const shown = () => page.evaluate(() => [...document.querySelectorAll('[data-lines]')].map((l) => [...l.children].filter((li) => !li.hidden).length));
      await page.evaluate(() => new Promise((r) => { const v = document.querySelector('.clip video'); v.addEventListener('seeked', r, { once: true }); v.pause(); v.currentTime = 22; }));
      await page.waitForTimeout(300);
      const at22 = await shown();
      if (at22.some((n) => n === 0)) problems.push(`crowds: at 0:22 some chats are empty: ${at22}`);
      await page.click('[data-card="cynical"] a');
      await landed(page, 'make');
      const s = await page.evaluate(() => location.pathname + location.search);
      if (s !== '/make/?crowd=cynical') problems.push(`crowds: Use this crowd landed on ${s}`);
      // scrolling: one long fling to the bottom stays (however far it runs on), so does a twitch once there;
      // scrolling on turns to Plugins; up to its top, then on past it, returns to Crowds scrolled to its bottom.
      // Each burst of wheel ticks is sent in one go and every wait is for a state (or a stillness gesture.js needs:
      // a longer wait only makes it stiller), so a busy machine can't split a fling into a stop and a start.
      await page.goto(new URL('/crowds/', page.url()).href);
      await page.waitForTimeout(800);
      const face = () => page.evaluate(() => (document.querySelectorAll('[data-face]').length > 1 ? 'turning' : document.querySelector('#face').dataset.face));
      /** n wheel ticks of dy on the face's panel, at once; `land` puts the panel at its end halfway through (the fling
       *  arriving there, still going) */
      const wheel = (dy, n, land = false) => page.evaluate(([dy, n, land]) => {
        const p = document.querySelector('#face [data-panel]');
        for (let i = 0; i < n; i++) {
          if (land && i === n >> 1) p.scrollTop = dy > 0 ? p.scrollHeight : 0;
          p.dispatchEvent(new WheelEvent('wheel', { deltaY: dy, bubbles: true }));
        }
      }, [dy, n, land]);
      const still = () => page.waitForTimeout(450);   // more than gestures.js's SETTLE (200 ms)
      await wheel(300, 16, true); await still();
      const flung = await face();
      await wheel(100, 2); await page.waitForTimeout(900); // a twitch, then let go (the pull springs back after 700 ms)
      const stayed = await face();
      await wheel(120, 14);
      await landed(page, 'plugins');
      await still();
      await wheel(-120, 14);
      await landed(page, 'crowds');
      const atBottom = await page.waitForFunction(() => { const p = document.querySelector('#face [data-panel]'); return p.scrollTop + p.clientHeight >= p.scrollHeight - 2; }, null, { timeout: 5000 }).then(() => true, () => false);
      if (flung !== 'crowds' || stayed !== 'crowds' || !atBottom) problems.push(`scroll turns: after a fling ${flung}, after a twitch ${stayed}, back up at the bottom ${atBottom}`);
      return { lines: [`crowds: at 0:22 the chats show ${at22.join(', ')} lines; Use this crowd (Cynical) -> ${s}`, `scroll: a fling to the end and a twitch there stay, on past the end -> Plugins, back past the top -> Crowds at its bottom`], problems };
    },
  },

  '/help/': {
    allow: MAKE_ON_LOAD,   // the last check opens Make
    // search narrows, Escape clears, an address opens its answer, Ctrl+K finds an answer and turns to it
    async probe(page) {
      const problems = [], lines = [];
      const counts = () => page.evaluate(() => ({ shown: [...document.querySelectorAll('[data-art]')].filter((a) => !a.hidden).length, all: document.querySelectorAll('[data-art]').length }));
      const before = await counts();
      await page.fill('#help-q', 'webhook');
      await page.waitForTimeout(400);
      const after = await counts();
      await page.press('#help-q', 'Escape');
      const cleared = await counts();
      if (!(after.shown > 0 && after.shown < before.all) || cleared.shown !== before.all) problems.push(`help search: ${before.all} -> ${after.shown} -> ${cleared.shown}`);
      lines.push(`help: ${before.all} answers and sections, "webhook" leaves ${after.shown}, Escape brings back ${cleared.shown}`);

      await page.goto(page.url().split('#')[0] + '#greenscreen-editors');
      await page.waitForTimeout(300);
      const opened = await page.evaluate(() => document.getElementById('greenscreen-editors')?.open);
      if (!opened) problems.push('help: /help/#greenscreen-editors did not open its answer');

      await page.goto(new URL('/', page.url()).href);
      await page.waitForTimeout(500);
      await page.keyboard.press('Control+k');
      await page.keyboard.type('refund');
      await page.waitForFunction(() => document.querySelectorAll('#pal-list [role="option"]').length > 0, null, { timeout: 15_000 });
      const first = await page.textContent('#pal-list [aria-selected="true"]');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelectorAll('[data-face]').length === 1 && document.querySelector('#face')?.dataset.face !== 'home', null, { timeout: 30_000 });
      const where = await page.evaluate(() => location.pathname + location.hash);
      lines.push(`palette: Ctrl+K "refund" -> ${first?.trim()} -> ${where}`);
      if (!where.includes('refund')) problems.push(`palette: Ctrl+K "refund" went to ${where}`);

      // the same face with another hash (Make's #spot-x, Help's Show me from Make itself) is that face's own
      // business: no second copy turns in, on the click or on Back
      await page.goto(new URL('/make/', page.url()).href);
      await page.waitForTimeout(800);
      await page.evaluate(() => { const a = Object.assign(document.createElement('a'), { href: '/make/#spot-audience' }); document.body.append(a); a.click(); a.remove(); });
      await page.waitForTimeout(500);
      await page.goBack();
      await page.waitForTimeout(500);
      const faces = await page.evaluate(() => document.querySelectorAll('[data-face]').length);
      if (faces !== 1) problems.push(`same face, another hash: ${faces} faces in the page`);
      lines.push(`same path, another hash (/make/#spot-audience, then Back): ${faces} face`);
      return { lines, problems };
    },
  },

};

/** Home: picking a crowd redraws the chat; the arrow keys turn the block; Back turns it back. */
export async function homeExtras(page) {
  const problems = [], lines = [];
  await page.waitForTimeout(800);
  const a = await canvasHash(page);
  await page.click('[data-pick="studyhall"]');
  await page.waitForTimeout(900);
  const b = await canvasHash(page);
  if (a === b) problems.push('home: picking Study Hall did not change the chat on the clip');
  await page.locator('h1').first().click();
  await page.keyboard.press('ArrowRight');
  await landed(page, 'make');
  await page.keyboard.press('ArrowLeft');
  await landed(page, 'home');
  lines.push(`home: crowd pick redraws the chat (${a !== b}); ArrowRight -> Make, ArrowLeft -> Home`);

  // Try it free: the clip's frame holds over the turn and lands exactly on Make's player, which carries on from there
  await page.evaluate(() => new Promise((r) => { const v = document.querySelector('.clip video'); v.addEventListener('seeked', r, { once: true }); v.currentTime = 12; }));
  await page.waitForTimeout(300);
  // on the frame the held picture lands (zoom.js marks it), where is it, and where is Make's player?
  await page.evaluate(() => {
    const w = /** @type {any} */ (window), box = (/** @type {Element | null} */ el) => { const r = el?.getBoundingClientRect(); return r && [r.left, r.top, r.width, r.height]; };
    const look = () => { const c = document.querySelector('canvas.held[data-landed]'); if (c) w.__held = { held: box(c), screen: box(document.querySelector('.mk-screen[data-zoom-to]')) }; else requestAnimationFrame(look); };
    requestAnimationFrame(look);
  });
  const t0 = await page.evaluate(() => document.querySelector('.clip video').currentTime);
  await page.click('.trybig');
  await landed(page, 'make');
  await page.waitForFunction(() => /** @type {any} */ (window).__held, null, { timeout: 5000 }).catch(() => {});
  const z = await page.evaluate(() => ({ ...(/** @type {any} */ (window).__held || {}), t: document.querySelector('.mk-screen video')?.currentTime ?? -1 }));
  const off = z.held && z.screen ? Math.max(...z.held.map((n, i) => Math.abs(n - z.screen[i]))) : Infinity;
  if (off > 2) problems.push(`try it free: the frame landed ${off} px off Make's player (${JSON.stringify(z)})`);
  if (!(z.t >= t0 - 0.25 && z.t < t0 + 6)) problems.push(`try it free: Make's player is at ${z.t.toFixed(2)} s, the clip was at ${t0.toFixed(2)} s`);
  lines.push(`try it free: the frame lands ${off.toFixed(1)} px from Make's player; the clip at ${t0.toFixed(1)} s, Make's player at ${z.t.toFixed(1)} s`);

  // v1's anchors still land: pricing.html#fine-print (the server keeps the #) loads, and turns to, How minutes work
  const shownAt = () => page.evaluate(() => {
    const p = document.querySelector('#face [data-panel]'), t = document.getElementById('how-minutes');
    return { hash: location.hash, near: !!t && Math.abs(t.getBoundingClientRect().top - p.getBoundingClientRect().top) < 80 };
  });
  await page.goto(new URL('/pricing/#fine-print', page.url()).href);
  await page.waitForTimeout(600);
  const loaded = await shownAt();
  await page.goto(new URL('/', page.url()).href);
  await page.waitForTimeout(500);
  await page.evaluate(() => { const a = Object.assign(document.createElement('a'), { href: '/pricing/#fine-print' }); document.querySelector('#face [data-panel]').append(a); a.click(); a.remove(); });
  await landed(page, 'pricing');
  await page.waitForTimeout(300);
  const turned = await shownAt();
  if (!loaded.near || !turned.near || loaded.hash !== '#how-minutes' || turned.hash !== '#how-minutes') problems.push(`old anchors: /pricing/#fine-print loaded ${JSON.stringify(loaded)}, turned ${JSON.stringify(turned)}`);
  lines.push(`old anchors: /pricing/#fine-print -> ${loaded.hash} (in view ${loaded.near}); a link turned to ${turned.hash} (in view ${turned.near})`);

  // the bar knows a signed-in visitor on any page from the server's mark (slop_in=1, set with the session cookie)
  const origin = new URL(page.url()).origin, link = () => page.textContent('.bar [data-account-link]');
  await page.context().addCookies([{ name: 'slop_in', value: '1', url: origin }]);
  await page.goto(origin + '/crowds/');
  const inText = await link();
  await page.context().clearCookies();
  await page.goto(origin + '/crowds/');
  const outText = await link();
  if (inText !== 'Account' || outText !== 'Sign in') problems.push(`bar: with the mark it says "${inText}", without "${outText}"`);
  lines.push(`bar: "${inText}" with the signed-in mark, "${outText}" without`);
  return { lines, problems };
}

/** Phones: the bar is one row, Menu opens the sheet (focus in, Escape out, a face link turns and folds it away),
 *  and Make's step keeps real room under (or beside) the video. Runs on /make/ at phone sizes. */
export async function phoneBar(page) {
  const problems = [], lines = [];
  for (const [w, h, room] of [[390, 844, 200], [320, 568, 70], [844, 390, 120]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto(new URL('/make/', page.url()).href);
    await page.waitForTimeout(700);
    const m = await page.evaluate(() => ({ bar: document.querySelector('.bar').getBoundingClientRect().height, pane: document.querySelector('[data-pane]').getBoundingClientRect().height,
      // one row: every visible control's middle within a few px of the others'
      rows: (() => { const mids = [...document.querySelectorAll('.bar a, .bar button')].filter((e) => e.getClientRects().length).map((e) => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; }); return Math.max(...mids) - Math.min(...mids) <= 8 ? 1 : 2; })() }));
    const sheet = () => page.evaluate(() => ({ open: document.querySelector('[data-sheet]').classList.contains('open'), inside: document.querySelector('[data-sheet]').contains(document.activeElement), back: document.activeElement?.hasAttribute('data-sheet-open') }));
    await page.click('[data-sheet-open]');
    const opened = await sheet();
    await page.keyboard.press('Escape');
    const closed = await sheet();
    await page.click('[data-sheet-open]');
    await page.click('[data-sheet] [data-to="crowds"]');
    await landed(page, 'crowds');
    const after = (await sheet()).open;
    if (!(m.bar <= 56 && m.rows === 1 && m.pane >= room && opened.open && opened.inside && !closed.open && closed.back && !after))
      problems.push(`phone bar at ${w}x${h}: ${JSON.stringify({ ...m, opened, closed, openAfterTurn: after })}`);
    lines.push(`phone ${w}x${h}: bar ${Math.round(m.bar)} px in ${m.rows === 1 ? 'one row' : 'more than one row'}, Make's step ${Math.round(m.pane)} px; Menu opens (focus inside: ${opened.inside}), Escape closes (focus back: ${closed.back}), Crowds turns and folds it`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  return { lines, problems };
}
