// The maths behind the faces that show amounts as things (src/components/account/amounts.js): brick sizes, the
// usage wall's columns, which minutes a video spends, the owner panel's scale and what a pack keeps, the Videos
// shelf's sort and search. And the OBS how on Plugins, which is its own row with its own film.
import { describe, it, expect } from 'vitest';
import { brickSize, brickSays, spendFrom, pilesOf, columnsOf, wallOf, tip, atFullUse, trend, blockWidth, sortVideos, matches } from '../../src/components/account/amounts.js';
import { rows, films } from '../../src/components/faces/plugins.js';
import { apps, appOf } from '../../src/components/plugins/apps.js';
import { readFile } from 'node:fs/promises';
import { CARD_FEE, MANAGED_PAYMENTS_FEE, feeUsd, demoMargins, demoMoney } from '../../src/lib/demo/owner.js';
import offer from '../../src/content/offer.json';
import { SITE } from './helpers.js';

describe('a brick', () => {
  it('is a round number that makes the biggest amount fit', () => {
    expect(brickSize(10, 40)).toBe(0.25);
    expect(brickSize(40, 40)).toBe(1);
    expect(brickSize(41, 40)).toBe(2);
    expect(brickSize(412, 150)).toBe(5);
    expect(brickSize(3120, 30)).toBe(200);
    for (const [max, fit] of [[7, 3], [999, 11], [0.3, 1], [123456, 25]]) expect(max / brickSize(max, fit)).toBeLessThanOrEqual(fit);
  });
  it('is one of something when there is nothing to show, and never 0', () => {
    expect(brickSize(0, 10)).toBe(1);
    expect(brickSize(-5, 10)).toBe(1);
    expect(brickSize(Number.NaN, 10)).toBe(1);
    expect(brickSize(5, 0)).toBe(5);
  });
  it('is never a part of one for things you count, so one person is one brick', () => {
    expect(brickSize(1, 150)).toBe(0.1);
    expect(brickSize(1, 150, true)).toBe(1);
    expect(brickSize(412, 150, true)).toBe(5);
    expect(brickSize(0, 9, true)).toBe(1);
  });
  it('says what it is', () => {
    expect(brickSays(1, 'minute')).toBe('One brick is one minute.');
    expect(brickSays(5, 'person', 'people')).toBe('One brick is 5 people.');
  });
});

describe('which minutes a video spends', () => {
  const buckets = [{ kind: 'free', remaining_minutes: 10 }, { kind: 'pack', remaining_minutes: 96.4 }];
  it("takes them in the server's order, the first bucket first", () => {
    expect(spendFrom(buckets, 4)).toEqual([{ kind: 'free', take: 4 }]);
    expect(spendFrom(buckets, 12)).toEqual([{ kind: 'free', take: 10 }, { kind: 'pack', take: 2 }]);
  });
  it('never takes more than there is, and nothing for nothing', () => {
    expect(spendFrom(buckets, 500).reduce((a, x) => a + x.take, 0)).toBeCloseTo(106.4);
    expect(spendFrom(buckets, 0)).toEqual([]);
    expect(spendFrom([{ kind: 'pack', remaining_minutes: 0 }, { kind: 'free', remaining_minutes: 3 }], 2)).toEqual([{ kind: 'free', take: 2 }]);
  });
});

describe("the meter's piles", () => {
  it('puts grants of one kind that end together in one pile, in spend order, and leaves empty ones out', () => {
    const b = [{ kind: 'admin', remaining_minutes: 109.8, expires_at: null }, { kind: 'free', remaining_minutes: 10, expires_at: null },
      { kind: 'pack', remaining_minutes: 150, expires_at: null }, { kind: 'pack', remaining_minutes: 150, expires_at: null }, { kind: 'pack', remaining_minutes: 60, expires_at: null },
      { kind: 'bonus', remaining_minutes: 0, expires_at: 5 }];
    expect(pilesOf(b)).toEqual([{ kind: 'admin', remaining_minutes: 109.8, expires_at: null }, { kind: 'free', remaining_minutes: 10, expires_at: null }, { kind: 'pack', remaining_minutes: 360, expires_at: null }]);
    expect(pilesOf([{ kind: 'bonus', remaining_minutes: 5, expires_at: 100 }, { kind: 'bonus', remaining_minutes: 5, expires_at: 200 }])).toHaveLength(2); // they run out on different days
  });
});

describe('the usage wall', () => {
  // newest first, as GET /api/usage sends it
  const ledger = [
    { minutes: 0.2, reason: 'settle_refund', job_id: 'b', at: 400 },
    { minutes: -3, reason: 'reserve', job_id: 'b', at: 300 },
    { minutes: 1.5, reason: 'refund_failed', job_id: 'a', at: 250 },
    { minutes: -1.5, reason: 'reserve', job_id: 'a', at: 200 },
    { minutes: 500, reason: 'grant:pack', job_id: null, at: 100 },
  ];
  it("puts a video's rows in one column, oldest on the left, each grant on its own", () => {
    const cs = columnsOf(ledger);
    expect(cs.map((c) => [c.job, c.minutes, c.rows.length])).toEqual([[null, 500, 1], ['a', 0, 2], ['b', -2.8, 2]]);
    expect(cs[2].at).toBe(300);
    expect(cs[2].rows.map((r) => r.reason)).toEqual(['reserve', 'settle_refund']);
  });
  it('sizes the brick on what the videos used, so a big grant stands cut off at the top', () => {
    const { per, hs, cut } = wallOf(columnsOf(ledger), 11);
    expect(per).toBe(0.5);
    expect(hs).toEqual([11, 1, 5.6]); // the grant is cut at the wall's height; a video given back in full is one brick
    expect(cut).toBe(true);
  });
  it('is empty for an empty ledger, and sizes on the grants when there are no videos yet', () => {
    expect(columnsOf([])).toEqual([]);
    expect(wallOf([], 11)).toEqual({ per: 1, hs: [], cut: false });
    expect(wallOf(columnsOf([{ minutes: 10, reason: 'grant:free', job_id: null, at: 1 }]), 11)).toEqual({ per: 1, hs: [10], cut: false });
  });
});

describe('the owner panel', () => {
  it('tips the scale to the heavier pan, at most 16 degrees, level when both are empty', () => {
    expect(tip(412, 61.2)).toBeLessThan(0); // revenue on the left is heavier: the left goes down
    expect(tip(10, 30)).toBeGreaterThan(0);
    expect(tip(5, 5)).toBe(0);
    expect(tip(0, 0)).toBe(0);
    expect(tip(100, 0)).toBe(-16);
    expect(tip(0, 100)).toBe(16);
  });
  it('says what a pack keeps at full use, and the rate it stops making money at', () => {
    expect(atFullUse({ price_usd: 5, minutes: 60 }, 0.02)).toEqual({ price: 5, fee: 0, cost: 1.2, keep: 3.8, pct: 76, even: 5 / 60 });
    const fee = atFullUse({ price_usd: 5, minutes: 60, fee_usd: 0.45 }, 0.02); // Stripe's cut comes off first
    expect(fee.keep).toBeCloseTo(3.35);
    expect(fee.pct).toBe(67);
    expect(fee.even).toBeCloseTo(4.55 / 60);
    const losing = atFullUse({ price_usd: 5, minutes: 60 }, 0.1);
    expect(losing.keep).toBeCloseTo(-1);
    expect(losing.pct).toBe(-20);
    expect(atFullUse({ price_usd: 0, minutes: 10 }, 0.021)).toMatchObject({ price: 0, pct: null });
    expect(atFullUse({ price_usd: 0, minutes: 10 }, 0.021).cost).toBeCloseTo(0.21);
  });
  it("words a series' trend", () => {
    const day = (/** @type {string} */ d) => d;
    expect(trend('Jobs', [], [], String, false, day).short).toBe('No data.');
    const t = trend('Jobs', [...Array(7).fill(1), ...Array(7).fill(2)], Array.from({ length: 14 }, (_, i) => `d${i}`), String, false, day);
    expect(t.short).toBe('Last 7 days 14, up 100% on the week before');
    expect(t.long).toContain('highest 2 on d13');
    expect(trend('Jobs', Array(14).fill(0), [], String, false, day).short).toBe('Last 7 days 0, flat at zero for two weeks');
  });
});

describe('the Videos shelf', () => {
  const jobs = [
    { id: 'a', title: 'boss fight', declared_s: 45, created_at: 3, context: 'Fortnite ranked', state: 'done', generations: [{ style: 'brainrot' }] },
    { id: 'b', title: 'Canyon run', declared_s: 612, created_at: 1, state: 'failed', generations: [] },
    { id: 'c', title: 'canyon run 2', declared_s: 2400, created_at: 2, state: 'done', generations: [{ style: 'cynical' }] },
  ];
  it('makes a longer video a wider block, within bounds', () => {
    expect(blockWidth(45)).toBeLessThan(blockWidth(612));
    expect(blockWidth(612)).toBeLessThan(blockWidth(2400));
    expect(blockWidth(0)).toBe(64);
    expect(blockWidth(99999)).toBe(196);
  });
  it('sorts by any column either way, names without caring for case, equal ones kept still', () => {
    expect(sortVideos(jobs, (j) => j.created_at, 'desc').map((j) => j.id)).toEqual(['a', 'c', 'b']);
    expect(sortVideos(jobs, (j) => j.declared_s, 'asc').map((j) => j.id)).toEqual(['a', 'b', 'c']);
    expect(sortVideos(jobs, (j) => j.title, 'asc').map((j) => j.id)).toEqual(['a', 'b', 'c']);
    expect(sortVideos(jobs, () => undefined, 'asc').map((j) => j.id)).toEqual(['a', 'b', 'c']);
  });
  it('finds a video by every word of its name, what it is about, its crowds or its status', () => {
    const find = (/** @type {string} */ q) => jobs.filter((j) => matches(j, q)).map((j) => j.id);
    expect(find('canyon')).toEqual(['b', 'c']);
    expect(find('CANYON 2')).toEqual(['c']);
    expect(find('ranked')).toEqual(['a']);
    expect(find('cynical')).toEqual(['c']);
    expect(find('failed')).toEqual(['b']);
    expect(find('  ')).toEqual(['a', 'b', 'c']);
    expect(find('nothing like it')).toEqual([]);
  });
});

describe("the demo owner panel's money", () => {
  it("takes Stripe's cut as the server works it out (plans.py fee_usd), so it can't drift", async () => {
    const py = await readFile(`${SITE}../server/app/plans.py`, 'utf8');
    expect(py).toMatch(new RegExp(`CARD_FEE = \\(${CARD_FEE[0]}, ${CARD_FEE[1].toFixed(2)}\\)`));
    expect(py).toMatch(new RegExp(`MANAGED_PAYMENTS_FEE = ${MANAGED_PAYMENTS_FEE}\\b`));
    expect([5, 10, 25].map((p) => Math.round(feeUsd(p) * 100) / 100)).toEqual([0.62, 0.94, 1.9]); // plans.py fee_usd
  });
  it('adds up: revenue is the packs sold, each day and in all; the margin is what the AI and Stripe leave', () => {
    const { daily, money } = demoMoney(61.2);
    const byId = Object.fromEntries(offer.packs.map((p) => [p.id, p.usd]));
    const revenue = Object.entries(money.packs_30d).reduce((a, [id, n]) => a + byId[id] * n, 0);
    expect(revenue).toBe(235);
    expect(money.revenue_30d_usd_est).toBe(revenue);
    expect(daily.reduce((a, v) => a + v, 0)).toBeCloseTo(235);
    expect(money.margin_30d_usd_est).toBeCloseTo(235 - money.fees_30d_usd_est - 61.2);
  });
  it("lists every pack and Free in the margins, with ops.py's sums", () => {
    const m = demoMargins(0.021);
    expect(m.map((x) => x.id)).toEqual([...offer.packs.map((p) => p.id), 'free']);
    for (const x of m.filter((y) => y.price_usd > 0)) expect(x.margin_usd).toBeCloseTo(x.price_usd - x.fee_usd - x.api_usd, 1);
  });
});

describe('OBS on Plugins', () => {
  const obs = rows.find((r) => r.id === 'obs');
  it('has its own three steps and its own real film, apart from the video editor', () => {
    expect(obs?.steps).toHaveLength(3);
    expect(obs?.films).toEqual(['obs']);
    expect(films.find((f) => f.id === 'obs')?.src).toBe('/media/plugins/obs.mp4');
    expect(rows.find((r) => r.id === 'green')?.films).not.toContain('obs');
    expect(appOf('obs')).toBe('obs');
    expect(apps.find((a) => a.id === 'editor')?.rows).toEqual(['green']);
  });
  it('says what the file really is (an MP4 is a Media Source), and links Help rather than repeating it', () => {
    expect(obs?.steps[0]).toMatch(/Media Source/);
    expect(obs?.steps.join(' ')).not.toMatch(/Browser Source/);
    expect(obs?.ref).toBe('tech-green-screen');
  });
});
