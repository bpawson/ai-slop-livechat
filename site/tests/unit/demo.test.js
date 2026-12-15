// The demo backend (?demo=1) against v1's: one scripted session (sign in, make a chat, watch it think,
// restyle with real comments, run the community side) played on both, every answer compared. Time and
// randomness are pinned, so any difference is a behaviour change.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createDemoApi } from '../../src/lib/demo/index.js';
import { diskFetch, settle, V1 } from './helpers.js';
import { editRoutes } from '../../src/lib/edits.js';
import { ACCOUNT_ROUTES } from './helpers.js';
import { lookRoutes } from '../../src/lib/looks.js';

const ORIGIN = 'http://localhost:8000';
const LIVECHAT = [
  { replayChatItemAction: { videoOffsetTimeMsec: '1500', actions: [{ addChatItemAction: { item: { liveChatTextMessageRenderer: { authorName: { simpleText: 'Real Fan' }, message: { runs: [{ text: 'first!' }, { emoji: { emojiId: '🔥' } }] } } } } }] } },
  { replayChatItemAction: { videoOffsetTimeMsec: '9000', actions: [{ addChatItemAction: { item: { liveChatPaidMessageRenderer: { authorName: { simpleText: 'rich' }, message: { runs: [{ text: 'take my money' }] } } } } }] } },
].map((x) => JSON.stringify(x)).join('\n');

/** Plays `name(...args)` on both demos at the same instant and returns both answers. */
async function both(apis, name, ...args) {
  const run = (api) => Promise.resolve().then(() => api[name](...args)).catch((e) => ({ error: e.message, status: e.status, abort: e.name === 'AbortError' }));
  const [a, b] = await settle(vi, Promise.all(apis.map(run)));
  return [unslime(a), b];
}

/** The one thing the demo changed on purpose: the demo creator's colour is the block's yellow, not v1's slime. */
const unslime = (x) => {
  const s = x && typeof x === 'object' && !(x instanceof Blob) ? JSON.stringify(x) : '';
  return s.includes('"#5bfd28"') ? JSON.parse(s.replaceAll('"#5bfd28"', '"#f5c400"')) : x;
};

/** Both demos on one script; `nextSearch` when the new one plays a different visitor (a pack holder for v1's Pro). */
async function session(search, nextSearch = search) {
  vi.resetModules();
  vi.stubGlobal('location', { search, origin: ORIGIN, href: ORIGIN + '/' + search });
  const v1 = (await import(`${V1}js/api.js`)).demoApi;
  const next = createDemoApi({ search: nextSearch, origin: ORIGIN, fetch: diskFetch() });
  return [v1, next];
}

beforeAll(() => {
  vi.useFakeTimers({ now: new Date('2026-11-08T03:00:00Z') });
  vi.stubGlobal('fetch', diskFetch());
  vi.stubGlobal('localStorage', undefined);
  vi.stubGlobal('sessionStorage', undefined);
  vi.spyOn(Math, 'random').mockReturnValue(0.4242);
});
afterAll(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** What v1 said that the demo now says differently on purpose: packs only, so no plan list and no "needs a plan". */
const PACKS_ONLY = new Set(['plans', 'checkout']);
/** The answers that describe the visitor (their plan, their minutes): a pack holder playing v1's Pro differs there, and
 *  'sells the three packs' checks the pack holder's own. */
const WHO = new Set(['me', 'session', 'usage']);
let visitor = false;
/** v1's answer as a pack holder gets it today: the pack's limits where Pro's were bigger, the pack's name. */
const asNow = (/** @type {any} */ x) => {
  if (!x || typeof x !== 'object' || x instanceof Blob) return x;
  // v1's demo said bonus minutes last 180 days; the server (referrals.py BONUS_VALID_DAYS) gives 365, and so does the demo now
  // and its invite bonus was 60 + 30; the server's is 30 + 15 now (referrals.py; COST.md), so one reward earns 30
  let s = JSON.stringify(x).replace('needs the Creator or Pro plan', 'needs a pack').replace('"valid_days":180', '"valid_days":365')
    .replace('"referrer_minutes":60,"referee_minutes":30', '"referrer_minutes":30,"referee_minutes":15')
    .replace('"rewarded":1,"blocked":0,"minutes_earned":60', '"rewarded":1,"blocked":0,"minutes_earned":30');
  if (visitor) s = s.replace('"custom_limit":"unlimited"', '"custom_limit":3').replace('"plan":"pro"', '"plan":"payg"')
    .replace('The Pro plan handles videos up to 180 minutes.', 'The Pay as you go plan handles videos up to 45 minutes.');
  return JSON.parse(s);
};
/** Comments carry their likes now (YouTube's count, a paste's likes column); v1 didn't keep them. */
const unliked = (/** @type {any} */ x) => (!x || typeof x !== 'object' || x instanceof Blob ? x : JSON.parse(JSON.stringify(x, (k, v) => (k === 'likes' ? undefined : v))));
/** v1 wove a chat's queued comments into the fixture video's opening, outside our clip, so Make never showed them;
 *  now they land inside the clip (it starts CLIP_START into the fixture video). Back where v1 put them, in v1's order. */
const CLIP_START = JSON.parse(readFileSync(new URL('../../public/media/clip.json', import.meta.url), 'utf8')).start;
const unclipped = (/** @type {any} */ x) => {
  if (!Array.isArray(x?.messages)) return x;
  const moved = (/** @type {any} */ m) => m.kind === 'real' && m.source !== 'replay' && m.t >= CLIP_START;
  return { ...x, messages: [...x.messages.filter((/** @type {any} */ m) => !moved(m)), ...x.messages.filter(moved).map((/** @type {any} */ m) => ({ ...m, t: +(m.t - CLIP_START).toFixed(6) }))]
    .sort((/** @type {any} */ p, /** @type {any} */ q) => p.t - q.t) };
};
const same = async (apis, name, ...args) => {
  const [a, b] = await both(apis, name, ...args);
  if (!PACKS_ONLY.has(name) && !(visitor && WHO.has(name))) expect(unclipped(unliked(b)), name).toEqual(asNow(a));
  return b;
};

describe('demo backend matches v1', () => {
  it('has every v1 demo route', async () => {
    const [v1, next] = await session('');
    const edits = new Set(Object.keys(editRoutes(() => null))); // v1's demo kept these in api-editor.js (tests/unit/edits.test.js)
    for (const k of ACCOUNT_ROUTES) edits.add(k); // v1 kept these in ui.js, account.js and admin.js (tests/unit/accounts.test.js)
    for (const k of Object.keys(lookRoutes(() => null))) edits.add(k); // new: v1 kept looks in the browser only (tests/unit/looks.test.js)
    expect(Object.keys(next).filter((k) => !edits.has(k)).sort()).toEqual(Object.keys(v1).sort());
  });

  // v1's demo visitor was on Pro; ours holds a pack, which unlocks the same tool (every crowd, the integrations)
  it("plays a whole pack holder's session the same as v1's Pro", async () => {
    const apis = await session('?demo=1&plan=pro', '?demo=1');
    visitor = true;
    for (const name of ['me', 'session', 'plans', 'usage', 'styles', 'referrals', 'setup', 'profile', 'posts', 'integrations', 'discordInfo', 'listJobs'])
      await same(apis, name);
    await same(apis, 'comments');
    await same(apis, 'comments', 'all');
    await same(apis, 'comments', 'approved', { source: 'webhook' });
    await same(apis, 'publicPage', 'demo-creator');
    await same(apis, 'publicPage', 'somebody-else');
    await same(apis, 'challenge', 'demo');
    await same(apis, 'createCustomStyle', {});

    // make a chat from the sample clip, then watch the fake worker think
    const job = await same(apis, 'createJob', { duration_s: 45, interval: 4, has_audio: true, audio_format: 'webm', title: 'sample-fortnite-clip.mp4',
      style: 'dynamic', settings: { chat: { audience: 'huge', humor: 0.6 } }, real: { source: 'none' } });
    const id = job.id;
    await same(apis, 'createJob', { duration_s: 99999, interval: 4 });
    await same(apis, 'uploadAudio', id, 0, new Blob(['opus']));
    await same(apis, 'uploadAudio', id, 1, new Blob([]));
    await same(apis, 'uploadFrames', id, [{ t: 2, blob: new Blob(['j']) }, { t: 6, blob: new Blob(['k']) }]);
    await same(apis, 'startJob', id);
    const seen = new Set();
    for (const step of [0, 1500, 2000, 3000, 4000, 9000, 3000, 2000, 2000, 2000]) {
      vi.advanceTimersByTime(step);
      const j = await same(apis, 'getJob', id);
      seen.add(j.state); for (const k of Object.keys(j.peek || {})) seen.add(`peek.${k}`);
    }
    // the session really went through every stage, so the comparison above covered them
    expect([...seen]).toEqual(expect.arrayContaining(['analyzing', 'generating', 'done', 'peek.watch', 'peek.story', 'peek.cast', 'peek.write']));
    expect((await same(apis, 'chatJson', id)).messages.length).toBeGreaterThan(100);
    await same(apis, 'generate', id, { style: 'wholesome', settings: { chat: { language: 'en' } }, real: { source: 'unused' } });
    await same(apis, 'uploadReplay', id, new Blob([LIVECHAT]), 2);
    for (const step of [500, 3000, 3000, 3000]) { vi.advanceTimersByTime(step); await same(apis, 'getJob', id); }
    const woven = await same(apis, 'chatJson', id, 2);
    expect(woven.messages.filter((m) => m.kind === 'real').map((m) => m.source)).toEqual(expect.arrayContaining(['dropbox', 'webhook']));
    await same(apis, 'chatJson', id, 9);
    await same(apis, 'listJobs');
    await same(apis, 'usage');
    await same(apis, 'deleteReplay', id);

    // the community side
    await same(apis, 'postComment', 'demo-creator', { name: 'viewer_1', text: 'hello', challenge: 'demo.x', nonce: 5, website: '' });
    await same(apis, 'postComment', 'demo-creator', { name: 'bot', text: 'spam', challenge: 'demo.x', nonce: 5, website: 'http://spam' });
    await same(apis, 'postComment', 'demo-creator', { name: 'x', text: 'y' });
    await same(apis, 'decideComments', [1, 2], 'approve');
    await same(apis, 'decideComments', [4], 'reject');
    await same(apis, 'decideComments', [5], 'delete');
    await same(apis, 'blockAuthors', [6, 7]);
    await same(apis, 'pasteImport', { text: 'anna: great video\nno name here\nhttp://x: link\n\n' + 'x'.repeat(200), post_id: '1' });
    await same(apis, 'pasteImport', { text: '   ' });
    await same(apis, 'youtubeImport', { url: 'https://www.youtube.com/watch?v=abcdefghijk' });
    await same(apis, 'youtubeImport', { url: 'abcdefghijk' });
    await same(apis, 'youtubeImport', { url: 'not a link' });
    await same(apis, 'comments', 'pending', { post_id: 1, unused: true });
    await same(apis, 'discordLinkCode');
    await same(apis, 'discordSettings', { restrict_channel: false, label: '  The Squad  ' });
    await same(apis, 'integrations');
    await same(apis, 'discordUnlink');
    await same(apis, 'discordSettings', { label: 'x' });
    await same(apis, 'webhookCreate');
    await same(apis, 'webhookRevoke');
    await same(apis, 'clearBlocks');
    await same(apis, 'saveProfile', { handle: 'new-handle', bio: 'hi' });
    await same(apis, 'saveProfile', { handle: 'NO' });
    const post = await same(apis, 'createPost', { title: 'Next one', body: 'go' });
    await same(apis, 'updatePost', post.id, { open: false });
    await same(apis, 'posts');
    await same(apis, 'publicPage', 'new-handle');
    await same(apis, 'deletePost', post.id);
    await same(apis, 'saveSetup', { step: 'channel', preset: 'fortnite', finished: true });
    await same(apis, 'saveSetup', { preset: '', finished: false });
    await same(apis, 'checkHandle', 'Mr Beast');
    await same(apis, 'checkHandle', 'demo-creator');
    await same(apis, 'youtubeChannel', 'https://youtube.com/@coolguy');
    await same(apis, 'youtubeChannel', '@fresh.name');
    await same(apis, 'youtubeChannel', '!!');
    await same(apis, 'discordOAuthStart');
    await same(apis, 'setup');
    await same(apis, 'checkout', 'pro'); // packs only: played for the timing, its answer checked below
    await same(apis, 'portal');
    await same(apis, 'magicLink', 'a@b.c');
    await same(apis, 'logout');
    await same(apis, 'deleteCustomStyle', 1);
    await same(apis, 'deleteJob', id);
    await same(apis, 'getJob', id);
    await same(apis, 'chatJson', id);
  }, 30_000);   // a whole session against v1, fixtures read from disk: it can pass the 5 s default on a busy machine

  it('gates the Free plan the same way', async () => {
    const apis = await session('?plan=free');
    for (const name of ['me', 'styles', 'plans', 'integrations', 'setup', 'discordLinkCode', 'webhookCreate', 'discordOAuthStart', 'usage']) await same(apis, name);
    await same(apis, 'youtubeImport', { url: 'abcdefghijk' });
    await same(apis, 'createJob', { duration_s: 11 * 60, interval: 4 });
    await same(apis, 'youtubeChannel', '@someone');
  });

  // packs only, no subscription: the one place the demo leaves v1 on purpose (v1 sold Creator and Pro and a top-up)
  it('sells the three packs and nothing else', async () => {
    const [, next] = await session('');
    const cat = await settle(vi, next.plans());
    expect(cat.plans.map((p) => p.id)).toEqual(['free']);
    expect(cat.packs.map((p) => [p.id, p.minutes, p.price_usd, p.expires])).toEqual([['pack60', 60, 5, null], ['pack150', 150, 10, null], ['pack450', 450, 25, null]]);
    expect(cat).not.toHaveProperty('topup');
    expect(cat).not.toHaveProperty('lineup');
    expect((await settle(vi, next.checkout('pack150'))).url).toBe('/pricing/?checkout=demo&price=pack150');
    for (const old of ['pro', 'creator', 'topup', 'pack']) await expect(settle(vi, next.checkout(old))).rejects.toMatchObject({ status: 422 });
    expect((await settle(vi, next.me())).plan).toBe('payg'); // the demo's visitor holds a pack
  });

  it('resetDemo brings back the starting state', async () => {
    const [, next] = await session('');
    await settle(vi, next.saveProfile({ handle: 'changed' }));
    next.resetDemo();
    expect((await next.profile()).profile.handle).toBe('demo-creator');
  });
});
