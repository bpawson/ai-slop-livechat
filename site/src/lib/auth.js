// @ts-check
// Sign-in and the session: who is signed in, magic links, sign out, and the waitlist for when sign-ups are paused.

/** @typedef {import('./http.js').Request} Request */

/** @param {Request} req */
export const authRoutes = (req) => ({
  /** -> {user, plan, limits, balance, subscription, service} (401 when signed out) */
  me: () => req('GET', '/api/me'),
  /** Always 200: {signed_in, user?}, so a signed-out visitor never logs a 401 in the console. */
  session: () => req('GET', '/api/auth/session'),
  /** @param {string} email @param {string} [next] where the link lands after sign-in */
  magicLink: (email, next) => req('POST', '/api/auth/magic-link', { json: { email, next } }),
  logout: () => req('POST', '/api/auth/logout'),
  /** While new accounts are paused (magicLink answers 403 {code: "signups_closed"}): one email the day they open. -> {ok} @param {string} email */
  waitlist: (email) => req('POST', '/api/waitlist', { json: { email } }),
});

/** magicLink's answer for an address with no account while sign-ups are invite-only. @param {unknown} e */
export const isSignupsClosed = (e) => !!e && typeof e === 'object' && /** @type {any} */ (e).status === 403 && /** @type {any} */ (e).data?.code === 'signups_closed';
