// Your looks on the account: the real routes on the wire (server/app/looks.py), the demo backend's copy of the
// server's rules, and the sign-in offer (only looks the account hasn't got, each offered once; only the ones that
// didn't fit stay in the browser).
import { describe, it, expect } from 'vitest';
import { createRealApi } from '../../src/lib/api.js';
import { createDemoApi } from '../../src/lib/demo/index.js';
import { cleanLook } from '../../src/lib/demo/looks.js';
import { toOffer, leftAfter, lookId, keepable } from '../../src/tool/look-mine.js';
import { DEFAULT_OVERLAY } from '../../src/components/chat/skins.js';
import { recorder } from './helpers.js';

const MINE = { skin: 'terminal', panel_color: '#112233', side: 'left', width: 0.3 };

describe('the real routes', () => {
  it('say what the server expects', async () => {
    const r = recorder(), api = createRealApi({ fetch: r.fetch });
    await api.looks();
    await api.putLook('a/b c', MINE);
    await api.putLook('x', MINE, 12);
    await api.deleteLook('a/b c');
    await api.importLooks([{ name: 'n', o: MINE, at: 3 }]);
    expect(r.calls.map((c) => [c.init.method, c.url, c.init.body && JSON.parse(c.init.body)])).toEqual([
      ['GET', '/api/looks', undefined],
      ['PUT', '/api/looks/a%2Fb%20c', { o: MINE }],
      ['PUT', '/api/looks/x', { o: MINE, at: 12 }],
      ['DELETE', '/api/looks/a%2Fb%20c', undefined],
      ['POST', '/api/looks/import', { looks: [{ name: 'n', o: MINE, at: 3 }] }],
    ]);
  });
});

/** A demo backend on its own storage, at a fixed time. @param {string} [search] */
function demo(search = '?demo=1') {
  const store = new Map();
  const local = /** @type {any} */ ({ getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) });
  const session = /** @type {any} */ ({ getItem: (k) => store.get(`s:${k}`) ?? null, setItem: (k, v) => store.set(`s:${k}`, String(v)) });
  let t = 1000;
  return createDemoApi({ search, local, session, sleep: async () => {}, now: () => ++t });
}

describe('the demo backend', () => {
  it('keeps only known settings and real colours', () => {
    const o = cleanLook({ ...MINE, evil: 1, label: 'NOT AI', label_scale: 0.1, fps: 60, text_color: 'red', bubble_color: '#ABCDEF', skin2: 'x', side: 'up', header: 'yes', name_colors: '#FFAA00', label_color: '#ff0000' }, false);
    expect(o).toEqual({ skin: 'terminal', panel_color: '#112233', width: 0.3, bubble_color: '#abcdef', name_colors: '#ffaa00' });
    expect(cleanLook({ label_color: '#FF0000', label_ink: '#000000' }, true)).toEqual({ label_color: '#ff0000', label_ink: '#000000' });
    expect(() => cleanLook('nope', true)).toThrow(/object/);
  });
  it('saves, replaces by name, keeps twelve, deletes', async () => {
    const api = demo();
    expect(await api.looks()).toEqual({ looks: [], max: 12 });
    let d = await api.putLook('  My   look ', MINE);
    expect(d).toMatchObject({ saved: 'My look', replaced: false, dropped: null });
    d = await api.putLook('MY LOOK', { ...MINE, side: 'right' });
    expect(d.replaced).toBe(true); expect(d.looks).toHaveLength(1); expect(d.looks[0].o.side).toBe('right');
    for (let i = 0; i < 11; i++) d = await api.putLook(`L${i}`, { width: 0.1 + i / 100 });
    expect(d.dropped).toBe(null);
    d = await api.putLook('one more', { width: 0.9 });
    expect(d.dropped).toBe('MY LOOK'); expect(d.looks).toHaveLength(12); expect(d.looks[0].name).toBe('one more');
    d = await api.deleteLook('ONE MORE');
    expect(d.looks.map((l) => l.name)).not.toContain('one more');
    await expect(api.deleteLook('nope')).rejects.toMatchObject({ status: 404 });
    await expect(api.putLook('  ', MINE)).rejects.toMatchObject({ status: 422 });
  });
  it("keeps the label's colours only on a plan that may restyle the label", async () => {
    const o = { ...MINE, label_color: '#ff0000' };
    expect((await demo('?demo=1&plan=free').putLook('a', o)).looks[0].o).not.toHaveProperty('label_color');
    expect((await demo('?demo=1').putLook('a', o)).looks[0].o.label_color).toBe('#ff0000');
  });
  it('imports without duplicates and never pushes a look out', async () => {
    const api = demo();
    await api.putLook('Stream', MINE);
    let d = await api.importLooks([{ name: 'Stream', o: MINE, at: 5 }, { name: 'stream', o: { skin: 'comic' }, at: 4 }, { name: 'copy', o: { skin: 'comic' }, at: 3 }]);
    expect(d.results).toEqual(['same', 'added', 'same']); expect(d.added).toEqual(['stream 2']);
    for (let i = 0; i < 10; i++) await api.putLook(`L${i}`, { width: 0.1 + i / 100 });
    d = await api.importLooks([{ name: 'a', o: { skin: 'arcade' }, at: 1 }]);
    expect(d.results).toEqual(['no_room']); expect(d.looks).toHaveLength(12);
  });
  it('puts them in the data download', async () => {
    const api = demo();
    await api.putLook('Mine', MINE);
    const data = JSON.parse(await (await api.exportData()).text());
    expect(data.looks).toEqual([{ name: 'Mine', look: MINE, saved_at: expect.any(Number) }]);
  });
});

describe('the sign-in offer', () => {
  const look = (name, o, at) => ({ name, o: keepable({ ...DEFAULT_OVERLAY, ...o }), at });
  const browser = [look('Stream', MINE, 3), look('Comic', { skin: 'comic' }, 2), look('Arcade', { skin: 'arcade' }, 1)];
  it('offers only what the account has not got, once', () => {
    const account = [{ name: 'Renamed on the account', o: MINE, at: 9 }];
    expect(toOffer(browser, account, []).map((l) => l.name)).toEqual(['Comic', 'Arcade']);
    expect(toOffer(browser, account, [lookId(browser[1])]).map((l) => l.name)).toEqual(['Arcade']);
    expect(toOffer(browser, [], browser.map(lookId))).toEqual([]);
  });
  it('leaves in the browser only the looks that did not fit', () => {
    const sent = browser.slice(1);
    expect(leftAfter(browser, sent, ['added', 'no_room']).map((l) => l.name)).toEqual(['Stream', 'Arcade']);
    expect(leftAfter(browser, browser, ['same', 'added', 'added'])).toEqual([]);
  });
});
