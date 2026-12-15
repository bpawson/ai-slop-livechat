// @ts-check
// What every demo route module shares: the stored state, the demo plan, a clock, a fake network delay,
// the fixture loaders and the page origin. Built once by createDemoApi.

import { DEMO_PLANS } from '../plans.js';
import { ApiError } from '../http.js';
import { createStore, demoIntegrations } from './store.js';
import { createFixtures } from './fixtures.js';

/**
 * @typedef {object} DemoOptions
 * @property {Storage} [local]      persistent storage for the demo state (default localStorage)
 * @property {Storage} [session]    per-tab storage for the picked plan (default sessionStorage)
 * @property {string} [search]      the page's query string (?plan=free|creator|pro picks the plan)
 * @property {string} [origin]      the page origin, for links the demo hands back
 * @property {typeof fetch} [fetch]
 * @property {string} [fixtureBase] where the demo fixtures are served (default /demo/)
 * @property {string} [clipUrl]
 * @property {(ms: number) => Promise<void>} [sleep]  the fake network delay (tests pass a no-op)
 * @property {() => number} [now]   unix seconds
 */

export const SOURCES = Object.freeze(['dropbox', 'discord', 'youtube', 'paste', 'webhook']);

/** @param {DemoOptions} o */
export function createContext(o) {
  const now = o.now || (() => Math.floor(Date.now() / 1000));
  const store = createStore(o.local, now);
  const search = new URLSearchParams(o.search || '');
  /** @returns {'payg' | 'free' | 'creator' | 'pro'} */
  const plan = () => {
    let p = search.get('plan');
    try { if (p) o.session?.setItem('slop_demo_plan', p); p = /** @type {Storage} */ (o.session).getItem('slop_demo_plan'); } catch { /* storage blocked */ }
    return p && p in DEMO_PLANS ? /** @type {'payg' | 'free' | 'creator' | 'pro'} */ (p) : 'payg'; // a pack holder, as Pricing offers
  };
  /** Which comment sources this plan may use. */
  const allowed = () => Object.fromEntries(SOURCES.map((k) => [k, plan() !== 'free' || k === 'dropbox' || k === 'paste']));
  return {
    store, plan, now, allowed,
    origin: o.origin || '',
    sleep: o.sleep || ((/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms))),
    fixtures: createFixtures({ fetch: o.fetch, base: o.fixtureBase, clipUrl: o.clipUrl }),
    /** Throws the server's 403 for a source this plan can't use. @param {string} k */
    gate: (k) => { if (!allowed()[k]) throw new ApiError(403, `The ${k} integration needs a pack.`); },
    /** The integrations record, created on first use. */
    integ: () => { const st = store.get(); st.integrations ||= demoIntegrations(now()); return st.integrations; },
  };
}

/** @typedef {ReturnType<typeof createContext>} DemoContext */
