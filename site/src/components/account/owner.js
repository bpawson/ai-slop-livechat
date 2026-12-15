// @ts-check
// What the owner panel draws from GET /api/admin/stats: the business as things, never charts or heaps of tables.
// Key numbers as tiles, each with its instrument (what came in against what the AI cost on a scale, today's spend
// in a bin up to the cap, the cost a minute as a weight on a rail with the alarm's notch, people and minutes as
// heaps of bricks); 30 days of each series as a wall of bricks, one column a day, all picked by one day slider
// (or by dragging along any wall); what each pack keeps at full use, with a slider for what the AI costs a minute;
// what OpenAI lets through at once as slots. Every tile writes its numbers out, and "Show as a list" swaps the
// drawings for the same facts as text and tables. The instruments keep their elements between refreshes, so a
// new number moves them instead of building them again.

import { h, fill, ago, when } from './ui.js';
import { pile } from '../faces/room.js';
import { scrub } from './phys.js';
import { brickSize, atFullUse, trend } from './amounts.js';
import { scale, bin, rail, share, brickRow, slots, keeps, crates } from './gauges.js';

const NF = new Map(); // a number format for each number of decimals, made once
const nf = (/** @type {number} */ d) => { if (!NF.has(d)) NF.set(d, new Intl.NumberFormat(undefined, { maximumFractionDigits: d })); return NF.get(d); };
export const num = (/** @type {any} */ v, d = 0) => (v == null || Number.isNaN(Number(v)) ? '–' : nf(d).format(Number(v)));
const money = (/** @type {any} */ v, d = 2) => (v == null || Number.isNaN(Number(v)) ? '–' : `${Number(v) < 0 ? '−' : ''}$${Math.abs(Number(v)).toFixed(d)}`);
const sum = (/** @type {number[]} */ a) => a.reduce((x, y) => x + y, 0);
export const bytes = (/** @type {any} */ n) => (n == null ? '–' : n < 1048576 ? `${num(n / 1024, 1)} KB` : `${num(n / 1048576, 1)} MB`);
const DAY = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }); // one, made once: the day slider asks it 9 times a step
const day = (/** @type {string} */ iso) => { try { return DAY.format(new Date(`${iso}T00:00:00Z`)); } catch { return iso; } };
const SIGNUPS = /** @type {Record<string, string>} */ ({ open: 'Open', invite: 'Invite only', closed: 'Closed' });
const DELIVERY = /** @type {Record<string, string>} */ ({ email: 'emailed', console: 'logged (dev)', failed: 'email FAILED', no_recipients: 'no recipient' });
const LIMIT = /** @type {Record<string, string>} */ ({ ok: 'running freely', limited: 'rate limited by OpenAI', at_ceiling: "at this server's cap" });

/** Labelled values as a definition list: plain text, the same in both views. @param {string} cap @param {any[][]} rows */
const kv = (cap, rows) => [h('h3', {}, cap), h('dl', { class: 'kv' }, rows.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]))];
/** A table, for the list view. @param {string} cap @param {string[]} cols @param {any[][]} rows @param {string} none */
const table = (cap, cols, rows, none) => h('table', { class: 't' }, h('caption', {}, cap),
  rows.length ? [h('thead', {}, h('tr', {}, cols.map((c, i) => h('th', { scope: 'col', class: i ? 'n' : null }, c)))), h('tbody', {}, rows.map((r) => h('tr', {}, r.map((v, i) => h('td', { class: i ? 'n' : null }, v)))))]
    : h('tbody', {}, h('tr', {}, h('td', {}, none))));

/**
 * Counts per status as rows of bricks, one brick for the same number in each row so they compare.
 * @param {[string, number][]} rows @param {string} unit  "jobs", "comments"
 */
function piles(rows, unit) {
  const per = brickSize(Math.max(0, ...rows.map(([, v]) => v)), 30, true);
  return h('div', { class: 'piles' }, rows.map(([k, v]) => h('p', {}, h('span', {}, `${k} `, h('b', {}, num(v))), h('span', { class: 'things' }, brickRow(v > 0 ? Math.max(1, Math.round(v / per)) : 0, { max: 30 })))),
    rows.length ? h('p', { class: 'small things' }, `One brick is ${per === 1 ? `one ${unit.replace(/s$/, '')}` : `${num(per, 2)} ${unit}`}.`) : null);
}

/**
 * The drawing side of the owner panel.
 * @param {HTMLElement} el  the face
 * @param {{ range: HTMLInputElement, out: HTMLElement }} picker  the day slider (in the face's markup)
 */
export function ownerView(el, picker) {
  /** @type {Map<string, any>} the instruments that live between refreshes */
  const keep = new Map();
  /** @template T @param {string} k @param {() => T} make @returns {T} */
  const kept = (k, make) => { if (!keep.has(k)) keep.set(k, make()); return keep.get(k); };
  let rate = /** @type {number | null} */ (null), dayAt = -1;
  /** @type {{ name: string, a: number[], f: (v: number) => string, at: HTMLElement }[]} */ let walls = [];
  /** @type {string[]} */ let days = [];

  /** A heap of bricks on a tile: `total` of them in bricks of a whole number, the last `lit` of them lit. @param {string} id @param {string} one @param {string} many */
  const heap = (id, one, many) => kept(id, () => {
    const canvas = /** @type {HTMLCanvasElement} */ (h('canvas', { 'aria-hidden': 'true' })), note = h('span', { class: 'per' });
    const e = { total: 0, lit: 0, el: h('span', { class: 'heap' }, canvas, note), stop: () => p.stop(), draw() {
      if (!canvas.clientWidth) return; // laid out once it's on the face
      const cap = Math.floor(canvas.clientWidth / 8) * p.fits(), per = brickSize(e.total, cap, true), n = Math.round(e.total / per), l = Math.min(n, Math.round(e.lit / per));
      p.heap(n, (i) => (i >= n - l ? 'lit' : 'stone'));
      note.textContent = n ? `One brick is ${per === 1 ? `one ${one}` : `${num(per, 2)} ${many}`}; yellow tops are new.` : '';
    } };
    const p = pile(canvas, { bw: 7, bh: 5, gap: 1, resized: () => e.draw() });
    return e;
  });

  /** Picks a day on every wall. @param {number} i */
  function pickDay(i) {
    dayAt = i;
    for (const w of walls) { keep.get(`wall-${w.name}`)?.p.mark(i); w.at.textContent = `${day(days[i])}: ${w.f(w.a[i] ?? 0)}`; }
    const today = i === days.length - 1;
    picker.out.textContent = days[i] ? `${day(days[i])}${today ? ', today' : ''}` : '';
    picker.range.setAttribute('aria-valuetext', days[i] ? `${day(days[i])}${today ? ' (today)' : ''}: ${walls.map((w) => `${w.name} ${w.f(w.a[i] ?? 0)}`).join(', ')}` : 'no days yet');
  }

  /** @param {any} d */
  function render(d) {
    const u = d.users || {}, m = d.money || {}, us = d.usage || {}, g = d.guard || {}, w = d.worker || {}, c = d.costs || {}, o = d.ops || {};
    const capFrac = g.daily_cap_usd ? (g.spent_today_usd || 0) / g.daily_cap_usd : 0, losing = (m.margin_30d_usd_est ?? 0) < 0;
    const b = o.backups || {}, stale = b.enabled && (!b.last_at || Date.now() / 1000 - b.last_at > 36 * 3600);
    const focused = document.activeElement instanceof HTMLElement && el.contains(document.activeElement) ? document.activeElement : null;

    // ---- the tiles: words first, the instrument under them
    const sc = kept('scale', scale), bn = kept('bin', bin), rl = kept('rail', rail);
    const costs = (m.api_usd_30d || 0) + (m.fees_30d_usd_est || 0);
    sc.set(m.revenue_30d_usd_est || 0, costs);
    // packs sold, by size (the sizes and names from the margins list, which has every pack)
    const sold = m.packs_30d || null, packInfo = /** @type {any[]} */ (c.margins || []).filter((x) => x.price_usd > 0);
    const sizes = sold ? Object.entries(sold).map(([id, n]) => ({ id, n: Number(n) || 0, minutes: Number(packInfo.find((x) => x.id === id)?.minutes) || Number(id.replace(/\D/g, '')) || 0,
      name: packInfo.find((x) => x.id === id)?.name || id })).sort((a, b) => a.minutes - b.minutes) : [];
    const soldN = sizes.reduce((a, s) => a + s.n, 0);
    const oldSubs = Object.entries(u.subscribers || {}).filter(([, v]) => Number(v) > 0);
    bn.set(capFrac);
    const top = Math.max((c.threshold || 0) * 1.6, (c.usd_per_min || 0) * 1.25, 0.01);
    rl.set(c.usd_per_min || 0, c.threshold || 0, top);
    const people = heap('users', 'person', 'people'), minutes = heap('minutes', 'minute', 'minutes');
    Object.assign(people, { total: Number(u.total) || 0, lit: Number(u.new_7d) || 0 }); people.draw();
    Object.assign(minutes, { total: Number(us.video_minutes_30d) || 0, lit: Number(d.jobs?.video_minutes_24h) || 0 }); minutes.draw();
    /** @type {[string, string, string, string | undefined, any, string?][]} label, value, under it, a warning, its instrument, a class */
    const tiles = [
      ['Margin, 30 days', money(m.margin_30d_usd_est), `${money(m.revenue_30d_usd_est)} revenue (estimate) against ${money(m.api_usd_30d)} of API spend${m.fees_30d_usd_est != null ? ` and ${money(m.fees_30d_usd_est)} of Stripe fees` : ''}${m.api_usd_per_video_minute_30d != null ? `; the AI ${money(m.api_usd_per_video_minute_30d, 3)} a video minute` : ''}`,
        losing ? 'Losing money' : undefined, [sc.el, h('span', { class: 'pans' }, h('span', {}, 'Revenue'), h('span', {}, m.fees_30d_usd_est != null ? 'AI and fees' : 'API spend'))], 'big'],
      ['Users', num(u.total), `+${num(u.new_24h)} in 24 h, +${num(u.new_7d)} in 7 days`, undefined, people.el],
      ['Active users, 7 days', num(u.active_7d), `of ${num(u.total)}; ${num(us.active_users_30d)} in 30 days`, undefined, share(u.active_7d || 0, u.total || 0)],
      ['Paying users', num(us.paying_users), [m.buyers_30d != null ? `${num(m.buyers_30d)} bought in 30 days` : '', oldSubs.length ? `${oldSubs.map(([k, v]) => `${num(v)} ${k}`).join(', ')} on an old plan` : ''].filter(Boolean).join('; ') || (us.paying_users ? '' : 'none yet'),
        undefined, share(us.paying_users || 0, u.total || 0)],
      ...(sold ? /** @type {typeof tiles} */ ([['Packs sold, 30 days', num(soldN), sizes.map((s) => `${num(s.n)} × ${s.name} (${s.minutes} min)`).join(', '), undefined, crates(sizes)]]) : []),
      ['Spend today', money(g.spent_today_usd), `of ${money(g.daily_cap_usd)} daily cap${g.daily_cap_usd ? ` (${num(capFrac * 100)}%)` : ''}`, capFrac >= 1 ? 'Cap reached' : capFrac >= 0.8 ? 'Over 80% of the cap' : undefined, bn.el],
      [`API cost per video minute, last ${num(c.days ?? 3)} days`, money(c.usd_per_min, 3), c.threshold > 0 ? `alarm at ${money(c.threshold, 3)}` : 'alarm off', c.over ? 'Above the alarm' : undefined, rl.el],
      ['Video minutes, 30 days', num(us.video_minutes_30d, 1), `${num(d.jobs?.video_minutes_24h, 1)} in 24 h`, undefined, minutes.el],
      ['Worker', w.running ? 'Running' : 'Stopped', `${num(w.active)} active, ${num(w.queued)} queued`, w.running ? undefined : 'Not running', h('span', { class: 'belt' }, brickRow(w.active, { max: 12 }), brickRow(w.queued, { max: 24, kind: 'hollow' }))],
      ['New accounts', SIGNUPS[o.signups?.mode] || o.signups?.mode || '–', `${num(o.waitlist?.count)} on the waitlist (+${num(o.waitlist?.new_7d)} in 7 days)`, undefined, brickRow(o.waitlist?.count, { max: 30, kind: 'hollow' })],
      ['Last backup', b.last_at ? ago(b.last_at) : b.enabled ? 'Never' : 'Off', b.last_at ? `${bytes(b.last_bytes)}, ${b.offsite?.enabled ? 'copied off-site' : 'on the volume only'}` : 'BACKUPS=on to switch it on',
        b.last_error ? 'Backup failing' : stale ? 'Over 36 h old' : undefined, null],
    ];
    fill(/** @type {HTMLElement} */ (el.querySelector('[data-kpis]')), tiles.map(([k, v, s, flag, art, cls]) => h('div', { class: ['kpi', cls, flag ? 'flag' : ''].filter(Boolean).join(' ') },
      h('dt', {}, k), h('dd', { class: 'v' }, v), s ? h('dd', {}, s) : null, flag ? h('dd', { class: 'warn' }, `Warning: ${flag}`) : null, art ? h('dd', { class: 'art things' }, art) : null)));

    // ---- 30 days: a wall a series, one column a day, all picked by the one day slider
    const dd = d.daily || {};
    days = dd.days || [];
    /** @type {[string, number[], (v: number) => string, boolean, boolean][]} name, the days, how to say one, a peak (not a total), counted in wholes */
    const series = [['Sign-ups', dd.signups, (v) => num(v), false, true], ['Active users', dd.active_users, (v) => num(v), true, true], ['Video minutes', dd.video_minutes, (v) => num(v, 1), false, false],
      ['Jobs', dd.jobs, (v) => num(v), false, true], ['Jobs failed', dd.jobs_failed, (v) => num(v), false, true], ['API spend', dd.api_usd, (v) => money(v), false, false], ['Revenue (estimate)', dd.revenue_usd, (v) => money(v), false, false]];
    picker.range.max = String(Math.max(0, days.length - 1));
    if (dayAt < 0 || dayAt > days.length - 1) dayAt = days.length - 1;
    picker.range.value = String(Math.max(0, dayAt));
    walls = [];
    fill(/** @type {HTMLElement} */ (el.querySelector('[data-sparks]')), series.map(([name, raw, f, peak, whole]) => {
      const a = (raw || []).map((v) => Number(v) || 0), t = trend(name, a, days, f, peak, day), id = `sp-${name.replace(/\W+/g, '-').toLowerCase()}`;
      const wall = kept(`wall-${name}`, () => {
        const canvas = /** @type {HTMLCanvasElement} */ (h('canvas', { 'aria-hidden': 'true' }));
        const e = { canvas, a: /** @type {number[]} */ ([]), p: /** @type {any} */ (null), stop: () => e.p.stop(), draw() {
          const per = brickSize(Math.max(0, ...e.a), e.p.fits(), whole);
          e.p.columns(e.a.map((v) => v / per), () => 'stone'); e.p.mark(dayAt);
        } };
        e.p = pile(canvas, { bw: 14, bh: 4, gap: 1, resized: () => e.draw() });
        scrub(canvas, e.p, picker.range, pickDay, { listen: false });
        return e;
      });
      wall.a = a;
      if (wall.canvas.clientWidth) wall.draw();
      const at = h('span', { class: 'at' });
      walls.push({ name, a, f, at });
      return h('figure', { class: 'spark', 'aria-labelledby': `${id}-c`, 'aria-describedby': `${id}-d` },
        h('figcaption', { id: `${id}-c` }, h('b', {}, name), ' ', at, `; ${peak ? 'peak' : 'total'} ${f(peak ? Math.max(0, ...a) : sum(a))}`),
        h('span', { class: 'things' }, wall.canvas), h('p', { class: 'small', 'aria-hidden': 'true' }, t.short), h('p', { class: 'vh', id: `${id}-d` }, t.long));
    }));
    fill(/** @type {HTMLElement} */ (el.querySelector('[data-daily]')), table('Every day, last 30 days (UTC)', ['Day', ...series.map(([n]) => n)],
      [...days.keys()].reverse().map((i) => [day(days[i]), ...series.map(([, raw, f]) => f(Number(raw?.[i]) || 0))]), 'No days yet.'));
    pickDay(Math.max(0, dayAt));

    // ---- running it: plain words
    const al = o.alerts || {}, off = b.offsite || {};
    fill(/** @type {HTMLElement} */ (el.querySelector('[data-ops]')), kv('Sign-ups, waitlist, alerts and backups', [
      ['Sign-ups (SIGNUPS)', `${SIGNUPS[o.signups?.mode] || o.signups?.mode || '–'}${o.signups?.mode === 'invite' ? `, ${num(o.signups?.invites)} invited` : ''}`],
      ['Waitlist', `${num(o.waitlist?.count)} (+${num(o.waitlist?.new_7d)} in 7 days)`],
      ['Owner alerts', al.enabled ? `on, ${num(al.recipients)} recipient${al.recipients === 1 ? '' : 's'}` : 'OFF (ALERTS=off)'],
      ['Weekly summary email', al.weekly_summary ? 'on (Mondays 08:00 UTC)' : 'off (WEEKLY_SUMMARY=on)'],
      ['Backups', b.enabled ? `nightly after ${String(b.hour_utc ?? 3).padStart(2, '0')}:00 UTC, keeps ${num(b.keep?.daily)} daily and ${num(b.keep?.weekly)} weekly` : 'OFF (BACKUPS=on)'],
      ['Last backup', b.last_at ? `${ago(b.last_at)}, ${bytes(b.last_bytes)}` : 'never'],
      ['Backups on the volume', `${num(b.count?.daily)} daily, ${num(b.count?.weekly)} weekly`],
      ['Off-site copy', off.enabled ? (off.last_at ? `last ${ago(off.last_at)}` : 'not yet') : 'not set up (BACKUP_S3_*)'],
      ['Client IP from', /** @type {Record<string, string>} */ ({ railway: 'Railway edge (X-Real-IP)', xff: 'X-Forwarded-For (local proxy)', off: 'the direct connection' })[o.proxy] || o.proxy || '–']]));

    // ---- the detail cards
    const j = d.jobs || {}, sales = d.sales || {}, cm = d.comments || {}, p = d.published || {}, r = d.referrals || {};
    const margins = /** @type {any[]} */ (c.margins || []).filter((x) => Number(x.minutes) > 0);
    if (rate == null && c.usd_per_min != null) rate = Number(c.usd_per_min);
    const r0 = rate ?? 0.02, rmax = Math.max(0.06, (c.usd_per_min || 0) * 3, ...margins.filter((x) => x.price_usd > 0).map((x) => (x.price_usd / x.minutes) * 1.25));
    const per$ = brickSize(Math.max(1, ...margins.map((x) => Math.max(Number(x.price_usd) || 0, atFullUse(x, rmax).cost + atFullUse(x, rmax).fee))), 44);
    const rateIn = kept('rate', () => h('input', { type: 'range', id: 'rate-pick', min: '0', step: '0.001' }));
    rateIn.max = String(Math.ceil(rmax * 1000) / 1000); rateIn.value = String(r0);
    const marginCard = h('div', { class: 'card wide margins' }, h('h3', {}, 'What each pack keeps, every minute used'),
      margins.length ? [
        h('div', { class: 'field' }, h('label', { for: 'rate-pick' }, 'If the AI costs this much a video minute ', h('span', { class: 'hint' }, c.usd_per_min != null ? `measured: ${money(c.usd_per_min, 3)} over ${num(c.days ?? 3)} days${c.enough_data ? '' : ', rough: little data so far'}` : 'not measured yet')),
          rateIn, h('output', { for: 'rate-pick', class: 'say', 'data-rate': '' })),
        h('ul', { class: 'keepers', 'data-keepers': '' }), h('div', { class: 'listonly tablewrap', 'data-margin-table': '' }),
        h('p', { class: 'small' }, `${margins.some((x) => x.fee_usd != null) ? "After Stripe's fee, before tax." : 'Before payment fees and tax.'} Hatched bricks: Stripe's fee; dark: the AI's cost; plain: what you keep; hollow: what a pack would lose. One brick is ${money(per$, per$ < 1 ? 2 : 0)}.`)]
        : h('p', {}, `Shows once customers have used minutes in the last ${num(c.days ?? 3)} days.`));
    const drawMargins = () => {
      const v = Number(rateIn.value) || 0, out = /** @type {HTMLElement | null} */ (marginCard.querySelector('[data-rate]'));
      if (!out) return;
      rate = v;
      out.textContent = `${money(v, 3)} a minute`;
      rateIn.setAttribute('aria-valuetext', `${money(v, 3)} a video minute`);
      const say = (/** @type {any} */ x) => {
        const a = atFullUse(x, v);
        if (a.price <= 0) return `${x.name}, ${num(x.minutes)} minutes: costs you ${money(a.cost)} for each new account.`;
        return `${x.name}, ${money(a.price)} for ${num(x.minutes)} minutes: ${a.fee ? `Stripe keeps ${money(a.fee)}, ` : ''}the AI costs ${money(a.cost)}, ${a.keep >= 0 ? `you keep ${money(a.keep)} (${a.pct}%)` : `it loses ${money(-a.keep)}`}. Loses money above ${money(a.even, 3)} a minute.`;
      };
      fill(/** @type {HTMLElement} */ (marginCard.querySelector('[data-keepers]')), margins.map((x) => {
        const a = atFullUse(x, v);
        return h('li', { class: a.price > 0 && a.keep < 0 ? 'losing' : null }, h('span', {}, say(x)), h('span', { class: 'things' }, keeps(a.price, a.fee, a.cost, per$)));
      }));
      fill(/** @type {HTMLElement} */ (marginCard.querySelector('[data-margin-table]')), table(`At ${money(v, 3)} a video minute`, ['Pack', 'Stripe fee', 'AI cost', 'You keep'], margins.map((x) => {
        const a = atFullUse(x, v);
        return [`${x.name}, ${money(a.price)}, ${num(x.minutes)} min`, money(a.fee), money(a.cost), a.price > 0 ? `${money(a.keep)}, ${a.pct}%${a.keep < 0 ? ', losing money' : ''}` : 'free'];
      }), ''));
    };
    rateIn.oninput = drawMargins;

    const models = /** @type {any[]} */ (d.openai?.models || []);
    fill(/** @type {HTMLElement} */ (el.querySelector('[data-tables]')),
      h('div', { class: 'card' }, kv('Jobs', [['Made, 24 h', num(j.created_24h)], ['Failed, 24 h', num(j.failed_24h)], ['Generations, 24 h', num(j.generations_24h)], ['Generations failed, 24 h', num(j.generations_failed_24h)],
        ...Object.entries(us.generations_7d_by_status || {}).map(([k, v]) => [`Generations ${k}, 7 days`, num(v)])]),
        h('h4', {}, 'Every job, by status'), piles(Object.entries(j.by_status || {}).map(([k, v]) => /** @type {[string, number]} */ ([k, Number(v) || 0])).sort((x, y) => y[1] - x[1]), 'jobs')),
      h('div', { class: 'card' }, kv('Money (estimates)', [['Revenue, 30 days (estimate)', money(m.revenue_30d_usd_est)], ['API spend, 30 days', money(m.api_usd_30d)],
        ...(m.fees_30d_usd_est != null ? [['Stripe fees, 30 days (estimate)', money(m.fees_30d_usd_est)]] : []),
        ['API spend, 7 days (jobs)', money(d.spend?.api_usd_7d)], ['Margin, 30 days (estimate)', money(m.margin_30d_usd_est)], [`API cost per video minute, last ${num(c.days ?? 3)} days`, money(c.usd_per_min, 3)],
        ['Cost alarm at', c.threshold > 0 ? `${money(c.threshold, 3)} a minute` : 'off'],
        ...sizes.map((s) => [`${s.name} (${s.minutes} min) sold, 30 days`, num(s.n)]), ...(m.buyers_30d != null ? [['Buyers, 30 days', num(m.buyers_30d)]] : []),
        // what only an account from before packs can still have
        ...(Number(sales.plan_invoices_30d) > 0 ? [['Old plan invoices, 30 days', num(sales.plan_invoices_30d)]] : []), ...(Number(sales.topups_30d) > 0 ? [['Old top-ups, 30 days', num(sales.topups_30d)]] : []),
        ['Stripe events, 24 h', num(d.stripe_events_24h)]])),
      marginCard,
      h('div', { class: 'card' }, kv('Community and growth', [['Comments, 24 h', num(cm.created_24h)], ['Creators with pending comments', num(cm.creators_with_pending)], ['Watch pages live', num(p.total)], ['Watch pages new, 7 days', num(p.new_7d)],
        ['Creators publishing', num(p.creators)], ...Object.entries(r.by_status || {}).map(([k, v]) => [`Referrals ${k}`, num(v)]), ['Referrals rewarded, 30 days', num(r.rewarded_30d)], ['Bonus minutes, 30 days', num(r.bonus_minutes_30d, 1)]]),
        h('h4', {}, 'Comments'), piles([['Pending', Number(cm.by_status?.pending) || 0], ['Approved', Number(cm.by_status?.approved) || 0], ['Rejected', Number(cm.by_status?.rejected) || 0]], 'comments')),
      h('div', { class: 'card wide' }, h('h3', {}, 'OpenAI, the last hour'),
        models.length ? h('ul', { class: 'models things' }, models.map((x) => h('li', {},
          h('p', {}, h('b', {}, x.model), `: ${LIMIT[x.status] || x.status}, ${num(x.requests)} requests. ${num(x.in_flight)} in flight (peak ${num(x.peak_1h)}), ${num(x.allowed_now)} of ${num(x.ceiling)} allowed at once now; rate limits (429): ${x.throttled_1h ? num(x.throttled_1h) : 'none'}; held back: ${x.paused_1h_s ? `${num(x.paused_1h_s)} s` : 'none'}.`),
          slots(x.in_flight || 0, x.allowed_now || 0, x.ceiling || 0)))) : null,
        h('div', { class: 'listonly tablewrap' }, table('OpenAI rate limits (last hour)', ['Model', 'Allowed at once now', 'In flight', 'Rate limits (429)', 'Held back'],
          models.map((x) => [`${x.model}: ${LIMIT[x.status] || x.status}, ${num(x.requests)} requests`, `${num(x.allowed_now)} of ${num(x.ceiling)}`, `${num(x.in_flight)} (peak ${num(x.peak_1h)})`,
            x.throttled_1h ? num(x.throttled_1h) : 'none', x.paused_1h_s ? `${num(x.paused_1h_s)} s` : 'none']), 'No OpenAI requests since the server last started.')),
        !models.length ? h('p', { class: 'things' }, 'No OpenAI requests since the server last started.') : null,
        models.length ? h('p', { class: 'small things' }, 'Filled: in flight now. Open: allowed. Crossed: held back.') : null,
        d.openai ? h('p', { class: 'small' }, `${d.openai.advice || ''} Cap ${num(d.openai.ceiling)} (OPENAI_MAX_CONCURRENCY); WORKER_CONCURRENCY ${num(d.openai.worker_concurrency)}. Counted since the server last started.`) : null),
      h('div', { class: 'card' }, h('h3', {}, 'Top errors, 7 days'), (d.top_errors_7d || []).length
        ? h('ul', { class: 'errs' }, (d.top_errors_7d || []).map((/** @type {any} */ x) => h('li', {}, h('span', {}, h('b', {}, `${num(x.count)} × `), x.error, x.last_at ? [', last ', h('time', { title: when(x.last_at) }, ago(x.last_at))] : ''), h('span', { class: 'things' }, brickRow(x.count, { max: 30 })))))
        : h('p', {}, 'No errors in the last 7 days.')),
      h('div', { class: 'card' }, h('h3', {}, 'Recent owner alerts'), (al.recent || []).length
        ? h('ul', { class: 'errs' }, (al.recent || []).map((/** @type {any} */ a) => h('li', {}, `${a.label}: ${a.subject}${a.repeats ? ` (+${num(a.repeats)} repeats)` : ''}. ${DELIVERY[a.delivery] || a.delivery}, ${a.at ? ago(a.at) : 'never'}.`)))
        : h('p', {}, 'No owner alerts yet. Send test alert checks they reach you.')));
    drawMargins();
    if (focused && !focused.isConnected) { /* rebuilt: nothing to give focus back to */ } else if (focused && document.activeElement !== focused) focused.focus({ preventScroll: true });
  }

  const onDay = () => pickDay(+picker.range.value);
  picker.range.addEventListener('input', onDay);
  return { render, stop() { picker.range.removeEventListener('input', onDay); for (const v of keep.values()) v.stop?.(); } };
}
