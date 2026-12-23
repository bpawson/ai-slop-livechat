// Shout-outs: which queued comments get into a chat (the most-liked first, as many as you pick), and the pinned
// comment for YouTube that lists every real viewer in it with their moment.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { readFile } from 'node:fs/promises';
import { pickReal } from '../../src/lib/realpick.js';
import { shoutout, stamp, SHOUT_HEAD, YT_COMMENT_MAX } from '../../src/lib/shoutout.js';
import { createDemoApi } from '../../src/lib/demo/index.js';
import { diskFetch } from './helpers.js';

// one table, checked here and by server/tests/test_community.py against the server's select_real
const PICK = JSON.parse(await readFile(new URL('../../../server/tests/data/real_pick_cases.json', import.meta.url), 'utf8'));
const queued = PICK.comments.map((/** @type {any} */ c) => ({ id: c.id, likes: c.likes, status: c.status || 'approved', used_at: c.used ? 99 : null, post_id: 1 }));

describe('the comments that go in pick the way the server picks', () => {
  for (const c of PICK.cases) it(c.why, () => expect(pickReal(queued, c.opts, c.cap).map((x) => x.id)).toEqual(c.ids));
  it("an unlimited plan stops at the server's 5000", () => {
    const many = Array.from({ length: 5003 }, (_, i) => ({ id: i + 1, status: 'approved', likes: i }));
    expect(pickReal(many, { source: 'unused', order: 'liked' }, 'unlimited')).toHaveLength(5000);
  });
});

describe('the demo weaves what Make asked for', () => {
  beforeAll(() => { vi.useFakeTimers({ now: new Date('2026-11-16T03:00:00Z') }); });
  afterAll(() => { vi.useRealTimers(); });
  it('the most-liked first, only as many as the slider says, the same ones every time the chat is read', async () => {
    const api = createDemoApi({ search: '?demo=1', origin: 'http://localhost', fetch: diskFetch(), sleep: async () => {} });
    await api.pasteImport({ text: 'name,message,likes\nann,a few,3\nbob,the big one,4000\ncy,no likes,\ndee,middling,20\n' });
    const pasted = (await api.comments('pending', { source: 'paste' })).comments;
    expect(Object.fromEntries(pasted.map((/** @type {any} */ c) => [c.name, c.likes]))).toEqual({ ann: 3, bob: 4000, cy: null, dee: 20 });
    await api.decideComments(pasted.map((/** @type {any} */ c) => c.id), 'approve');
    const job = await api.createJob({ duration_s: 45, interval: 4, style: 'brainrot', real: { source: 'unused', order: 'liked', count: 3 } });
    await api.startJob(job.id);
    for (let i = 0; i < 12; i++) { vi.advanceTimersByTime(2000); await api.getJob(job.id); }
    const j = /** @type {any} */ (await api.getJob(job.id));
    expect(j.generations[0].status).toBe('done');
    expect(j.generations[0]._picks).toBeUndefined();   // the picks stay inside the demo
    const real = (/** @type {any} */ c) => c.messages.filter((/** @type {any} */ m) => m.kind === 'real').map((/** @type {any} */ m) => m.text);
    // 4000, 20 and 3 likes; the approved ones without likes (and the 4th) wait
    const first = real(await api.chatJson(job.id, 1));
    expect([...first].sort()).toEqual(['a few', 'middling', 'the big one']);
    await api.decideComments([(await api.comments('pending')).comments[0].id], 'approve');   // approved later: not in this chat
    expect(real(await api.chatJson(job.id, 1)).sort()).toEqual([...first].sort());
  });
});

describe('the pinned comment', () => {
  const chat = (/** @type {any[]} */ msgs, /** @type {any[]} */ crowd = []) => ({ crowd, messages: msgs });
  it('says each real comment with its moment, in time order, and nothing else', () => {
    const c = chat([
      { t: 12.1, user: 'ann', text: 'you will fall off the bridge', kind: 'real' },
      { t: 3.9, user: 'bot1', text: 'W', kind: 'ai' },
      { t: 42.7, user: 'dan', text: 'bet you get a  shotgun kill', kind: 'real', source: 'discord' },
      { t: 50, user: 'me', text: 'thanks chat', kind: 'creator' },
      { t: 61, user: 'sara', text: 'part two?', kind: 'ai' },   // an older chat: the crowd says she's real
    ], [{ name: 'sara', role: 'real' }]);
    expect(shoutout(c)).toEqual({ text: `${SHOUT_HEAD}\n0:12 ann: you will fall off the bridge\n0:42 dan: bet you get a shotgun kill\n1:01 sara: part two?`, lines: 3, more: 0 });
  });
  it('moves to the video clock with an offset, and nothing to say when nobody real is in it', () => {
    expect(shoutout(chat([{ t: 5, user: 'ann', text: 'hi', kind: 'real' }]), { offset: 3600 }).text).toBe(`${SHOUT_HEAD}\n1:00:05 ann: hi`);
    expect(shoutout(chat([{ t: 5, user: 'x', text: 'hi', kind: 'ai' }]))).toEqual({ text: '', lines: 0, more: 0 });
    expect(shoutout(null)).toEqual({ text: '', lines: 0, more: 0 });
  });
  it("m:ss rounds down, so the link lands just before the line comes up", () => {
    expect([stamp(0), stamp(59.99), stamp(60), stamp(605.5), stamp(3599), stamp(3600), stamp(-4)]).toEqual(['0:00', '0:59', '1:00', '10:05', '59:59', '1:00:00', '0:00']);
  });
  it("stays inside YouTube's 10,000 characters: the comments left before the video first, then 'and N more'", () => {
    // 400 lines of about 80 characters: 31 left before the video (every 13th), the rest a Premiere's replay
    const msgs = Array.from({ length: 400 }, (_, i) => ({ t: i * 9, user: `viewer_${i}`, text: 'x'.repeat(60), kind: 'real', source: i % 13 ? 'replay' : 'dropbox' }));
    const s = shoutout(chat(msgs));
    expect(s.text.length).toBeLessThanOrEqual(YT_COMMENT_MAX);
    expect(s.text.length).toBeGreaterThan(YT_COMMENT_MAX - 100);
    expect(s.lines + s.more).toBe(400);
    expect(s.text.endsWith(`\nand ${s.more} more`)).toBe(true);
    const lines = s.text.split('\n').slice(1, -1), num = (/** @type {string} */ l) => +(l.match(/viewer_(\d+):/)?.[1] ?? -1);
    expect(lines).toHaveLength(s.lines);
    expect(lines.filter((l) => num(l) % 13 === 0)).toHaveLength(31);   // every one left before the video is in
    expect(lines.map(num)).toEqual([...lines.map(num)].sort((a, b) => a - b));   // in time order
    expect(shoutout(chat(msgs.slice(0, 3)), { max: 60 })).toEqual({ text: `${SHOUT_HEAD}\nand 3 more`, lines: 0, more: 3 });
  });
});
