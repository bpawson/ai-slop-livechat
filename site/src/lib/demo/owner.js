// @ts-check
// Demo routes for the owner panel: made-up numbers in the server's shape (server/app/admin.py stats), so the panel
// can be looked at with no server. The switches flip in the demo state only. The money is worked out, never typed:
// the packs are content/offer.json's, Stripe's cut is the server's fee_usd (plans.py CARD_FEE plus
// MANAGED_PAYMENTS_FEE; tests/unit/physical.test.js holds the two to it), and revenue, fees and margins all come
// from the same packs sold.

import offer from '../../content/offer.json';

/** @typedef {import('./context.js').DemoContext} DemoContext */

/** 30 days of a gently rising series. @param {number} base @param {number} step */
const series = (base, step) => Array.from({ length: 30 }, (_, i) => Math.max(0, Math.round((base + i * step + ((i * 7) % 5) - 2) * 100) / 100));
const cents = (/** @type {number} */ v) => Math.round(v * 100) / 100;

/** Stripe's card fee, and Managed Payments on top, as server/app/plans.py has them. */
export const CARD_FEE = Object.freeze([0.029, 0.30]), MANAGED_PAYMENTS_FEE = 0.035;
/** What Stripe keeps of one sale (plans.py fee_usd with Managed Payments on). @param {number} price */
export const feeUsd = (price) => price * (CARD_FEE[0] + MANAGED_PAYMENTS_FEE) + CARD_FEE[1];

/** The demo's 30 days of sales: this many of each pack, spread over the days. */
const SOLD = Object.freeze({ pack60: 14, pack150: 9, pack450: 3 });
const PACKS = offer.packs;
/** which day (0 to 29) each sale fell on, the same every time */
const sales = () => PACKS.flatMap((p) => Array.from({ length: /** @type {Record<string, number>} */ (SOLD)[p.id] || 0 }, () => p))
  .map((p, i) => ({ p, day: (i * 7 + 3) % 30 }));

/** What each pack leaves at full use, at `rate` of AI a video minute, the way ops.py plan_margins works it out. @param {number} rate */
export function demoMargins(rate) {
  const rows = PACKS.map((p) => {
    const api = p.minutes * rate, fee = feeUsd(p.usd), left = p.usd - fee - api;
    return { id: p.id, name: p.name, price_usd: p.usd, minutes: p.minutes, api_usd: cents(api), fee_usd: cents(fee), margin_usd: cents(left),
      margin_pct: Math.round((1000 * left) / p.usd) / 10, break_even_usd_per_min: Math.round(((p.usd - fee) / p.minutes) * 1e4) / 1e4 };
  });
  return [...rows, { id: 'free', name: 'Free', price_usd: 0, minutes: 10, api_usd: cents(10 * rate), fee_usd: 0, margin_usd: cents(-10 * rate), margin_pct: null, break_even_usd_per_min: null }];
}

/** The month's money from the sales: packs sold, revenue (each day and in all), Stripe's fees, what's left after the AI. @param {number} api30 */
export function demoMoney(api30) {
  const s = sales(), daily = Array(30).fill(0);
  for (const { p, day } of s) daily[day] += p.usd;
  const revenue = s.reduce((a, { p }) => a + p.usd, 0), fees = cents(s.reduce((a, { p }) => a + feeUsd(p.usd), 0));
  return { daily: daily.map(cents), money: { packs_30d: { ...SOLD }, buyers_30d: 22, revenue_30d_usd_est: revenue, api_usd_30d: api30, fees_30d_usd_est: fees,
    margin_30d_usd_est: cents(revenue - fees - api30), api_usd_per_video_minute_30d: 0.0196 } };
}

/** @param {DemoContext} ctx */
export function demoOwnerRoutes(ctx) {
  const { store, sleep, now } = ctx;
  const sw = () => { const st = store.get(); st.owner ||= { pause_free: false, pause_all: false, economy: false }; return st.owner; };
  const days = () => Array.from({ length: 30 }, (_, i) => new Date((now() - (29 - i) * 86400) * 1000).toISOString().slice(0, 10));
  return {
    async adminStats() {
      await sleep(150);
      const s = sw(), t = now(), cash = demoMoney(61.2);
      return {
        demo: true,
        users: { total: 412, new_24h: 9, new_7d: 61, active_7d: 133, subscribers: {} },
        usage: { paying_users: 27, active_users_30d: 240, video_minutes_30d: 3120.5, generations_7d_by_status: { done: 388, failed: 4 } },
        money: cash.money,
        guard: { spent_today_usd: 2.4, daily_cap_usd: 25, paused_free: s.pause_free || s.pause_all, paused_all: s.pause_all,
          economy: { on: s.economy, reason: s.economy ? 'switched on in the owner panel' : '', chat_model: 'gpt-5-mini' } },
        switches: { ...s, env_pause_all: false, env_pause_free: false, env_economy: 'off' },
        worker: { running: true, active: 1, queued: 0 },
        jobs: { by_status: { ready: 302, purged: 88, failed: 6 }, created_24h: 31, failed_24h: 0, generations_24h: 44, generations_failed_24h: 1, video_minutes_24h: 118.2 },
        spend: { api_usd_7d: 14.9 },
        sales: { packs_30d: Object.values(cash.money.packs_30d).reduce((a, n) => a + n, 0), topups_30d: 0, plan_invoices_30d: 0 }, stripe_events_24h: 12,
        costs: { days: 3, usd_per_min: 0.021, threshold: 0.05, minutes: 402, min_minutes: 60, enough_data: true, over: false,
          models: { chat: s.economy ? 'gpt-5-mini' : 'gpt-5' },
          margins: demoMargins(0.021) },
        openai: { level: 'ok', advice: 'Running freely: no rate limits in the last hour.', ceiling: 32, worker_concurrency: 2,
          models: [{ model: 'gpt-5', status: 'ok', requests: 512, allowed_now: 32, ceiling: 32, in_flight: 2, peak_1h: 9, throttled_1h: 0, paused_1h_s: 0, paused_now_s: 0 }] },
        daily: { days: days(), signups: series(1, 0.25), active_users: series(20, 1.2), video_minutes: series(60, 3), jobs: series(10, 0.6),
          jobs_failed: series(0.2, 0), api_usd: series(1.2, 0.05), revenue_usd: cash.daily },
        comments: { by_status: { pending: 77, approved: 310, rejected: 41 }, created_24h: 38, creators_with_pending: 14 },
        published: { total: 58, new_7d: 9, creators: 31 },
        referrals: { by_status: { pending: 12, rewarded: 9 }, rewarded_30d: 4, bonus_minutes_30d: 240 },
        top_errors_7d: [{ error: 'Upload expired before the frames arrived', count: 3, last_at: t - 7200 }],
        ops: { signups: { mode: 'open', invites: 0 }, waitlist: { count: 2, new_7d: 1 },
          alerts: { enabled: true, recipients: 1, weekly_summary: true, recent: [{ label: 'Spend', subject: 'Over 80% of the daily cap', delivery: 'console', at: t - 86400 * 2, repeats: 0 }] },
          backups: { enabled: true, hour_utc: 3, keep: { daily: 7, weekly: 4 }, count: { daily: 7, weekly: 4 }, last_at: t - 3600 * 5, last_bytes: 4_812_000, offsite: { enabled: false } },
          proxy: 'off', models_unavailable: [] },
      };
    },
    /** @param {{ pause_free?: boolean, pause_all?: boolean }} patch */
    async adminPause(patch) { Object.assign(sw(), patch); store.save(); return { ok: true, switches: sw() }; },
    /** @param {boolean} on */
    async adminEconomy(on) { sw().economy = !!on; store.save(); return { economy: { on: !!on, chat_model: 'gpt-5-mini', reason: on ? 'switched on in the owner panel' : '' } }; },
    async adminTestAlert() { await sleep(200); return { delivery: 'console', recipients: 1 }; },
    async adminBackup() { await sleep(600); return { file: 'slopchat-demo.sqlite3.gz', bytes: 4_812_000, offsite: 'off' }; },
    async adminWaitlist() { return { count: 2, entries: [{ email: 'first@example.com', created_at: now() - 86400 * 3 }, { email: 'second@example.com', created_at: now() - 3600 }] }; },
  };
}
