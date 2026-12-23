// @ts-check
// The pinned comment for YouTube: every real viewer comment in a chat, one per line, with the moment it comes up on
// screen as m:ss (YouTube turns those into links to that moment) and the viewer's name. The times are chat.json's,
// so they already carry the stream delay viewers see; `offset` moves them to the YouTube video's clock when the chat
// starts later in it (a watch page's offset). Kept under YouTube's 10,000-character limit: past it, "and N more".
// Make step 5, Community's Videos and the watch page all build it here.

export const YT_COMMENT_MAX = 10_000;
export const SHOUT_HEAD = 'Your comments in this video ✅';
/** What the creator does with it, said once. */
export const SHOUT_HOW = "Paste it as a comment on the video, then press ⋮ and Pin. YouTube doesn't let apps post or pin comments, so this part is yours.";

/** Seconds on the video's clock -> "0:42", "12:05", "1:02:05": the second it shows, rounded down, so a click lands just before it. @param {number} t */
export function stamp(t) {
  const s = Math.max(0, Math.floor(t || 0)), hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = String(s % 60).padStart(2, '0');
  return hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
}

/** @param {any} m @param {Record<string, string>} roles */
const isReal = (m, roles) => m.kind === 'real' || roles[m.user] === 'real';

/**
 * @param {any} chat  chat.json
 * @param {{ offset?: number, max?: number }} [o]  offset: where the chat's 0:00 falls in the YouTube video
 * @returns {{ text: string, lines: number, more: number }}  text is '' when no real viewer is in the chat
 */
export function shoutout(chat, { offset = 0, max = YT_COMMENT_MAX } = {}) {
  /** @type {Record<string, string>} */ const roles = Object.fromEntries((chat?.crowd || []).map((/** @type {any} */ u) => [u.name, u.role]));
  const reals = (chat?.messages || []).filter((/** @type {any} */ m) => typeof m.t === 'number' && isReal(m, roles))
    .map((/** @type {any} */ m) => ({ t: m.t + offset, replay: m.source === 'replay', line: `${stamp(m.t + offset)} ${m.user}: ${String(m.text).replace(/\s+/g, ' ').trim()}` }));
  if (!reals.length) return { text: '', lines: 0, more: 0 };
  const whole = [SHOUT_HEAD, ...[...reals].sort((a, b) => a.t - b.t).map((r) => r.line)].join('\n');
  if (whole.length <= max) return { text: whole, lines: reals.length, more: 0 };
  // when they don't all fit, the comments left before the video come first; a Premiere's own chat replay after them
  const order = [...reals].sort((a, b) => Number(a.replay) - Number(b.replay) || a.t - b.t);
  const room = max - SHOUT_HEAD.length - `\nand ${reals.length} more`.length;
  const kept = [];
  let used = 0;
  for (const r of order) {
    if (used + 1 + r.line.length > room) break;
    kept.push(r); used += 1 + r.line.length;
  }
  kept.sort((a, b) => a.t - b.t);
  const more = reals.length - kept.length;
  return { text: [SHOUT_HEAD, ...kept.map((r) => r.line), ...(more ? [`and ${more} more`] : [])].join('\n'), lines: kept.length, more };
}
