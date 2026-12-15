// Step 5's numbers and the upright frame, without a browser: the plan gates, the sizes on offer, the part to save,
// file names, and the 9:16 crop and caption maths (v1 export.js and app.js refreshExportUI / checkRange).
import { describe, it, expect } from 'vitest';
import { parseGate, capSize, shortSize, sizeOptions, shortSide, checkRange, fileName, chatFile } from '../../src/tool/export/sizes.js';
import { cropWindow, wrap, shortOverlay, SHORT_CHAT, paintVertical } from '../../src/tool/export/vertical.js';
import { PORTRAIT_OVERLAY } from '../../src/components/chat/skins.js';

describe('plan gates and sizes', () => {
  it('reads the plan export limit, with Free as the fallback', () => {
    expect(parseGate('1080p60')).toEqual({ short: 1080, fps: 60 });
    expect(parseGate('2160p60')).toEqual({ short: 2160, fps: 60 });
    expect(parseGate(undefined)).toEqual({ short: 720, fps: 30 });
    expect(parseGate('junk')).toEqual({ short: 720, fps: 30 });
  });
  it('caps the short side in even numbers and never grows a video', () => {
    expect(capSize(1920, 1080, 720)).toEqual({ width: 1280, height: 720 });
    expect(capSize(1080, 1920, 720)).toEqual({ width: 720, height: 1280 });
    expect(capSize(960, 540, 1080)).toEqual({ width: 960, height: 540 });
    expect(capSize(1001, 563, 480)).toEqual({ width: 854, height: 480 });
  });
  it('makes Shorts 1080 x 1920 only where the plan reaches 1080p', () => {
    expect(shortSize(1080)).toEqual({ width: 1080, height: 1920 });
    expect(shortSize(2160)).toEqual({ width: 1080, height: 1920 });
    expect(shortSize(720)).toEqual({ width: 720, height: 1280 });
  });
  it('offers the video as recorded and the steps under it, locked past the plan', () => {
    const free = sizeOptions(1920, 1080, parseGate('720p30'));
    expect(free.map((o) => o.value)).toEqual(['source', '720', '480']);
    expect(free[0]).toMatchObject({ disabled: true, label: 'As recorded, 1920 x 1080 (with bought minutes)' });
    expect(free.find((o) => o.value === '720')?.disabled).toBe(false);
    const pro = sizeOptions(3840, 2160, parseGate('2160p60'));
    expect(pro.map((o) => o.value)).toEqual(['source', '1440', '1080', '720', '480']);
    expect(pro.every((o) => !o.disabled)).toBe(true);
    expect(sizeOptions(960, 540, parseGate('720p30')).map((o) => o.value)).toEqual(['source', '480']);
  });
  it('turns a Size pick into a short side inside the plan', () => {
    expect(shortSide('source', 1920, 1080, parseGate('720p30'))).toBe(720);
    expect(shortSide('source', 1920, 1080, parseGate('1080p60'))).toBe(1080);
    expect(shortSide('480', 1920, 1080, parseGate('1080p60'))).toBe(480);
  });
});

describe('the part to save', () => {
  it('is the whole video unless you pick a part', () => {
    expect(checkRange({ part: false, from: '', to: '', duration: 45 })).toEqual({ range: { start: 0, end: 45 } });
  });
  it('says what is wrong, and with which field', () => {
    expect(checkRange({ part: true, from: '', to: '5', duration: 45 })).toMatchObject({ field: 'from' });
    expect(checkRange({ part: true, from: '3', to: '', duration: 45 })).toMatchObject({ field: 'to' });
    expect(checkRange({ part: true, from: '-1', to: '5', duration: 45 })).toMatchObject({ field: 'from' });
    expect(checkRange({ part: true, from: '50', to: '55', duration: 45 })).toMatchObject({ field: 'from' });
    expect(checkRange({ part: true, from: '10', to: '10.1', duration: 45 })).toMatchObject({ field: 'to' });
  });
  it('keeps a good part, cut to the end of the video', () => {
    expect(checkRange({ part: true, from: '10', to: '99', duration: 45 })).toEqual({ range: { start: 10, end: 45 } });
  });
});

describe('file names', () => {
  it('names every kind of save the way v1 did', () => {
    expect(fileName('clip', 'brainrot', 'mp4')).toBe('clip.aisloplivechat.brainrot.mp4');
    expect(fileName('clip', 'brainrot', 'green')).toBe('clip.aisloplivechat.brainrot.greenscreen.mp4');
    expect(fileName('clip', 'brainrot', 'json')).toBe('clip.aisloplivechat.brainrot.chat.json');
    expect(fileName('clip', 'dynamic', 'short', 125.4)).toBe('clip.aisloplivechat.dynamic.short-2m05s.mp4');
    expect(fileName('clip', 'dynamic', 'short-green', 4)).toBe('clip.aisloplivechat.dynamic.short-0m04s.greenscreen.mp4');
  });
  it('labels chat.json as AI', async () => {
    const d = JSON.parse(await chatFile({ style: 'x', messages: [{ t: 1, user: 'a', text: 'b' }] }).text());
    expect(d.ai_label).toBe('AI SLOP LIVECHAT');
    expect(d.messages).toHaveLength(1);
  });
});

describe('the upright frame', () => {
  it('takes the widest 9:16 window, slid by the crop position', () => {
    const mid = cropWindow(1080, 1920, 1920, 1080, 0.5);
    expect(mid.ch).toBe(1080);
    expect(mid.cw).toBeCloseTo(607.5);
    expect(mid.sx).toBeCloseTo((1920 - 607.5) / 2);
    expect(cropWindow(1080, 1920, 1920, 1080, 0).sx).toBe(0);
    expect(cropWindow(1080, 1920, 1920, 1080, 1).sx).toBeCloseTo(1920 - 607.5);
    expect(cropWindow(1080, 1920, 1920, 1080, 7).sx).toBeCloseTo(1920 - 607.5); // clamped
  });
  it('puts the chat in the upright spots, keeping your look', () => {
    const o = shortOverlay({ skin: 'purple', text_color: '#fff', side: 'right', top: 0.1 }, 'low');
    expect(o).toMatchObject({ skin: 'purple', text_color: '#fff', layout: 'portrait', side: PORTRAIT_OVERLAY.side, top: 0.6, bottom: 0.88 });
    expect(shortOverlay({}, 'nowhere')).toMatchObject(SHORT_CHAT.middle);
  });
  it('wraps a caption by width', () => {
    const ctx = { measureText: (/** @type {string} */ s) => ({ width: s.length * 10 }) };
    expect(wrap(ctx, 'one two three four', 90)).toEqual(['one two', 'three', 'four']);
    expect(wrap(ctx, 'supercalifragilistic', 50)).toEqual(['supercalifragilistic']);
  });
  it('letterboxes over a darkened copy and draws the chat after the picture', () => {
    const calls = [];
    const ctx = { save() {}, restore() {}, set filter(v) { calls.push(['filter', v]); }, measureText: () => ({ width: 1 }), strokeText() {}, fillText() {} };
    const draw = (...a) => calls.push(['draw', ...a.map((x) => Math.round(x))]);
    paintVertical(/** @type {any} */ (ctx), 1080, 1920, 1920, 1080, draw, { fit: 'letterbox' }, { draw: () => calls.push(['chat']) }, 3);
    expect(calls[0][0]).toBe('filter');
    expect(calls.filter((c) => c[0] === 'draw')).toHaveLength(2);
    expect(calls.at(-1)).toEqual(['chat']);
    expect(calls[2].slice(5)).toEqual([0, 230, 1080, 608]); // the whole frame, full width, under where a caption would go
  });
});
