// The audience slider against the engine (numbers from slopchat/generate.py audience(), run on the same inputs),
// and the carry module that brings choices from face to face (src/lib/carry.js).
import { describe, it, expect, beforeEach } from 'vitest';
import { audienceAt, audienceValue, audienceName, viewersOf, toViewers, toPos, round2 } from '../../src/tool/audience.js';
import { carry, clean, carryLinks } from '../../src/lib/carry.js';

// python -c "from slopchat.generate import audience; audience({'audience': v})" -> (crowd, name)
const ENGINE = { 1: [8, 'tiny'], 8: [8, 'tiny'], 20: [12, 'small'], 90: [23, 'medium'], 200: [30, 'medium'], 632: [37, 'medium'],
  2000: [45, 'big'], 5000: [51, 'big'], 20000: [60, 'huge'], 100000: [60, 'huge'] };

describe('the audience slider', () => {
  it('says what the engine does for any viewer count', () => {
    for (const [v, [crowd, name]] of Object.entries(ENGINE)) expect(audienceAt(+v)).toMatchObject({ chatters: crowd, id: name });
    expect(audienceAt(500, 60).chatters).toBe(72); // crowd_size scales it, as in the engine
  });
  it('sends a preset name on a preset number, else the count', () => {
    expect(audienceValue(200)).toBe('medium');
    expect(audienceValue(2010)).toBe('big');
    expect(audienceValue(630)).toBe('630');
    expect(viewersOf('huge')).toBe(20000);
    expect(viewersOf('630')).toBe(630);
    expect(viewersOf(undefined)).toBe(200);
    expect(audienceName('630')).toBe('medium');
    expect(audienceName('5000')).toBe('big');
    expect(audienceName('9000')).toBe('huge');
  });
  it('runs from a handful to 100,000 on a log scale, in round numbers', () => {
    expect(toViewers(0)).toBe(1);
    expect(toViewers(1000)).toBe(100000);
    expect(toViewers(toPos(200))).toBe(200);
    expect(toViewers(toPos(20000))).toBe(20000);
    expect(round2(1234)).toBe(1200);
    expect(round2(7.4)).toBe(7);
    for (let pos = 0; pos <= 1000; pos += 37) expect(toViewers(pos + 37)).toBeGreaterThanOrEqual(toViewers(pos));
  });
});

describe('carry', () => {
  /** @type {Storage} */ let store;
  beforeEach(() => {
    const m = new Map();
    store = /** @type {any} */ ({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) });
  });
  it('keeps the crowd and viewers for the tab, and hands the time over once', () => {
    carry.put({ crowd: 'Brainrot', t: 12.3456 }, store);
    carry.put({ viewers: 2000 }, store);
    expect(JSON.parse(/** @type {string} */ (store.getItem('slop.carry')))).toEqual({ crowd: 'brainrot', viewers: 2000, t: 12.35 });
    expect(carry.get('', store)).toEqual({ crowd: 'brainrot', viewers: 2000, t: 12.35 });
    expect(carry.take('', store)).toEqual({ crowd: 'brainrot', viewers: 2000, t: 12.35 });
    expect(carry.take('', store)).toEqual({ crowd: 'brainrot', viewers: 2000 });
  });
  it('lets the URL win over the tab', () => {
    store.setItem('slop.carry', JSON.stringify({ crowd: 'cynical', viewers: 40 }));
    expect(carry.get('?crowd=wholesome&viewers=5000&t=4', store)).toEqual({ crowd: 'wholesome', viewers: 5000, t: 4 });
    expect(carry.take('?crowd=wholesome', store)).toEqual({ crowd: 'wholesome', viewers: 40 });
    expect(carry.get('', store)).toEqual({ crowd: 'wholesome', viewers: 40 });
  });
  it('drops anything that is not a crowd name, a viewer count, a time or a file', () => {
    expect(clean({ crowd: '<script>', viewers: 'loads', t: -1, file: 'x.mp4', other: 1 })).toEqual({});
    expect(clean({ viewers: '250', t: '3.5' })).toEqual({ viewers: 250, t: 3.5 });
    expect(clean({ viewers: 0 })).toEqual({});
    expect(clean({ viewers: 1e8 })).toEqual({});
  });
  it('takes only plain numbers from a URL, whatever someone types or links', () => {
    expect(carry.get('?viewers=0x10&t=1e3', store)).toEqual({});
    expect(carry.get('?viewers=%201200%20&t=Infinity', store)).toEqual({});
    expect(carry.get('?t=1e308', store)).toEqual({});
    expect(carry.get('?t=', store)).toEqual({});
    expect(carry.get('?t=%20', store)).toEqual({});
    expect(carry.get('?t=90000', store)).toEqual({}); // longer than any video
    expect(carry.get('?viewers=-5&t=-1', store)).toEqual({});
    expect(carry.get('?crowd=../../x', store)).toEqual({});
    expect(carry.get('?viewers=1200.4&t=12.345&crowd=Cynical', store)).toEqual({ viewers: 1200, t: 12.35, crowd: 'cynical' });
    expect(clean({ viewers: Infinity, t: NaN })).toEqual({});
  });
  it('survives whatever the tab storage holds', () => {
    for (const junk of ['{', 'null', '5', '"x"', '[1,2]', '{"crowd":{"a":1},"viewers":"1e5","t":[3]}']) {
      store.setItem('slop.carry', junk);
      expect(carry.get('', store)).toEqual({});
    }
  });
  it('puts the choices on every carrying link, keeping what the link already says', () => {
    store.setItem('slop.carry', JSON.stringify({ crowd: 'dynamic', viewers: 1200 }));
    const links = [{ href: '/make/', set: '' }, { href: '/make/?crowd=cynical#step-2', set: '' }].map((l) => {
      const a = { dataset: /** @type {Record<string, string>} */ ({}), getAttribute: () => l.href, setAttribute: (_k, v) => { l.set = v; } };
      return { a, l };
    });
    carryLinks(/** @type {any} */ ({ querySelectorAll: () => links.map((x) => x.a) }), store);
    expect(links[0].l.set).toBe('/make/?crowd=dynamic&viewers=1200');
    expect(links[1].l.set).toBe('/make/?crowd=cynical&viewers=1200#step-2');
  });
  it('hands a look over once, from the tab or the URL, and only a look\'s id', () => {
    carry.put({ skin: 'terminal', crowd: 'dynamic' }, store);
    expect(carry.get('', store)).toEqual({ crowd: 'dynamic', skin: 'terminal' });
    expect(carry.take('', store)).toEqual({ crowd: 'dynamic', skin: 'terminal' });
    expect(carry.take('', store)).toEqual({ crowd: 'dynamic' });
    expect(carry.get('?skin=comic', store).skin).toBe('comic');
    for (const bad of ['<b>', 'Comic', 'x'.repeat(21), '../../a', 'a b']) expect(clean({ skin: bad })).toEqual({});
    store.setItem('slop.carry', JSON.stringify({ skin: 'arcade' }));
    const a = { dataset: /** @type {Record<string, string>} */ ({}), getAttribute: () => '/make/', setAttribute: (_k, v) => { a.set = v; }, set: '' };
    carryLinks(/** @type {any} */ ({ querySelectorAll: () => [a] }), store);
    expect(a.set).toBe('/make/?skin=arcade');
  });
});
