// @ts-check
// The Plugins picker: one app pressed, its how showing (and for an app with several routes, the route pressed), the
// rest hidden. The address says which (/plugins/#obs, /plugins/#discord), so a link from anywhere opens the right
// how, and a link on this face to #<row> opens it in place. The shown film plays muted on a loop unless motion is
// less or Save-Data is on; every other film is paused. Arrow keys move along a row of buttons.
import { onFace } from '../block/faces.js';
import { holdStill, reduced } from '../block/still.js';
import { hashId } from '../../lib/url.js';

/** @typedef {{ id: string, rows: string[], film?: string }} App */

onFace('plugins', (face) => {
  const root = /** @type {HTMLElement | null} */ (face.querySelector('[data-picker]'));
  if (!root) return;
  /** @type {App[]} */
  const APPS = JSON.parse(root.dataset.apps || '[]');
  const all = (/** @type {string} */ s) => /** @type {HTMLElement[]} */ ([...root.querySelectorAll(s)]);
  const hows = all('[data-how]'), leads = all('[data-lead]'), appButtons = all('[data-app]');
  const isRow = (/** @type {string} */ id) => hows.some((h) => h.dataset.how === id);
  const press = (/** @type {HTMLElement[]} */ bs, /** @type {(b: HTMLElement) => boolean} */ on) => bs.forEach((b) => b.setAttribute('aria-pressed', String(on(b))));

  /** @param {HTMLButtonElement} b @param {HTMLVideoElement} v */
  const label = (b, v) => {
    const what = b.getAttribute('aria-label')?.replace(/^(Pause|Play) the /, '') || '';
    b.textContent = v.paused ? 'play' : 'pause';
    b.setAttribute('aria-label', `${v.paused ? 'Play' : 'Pause'} the ${what}`);
  };
  const films = all('.film').map((f) => ({ f, v: /** @type {HTMLVideoElement} */ (f.querySelector('video')), b: /** @type {HTMLButtonElement} */ (f.querySelector('[data-film]')) }));
  for (const { v, b } of films) {
    const show = () => label(b, v);
    v.addEventListener('play', show); v.addEventListener('pause', show);
    b.addEventListener('click', () => { if (v.paused) v.play().catch(() => {}); else v.pause(); });
  }
  const shownFilms = () => films.filter(({ f }) => !f.hidden && !f.closest('[data-how]')?.hasAttribute('hidden'));

  /** @type {App} */ let app = APPS[0];
  let route = app.rows[0];

  /** @param {string} appId @param {string} [rowId] */
  function show(appId, rowId) {
    app = APPS.find((a) => a.id === appId) || APPS[0];
    route = rowId && app.rows.includes(rowId) ? rowId : app.rows[0];
    press(appButtons, (b) => b.dataset.app === app.id);
    for (const l of leads) {
      l.hidden = l.dataset.lead !== app.id;
      press(/** @type {HTMLElement[]} */ ([...l.querySelectorAll('[data-route]')]), (b) => b.dataset.route === route);
    }
    for (const h of hows) {
      h.hidden = h.dataset.how !== route;
      if (h.hidden) continue;
      // a row with several films (the green screen: OBS, an editor) shows this app's
      for (const el of /** @type {HTMLElement[]} */ ([...h.querySelectorAll('[data-film-id]')])) el.hidden = !!app.film && el.dataset.filmId !== app.film;
      h.classList.toggle('filmed', !!h.querySelector('.film:not([hidden])'));
    }
    const on = shownFilms();
    for (const { v, b } of films) {
      if (on.some((x) => x.v === v)) { v.preload = 'metadata'; if (!holdStill()) v.play().catch(() => {}); } else v.pause();
      label(b, v);
    }
  }
  /** the address for what's showing: the app's own name, unless that's not where its route is (/plugins/#youtube is YouTube comments) */
  const here = () => (route === app.rows[0] && !isRow(app.id) ? app.id : route);
  const write = () => history.replaceState(history.state, '', `#${here()}`);
  /** @param {string} h */
  function open(h) {
    if (isRow(h)) show((APPS.find((a) => a.rows.includes(h)) || APPS[0]).id, h);
    else if (APPS.some((a) => a.id === h)) show(h);
    else return false;
    return true;
  }
  /** scroll the picker into view; after a link on this face, the how's heading takes the focus too @param {boolean} [focus] */
  const bring = (focus = false) => {
    root.scrollIntoView({ block: 'start', behavior: reduced() ? 'auto' : 'smooth' });
    const h = /** @type {HTMLElement | null} */ (root.querySelector('[data-how]:not([hidden]) h3'));
    if (h && focus) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
  };

  const onClick = (/** @type {MouseEvent} */ e) => {
    const t = /** @type {Element} */ (e.target);
    const a = /** @type {HTMLElement | null} */ (t.closest('[data-app]')), r = /** @type {HTMLElement | null} */ (t.closest('[data-route]'));
    if (a) { show(a.dataset.app || ''); write(); return; }
    if (r) { show(app.id, r.dataset.route); write(); return; }
    // a link on this face to one of the hows (the list under the picker) opens it here
    const link = /** @type {HTMLAnchorElement | null} */ (t.closest('a[href^="#"]'));
    const id = link ? hashId(link.hash) : '';
    if (link && open(id)) { e.preventDefault(); history.replaceState(history.state, '', `#${id}`); bring(true); }
  };
  /** Left / Right (and Up / Down) along a row of buttons, Home and End to its ends; Enter or Space picks. */
  const onKey = (/** @type {KeyboardEvent} */ e) => {
    const b = /** @type {HTMLElement} */ (e.target);
    const row = b.closest('[data-keys]');
    if (!row || !b.matches('button')) return;
    const bs = /** @type {HTMLElement[]} */ ([...row.querySelectorAll(':scope > button')]), i = bs.indexOf(b);
    const to = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: bs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    bs[(to + bs.length) % bs.length].focus();
  };
  const onHash = () => { if (open(hashId(location.hash))) bring(true); };

  face.addEventListener('click', onClick);
  root.addEventListener('keydown', onKey);
  addEventListener('hashchange', onHash);
  if (!open(hashId(location.hash))) show(app.id);
  else requestAnimationFrame(() => bring());
  return () => { removeEventListener('hashchange', onHash); films.forEach(({ v }) => v.pause()); };
});
