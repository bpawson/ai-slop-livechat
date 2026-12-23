// The price calculator's maths (src/components/pricing/cost.js) against the server's own rules
// (server/app/credits.py: the length rounded up to a second, each crowd after 2 a quarter of it, rounded up).
import { describe, expect, it } from 'vitest';
import { costS, cover, say } from '../../src/components/pricing/cost.js';
import offer from '../../src/content/offer.json';

const OFFER = { freeMinutes: offer.freeMinutes, freeCrowds: 3, packs: offer.packs, packLongest: 45 };

describe('costS', () => {
  it('is the length for 1 or 2 crowds, a quarter more for each after', () => {
    expect(costS(600, 1)).toBe(600);
    expect(costS(600, 2)).toBe(600);
    expect(costS(600, 3)).toBe(750);
    expect(costS(1800, 4)).toBe(2700);
  });
  it('rounds the way the server does', () => {
    expect(costS(761.2, 2)).toBe(762); // ceil(761.2)
    expect(costS(761.2, 3)).toBe(762 + 191); // + ceil(762 * 0.25)
    expect(costS(0.2, 1)).toBe(1); // never less than a second
  });
});

describe('say', () => {
  it('reads like a person', () => {
    expect(say(1800)).toBe('30 minutes');
    expect(say(60)).toBe('1 minute');
    expect(say(761)).toBe('12 min 41 s');
    expect(say(40)).toBe('40 s');
  });
});

describe('cover', () => {
  it('Free covers a short video, once', () => {
    const r = cover(300, 2, OFFER);
    expect(r.freeOk).toBe(true);
    expect(r.answer).toBe('5 minutes of video with 2 crowds is 5 minutes. Free covers it, once.');
    expect(r.buckets[0]).toMatchObject({ copies: 1, spillS: 0, says: 'once' });
  });
  it('a 12 min 41 s video needs a pack, and says how many times each holds it', () => {
    const r = cover(761, 2, OFFER);
    expect(r.freeOk).toBe(false);
    expect(r.buckets.map((b) => b.copies)).toEqual([0, 4, 11, 35]);
    expect(r.buckets[0].spillS).toBe(161); // the 2 min 41 s over Free's 10
    expect(r.answer).toContain('Free stops at 10-minute videos, so this one needs a pack: the Small pack covers it 4 times, the Pack 11 times and the Big pack 35 times.');
    expect(r.buckets[1].each).toBe('about $1.06 each');
  });
  it('keeps the old wording the page checker reads', () => {
    expect(cover(1800, 4, OFFER).answer).toMatch(/^30 minutes of video with 4 crowds is 45 minutes\./);
  });
  it('4 crowds are never on Free, whatever the length', () => {
    const r = cover(60, 4, OFFER);
    expect(r.freeOk).toBe(false);
    expect(r.buckets[0].shut).toBeTruthy();
    expect(r.answer).toContain('Free has 3 crowds');
  });
  it('a pack too small spills what doesn\'t fit', () => {
    const r = cover(45 * 60, 4, OFFER); // 67.5 minutes
    expect(r.buckets[1]).toMatchObject({ copies: 0, spillS: 450 });
    expect(r.buckets[1].says).toBe('7 min 30 s short');
  });
  it('past the longest video no pack takes it', () => {
    const r = cover(50 * 60, 2, OFFER);
    expect(r.buckets.slice(1).every((b) => b.shut && !b.copies)).toBe(true);
    expect(r.answer).toContain('Cut it into parts');
  });
});
