// @ts-check
// Making a chat: crowd styles, jobs, the browser-side uploads (frames + audio), generations, chat.json,
// and the YouTube Premiere replay. The upload plan itself comes from createJob (see media/).

/** @typedef {import('./http.js').Request} Request */
/** @typedef {{ t: number, blob: Blob }} Frame */

/** @param {Request} req */
export const jobRoutes = (req) => ({
  /** -> {presets, custom, custom_limit, can_create_custom} */
  styles: () => req('GET', '/api/styles'),
  /** @param {object} s */
  createCustomStyle: (s) => req('POST', '/api/styles/custom', { json: s }),
  /** @param {number | string} id @param {object} s */
  updateCustomStyle: (id, s) => req('PUT', `/api/styles/custom/${id}`, { json: s }),
  /** @param {number | string} id */
  deleteCustomStyle: (id) => req('DELETE', `/api/styles/custom/${id}`),

  /**
   * body: {duration_s, interval, context, settings, style|custom_style_id, has_audio, audio_format, width, height,
   * title, real: {source: none|post|unused, post_id?, replay?}} -> the job plus its upload plan
   * @param {object} body
   */
  createJob: (body) => req('POST', '/api/jobs', { json: body }),
  /** @param {string} id @param {number} seg @param {Blob} blob @param {AbortSignal} [signal] */
  uploadAudio: (id, seg, blob, signal) => req('PUT', `/api/jobs/${id}/audio/${seg}`,
    { body: blob, headers: { 'Content-Type': blob.type || 'application/octet-stream' }, signal }),
  /** @param {string} id @param {Frame[]} frames @param {AbortSignal} [signal] */
  uploadFrames: (id, frames, signal) => {
    const fd = new FormData();
    frames.forEach((f, i) => fd.append('files', f.blob, `f${i}.jpg`));
    fd.append('timestamps', JSON.stringify(frames.map((f) => f.t)));
    return req('POST', `/api/jobs/${id}/frames`, { body: fd, signal });
  },
  /** @param {string} id */
  startJob: (id) => req('POST', `/api/jobs/${id}/start`),
  /** @param {string} id -> the job, with `peek` (what the worker is doing) while it runs */
  getJob: (id) => req('GET', `/api/jobs/${id}`),
  listJobs: (limit = 50) => req('GET', `/api/jobs?limit=${limit}`),
  /** @param {string} id */
  deleteJob: (id) => req('DELETE', `/api/jobs/${id}`),
  /** @param {string} id @param {number} [generation] the latest finished one when left out */
  chatJson: (id, generation) => req('GET', `/api/jobs/${id}/chat.json${generation ? `?generation=${generation}` : ''}`),
  /** body: {style|custom_style_id, settings, real: {source, post_id?, replay?}} @param {string} id @param {object} body */
  generate: (id, body) => req('POST', `/api/jobs/${id}/generate`, { json: body }),
  /**
   * A YouTube Premiere / live replay (yt-dlp *.live_chat.json, up to 20 MB), shifted by offset seconds onto the video.
   * @param {string} id @param {Blob} file @param {number} [offset]
   */
  uploadReplay: (id, file, offset = 0) => req('PUT', `/api/jobs/${id}/replay?offset_s=${encodeURIComponent(offset)}`,
    { body: file, headers: { 'Content-Type': 'application/json' } }),
  /** @param {string} id */
  deleteReplay: (id) => req('DELETE', `/api/jobs/${id}/replay`),
});

/**
 * The regular frame timestamps for a video. Mirrors slopchat.analyze.sample_times (the demo uses it;
 * the server's upload plan wins for real jobs).
 * @param {number} duration seconds
 * @param {number} interval seconds between frames
 * @returns {number[]}
 */
export function sampleTimes(duration, interval) {
  const n = Math.max(1, Math.floor(duration / interval) + ((duration % interval) > interval * 0.4 ? 1 : 0));
  return Array.from({ length: n }, (_, k) => Math.round(Math.min(duration - 0.05, (k + 0.5) * interval) * 100) / 100);
}
