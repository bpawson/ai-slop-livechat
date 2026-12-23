// @ts-check
// Demo routes for making a chat: crowds, jobs, uploads, generations and chat.json, answered from the
// fixtures with the same shapes the server sends.

import { ApiError } from '../http.js';
import { DEMO_PLANS, FREE_PRESETS } from '../plans.js';
import { sampleTimes } from '../jobs.js';
import { parseLiveChat } from '../replay.js';
import { pickReal } from '../realpick.js';
import { DEMO_STYLES, demoChatFile } from './fixtures.js';
import { jobView, tick, peek } from './worker.js';

/** @typedef {import('./context.js').DemoContext} DemoContext */

/**
 * The real viewers in a version, picked once (like the server, the first time its chat is written): the queued
 * comments the plan lets in, in the order Make asked for, then the replay fills the rest. (Unlike the server, the
 * demo never marks them used: the same few come back for every chat.) @param {DemoContext} ctx @param {any} g the
 * version @param {any} job @param {number} start where the job's video starts in the fixture chat (our clip sits
 * inside it, so the comments land where Make shows them) @param {number} dur
 */
function realPicks(ctx, g, job, start, dur) {
  if (g._picks) return g._picks;
  const st = ctx.store.get(), real = g.real, L = DEMO_PLANS[ctx.plan()], cap = L.real_comments === 'unlimited' ? Infinity : L.real_comments;
  const queued = /** @type {any[]} */ (pickReal(st.comments, real, L.real_comments));
  /** @type {any[]} */
  const picks = queued.map((c, i) => ({ name: c.name, text: c.text, t: start + 3 + ((i * 7.3) % Math.max(5, dur - 5)), source: c.source || 'dropbox' }));
  if (real.replay && job._replay) picks.push(...job._replay.slice(0, Math.max(0, cap - picks.length)).map((/** @type {any} */ c) => ({ ...c, source: 'replay' })));
  g._picks = picks;
  ctx.store.save();
  return picks;
}

/** Weaves a version's real viewers into its fixture chat as ✅ messages, like the server. @param {DemoContext} ctx @param {any} chat @param {any} g @param {any} job @param {number} start */
function weaveReal(ctx, chat, g, job, start) {
  for (const p of realPicks(ctx, g, job, start, Math.min(job.declared_s, chat.duration))) { // crowd entries and messages carry the viewer's source
    if (!chat.crowd.some((/** @type {any} */ u) => u.name === p.name)) chat.crowd.push({ name: p.name, role: 'real', avatar: '#ffb300', source: p.source });
    chat.messages.push({ t: p.t, user: p.name, text: p.text, kind: 'real', source: p.source });
  }
  chat.messages.sort((/** @type {any} */ a, /** @type {any} */ b) => a.t - b.t);
}

/** @param {DemoContext} ctx */
export function demoJobRoutes(ctx) {
  const { store, sleep, now, fixtures } = ctx;
  /** @type {Map<string, Promise<any>>} fixture file -> its chat (the cast, the bits, the lines) */
  const genChats = new Map();
  /** @param {any} g */
  const genChat = (g) => {
    const key = demoChatFile(g.style, g.settings?.chat);
    if (!genChats.has(key)) genChats.set(key, fixtures.chat(g.style, g.settings).catch(() => null));
    return /** @type {Promise<any>} */ (genChats.get(key));
  };
  /** The sample clip sits inside the fixture video; anything else starts at 0. @param {any} j */
  const offset = (j) => (/sample-fortnite-clip/.test(j.title || '') ? fixtures.clipStart() : Promise.resolve(0));
  /** @param {string} id */
  const job = (id) => store.get().jobs[id];

  return {
    async styles() {
      const plan = ctx.plan();
      return { presets: DEMO_STYLES.map((s) => ({ ...s, allowed: plan !== 'free' || FREE_PRESETS.includes(s.name) })), custom: [], custom_limit: DEMO_PLANS[plan].custom_styles, can_create_custom: plan !== 'free' };
    },
    async createCustomStyle() { throw new ApiError(501, 'Custom styles need the real backend (not available in demo mode).'); },
    async updateCustomStyle() { throw new ApiError(501, 'Not available in demo mode.'); },
    async deleteCustomStyle() { return { ok: true }; },

    /** @param {any} body */
    async createJob(body) {
      await sleep(250);
      const L = DEMO_PLANS[ctx.plan()], st = store.get();
      if (body.duration_s > L.max_video_minutes * 60 + 1) throw new ApiError(403, `The ${L.name} plan handles videos up to ${L.max_video_minutes} minutes.`);
      const id = 'demo' + Math.random().toString(36).slice(2, 10);
      const segS = body.audio_format === 'wav' ? 240 : 600, nseg = body.has_audio === false ? 0 : Math.ceil(body.duration_s / segS);
      const times = sampleTimes(body.duration_s, body.interval);
      const j = {
        id, status: 'created', stage: 'awaiting upload', progress: 0, error: null, title: body.title || null, declared_s: body.duration_s,
        measured_s: null, minutes_charged: +(body.duration_s / 60).toFixed(2), interval: body.interval, context: body.context,
        has_audio: body.has_audio !== false, api_usd: 0, created_at: now(), started_at: null, finished_at: null, expires_at: null,
        generations: [{ n: 1, style: body.style || 'brainrot', custom_style_id: null, status: 'waiting', error: null, api_usd: 0, minutes_charged: 0, message_count: null, created_at: now(), finished_at: null, real: body.real || null, settings: body.settings || null }],
        replay: null,
        _frames: 0, _segs: [],
      };
      st.jobs[id] = j; store.save();
      const segs = Array.from({ length: nseg }, (_, i) => ({ seg: i, start: i * segS, duration: +Math.min(segS, body.duration_s - i * segS).toFixed(3) }));
      return { ...jobView(j), upload: {
        max_total_bytes: 50e6, max_request_bytes: 10 * 1024 * 1024,
        audio: { required: j.has_audio, format: body.audio_format, file_extension: '.' + body.audio_format, segment_seconds: segS, segments: segs, put_url: `/api/jobs/${id}/audio/{seg}` },
        frames: { interval: body.interval, width: 512, format: 'image/jpeg', max_frame_bytes: 400 * 1024, count: times.length, timestamps: times, post_url: `/api/jobs/${id}/frames`, min_required_fraction: 0.8,
          extra: { max: Math.max(1, Math.floor((15 * times.length + 50) / 100)), min_gap_s: 0.25, optional: true } }, // adaptive sampling, as the server
        start_url: `/api/jobs/${id}/start`,
      } };
    },
    /** @param {string} id @param {number} seg @param {Blob} blob */
    async uploadAudio(id, seg, blob) {
      await sleep(120);
      const j = job(id); j._segs.push(seg); store.save();
      if (!blob || !blob.size) throw new ApiError(400, 'Empty upload.');
      return { ok: true, seg, bytes: blob.size };
    },
    /** @param {string} id @param {any[]} frames */
    async uploadFrames(id, frames) {
      await sleep(80);
      const j = job(id); j._frames += frames.length; store.save();
      return { ok: true, received: frames.length, frames_total: j._frames };
    },
    /** @param {string} id */
    async startJob(id) {
      const st = store.get(), j = st.jobs[id];
      Object.assign(j, { status: 'queued', stage: 'queued', progress: 0.02, started_at: now(), measured_s: j.declared_s, _started: Date.now() / 1000 });
      j.generations.forEach((/** @type {any} */ g) => { if (g.status === 'waiting') g.status = 'queued'; });
      st.minutes = Math.max(0, +(st.minutes - j.declared_s / 60).toFixed(2));
      st.pack = Math.max(0, +((st.pack ?? 150) - j.declared_s / 60).toFixed(2)); // what a pack holder (the default demo) spends
      store.save();
      return jobView(j);
    },
    /** @param {string} id */
    async getJob(id) {
      const j = job(id);
      if (!j) throw new ApiError(404, 'Job not found.');
      tick(j); store.save();
      const [A, off] = await Promise.all([fixtures.analysis(), offset(j)]);
      const chats = new Map();
      for (const g of j.generations) if (g.status === 'running' || g.status === 'done') chats.set(g.n, await genChat(g));
      return { ...jobView(j), peek: peek(j, A, chats, off) };
    },
    async listJobs() {
      return { jobs: Object.values(store.get().jobs).sort((/** @type {any} */ a, /** @type {any} */ b) => b.created_at - a.created_at).map((j) => { tick(j); return jobView(j); }) };
    },
    /** @param {string} id */
    async deleteJob(id) { delete store.get().jobs[id]; store.save(); return { ok: true }; },
    /** @param {string} id @param {number} [n] */
    async chatJson(id, n) {
      const j = job(id);
      if (!j) throw new ApiError(404, 'Job not found.');
      const g = n ? j.generations.find((/** @type {any} */ x) => x.n === n) : j.generations.filter((/** @type {any} */ x) => x.status === 'done').at(-1);
      if (!g || g.status !== 'done') throw new ApiError(404, 'No finished chat for that generation.');
      const chat = await fixtures.chat(g.style, g.settings);
      if (g.real) weaveReal(ctx, chat, g, j, await offset(j));
      chat.story ||= (await fixtures.analysis())?.chat_story || undefined; // the fixtures predate chat.json "story"
      return chat;
    },
    /** @param {string} id @param {any} body */
    async generate(id, body) {
      const j = job(id);
      if (j.status !== 'ready') throw new ApiError(409, 'The video must finish analysing first.');
      const n = Math.max(...j.generations.map((/** @type {any} */ g) => g.n)) + 1;
      j.generations.push({ n, style: body.style || 'brainrot', custom_style_id: null, status: 'queued', error: null, api_usd: 0, minutes_charged: 0, message_count: null, created_at: now(), finished_at: null, real: body.real || null,
        settings: { chat: { ...(j.generations[0]?.settings?.chat || {}), ...(body.settings?.chat || {}) } } }); // like the server: the job's settings, then this restyle's
      store.save();
      return jobView(j);
    },
    /** @param {string} id @param {Blob} file @param {number} [offsetS] */
    async uploadReplay(id, file, offsetS = 0) {
      const msgs = parseLiveChat(await file.text(), +offsetS || 0);
      const j = job(id);
      j._replay = msgs.slice(0, 300); j.replay = { messages: msgs.length, first_t: msgs[0]?.t ?? null, last_t: msgs.at(-1)?.t ?? null };
      store.save();
      return { ok: true, messages: msgs.length, first_t: j.replay.first_t, last_t: j.replay.last_t };
    },
    /** @param {string} id */
    async deleteReplay(id) { const j = job(id); delete j._replay; j.replay = null; store.save(); return { ok: true }; },
  };
}
