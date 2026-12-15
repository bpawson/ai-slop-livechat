// @ts-check
// After a chat is written: saving your edits as a new version (free), having the AI redo one part of it, and the
// watch page that plays your YouTube video with the chat beside it (server/app/editor.py, server/app/watch.py).

/** @typedef {import('./http.js').Request} Request */

/** Only the editable parts go to the server; the metadata always comes from the source generation. @param {any} chat */
export const editable = (chat) => ({ crowd: chat.crowd, messages: chat.messages, pinned: chat.pinned || [] });

/** @param {string} id */
const enc = (id) => encodeURIComponent(id);

/** @param {Request} req */
export const editRoutes = (req) => ({
  /**
   * Saves an edited chat as a new generation; auto updates the latest autosave in place. -> {generation, job}
   * @param {string} jobId @param {number} generation the one the edits started from @param {any} chat @param {boolean} [auto]
   */
  saveChat: (jobId, generation, chat, auto = false) => req('POST', `/api/jobs/${enc(jobId)}/chat`, { json: { generation, chat: editable(chat), auto } }),
  /**
   * Rewrites [t0, t1) of a generation with the cached analysis; real viewers' and your own lines stay.
   * -> {generation, minutes_charged, job}. The demo also needs the chat being edited (the third argument).
   * @param {string} jobId @param {{ generation: number, t0: number, t1: number, style?: string, settings?: object }} body
   * @param {any} [_chat]
   */
  regenerateWindow: (jobId, body, _chat) => req('POST', `/api/jobs/${enc(jobId)}/regenerate-window`, { json: body }),

  // ---- watch pages (/w/{slug}) ----
  /** -> {pages, used, limit} */
  published: () => req('GET', '/api/published'),
  /** body: {youtube_url, title, offset_s, layout: side|overlay, overlay, generation} -> {page, slug, url} @param {string} jobId @param {object} body */
  publish: (jobId, body) => req('POST', `/api/jobs/${enc(jobId)}/publish`, { json: body }),
  /** @param {string} slug @param {object} body -> {page} */
  updatePublished: (slug, body) => req('PUT', `/api/published/${enc(slug)}`, { json: body }),
  /** @param {string} slug */
  unpublish: (slug) => req('DELETE', `/api/published/${enc(slug)}`),
});
