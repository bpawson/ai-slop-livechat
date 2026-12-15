// The offer (src/content/offer.json) says what the server does (server/app/plans.py): the three packs (id, name,
// minutes, price) are its PACKS; the free minutes, longest videos, real comments, own crowds, export, chats at once
// and watch pages are the free Plan's and PAYG_PLAN's; and the comparison's rows say the same numbers.
import { describe, it, expect, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import offer from '../../src/content/offer.json';
import { fill } from '../../src/components/faces/offer.js';
import { LOCKED } from '../../src/tool/words.js';
import { buyOptions } from '../../src/lib/plans.js';
import { SITE } from './helpers.js';

const plans = await readFile(`${SITE}../server/app/plans.py`, 'utf8');
/** Plan(id, name, price_usd, monthly_minutes, one_time_minutes, max_video_minutes, presets, custom_styles, export, ...kw) */
const plan = (/** @type {RegExp} */ re) => {
  const m = plans.match(re); if (!m) throw new Error(`no ${re}`);
  const args = m[1].replace(/\s+/g, ' ');
  const pos = args.split(',').map((x) => x.trim());
  const kw = (/** @type {string} */ k) => args.match(new RegExp(`${k}=([^,]+)`))?.[1].trim();
  return { oneTime: +pos[4], longest: +pos[5], custom: +pos[7], export: pos[8].replace(/"/g, ''), atOnce: +(kw('concurrent_jobs') || 0), real: +(kw('real_comments') || 0) };
};
const free = plan(/"free": Plan\(([^)]*)/), payg = plan(/PAYG_PLAN = Plan\(([^)]*)/);
const packs = [...plans.matchAll(/Pack\("(\w+)", "([^"]+)", (\d+), (\d+)\)/g)].map((m) => ({ id: m[1], name: m[2], minutes: +m[3], usd: +m[4] }));
const pages = Object.fromEntries([...(plans.match(/PUBLISHED_PAGES: [^=]*= \{([^}]*)\}/)?.[1] || '').matchAll(/"(\w+)": (\w+)/g)].map((m) => [m[1], m[2]]));
const row = (/** @type {string} */ what) => {
  const r = offer.compare.find((x) => x.what === what); if (!r) throw new Error(`no row ${what}`); return [r.free, r.pack];
};

describe('offer.json', () => {
  it('sells exactly the server\'s three packs', () => {
    expect(packs).toHaveLength(3);
    expect(offer.packs).toEqual(packs);
    expect(offer.packsSay).toBe(`$${packs[0].usd} for ${packs[0].minutes} minutes, $${packs[1].usd} for ${packs[1].minutes} and $${packs[2].usd} for ${packs[2].minutes}`);
  });
  it('has the server\'s free minutes and limits, Free and with a pack', () => {
    expect(offer.freeMinutes).toBe(free.oneTime);
    expect([offer.freeLongest, offer.packLongest]).toEqual([free.longest, payg.longest]);
    expect([offer.freeReal, offer.packReal]).toEqual([free.real, payg.real]);
    expect([offer.freePages, offer.packPages]).toEqual([+pages.free, +pages.payg]);
  });
  it('names the domain the site was built for, and its support address, as the server does', async () => {
    expect(fill('{{site}} {{support}}')).toBe(`${offer.site} ${offer.support}`);  // no APP_URL: offer.json's
    vi.stubEnv('SITE', 'https://www.slop.example');
    vi.resetModules();
    const built = await import('../../src/components/faces/offer.js');
    expect(built.fill('{{site}} {{support}}')).toBe('slop.example support@slop.example');
    vi.unstubAllEnvs();
  });
  it('has the server\'s invite bonus, and the demo gives the same', async () => {
    const referrals = await readFile(`${SITE}../server/app/referrals.py`, 'utf8');
    const dflt = (/** @type {string} */ k) => +(referrals.match(new RegExp(`"${k}", (\\d+)\\)`))?.[1] || NaN);
    expect([offer.inviterBonus, offer.inviteeBonus]).toEqual([dflt('REFERRAL_REFERRER_MIN'), dflt('REFERRAL_REFEREE_MIN')]);
    const demo = await readFile(`${SITE}src/lib/demo/account.js`, 'utf8');
    expect(demo).toContain(`referrer_minutes: ${offer.inviterBonus}, referee_minutes: ${offer.inviteeBonus}`);
  });
  it('says the same numbers in the comparison', () => {
    expect(row('Minutes')).toEqual([`${offer.freeMinutes}, once`, `${packs.map((p) => p.minutes).slice(0, -1).join(', ')} or ${packs.at(-1)?.minutes}, never expire`]);
    expect(row('Longest video')).toEqual([`${offer.freeLongest} minutes`, `${offer.packLongest} minutes`]);
    expect(row('Real comments in one chat')).toEqual([String(offer.freeReal), String(offer.packReal)]);
    expect(row('Watch pages live at once')).toEqual([String(offer.freePages), String(offer.packPages)]);
    expect(row('Your own crowds')).toEqual([free.custom ? `up to ${free.custom}` : 'no', `up to ${payg.custom}`]);
    expect(row('Chats writing at once')).toEqual([String(free.atOnce), String(payg.atOnce)]);
    const fps = (/** @type {string} */ e) => `up to ${e.replace(/p(\d+)$/, 'p, $1 fps')}`;
    expect(row('Video with the chat on')).toEqual([fps(free.export), fps(payg.export)]);
  });
  it('draws each comparison row with the numbers it says', () => {
    for (const r of offer.compare) {
      const s = /** @type {any} */ (r.show);
      if (s.kind === 'count' || s.kind === 'bar') {
        const per = s.unit?.startsWith('10 ') ? 10 : 1, words = (/** @type {string} */ t) => +(t.match(/\d+/)?.[0] || 0);
        expect([s.free * per, s.pack * per], r.what).toEqual([words(r.free), r.pack === 'all 8' ? 8 : words(r.pack)]);
        expect(s.pack, r.what).toBeLessThanOrEqual(s.max);
      }
    }
  });
  it('makes one buy button per pack, with the server\'s ids', () => {
    const catalog = { packs: packs.map((p) => ({ id: p.id, minutes: p.minutes, price_usd: p.usd })) };
    expect(buyOptions(catalog)).toEqual([{ price: 'pack60', label: '60 minutes, $5' }, { price: 'pack150', label: '150 minutes, $10' }, { price: 'pack450', label: '450 minutes, $25' }]);
    expect(buyOptions(null)).toEqual([]);
  });
  it('fills {{keys}} in words, and leaves unknown ones alone', () => {
    expect(fill('up to {{packLongest}} minutes, {{lock}}')).toBe(`up to ${offer.packLongest} minutes, ${offer.lock}`);
    expect(fill('{{freePages}} and {{packReal}}')).toBe(`${offer.freePages} and ${offer.packReal}`);
    expect(fill('{{nope}}')).toBe('{{nope}}');
  });
  it('is the one place Make\'s lock words come from', () => {
    expect(LOCKED).toBe(offer.lock);
  });
  it('says nothing is on sale "soon"', () => {
    expect(JSON.stringify(offer)).not.toMatch(/proposed|not on sale|coming/i);
  });
});
