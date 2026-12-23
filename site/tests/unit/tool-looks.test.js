// Your own looks (src/tool/look-mine.js): saved by name, the newest first, never the label's text or size, and
// whatever a browser kept is read back safely.
import { describe, it, expect, beforeEach } from 'vitest';
import { saveLook, keepable, isLook, readLooks, MAX_LOOKS } from '../../src/tool/look-mine.js';
import { DEFAULT_OVERLAY } from '../../src/components/chat/skins.js';

const mine = { ...DEFAULT_OVERLAY, skin: 'terminal', panel_color: '#112233', label: 'NOT AI', label_scale: 0.2, side: 'left', width: 0.3 };

describe('your looks', () => {
  it('keep the look and the spot, never the label\'s text or size or anything unknown', () => {
    const k = keepable({ ...mine, evil: '<script>' });
    expect(k).toMatchObject({ skin: 'terminal', panel_color: '#112233', side: 'left', width: 0.3 });
    expect(k).not.toHaveProperty('label'); expect(k).not.toHaveProperty('label_scale'); expect(k).not.toHaveProperty('evil');
  });
  it('save by name: a name already there is replaced, newest first, at most twelve', () => {
    let { list, replaced } = saveLook([], '  My   stream look ', mine, 1);
    expect(list).toEqual([{ name: 'My stream look', o: keepable(mine), at: 1 }]); expect(replaced).toBe(false);
    ({ list, replaced } = saveLook(list, 'my STREAM look', DEFAULT_OVERLAY, 2));
    expect(list).toHaveLength(1); expect(list[0].name).toBe('my STREAM look'); expect(replaced).toBe(true);
    for (let i = 0; i < 20; i++) ({ list } = saveLook(list, `Look ${i}`, mine, 10 + i));
    expect(list).toHaveLength(MAX_LOOKS); expect(list[0].name).toBe('Look 19');
    expect(() => saveLook(list, '   ', mine)).toThrow(/name/);
    expect(saveLook([], 'x'.repeat(80), mine).list[0].name).toHaveLength(30);
  });
  it('know when the chat is wearing one', () => {
    const l = saveLook([], 'a', mine).list[0];
    expect(isLook({ ...mine, label: 'AI SLOP LIVECHAT', label_scale: 1.5 }, l)).toBe(true);
    expect(isLook({ ...mine, width: 0.31 }, l)).toBe(false);
  });
});

describe('what the browser kept', () => {
  const store = new Map();
  beforeEach(() => {
    store.clear();
    globalThis.localStorage = /** @type {any} */ ({ getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) });
  });
  it('reads back only real looks', () => {
    store.set('slop_looks', JSON.stringify([{ name: 'ok', o: { skin: 'comic', nope: 1 }, at: 3 }, { name: '', o: {} }, null, 'junk', { name: 'no look' }]));
    expect(readLooks()).toEqual([{ name: 'ok', o: { skin: 'comic' }, at: 3 }]);
    store.set('slop_looks', '{not json');
    expect(readLooks()).toEqual([]);
    store.set('slop_looks', JSON.stringify({ name: 'not a list' }));
    expect(readLooks()).toEqual([]);
  });
});
