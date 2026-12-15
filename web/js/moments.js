// Where a chat gets loud: tiny, dependency-free scoring shared by the watch page's hype map (watch.js). Same idea as
// the Shorts suggestions (shorts.js suggestMoments: smoothed message density, spam waves, real ✅ comments), kept in
// its own file so the public watch page doesn't load shorts.js / export.js.

// box blur, twice (≈ gaussian)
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

const isReal = (m, roles) => m.kind === "real" || roles[m.user] === "real";

/**
 * The shape of a chat over the whole video, in chat time (seconds from the chat's t=0).
 * -> { n: seconds covered, dens: per-second loudness 0..1, peaks: [{t, at, why}], reals: [{t, user, text}] }
 * peaks: the 3 to 4 loudest moments, at least a tenth of the video apart and clearly above the average; `at` is the
 * peak itself, `t` the jump target (a 3 s lead-in), `why` one line about what happens there.
 */
export function hypeOf(chat, { maxPeaks = 4 } = {}) {
  const msgs = (chat?.messages || []).filter((m) => typeof m.t === "number" && Number.isFinite(m.t) && m.t >= 0);
  const last = msgs.reduce((a, m) => Math.max(a, m.t), 0);
  const n = Math.max(10, Math.ceil(Math.max(Number(chat?.duration) || 0, last + 1)));
  const roles = Object.fromEntries((chat?.crowd || []).map((u) => [u.name, u.role]));
  const raw = new Array(n).fill(0);
  for (const m of msgs) {
    const i = Math.min(n - 1, Math.floor(m.t));
    raw[i] += m.kind === "filler" ? 0.6 : m.kind === "spam" ? 1.6 : 1;
  }
  const sd = smooth(raw, 3), top = Math.max(...sd) || 1, mean = sd.reduce((a, b) => a + b, 0) / n;
  const dens = sd.map((v) => v / top);
  const gap = Math.max(12, n * 0.1), peaks = [];
  for (const i of [...sd.keys()].sort((a, b) => sd[b] - sd[a])) {
    if (peaks.length >= maxPeaks || sd[i] < mean * 1.35) break;
    if (peaks.some((p) => Math.abs(p.at - i) < gap)) continue;
    const win = msgs.filter((m) => m.t >= i - 4 && m.t < i + 4 && !isReal(m, roles));
    const spam = new Map();
    for (const m of win) if (m.kind === "spam") spam.set(m.text, (spam.get(m.text) || 0) + 1);
    const wave = [...spam.entries()].sort((a, b) => b[1] - a[1])[0];
    const short = win.filter((m) => m.kind === "ai" && m.text.length >= 4).sort((a, b) => a.text.length - b.text.length)[0];
    const why = wave && wave[1] >= 3 ? `“${wave[0]}” wave`
      : `${win.length} messages in 8 seconds${short ? `: “${short.text}”` : ""}`;
    peaks.push({ t: Math.max(0, i - 3), at: i, why });
  }
  peaks.sort((a, b) => a.at - b.at);
  const reals = msgs.filter((m) => isReal(m, roles)).sort((a, b) => a.t - b.t).map((m) => ({ t: m.t, user: m.user, text: m.text }));
  return { n, dens, peaks, reals };
}
