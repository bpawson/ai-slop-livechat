// @ts-check
// The bar's account link: "Account" (to /account/) for a signed-in visitor, else "Sign in". The session cookie can't
// be read from a script, so the server sets a readable mark beside it ("slop_in=1", server/app/auth.py
// SIGNED_IN_COOKIE) that comes and goes with the session: the bar is right from the first page after signing in,
// and no page asks the server just to draw it. When a face does ask (session.js), what it learns updates the mark.
// Tiny and import-free on purpose: the block's frame runs it on every page.
//
//   import { markBar, signedIn } from '../account/bar.js';   markBar();

const MARK = 'slop_in';

/** Has this browser a session, as far as the mark says? */
export const signedIn = () => document.cookie.split('; ').includes(`${MARK}=1`);

/** What a face learned from the server (it only sets the mark when the server's is missing, as on an old session). @param {boolean} on */
export function setMark(on) {
  if (on === signedIn()) return;
  document.cookie = on ? `${MARK}=1; path=/; SameSite=Lax` : `${MARK}=; path=/; Max-Age=0; SameSite=Lax`;
}

export function markBar() {
  const on = signedIn();
  for (const a of /** @type {NodeListOf<HTMLAnchorElement>} */ (document.querySelectorAll('a[data-account-link]'))) {
    a.textContent = on ? 'Account' : 'Sign in';
    a.href = on ? '/account/' : '/signin/';
    a.dataset.to = on ? 'account' : 'signin';
  }
}
