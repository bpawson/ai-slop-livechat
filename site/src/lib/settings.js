// @ts-check
// Make's chat settings -> what the server whitelists (server/API.md, settings.chat).

/** The chat keys the server accepts (server/app/engine.py ALLOWED_SETTINGS + CHOICES). */
export const CHAT_KEYS = Object.freeze(['density', 'filler', 'crowd_size', 'reaction_delay', 'typing_cps', 'stream_delay', 'streamer',
  'pronouns', 'extra', 'spam_waves', 'seed',
  // chat engine v2. Make sends the whole room as shown: the crowd's own starting room (its style "defaults")
  // for anything you didn't change
  'audience', 'regulars', 'humor', 'helpfulness', 'callbacks', 'arcs', 'events', 'language', 'safety',
  'wordiness', 'names']); // line length 0-1 (a crowd default, like humor) and anyone | creator_only

/**
 * Keeps only the keys the server knows; strings are trimmed, null and undefined are dropped.
 * @param {Record<string, unknown>} [ui]
 * @returns {{ chat: Record<string, unknown> }}
 */
export function toServerSettings(ui = {}) {
  /** @type {Record<string, unknown>} */
  const chat = {};
  for (const k of CHAT_KEYS) {
    const v = ui[k];
    if (v !== undefined && v !== null) chat[k] = typeof v === 'string' ? v.trim() : v;
  }
  return { chat };
}
