// @ts-check
// Where a chat gets loud, for the watch page's hype map (from web/js/moments.js): smoothed message density over the
// whole video, its 3 or 4 loudest moments, and every real viewer comment. Pure: no DOM.

import { smooth } from '../../tool/moments.js';

/** @typedef {{ t: number, user: string, text: string, kind?: string }} Msg */
/** @param {Msg} m @param {Record<string, string>} roles */
const isReal = (m, roles) => m.kind === 'real' || roles[m.user] === 'real';

/**
 * The shape of a chat over the whole video, in chat time.
 * peaks: the loudest moments, at least a tenth of the video apart and clearly above the average; `at` is the peak,
 * `t` the jump target (a 3 s lead-in), `why` one line about what happens there.
 * @param {{ messages?: Msg[], crowd?: { name: string, role?: string }[], duration?: number } | null} chat
 * @param {{ maxPeaks?: number }} [o]
 * @returns {{ n: number, dens: number[], peaks: { t: number, at: number, why: string }[], reals: { t: number, user: string, text: string }[] }}
 */
export function hypeOf(chat, { maxPeaks = 4 } = {}) {
  const msgs = (chat?.messages || []).filter((m) => typeof m.t === 'number' && Number.isFinite(m.t) && m.t >= 0);
  const last = msgs.reduce((a, m) => Math.max(a, m.t), 0);
  const n = Math.max(10, Math.ceil(Math.max(Number(chat?.duration) || 0, last + 1)));
  /** @type {Record<string, string>} */ const roles = Object.fromEntries((chat?.crowd || []).map((u) => [u.name, u.role || '']));
  const raw = new Array(n).fill(0);
  for (const m of msgs) raw[Math.min(n - 1, Math.floor(m.t))] += m.kind === 'filler' ? 0.6 : m.kind === 'spam' ? 1.6 : 1;
  const sd = smooth(raw, 3), top = Math.max(...sd) || 1, mean = sd.reduce((a, b) => a + b, 0) / n;
  const dens = sd.map((v) => v / top);
  const gap = Math.max(12, n * 0.1);
  /** @type {{ t: number, at: number, why: string }[]} */ const peaks = [];
  for (const i of [...sd.keys()].sort((a, b) => sd[b] - sd[a])) {
    if (peaks.length >= maxPeaks || sd[i] < mean * 1.35) break;
    if (peaks.some((p) => Math.abs(p.at - i) < gap)) continue;
    const win = msgs.filter((m) => m.t >= i - 4 && m.t < i + 4 && !isReal(m, roles));
    /** @type {Map<string, number>} */ const spam = new Map();
    for (const m of win) if (m.kind === 'spam') spam.set(m.text, (spam.get(m.text) || 0) + 1);
    const wave = [...spam.entries()].sort((a, b) => b[1] - a[1])[0];
    const short = win.filter((m) => m.kind === 'ai' && m.text.length >= 4).sort((a, b) => a.text.length - b.text.length)[0];
    const why = wave && wave[1] >= 3 ? `“${wave[0]}” wave` : `${win.length} messages in 8 seconds${short ? `: “${short.text}”` : ''}`;
    peaks.push({ t: Math.max(0, i - 3), at: i, why });
  }
  peaks.sort((a, b) => a.at - b.at);
  const reals = msgs.filter((m) => isReal(m, roles)).sort((a, b) => a.t - b.t).map((m) => ({ t: m.t, user: m.user, text: m.text }));
  return { n, dens, peaks, reals };
}

/**
 * ?t= in YouTube's own forms (90, 90s, 1m23s, 1h2m3s) -> seconds; anything else, or past 12 hours, is 0.
 * @param {unknown} raw
 */
export function parseStart(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s || s.length > 16) return 0;
  let sec = 0;
  if (/^\d+s?$/.test(s)) sec = parseInt(s, 10);
  else {
    const m = s.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
    if (!m || !(m[1] || m[2] || m[3])) return 0;
    sec = (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0);
  }
  return Number.isSafeInteger(sec) && sec > 0 && sec <= 12 * 3600 ? sec : 0;
}
