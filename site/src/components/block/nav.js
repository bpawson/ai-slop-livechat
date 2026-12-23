// @ts-check
// Getting round the site. Every page is a real URL with its own face; a direct load just shows it. A menu click,
// a swipe, an arrow key or scrolling on past the end (gestures.js) fetches the next page, takes its face (plus any styles and scripts it needs), puts it on
// the side turning in, grinds round, then pushes the URL. Back and forward turn too. Anything that isn't a face
// (a file, the API, a page without a face) is an ordinary link.

import { createBlock } from './block.js';
import { upgrade } from './block3d.js';
import { mount, unmount } from './faces.js';
import { palette } from './palette.js';
import { chrome } from './chrome.js';
import { hold } from './zoom.js';
import { gestures } from './gestures.js';
import { soundSwitch } from './sound.js';
import { motion, setMotion, onMotion } from './still.js';
import { hashId, own } from '../../lib/url.js';

/** Round the four sides, in menu order; whatever else there is (legal, the missing page, sign in and the account
 *  faces) sits past the end. */
const RING = ['home', 'make', 'crowds', 'plugins', 'pricing'];
const rank = (/** @type {string} */ f) => (RING.includes(f) ? RING.indexOf(f) : RING.length);
/** What the visitor does that means "leave the scroll where I put it". */
const LETGO = ['wheel', 'touchstart', 'keydown', 'pointerdown'];
const NOT_FACES = /^\/(api|c|w|media|demo|memefx|_astro|fonts|icons|dev)\//;
/** v1's Home anchors, so old links land on the face that has that part now. */
const OLD_ANCHORS = /** @type {Record<string, string>} */ ({
  crowd: '/crowds/', crowds: '/crowds/', styles: '/crowds/', generate: '/crowds/', who: '/crowds/',
  look: '/make/', 'crowds-looks': '/make/', tune: '/make/',
  export: '/plugins/', exports: '/plugins/', get: '/plugins/', real: '/plugins/#drop', 'real-viewers': '/plugins/#drop', community: '/plugins/#drop',
  greenscreen: '/help/#greenscreen-editors', 'green-screen': '/help/#greenscreen-editors',
  posting: '/help/#ai-disclosure', label: '/help/#ai-disclosure', 'faq-label': '/help/#ai-disclosure', 'faq-fake': '/help/#ai-disclosure',
  minutes: '/pricing/', cost: '/pricing/', pricing: '/pricing/', plans: '/pricing/',
  faq: '/help/', privacy: '/help/#privacy', video: '/help/#privacy', timing: '/help/#why-late', videos: '/help/#what-videos',
});
/** v1's anchors on the other pages (the server sends /pricing.html to /pricing/ and the browser keeps the #), so an
 *  old link lands on the part that says it now. */
const OLD_HASHES = /** @type {Record<string, Record<string, string>>} */ ({
  '/pricing/': { 'fine-print': 'how-minutes', minutes: 'how-minutes', topup: 'how-minutes', plans: 'compare', 'compare-details': 'compare' },
});
/** The same URL with an old anchor swapped for its new one. @param {URL} u */
const newHash = (u) => { const old = own(OLD_HASHES, u.pathname), to = old && own(old, hashId(u.hash)); if (to) u.hash = to; return u; };

/** @typedef {{ url: string, face: HTMLElement, title: string, description: string, styles: Element[], scripts: string[], chunks: string[] }} Page */

/** @param {HTMLElement} from @param {HTMLElement} to @returns {import('./motion.js').Kind} */
function kindFor(from, to) {
  const a = from.dataset.face || '', b = to.dataset.face || '';
  if (to.dataset.side === 'bottom') return 'up';
  if (from.dataset.side === 'bottom') return 'down';
  return rank(b) >= rank(a) ? 'left' : 'right';
}

/** A same-site link to a page that might have a face. @param {HTMLAnchorElement} a */
function faceUrl(a) {
  if (a.target || a.hasAttribute('download') || a.dataset.reload !== undefined) return null;
  const u = new URL(a.href, location.href);
  if (u.origin !== location.origin || NOT_FACES.test(u.pathname) || /\.(?!html$)\w+$/.test(u.pathname)) return null;
  return u;
}

/** The bar's Motion switch: full turns, or short gentle ones. @param {HTMLButtonElement | null} btn */
function motionSwitch(btn) {
  if (!btn) return;
  const state = btn.querySelector('[data-motion-state]');
  const show = () => { const full = motion() === 'full'; if (state) state.textContent = full ? ': full' : ': less'; btn.setAttribute('aria-pressed', String(full)); };
  btn.addEventListener('click', () => setMotion(motion() === 'full' ? 'less' : 'full'));
  onMotion(show);
  show();
}

export function start() {
  const stage = /** @type {HTMLElement} */ (document.querySelector('[data-stage]'));
  if (!stage) return;
  const block = createBlock(stage);
  upgrade(stage, block);
  /** @type {Map<string, Promise<Page | null | 'offline'>>} */
  const cache = new Map();
  let queued = /** @type {{ url: URL, push: boolean } | null} */ (null);
  // each go() takes a number; one that a newer go() overtook while its page was still on the way gives up, so the
  // last click (or Back) is where you end up, and two clicks never bring two faces round
  let latest = 0;
  const net = /** @type {HTMLElement | null} */ (document.querySelector('[data-net-note]'));
  /** @param {boolean} on */
  const offline = (on) => { if (net) net.hidden = !on; };
  // the path whose face is in front (location moves first on Back). Same path, other hash or query: the same face,
  // which handles its own hash (Make's #step-2 and #spot-x, Help's answers); no second copy of it turns in
  let shown = location.pathname;

  /** The page at u: its face and what it needs; null when it has no face (a file, a page of its own), 'offline' when
   *  it couldn't be fetched (that one isn't kept, so the next try asks again). @param {URL} u @returns {Promise<Page | null | 'offline'>} */
  function fetchPage(u) {
    const key = u.pathname + u.search;
    if (!cache.has(key)) {
      const got = fetch(key, { headers: { accept: 'text/html' } }).then(async (res) => {
        if (!/text\/html/.test(res.headers.get('content-type') || '')) return null;
        const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
        const face = /** @type {HTMLElement | null} */ (doc.querySelector('[data-face]'));
        if (!face) return null;
        return { url: key, face, title: doc.title, description: doc.querySelector('meta[name="description"]')?.getAttribute('content') || '',
          styles: [...doc.head.querySelectorAll('link[rel="stylesheet"], style')],
          scripts: [...doc.querySelectorAll('script[type="module"][src]')].map((s) => /** @type {HTMLScriptElement} */ (s).src),
          chunks: [...doc.head.querySelectorAll('link[rel="modulepreload"]')].map((l) => /** @type {HTMLLinkElement} */ (l).href) };
      }).catch(() => { if (cache.get(key) === got) cache.delete(key); return /** @type {const} */ ('offline'); });
      cache.set(key, got);
      if (cache.size > 24) cache.delete(/** @type {string} */ (cache.keys().next().value));
    }
    return /** @type {Promise<Page | null | 'offline'>} */ (cache.get(key));
  }

  /** The styles the next face needs that this document doesn't have yet. @param {Page} p */
  function addStyles(p) {
    const have = new Set([...document.querySelectorAll('link[rel="stylesheet"]')].map((l) => /** @type {HTMLLinkElement} */ (l).href));
    const css = new Set([...document.querySelectorAll('head style')].map((s) => s.textContent));
    const waits = [];
    for (const s of p.styles) {
      if (s instanceof HTMLLinkElement ? have.has(s.href) : css.has(s.textContent)) continue;
      const el = /** @type {HTMLElement} */ (document.importNode(s, true));
      if (el instanceof HTMLLinkElement) waits.push(new Promise((r) => { el.onload = el.onerror = r; }));
      document.head.append(el);
    }
    return Promise.all(waits);
  }

  /** Where the face's panel was scrolled to, kept in the history entry so Back puts you where you were. */
  const panel = () => /** @type {HTMLElement | null} */ (block.front().querySelector('[data-panel]'));
  const keepScroll = () => history.replaceState({ ...(history.state || {}), scroll: panel()?.scrollTop || 0 }, '');

  /** @param {URL} u @param {{ push?: boolean, kind?: import('./motion.js').Kind, atEnd?: boolean, zoom?: HTMLElement | null }} [o]
   *  atEnd: a scroll turn; going back up, the face comes round scrolled to its bottom.
   *  zoom: a picture on this face that holds still over the turn and lands on the next face's [data-zoom-to] */
  async function go(u, { push = true, kind, atEnd = false, zoom = null } = {}) {
    if (block.turning()) { queued = { url: u, push }; return; }
    const mine = ++latest;
    if (u.pathname === shown) return;
    newHash(u);
    const p = await fetchPage(u);
    if (mine !== latest || block.turning()) return;
    if (p === 'offline') { offline(true); return; }   // no connection: this face stays, and the note says so
    offline(false);
    if (!p) { location.assign(u.href); return; }
    if (push) keepScroll();
    const to = /** @type {HTMLElement} */ (document.importNode(p.face, true));
    to.removeAttribute('id');
    // what the face's scripts import comes at once too (astro.config.mjs lists it), not one layer at a time
    const have = new Set([...document.querySelectorAll('link[rel="modulepreload"]')].map((l) => /** @type {HTMLLinkElement} */ (l).href));
    for (const href of p.chunks) if (!have.has(href)) document.head.append(Object.assign(document.createElement('link'), { rel: 'modulepreload', href }));
    const ready = Promise.all(p.scripts.map((s) => import(/* @vite-ignore */ s).catch((e) => console.error(e))));
    await addStyles(p);
    const from = block.front();
    from.after(to);
    markMenu(to);
    const k = kind || kindFor(from, to);
    const sc = /** @type {HTMLElement | null} */ (to.querySelector('[data-panel]'));
    if (sc) sc.scrollTop = !push ? history.state?.scroll || 0 : atEnd && (k === 'right' || k === 'down') ? sc.scrollHeight : 0;
    const held = zoom ? hold(zoom) : null;
    const old = await block.turn(to, k);
    unmount(old); old.remove();
    to.id = 'face';
    shown = u.pathname;
    if (push) history.pushState({ scroll: 0 }, '', u.pathname + u.search + u.hash);
    document.title = p.title;
    document.querySelector('meta[name="description"]')?.setAttribute('content', p.description);
    await ready;
    mount(to);
    // a scroll turn back up lands at the bottom, and stays there while the face settles (its lists fill in, fonts
    // arrive; slower on a slow phone), until the visitor moves it or it has been still for a moment
    if (sc && push && atEnd && (k === 'right' || k === 'down')) stayAtBottom(sc);
    if (u.hash) document.getElementById(hashId(u.hash))?.scrollIntoView({ block: 'start' });
    // focus goes to the new face's heading, unless the face already put it somewhere (an answer it opened)
    const h = /** @type {HTMLElement | null} */ (to.querySelector('h1'));
    if (h && !to.contains(document.activeElement)) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
    held?.land(to.querySelector('[data-zoom-to]'));
    if (queued) { const q = queued; queued = null; go(q.url, { push: q.push }); }
  }

  /** Keeps a panel scrolled to its bottom while what's in it grows, for up to 2 s, or until the visitor scrolls,
   *  touches or presses a key. @param {HTMLElement} sc */
  function stayAtBottom(sc) {
    const pin = () => { sc.scrollTop = sc.scrollHeight; };
    const ro = new ResizeObserver(pin);
    for (const el of sc.children) ro.observe(el);
    const done = () => { ro.disconnect(); clearTimeout(t); for (const ev of LETGO) removeEventListener(ev, done, true); };
    const t = setTimeout(done, 2000);
    for (const ev of LETGO) addEventListener(ev, done, { capture: true, passive: true });
    pin();
  }

  /** @param {HTMLElement} face */
  function markMenu(face) {
    for (const a of document.querySelectorAll('.bar [data-to]')) {
      if (/** @type {HTMLElement} */ (a).dataset.to === face.dataset.face) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
  }

  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = /** @type {HTMLAnchorElement | null} */ (/** @type {Element} */ (e.target).closest('a[href]'));
    const u = a && faceUrl(a);
    if (!u) return;
    if (u.pathname === shown) { latest++; return; }     // a #link on this face scrolls its panel, as usual (and a face still on its way stays away)
    e.preventDefault();
    go(u, { zoom: a.dataset.zoom ? block.front().querySelector(a.dataset.zoom) : null });
  });
  // fetch the next face while the pointer is still on its way to the click
  const warm = (/** @type {Event} */ e) => {
    const a = /** @type {HTMLAnchorElement | null} */ (e.target instanceof Element ? e.target.closest('a[href]') : null);
    const u = a && faceUrl(a);
    if (u && u.pathname !== shown) fetchPage(u);
  };
  // back online: the note goes, and a Back pressed while offline (the address moved, the face couldn't) catches up
  addEventListener('online', () => { offline(false); if (location.pathname !== shown) go(new URL(location.href), { push: false }); });
  document.addEventListener('pointerover', warm, { passive: true });
  document.addEventListener('focusin', warm);
  document.addEventListener('touchstart', warm, { passive: true });

  // a search form (Help's, the missing page's) turns to its results like a link
  document.addEventListener('submit', (e) => {
    const f = /** @type {HTMLFormElement} */ (e.target);
    if (e.defaultPrevented || f.method !== 'get') return;
    const u = new URL(f.action, location.href);
    if (u.origin !== location.origin || NOT_FACES.test(u.pathname)) return;
    u.search = new URLSearchParams(/** @type {any} */ (new FormData(f))).toString();
    e.preventDefault();
    go(u);
  });

  addEventListener('popstate', () => go(new URL(location.href), { push: false }));
  history.replaceState({ scroll: 0, ...(history.state || {}) }, '');
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';

  // next and previous round the four sides; from the bottom (or past the end) it comes back to the start
  /** @param {number} step */
  function nudge(step) {
    const face = block.front(), name = face.dataset.face || '';
    if (!RING.includes(name)) { go(new URL('/', location.href), { kind: face.dataset.side === 'bottom' ? 'down' : 'right' }); return; }
    const next = RING[(RING.indexOf(name) + step + RING.length) % RING.length];
    const a = /** @type {HTMLAnchorElement | null} */ (document.querySelector(`[data-menu] a[data-to="${next}"]`));
    if (a) go(new URL(a.href), { kind: step > 0 ? 'left' : 'right' });
  }
  // Ctrl+K (or Cmd+K) anywhere: the palette, to go to any face or Help answer
  const { demo } = chrome();
  const pal = palette(block.front, { demo });
  addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() !== 'k' || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
    e.preventDefault();
    pal.open();
  });
  document.querySelector('[data-palette-open]')?.addEventListener('click', () => pal.open());
  gestures({ stage, front: block.front, turning: block.turning, nudge, toward: (href) => go(new URL(href, location.href), { atEnd: true }) });
  soundSwitch(document.querySelector('.bar [data-sound]'));
  motionSwitch(document.querySelector('.bar [data-motion]'));

  const old = location.pathname === '/' && own(OLD_ANCHORS, hashId(location.hash));
  if (old) { location.replace(old); return; }
  const here = newHash(new URL(location.href)), moved = here.hash !== location.hash;
  if (moved) history.replaceState(history.state, '', here.pathname + here.search + here.hash);
  mount(block.front());
  if (moved) document.getElementById(hashId(here.hash))?.scrollIntoView({ block: 'start' });
}
