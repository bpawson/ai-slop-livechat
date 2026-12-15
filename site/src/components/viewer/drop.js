// @ts-check
// The drop page (/c/{handle}, or /c/?h= where there's no server route): a creator's link-in-bio where viewers leave a
// comment, no sign-up and no email. The newest open post is the first thing ("Up next"), the comment box shows the
// line in a real AI SLOP LIVECHAT panel as you type it, and approved comments already in chat are listed. Spam is
// kept out with a hidden field and a small proof of work (lib/pow.js); a challenge is spent by one send, so every
// failed send fetches a fresh one. Everything a viewer or creator typed only reaches the page as text.

import { browserApi, ApiError, solveChallenge } from '../../lib/api.js';
import { h, $, fill, why, ago, announce, scrollPanel } from '../account/ui.js';
import { avatar } from './avatar.js';
import { preview } from './preview.js';
import { decoded } from '../../lib/url.js';

const PLACEHOLDER = 'bet he misses the first shot';
const NAME_KEY = 'slop_drop_name';
/** "New video Friday: the amusement park run" -> "the amusement park run" (the question, not the announcement). @param {string} t */
const shortTitle = (t) => String(t || '').replace(/^[^:]{2,40}:\s+/, '').trim() || String(t || '');
/** An email address or a phone number. @param {string} v */
const personal = (v) => /\S+@\S+\.\S+|\+?\d[\d\s-]{8,}\d/.test(v);

/** The handle this page is for. */
function handleFromUrl() {
  const m = location.pathname.match(/\/c\/([^/?#]+)\/?$/);
  const fromPath = m && !/\.html?$/i.test(m[1]) ? decoded(m[1]) : '';
  return (fromPath || new URLSearchParams(location.search).get('h') || '').trim().toLowerCase();
}

/** @param {HTMLElement} el  the face */
export function mountDrop(el) {
  const { api, demo } = browserApi();
  const handle = handleFromUrl();
  const C = { postId: /** @type {number | null} */ (null), challenge: /** @type {any} */ (null), solving: /** @type {Promise<string> | null} */ (null), fetchedAt: 0,
    fetching: /** @type {Promise<any> | null} */ (null), asked: 0, profile: /** @type {any} */ (null), open: /** @type {any[]} */ ([]) };
  let gone = false, stopPreview = () => {};
  const form = /** @type {HTMLFormElement} */ ($(el, '[data-form]'));
  const nameIn = /** @type {HTMLInputElement} */ ($(el, '#c-name')), textIn = /** @type {HTMLTextAreaElement} */ ($(el, '#c-text'));
  const send = /** @type {HTMLButtonElement} */ ($(el, '[data-send]')), err = $(el, '[data-error]');
  const show = (/** @type {string} */ part) => { for (const p of ['loading', 'missing', 'page']) $(el, `[data-${p}]`).hidden = p !== part; };

  function missing() { show('missing'); document.title = 'Not found · AI Slop Livechat'; }
  const closed = () => { form.hidden = true; $(el, '[data-closed]').hidden = false; $(el, '[data-picker]').hidden = true; };

  // ---- the post picker and Up next
  function drawPicker() {
    const box = $(el, '[data-picks]');
    const had = box.contains(document.activeElement) ? [...box.children].indexOf(/** @type {Element} */ (document.activeElement)) : -1;
    fill(box, [{ id: null, title: 'General' }, ...C.open].map((o) => h('button', { type: 'button', class: 'pick', 'aria-pressed': String(C.postId === o.id), title: o.title,
      onclick: () => { C.postId = o.id; drawPicker(); } }, o.id ? shortTitle(o.title) : 'General')));
    if (had >= 0) /** @type {HTMLElement | undefined} */ (box.children[had])?.focus();
    const chosen = C.open.find((o) => o.id === C.postId);
    textIn.placeholder = chosen ? `Your prediction for “${shortTitle(chosen.title)}”` : PLACEHOLDER;
  }
  /** Picks that post and goes to the message box. @param {any} post */
  function replyTo(post) {
    C.postId = post.id; drawPicker();
    scrollPanel(form);
    textIn.focus({ preventScroll: true });
  }
  /** @param {any[]} posts */
  function drawPosts(posts) {
    C.open = posts.filter((p) => p.open !== false);
    const isClosed = C.profile.dropbox_open === false;
    if (C.open.length) {
      $(el, '[data-picker]').hidden = isClosed;
      drawPicker();
      const [post, ...more] = [...C.open].sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
      const n = post.approved_count || 0;
      fill($(el, '[data-upnext]'),
        h('p', { class: 'eyebrow' }, h('span', { class: 'chip' }, 'Up next'), ' Asking you'),
        h('h2', { id: 'un-h' }, post.title),
        post.body ? h('p', {}, post.body) : null,
        h('div', { class: 'row' }, h('p', { class: 'pilecount' }, n ? [h('b', {}, String(n)), n === 1 ? ' prediction in the pile ✅' : ' predictions in the pile ✅'] : 'No predictions yet. Be the first ✅'),
          isClosed ? null : h('button', { type: 'button', class: 'pick', 'aria-label': `Predict: reply to “${post.title}”`, onclick: () => replyTo(post) }, 'Predict')),
        more.length ? h('ul', { class: 'also', 'aria-label': 'Also asking' }, more.map((p) => h('li', {}, h('span', { class: 'small' }, 'Also asking '), h('b', {}, p.title),
          isClosed ? null : h('button', { type: 'button', class: 'pick', 'aria-label': `Reply to “${p.title}”`, onclick: () => replyTo(p) }, 'Reply')))) : null);
      $(el, '[data-upnext]').hidden = false;
      return;
    }
    // only closed posts: their words stay, as plain cards
    fill($(el, '[data-teasers]'), posts.map((p) => h('article', { class: 'card teaser', 'aria-labelledby': `post-${p.id}` },
      h('h2', { id: `post-${p.id}` }, p.title), p.body ? h('p', {}, p.body) : null,
      h('p', { class: 'small' }, `${ago(p.created_at)}${p.approved_count ? `, ${p.approved_count} in the pile` : ''}, closed`))));
  }
  /** "Already in chat": general comments plus each post's. @param {any[]} [comments] @param {any[]} [posts] */
  function drawWall(comments, posts) {
    const seen = new Set(), all = [];
    for (const c of [...(comments || []), ...(posts || []).flatMap((p) => p.comments || [])]) {
      const k = `${c.name}\u0000${c.text}\u0000${c.created_at}`;
      if (!seen.has(k)) { seen.add(k); all.push(c); }
    }
    if (!all.length) return;
    all.sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
    fill($(el, '[data-wall-list]'), all.slice(0, 30).map((c) => h('li', {}, h('b', {}, `${c.name} ✅`), ` ${c.text}`)));
    $(el, '[data-wall]').hidden = false;
  }

  // ---- the challenge: one per send
  function getChallenge() {
    C.challenge = null; C.solving = null;
    const mine = ++C.asked; // a newer request wins
    const p = C.fetching = (async () => {
      try {
        const ch = await api.challenge(handle);
        if (C.asked !== mine) return null;
        C.challenge = ch; C.fetchedAt = Date.now(); C.solving = solveChallenge(ch.token, ch.difficulty);
        return ch;
      } catch (e) {
        if (e instanceof ApiError && e.status === 403) closed();
        return null;
      } finally { if (C.asked === mine) C.fetching = null; }
    })();
    return p;
  }

  /** @param {HTMLInputElement | HTMLTextAreaElement} input @param {string} msg */
  const fieldErr = (input, msg) => {
    const e = $(el, `#${input.id}-err`);
    e.textContent = msg; e.hidden = !msg;
    if (msg) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
  };
  function wireForm() {
    try { nameIn.value = localStorage.getItem(NAME_KEY) || ''; } catch { /* storage blocked */ }
    const count = $(el, '[data-count]');
    textIn.addEventListener('input', () => { count.textContent = `${textIn.value.length}/180`; if (textIn.value.trim()) fieldErr(textIn, ''); });
    nameIn.addEventListener('input', () => { if (nameIn.value.trim()) fieldErr(nameIn, ''); });
    $(el, '[data-again]').addEventListener('click', () => {
      $(el, '[data-sent]').hidden = true; form.hidden = false; textIn.value = ''; count.textContent = '0/180';
      textIn.dispatchEvent(new Event('input')); textIn.focus();
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = nameIn.value.trim(), text = textIn.value.trim();
      fieldErr(nameIn, !name ? "Add a name for chat (anything, it doesn't have to be real)." : personal(name) ? 'That looks like an email or phone number. Pick a nickname instead.' : '');
      fieldErr(textIn, !text ? 'Write a message first.' : personal(text) ? "That looks like an email or phone number. Please don't share personal info here." : '');
      const bad = /** @type {HTMLElement | null} */ (form.querySelector('[aria-invalid="true"]'));
      if (bad) { bad.focus(); announce($(el, `#${bad.id}-err`).textContent || '', 'assertive'); return; }
      err.hidden = true;
      send.disabled = true; send.textContent = 'Sending...';
      try {
        if (C.fetching) await C.fetching;
        if (!C.challenge || Date.now() - C.fetchedAt > (C.challenge.expires_in || 600) * 1000 - 5000) await getChallenge();
        if (!C.challenge) throw new ApiError(503, 'Comments are unavailable right now. Try again in a bit.');
        const token = C.challenge.token, wait = (C.challenge.min_wait_ms || 0) - (Date.now() - C.fetchedAt);
        if (wait > 0) await new Promise((r) => setTimeout(r, wait + 50));
        const nonce = await C.solving;
        C.challenge = null; // spent from here on, whatever the answer
        await api.postComment(handle, { name, text, post_id: C.postId || undefined, challenge: token, nonce, website: /** @type {HTMLInputElement} */ ($(el, '#c-website')).value });
        try { localStorage.setItem(NAME_KEY, name); } catch { /* not remembered */ }
        form.hidden = true; $(el, '[data-sent]').hidden = false; $(el, '[data-again]').focus();
        getChallenge();
      } catch (ex) {
        let msg = ex instanceof ApiError ? ex.friendly : "Couldn't send. Check your connection and try again.";
        if (ex instanceof ApiError && ex.status === 429 && !/full/i.test(ex.message)) msg = "You're sending comments quickly. Take a breather and try again in a few minutes.";
        if (ex instanceof ApiError && ex.status === 400 && /slow/i.test(ex.message)) msg = 'Fast fingers. Wait a second and send again.';
        if (ex instanceof ApiError && ex.status === 403 && /drop box/i.test(ex.message)) { closed(); msg = ''; }
        getChallenge();
        err.textContent = msg; err.hidden = !msg;
      } finally { send.disabled = false; send.textContent = 'Send comment'; }
    });
  }

  (async () => {
    if (!handle) return missing();
    let page;
    try { page = await api.publicPage(handle); } catch (e) {
      if (gone) return;
      if (e instanceof ApiError && e.status === 404) return missing();
      show('loading');
      fill($(el, '[data-loading]'), h('div', { class: 'note bad', role: 'alert' }, `Couldn't load this page. ${why(e)} `, h('button', { type: 'button', class: 'pick', onclick: () => location.reload() }, 'Try again')));
      return;
    }
    if (gone) return;
    show('page');
    const p = C.profile = page.profile, who = p.display_name || p.handle;
    document.title = `Leave a comment for ${who} · AI Slop Livechat`; // the same as the server-written <title>
    $(el, '[data-avatar]').replaceWith(avatar(p, 'big'));
    $(el, '[data-name]').textContent = who;
    $(el, '[data-handle]').textContent = `@${p.handle}${demo ? ' (demo)' : ''}`;
    $(el, '[data-bio]').textContent = p.bio || '';
    $(el, '[data-closed-text]').textContent = `${who} has closed the drop page for now. Check back later.`;
    drawPosts(page.posts || []);
    drawWall(page.comments, page.posts);
    if (p.dropbox_open === false) closed();
    else {
      wireForm(); getChallenge();
      stopPreview = preview(/** @type {HTMLElement} */ ($(el, '[data-preview]')), { name: nameIn, text: textIn }, page.preview);
    }
  })();
  return () => { gone = true; stopPreview(); };
}
