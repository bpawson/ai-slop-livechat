// The flows, broken the way people break them: hostile addresses, two clicks while a face is on its way, offline,
// Back twice fast, less motion, a crowd switched on a slow network, a file the browser can't play, an edit made while
// a save is on its way, a reload with a job open, and passing through Home on the way to Make. Each one of these
// failed before polish round 2 (polish2/handback/logic.md). Runs once at 1440 after the generic audit.
import { readFileSync } from 'node:fs';
import { MAKE_ON_LOAD } from './allow.mjs';

const CLIP = readFileSync(new URL('../../public/media/clip.mp4', import.meta.url));
const landed = (page, face) => page.waitForFunction((f) => document.querySelectorAll('[data-face]').length === 1
  && document.querySelector('#face')?.dataset.face === f, face, { timeout: 30_000 });
const where = (page) => page.evaluate(() => ({ n: document.querySelectorAll('[data-face]').length, face: document.querySelector('#face')?.dataset.face, path: location.pathname }));
const booted = (page) => page.waitForSelector('#face [data-make][data-booted]', { timeout: 30_000 });
const slow = (ms) => async (r) => { await new Promise((x) => setTimeout(x, ms)); await r.continue().catch(() => {}); };
/** Clicks a same-site link made for the test (so its address can be told apart in the allow list). */
const follow = (page, href) => page.evaluate((h) => { const a = Object.assign(document.createElement('a'), { href: h }); document.querySelector('#face [data-panel]').append(a); a.click(); a.remove(); }, href);

/** The block: every way of getting round, under abuse. */
async function blockUnderAbuse(page) {
  const problems = [], lines = [], origin = new URL(page.url()).origin;

  // addresses anyone can type: a malformed escape, a name every object has
  const bad = [];
  for (const [u, path, face] of [['/#constructor', '/', 'home'], ['/#__proto__', '/', 'home'], ['/#%E0%A4%A', '/', 'home'], ['/pricing/#constructor', '/pricing/', 'pricing'], ['/help/#%zz', '/help/', 'help']]) {
    await page.goto(origin + u); await page.waitForTimeout(350);
    const w = await where(page), hash = await page.evaluate(() => location.hash);
    if (w.path !== path || w.face !== face || w.n !== 1 || /function/.test(hash)) bad.push(`${u} -> ${w.path}${hash} (${w.face})`);
  }
  await page.click('[data-menu] a[data-to="crowds"]');   // the nav is still alive after the malformed one
  await landed(page, 'crowds');
  if (bad.length) problems.push(`hostile addresses: ${bad.join('; ')}`);
  lines.push(`hostile addresses (#constructor, #__proto__, #%E0%A4%A, /pricing/#constructor, /help/#%zz): ${bad.length ? 'BROKEN' : 'each stays on its face, and the menu still turns'}`);

  // two clicks while the first face is still on its way: the last one wins, one face
  await page.goto(origin + '/legal/terms/'); await page.waitForTimeout(400);
  await page.route('**/pricing/', slow(900));
  await page.click('[data-menu] a[data-to="pricing"]'); await page.waitForTimeout(80);
  await page.click('[data-menu] a[data-to="plugins"]');
  await landed(page, 'plugins'); await page.waitForTimeout(1500);
  const two = await where(page);
  await page.unroute('**/pricing/');
  if (two.face !== 'plugins' || two.path !== '/plugins/' || two.n !== 1) problems.push(`two clicks: ${JSON.stringify(two)}`);
  lines.push(`two clicks on a slow network (Pricing, then Plugins): ends on ${two.face}, ${two.n} face`);

  // offline: the face stays and says so; back online, the next click turns
  await page.goto(origin + '/legal/terms/'); await page.waitForTimeout(400);
  await page.context().setOffline(true);
  await follow(page, '/plugins/?probe=offline'); await page.waitForTimeout(600);
  const off = { ...(await where(page)), note: await page.isVisible('[data-net-note]') };
  await page.context().setOffline(false); await page.waitForTimeout(200);
  await follow(page, '/plugins/?probe=online');
  await landed(page, 'plugins');
  const on = { ...(await where(page)), note: await page.isVisible('[data-net-note]') };
  if (off.face !== 'legal' || !off.note || on.note) problems.push(`offline: while off ${JSON.stringify(off)}, back on ${JSON.stringify(on)}`);
  lines.push(`offline: the face stays (${off.face}) and says so (${off.note}); back online the same link turns to ${on.face}`);

  // Back twice, fast, mid-turn: it ends where two Backs go, with one face
  await page.goto(origin + '/'); await page.waitForTimeout(400);
  await page.click('[data-menu] a[data-to="pricing"]'); await landed(page, 'pricing');
  await page.click('[data-menu] a[data-to="crowds"]'); await landed(page, 'crowds');
  await page.evaluate(() => { history.back(); setTimeout(() => history.back(), 120); });
  await page.waitForTimeout(400); await landed(page, 'home'); await page.waitForTimeout(2500);
  const back = await where(page);
  if (back.face !== 'home' || back.path !== '/' || back.n !== 1) problems.push(`Back twice: ${JSON.stringify(back)}`);
  lines.push(`Back twice mid-turn: ${back.path} (${back.face}), ${back.n} face`);

  // less motion: the gentle turn (the block itself never moves), focus on the new heading
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(origin + '/'); await page.waitForTimeout(400);
  await page.evaluate(() => {
    const w = /** @type {any} */ (window); w.__moved = false;
    new MutationObserver(() => { if (document.querySelector('[data-block]')?.getAttribute('style')?.includes('transform: ')) w.__moved = true; })
      .observe(document.querySelector('[data-block]'), { attributes: true, attributeFilter: ['style'] });
  });
  await page.click('[data-menu] a[data-to="pricing"]'); await landed(page, 'pricing');
  const gentle = await page.evaluate(() => ({ moved: /** @type {any} */ (window).__moved, focus: document.activeElement?.tagName }));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  if (gentle.moved || gentle.focus !== 'H1') problems.push(`less motion: ${JSON.stringify(gentle)}`);
  lines.push(`less motion: Home -> Pricing with the gentle turn (the block ${gentle.moved ? 'GROUND ROUND' : 'held still'}), focus on ${gentle.focus}`);

  // Home: a crowd switched on a slow network; the last pick is the chat on the clip
  await page.goto(origin + '/'); await page.waitForTimeout(1200);
  const hash = () => page.evaluate(() => { const c = document.querySelector('.clip canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let h = 0; for (let i = 3; i < d.length; i += 16) if (d[i]) h = (h * 31 + d[i - 3] + d[i - 2] * 7) >>> 0; return h; });
  await page.evaluate(() => document.querySelector('.clip video').pause());
  await page.click('[data-pick="cynical"]'); await page.waitForTimeout(900);
  const cynical = await hash();
  await page.click('[data-pick="brainrot"]'); await page.waitForTimeout(900);
  await page.route('**/demo/chat.studyhall.json', slow(1500));
  const late = page.waitForResponse('**/demo/chat.studyhall.json');
  await page.click('[data-pick="studyhall"]'); await page.waitForTimeout(80);
  await page.click('[data-pick="cynical"]');
  await late; await page.waitForTimeout(400);   // the slow chat has arrived, after Cynical's
  await page.unroute('**/demo/chat.studyhall.json');
  const race = await hash() === cynical;
  if (!race) problems.push('crowd switch: a slow Study Hall chat replaced Cynical, picked after it');
  lines.push(`crowd switch on a slow network (Study Hall, then Cynical): the clip shows ${race ? 'Cynical' : 'the wrong crowd'}`);
  return { lines, problems };
}

/** Make, the way people use it. */
async function makeUnderAbuse(page) {
  const problems = [], lines = [], origin = new URL(page.url()).origin;
  const st = () => page.evaluate(() => ({ line: document.querySelector('[data-file-line]')?.textContent || '', write: /** @type {HTMLButtonElement} */ (document.querySelector('#step-3 [data-write]')).disabled }));

  // files the browser can't play: said so, and nothing can be written for them
  await page.goto(origin + '/make/?demo=1'); await booted(page);
  const bad = [];
  for (const f of [{ name: 'empty.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(0) }, { name: 'junk.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(40_000, 7) }]) {
    await page.setInputFiles('[data-file]', f);
    await page.waitForFunction(() => /can't play/.test(document.querySelector('[data-file-line]')?.textContent || ''), null, { timeout: 8000 }).catch(() => {});
    const s = await st();
    if (!/can't play/.test(s.line) || !s.write) bad.push(`${f.name}: "${s.line}", Write ${s.write ? 'off' : 'ON'}`);
  }
  // a real one: its own length, then Write
  await page.setInputFiles('[data-file]', { name: 'mine.mp4', mimeType: 'video/mp4', buffer: CLIP });
  await page.waitForFunction(() => /mine\.mp4, 0:45/.test(document.querySelector('[data-file-line]')?.textContent || ''), null, { timeout: 8000 }).catch(() => {});
  const good = await st();
  if (bad.length || good.write) problems.push(`unplayable files: ${bad.join('; ') || 'ok'}; a real one: "${good.line}", Write ${good.write ? 'off' : 'on'}`);
  lines.push(`files: empty and junk say "can't play" with Write off; a real one reads "${good.line}"`);

  // write it (a double click starts one run), then an edit made while a save is on its way stays unsaved
  await page.evaluate(() => { const b = /** @type {HTMLButtonElement} */ (document.querySelector('#step-3 [data-write]')); b.click(); b.click(); });
  await page.waitForFunction(() => /lines in/.test(document.querySelector('[data-ready-what]')?.textContent || ''), null, { timeout: 60_000 });
  const runs = await page.evaluate(() => document.querySelectorAll('[data-version-chips] button').length);
  await page.evaluate(() => { location.hash = '#step-4'; });
  await page.waitForSelector('[data-line]', { state: 'visible' });
  await page.fill('[data-line]', 'one'); await page.press('[data-line]', 'Enter');
  await page.evaluate(() => {   // Save, and a new line in the same moment: it lands while the save is on its way
    /** @type {HTMLButtonElement} */ (document.querySelector('[data-save]')).click();
    /** @type {HTMLInputElement} */ (document.querySelector('[data-line]')).value = 'two';
    /** @type {HTMLFormElement} */ (document.querySelector('[data-add]')).requestSubmit();
  });
  await page.waitForFunction(() => !/Saving/.test(document.querySelector('[data-save-state]')?.textContent || ''), null, { timeout: 8000 }).catch(() => {});
  const saved = { state: await page.textContent('[data-save-state]'), count: await page.textContent('[data-fix-count]') };
  if (!/changed/.test(saved.count || '') || /everything saved/.test(saved.state || '')) problems.push(`edit during a save: ${JSON.stringify(saved)}`);
  lines.push(`edit during a save: "${saved.state}" / "${saved.count}" (${runs} version${runs === 1 ? '' : 's'} after a double click on Write)`);

  // a reload with the job open: the chat comes back, its video is asked for, nothing is saved over our clip
  await page.reload(); await booted(page); await page.waitForTimeout(800);
  await page.evaluate(() => { location.hash = '#step-5'; });
  await page.waitForTimeout(300);
  const back = await page.evaluate(() => ({ line: document.querySelector('[data-file-line]')?.textContent || '', save: /** @type {HTMLButtonElement} */ (document.querySelector('[data-save-out]')).disabled, src: document.querySelector('.mk-screen video')?.getAttribute('src') }));
  if (!/pick its file/.test(back.line) || !back.save || back.src) problems.push(`reload with a job: ${JSON.stringify(back)}`);
  lines.push(`reload with a job open: "${back.line}", Save the MP4 ${back.save ? 'waits for the file' : 'ON over our clip'}`);

  // a new tab: Make remembers Wholesome; passing through Home on the way back doesn't swap it for Brain-rot
  await page.goto(origin + '/make/#step-2'); await booted(page);
  await page.click('[data-crowd="wholesome"]'); await page.waitForTimeout(300);
  await page.evaluate(() => sessionStorage.clear());
  await page.goto(origin + '/'); await page.waitForTimeout(700);
  await page.click('.trybig'); await landed(page, 'make'); await booted(page); await page.waitForTimeout(300);
  const crowd = await page.evaluate(() => document.querySelector('[data-crowd] input:checked')?.closest('[data-crowd]')?.dataset.crowd);
  if (crowd !== 'wholesome') problems.push(`Home on the way to Make swapped the crowd for ${crowd}`);
  lines.push(`through Home to Make in a new tab: Make still has ${crowd}`);

  // Home's Look button: the look you stop on is the one Make starts with
  await page.goto(origin + '/'); await page.waitForTimeout(700);
  await page.click('[data-look-cycle]');
  const picked = (await page.textContent('[data-look-cycle]'))?.replace('Look: ', '');
  await page.click('.trybig'); await landed(page, 'make'); await booted(page); await page.waitForTimeout(300);
  const skin = await page.evaluate(() => document.querySelector('[data-looks] input:checked')?.closest('label')?.textContent?.trim() || '');
  if (!picked || !skin.includes(picked)) problems.push(`Home's Look (${picked}) didn't come to Make (${skin || 'nothing picked'})`);
  lines.push(`Home's Look button: ${picked} on Home, ${skin ? `${picked} in Make` : 'NOT in Make'}`);

  // a spot in the address of a fresh load, on a phone: it lands in view once step 3 has filled in
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(origin + '/make/#spot-style'); await booted(page); await page.waitForTimeout(800);
  const spot = await page.evaluate(() => {
    const el = document.querySelector('[data-spot="style"]'), pane = document.querySelector('[data-pane]');
    const a = el?.getBoundingClientRect(), b = pane?.getBoundingClientRect();
    return { lit: !!el?.hasAttribute('data-lit'), inView: !!a && !!b && a.top >= b.top - 1 && a.top + 24 <= b.bottom };
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  if (!spot.lit || !spot.inView) problems.push(`/make/#spot-style on a phone: ${JSON.stringify(spot)}`);
  lines.push(`/make/#spot-style on a fresh load at 390: lit ${spot.lit}, in view ${spot.inView}`);
  return { lines, problems };
}

export const LOGIC_PROBES = {
  '/legal/terms/': { allow: [...MAKE_ON_LOAD, /\?probe=offline$/], probe: blockUnderAbuse },
  '/dev/make-face/': { allow: MAKE_ON_LOAD, probe: makeUnderAbuse },
};
