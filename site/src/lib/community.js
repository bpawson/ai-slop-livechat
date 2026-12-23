// @ts-check
// Community: the public drop page and watch page, the creator's profile, posts and comment queue, and the integrations
// that feed that queue (Discord, YouTube comments, paste, a webhook). Every source lands in the same
// queue, tagged with `source`.

/** @typedef {import('./http.js').Request} Request */

/** @param {string} h */
const enc = (h) => encodeURIComponent(h);

/** @param {Request} req */
export const communityRoutes = (req) => ({
  // ---- the public drop page (/c/{handle}) ----
  /** @param {string} handle -> {profile, posts, approved_count, general_approved_count, comments?} */
  publicPage: (handle) => req('GET', `/api/public/${enc(handle)}`),
  /** @param {string} handle -> a proof-of-work challenge {token, difficulty, min_wait_ms, expires_in, algorithm} */
  challenge: (handle) => req('GET', `/api/public/${enc(handle)}/challenge`),
  /** body: {name<=22, text<=180, post_id?, challenge, nonce, website: ""} (website is the honeypot) @param {string} handle @param {object} body */
  postComment: (handle, body) => req('POST', `/api/public/${enc(handle)}/comments`, { json: body }),

  // ---- the public watch page (/w/{slug}) ----
  /** @param {string} slug -> {title, youtube_id, offset_s, layout, overlay, creator, chat, made_with_url, ...} */
  publicWatch: (slug) => req('GET', `/api/public/watch/${enc(slug)}`),

  // ---- the creator's side ----
  /** -> {profile|null, suggested_handle} */
  profile: () => req('GET', '/api/creator/profile'),
  /** @param {object} p -> {profile} */
  saveProfile: (p) => req('PUT', '/api/creator/profile', { json: p }),
  posts: () => req('GET', '/api/creator/posts'),
  /** @param {object} p */
  createPost: (p) => req('POST', '/api/creator/posts', { json: p }),
  /** @param {number} id @param {object} p */
  updatePost: (id, p) => req('PUT', `/api/creator/posts/${id}`, { json: p }),
  /** @param {number} id */
  deletePost: (id) => req('DELETE', `/api/creator/posts/${id}`),
  /** @param {string} [status] pending | approved | rejected | all @param {Record<string, string | number | boolean>} [extra] */
  comments: (status = 'pending', extra = {}) =>
    req('GET', `/api/creator/comments?${new URLSearchParams(/** @type {Record<string, string>} */ (/** @type {unknown} */ ({ status, limit: 100, ...extra })))}`),
  /** @param {number[]} ids @param {'approve' | 'reject' | 'delete'} action */
  decideComments: (ids, action) => req('POST', '/api/creator/comments/decide', { json: { ids, action } }),
  /** Blocks the Discord / YouTube authors of these comments. @param {number[]} ids */
  blockAuthors: (ids) => req('POST', '/api/creator/comments/block', { json: { ids } }),

  // ---- integrations ----
  integrations: () => req('GET', '/api/creator/integrations'),
  discordInfo: () => req('GET', '/api/integrations/discord/info'),
  /** -> {code, expires_at, command} */
  discordLinkCode: () => req('POST', '/api/creator/integrations/discord/link-code'),
  /** @param {{ restrict_channel?: boolean, label?: string }} s */
  discordSettings: (s) => req('PUT', '/api/creator/integrations/discord', { json: s }),
  discordUnlink: () => req('DELETE', '/api/creator/integrations/discord'),
  /** @param {{ url: string, post_id?: number | null }} body */
  youtubeImport: (body) => req('POST', '/api/creator/integrations/youtube/import', { json: body }),
  /** @param {{ text: string, format?: string, post_id?: number | null }} body */
  pasteImport: (body) => req('POST', '/api/creator/integrations/paste', { json: body }),
  /** Creates or rotates the webhook; the token is shown once. */
  webhookCreate: () => req('POST', '/api/creator/integrations/webhook'),
  webhookRevoke: () => req('DELETE', '/api/creator/integrations/webhook'),
  clearBlocks: () => req('DELETE', '/api/creator/integrations/blocks'),
});
