// @ts-check
// Adaptive sampling. Fast events (an elimination, a jumpscare) can fall between two regular frames. The
// audio is read first, on the device (no upload, no cost), its sudden loud moments are found, and a few
// extra frames are grabbed there: at most +15% images, never closer than 0.6 s to another frame.
// Mirrors slopchat/analyze.py (find_peaks / extra_times): keep the constants and rules identical
// (tests/test_analysis_v2.py runs both on the same input).

import { loadMediabunny } from './mediabunny.js';
import { decodeWhole } from './audio.js';
import { abortErr } from './frames.js';

/** @typedef {import('./audio.js').Probe} Probe */

export const LEVEL_STEP = 0.5, EXTRA_PERCENT = 15, EXTRA_OFFSETS = [0, -1, 1], EXTRA_MIN_GAP = 0.6, EXTRA_EDGE = 0.3,
  PEAK_JUMP_DB = 9, PEAK_GAP = 2.5;

/** @param {number[]} s sorted @param {number} q */
const pct = (s, q) => s[Math.floor(q * (s.length - 1))];
/** @param {number[]} v */
const median = (v) => { const s = [...v].sort((a, b) => a - b), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
/** @param {number} x */
const r2 = (x) => Math.round(x * 100) / 100;

/** The extra-frame budget for n regular frames. @param {number} n */
export const maxExtraFrames = (n) => (n <= 0 ? 0 : Math.max(1, Math.floor((EXTRA_PERCENT * n + 50) / 100)));

/**
 * dBFS per LEVEL_STEP window -> [[t, score]] strongest first (t = window centre), one per PEAK_GAP seconds.
 * @param {number[]} db
 * @param {number} [step]
 * @returns {[number, number][]}
 */
export function findPeaks(db, step = LEVEL_STEP) {
  const vals = db.filter((v) => v > -90).sort((a, b) => a - b);
  if (vals.length < 4) return [];
  const p50 = pct(vals, 0.5), p90 = pct(vals, 0.9), floor = Math.max(p90, p50 + 6, -35);
  const back = Math.max(1, Math.round(2 / step));
  /** @type {[number, number][]} */
  const cands = [];
  for (let i = 1; i < db.length; i++) {
    const jump = db[i] - median(db.slice(Math.max(0, i - back), i));
    if (jump >= PEAK_JUMP_DB && db[i] >= floor) cands.push([r2(jump + db[i] - p50), i]);
  }
  cands.sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  const gap = Math.ceil(PEAK_GAP / step - 1e-9), blocked = new Uint8Array(db.length);
  /** @type {[number, number][]} */
  const out = [];
  for (const [score, i] of cands) {
    if (blocked[i]) continue;
    out.push([r2(i * step + step / 2), score]);
    for (let j = Math.max(0, i - gap + 1); j < Math.min(db.length, i + gap); j++) blocked[j] = 1;
  }
  return out;
}

/**
 * Quick-look timestamps: one look at each peak, then 1 s before, then 1 s after, while the budget lasts.
 * @param {number[]} base the regular timestamps
 * @param {(number | [number, number])[]} peaks
 * @param {number} maxExtra
 * @returns {number[]}
 */
export function extraTimes(base, peaks, maxExtra) {
  if (!base.length || maxExtra <= 0 || !peaks.length) return [];
  const taken = [...base].sort((a, b) => a - b), last = taken[taken.length - 1];
  /** @type {number[]} */
  const chosen = [];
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

/**
 * Loudness of the file's audio, dBFS per LEVEL_STEP (mono mix). Stops after `budgetMs` (long files: the start only).
 * @param {Blob} file @param {Probe} probe
 * @param {{ signal?: AbortSignal, budgetMs?: number }} [options]
 * @returns {Promise<number[] | null>}
 */
export async function audioLevels(file, probe, { signal, budgetMs = 20000 } = {}) {
  if (!probe?.hasAudio) return null;
  /** @type {number[]} */
  const sums = [];
  /** @type {number[]} */
  const counts = [];
  let per = 0;
  /** sum of squares of the mono mix, per window @param {Float32Array[]} planes @param {number} n @param {number} rate @param {number} start */
  const add = (planes, n, rate, start) => {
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
  if (probe.audioPath === 'mediabunny') {
    const MB = await loadMediabunny();
    const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.FORMATS });
    try {
      const track = await input.getPrimaryAudioTrack();
      if (!track || !(await track.canDecode())) return null;
      for await (const s of new MB.AudioSampleSink(track).samples()) {
        try {
          if (signal?.aborted) throw abortErr();
          const n = s.numberOfFrames, planes = [];
          for (let c = 0; c < s.numberOfChannels; c++) {
            const p = new Float32Array(n);
            s.copyTo(p, { planeIndex: c, format: 'f32-planar' });
            planes.push(p);
          }
          add(planes, n, s.sampleRate, Math.max(0, s.timestamp));
        } finally { s.close(); }
        if (performance.now() - t0 > budgetMs) break;
      }
    } finally { /** @type {any} */ (input).dispose?.(); }
  } else {
    const buf = await decodeWhole(file);
    if (signal?.aborted) throw abortErr();
    const planes = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c));
    add(planes, buf.length, buf.sampleRate, 0);
  }
  return levelsFrom(sums, counts, per);
}

/** Window sums -> dBFS (floor -96); a sliver of a tail window is dropped. @param {number[]} sums @param {number[]} counts @param {number} per */
export function levelsFrom(sums, counts, per) {
  const out = [];
  if (sums.length && (counts[sums.length - 1] || 0) < per / 4) sums.length -= 1;
  for (let w = 0; w < sums.length; w++) {
    const ms = counts[w] ? sums[w] / counts[w] : 0;
    out.push(ms > 0 ? Math.round(Math.max(-96, 10 * Math.log10(ms)) * 10) / 10 : -96);
  }
  return out.length ? out : null;
}

/**
 * Upload plan frames -> {times: regular timestamps then the extras, extra: how many extras, ms}. Never throws
 * (except on cancel): if the audio can't be read, or the server offered no extras, it's the regular timestamps.
 * @param {Blob} file @param {Probe} probe
 * @param {{ timestamps: number[], extra?: { max?: number } }} framesPlan
 * @param {{ signal?: AbortSignal, duration?: number }} [options]
 */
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
    if (e instanceof Error && e.name === 'AbortError') throw e;
    console.warn('adaptive sampling skipped:', e);
    return { times: base, extra: 0, ms: Math.round(performance.now() - t0) };
  }
}
