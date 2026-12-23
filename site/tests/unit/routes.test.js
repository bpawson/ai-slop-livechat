// Every real route, called with the same arguments on the v1 client and on the new one: same method,
// same URL, same body, same headers. If a route moves on the server, both sides of this test say so.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createRealApi } from '../../src/lib/api.js';
import { toServerSettings, CHAT_KEYS } from '../../src/lib/settings.js';
import { editRoutes } from '../../src/lib/edits.js';
import { ACCOUNT_ROUTES } from './helpers.js';
import { lookRoutes } from '../../src/lib/looks.js';
import { recorder, V1 } from './helpers.js';

let v1;
beforeAll(async () => {
  vi.stubGlobal('location', { search: '', origin: 'http://localhost', href: 'http://localhost/' });
  v1 = await import(`${V1}js/api.js`);
});
afterAll(() => vi.unstubAllGlobals());

const blob = new Blob(['abc'], { type: 'audio/webm' });
const frames = [{ t: 1.5, blob: new Blob(['jpg1'], { type: 'image/jpeg' }) }, { t: 3, blob: new Blob(['jpg22'], { type: 'image/jpeg' }) }];
const CALLS = [
  ['me'], ['session'], ['plans'], ['magicLink', 'a@b.c', '/make/'], ['logout'], ['usage'],
  ['styles'], ['createCustomStyle', { name: 'x' }], ['updateCustomStyle', 7, { name: 'y' }], ['deleteCustomStyle', 7],
  ['createJob', { duration_s: 60, interval: 4 }], ['uploadAudio', 'j1', 0, blob], ['uploadAudio', 'j1', 1, new Blob(['x'])],
  ['uploadFrames', 'j1', frames], ['startJob', 'j1'], ['getJob', 'j1'], ['listJobs'], ['listJobs', 5], ['deleteJob', 'j1'],
  ['chatJson', 'j1'], ['chatJson', 'j1', 2], ['generate', 'j1', { style: 'wholesome' }],
  ['uploadReplay', 'j1', new Blob(['{}']), 12.5], ['uploadReplay', 'j1', new Blob(['{}'])], ['deleteReplay', 'j1'],
  ['checkout', 'creator'], ['portal'],
  ['publicPage', 'some one'], ['challenge', 'a/b'], ['postComment', 'x', { name: 'n', text: 't', website: '' }],
  ['profile'], ['saveProfile', { handle: 'abc' }], ['posts'], ['createPost', { title: 't' }], ['updatePost', 3, { open: false }], ['deletePost', 3],
  ['comments'], ['comments', 'approved', { unused: 1, source: 'discord' }], ['decideComments', [1, 2], 'approve'], ['blockAuthors', [4]],
  ['integrations'], ['discordInfo'], ['discordLinkCode'], ['discordSettings', { restrict_channel: true }], ['discordUnlink'],
  ['youtubeImport', { url: 'https://youtu.be/abcdefghijk' }], ['pasteImport', { text: 'a: b' }], ['webhookCreate'], ['webhookRevoke'], ['clearBlocks'],
  ['setup'], ['saveSetup', { step: 'make' }], ['checkHandle', 'Some Name'], ['youtubeChannel', '@me'],
  ['discordOAuthStart'], ['discordOAuthStart', 'make'], ['referrals'],
];

/** What went over the wire, in a comparable form. */
async function wire({ url, init }) {
  let body = init.body;
  if (body instanceof FormData) body = await Promise.all([...body.entries()].map(async ([k, v]) => [k, typeof v === 'string' ? v : { name: v.name, type: v.type, text: await v.text() }]));
  else if (body instanceof Blob) body = { type: body.type, text: await body.text() };
  return { url, method: init.method, headers: init.headers, credentials: init.credentials, body };
}

describe('real routes match v1', () => {
  it('covers every v1 route, and nothing extra', () => {
    const fresh = createRealApi({ fetch: recorder().fetch });
    const edits = new Set(Object.keys(editRoutes(() => null))); // v1 kept these in api-editor.js and publish.js (tests/unit/edits.test.js)
    for (const k of ACCOUNT_ROUTES) edits.add(k); // v1 kept these in ui.js, account.js and admin.js (tests/unit/accounts.test.js)
    for (const k of Object.keys(lookRoutes(() => null))) edits.add(k); // new: v1 kept looks in the browser only (tests/unit/looks.test.js)
    expect(Object.keys(fresh).filter((k) => !edits.has(k)).sort()).toEqual(Object.keys(v1.realApi).sort());
    expect(new Set(CALLS.map(([n]) => n))).toEqual(new Set(Object.keys(v1.realApi)));
  });
  for (const [name, ...args] of CALLS) {
    it(`${name}(${args.map((a) => JSON.stringify(a) ?? 'blob').join(', ').slice(0, 60)})`, async () => {
      const a = recorder(), b = recorder();
      vi.stubGlobal('fetch', a.fetch);
      await v1.realApi[name](...args);
      await createRealApi({ fetch: b.fetch })[name](...args);
      expect(a.calls).toHaveLength(1);
      expect(await wire(b.calls[0])).toEqual(await wire(a.calls[0]));
    });
  }
});

describe('settings', () => {
  it('whitelists and trims exactly like v1', () => {
    const ui = { density: 0.7, streamer: '  Bob  ', nope: 1, seed: 0, names: 'anyone', humor: null, language: undefined, extra: ' hi ' };
    expect(toServerSettings(ui)).toEqual(v1.toServerSettings(ui));
    expect(toServerSettings()).toEqual({ chat: {} });
    const all = Object.fromEntries(CHAT_KEYS.map((k) => [k, 1]));
    expect(toServerSettings(all)).toEqual(v1.toServerSettings(all));
  });
});
