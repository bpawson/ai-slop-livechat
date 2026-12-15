// @ts-check
// Demo routes for the signed-in side: the session, plans and usage, billing returns, referrals, your data and the
// first-time setup (its "channel" and the Discord install are faked).

import { ApiError } from '../http.js';
import { PUBLIC_PLANS, DEMO_PLANS, PAYG_PLAN } from '../plans.js';
import { INCLUDED_GENERATIONS, EXTRA_GENERATION_FACTOR } from './fixtures.js';

/** @typedef {import('./context.js').DemoContext} DemoContext */

/** The three packs, as the server's /api/plans lists them (minutes that never expire; no subscription). */
const PACKS = Object.freeze([
  { id: 'pack60', name: 'Small pack', minutes: 60, price_usd: 5, expires: null },
  { id: 'pack150', name: 'Pack', minutes: 150, price_usd: 10, expires: null },
  { id: 'pack450', name: 'Big pack', minutes: 450, price_usd: 25, expires: null },
]);
const TAKEN = ['mrbeast', 'admin', 'slopchat', 'coolguy'];
const SETUP_STEPS = ['account', 'make', 'channel', 'community', 'biolink', 'first', 'done'];
const SETUP_PRESETS = ['fortnite', 'minecraft', 'valorant', 'cs2', 'apex', 'rocketleague', 'lol', 'gtarp', 'chatting', 'irl', 'reaction', 'shorts'];

/** @param {DemoContext} ctx */
export function demoAccountRoutes(ctx) {
  const { store, sleep, now } = ctx;
  const setupState = () => { const st = store.get(); st.setup ||= {}; return st.setup; };
  /** Mirrors the server's handle rules, with a few names "taken". @param {unknown} raw */
  const handleCheck = (raw) => {
    const handle = String(raw || '').trim().toLowerCase().replace(/^@/, '').replace(/[\s.]+/g, '-').replace(/[^a-z0-9_-]/g, '').replace(/^[-_]+|[-_]+$/g, '').slice(0, 30);
    const valid = /^[a-z0-9][a-z0-9_-]{1,28}[a-z0-9]$/.test(handle);
    const own = store.get().profile?.handle === handle;
    const taken = !own && TAKEN.includes(handle.replace(/[-_]/g, ''));
    /** @type {{ handle: string, valid: boolean, available: boolean, message: string | null, alternatives?: string[] }} */
    const out = { handle, valid, available: valid && !taken, message: !valid ? 'Use 3-30 characters: a-z, 0-9, - and _.' : taken ? 'Taken (or too close to one that is).' : null };
    if (!out.available) { const b = (handle || 'creator').slice(0, 24); out.alternatives = [`${b}tv`, `${b}live`, `${b}plays`].filter((x) => x.length >= 3); }
    return out;
  };

  const routes = {
    async me() {
      const plan = ctx.plan(), st = store.get(), L = DEMO_PLANS[plan], free = plan === 'free';
      if (plan === 'payg') { // a pack holder: bought minutes that never expire, no subscription, nothing renews
        const left = st.pack ?? 150;
        return { user: { id: 1, email: 'demo@example.com', created_at: now() - 86400 * 30, is_admin: false }, plan,
          limits: { ...L, custom_styles_used: 0, max_video_seconds: L.max_video_minutes * 60, included_generations: INCLUDED_GENERATIONS, extra_generation_factor: EXTRA_GENERATION_FACTOR },
          balance: { total_minutes: left, plan_minutes: 0, topup_minutes: 0, free_minutes: 0, admin_minutes: 0, pack_minutes: left, buckets: [{ kind: 'pack', remaining_minutes: left, amount_minutes: 150, expires_at: null }] },
          subscription: { status: null, plan: 'free', current_period_end: null, has_billing_account: false }, service: { paused: false }, demo: true };
      }
      return {
        user: { id: 1, email: 'demo@example.com', created_at: now() - 86400 * 30, is_admin: false }, plan,
        limits: { ...L, custom_styles_used: 0, max_video_seconds: L.max_video_minutes * 60, included_generations: INCLUDED_GENERATIONS, extra_generation_factor: EXTRA_GENERATION_FACTOR },
        balance: { total_minutes: st.minutes, plan_minutes: free ? 0 : st.minutes, topup_minutes: 0, free_minutes: free ? st.minutes : 0, admin_minutes: 0,
          buckets: [{ kind: free ? 'free' : 'plan', remaining_minutes: st.minutes, amount_minutes: free ? 10 : L.monthly_minutes, expires_at: free ? null : now() + 20 * 86400 }] },
        subscription: { status: free ? null : 'active', plan, current_period_end: now() + 20 * 86400, has_billing_account: !free },
        service: { paused: false }, demo: true,
      };
    },
    async session() { return { signed_in: true, user: { id: 1, email: 'demo@example.com', plan: ctx.plan(), is_admin: false } }; },
    async plans() {
      return { plans: [PUBLIC_PLANS.free], packs: PACKS.map((x) => ({ ...x })), pack_limits: PAYG_PLAN,
        included_generations: INCLUDED_GENERATIONS, extra_generation_factor: EXTRA_GENERATION_FACTOR };
    },
    async magicLink() { await sleep(400); return { ok: true }; },
    async logout() { return { ok: true }; },
    async waitlist() { await sleep(300); return { ok: true }; },
    /** What the export holds, from the demo's own state (the real one is every table keyed by the account). */
    async exportData() {
      await sleep(200);
      const me = await routes.me(), usage = await routes.usage(), st = store.get();
      const data = { format: 'ai-slop-livechat-export/1', demo: true, account: me.user, minutes: usage.balance, ledger: usage.ledger,
        looks: (st.looks || []).map((/** @type {any} */ l) => ({ name: l.name, look: l.o, saved_at: l.at })),
        creator_profile: st.profile, posts: st.posts, comments: st.comments };
      return new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    },
    /** @param {string} email */
    async deleteAccount(email) {
      await sleep(300);
      if (String(email || '').trim().toLowerCase() !== 'demo@example.com') throw new ApiError(422, 'Type your account email exactly to confirm.');
      return { ok: true, demo: true }; // nothing to delete: the demo account stays
    },
    async usage() {
      const st = store.get();
      const ledger = Object.values(st.jobs).flatMap((/** @type {any} */ j) => [{ minutes: -+(j.declared_s / 60).toFixed(2), reason: 'settle', job_id: j.id, at: j.created_at }]);
      ledger.push({ minutes: 500, reason: 'grant:plan', job_id: null, at: now() - 10 * 86400 });
      return { balance: (await routes.me()).balance, used_minutes_30d: ledger.filter((l) => l.minutes < 0).reduce((a, l) => a - l.minutes, 0), ledger };
    },
    /** @param {string} price */
    async checkout(price) {
      await sleep(300);
      if (!PACKS.some((x) => x.id === price)) throw new ApiError(422, 'Pick one of the packs.');
      return { url: `/pricing/?checkout=demo&price=${price}`, id: 'cs_demo' };
    },
    async portal() { await sleep(300); return { url: '/account/?portal=demo#plan' }; }, // billing lives on Account
    async referrals() {
      await sleep(120);
      return { code: 'demo42', link: `${ctx.origin}/?ref=demo42`, enabled: true,
        reward: { referrer_minutes: 30, referee_minutes: 15, valid_days: 365, monthly_cap: 10 },
        stats: { signed_up: 3, pending: 2, rewarded: 1, blocked: 0, minutes_earned: 30, rewards_left_this_month: 9 }, referred: null };
    },

    async setup() {
      const plan = ctx.plan(), st = store.get(), I = ctx.integ();
      return { state: { ...setupState() }, steps: SETUP_STEPS, presets: SETUP_PRESETS,
        facts: { plan, allowed: ctx.allowed(), profile: st.profile_deleted ? null : { ...st.profile, page_url: `${ctx.origin}/c/${st.profile.handle}` },
          suggested_handle: 'demo-creator', discord: { configured: true, oauth: true, linked: !!I.discord?.linked, label: I.discord?.label || null },
          youtube: { configured: true, available: true }, open_posts: st.posts.filter((/** @type {any} */ p) => p.open !== false).length, jobs: Object.keys(st.jobs).length } };
    },
    /** @param {Record<string, any>} patch */
    async saveSetup(patch) {
      const s = setupState();
      for (const [k, v] of Object.entries(patch || {})) {
        if (k === 'finished') { if (v) s.finished_at = now(); else delete s.finished_at; } else if (v === '' || v === null) delete s[k]; else s[k] = v;
      }
      store.save();
      return { state: { ...s } };
    },
    /** @param {string} h */
    async checkHandle(h) { await sleep(150); return handleCheck(h); },
    /** @param {string} input */
    async youtubeChannel(input) {
      await sleep(600);
      const raw = String(input || '').trim();
      if (!/youtu|^@|^[A-Za-z0-9._-]{3,30}$|^UC/.test(raw)) throw new ApiError(422, 'Paste your channel link (youtube.com/@you), your @handle, or a link to one of your videos.');
      const name = (raw.match(/@([A-Za-z0-9._-]{3,30})/) || [null, raw.replace(/^.*\//, '')])[1] || 'demochannel';
      const chk = handleCheck(name), plan = ctx.plan();
      const alts = chk.available ? [] : chk.alternatives || [];
      const sug = chk.available ? chk.handle : alts[0];
      setupState().channel_id = 'UCdemo000000000000000000'; store.save();
      return { channel_id: 'UCdemo000000000000000000', title: name.replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()), handle: name.toLowerCase(),
        avatar_url: null, latest_video: { id: 'dQw4w9WgXcQ', title: 'I tried the amusement park run (it went badly)', thumb: null, url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
        handle_suggestion: sug, handle_available: chk.available, handle_alternatives: alts.slice(1), has_profile: !store.get().profile_deleted, can_import: plan !== 'free' };
    },
    async discordOAuthStart() {
      ctx.gate('discord'); await sleep(300);
      const I = ctx.integ(); I.discord = { linked: true, label: 'Slop Squad', guild_id_hint: '…4821', channel_name: null, restrict_channel: false, linked_at: now() }; store.save();
      return { url: '/start/?discord=linked#community', expires_in: 600 }; // the real one goes to Discord and back
    },
  };
  return routes;
}
