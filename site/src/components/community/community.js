// @ts-check
// The Community face: five tabs (Comments, Integrations, Drop page, Posts, Videos) on one face, the open one in the
// URL's #hash (#comments #integrations #profile #posts #jobs) and the queue's filters in its query. The tabs are
// buttons, and the URL changes with replaceState, so moving between them never turns the block. Signed out, the
// sign-in form instead. Old #usage links and billing returns go to Account, where they live now.

import { browserApi } from '../../lib/api.js';
import { h, $, $$, announce, why } from '../account/ui.js';
import { getMe, markBar } from '../account/session.js';
import { signInGate } from '../account/signin.js';
import { queue } from './queue.js';
import { integrations } from './integrations.js';
import { dropPage } from './profile.js';
import { posts } from './posts.js';
import { videos } from './videos.js';

const SECTIONS = ['comments', 'integrations', 'profile', 'posts', 'jobs'];
const TITLES = /** @type {Record<string, string>} */ ({ comments: 'Comments', integrations: 'Integrations', profile: 'Drop page', posts: 'Posts', jobs: 'Videos' });
const KEYS = 'slop_dash_keys';

/**
 * @typedef {object} Shared  what the tabs share
 * @property {any} api
 * @property {boolean} demo
 * @property {HTMLElement} status  the face's status line
 * @property {any[]} posts
 * @property {any} integrations  GET /api/creator/integrations, once loaded
 * @property {string} dropUrl  the drop page's link, once known
 * @property {(p: URLSearchParams) => void} setUrl
 * @property {(n: number) => void} setPending
 * @property {() => boolean} keysOn
 * @property {() => void} openKeys
 * @property {(sec: string, label: string) => HTMLElement} goButton  a button that opens another tab
 * @property {(sec: string) => void} go
 * @property {(patch: object) => void} goQueue  opens Comments with these filters
 * @property {() => Promise<void>} loadPosts
 * @property {() => void} imported  comments came in (an import): the counts per source and the pending badge are fetched again
 */

/** Old links: #usage and billing returns belong to Account now. Returns true when it sent the visitor there. */
function forward() {
  const qs = new URLSearchParams(location.search), keep = new URLSearchParams();
  for (const k of ['checkout', 'session_id', 'portal']) { const v = qs.get(k); if (v) keep.set(k, v); }
  if (location.hash !== '#usage' && !keep.size) return false;
  location.replace(`/account/${keep.size ? `?${keep}` : ''}#${location.hash === '#usage' ? 'usage' : 'plan'}`);
  return true;
}

/** @param {HTMLElement} el  the face */
export function mountCommunity(el) {
  if (forward()) return () => {};
  const { api, demo } = browserApi();
  markBar();
  let gone = false, current = '';
  /** @type {(() => void)[]} */ const stops = [];
  const keysBox = /** @type {HTMLInputElement} */ ($(el, '[data-keys-on]'));
  try { keysBox.checked = localStorage.getItem(KEYS) !== 'false'; } catch { /* storage blocked: on */ }

  /** @type {Shared} */
  const S = {
    api, demo, status: $(el, '[data-status-line]'), posts: [], integrations: null, dropUrl: '',
    setUrl(p) { const s = p.toString(); history.replaceState(history.state, '', `${location.pathname}${s ? `?${s}` : ''}#${current || 'comments'}`); },
    setPending(n) { const b = $(el, '[data-pending]'); b.hidden = !n; b.textContent = n > 99 ? '99+' : String(n); },
    keysOn: () => keysBox.checked,
    openKeys() { const d = /** @type {HTMLDialogElement} */ ($(el, '[data-keys-dlg]')); d.showModal(); $(d, '[data-keys-close]').focus(); },
    goButton: (sec, label) => h('button', { type: 'button', class: 'pick', onclick: () => S.go(sec) }, label),
    go: (sec) => route(sec, true),
    goQueue(patch) { Q.show(patch); if (current === 'comments') Q.open(); else route('comments', true); },
    async loadPosts() { try { S.posts = (await api.posts()).posts || []; Q.postsChanged(); } catch { /* titles fall back */ } },
    imported() {
      api.integrations().then((/** @type {any} */ st) => { S.integrations = st; Q.sourcesChanged(); }, () => {});
      Q.refreshCounts();
    },
  };

  const panel = (/** @type {string} */ sec) => $(el, `#${sec}`);
  const Q = queue(panel('comments'), S);
  const tabs = /** @type {Record<string, { open: () => void, stop?: () => void, dirty?: () => boolean }>} */ ({
    comments: Q,
    integrations: integrations(panel('integrations'), S),
    profile: dropPage(panel('profile'), S),
    posts: posts(panel('posts'), S),
    jobs: videos(panel('jobs'), S),
  });
  for (const t of Object.values(tabs)) if (t.stop) stops.push(t.stop);

  /** @param {string} sec @param {boolean} focus */
  function route(sec, focus) {
    if (!SECTIONS.includes(sec)) sec = 'comments';
    const changed = sec !== current;
    current = sec;
    for (const s of SECTIONS) {
      panel(s).hidden = s !== sec;
      const t = $(el, `#tab-${s}`);
      t.setAttribute('aria-selected', String(s === sec)); t.tabIndex = s === sec ? 0 : -1;
    }
    history.replaceState(history.state, '', `${location.pathname}${location.search}#${sec}`);
    document.title = `${TITLES[sec]} · Community · AI Slop Livechat`;
    if (changed) tabs[sec].open();
    if (changed && focus) { const t = $(el, `#tab-${sec}`); t.focus(); }
    const scroller = el.querySelector('[data-panel]');
    if (changed && scroller) scroller.scrollTop = 0; // the panel's id is the #hash: the browser's own jump to it is undone
  }

  // tabs: click, and the arrow keys between them (the block leaves arrows in a tab list alone)
  const list = $(el, '[role="tablist"]');
  for (const t of $$(list, '[role="tab"]')) t.addEventListener('click', () => route(String(t.dataset.sec), true));
  list.addEventListener('keydown', (e) => {
    const i = SECTIONS.indexOf(current), j = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: SECTIONS.length - 1 }[e.key];
    if (j === undefined) return;
    e.preventDefault();
    route(SECTIONS[(j + SECTIONS.length) % SECTIONS.length], true);
  });
  const onHash = () => { const s = location.hash.slice(1); if (SECTIONS.includes(s) && s !== current) route(s, true); };
  addEventListener('hashchange', onHash);
  stops.push(() => removeEventListener('hashchange', onHash));

  // the shortcut list
  $(el, '[data-keys-open]').addEventListener('click', S.openKeys);
  $(el, '[data-keys-close]').addEventListener('click', () => /** @type {HTMLDialogElement} */ ($(el, '[data-keys-dlg]')).close());
  keysBox.addEventListener('change', () => {
    try { localStorage.setItem(KEYS, String(keysBox.checked)); } catch { /* not remembered */ }
    announce(keysBox.checked ? 'Single-key shortcuts on.' : 'Single-key shortcuts off.');
  });
  // never lose a typed post or drop page edit by leaving
  const leaving = (/** @type {BeforeUnloadEvent} */ e) => { if (Object.values(tabs).some((t) => t.dirty?.())) { e.preventDefault(); e.returnValue = ''; } };
  addEventListener('beforeunload', leaving);
  stops.push(() => removeEventListener('beforeunload', leaving));

  // offline or the server down: the same line as every other part that can't load, with Try again
  async function boot() {
    let me = null;
    const gateEl = $(el, '[data-gate]');
    $(el, '[data-loading]').hidden = false; gateEl.hidden = true; gateEl.replaceChildren();
    try { me = await getMe(); } catch (e) {
      if (gone) return;
      $(el, '[data-loading]').hidden = true;
      gateEl.append(h('div', { class: 'note bad', role: 'alert' }, `Couldn't load Community. ${why(e)} `, h('button', { type: 'button', class: 'pick', onclick: boot }, 'Try again')));
      gateEl.hidden = false;
      return;
    }
    if (gone) return;
    $(el, '[data-loading]').hidden = true;
    if (!me) {
      const f = signInGate({ next: '/community/' + location.search + location.hash, lede: "Sign in to run your real viewers: their comments, your drop page, your posts and your videos.",
        newHere: ['New here? The same form makes your free account, and ', h('a', { href: '/make/' }, 'Make'), ' sets up your drop page and where comments come from.'] });
      stops.push(f.stop);
      $(el, '[data-gate]').append(f.el);
      $(el, '[data-gate]').hidden = false;
      return;
    }
    $(el, '[data-body]').hidden = false;
    api.profile().then((/** @type {any} */ r) => { if (r.profile) S.dropUrl = new URL(r.profile.page_url || `/c/${r.profile.handle}`, location.origin).href; }, () => {});
    api.integrations().then((/** @type {any} */ st) => { S.integrations = st; Q.sourcesChanged(); }, () => {});
    await S.loadPosts();
    if (gone) return;
    route(location.hash.slice(1), false);
  }
  boot();

  return () => { gone = true; stops.forEach((s) => s()); };
}
