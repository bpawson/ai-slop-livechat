// Who's watching as data (src/tool/room.js), the chat moments (like slopchat/generate.py parse_events), what
// Make sends, and where the chat gets loud (src/tool/moments.js) on the real demo chats cut to our clip.
import { describe, it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { crowdRoom, roomNow, setRoom, roomChanged, resetRoom, serverSettings, parseEvents, eventsValue, migrateCrowdSize, CHAT_DEFAULTS } from '../../src/tool/room.js';
import { EVENT_IDS, AUDIENCES, CONTENT_PRESETS, lineChars, EFFECT } from '../../src/tool/words.js';
import { bestBit, suggestMoments, perSecond, MIN_LEN, MAX_LEN } from '../../src/tool/moments.js';
import { fitChat } from '../../src/tool/sample.js';
import { DEMO_STYLES } from '../../src/lib/demo/fixtures.js';
import { SITE } from './helpers.js';

const brainrot = DEMO_STYLES.find((s) => s.name === 'brainrot');
const study = DEMO_STYLES.find((s) => s.name === 'studyhall');

describe('the room', () => {
  it("starts from the crowd's own room", () => {
    expect(crowdRoom(study)).toMatchObject({ audience: 'small', regulars: 0.75, helpfulness: 0.9, wordiness: 0.35, callbacks: true, events: 'all' });
  });
  it('an untouched dial follows the crowd; a moved one stays yours', () => {
    let cs = setRoom({}, brainrot, 'humor', 0.2);
    expect(roomNow(cs, study).humor).toBe(0.2);
    expect(roomNow(cs, study).regulars).toBe(0.75);
    expect(roomChanged(cs)).toBe(true);
    cs = setRoom(cs, brainrot, 'humor', brainrot.defaults.humor); // back to the crowd's own value: following again
    expect('humor' in cs).toBe(false);
    expect(roomChanged(cs)).toBe(false);
  });
  it("goes back to the crowd's settings and the usual pace, keeping what isn't the room", () => {
    const { settings, before } = resetRoom({ humor: 0.1, density: 2.5, seed: 7 });
    expect(settings).toEqual({ ...CHAT_DEFAULTS, seed: 7 });
    expect(before.humor).toBe(0.1);
  });
  it('sends the room as shown, through the server whitelist', () => {
    const { chat } = serverSettings({ humor: 0.3, streamer: '  Matt  ', junk: 1 }, brainrot);
    expect(chat).toMatchObject({ humor: 0.3, regulars: 0.4, audience: 'medium', streamer: 'Matt', density: 1, spam_waves: true });
    expect('junk' in chat).toBe(false);
  });
  it('reads and writes chat moments like the engine', () => {
    expect(parseEvents('all').size).toBe(13);
    expect(parseEvents('none').size).toBe(0);
    expect([...parseEvents('all,-mod,-copypasta')]).not.toContain('mod');
    expect(parseEvents('first,polls,nonsense')).toEqual(new Set(['first', 'polls']));
    expect(eventsValue(new Set(EVENT_IDS))).toBe('all');
    expect(eventsValue(new Set())).toBe('none');
    expect(eventsValue(new Set(EVENT_IDS.filter((e) => e !== 'mod')))).toBe('all,-mod');
    expect(eventsValue(new Set(['first']))).toBe('first');
    for (const v of ['all,-mod', 'first,polls', 'none']) expect(eventsValue(parseEvents(v))).toBe(v);
  });
  it('turns an old saved crowd size into the nearest audience', () => {
    expect(migrateCrowdSize({ crowd_size: 60 }, AUDIENCES)).toEqual({ audience: 'huge' });
    expect(migrateCrowdSize({ crowd_size: 30 }, AUDIENCES)).toEqual({});
    expect(migrateCrowdSize({ audience: 'tiny', crowd_size: 60 }, AUDIENCES)).toEqual({ audience: 'tiny' });
  });
  it('words: line length, effects, the 12 presets', () => {
    expect(lineChars(0)).toBe(24); expect(lineChars(0.25)).toBe(30); expect(lineChars(1)).toBe(42);
    expect(EFFECT.language('es')).toMatch(/Spanish/);
    expect(CONTENT_PRESETS).toHaveLength(12);
    for (const p of CONTENT_PRESETS) expect(p.overlay.bottom).toBeGreaterThan(p.overlay.top);
  });
});

describe('where the chat gets loud (our clip, real engine chats)', async () => {
  const span = JSON.parse(await readFile(`${SITE}public/media/clip.json`, 'utf8'));
  const crowds = ['brainrot', 'dynamic', 'wholesome', 'cynical'];
  const chats = await Promise.all(crowds.map(async (c) => fitChat(JSON.parse(await readFile(`${SITE}public/demo/chat.${c}.json`, 'utf8')), span.start, span.len)));

  it('cuts a chat to the clip: lines, pins and beats shifted to start at 0', () => {
    for (const c of chats) {
      expect(c.duration).toBe(span.len);
      expect(c.messages.every((m) => m.t >= 0 && m.t < span.len)).toBe(true);
      expect(c.messages.length).toBeGreaterThan(30);
      for (const b of c.plan?.bits || []) for (const x of b.beats) expect(x.t).toBeGreaterThanOrEqual(0);
    }
  });
  it('counts messages per second for the timeline', () => {
    const bins = perSecond(chats[0].messages, span.len);
    expect(bins).toHaveLength(Math.ceil(span.len));
    expect(bins.reduce((a, b) => a + b, 0)).toBeGreaterThan(20);
  });
  it('finds a best bit past the cold open and before the outro', () => {
    for (const c of chats) {
      const b = bestBit(c, span.len);
      expect(b).not.toBeNull();
      expect(b.t).toBeGreaterThanOrEqual(4.5);
      expect(b.t).toBeLessThanOrEqual(span.len - 6.75);
      expect(b.start).toBe(Math.max(0, b.t - 3));
      expect(b.why).toMatch(/messages in 8 seconds/);
    }
    expect(bestBit({ messages: [] }, 45)).toBeNull();
  });
  it('suggests Shorts: 15 to 60 s, no overlaps, loudest first, each with a caption', () => {
    for (const c of chats) {
      const ms = suggestMoments(c, span.len);
      expect(ms.length).toBeGreaterThan(0);
      for (const m of ms) {
        expect(m.end - m.start).toBeGreaterThanOrEqual(MIN_LEN - 0.01);
        expect(m.end - m.start).toBeLessThanOrEqual(MAX_LEN);
        expect(m.hook.length).toBeGreaterThan(0);
      }
      for (let i = 1; i < ms.length; i++) expect(ms[i].heat).toBeLessThanOrEqual(ms[i - 1].heat);
      const byStart = [...ms].sort((a, b) => a.start - b.start);
      for (let i = 1; i < byStart.length; i++) expect(byStart[i].start).toBeGreaterThanOrEqual(byStart[i - 1].end - 0.01);
    }
    expect(suggestMoments(chats[0], 10)).toEqual([]); // shorter than a Short
  });
});
