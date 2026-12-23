// @ts-check
// Free, the packs, usage and checkout. PUBLIC_PLANS is the limits fallback for when /api/plans can't be reached;
// the server's numbers (server/app/plans.py) always win. Nothing is a subscription: Free is the only plan, and
// everything paid is a pack (src/content/offer.json lists them; tests/unit/offer.test.js holds it to the server).

/** @typedef {import('./http.js').Request} Request */

/** The crowds the Free plan can use. */
export const FREE_PRESETS = Object.freeze(['brainrot', 'dynamic', 'wholesome']);

const ALL_SOURCES = ['dropbox', 'discord', 'youtube', 'paste', 'webhook'];

/** @type {Readonly<Record<string, Record<string, any>>>} */
export const PUBLIC_PLANS = Object.freeze({
  free: { id: 'free', name: 'Free', price_usd: 0, monthly_minutes: 0, one_time_minutes: 10, max_video_minutes: 10, presets: FREE_PRESETS, custom_styles: 0, export: '720p30', green_screen: false, label_restyle: false, label_large: true, priority: false, concurrent_jobs: 1, real_comments: 10, integrations: ['dropbox', 'paste'] },
});

/**
 * What bought minutes unlock: the server's pay-as-you-go limits (server/app/plans.py PAYG_PLAN, GET /api/plans
 * pack_limits). The demo's visitor holds a pack, because that's what Pricing offers.
 */
export const PAYG_PLAN = Object.freeze({ id: 'payg', name: 'Pay as you go', price_usd: 0, monthly_minutes: 0, one_time_minutes: 0, max_video_minutes: 45, presets: 'all', custom_styles: 3, export: '1080p60', green_screen: true, label_restyle: true, label_large: false, priority: false, concurrent_jobs: 2, real_comments: 200, integrations: ALL_SOURCES });

/** Every plan the demo can play (?plan=payg | free; payg when none). @type {Readonly<Record<string, Record<string, any>>>} */
export const DEMO_PLANS = Object.freeze({ ...PUBLIC_PLANS, payg: PAYG_PLAN });

/**
 * The buy buttons, from the server's catalog: one per pack, in its order.
 * @param {any} catalog  GET /api/plans
 * @returns {{ price: string, label: string }[]}  price is the pack id POST /api/billing/checkout takes
 */
export function buyOptions(catalog) {
  return (catalog?.packs || []).map((/** @type {any} */ p) => ({ price: String(p.id), label: `${p.minutes} minutes, $${p.price_usd}` }));
}

/** @param {Request} req */
export const planRoutes = (req) => ({
  /** -> {plans, packs, pack_limits, included_generations, extra_generation_factor} */
  plans: () => req('GET', '/api/plans'),
  /** -> {balance, used_minutes_30d, ledger} */
  usage: () => req('GET', '/api/usage'),
  /** @param {string} price a pack id (pack60 | pack150 | pack450) -> {url, id}: Stripe's checkout page */
  checkout: (price) => req('POST', '/api/billing/checkout', { json: { price } }),
  /** -> {url} of the billing portal (a legacy subscriber's invoices) */
  portal: () => req('POST', '/api/billing/portal'),
});
