// @ts-check
// Who is signed in, for the faces that care (Sign in, Community, Account, the owner panel, Make). What they learn from
// the server keeps the bar's mark right (bar.js).

import { browserApi, ApiError } from '../../lib/api.js';
import { setMark, markBar } from './bar.js';

export { markBar };

/** The /api/me answer, or null when signed out. Asks /api/auth/session first (always 200, so no 401 in the console). */
export async function getMe() {
  const { api, demo } = browserApi();
  const s = await api.session();
  if (!s?.signed_in) { remember(false); return null; }
  try { const me = await api.me(); if (!demo) remember(true); return me; } catch (e) { // the demo's "signed in" isn't this browser's
    if (e instanceof ApiError && e.status === 401) { remember(false); return null; }
    throw e;
  }
}

/** @param {boolean} on */
export function remember(on) {
  setMark(on);
  markBar();
}

/** Signs out of this browser and lands on the sign-in face. */
export async function signOut() {
  try { await browserApi().api.logout(); } catch { /* the cookie may already be gone */ }
  remember(false);
  location.assign('/signin/?signed_out=1');
}

/** A same-site path to go to after signing in, from ?next= (the server checks it again). @param {string | null} raw @param {string} fallback */
export function safeNext(raw, fallback = '/make/') {
  return raw && /^\/(?![/\\])/.test(raw) && !/[\s\\]/.test(raw) && raw.length < 300 ? raw : fallback;
}

// Brand-new accounts start at Make (its first part is the old Easy setup) unless they were on their way somewhere specific (a checkout,
// a creator page, a job). The server applies the same rule to the emailed link (auth._GENERIC_PAGES).
const GENERIC = new Set(['', 'app.html', 'login.html', 'start', 'make', 'signin']);
/** @param {string} next @param {{ new_account?: boolean }} [session] */
export function landingAfterSignIn(next, session) {
  const plain = !/[?#]/.test(next);
  const key = next.replace(/^\//, '').replace(/(^|\/)index\.html$/, '$1').replace(/\/$/, '');
  return session?.new_account && plain && GENERIC.has(key) ? '/make/' : next;
}
