// @ts-check
// Audio for the upload plan: 16 kHz mono segments, Opus in WebM where the browser can encode it, else PCM16
// WAV. Mediabunny (WebCodecs) streams the file; browsers without audio WebCodecs fall back to decoding the
// whole file with Web Audio (fine for short clips; guarded by MAX_DECODE_BYTES).

import { loadMediabunny, loadMediabunnyWrite, hasAudioCodecs } from './mediabunny.js';
import { abortErr } from './frames.js';

/**
 * @typedef {object} Probe
 * @property {number} duration
 * @property {number} width
 * @property {number} height
 * @property {boolean} hasAudio
 * @property {'webm' | 'wav' | null} audioFormat
 * @property {'mediabunny' | 'decode' | null} audioPath
 * @typedef {{ seg: number, start: number, duration: number }} Segment
 * @typedef {(seg: number, progress: number) => void} OnProgress
 */

/**
 * What the file holds and how its audio will be read.
 * @param {Blob} file
 * @param {HTMLVideoElement & { mozHasAudio?: boolean, audioTracks?: { length: number }, webkitAudioDecodedByteCount?: number }} videoEl
 *   a <video> that has loaded the file's metadata
 * @returns {Promise<Probe>}
 */
export async function probe(file, videoEl) {
  /** @type {Probe} */
  const info = { duration: videoEl.duration, width: videoEl.videoWidth, height: videoEl.videoHeight, hasAudio: true, audioFormat: null, audioPath: null };
  try {
    const MB = await loadMediabunny();
    const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.FORMATS });
    const track = await input.getPrimaryAudioTrack();
    if (!track) { info.hasAudio = false; return info; }
    if (hasAudioCodecs() && await track.canDecode()) {
      info.audioPath = 'mediabunny';
      const opus = await MB.canEncodeAudio('opus', { numberOfChannels: 1, sampleRate: 16000, bitrate: 32000 }).catch(() => false);
      info.audioFormat = opus ? 'webm' : 'wav';
      return info;
    }
  } catch (e) {
    console.warn('mediabunny probe failed, falling back to decodeAudioData', e);
  }
  // Fallback: decode the whole file with Web Audio.
  info.audioPath = 'decode';
  info.audioFormat = 'wav';
  if (typeof videoEl.mozHasAudio === 'boolean') info.hasAudio = videoEl.mozHasAudio;
  else if (videoEl.audioTracks) info.hasAudio = videoEl.audioTracks.length > 0;
  else if (typeof videoEl.webkitAudioDecodedByteCount === 'number') info.hasAudio = true; // can't tell yet; decode will check
  return info;
}

/**
 * Yields {seg, blob} for each plan segment, encoded as `format` (webm Opus or wav PCM16), 16 kHz mono.
 * @param {Blob} file @param {Segment[]} segments @param {'webm' | 'wav'} format @param {Probe['audioPath']} path
 * @param {{ signal?: AbortSignal, onProgress?: OnProgress }} [options]
 * @returns {AsyncGenerator<{ seg: number, blob: Blob }>}
 */
export async function* audioSegments(file, segments, format, path, { signal, onProgress } = {}) {
  if (path === 'mediabunny') yield* viaMediabunny(file, segments, format, signal, onProgress);
  else yield* viaDecode(file, segments, signal, onProgress);
}

/** @param {Blob} file @param {Segment[]} segments @param {'webm' | 'wav'} format @param {AbortSignal} [signal] @param {OnProgress} [onProgress] */
async function* viaMediabunny(file, segments, format, signal, onProgress) {
  const MB = await loadMediabunnyWrite();
  const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.FORMATS });
  try {
    for (const s of segments) {
      if (signal?.aborted) throw abortErr();
      const target = new MB.BufferTarget();
      const output = new MB.Output({ format: format === 'wav' ? new MB.WavOutputFormat() : new MB.WebMOutputFormat(), target });
      const conv = await MB.Conversion.init({
        input, output, tracks: 'primary', showWarnings: false,
        video: { discard: true },
        audio: format === 'wav'
          ? { numberOfChannels: 1, sampleRate: 16000, codec: 'pcm-s16', forceTranscode: true }
          : { numberOfChannels: 1, sampleRate: 16000, codec: 'opus', bitrate: 32000, forceTranscode: true },
        trim: { start: s.start, end: s.start + s.duration },
      });
      if (!conv.isValid) throw new Error("Couldn't convert this file's audio: " + conv.discardedTracks.map((d) => d.reason).join(', '));
      const onAbort = () => conv.cancel();
      signal?.addEventListener('abort', onAbort);
      conv.onProgress = (p) => onProgress?.(s.seg, p);
      try { await conv.execute(); } finally { signal?.removeEventListener('abort', onAbort); }
      if (signal?.aborted) throw abortErr();
      yield { seg: s.seg, blob: new Blob([/** @type {ArrayBuffer} */ (target.buffer)], { type: format === 'wav' ? 'audio/wav' : 'audio/webm' }) };
    }
  } finally { /** @type {any} */ (input).dispose?.(); }
}

const MAX_DECODE_BYTES = 700 * 1024 * 1024;
/** @type {{ file: Blob, promise: Promise<AudioBuffer> } | null} */
let decodedCache = null;

/**
 * One whole-file decode shared by the loudness pass and the audio segments (the fallback path decodes
 * everything at once).
 * @param {Blob} file
 * @returns {Promise<AudioBuffer>}
 */
export function decodeWhole(file) {
  if (decodedCache?.file === file) return decodedCache.promise;
  const promise = (async () => {
    if (file.size > MAX_DECODE_BYTES) throw new Error("This browser can't stream-decode this file's audio and it's too big to decode at once. Use Chrome or Edge, or convert it to MP4 (H.264 + AAC).");
    const g = /** @type {any} */ (globalThis);
    const AC = g.AudioContext || g.webkitAudioContext;
    const ctx = new AC();
    try { return await ctx.decodeAudioData(await file.arrayBuffer()); }
    catch { throw new Error("Couldn't decode this file's audio in this browser. Try Chrome/Edge or an MP4 (H.264 + AAC)."); }
    finally { ctx.close?.(); }
  })();
  decodedCache = { file, promise };
  promise.catch(() => { if (decodedCache?.promise === promise) decodedCache = null; });
  return promise;
}

/** @param {Blob} file @param {Segment[]} segments @param {AbortSignal} [signal] @param {OnProgress} [onProgress] */
async function* viaDecode(file, segments, signal, onProgress) {
  let decoded;
  try { decoded = await decodeWhole(file); } finally { decodedCache = null; } // segments are the last user: free it after
  for (const s of segments) {
    if (signal?.aborted) throw abortErr();
    const len = Math.max(1, Math.round(s.duration * 16000));
    const off = new OfflineAudioContext(1, len, 16000);
    const src = off.createBufferSource();
    src.buffer = decoded; src.connect(off.destination);
    src.start(0, s.start, s.duration);
    const buf = await off.startRendering();
    onProgress?.(s.seg, 1);
    yield { seg: s.seg, blob: wav16(buf.getChannelData(0), 16000) };
  }
}

/**
 * Mono PCM16 WAV from float samples in [-1, 1] (clipped outside it).
 * @param {ArrayLike<number>} samples @param {number} rate
 * @returns {Blob}
 */
export function wav16(samples, rate) {
  const n = samples.length, buf = new ArrayBuffer(44 + n * 2), d = new DataView(buf);
  /** @param {number} o @param {string} s */
  const str = (o, s) => [...s].forEach((c, i) => d.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); d.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true); d.setUint32(24, rate, true);
  d.setUint32(28, rate * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); str(36, 'data'); d.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) { const x = Math.max(-1, Math.min(1, samples[i])); d.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true); }
  return new Blob([buf], { type: 'audio/wav' });
}
