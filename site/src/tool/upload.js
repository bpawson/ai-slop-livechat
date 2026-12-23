// @ts-check
// Sending your video's parts to the server, per the upload plan createJob hands back. The video file never leaves
// the device: only 512 px JPEG frames and 16 kHz mono audio go up. First the audio is listened to on the device for
// sudden loud moments, a few extra frames are grabbed there (fast eliminations fall between regular frames); the
// extras are optional and go last, so they never use upload room the audio needs (v1 app.js runNew).
// The media functions are passed in, so the order of requests is unit-tested without a browser.

/**
 * @typedef {object} Media  src/lib/media (or a test double)
 * @property {(file: Blob, info: any, plan: any, o: { signal?: AbortSignal, duration: number }) => Promise<{ times: number[] }>} adaptiveTimes
 * @property {(file: Blob, times: number[], o: { width?: number, maxBytes?: number, signal?: AbortSignal }) => AsyncIterable<{ t: number, blob: Blob }>} frames
 * @property {(file: Blob, segs: any[], format: string, path: any, o: { signal?: AbortSignal, onProgress?: (seg: number, p: number) => void }) => AsyncIterable<{ seg: number, blob: Blob }>} audioSegments
 *
 * @typedef {object} Progress  what the step 3 list shows as it goes
 * @property {() => void} [listening]
 * @property {(f: { t: number, blob: Blob }, o: { loud: boolean, k: number, total: number }) => void} [frame]
 * @property {(sent: number, total: number, what: string) => void} [sending]
 */

/**
 * @param {{ api: any, media: Media, file: Blob, job: any, probe: any, duration: number, listen: boolean, signal?: AbortSignal, show?: Progress }} o
 * @returns {Promise<{ frames: number, extras: number, audio: number }>}
 */
export async function uploadParts({ api, media, file, job, probe, duration, listen, signal, show = {} }) {
  const plan = job.upload, cap = plan.max_request_bytes || 10e6;
  show.listening?.();
  const { times } = await media.adaptiveTimes(file, probe, plan.frames, { signal, duration });
  const nRegular = plan.frames.timestamps.length, nAudio = listen && plan.audio.required ? plan.audio.segments.length : 0;
  const total = times.length + nAudio;
  let sent = 0;
  /** @type {Promise<any>[]} */ const pending = [];
  /** @type {{ t: number, blob: Blob }[]} */ const extras = [];
  /** @type {{ t: number, blob: Blob }[]} */ let batch = [];
  let size = 0;
  const bump = (/** @type {number} */ n, /** @type {string} */ what) => { sent += n; show.sending?.(sent, total, what); };
  /** Frames go up 40 at a time, well under the request cap; three requests in flight at most. */
  const flush = (optional = false) => {
    if (!batch.length) return;
    const b = batch; batch = []; size = 0;
    pending.push(api.uploadFrames(job.id, b, signal).then(() => bump(b.length, 'snapshots'), (/** @type {any} */ e) => {
      if (!optional || e?.name === 'AbortError') throw e;
      bump(b.length, 'snapshots'); // the extras are a bonus: the analysis works without them
    }));
  };
  const add = (/** @type {{ t: number, blob: Blob }} */ f, optional = false) => {
    batch.push(f); size += f.blob.size;
    if (batch.length >= 40 || size > cap * 0.6) flush(optional);
  };
  let k = 0;
  for await (const f of media.frames(file, times, { width: plan.frames.width || 512, maxBytes: plan.frames.max_frame_bytes, signal })) {
    if (k++ < nRegular) add(f); else extras.push(f);
    show.frame?.(f, { loud: k > nRegular, k, total: times.length });
    if (pending.length > 2) await pending.shift();
  }
  flush();
  if (nAudio) {
    for await (const a of media.audioSegments(file, plan.audio.segments, plan.audio.format, probe.audioPath, { signal,
      onProgress: (_seg, p) => show.sending?.(sent, total, `the sound, ${Math.round(p * 100)}%`) })) {
      if (a.blob.size > cap) throw new Error(`Part ${a.seg + 1} of the sound is too big to send (${Math.round(a.blob.size / 1e6)} MB).`);
      pending.push(api.uploadAudio(job.id, a.seg, a.blob, signal).then(() => bump(1, 'the sound')));
      if (pending.length > 2) await pending.shift();
    }
  }
  for (const f of extras) add(f, true);
  flush(true);
  await Promise.all(pending);
  return { frames: nRegular, extras: extras.length, audio: nAudio };
}

/**
 * The createJob body for this video and these choices.
 * @param {{ duration: number, width: number, height: number, name: string, probe: any, analysis: { interval: number, context: string, listen: boolean },
 *   settings: any, style: { name: string, custom_id: number | null }, real: any }} o
 */
export function jobBody({ duration, width, height, name, probe, analysis, settings, style, real }) {
  const audio = analysis.listen && probe.hasAudio;
  return {
    duration_s: Math.round(duration * 1000) / 1000, interval: analysis.interval, context: (analysis.context || '').trim() || 'gameplay recording',
    settings, has_audio: audio, audio_format: (audio && probe.audioFormat) || 'webm', width, height,
    title: name.replace(/\.[^.]+$/, '').slice(0, 120), real,
    ...(style.custom_id ? { custom_style_id: style.custom_id } : { style: style.name }),
  };
}
