// @ts-check
// Demo routes for the drop page, the watch page's layout demo and the creator's comment queue. Nothing leaves the browser.

import { ApiError } from '../http.js';

const DEMO_VIDEO = 'M7lc1UVf-VE'; // the IFrame API docs' own sample video: public and embeddable (a layout demo only)
// the layout demo's real viewers: the drop page demo's own made-up names, so the credits and hype map have something
const DEMO_REAL = [[17.6, 'test_viewer_2', 'bet you get a shotgun kill in the first minute'], [46, 'test_viewer_4', 'please go to the amusement park this time'],
  [93, 'pasta_fan_99', 'bet he misses the first shot'], [151, 'yt_regular', "this series is peak, don't stop"]];

/** @typedef {import('./context.js').DemoContext} DemoContext */

/** @param {DemoContext} ctx */
export function demoCommunityRoutes(ctx) {
  const { store, sleep, now } = ctx;
  return {
    /** @param {string} handle */
    async publicPage(handle) {
      const st = store.get();
      if (handle && handle !== st.profile.handle && handle !== 'demo') throw new ApiError(404, 'Creator not found.');
      const approved = st.comments.filter((/** @type {any} */ c) => c.status === 'approved');
      return { profile: { ...st.profile, page_url: `/c/${st.profile.handle}` },
        posts: st.posts.filter((/** @type {any} */ p) => p.open !== false).map((/** @type {any} */ p) => ({ id: p.id, title: p.title, body: p.body, open: p.open, created_at: p.created_at, updated_at: p.created_at, approved_count: approved.filter((/** @type {any} */ c) => c.post_id === p.id).length })),
        approved_count: approved.length, general_approved_count: approved.filter((/** @type {any} */ c) => !c.post_id).length,
        ...(st.profile.show_comments ? { comments: approved.slice(0, 100).map((/** @type {any} */ { name, text, created_at }) => ({ name, text, created_at })) } : {}) };
    },
    /** The watch page's layout demo: a sample chat (Brain-rot) over an unrelated public video. @param {string} _slug */
    async publicWatch(_slug) {
      const chat = await ctx.fixtures.chat('brainrot');
      chat.messages = [...chat.messages, ...DEMO_REAL.map(([t, user, text]) => ({ t, user, text, kind: 'real' }))].sort((a, b) => a.t - b.t);
      chat.crowd = [...(chat.crowd || []), ...DEMO_REAL.map(([, name]) => ({ name, role: 'real', avatar: '#c99a1e' }))];
      const p = store.get().profile;
      return { slug: 'demo', title: 'Layout demo: a sample chat (Brain-rot) over an unrelated video', youtube_id: DEMO_VIDEO, offset_s: 0, layout: 'side',
        overlay: { label: 'AI SLOP LIVECHAT' }, ai_label: 'AI SLOP LIVECHAT', message_count: chat.messages.length, demo: true,
        creator: { handle: p.handle, display_name: p.display_name, avatar_url: null, avatar_color: p.avatar_color, dropbox_open: p.dropbox_open, page_url: `/c/${p.handle}` },
        made_with_url: '/', chat };
    },
    async challenge() {
      if (!store.get().profile.dropbox_open) throw new ApiError(403, "This creator's drop box is closed right now.");
      return { token: 'demo.' + Math.random().toString(36).slice(2), difficulty: 12, min_wait_ms: 1500, expires_in: 600, algorithm: 'sha256-leading-zero-bits' };
    },
    /** @param {string} _handle @param {any} body */
    async postComment(_handle, body) {
      await sleep(350);
      if (!body.challenge || body.nonce == null) throw new ApiError(400, 'Missing challenge.');
      if (body.website) return { ok: true, status: 'pending' }; // honeypot: pretend success
      const st = store.get();
      st.comments.unshift({ id: st.nextId++, name: body.name, text: body.text, post_id: body.post_id || null, status: 'pending', created_at: now(), decided_at: null, used_at: null, used_in_job: null });
      store.save();
      return { ok: true, status: 'pending' };
    },
    async profile() { return { profile: store.get().profile, suggested_handle: null }; },
    /** @param {any} p */
    async saveProfile(p) {
      const st = store.get();
      if (p.handle !== undefined && !/^[a-z0-9_-]{3,30}$/.test(p.handle)) throw new ApiError(422, 'Handle: 3-30 characters, a-z, 0-9, - and _.');
      Object.assign(st.profile, p, { page_url: `/c/${p.handle || st.profile.handle}` }); store.save(); return { profile: st.profile };
    },
    async posts() {
      const st = store.get();
      /** @param {any} p @param {string} k */
      const count = (p, k) => st.comments.filter((/** @type {any} */ c) => c.post_id === p.id && c.status === k).length;
      return { posts: st.posts.map((/** @type {any} */ p) => ({ ...p, updated_at: p.updated_at || p.created_at,
        comment_counts: { pending: count(p, 'pending'), approved: count(p, 'approved'), rejected: count(p, 'rejected') } })) };
    },
    /** @param {any} p */
    async createPost(p) { const st = store.get(); const post = { id: st.nextId++, created_at: now(), updated_at: now(), open: true, ...p }; st.posts.unshift(post); store.save(); return post; },
    /** @param {number} id @param {any} p */
    async updatePost(id, p) { const st = store.get(); const post = st.posts.find((/** @type {any} */ x) => x.id === id); Object.assign(post, p, { updated_at: now() }); store.save(); return post; },
    /** @param {number} id */
    async deletePost(id) { const st = store.get(); st.posts = st.posts.filter((/** @type {any} */ x) => x.id !== id); store.save(); return { ok: true }; },
    /** @param {string} [status] @param {Record<string, any>} [extra] */
    async comments(status = 'pending', extra = {}) {
      const st = store.get();
      let list = st.comments.filter((/** @type {any} */ c) => status === 'all' || c.status === status).map((/** @type {any} */ c) => ({ source: 'dropbox', can_block: false, ...c }));
      if (extra.unused) list = list.filter((/** @type {any} */ c) => !c.used_at);
      if (extra.source) list = list.filter((/** @type {any} */ c) => c.source === extra.source);
      if (extra.post_id) list = list.filter((/** @type {any} */ c) => c.post_id === +extra.post_id);
      /** @param {string} k */
      const cnt = (k) => st.comments.filter((/** @type {any} */ c) => c.status === k).length;
      return { comments: list, counts: { pending: cnt('pending'), approved: cnt('approved'), rejected: cnt('rejected'), approved_unused: st.comments.filter((/** @type {any} */ c) => c.status === 'approved' && !c.used_at).length }, pending_cap: 500 };
    },
    /** @param {number[]} ids @param {string} action */
    async decideComments(ids, action) {
      const st = store.get(), set = new Set(ids);
      if (action === 'delete') st.comments = st.comments.filter((/** @type {any} */ c) => !set.has(c.id));
      else st.comments.forEach((/** @type {any} */ c) => { if (set.has(c.id)) Object.assign(c, { status: action === 'approve' ? 'approved' : 'rejected', decided_at: now() }); });
      store.save();
      return { ok: true, updated: ids.length };
    },
    /** @param {number[]} ids */
    async blockAuthors(ids) {
      const st = store.get(), set = new Set(ids), I = ctx.integ();
      const names = new Set(st.comments.filter((/** @type {any} */ c) => set.has(c.id) && c.can_block).map((/** @type {any} */ c) => c.name));
      let rejected = 0;
      st.comments.forEach((/** @type {any} */ c) => { if (names.has(c.name) && c.can_block && c.status === 'pending') { c.status = 'rejected'; c.decided_at = now(); rejected++; } });
      names.forEach((n) => { if (!I.blocked.includes(n)) I.blocked.push(n); });
      store.save();
      return { ok: true, blocked: names.size, rejected };
    },
  };
}
