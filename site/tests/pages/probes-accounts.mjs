// The accounts lane's page checks (spread into PROBES by probes.mjs). The checker serves plain files, so the
// signed-in faces' one call on load, GET /api/auth/session, answers 404 there: that exact URL is allowed on those
// faces and nothing else. Each probe then plays its face in ?demo=1 (the in-browser backend: no server, nothing
// allowed) and checks it really works. The watch page's YouTube player is a stand-in served here: no request
// leaves the checker's own origin, and any that tries is a problem.

const SESSION = [/\/api\/auth\/session$/];

/** A stand-in for https://www.youtube.com/iframe_api: a grey box with the API surface the watch page uses. */
const YT_STUB = `(() => { class P { constructor(el, o) { const m = typeof el === 'string' ? document.getElementById(el) : el, f = document.createElement('iframe');
  f.title = 'stand-in'; m.replaceWith(f); this.f = f; this.o = o; this.t = (o.playerVars || {}).start || 0; this.on = false; this.at = 0; window.__yt = this;
  setTimeout(() => o.events.onReady && o.events.onReady({}), 30); }
  getIframe() { return this.f; } getPlaybackRate() { return 1; }
  getCurrentTime() { return this.on ? this.t + (performance.now() - this.at) / 1000 : this.t; }
  playVideo() { if (this.on) return; this.at = performance.now(); this.on = true; this.o.events.onStateChange({ data: 1 }); }
  seekTo(v) { this.t = v; this.at = performance.now(); } }
  window.YT = { Player: P, PlayerState: { PLAYING: 1, PAUSED: 2 } }; setTimeout(() => window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady(), 0); })();`;

/**
 * Opens `path` in a fresh page of the same context with ?demo=1 semantics, watching it for errors (none allowed).
 * @param {any} page  the checker's page (its context is reused) @param {string} path
 */
async function demoPage(page, path) {
  const p = await page.context().newPage();
  const problems = [];
  const origin = new URL(page.url()).origin;
  await p.route('**/*', (r) => {
    const u = r.request().url();
    if (u === 'https://www.youtube.com/iframe_api') return r.fulfill({ body: YT_STUB, contentType: 'text/javascript' });
    if (!u.startsWith(origin) && !/^(blob|data):/.test(u)) { problems.push(`left the site: ${u}`); return r.abort(); }
    return r.continue();
  });
  p.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  p.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  p.on('response', (r) => { if (r.status() >= 400) problems.push(`HTTP ${r.status()}: ${r.url()}`); });
  await p.goto(origin + path, { waitUntil: 'load' });
  return { p, problems };
}
const text = (p, s) => p.$eval(s, (e) => e.textContent.replace(/\s+/g, ' ').trim());

export const ACCOUNT_PROBES = {
  '/signin/': {
    allow: SESSION,
    async probe(page, { shots } = {}) {
      const lines = [], { p, problems } = await demoPage(page, `/signin/?demo=1&login_error=${encodeURIComponent('This sign-in link expired. Request a new one.')}`);
      await p.waitForSelector('[data-slot] .who, [data-slot] .signin');
      const err = await text(p, '[data-error]'), who = await text(p, '[data-slot]');
      if (!/Links last 15 minutes/.test(err)) problems.push(`signin: the expired-link note says "${err}"`);
      // words someone else put in the link never show: one plain line instead
      await p.goto(new URL('/signin/?demo=1&login_error=Your%20account%20is%20locked.%20Call%20555%200100', p.url()).href, { waitUntil: 'load' });
      await p.waitForSelector('[data-error]:not([hidden])');
      const phished = await text(p, '[data-error]');
      if (/locked|555/.test(phished) || !/didn't work/.test(phished)) problems.push(`signin: a made-up login_error showed "${phished}"`);
      if (!/You're signed in/.test(who)) problems.push('signin: the demo account should show as signed in');
      await page.waitForSelector('.signin input[type=email]');
      await page.click('.signin button[type=submit]');
      if (!(await page.$('.signin .err:not([hidden])'))) problems.push('signin: an empty email was sent');
      lines.push(`signin: link errors explained in our own words (a made-up one is one plain line), empty email caught, signed-in state: ${/You're signed in/.test(who)}`);
      if (shots) await p.screenshot({ path: `${shots}/signin-demo.png` });
      await p.close();
      return { lines, problems };
    },
  },

  '/account/': {
    allow: SESSION,
    async probe(page, { shots } = {}) {
      const lines = [], { p, problems } = await demoPage(page, '/account/?demo=1');
      await p.waitForSelector('[data-plan] .mins');
      const plan = await text(p, '[data-plan]');
      // one button per pack the catalog sells, each a price the checkout takes
      const buys = await p.$$eval('[data-plan] .row .go', (l) => l.map((x) => x.textContent.trim()));
      if (buys.join(' | ') !== '60 minutes, $5 | 150 minutes, $10 | 450 minutes, $25') problems.push(`account: buy buttons ${JSON.stringify(buys)}`);
      await p.waitForSelector('[data-ledger] table');
      await p.click('[data-delete-open]');
      await p.fill('[data-delete-input]', 'nope@example.com');
      await p.click('[data-delete-go]');
      if (!/doesn't match/.test(await text(p, '[data-delete-err]'))) problems.push('account: delete took the wrong email');
      await p.click('[data-delete-keep]');
      lines.push(`account: ${plan.match(/([\d.]+)\s*video minutes left/)?.[1]} video minutes left, ${buys.length} packs for sale, delete checks the typed email`);
      if (shots) await p.screenshot({ path: `${shots}/account-demo.png` });
      await p.close();
      return { lines, problems };
    },
  },

  '/community/': {
    allow: SESSION,
    async probe(page, { shots } = {}) {
      const lines = [], { p, problems } = await demoPage(page, '/community/?demo=1#comments');
      await p.evaluate(() => localStorage.clear());
      await p.reload({ waitUntil: 'load' });
      await p.waitForSelector('.clist > li');
      const n0 = await p.$$eval('.clist > li', (l) => l.length);
      await p.click('.clist > li:first-child .acts .go');
      const n1 = await p.$$eval('.clist > li', (l) => l.length);
      await p.click('[data-status-line] .pick'); // Undo
      const n2 = await p.$$eval('.clist > li', (l) => l.length);
      if (!(n1 === n0 - 1 && n2 === n0)) problems.push(`community: approve then undo went ${n0} -> ${n1} -> ${n2}`);
      await p.click('#tab-integrations');
      await p.waitForSelector('#pa-text');
      await p.fill('#pa-text', 'Name\tMessage\nann\tyou will miss that jump\nbob\tthe boss has a phase 2\n');
      const prev = await text(p, '#pa-preview-h');
      if (!prev.startsWith('2 comments will be imported')) problems.push(`community: paste preview says "${prev}"`);
      const pasted = () => p.$eval('#cq-source option[value="paste"]', (o) => +(o.textContent.match(/\((\d+)/)?.[1] ?? -1));
      const before = await pasted();
      await p.click('.pastegrid button[type="submit"]');
      await p.waitForSelector('.pastegrid .sum');
      // the box is empty now, and the button says so; the queue's Source filter counts the two that came in
      await p.waitForFunction((n) => +(document.querySelector('#cq-source option[value="paste"]').textContent.match(/\((\d+)/)?.[1] ?? -1) === n + 2, before, { timeout: 5000 }).catch(() => {});
      const btn = await p.$eval('.pastegrid button[type="submit"]', (b) => ({ text: b.textContent.trim(), off: b.disabled }));
      const after = await pasted();
      if (btn.text !== 'Import' || !btn.off) problems.push(`community: after the import the button says "${btn.text}" (disabled ${btn.off})`);
      if (after !== before + 2) problems.push(`community: the Source filter's paste count went ${before} -> ${after} after importing 2`);
      const ids = await p.$$eval('[role=tabpanel]', (l) => l.map((x) => x.id));
      if (ids.join() !== 'comments,integrations,profile,posts,jobs') problems.push(`community: tab panel ids ${ids.join()}`);
      lines.push(`community: ${n0} pending, approve and Undo work, spreadsheet paste preview "${prev}", imported (button back to "${btn.text}", paste count ${before} -> ${after})`);
      if (shots) await p.screenshot({ path: `${shots}/community-demo.png` });
      await p.close();
      return { lines, problems };
    },
  },

  '/admin/': {
    allow: SESSION,
    async probe(page, { shots } = {}) {
      const lines = [], { p, problems } = await demoPage(page, '/admin/?demo=1');
      await p.waitForSelector('[data-kpis] .kpi');
      const tiles = await p.$$eval('[data-kpis] .kpi', (l) => l.length), sparks = await p.$$eval('[data-sparks] figure', (l) => l.length);
      await p.click('[data-sw="economy"]');
      await p.waitForFunction(() => document.querySelector('[data-sw="economy"]').getAttribute('aria-checked') === 'true');
      if (tiles < 10 || sparks !== 7) problems.push(`admin: ${tiles} number tiles, ${sparks} series`);
      lines.push(`admin: ${tiles} number tiles, ${sparks} series, economy switch flips`);
      if (shots) await p.screenshot({ path: `${shots}/admin-demo.png` });
      await p.close();
      return { lines, problems };
    },
  },

  '/c/': {
    async probe(page, { shots } = {}) {
      const lines = [], problems = [];
      if (!/Nobody here/.test(await text(page, 'h1'))) problems.push('drop: no handle should say nobody is here');
      const d = await demoPage(page, '/c/?h=demo-creator&demo=1');
      const p = d.p;
      problems.push(...d.problems);
      await p.waitForSelector('[data-name]:not(:empty)');
      await p.click('[data-upnext] .pick');
      await p.fill('#c-name', 'probe_viewer');
      await p.fill('#c-text', 'you will fall off the bridge');
      await p.waitForTimeout(500);
      const painted = await p.evaluate(() => { const c = document.querySelector('[data-preview] canvas'); const x = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < x.length; i += 4) if (x[i]) n++; return n; });
      if (!painted) problems.push('drop: the live chat preview drew nothing');
      await p.click('[data-send]');
      await p.waitForSelector('[data-sent]:not([hidden])', { timeout: 20_000 });
      lines.push(`drop: not-found state, Up next, live preview (${painted} px), sent with the proof of work`);
      if (shots) await p.screenshot({ path: `${shots}/drop-demo.png` });
      await p.close();
      return { lines, problems };
    },
  },

  '/w/': {
    async probe(page, { shots } = {}) {
      const lines = [], problems = [];
      if (!/Nothing to watch/.test(await text(page, 'h1'))) problems.push('watch: no slug should say there is nothing to watch');
      const d = await demoPage(page, '/w/?demo=1&t=40');
      const p = d.p;
      problems.push(...d.problems);
      await p.waitForFunction(() => window.__yt, null, { timeout: 15_000 });
      await p.evaluate(() => window.__yt.playVideo());
      await p.waitForTimeout(1200);
      const marks = await p.$$eval('.hm-mark:not([hidden])', (l) => l.length), reals = await p.$$eval('[data-credits-list] button', (l) => l.length);
      await p.click('[data-credits-list] button');
      await p.waitForSelector('[data-card-img]:not([hidden])', { timeout: 15_000 });
      if (!marks || reals !== 4) problems.push(`watch: ${marks} hype marks, ${reals} real viewers`);
      await p.click('[data-card-x]');
      await p.click('[data-credits-shout] summary');
      const shout = (await p.$eval('#w-shout', (t) => /** @type {HTMLTextAreaElement} */ (t).value)).split('\n');
      if (shout[0] !== 'Your comments in this video ✅' || shout.length !== 5 || shout[1] !== '0:17 test_viewer_2: bet you get a shotgun kill in the first minute')
        problems.push(`watch: the YouTube comment reads ${JSON.stringify(shout)}`);
      lines.push(`watch: stand-in player plays from ?t=40, ${marks} hype marks, ${reals} real viewers, share card drawn, the list as a YouTube comment (${shout.length - 1} lines)`);
      if (shots) await p.screenshot({ path: `${shots}/watch-demo.png` });
      await p.close();
      return { lines, problems };
    },
  },
};
