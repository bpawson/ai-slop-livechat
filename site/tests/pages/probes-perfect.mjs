// The "make it perfect" pass's checks (polish3, spread into PROBES by probes.mjs): each one held a bug that was
// fixed, so it fails if the bug comes back. They run in fresh pages of the checker's context, in ?demo=1 where a
// face needs the server (the checker serves plain files).
import { MAKE_ON_LOAD } from './allow.mjs';

const booted = (p) => p.waitForSelector('#face [data-make][data-booted]', { timeout: 30_000 });
/** How far the face's own panel could scroll: Make fills it exactly, so anything over 0 lets the tool slide. */
const panelSlack = (p) => p.evaluate(() => { const i = document.querySelector('#face .in'); return i ? i.scrollHeight - i.clientHeight : -1; });
/** Layout shift since load, from a buffered observer. */
const shift = (p) => p.evaluate(() => new Promise((r) => {
  let v = 0;
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!(/** @type {any} */ (e)).hadRecentInput) v += /** @type {any} */ (e).value; }).observe({ type: 'layout-shift', buffered: true });
  setTimeout(() => r(v), 300);
}));

async function perfect(page) {
  const problems = [], lines = [], origin = new URL(page.url()).origin;
  const p = await page.context().newPage();
  p.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  try {
    // Make: nothing outside the step's own scroller makes the face scroll, on any step, wide or on a phone
    for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      await p.setViewportSize(size);
      await p.goto(origin + '/make/?demo=1#step-1', { waitUntil: 'load' }); await booted(p);
      const slack = [];
      for (const n of [1, 2, 3, 4, 5]) { await p.evaluate((k) => { location.hash = `#step-${k}`; }, n); await p.waitForTimeout(250); slack.push(await panelSlack(p)); }
      if (slack.some((s) => s !== 0)) problems.push(`make at ${size.width}: the face can scroll by ${slack.join(', ')} px on steps 1-5`);
      lines.push(`make at ${size.width}: face scroll slack on steps 1-5: ${slack.join(', ')}`);
    }
    await p.setViewportSize({ width: 1440, height: 900 });

    // Make: the steps bar shows every step's whole name at 1440
    await p.goto(origin + '/make/?demo=1', { waitUntil: 'load' }); await booted(p);
    const cut = await p.$$eval('.mk-bar .mk-bar-name', (l) => l.filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.textContent));
    if (cut.length) problems.push(`make: step names cut short at 1440: ${cut.join(', ')}`);

    // Make: Write the chat from the keyboard; focus follows the run, then lands on "Your chat is ready"
    await p.evaluate(() => { location.hash = '#step-3'; }); await p.waitForTimeout(300);
    await p.focus('#step-3 [data-write]'); await p.keyboard.press('Enter');
    await p.waitForTimeout(400);
    const during = await p.evaluate(() => document.activeElement?.matches('[data-think-list]') || false);
    await p.waitForFunction(() => /lines in/.test(document.querySelector('[data-ready-what]')?.textContent || ''), null, { timeout: 60_000 });
    await p.waitForTimeout(300);
    const after = await p.evaluate(() => document.activeElement?.matches('[data-ready-h]') || false);
    if (!during || !after) problems.push(`make: focus during the run on the list ${during}, after it on "Your chat is ready" ${after}`);
    lines.push(`make: Write from the keyboard: focus on what it's doing ${during}, then on "Your chat is ready" ${after}; no step name cut at 1440`);

    // Home: the line under the clip is written the same in the page and by the script, so nothing jumps on load
    await p.goto(origin + '/', { waitUntil: 'load' }); await p.waitForTimeout(1500);
    const home = await shift(p);
    if (home > 0.01) problems.push(`home: layout shift ${home.toFixed(3)} on load`);
    lines.push(`home: layout shift on load ${home.toFixed(3)}`);

    // Account signed out (the server's answer, played here, in a tab the demo was never on): no Community link
    // or list switch for nobody
    const q = await page.context().newPage();
    await q.route('**/api/auth/session', (r) => r.fulfill({ json: { signed_in: false } }));
    await q.goto(origin + '/account/', { waitUntil: 'load' });
    await q.waitForSelector('[data-gate]:not([hidden]) .signin', { timeout: 15_000 });
    const extras = await q.$$eval('.account [data-signed-in]', (l) => l.filter((x) => !x.hidden).length);
    await q.close();
    if (extras) problems.push(`account signed out: ${extras} signed-in-only parts show`);

    // Help: a search with no answer says so once, in words
    await p.goto(origin + '/help/?q=zzqxv', { waitUntil: 'load' }); await p.waitForTimeout(600);
    const count = await p.$eval('[data-count]', (e) => e.textContent.trim());
    if (count !== 'Nothing matches that.') problems.push(`help: a search with no answer says "${count}"`);
    lines.push(`account signed out: no signed-in parts; help with no answer: "${count}"`);

    // Community: the Drop page and Posts forms are a column as wide as their card, the button under the fields
    await p.goto(origin + '/community/?demo=1#posts', { waitUntil: 'load' });
    await p.waitForSelector('#posts:not([hidden]) .postform');
    const post = await p.evaluate(() => {
      const f = /** @type {HTMLElement} */ (document.querySelector('.postform'));
      const a = f.querySelector('input')?.getBoundingClientRect(), b = f.querySelector('[data-save]')?.getBoundingClientRect();
      return { display: getComputedStyle(f).display, width: Math.round(f.getBoundingClientRect().width), buttonBelow: !!a && !!b && b.top > a.bottom };
    });
    // the Drop page form is in a hidden tab: measure it shown
    await p.evaluate(() => { location.hash = '#profile'; }); await p.waitForTimeout(400);
    const drop = await p.evaluate(() => { const f = /** @type {HTMLElement} */ (document.querySelector('.pform')); return { display: getComputedStyle(f).display, width: Math.round(f.getBoundingClientRect().width) }; });
    if (post.display !== 'grid' || post.width < 300 || !post.buttonBelow || drop.display !== 'grid' || drop.width < 300) problems.push(`community forms: posts ${JSON.stringify(post)}, drop page ${JSON.stringify(drop)}`);
    lines.push(`community: Posts form ${post.display} ${post.width} px wide, button under the fields ${post.buttonBelow}; Drop page form ${drop.display} ${drop.width} px`);
  } finally { await p.close(); }
  return { lines, problems };
}

export const PERFECT_PROBES = {
  // Account's and Make's one call on load (who's signed in) 404s on the checker's static server
  '/legal/privacy/': { allow: MAKE_ON_LOAD, probe: perfect },
};
