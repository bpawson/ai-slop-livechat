// @ts-check
// The one way the site talks to the server. Pages import browserApi() (or build their own with
// createApi for tests). ?demo=1 swaps every route for the in-browser demo backend; ?demo=0 turns it off.
// The demo backend is loaded only when a page is in demo mode: nobody else downloads it.
// If a route changes on the server, it changes in the route module that owns it, nowhere else.

import { createHttp } from './http.js';
import { authRoutes } from './auth.js';
import { planRoutes } from './plans.js';
import { jobRoutes } from './jobs.js';
import { communityRoutes } from './community.js';
import { accountRoutes } from './account.js';
import { editRoutes } from './edits.js';
import { ownerRoutes } from './owner.js';
import { lookRoutes } from './looks.js';
import { isDemo } from './demo-flag.js';

export { ApiError } from './http.js';
export { toServerSettings } from './settings.js';
export { PUBLIC_PLANS } from './plans.js';
export { sampleTimes } from './jobs.js';
export { solveChallenge } from './pow.js';
export { isSignupsClosed } from './auth.js';
export { DEMO_STYLES, demoChatFile } from './demo/fixtures.js';
export { isDemo };

/**
 * Every real route, built on one request function.
 * @param {import('./http.js').HttpOptions} [http]
 */
export function createRealApi(http) {
  const req = createHttp(http);
  return { ...authRoutes(req), ...planRoutes(req), ...jobRoutes(req), ...communityRoutes(req), ...accountRoutes(req), ...editRoutes(req), ...ownerRoutes(req), ...lookRoutes(req) };
}

/** @typedef {ReturnType<typeof createRealApi>} RealApi */
/** @typedef {ReturnType<typeof import('./demo/index.js').createDemoApi>} DemoApi */

/**
 * The demo backend behind the same routes, fetched on first need (and straight away, so the first call rarely waits).
 * Every route is async, so a route called before it arrives just waits for it.
 * @param {import('./demo/context.js').DemoOptions} [options] @returns {DemoApi}
 */
function lazyDemoApi(options) {
  const api = import('./demo/index.js').then((m) => m.createDemoApi(options));
  const route = (/** @type {string} */ k) => (/** @type {any[]} */ ...a) => api.then((d) => /** @type {any} */ (d)[k](...a));
  // not a thenable: `await` on the client itself must not mistake it for a promise
  return /** @type {any} */ (new Proxy({}, { get: (_, k) => (typeof k === 'string' && k !== 'then' ? route(k) : undefined) }));
}

/**
 * @typedef {object} ApiOptions
 * @property {boolean} [demo]
 * @property {import('./http.js').HttpOptions} [http]
 * @property {import('./demo/context.js').DemoOptions} [demoOptions]
 */

/** @param {ApiOptions} [options] @returns {RealApi | DemoApi} */
export function createApi({ demo = false, http, demoOptions } = {}) {
  return demo ? lazyDemoApi(demoOptions) : createRealApi(http);
}

/** @param {'localStorage' | 'sessionStorage'} name */
const storage = (name) => { try { return globalThis[name]; } catch { return undefined; } };

/** @type {{ demo: boolean, api: RealApi | DemoApi } | null} */
let shared = null;

/**
 * The page's client, made on first use from the page URL (call it in the browser only).
 * @returns {{ demo: boolean, api: RealApi | DemoApi }}
 */
export function browserApi() {
  if (shared) return shared;
  const { search, origin } = globalThis.location;
  const session = storage('sessionStorage');
  const demo = isDemo(search, session);
  shared = { demo, api: createApi({ demo, demoOptions: { search, origin, session, local: storage('localStorage') } }) };
  return shared;
}
