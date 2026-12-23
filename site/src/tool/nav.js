// @ts-check
// Moving through the five steps: the steps bar ("you are here", "next", "done"), the one Back / Next bar under
// the step (pinned at the bottom on phones), and "Show me around", a walk over the same five steps (Back, Next,
// the arrow keys, Esc) that lights up the real control each step talks about. A first visit is offered it; the
// "Show me around" link beside Shortcuts always replays it, and ?tour=1 starts it. Moving is a plain swap with the
// heading focused.

import { S, emit, hasChat } from './store.js';
import { $, $$, say } from './ui.js';
import { saved } from './room.js';
import { STEP_NAMES as NAMES } from './words.js';
import { stepFromHash, stepHash, spotFromHash } from './route.js';
import { isSpot } from './spots.js';

/** What each step says, and the controls it lights up (the first one showing). */
const TOUR = [
  { text: "Your video. Our clip is already in. Pick your own, then say what it is: the chat knows what it's watching and sits clear of the game's HUD.", spot: ['.mk-src', '.mk-what'] },
  { text: "Who's watching. Pick a crowd and how many. The three dials under it change who they are; everything else is under More options.", spot: ['.mk-crowds', '.mk-aud'] },
  { text: 'Watch it write. Write the chat and watch the six steps happen. Then pick a look and a spot: the preview changes at once, for free.', spot: ['[data-start]', '.mk-ready', '.mk-looks'] },
  { text: 'Fix anything. Every line, in time with the video: edit it, move it, pin it, delete it, or add your own. Fixes are free.', spot: ['.mk-lines', '.mk-empty'] },
  { text: 'Get it out. One question: what do you want? Your video with the chat, just the chat on green, Shorts, a watch page or chat.json.', spot: ['.mk-outs'] },
];

/** @param {HTMLElement} root the Make face */
export function steps(root) {
  const sections = /** @type {HTMLElement[]} */ ($$('[data-step]', root));
  const pane = $('[data-pane]', root);
  const back = $('[data-back]', root), next = $('[data-next]', root);
  const tourBox = $('[data-tour-box]', root);
  let touring = false;

  /** Done means you've been past it with something to show for it. @param {number} n */
  const done = (n) => n < S.step && (n === 1 || hasChat());
  function paint() {
    $$('.mk-bar [data-go-step]', root).forEach((b) => {
      const n = +b.dataset.goStep, here = n === S.step;
      if (here) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
      const st = $('[data-st]', b);
      st.textContent = here ? 'you are here' : n === S.step + 1 ? 'next' : done(n) ? 'done' : '';
      b.dataset.state = here ? 'here' : done(n) ? 'done' : '';
    });
    back.hidden = S.step === 1;
    $('span', back).textContent = S.step > 1 ? `: ${NAMES[S.step - 2]}` : '';
    next.hidden = S.step === 5;
    $('span', next).textContent = S.step < 5 ? `: ${NAMES[S.step].toLowerCase()}` : '';
    if (touring) paintTour();
  }

  /** @param {number} n @param {{ focus?: boolean }} [o] */
  function go(n, { focus = true } = {}) {
    n = Math.max(1, Math.min(5, Math.round(n)));
    if (n === S.step) return;
    sections.forEach((s) => { s.hidden = +s.dataset.step !== n; });
    S.step = n; root.dataset.step = String(n);
    pane.scrollTop = 0;
    if (!location.hash.startsWith('#setup') && location.hash !== stepHash(n)) history.replaceState(history.state, '', stepHash(n)); // the address says where you are
    paint();
    emit('step', n);
    const head = $(`#mk-h${n}`, root);
    if (focus && head) head.focus({ preventScroll: true });
    say(`Step ${n} of 5: ${NAMES[n - 1]}.`);
  }

  function paintTour() {
    tourBox.hidden = !touring;
    if (!touring) return;
    $('[data-tour-n]', tourBox).textContent = `${S.step} of 5`;
    $('[data-tour-text]', tourBox).textContent = TOUR[S.step - 1].text;
    $('[data-tour-back]', tourBox).disabled = S.step === 1;
    $('[data-tour-next]', tourBox).textContent = S.step === 5 ? 'Done' : 'Next';
    spot();
  }
  /** Lights up the control this step of the walk is about, and brings it into view inside the step. */
  function spot() {
    $$('[data-tour-spot]', root).forEach((el) => { delete el.dataset.tourSpot; });
    if (!touring) return;
    const el = TOUR[S.step - 1].spot.map((q) => $(`#step-${S.step} ${q}`, root)).find((x) => x && !x.closest('[hidden]'));
    if (!el) return;
    el.dataset.tourSpot = '';
    const a = el.getBoundingClientRect(), b = pane.getBoundingClientRect();
    if (a.top < b.top || a.bottom > b.bottom) pane.scrollTop += a.top - b.top - 8;
  }
  function tour(on = true) {
    touring = on;
    saved.set('toured', true);
    if (on) { go(1, { focus: false }); paintTour(); $('[data-tour-next]', tourBox).focus(); say(`Show me around, 1 of 5. ${TOUR[0].text}`); }
    else { paintTour(); spot(); $(`#mk-h${S.step}`, root)?.focus({ preventScroll: true }); }
  }
  const tourNext = () => { if (S.step === 5) tour(false); else { go(S.step + 1, { focus: false }); say(TOUR[S.step - 1].text); } };
  const tourBack = () => { go(S.step - 1, { focus: false }); say(TOUR[S.step - 1].text); };

  root.addEventListener('click', (e) => {
    const t = /** @type {HTMLElement} */ (e.target);
    const g = t.closest('[data-go-step]');
    if (g) go(+(/** @type {HTMLElement} */ (g)).dataset.goStep);
    if (t.closest('[data-back]')) go(S.step - 1);
    if (t.closest('[data-next]')) go(S.step + 1);
    if (t.closest('[data-tour]')) tour(true);
    if (t.closest('[data-tour-next]')) tourNext();
    if (t.closest('[data-tour-back]')) tourBack();
    if (t.closest('[data-tour-end]')) tour(false);
  });
  tourBox.addEventListener('keydown', (/** @type {KeyboardEvent} */ e) => {
    const k = { ArrowRight: tourNext, ArrowLeft: tourBack, Escape: () => tour(false) }[e.key];
    if (k && !(e.key === 'ArrowLeft' && S.step === 1)) { e.preventDefault(); e.stopPropagation(); k(); $('[data-tour-next]', tourBox).focus(); }
  });
  // the step scrolls inside the face: a small tag says when there's more under the fold
  const below = $('[data-below]', root);
  const moreBelow = () => { below.hidden = pane.scrollHeight - pane.clientHeight - pane.scrollTop < 24; };
  pane.addEventListener('scroll', moreBelow, { passive: true });
  const ro = new ResizeObserver(moreBelow);
  sections.forEach((s) => ro.observe(s)); ro.observe(pane);
  // #step-2 (Home's five steps link here) opens that step; Back and Forward follow
  const fromHash = () => { const n = stepFromHash(location.hash), s = spotFromHash(location.hash); if (n) go(n); else if (s) showSpot(s); };

  /** Opens the step a control is on, opens any drawer it sits in, brings it into view and lights it up until the
   * next click or key. Unknown ids do nothing. @param {string} id one of SPOTS (src/tool/spots.js) */
  function showSpot(id) {
    if (!isSpot(id)) return false;
    const el = /** @type {HTMLElement | null} */ (root.querySelector(`[data-spot="${id}"]`));
    if (!el) return false;
    const step = /** @type {HTMLElement | null} */ (el.closest('[data-step]'));
    if (step) go(+(/** @type {string} */ (step.dataset.step)), { focus: false });
    for (let p = el.parentElement; p && p !== root; p = p.parentElement) if (p instanceof HTMLDetailsElement) p.open = true;
    if (el instanceof HTMLDetailsElement) el.open = true;
    $$('[data-lit]', root).forEach((x) => { delete x.dataset.lit; });
    el.dataset.lit = '';
    const off = () => { delete el.dataset.lit; removeEventListener('pointerdown', off, true); removeEventListener('keydown', off, true); };
    setTimeout(() => { addEventListener('pointerdown', off, true); addEventListener('keydown', off, true); }, 0);
    if (pane.contains(el)) { const a = el.getBoundingClientRect(), b = pane.getBoundingClientRect(); if (a.top < b.top || a.bottom > b.bottom) pane.scrollTop += a.top - b.top - 12; }
    const target = el.matches('button, input, select, textarea, summary, [tabindex]') ? el : el.querySelector('button:not([disabled]), input:not([disabled]), select, textarea, summary');
    /** @type {HTMLElement | null} */ (target)?.focus({ preventScroll: true });
    return true;
  }
  addEventListener('hashchange', fromHash);
  sections.forEach((s) => { s.hidden = +s.dataset.step !== S.step; }); // the face came round again: the same step
  root.dataset.step = String(S.step);
  paint();
  // a spot asked for in the address of a fresh load (/make/#spot-style) waits for the face to finish filling in (the
  // looks, the crowds, the boot), then for the layout, so it scrolls to where the control really ends up
  const spotAtLoad = spotFromHash(location.hash);
  /** @type {MutationObserver | null} */ let waiting = null;
  if (spotAtLoad && !root.hasAttribute('data-booted')) {
    const step = /** @type {HTMLElement | null} */ (root.querySelector(`[data-spot="${spotAtLoad}"]`)?.closest('[data-step]') || null);
    if (step) go(+(/** @type {string} */ (step.dataset.step)), { focus: false });
    waiting = new MutationObserver(() => {
      if (!root.hasAttribute('data-booted')) return;
      waiting?.disconnect(); waiting = null;
      requestAnimationFrame(() => requestAnimationFrame(() => showSpot(spotAtLoad)));
    });
    waiting.observe(root, { attributes: true, attributeFilter: ['data-booted'] });
  } else fromHash();
  return { go, paint, tour, showSpot, get touring() { return touring; }, stop: () => { removeEventListener('hashchange', fromHash); ro.disconnect(); waiting?.disconnect(); } };
}

/** @typedef {ReturnType<typeof steps>} Steps */
