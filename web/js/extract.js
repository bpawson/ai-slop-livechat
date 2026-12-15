// In-browser extraction per the server's upload plan. The video file never leaves the device:
// only 512px JPEG frames and 16 kHz mono audio segments are uploaded.
import { loadMediabunny, hasAudioCodecs } from "./mb.js";

const abortErr = () => new DOMException("Cancelled", "AbortError");

// ---------- probe ----------
// -> {duration, width, height, hasAudio, audioFormat: "webm"|"wav"|null, audioPath: "mediabunny"|"decode"|null}
export async function probe(file, videoEl) {
  const info = { duration: videoEl.duration, width: videoEl.videoWidth, height: videoEl.videoHeight, hasAudio: true, audioFormat: null, audioPath: null };
  try {
    const MB = await loadMediabunny();
    const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
    const track = await input.getPrimaryAudioTrack();
    if (!track) { info.hasAudio = false; return info; }
    if (hasAudioCodecs() && await track.canDecode()) {
      info.audioPath = "mediabunny";
      const opus = await MB.canEncodeAudio("opus", { numberOfChannels: 1, sampleRate: 16000, bitrate: 32000 }).catch(() => false);
      info.audioFormat = opus ? "webm" : "wav";
      return info;
    }
  } catch (e) {
    console.warn("mediabunny probe failed, falling back to decodeAudioData", e);
  }
  // Fallback: decode the whole file with Web Audio (fine for short clips; guarded below).
  info.audioPath = "decode";
  info.audioFormat = "wav";
  if (typeof videoEl.mozHasAudio === "boolean") info.hasAudio = videoEl.mozHasAudio;
  else if (videoEl.audioTracks) info.hasAudio = videoEl.audioTracks.length > 0;
  else if (typeof videoEl.webkitAudioDecodedByteCount === "number") info.hasAudio = true; // can't tell yet; decode will check
  return info;
}

// ---------- frames ----------
// Seeks a private <video> to each timestamp and grabs a 512px-wide JPEG. Yields {t, blob} in order.
export async function* frames(file, times, { width = 512, maxBytes = 400 * 1024, signal } = {}) {
  const url = URL.createObjectURL(file);
  const v = document.createElement("video");
  v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = url;
  try {
    await new Promise((res, rej) => {
      v.onloadeddata = res;
      v.onerror = () => rej(new Error("This browser can't decode the video for frame sampling."));
    });
    const w = Math.min(width, v.videoWidth), hgt = Math.max(2, Math.round((v.videoHeight / v.videoWidth) * w / 2) * 2);
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = hgt;
    const ctx = canvas.getContext("2d", { alpha: false });
    for (const t of times) {
      if (signal?.aborted) throw abortErr();
      await seek(v, Math.min(t, Math.max(0, v.duration - 0.05)));
      ctx.drawImage(v, 0, 0, w, hgt);
      let q = 0.82, blob;
      do { blob = await jpeg(canvas, q); q -= 0.15; } while (blob.size > maxBytes && q > 0.2);
      if (blob.size > maxBytes) throw new Error("A video frame came out too large to upload. Try a lower frame interval.");
      yield { t, blob };
    }
  } finally {
    v.removeAttribute("src"); v.load();
    URL.revokeObjectURL(url);
  }
}

// The server only accepts complete JPEGs (SOI ... EOI) that decode fully, so check the encoder really gave us one.
async function jpeg(canvas, q) {
  const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", q));
  if (!blob || blob.type !== "image/jpeg" || blob.size < 4) throw new Error("This browser couldn't encode a video frame as JPEG.");
  const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer()), tail = new Uint8Array(await blob.slice(-2).arrayBuffer());
  if (head[0] !== 0xff || head[1] !== 0xd8 || tail[0] !== 0xff || tail[1] !== 0xd9) throw new Error("A video frame didn't encode as a complete JPEG.");
  return blob;
}

function seek(v, t) {
  return new Promise((res, rej) => {
    const done = () => { clearTimeout(timer); v.removeEventListener("seeked", done); res(); };
    const timer = setTimeout(() => { v.removeEventListener("seeked", done); rej(new Error(`Seeking to ${t.toFixed(1)}s timed out.`)); }, 15000);
    v.addEventListener("seeked", done);
    v.currentTime = t;
  });
}

// ---------- audio ----------
// Yields {seg, blob} for each plan segment [{seg, start, duration}], encoded as `format` (webm Opus or wav PCM16), 16 kHz mono.
export async function* audioSegments(file, segments, format, path, { signal, onProgress } = {}) {
  if (path === "mediabunny") yield* viaMediabunny(file, segments, format, signal, onProgress);
  else yield* viaDecode(file, segments, signal, onProgress);
}

async function* viaMediabunny(file, segments, format, signal, onProgress) {
  const MB = await loadMediabunny();
  const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
  try {
    for (const s of segments) {
      if (signal?.aborted) throw abortErr();
      const target = new MB.BufferTarget();
      const output = new MB.Output({ format: format === "wav" ? new MB.WavOutputFormat() : new MB.WebMOutputFormat(), target });
      const conv = await MB.Conversion.init({
        input, output, tracks: "primary", showWarnings: false,
        video: { discard: true },
        audio: format === "wav"
          ? { numberOfChannels: 1, sampleRate: 16000, codec: "pcm-s16", forceTranscode: true }
          : { numberOfChannels: 1, sampleRate: 16000, codec: "opus", bitrate: 32000, forceTranscode: true },
        trim: { start: s.start, end: s.start + s.duration },
      });
      if (!conv.isValid) throw new Error("Couldn't convert this file's audio: " + conv.discardedTracks.map((d) => d.reason).join(", "));
      const onAbort = () => conv.cancel();
      signal?.addEventListener("abort", onAbort);
      conv.onProgress = (p) => onProgress?.(s.seg, p);
      try { await conv.execute(); } finally { signal?.removeEventListener("abort", onAbort); }
      if (signal?.aborted) throw abortErr();
      yield { seg: s.seg, blob: new Blob([target.buffer], { type: format === "wav" ? "audio/wav" : "audio/webm" }) };
    }
  } finally { input.dispose?.(); }
}

const MAX_DECODE_BYTES = 700 * 1024 * 1024;
// One whole-file decode shared by the peak pass and the audio segments (the fallback path decodes everything at once).
let decodedCache = null;
function decodeWhole(file) {
  if (decodedCache?.file === file) return decodedCache.promise;
  const promise = (async () => {
    if (file.size > MAX_DECODE_BYTES) throw new Error("This browser can't stream-decode this file's audio and it's too big to decode at once. Use Chrome or Edge, or convert it to MP4 (H.264 + AAC).");
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = new AC();
    try { return await ctx.decodeAudioData(await file.arrayBuffer()); }
    catch { throw new Error("Couldn't decode this file's audio in this browser. Try Chrome/Edge or an MP4 (H.264 + AAC)."); }
    finally { ctx.close?.(); }
  })();
  decodedCache = { file, promise };
  promise.catch(() => { if (decodedCache?.promise === promise) decodedCache = null; });
  return promise;
}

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

export function wav16(samples, rate) {
  const n = samples.length, buf = new ArrayBuffer(44 + n * 2), d = new DataView(buf);
  const str = (o, s) => [...s].forEach((c, i) => d.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); d.setUint32(4, 36 + n * 2, true); str(8, "WAVE"); str(12, "fmt ");
  d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true); d.setUint32(24, rate, true);
  d.setUint32(28, rate * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); str(36, "data"); d.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) { const x = Math.max(-1, Math.min(1, samples[i])); d.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true); }
  return new Blob([buf], { type: "audio/wav" });
}

// ---------- adaptive sampling ----------
// Fast events (an elimination, a jumpscare) can fall between two regular frames. The audio is decoded first, on the
// device (no upload, no cost), its sudden loud moments are found, and a few extra frames are grabbed there: at most
// +15% images, never closer than 0.6 s to another frame. Mirrors slopchat/analyze.py (find_peaks / extra_times):
// keep the constants and rules identical (tests/test_analysis_v2.py runs both on the same input).
export const LEVEL_STEP = 0.5, EXTRA_PERCENT = 15, EXTRA_OFFSETS = [0, -1, 1], EXTRA_MIN_GAP = 0.6, EXTRA_EDGE = 0.3,
  PEAK_JUMP_DB = 9, PEAK_GAP = 2.5;

const pct = (s, q) => s[Math.floor(q * (s.length - 1))];
const median = (v) => { const s = [...v].sort((a, b) => a - b), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
const r2 = (x) => Math.round(x * 100) / 100;

export const maxExtraFrames = (n) => (n <= 0 ? 0 : Math.max(1, Math.floor((EXTRA_PERCENT * n + 50) / 100)));

// dBFS per LEVEL_STEP window -> [[t, score]] strongest first (t = window centre), one per PEAK_GAP seconds.
export function findPeaks(db, step = LEVEL_STEP) {
  const vals = db.filter((v) => v > -90).sort((a, b) => a - b);
  if (vals.length < 4) return [];
  const p50 = pct(vals, 0.5), p90 = pct(vals, 0.9), floor = Math.max(p90, p50 + 6, -35);
  const back = Math.max(1, Math.round(2 / step)), cands = [];
  for (let i = 1; i < db.length; i++) {
    const jump = db[i] - median(db.slice(Math.max(0, i - back), i));
    if (jump >= PEAK_JUMP_DB && db[i] >= floor) cands.push([r2(jump + db[i] - p50), i]);
  }
  cands.sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  const gap = Math.ceil(PEAK_GAP / step - 1e-9), blocked = new Uint8Array(db.length), out = [];
  for (const [score, i] of cands) {
    if (blocked[i]) continue;
    out.push([r2(i * step + step / 2), score]);
    for (let j = Math.max(0, i - gap + 1); j < Math.min(db.length, i + gap); j++) blocked[j] = 1;
  }
  return out;
}

// Quick-look timestamps: one look at each peak, then 1 s before, then 1 s after, while the budget lasts.
export function extraTimes(base, peaks, maxExtra) {
  if (!base.length || maxExtra <= 0 || !peaks.length) return [];
  const taken = [...base].sort((a, b) => a - b), last = taken[taken.length - 1], chosen = [];
  const pts = peaks.map((p) => (Array.isArray(p) ? p[0] : p));
  for (const off of EXTRA_OFFSETS) {
    for (const p of pts) {
      if (chosen.length >= maxExtra) return chosen.sort((a, b) => a - b);
      const c = r2(p + off);
      if (c < 0.05 || c > last - EXTRA_EDGE) continue;
      let k = 0;
      while (k < taken.length && taken[k] < c) k++;
      const near = Math.min(k > 0 ? Math.abs(taken[k - 1] - c) : 1e9, k < taken.length ? Math.abs(taken[k] - c) : 1e9);
      if (near < EXTRA_MIN_GAP) continue;
      taken.splice(k, 0, c);
      chosen.push(c);
    }
  }
  return chosen.sort((a, b) => a - b);
}

// Loudness of the file's audio, dBFS per LEVEL_STEP (mono mix). Stops after `budgetMs` (long files: the start only).
export async function audioLevels(file, probe, { signal, budgetMs = 20000 } = {}) {
  if (!probe?.hasAudio) return null;
  const sums = [], counts = [];
  let per = 0;
  const add = (planes, n, rate, start) => { // sum of squares of the mono mix, per window
    per = rate * LEVEL_STEP;
    const ch = planes.length, at = start * rate;
    let w = Math.floor(at / per), next = (w + 1) * per - at, acc = 0, cnt = 0;
    const flush = () => { sums[w] = (sums[w] || 0) + acc; counts[w] = (counts[w] || 0) + cnt; acc = 0; cnt = 0; };
    for (let j = 0; j < n; j++) {
      if (j >= next) { flush(); w++; next = (w + 1) * per - at; }
      let x = planes[0][j];
      for (let c = 1; c < ch; c++) x += planes[c][j];
      if (ch > 1) x /= ch;
      acc += x * x; cnt++;
    }
    if (cnt) flush();
  };
  const t0 = performance.now();
  if (probe.audioPath === "mediabunny") {
    const MB = await loadMediabunny();
    const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
    try {
      const track = await input.getPrimaryAudioTrack();
      if (!track || !(await track.canDecode())) return null;
      for await (const s of new MB.AudioSampleSink(track).samples()) {
        try {
          if (signal?.aborted) throw abortErr();
          const n = s.numberOfFrames, planes = [];
          for (let c = 0; c < s.numberOfChannels; c++) {
            const p = new Float32Array(n);
            s.copyTo(p, { planeIndex: c, format: "f32-planar" });
            planes.push(p);
          }
          add(planes, n, s.sampleRate, Math.max(0, s.timestamp));
        } finally { s.close(); }
        if (performance.now() - t0 > budgetMs) break;
      }
    } finally { input.dispose?.(); }
  } else {
    const buf = await decodeWhole(file);
    if (signal?.aborted) throw abortErr();
    const planes = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c));
    add(planes, buf.length, buf.sampleRate, 0);
  }
  const out = [];
  if (sums.length && (counts[sums.length - 1] || 0) < per / 4) sums.length -= 1; // a sliver of a tail window
  for (let w = 0; w < sums.length; w++) {
    const ms = counts[w] ? sums[w] / counts[w] : 0;
    out.push(ms > 0 ? Math.round(Math.max(-96, 10 * Math.log10(ms)) * 10) / 10 : -96);
  }
  return out.length ? out : null;
}

// Upload plan frames -> {times: regular timestamps then the extras, extra: how many extras, ms}. Never throws: if
// the audio can't be decoded (or the server didn't offer extras) it's just the regular timestamps.
export async function adaptiveTimes(file, probe, framesPlan, { signal, duration = 0 } = {}) {
  const base = framesPlan.timestamps, max = Math.min(framesPlan.extra?.max || 0, maxExtraFrames(base.length));
  const t0 = performance.now();
  if (!max || !probe?.hasAudio) return { times: base, extra: 0, ms: 0 };
  try {
    const budgetMs = Math.min(45000, Math.max(8000, duration * 25));
    const levels = await audioLevels(file, probe, { signal, budgetMs });
    const extra = levels ? extraTimes(base, findPeaks(levels), max) : [];
    return { times: [...base, ...extra], extra: extra.length, ms: Math.round(performance.now() - t0) };
  } catch (e) {
    if (e?.name === "AbortError") throw e;
    console.warn("adaptive sampling skipped:", e);
    return { times: base, extra: 0, ms: Math.round(performance.now() - t0) };
  }
}

// ---------- YouTube Premiere chat replay (*.live_chat.json, yt-dlp) ----------
// Mirrors slopchat/community.py parse_youtube_replay. Returns [{name, text, t}] with offset applied.
export function parseLiveChat(raw, offset = 0) {
  const clean = (s) => String(s).replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "").replace(/\s+/g, " ").trim().slice(0, 200);
  const name = (s) => (String(s || "").replace(/[^\w.\- ]/gu, "").trim().replace(/ /g, "_").slice(0, 22) || "viewer");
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
      const text = clean((r.message?.runs || []).map((run) => "text" in run ? run.text : (run.emoji?.isCustomEmoji ? "" : run.emoji?.emojiId || "")).join(""));
      if (text) out.push({ name: name(r.authorName?.simpleText), text, t: Math.max(0, Math.round(t * 1000) / 1000) });
    }
  }
  return out;
}
