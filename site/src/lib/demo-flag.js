// @ts-check
// Is this tab in demo mode? Tiny and import-free, so the block's frame can ask on every page without bringing the
// API client or the demo backend along (api.js re-exports it).

const DEMO_KEY = 'slop_demo';

/**
 * ?demo=1 turns it on for the tab, ?demo=0 off; without storage only the URL counts.
 * @param {string} search       the query string
 * @param {Storage} [session]   sessionStorage (may be missing or throw)
 */
export function isDemo(search, session) {
  const flag = new URLSearchParams(search).get('demo');
  try {
    const s = /** @type {Storage} */ (session);
    if (flag === '0') s.removeItem(DEMO_KEY);
    else if (flag === '1') s.setItem(DEMO_KEY, '1');
    return s.getItem(DEMO_KEY) === '1';
  } catch { return flag === '1'; }
}
