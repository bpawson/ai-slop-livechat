// The features lane's page checks (spread into PROBES by probes.mjs): the Pricing calculator with a real video
// picked (only its length is read: nothing may be sent), the Plugins picker, and "You're the streamer". Each runs
// once at 1440 after the generic audit.
import { join } from 'node:path';

const CLIP = join(process.cwd(), 'public', 'media', 'clip.mp4');
const text = (page, s) => page.$eval(s, (e) => e.textContent.replace(/\s+/g, ' ').trim());
/** Every request that isn't a plain GET for this site: a picked video or a typed line must never cause one. */
function watchSends(page) {
  const sent = [], origin = new URL(page.url()).origin;
  const on = (r) => { if (r.method() !== 'GET' || !(r.url().startsWith(origin) || /^(blob|data):/.test(r.url()))) sent.push(`${r.method()} ${r.url()}`); };
  page.on('request', on);
  return () => { page.off('request', on); return sent; };
}

export const FEATURE_PROBES = {
  '/pricing/': {
    // drag the length, pick crowds, pick a real video: the answer, the line under each tower and the bricks agree
    async probe(page) {
      const problems = [], lines = [];
      await page.fill('[data-len]', '30');
      await page.check('[data-crowds][value="4"]', { force: true });
      const says = await text(page, '[data-answer]');
      if (!/^30 minutes of video with 4 crowds is 45 minutes\. Free stops at 10-minute videos/.test(says)) problems.push(`pricing: ${says}`);
      const towers = await page.$$eval('[data-says]', (l) => l.map((x) => x.textContent.trim()));
      if (towers.join('|') !== '3 crowds at most|once|3 times|10 times') problems.push(`pricing towers: ${towers.join(' | ')}`);
      lines.push(`pricing: 30 min, 4 crowds -> ${towers.join(', ')}`);

      const stop = watchSends(page);
      await page.setInputFiles('[data-pick-file]', CLIP);
      await page.waitForSelector('[data-file]:not([hidden])', { timeout: 10_000 });
      await page.check('[data-crowds][value="2"]', { force: true });
      const file = await text(page, '[data-file]'), free = await text(page, '[data-answer]');
      const sent = stop();
      if (file !== 'clip.mp4 45 s' || !free.endsWith('Free covers it, once.')) problems.push(`pricing video: "${file}" / ${free}`);
      if (sent.length) problems.push(`pricing video: something was sent: ${sent.join(', ')}`);
      // the bricks settle: each pack's tower holds grey bricks (the same video again), Free only the black one
      await page.waitForTimeout(1600);
      const painted = await page.$$eval('[data-towers] canvas', (cs) => cs.map((c) => {
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let n = 0;
        for (let i = 0; i < d.length; i += 4) { const l = (d[i] + d[i + 1] + d[i + 2]) / 3; if (d[i + 3] > 200 && l > 110 && l < 200) n++; }
        return n;
      }));
      if (painted[0] !== 0 || painted.slice(1).some((n) => n === 0)) problems.push(`pricing bricks: grey pixels per tower ${painted}`);
      lines.push(`pricing: picked clip.mp4 -> "${file}", ${free.split('. ').at(-1)} nothing sent; grey brick pixels per tower ${painted.join(', ')}`);

      await page.goto(page.url().split('?')[0] + '?checkout=cancelled');
      await page.waitForTimeout(300);
      const notice = await page.evaluate(() => { const n = document.querySelector('[data-notice]'); return n && !n.hidden ? n.textContent : ''; });
      if (!/Nothing was charged/.test(notice)) problems.push('pricing: no checkout-cancelled notice');
      return { lines, problems };
    },
  },

  '/plugins/': {
    // OBS's film plays at rest and pauses on its button; another app shows its own how; a link on the face opens one
    async probe(page) {
      const problems = [];
      const shown = () => page.evaluate(() => ({
        how: [...document.querySelectorAll('[data-how]')].filter((h) => !h.hidden).map((h) => h.id).join(','),
        film: [...document.querySelectorAll('.film')].filter((f) => !f.hidden && !f.closest('[data-how]').hidden).map((f) => `${f.dataset.filmId}:${f.querySelector('video').paused ? 'paused' : 'playing'}`).join(','),
        hash: location.hash,
      }));
      await page.waitForTimeout(500);
      const a = await shown();
      if (a.how !== 'obs' || a.film !== 'obs:playing') problems.push(`plugins: at rest ${JSON.stringify(a)}`);
      await page.click('[data-how="obs"] [data-film]');
      const b = await shown();
      if (b.film !== 'obs:paused') problems.push(`plugins: pause ${JSON.stringify(b)}`);
      await page.click('[data-app="editor"]');
      const c = await shown();
      if (c.how !== 'green' || c.film || c.hash !== '#editor') problems.push(`plugins: editor ${JSON.stringify(c)}`);
      await page.click('.all a[href="#webhook"]');
      await page.waitForTimeout(300);
      const d = await shown();
      if (d.how !== 'webhook' || d.hash !== '#webhook') problems.push(`plugins: How (webhook) ${JSON.stringify(d)}`);
      const slots = await page.evaluate(() => document.querySelectorAll('.slot').length);
      return { lines: [`plugins: OBS film plays at rest and pauses; A video editor -> its how, film not made yet; How (webhook) opens it in place; ${slots} films not made yet`], problems };
    },
  },

  '/dev/streamer/': {
    // a line to chat: it answers on the clip at its own timing, says how, and sends nothing
    async probe(page) {
      const problems = [];
      const stop = watchSends(page);
      await page.fill('#say-in', 'should I push or wait?');
      await page.press('#say-in', 'Enter');
      await page.waitForFunction(() => /Chat answered/.test(document.querySelector('[data-note]').textContent), null, { timeout: 10_000 });
      const note = await text(page, '[data-note]');
      const heard = await page.$$eval('[data-heard] li', (l) => l.map((x) => x.textContent));
      const sent = stop();
      if (!heard.some((h) => / PUSH$/.test(h)) || !heard.some((h) => / WAIT$/.test(h))) problems.push(`streamer: no vote in ${heard.join(' / ')}`);
      if (sent.length) problems.push(`streamer: something was sent: ${sent.join(', ')}`);
      return { lines: [`streamer: "should I push or wait?" -> ${note}`], problems };
    },
  },
};
