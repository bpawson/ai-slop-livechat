// @ts-check
// Where a chat gets loud, as numbers: messages per second for the timeline, the best bit to start on, and the
// moments worth cutting as Shorts (v1 make-live.js bestMoment, shorts.js suggestMoments). No DOM: unit-tested.

/** @typedef {{ t: number, user: string, text: string, kind?: string }} Msg */

/** Box blur, twice (close to a gaussian). @param {number[]} a @param {number} r */
export function smooth(a, r) {
  let x = a;
  for (let pass = 0; pass < 2; pass++) {
    const out = new Array(x.length).fill(0);
    let s = 0;
    for (let i = 0; i < x.length + r; i++) {
      if (i < x.length) s += x[i];
      if (i - 2 * r - 1 >= 0) s -= x[i - 2 * r - 1];
      const c = i - r;
      if (c >= 0 && c < x.length) out[c] = s / (2 * r + 1);
    }
    x = out;
  }
  return x;
}

/** Messages per whole second (filler counts less, spam more), for n seconds. @param {Msg[]} msgs @param {number} n */
export function perSecond(msgs, n) {
  const out = new Array(Math.max(1, Math.ceil(n))).fill(0);
  for (const m of msgs) { const i = Math.floor(m.t); if (i >= 0 && i < out.length) out[i] += m.kind === 'filler' ? 0.6 : m.kind === 'spam' ? 1.6 : 1; }
  return out;
}

const LEAD = 3; // start a little before the moment, so it lands

/**
 * The best place to start: the engine's story moments (salience, hype, a line you said) scored with how busy chat
 * is and the plan's running bits landing; without a story, every 4 s by chat alone. Null when nothing stands out.
 * @param {any} chat @param {number} [duration]
 * @returns {{ t: number, start: number, n: number, why: string } | null}
 */
export function bestBit(chat, duration) {
  const dur = duration || chat?.duration || 0;
  const ts = (chat?.messages || []).map((/** @type {Msg} */ m) => m.t).filter(Number.isFinite).sort((/** @type {number} */ a, /** @type {number} */ b) => a - b);
  if (!dur || ts.length < 4) return null;
  const beats = (chat.plan?.bits || []).flatMap((/** @type {any} */ b) => (b.beats || []).map((/** @type {any} */ x, /** @type {number} */ k, /** @type {any[]} */ all) => ({ t: x.t, bit: b.bit, pay: k > 0 && k === all.length - 1 })));
  let rows = (chat.story?.moments || []).filter((/** @type {any} */ m) => Number.isFinite(m.t) && m.t < dur);
  if (!rows.length) { rows = []; for (let t = 2; t < dur; t += 4) rows.push({ t, s: 0, h: 0 }); }
  const count = (/** @type {number} */ a, /** @type {number} */ b) => ts.filter((/** @type {number} */ t) => t >= a && t < b).length;
  /** @type {any} */ let best = null;
  for (const m of rows) {
    if (m.t < Math.min(8, dur * 0.1) || m.t > dur - Math.min(10, dur * 0.15)) continue; // not the cold open, not the outro
    const n = count(m.t, m.t + 8);
    const beat = beats.filter((/** @type {any} */ b) => Math.abs(b.t - m.t) <= 4).sort((/** @type {any} */ a, /** @type {any} */ b) => b.pay - a.pay)[0];
    const score = 3 * (m.s || 0) + (m.h || 0) + n / 2 + (beat ? (beat.pay ? 5 : 4) : 0) + (m.q ? 2 : 0);
    if (!best || score > best.score) best = { t: m.t, score, n, beat, quote: m.q || null };
  }
  if (!best || best.n < 2) return null;
  const why = [`${best.n} messages in 8 seconds`, best.beat ? `"${best.beat.bit}" ${best.beat.pay ? 'pays off' : 'lands'}` : ''].filter(Boolean).join(', ');
  return { t: best.t, start: Math.max(0, best.t - LEAD), n: best.n, why };
}

export const MIN_LEN = 15, MAX_LEN = 60, DEFAULT_LEN = 30;
const r1 = (/** @type {number} */ x) => Math.round(x * 10) / 10;

/** A caption for a clip: the spam wave if there is one, else the line nearest the peak. @param {Msg[]} msgs @param {number} peak */
export function hookFor(msgs, peak) {
  const spam = new Map();
  for (const m of msgs) if (m.kind === 'spam') spam.set(m.text, (spam.get(m.text) || 0) + 1);
  const wave = [...spam.entries()].sort((a, b) => b[1] - a[1])[0];
  if (wave && wave[1] >= 3) return `chat: ${wave[0]}`.slice(0, 70);
  const ai = msgs.filter((m) => m.kind === 'ai' && m.text.length >= 8 && m.text.length <= 60).sort((a, b) => Math.abs(a.t - peak) - Math.abs(b.t - peak))[0];
  return ai ? `"${ai.text}"` : 'wait for it...';
}

/**
 * The best 3 to 5 moments as 15-60 s clips: smoothed chat speed, spam waves, real viewers and your own lines,
 * peaks picked greedily without overlap, each grown while chat stays hot, with a few seconds of lead-in.
 * @param {any} chat @param {number} duration @param {{ count?: number }} [o]
 * @returns {{ start: number, end: number, peak: number, heat: number, reasons: string[], hook: string }[]}
 */
export function suggestMoments(chat, duration, { count = 5 } = {}) {
  const n = Math.max(1, Math.ceil(duration || chat?.duration || 0));
  if (!chat?.messages?.length || n < MIN_LEN) return [];
  /** @param {(m: Msg) => number} w */
  const lane = (w) => { const a = new Array(n).fill(0); for (const m of chat.messages) { const i = Math.floor(m.t); if (i >= 0 && i < n) a[i] += w(m); } return a; };
  const sd = smooth(lane((m) => (m.kind === 'filler' ? 0.6 : 1)), 3), ss = smooth(lane((m) => +(m.kind === 'spam')), 3);
  const sr = smooth(lane((m) => +(m.kind === 'real')), 6), sc = smooth(lane((m) => +(m.kind === 'creator')), 6);
  const mean = sd.reduce((a, b) => a + b, 0) / n || 1;
  const score = sd.map((d, i) => d + 1.6 * ss[i] + 2.5 * mean * Math.min(1, sr[i] * 4) + 1.5 * mean * Math.min(1, sc[i] * 4));
  const order = [...score.keys()].sort((a, b) => score[b] - score[a]);
  const cap = Math.max(MIN_LEN, Math.min(MAX_LEN, n / 3)), want = Math.min(DEFAULT_LEN, cap); // short videos, shorter clips
  const top = score[order[0]] || 1;
  /** @type {any[]} */ const picks = [];
  for (const i of order) {
    if (picks.length >= count || score[i] < top * 0.3) break;
    if (picks.some((p) => i >= p.start - 4 && i < p.end + 4)) continue;
    let s = i, e = i;
    while (s > 0 && score[s - 1] > score[i] * 0.45 && i - s < cap * 0.4) s--;
    while (e < n - 1 && score[e + 1] > score[i] * 0.45 && e - i < cap * 0.5) e++;
    let start = Math.max(0, s - Math.min(6, cap * 0.2)), end = Math.min(n, e + Math.min(5, cap * 0.15));
    if (end - start < want) { const pad = (want - (end - start)) / 2; start = Math.max(0, start - pad); end = Math.min(n, start + want); start = Math.max(0, end - want); }
    if (end - start > cap) { start = Math.max(start, Math.min(i - cap * 0.4, end - cap)); end = start + cap; }
    const clash = picks.find((p) => start < p.end && end > p.start);
    if (clash) { if (i >= clash.end) start = clash.end; else end = clash.start; if (end - start < MIN_LEN) continue; }
    const inWin = chat.messages.filter((/** @type {Msg} */ m) => m.t >= start && m.t < end);
    const nSpam = inWin.filter((/** @type {Msg} */ m) => m.kind === 'spam').length, nReal = inWin.filter((/** @type {Msg} */ m) => m.kind === 'real').length;
    const reasons = [nSpam >= 3 ? 'spam wave' : '', nReal ? `${nReal} real viewer${nReal === 1 ? '' : 's'}` : '',
      inWin.some((/** @type {Msg} */ m) => m.kind === 'creator') ? 'your lines' : '', sd[i] > mean * 1.6 ? 'chat goes fast' : ''].filter(Boolean);
    picks.push({ start: r1(start), end: r1(end), peak: i, heat: Math.round((score[i] / top) * 100), reasons, hook: hookFor(inWin, i) });
  }
  return picks.sort((a, b) => b.heat - a.heat);
}
