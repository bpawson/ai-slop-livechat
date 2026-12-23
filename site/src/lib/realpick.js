// @ts-check
// Which queued comments go into a chat, picked the way the server picks them (server/app/community.py select_real
// and REAL_ORDERS): the approved ones not used yet (or one post's, used or not), the oldest first or the most-liked
// first, up to `count` and the plan's cap. Comments without likes (drop page, Discord, webhook, a plain paste) come
// after every liked one, newest first. server/tests/data/real_pick_cases.json holds both sides to it.

/** No plan weaves more queued comments than this into one chat (the server's limit too). */
export const REAL_MAX = 5000;

/** @typedef {{ id: number, status: string, likes?: number | null, used_at?: number | null, post_id?: number | null }} Queued */
/** @typedef {{ source?: string, post_id?: number | null, order?: string, count?: number | null }} RealOpts */

const unliked = (/** @type {Queued} */ c) => (c.likes ?? null) === null;
/** @param {Queued} a @param {Queued} b */
const byLikes = (a, b) => Number(unliked(a)) - Number(unliked(b)) || (b.likes ?? 0) - (a.likes ?? 0) || b.id - a.id;

/**
 * @template {Queued} T
 * @param {T[]} comments  every comment the creator has
 * @param {RealOpts | null | undefined} opts  what Make sent (source unused | post | none)
 * @param {number | 'unlimited'} cap  the plan's real_comments
 * @returns {T[]} the ones that go in, in that order
 */
export function pickReal(comments, opts, cap) {
  if (!opts || (opts.source !== 'unused' && opts.source !== 'post')) return [];
  const most = Math.min(cap === 'unlimited' ? REAL_MAX : cap, opts.count || REAL_MAX, REAL_MAX);
  return comments.filter((c) => c.status === 'approved' && (opts.source === 'post' ? c.post_id === opts.post_id : !c.used_at))
    .sort(opts.order === 'liked' ? byLikes : (a, b) => a.id - b.id).slice(0, most);
}
