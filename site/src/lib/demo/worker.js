// @ts-check
// The demo's fake worker. It advances a job by the wall clock (analysis: queued, transcribing, watching
// batch by batch, reading the story; a generation: casting the room, then writing in parts), and plays the
// live peek (server/app/worker.py update_peek) back from the fixture video's own analysis and chat, paced
// so "Watch it think" has something to show.

import { INCLUDED_GENERATIONS, EXTRA_GENERATION_FACTOR } from './fixtures.js';

/** The fake worker's clock, in seconds since the job started (or the generation began). */
const DEMO_T = Object.freeze({ queued: 1, transcribed: 2.2, watched: 7.2, analysed: 8.4, cast: 2.4, writing: 3.8, done: 7.2 });

/** @param {number} t */
const r1 = (t) => Math.round(t * 10) / 10;
const nowS = () => Date.now() / 1000;

/** What the server would answer for this job. @param {any} j */
export function jobView(j) {
  return {
    ...j, state: j.status === 'ready' ? (j.generations.some((/** @type {any} */ g) => g.status === 'running') ? 'generating' : 'done')
      : j.status === 'created' ? 'awaiting_upload' : j.status,
    included_generations_left: Math.max(0, INCLUDED_GENERATIONS - j.generations.length),
    extra_generation_minutes: +(j.declared_s / 60 * EXTRA_GENERATION_FACTOR).toFixed(2),
    generations: j.generations.map((/** @type {any} */ { _picks, ...g }) => ({ ...g, chat_url: g.status === 'done' ? `demo:${j.id}:${g.n}` : null })), // the picked real viewers stay inside
  };
}

/** Moves a job along by the wall clock (mutates it). @param {any} j @param {number} [t] now, unix seconds */
export function tick(j, t = nowS()) {
  const age = t - (j._started || 0);
  const stamp = Math.floor(t);
  if (j.status === 'queued' && age > DEMO_T.queued) Object.assign(j, { status: 'analyzing', stage: 'transcribing', progress: 0.15 });
  if (j.status === 'analyzing') {
    j.progress = Math.min(0.68, 0.15 + age * 0.065);
    j.stage = age < DEMO_T.transcribed ? 'transcribing' : 'describing frames';
    if (age > DEMO_T.analysed) Object.assign(j, { status: 'ready', stage: 'analyzed', progress: 0.7, analyzed_at: stamp });
  }
  if (j.status === 'ready') {
    for (const g of j.generations) {
      if (g.status === 'queued') { g.status = 'running'; g._t = t; }
      if (g.status === 'running' && t - g._t > DEMO_T.done) {
        Object.assign(g, { status: 'done', finished_at: stamp, message_count: 300 });
        j.progress = 1; j.stage = 'done'; j.finished_at = stamp;
      }
    }
  }
}

/** The cast part of the peek: regulars, running bits and lore inside the clip. @param {any} chat @param {number} n @param {number} off @param {number} dur */
function castPeek(chat, n, off, dur) {
  const plan = chat?.plan || {};
  /** @param {number | null | undefined} t */
  const inClip = (t) => t != null && t >= off && t < off + dur;
  const avatar = Object.fromEntries((chat?.crowd || []).map((/** @type {any} */ u) => [u.name, u.avatar]));
  return { gen: n,
    regulars: (plan.cast || []).slice(0, 12).map((/** @type {any} */ x) => ({ user: x.user, stance: x.stance, avatar: avatar[x.user] || '#7a7d8a',
      ...(x.pal ? { pal: x.pal, pal_type: x.pal_type === 'bestie' ? 'bestie' : 'rival' } : {}), ...(x.bet && inClip(x.bet.t) ? { bet: x.bet.text } : {}) })),
    bits: (plan.bits || []).map((/** @type {any} */ b) => ({ name: b.bit, beats: (b.beats || []).filter((/** @type {any} */ x) => inClip(x.t)).map((/** @type {any} */ x) => r1(x.t - off)) }))
      .filter((/** @type {any} */ b) => b.beats.length).slice(0, 6),
    lore: (plan.lore || []).filter((/** @type {any} */ x) => inClip(x.t)).length,
    room: (chat?.crowd || []).filter((/** @type {any} */ u) => !u.drive_by && u.role !== 'real' && u.role !== 'creator').length };
}

/**
 * The live peek for a job: what it has watched, the story, the cast and the lines being written.
 * @param {any} j          the stored job
 * @param {any} A          the fixture analysis (or null)
 * @param {Map<number, any>} chats  generation number -> its fixture chat
 * @param {number} off     where the clip starts inside the fixture video
 * @param {number} [t]     now, unix seconds
 */
export function peek(j, A, chats, off, t = nowS()) {
  if (!A || !j._started || j.status === 'created') return null;
  const dur = j.declared_s, age = t - j._started;
  /** @type {Record<string, any>} */
  const p = { v: 1 };
  const finds = A.finds.filter((/** @type {any} */ f) => f.t >= off && f.t < off + dur).map((/** @type {any} */ f) => ({ ...f, t: r1(f.t - off) }));
  const k = j.status === 'ready' ? 1 : j.status === 'analyzing' ? Math.max(0, Math.min(1, (age - DEMO_T.transcribed) / (DEMO_T.watched - DEMO_T.transcribed))) : 0;
  if (k > 0) {
    const total = Math.max(1, Math.ceil((j._frames || Math.ceil(dur / 4)) / 8)), done = Math.max(1, Math.round(total * k));
    const got = finds.filter((/** @type {any} */ f) => f.t <= (dur * done) / total), keep = j.status === 'ready' ? 2 : 9;
    const q = got.filter((/** @type {any} */ f) => f.k === 'q'), r = got.filter((/** @type {any} */ f) => f.k === 'r');
    const pick = (/** @type {any} */ { t: ft, text }) => ({ t: ft, text });
    p.watch = { done, total, upto: r1((dur * done) / total), heard: q.length, read: r.length, quotes: q.slice(-keep).map(pick), reads: r.slice(-keep).map(pick) };
  }
  const g = j.generations.filter((/** @type {any} */ x) => x.status === 'running' || x.status === 'done').at(-1);
  const ga = g ? (g.status === 'done' ? 1e9 : t - (g._t || 0)) : -1;
  if (j.status === 'ready') {
    const acts = (A.story?.acts || []).filter((/** @type {any} */ a) => a.t1 > off && a.t0 < off + dur)
      .map((/** @type {any} */ a) => ({ t0: r1(Math.max(0, a.t0 - off)), t1: r1(Math.min(dur, a.t1 - off)), label: a.label }));
    p.story = ga >= DEMO_T.cast ? { acts } : { summary: A.story?.summary || '', acts };
  }
  const chat = g && chats.get(g.n);
  if (chat && ga >= DEMO_T.cast) {
    p.cast = castPeek(chat, g.n, off, dur);
    const total = Math.max(2, Math.round(dur / 22));
    const part = Math.max(0, Math.min(total, Math.ceil(((ga - DEMO_T.writing) / (DEMO_T.done - DEMO_T.writing)) * total)));
    if (part > 0) {
      const t1 = off + (dur * part) / total, t0 = off + (dur * (part - 1)) / total;
      const avatar = Object.fromEntries((chat.crowd || []).map((/** @type {any} */ u) => [u.name, u.avatar]));
      p.write = { gen: g.n, done: part, total, lines: (chat.messages || []).filter((/** @type {any} */ m) => m.kind === 'ai' && m.t >= t0 && m.t < t1)
        .slice(-4).map((/** @type {any} */ m) => ({ user: m.user, text: m.text.slice(0, 80), avatar: avatar[m.user] || '#7a7d8a' })) };
    }
  }
  return p;
}
