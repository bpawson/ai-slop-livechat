// @ts-check
// The small things the frame shows on every face: the account menu with the minutes left (for a visitor this
// browser has seen signed in), the demo note with its Exit, and the bar's tooltips.
//
// Who is signed in is the accounts lane's: components/account/bar.js reads the server's mark, session.js asks the
// server (only loaded when the menu opens).

import { isDemo } from '../../lib/demo-flag.js';
import { signedIn } from '../account/bar.js';

const loadSession = () => import('../account/session.js');

/** The minutes meter: a button by the account link that opens a small menu, and only asks the server when opened. */
function accountMenu() {
  const btn = /** @type {HTMLButtonElement | null} */ (document.querySelector('[data-account-menu]'));
  const menu = /** @type {HTMLElement | null} */ (document.querySelector('[data-account-pop]'));
  if (!btn || !menu || !signedIn()) return;
  btn.hidden = false;
  const minutes = /** @type {HTMLElement} */ (menu.querySelector('[data-minutes]'));
  const close = () => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
  async function open() {
    menu.hidden = false; btn.setAttribute('aria-expanded', 'true');
    menu.querySelector('a')?.focus();
    minutes.textContent = 'Minutes left: ...';
    try {
      const me = await (await loadSession()).getMe();
      const m = me?.balance?.total_minutes;
      minutes.textContent = m == null ? 'Minutes left: not signed in' : `Minutes left: ${Math.floor(m)}`;
      const meter = btn.querySelector('[data-meter]');
      if (m != null && meter) meter.textContent = `${Math.floor(m)} min`;
    } catch { minutes.textContent = "Minutes left: couldn't ask just now"; }
  }
  btn.addEventListener('click', () => (menu.hidden ? open() : close()));
  menu.querySelector('[data-sign-out]')?.addEventListener('click', async () => (await loadSession()).signOut());
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { close(); btn.focus(); } });
  addEventListener('pointerdown', (e) => { if (!menu.hidden && !menu.contains(/** @type {Node} */ (e.target)) && !btn.contains(/** @type {Node} */ (e.target))) close(); });
  menu.addEventListener('click', (e) => { if (/** @type {Element} */ (e.target).closest('a')) close(); });
}

/** With ?demo=1 (kept for the tab), a plain note says so, with the way out. */
function demoNote() {
  let session;
  try { session = sessionStorage; } catch { /* blocked: the URL alone decides */ }
  const note = /** @type {HTMLElement | null} */ (document.querySelector('[data-demo-note]'));
  if (!note || !isDemo(location.search, session)) return false;
  note.hidden = false;
  const exit = /** @type {HTMLAnchorElement} */ (note.querySelector('a'));
  exit.href = `${location.pathname}?demo=0`;
  return true;
}

/** data-tip: a short hint on hover or keyboard focus; Escape hides it. Never the only place the words live. */
function tips() {
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const t = document.activeElement?.closest('[data-tip]') || document.querySelector('[data-tip]:hover');
    if (t) { t.setAttribute('data-tip-off', ''); t.addEventListener('pointerleave', () => t.removeAttribute('data-tip-off'), { once: true }); t.addEventListener('blur', () => t.removeAttribute('data-tip-off'), { once: true }); }
  });
}

/** Narrow screens: Menu opens the sheet under the bar (the faces and the switches). A disclosure: focus goes into it,
 *  Escape or a tap outside closes it and gives focus back to Menu, and going somewhere (a face, Search) closes it.
 *  On wide screens the sheet is part of the bar and Menu is hidden, so none of this is ever reached there. */
function sheet() {
  const btn = /** @type {HTMLButtonElement | null} */ (document.querySelector('[data-sheet-open]'));
  const box = /** @type {HTMLElement | null} */ (document.querySelector('[data-sheet]'));
  if (!btn || !box) return;
  const isOpen = () => box.classList.contains('open');
  const set = (/** @type {boolean} */ on) => { box.classList.toggle('open', on); btn.setAttribute('aria-expanded', String(on)); };
  const close = (refocus = false) => { if (!isOpen()) return; set(false); if (refocus) btn.focus(); };
  btn.addEventListener('click', () => {
    if (isOpen()) return close();
    set(true);
    /** @type {HTMLElement | null} */ (box.querySelector('[aria-current="page"]') || box.querySelector('a, button:not([hidden])'))?.focus();
  });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') close(true); });
  addEventListener('pointerdown', (e) => { const t = /** @type {Node} */ (e.target); if (isOpen() && !box.contains(t) && !btn.contains(t)) close(); });
  // tabbing on out of it (to Try it free, the page) folds it away too
  box.addEventListener('focusout', (e) => { const t = /** @type {Node | null} */ (e.relatedTarget); if (t && !box.contains(t) && t !== btn) close(); });
  // a link or Search closes it; the switches (Sound, Motion) leave it open, so the visitor sees them change
  box.addEventListener('click', (e) => { if (/** @type {Element} */ (e.target).closest('a, [data-palette-open]')) close(); });
}

/** @returns {{ demo: boolean }} */
export function chrome() {
  sheet();
  accountMenu();
  tips();
  return { demo: demoNote() };
}
