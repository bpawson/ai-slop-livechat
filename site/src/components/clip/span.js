// @ts-check
// Where our clip sits in the 5-minute match its chats were written for, and a chat cut to it. No DOM: Home, Crowds
// and Make all use it, and the unit tests too.

/** @type {Promise<{ start: number, len: number }> | null} */
let span = null;
/** Where the clip sits in the 5-minute source. */
export const clipSpan = () => (span ||= fetch('/media/clip.json').then((r) => r.json()).then((d) => ({ start: +d.start || 128, len: +d.len || 45 })).catch(() => ({ start: 128, len: 45 })));

/**
 * A chat cut to [start, start + len) of its video and moved to start at 0: lines, pins, the story's moments and
 * acts, and the plan's running-joke beats.
 * @param {any} chat @param {number} start @param {number} len
 */
export function fitChat(chat, start, len) {
  const inside = (/** @type {number} */ t) => t >= start && t < start + len;
  const shift = (/** @type {any} */ x, /** @type {string} */ k = 't') => ({ ...x, [k]: Math.round((x[k] - start) * 1000) / 1000 });
  const story = chat.story ? {
    ...chat.story,
    moments: (chat.story.moments || []).filter((/** @type {any} */ m) => inside(m.t)).map((/** @type {any} */ m) => shift(m)),
    acts: (chat.story.acts || []).filter((/** @type {any} */ a) => a.t1 > start && a.t0 < start + len).map((/** @type {any} */ a) => ({ ...a, t0: Math.max(0, a.t0 - start), t1: Math.min(len, a.t1 - start) })),
  } : undefined;
  const plan = chat.plan ? { ...chat.plan, bits: (chat.plan.bits || []).map((/** @type {any} */ b) => ({ ...b, beats: (b.beats || []).filter((/** @type {any} */ x) => inside(x.t)).map((/** @type {any} */ x) => shift(x)) })) } : undefined;
  return {
    ...chat, duration: len, story, plan,
    messages: chat.messages.filter((/** @type {any} */ m) => inside(m.t)).map((/** @type {any} */ m) => shift(m)),
    pinned: (chat.pinned || []).filter((/** @type {any} */ p) => p.t_end > start && p.t_start < start + len)
      .map((/** @type {any} */ p) => ({ ...p, t_start: Math.max(0, p.t_start - start), t_end: Math.min(len, p.t_end - start) })),
  };
}
