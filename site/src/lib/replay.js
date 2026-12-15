// @ts-check
// YouTube Premiere chat replay (*.live_chat.json from yt-dlp, one JSON object per line).
// Mirrors slopchat/community.py parse_youtube_replay.

/** @typedef {{ name: string, text: string, t: number }} ReplayMessage */

/** @param {unknown} s */
const clean = (s) => String(s).replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 200);
/** @param {unknown} s */
const handle = (s) => (String(s || '').replace(/[^\w.\- ]/gu, '').trim().replace(/ /g, '_').slice(0, 22) || 'viewer');

/**
 * @param {string} raw     the file's text
 * @param {number} [offset] seconds added to every message (the replay's start on the video)
 * @returns {ReplayMessage[]}
 */
export function parseLiveChat(raw, offset = 0) {
  /** @type {ReplayMessage[]} */
  const out = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let d; try { d = JSON.parse(line); } catch { continue; }
    const act = d.replayChatItemAction || {};
    const t = Number(act.videoOffsetTimeMsec ?? -1) / 1000 + offset;
    for (const a of act.actions || []) {
      const item = a.addChatItemAction?.item || {};
      const r = item.liveChatTextMessageRenderer || item.liveChatPaidMessageRenderer;
      if (!r) continue;
      const text = clean((r.message?.runs || []).map((/** @type {any} */ run) => 'text' in run ? run.text : (run.emoji?.isCustomEmoji ? '' : run.emoji?.emojiId || '')).join(''));
      if (text) out.push({ name: handle(r.authorName?.simpleText), text, t: Math.max(0, Math.round(t * 1000) / 1000) });
    }
  }
  return out;
}
