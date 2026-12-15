// @ts-check
// The maths behind showing amounts as things, with no DOM: how big a brick is, which columns a wall has and how
// tall, which minutes a video spends, how far a scale tips, what a pack keeps, how a shelf of videos sorts and
// searches. The faces draw from these (meter.js, usage.js, owner.js, gauges.js, community/videos.js); the unit
// tests check them (tests/unit/physical.test.js).

/**
 * How many units one brick is, so `max` fits in `fit` bricks: 1, 2, 5, 10, 20, 50... For amounts that come in parts
 * (minutes, dollars) a small one gets bricks of a part: 0.5, 0.25, 0.1; for things you count (people, jobs) `whole`
 * keeps a brick at one or more, so one person is never ten bricks.
 * @param {number} max @param {number} fit @param {boolean} [whole]
 */
export function brickSize(max, fit, whole = false) {
  const need = Math.max(0, Number(max) || 0) / Math.max(1, fit);
  if (need <= 0) return 1;
  if (!whole) for (const s of [0.1, 0.25, 0.5]) if (need <= s) return s;
  for (let p = 1; ; p *= 10) for (const m of [1, 2, 5]) if (need <= m * p) return m * p;
}

/** "One brick is 5 minutes." @param {number} per @param {string} one @param {string} [many] */
export const brickSays = (per, one, many = `${one}s`) => `One brick is ${per === 1 ? `one ${one}` : `${per} ${many}`}.`;

// ---- Account: the minutes

/** @typedef {{ kind: string, remaining_minutes: number, expires_at?: number | null }} Bucket */

/**
 * Which minutes a video this long spends, in the server's order (GET /api/me's buckets come in the order credits.py
 * spends them). @param {Bucket[]} buckets @param {number} v  minutes @returns {{ kind: string, take: number }[]}
 */
export function spendFrom(buckets, v) {
  const out = [];
  let need = Math.max(0, v);
  for (const b of buckets) {
    if (need <= 1e-9) break;
    const take = Math.min(need, Math.max(0, Number(b.remaining_minutes) || 0));
    if (take > 0) { out.push({ kind: b.kind, take }); need -= take; }
  }
  return out;
}

/**
 * The meter's piles: the server sends one bucket per grant, in spend order; grants of one kind that run out at the
 * same time stand together as one pile (three packs are one pile of pack minutes), and empty ones are left out.
 * @param {Bucket[]} buckets @returns {Bucket[]}
 */
export function pilesOf(buckets) {
  /** @type {Bucket[]} */ const out = [];
  for (const b of buckets) {
    const left = Math.max(0, Number(b.remaining_minutes) || 0), last = out.at(-1);
    if (left <= 0) continue;
    if (last && last.kind === b.kind && (last.expires_at ?? null) === (b.expires_at ?? null)) last.remaining_minutes = Math.round((last.remaining_minutes + left) * 100) / 100;
    else out.push({ kind: b.kind, remaining_minutes: left, expires_at: b.expires_at ?? null });
  }
  return out;
}

/** @typedef {{ minutes: number, reason: string, job_id: string | null, at: number }} Row */
/** @typedef {{ at: number, job: string | null, minutes: number, rows: Row[] }} Moved */

/**
 * The ledger (newest first, as the server sends it) as the usage wall's columns, oldest first: a video's rows
 * (reserved, adjusted, refunded) are one column; each grant is its own. @param {Row[]} ledger @returns {Moved[]}
 */
export function columnsOf(ledger) {
  /** @type {Map<string, Moved>} */ const byJob = new Map();
  /** @type {Moved[]} */ const out = [];
  for (const r of [...ledger].reverse()) {
    const m = Number(r.minutes) || 0;
    if (r.job_id) {
      const got = byJob.get(r.job_id);
      if (got) { got.minutes += m; got.rows.push(r); continue; }
      const c = { at: r.at, job: r.job_id, minutes: m, rows: [r] };
      byJob.set(r.job_id, c); out.push(c);
    } else out.push({ at: r.at, job: null, minutes: m, rows: [r] });
  }
  for (const c of out) c.minutes = Math.round(c.minutes * 100) / 100;
  return out;
}

/**
 * The wall's brick, sized on what the videos used (minutes that came in are often far more, and stand cut off at the
 * top), and how many bricks each column is: one for a video given back in full.
 * @param {Moved[]} cs @param {number} fit  bricks a column holds @returns {{ per: number, hs: number[], cut: boolean }}
 */
export function wallOf(cs, fit) {
  const out = cs.filter((c) => c.minutes < 0).map((c) => -c.minutes), all = cs.map((c) => Math.abs(c.minutes));
  const per = brickSize(Math.max(0, ...(out.length ? out : all)), fit);
  const hs = cs.map((c) => (Math.abs(c.minutes) < 0.005 ? 1 : Math.abs(c.minutes) / per));
  return { per, hs: hs.map((x) => Math.min(fit, x)), cut: hs.some((x) => x > fit) };
}

// ---- the owner panel

/** How far the scale tips (degrees, at most 16; negative: the left pan goes down). @param {number} left @param {number} right */
export function tip(left, right) {
  const a = Math.max(0, Number(left) || 0), b = Math.max(0, Number(right) || 0), m = Math.max(a, b);
  return m ? Math.round(((b - a) / m) * 16 * 10) / 10 : 0;
}

/**
 * What a pack (or Free) comes to if every minute in it is used, at `rate` dollars of AI a video minute, after
 * Stripe's fee (the server's `fee_usd`, none for Free): what the AI costs, what's kept, the share kept, and the
 * rate it stops making money at. @param {{ price_usd: number, minutes: number, fee_usd?: number }} x @param {number} rate
 */
export function atFullUse(x, rate) {
  const price = Number(x.price_usd) || 0, m = Number(x.minutes) || 0, fee = Number(x.fee_usd) || 0, cost = m * rate, keep = price - fee - cost;
  return { price, fee, cost, keep, pct: price > 0 ? Math.round((keep / price) * 100) : null, even: m > 0 ? (price - fee) / m : 0 };
}

const sum = (/** @type {number[]} */ a) => (a || []).reduce((x, y) => x + (Number(y) || 0), 0);
/**
 * One sentence for a series: total or peak, today, the highest day, this week against last.
 * @param {string} name @param {number[]} a @param {string[]} days @param {(v: number) => string} f @param {boolean} peak
 * @param {(iso: string) => string} day
 */
export function trend(name, a, days, f, peak, day) {
  if (!a.length) return { short: 'No data.', long: `${name}: no data for the last 30 days.` };
  const top = Math.max(...a), pi = a.lastIndexOf(top), l7 = sum(a.slice(-7)), p7 = sum(a.slice(-14, -7));
  const pct = p7 ? Math.round(((l7 - p7) / p7) * 100) : null;
  const t = !l7 && !p7 ? 'flat at zero for two weeks' : pct === null ? 'up from zero the week before' : pct === 0 ? 'the same as the week before' : `${pct > 0 ? 'up' : 'down'} ${Math.abs(pct)}% on the week before`;
  return { short: `Last 7 days ${f(l7)}, ${t}`,
    long: `${name}, last ${a.length} days: ${peak ? `peak ${f(top)}` : `total ${f(sum(a))}`}; today ${f(/** @type {number} */ (a.at(-1)))}; ${top ? `highest ${f(top)} on ${day(days[pi])}` : 'never above zero'}. Last 7 days ${f(l7)}, ${t}.` };
}

// ---- Community: the shelf of videos

/** How wide a video's block is: longer is wider, but a 40-minute stream isn't 50 times a 45-second clip. @param {number} s */
export const blockWidth = (s) => Math.round(Math.min(196, 64 + Math.sqrt(Math.max(0, Number(s) || 0) / 60) * 22));

/** Sorts videos by one column, the way the table and the shelf both show them. @param {any[]} jobs @param {(j: any) => any} by @param {'asc' | 'desc'} dir */
export function sortVideos(jobs, by, dir) {
  return [...jobs].sort((a, b) => {
    const x = by(a) ?? -Infinity, y = by(b) ?? -Infinity, r = typeof x === 'string' ? x.localeCompare(y, undefined, { sensitivity: 'base', numeric: true }) : x === y ? 0 : x - y;
    return dir === 'asc' ? r : -r;
  });
}

/** Does a video match every word typed in the search (its name, what it's about, its crowds, its status)? @param {any} j @param {string} q */
export function matches(j, q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = [j.title, j.id, j.context, j.state, ...(j.generations || []).map((/** @type {any} */ g) => g.style)].filter(Boolean).join(' ').toLowerCase();
  return words.every((w) => hay.includes(w));
}
