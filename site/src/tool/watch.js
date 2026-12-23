// @ts-check
// Step 5, a watch page: your YouTube video with this chat replaying beside it (or over it), in sync, at
// /w/<slug>. The YouTube link, a title, where the chat's 0:00 falls in it, beside or over; Publish (or Update),
// Take it down (after a yes), Copy link. Needs the chat written for your video and an account.

import { S, on, drawnOverlay } from './store.js';
import { $, h, note, say, errText, confirmIt } from './ui.js';

const YT = /^(https?:\/\/)?((www|m)\.)?(youtube\.com\/(watch\?v=|shorts\/|live\/)|youtu\.be\/)[\w-]{6,}/i;

/** @param {HTMLElement} root */
export function watchPage(root) {
  const box = $('[data-for="watch"]', root);
  const form = /** @type {HTMLFormElement} */ ($('[data-watch-form]', box)), state = $('[data-watch-state]', box);
  const f = /** @type {any} */ (form.elements);
  /** @type {any} */ let page = null;

  async function load() {
    page = null;
    if (!S.me || !S.job) return paint();
    try { const r = await S.api.published(); page = (r.pages || []).find((/** @type {any} */ x) => x.job_id === S.job.id) || null; } catch { page = null; }
    if (page) { f.yt.value = page.youtube_url || ''; f.title.value = page.title || ''; f.offset.value = String(page.offset_s || 0); f.layout.value = page.layout || 'side'; }
    paint();
  }
  function paint() {
    const ok = !!S.me && !!S.job && !S.sampleChat;
    form.hidden = !ok;
    state.replaceChildren(!S.me && !S.demo ? 'A watch page needs an account (step 3 signs you in).' : !ok ? 'Write the chat for your own video first (step 3): the page plays that chat.'
      : page ? h('span', null, 'Live at ', h('a', { href: page.url, target: '_blank', rel: 'noopener' }, page.url), `, playing version ${page.generation}.`) : 'Not published yet.');
    $('[data-watch-go]', box).textContent = page ? 'Update the page' : 'Publish the page';
    $('[data-watch-down]', box).hidden = !page; $('[data-watch-copy]', box).hidden = !page;
  }
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const yt = f.yt.value.trim();
    if (!YT.test(yt)) { f.yt.setAttribute('aria-invalid', 'true'); state.textContent = 'Paste the link of the video on YouTube (youtube.com/watch?v=... or youtu.be/...).'; f.yt.focus(); return; }
    f.yt.removeAttribute('aria-invalid');
    const body = { youtube_url: yt, title: f.title.value.trim().slice(0, 100), offset_s: +f.offset.value || 0, layout: f.layout.value, overlay: drawnOverlay(), generation: S.gen };
    try {
      if (S.dirty) note('Your unsaved edits aren\'t on the page: save them in step 4 first if you want them.', { kind: 'warn' });
      page = page ? (await S.api.updatePublished(page.slug, body)).page : (await S.api.publish(S.job.id, body)).page;
      paint(); say(`The watch page is live at ${page.url}.`);
    } catch (x) { state.textContent = errText(x); }
  });
  $('[data-watch-down]', box).addEventListener('click', async () => {
    if (!page || !(await confirmIt('Take the watch page down?', `${page.url} stops working for everyone who has the link.`, 'Take it down'))) return;
    try { await S.api.unpublish(page.slug); page = null; paint(); say('Taken down.'); } catch (x) { state.textContent = errText(x); }
  });
  $('[data-watch-copy]', box).addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(page.url); say('Link copied.'); note('Link copied.'); } catch { state.textContent = page.url; }
  });
  let seen = '';
  const maybe = () => { const k = `${S.me?.user?.id}|${S.job?.id}`; if (k !== seen) { seen = k; load(); } else paint(); };
  on('job', maybe); on('me', maybe); on('chat', paint);
  paint();
}
