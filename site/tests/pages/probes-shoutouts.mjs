// The shout-outs' checks (spread into PROBES by probes.mjs), played in ?demo=1 in fresh pages of the checker's
// context: Make step 2 picks the most-liked first with a how-many slider, the chat it writes has the queued comments
// in it, step 5 and the video's entry in Community both hand over the pinned comment for YouTube with their moments,
// and the queue shows a YouTube comment's likes. (The watch page's copy is checked by the /w/ probe.)
const booted = (p) => p.waitForSelector('#face [data-make][data-booted]', { timeout: 30_000 });
const STAMPED = /^\d+:\d\d \S+: \S/;

async function shoutouts(page) {
  const problems = [], lines = [], origin = new URL(page.url()).origin;
  const p = await page.context().newPage();
  p.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  try {
    await p.goto(origin + '/make/?demo=1#step-2', { waitUntil: 'load' });
    await p.evaluate(() => localStorage.clear()); await p.reload({ waitUntil: 'load' }); await booted(p);
    await p.waitForTimeout(400);
    // step 2: the most-liked first, and only 1 of them
    await p.click('#spot-real-pick input[value="liked"]', { force: true });
    const range = '#spot-real-pick input[type="range"]';
    const max = await p.$eval(range, (r) => +r.max);
    await p.$eval(range, (r) => { r.value = '1'; r.dispatchEvent(new Event('input', { bubbles: true })); });
    const said = await p.$eval('#spot-real-pick .mk-eff', (e) => e.textContent);
    if (max !== 200 || !/^The most-liked one goes in/.test(said || '')) problems.push(`make step 2: slider max ${max}, it says "${said}"`);
    // back to as many as the plan lets in, then write it
    await p.$eval(range, (r) => { r.value = r.max; r.dispatchEvent(new Event('input', { bubbles: true })); });
    await p.evaluate(() => { location.hash = '#step-3'; }); await p.waitForTimeout(300);
    await p.click('#step-3 [data-write]');
    await p.waitForFunction(() => /lines in/.test(document.querySelector('[data-ready-what]')?.textContent || ''), null, { timeout: 60_000 });
    await p.evaluate(() => { location.hash = '#step-5'; }); await p.waitForTimeout(400);
    const make = await p.evaluate(() => ({ shown: !document.querySelector('[data-shout]')?.hidden, text: /** @type {HTMLTextAreaElement} */ (document.querySelector('#mk-shout-text'))?.value || '' }));
    const mk = make.text.split('\n');
    if (!make.shown || mk[0] !== 'Your comments in this video ✅' || mk.length < 2 || !mk.slice(1).every((l) => STAMPED.test(l))) problems.push(`make step 5: the pinned comment ${JSON.stringify(make)}`);
    lines.push(`make: step 2 slider up to ${max}, at 1 it says "${said}"; step 5's pinned comment has ${mk.length - 1} line(s): "${mk[1] || ''}"`);

    // the same video in Community: its entry hands over the same comment
    await p.goto(origin + '/community/?demo=1#jobs', { waitUntil: 'load' });
    await p.waitForSelector('[data-open]', { timeout: 20_000 });
    await p.click('[data-open]');
    await p.waitForSelector('#video-shout', { timeout: 15_000 });
    const cm = (await p.$eval('#video-shout', (t) => /** @type {HTMLTextAreaElement} */ (t).value)).split('\n');
    if (cm[0] !== mk[0] || cm.length !== mk.length || !cm.slice(1).every((l) => STAMPED.test(l))) problems.push(`community video: the pinned comment has ${cm.length - 1} line(s), Make's ${mk.length - 1}`);

    // the queue: a YouTube comment's likes
    await p.goto(origin + '/community/?demo=1&source=youtube&status=all#comments', { waitUntil: 'load' });
    await p.waitForSelector('.clist > li');
    const tags = await p.$$eval('.clist .tag', (l) => l.map((t) => t.textContent));
    if (!tags.some((t) => /^[\d,]+ likes?$/.test(t || ''))) problems.push(`community queue: no likes on the YouTube comments (${tags.join(', ')})`);
    lines.push(`community: the video's pinned comment matches Make's (${cm.length - 1} line(s)); queue tags ${[...new Set(tags)].join(', ')}`);
  } finally { await p.close(); }
  return { lines, problems };
}

export const SHOUTOUT_PROBES = { probe: shoutouts };
