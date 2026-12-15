// The pure parts of the browser extraction, against v1's extract.js on the same inputs (and against
// fixed numbers, so a change on both sides still shows).
import { describe, it, expect, beforeAll } from 'vitest';
import { findPeaks, extraTimes, maxExtraFrames, levelsFrom, LEVEL_STEP } from '../../src/lib/media/adaptive.js';
import { wav16 } from '../../src/lib/media/audio.js';
import { isCompleteJpeg } from '../../src/lib/media/frames.js';
import { parseLiveChat } from '../../src/lib/replay.js';
import { sampleTimes } from '../../src/lib/jobs.js';
import { V1 } from './helpers.js';

let v1, v1api;
beforeAll(async () => {
  v1 = await import(`${V1}js/extract.js`);
  globalThis.location ??= { search: '', origin: 'http://localhost' };
  v1api = await import(`${V1}js/api.js`);
});

/** A loud-ish game soundtrack: a noise floor with sudden bangs. */
function levels(seed, n = 240) {
  let x = seed;
  const rnd = () => ((x = (x * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  return Array.from({ length: n }, (_, i) => (i % 37 === 11 || rnd() > 0.97 ? -8 - rnd() * 4 : -40 + rnd() * 8 - (rnd() > 0.99 ? 60 : 0)));
}

describe('adaptive sampling', () => {
  it('finds the same peaks and extra frames as v1', () => {
    for (const seed of [1, 7, 42, 1234, 99991]) {
      const db = levels(seed);
      const base = sampleTimes(db.length * LEVEL_STEP, 4);
      expect(findPeaks(db)).toEqual(v1.findPeaks(db));
      for (const max of [0, 1, 3, maxExtraFrames(base.length)]) expect(extraTimes(base, findPeaks(db), max)).toEqual(v1.extraTimes(base, v1.findPeaks(db), max));
    }
  });
  it('keeps the rules: +15% budget, 0.6 s apart, nothing at the very end', () => {
    expect([0, 1, 6, 7, 20, 100].map(maxExtraFrames)).toEqual([0, 1, 1, 1, 3, 15]);
    expect([0, 1, 6, 7, 20, 100].map(maxExtraFrames)).toEqual([0, 1, 6, 7, 20, 100].map(v1.maxExtraFrames));
    const base = [2, 6, 10, 14];
    const peaks = [[6.3, 20], [9, 15], [14, 12]];
    const extra = extraTimes(base, peaks, 5); // the peaks first, then 1 s before each, then 1 s after
    expect(extra).toEqual([5.3, 7.3, 8, 9, 13]);
    expect(extraTimes(base, peaks, 2)).toEqual([5.3, 9]);
    for (const t of extra) expect(Math.min(...base.map((b) => Math.abs(b - t)))).toBeGreaterThanOrEqual(0.6);
    expect(findPeaks([-30, -30, -30])).toEqual([]);
  });
  it('turns window sums into dBFS and drops a tail sliver', () => {
    expect(levelsFrom([0.5, 0, 0.001], [1, 4, 1], 8)).toEqual([-3, -96]);
    expect(levelsFrom([], [], 8)).toBeNull();
  });
});

describe('wav16', () => {
  it('writes the same bytes as v1: a 44-byte header, PCM16 mono, clipped', async () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1, -1, 2, -2, 0.25]);
    const a = new Uint8Array(await wav16(samples, 16000).arrayBuffer());
    expect(a).toEqual(new Uint8Array(await v1.wav16(samples, 16000).arrayBuffer()));
    const d = new DataView(a.buffer);
    expect(new TextDecoder().decode(a.slice(0, 4)) + new TextDecoder().decode(a.slice(8, 12))).toBe('RIFFWAVE');
    expect([d.getUint32(24, true), d.getUint16(22, true), d.getUint32(40, true), a.length]).toEqual([16000, 1, 16, 60]);
    expect([d.getInt16(50, true), d.getInt16(52, true), d.getInt16(54, true)]).toEqual([32767, -32768, 32767]);
  });
});

describe('frames', () => {
  it('accepts only complete JPEGs (SOI ... EOI)', () => {
    expect(isCompleteJpeg(new Uint8Array([0xff, 0xd8]), new Uint8Array([0xff, 0xd9]))).toBe(true);
    expect(isCompleteJpeg(new Uint8Array([0xff, 0xd8]), new Uint8Array([0xff, 0x00]))).toBe(false);
    expect(isCompleteJpeg(new Uint8Array([0x89, 0x50]), new Uint8Array([0xff, 0xd9]))).toBe(false);
  });
  it('samples the same regular timestamps as v1', () => {
    for (const [d, i] of [[45, 4], [60, 2], [10.1, 4], [3, 4], [600, 6], [7.9, 4]]) expect(sampleTimes(d, i)).toEqual(v1api.sampleTimes(d, i));
  });
});

describe('YouTube replay', () => {
  const raw = [
    JSON.stringify({ replayChatItemAction: { videoOffsetTimeMsec: '1234', actions: [{ addChatItemAction: { item: { liveChatTextMessageRenderer: {
      authorName: { simpleText: 'Big Fan 99!' }, message: { runs: [{ text: 'hello\u0007  there ' }, { emoji: { emojiId: '😂' } }, { emoji: { isCustomEmoji: true, emojiId: 'x' } }] } } } } }] } }),
    'not json',
    '',
    JSON.stringify({ replayChatItemAction: { videoOffsetTimeMsec: '500', actions: [{ addChatItemAction: { item: { liveChatPaidMessageRenderer: { authorName: { simpleText: '' }, message: { runs: [{ text: 'x'.repeat(300) }] } } } } }] } }),
    JSON.stringify({ replayChatItemAction: { actions: [{ addChatItemAction: { item: { liveChatViewerEngagementMessageRenderer: {} } } }] } }),
  ].join('\r\n');
  it('parses like v1, with the offset applied', () => {
    expect(parseLiveChat(raw, 2)).toEqual(v1.parseLiveChat(raw, 2));
    const out = parseLiveChat(raw, 2);
    expect(out[0]).toEqual({ name: 'Big_Fan_99', text: 'hello there 😂', t: 3.234 });
    expect(out[1].name).toBe('viewer');
    expect(out[1].text).toHaveLength(200);
    expect(out).toHaveLength(2);
  });
});
