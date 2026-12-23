// @ts-check
// Demo routes for after a chat is written: saved edits become new versions of the demo job, "redo this part"
// borrows lines from elsewhere in the same chat (as v1's demo did), and watch pages live in the demo state.

import { ApiError } from '../http.js';
import { editable } from '../edits.js';

/** @typedef {import('./context.js').DemoContext} DemoContext */

/**
 * "Redo this part" without a server: the window gets lines borrowed from elsewhere in the same chat, re-timed into
 * it. Real viewers' and the creator's lines stay where they were. Seeded, so a test can repeat it.
 * @param {any} chat @param {number} t0 @param {number} t1 @param {number} [seed]
 */
export function demoRegenerate(chat, t0, t1, seed = Date.now()) {
  let s = seed >>> 0 || 1;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const fixed = (/** @type {any} */ m) => m.kind === 'real' || m.kind === 'creator';
  const inside = (/** @type {any} */ m) => m.t >= t0 && m.t < t1;
  const keep = chat.messages.filter((/** @type {any} */ m) => !inside(m) || fixed(m));
  const pool = chat.messages.filter((/** @type {any} */ m) => !inside(m) && !fixed(m));
  const n = Math.max(3, Math.round(chat.messages.filter((/** @type {any} */ m) => inside(m) && !fixed(m)).length * (0.8 + rnd() * 0.4)));
  const fresh = [];
  for (let i = 0; i < n && pool.length; i++) fresh.push({ ...pool[Math.floor(rnd() * pool.length)], t: Math.round((t0 + rnd() * (t1 - t0)) * 1000) / 1000 });
  return { ...chat, messages: [...keep, ...fresh].sort((a, b) => a.t - b.t), edits: [...(chat.edits || []), { regenerated: [t0, t1] }] };
}

/**
 * @param {DemoContext} ctx
 * @param {{ chatJson: (id: string, n?: number) => Promise<any> }} jobs  the demo job routes (an edited version answers chatJson here)
 */
export function demoEditRoutes(ctx, jobs) {
  const { store, sleep, now } = ctx;
  /** @param {string} id */
  const job = (id) => { const j = store.get().jobs[id]; if (!j) throw new ApiError(404, 'Job not found.'); return j; };
  /** A new finished generation holding this chat. @param {any} j @param {any} chat @param {{ from: number, kind: string, window?: number[] }} edit */
  const addGen = (j, chat, edit) => {
    const from = j.generations.find((/** @type {any} */ g) => g.n === edit.from) || j.generations.at(-1);
    const n = Math.max(...j.generations.map((/** @type {any} */ g) => g.n)) + 1;
    j.generations.push({ ...from, n, status: 'done', created_at: now(), finished_at: now(), message_count: chat.messages.length, edit, _chat: chat });
    return n;
  };
  const pages = () => { const st = store.get(); st.pages ||= []; return /** @type {any[]} */ (st.pages); };

  return {
    /** An edited version comes back as it was saved, the job's own length; the rest are the fixtures. @param {string} id @param {number} [n] */
    async chatJson(id, n) {
      const j = job(id), g = n ? j.generations.find((/** @type {any} */ x) => x.n === n) : j.generations.filter((/** @type {any} */ x) => x.status === 'done').at(-1);
      if (!g?._chat) return jobs.chatJson(id, n);
      return { style: g.style, duration: j.declared_s, ...structuredClone(g._chat) };
    },
    /** @param {string} jobId @param {number} generation @param {any} chat @param {boolean} [auto] */
    async saveChat(jobId, generation, chat, auto = false) {
      await sleep(250);
      const j = job(jobId), last = j.generations.at(-1);
      if (auto && last?.edit?.kind === 'auto' && last.n === generation) { last._chat = editable(chat); last.message_count = chat.messages.length; }
      else addGen(j, editable(chat), { from: generation, kind: auto ? 'auto' : 'manual' });
      store.save();
      return { generation: j.generations.at(-1).n, job: null };
    },
    /** @param {string} jobId @param {{ generation: number, t0: number, t1: number }} body @param {any} [chat] the chat being edited */
    async regenerateWindow(jobId, body, chat) {
      await sleep(1400);
      if (!chat) throw new ApiError(409, 'Nothing to redo.');
      const j = job(jobId), out = demoRegenerate(chat, body.t0, body.t1);
      const n = addGen(j, editable(out), { from: body.generation, kind: 'window', window: [body.t0, body.t1] });
      store.save();
      return { generation: n, minutes_charged: 0, job: null };
    },
    async published() { return { pages: pages(), used: pages().length, limit: 'unlimited' }; },
    /** @param {string} jobId @param {any} body */
    async publish(jobId, body) {
      await sleep(300);
      job(jobId);
      const slug = 'demo' + Math.random().toString(36).slice(2, 8);
      const page = { slug, job_id: jobId, generation: body.generation, youtube_url: body.youtube_url, title: body.title || '',
        offset_s: body.offset_s || 0, layout: body.layout || 'side', url: `${ctx.origin}/w/${slug}`, created_at: now() };
      pages().push(page); store.save();
      return { page, slug, url: page.url };
    },
    /** @param {string} slug @param {any} body */
    async updatePublished(slug, body) {
      const p = pages().find((x) => x.slug === slug);
      if (!p) throw new ApiError(404, 'Page not found.');
      Object.assign(p, Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)), { updated_at: now() });
      store.save();
      return { page: p };
    },
    /** @param {string} slug */
    async unpublish(slug) { const st = store.get(); st.pages = pages().filter((x) => x.slug !== slug); store.save(); return { ok: true }; },
  };
}
