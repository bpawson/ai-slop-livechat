// The routes v1's page scripts called on their own (ui.js's waitlist, account.js's export and delete, watch.js's
// public page, admin.js's owner panel), now in src/lib: same method, URL and body as v1's source says. And their
// demo versions.
import { describe, it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { createRealApi, isSignupsClosed, ApiError } from '../../src/lib/api.js';
import { createDemoApi } from '../../src/lib/demo/index.js';
import { recorder, diskFetch, json, V1, ACCOUNT_ROUTES } from './helpers.js';
import { parsePaste } from '../../src/lib/paste.js';
import { buyOptions } from '../../src/lib/plans.js';
import { loginError } from '../../src/components/account/signin.js';

const src = (f) => readFile(`${V1}js/${f}`, 'utf8');
const wire = ({ url, init }) => `${init.method} ${url}${init.body ? ` ${init.body}` : ''}`;

describe('account routes match v1', () => {
  it('every one is on the real client', () => {
    const api = createRealApi({ fetch: recorder().fetch });
    for (const k of ACCOUNT_ROUTES) expect(typeof api[k], k).toBe('function');
  });

  it('send what v1 sent', async () => {
    const b = recorder(), api = createRealApi({ fetch: b.fetch });
    await api.waitlist('a@b.c');
    await api.deleteAccount('a@b.c');
    await api.publicWatch('abcdefghij');
    await api.adminStats(); await api.adminPause({ pause_all: true }); await api.adminEconomy(false);
    await api.adminTestAlert(); await api.adminBackup(); await api.adminWaitlist();
    expect(b.calls.map(wire)).toEqual([
      'POST /api/waitlist {"email":"a@b.c"}', 'POST /api/account/delete {"email":"a@b.c"}', 'GET /api/public/watch/abcdefghij',
      'GET /api/admin/stats', 'POST /api/admin/pause {"pause_all":true}', 'POST /api/admin/economy {"on":false}',
      'POST /api/admin/test-alert', 'POST /api/admin/backup', 'GET /api/admin/waitlist']);
    const [ui, account, watch, admin] = await Promise.all(['ui.js', 'account.js', 'watch.js', 'admin.js'].map(src));
    expect(ui).toContain('fetch("/api/waitlist", { method: "POST"');
    expect(ui).toContain('JSON.stringify({ email })');
    expect(account).toContain('call("POST", "/api/account/delete", { email: input.value.trim() })');
    expect(account).toContain('call("GET", "/api/account/export")');
    expect(watch).toContain('fetch(`/api/public/watch/${slug}`');
    for (const s of ['req("GET", "/api/admin/stats")', 'req("POST", "/api/admin/pause", { [key]: next })', 'req("POST", "/api/admin/economy", { on: next })',
      'req("POST", "/api/admin/test-alert")', 'req("POST", "/api/admin/backup")', 'req("GET", "/api/admin/waitlist")']) expect(admin).toContain(s);
  });

  it('the export comes back as a file', async () => {
    const b = recorder(() => new Response('{"format":"x"}', { headers: { 'Content-Type': 'application/json' } }));
    const blob = await createRealApi({ fetch: b.fetch }).exportData();
    expect(b.calls[0].url).toBe('/api/account/export');
    expect(await blob.text()).toBe('{"format":"x"}');
  });

  it('knows a paused sign-up from any other 403', async () => {
    const closed = recorder(() => json({ detail: 'New accounts are paused.', code: 'signups_closed' }, 403));
    const e = await createRealApi({ fetch: closed.fetch, retries: 0 }).magicLink('new@b.c').catch((x) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect(isSignupsClosed(e)).toBe(true);
    expect(isSignupsClosed(new ApiError(403, 'nope', { detail: 'nope' }))).toBe(false);
    expect(isSignupsClosed(null)).toBe(false);
  });
});

describe('account demo routes', () => {
  const store = new Map();
  const local = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  const demo = () => createDemoApi({ fetch: diskFetch(), local, sleep: async () => {}, origin: 'http://x' });

  it('every one is in the demo too', () => {
    const api = demo();
    for (const k of ACCOUNT_ROUTES) expect(typeof api[k], k).toBe('function');
  });

  it('exports the demo state and never deletes the demo account', async () => {
    const api = demo();
    const data = JSON.parse(await (await api.exportData()).text());
    expect(data).toMatchObject({ demo: true, account: { email: 'demo@example.com' } });
    expect(data.creator_profile.handle).toBe('demo-creator');
    await expect(api.deleteAccount('someone@else.com')).rejects.toMatchObject({ status: 422 });
    expect(await api.deleteAccount(' Demo@Example.com ')).toEqual({ ok: true, demo: true });
    expect((await api.me()).user.email).toBe('demo@example.com');
  });

  it('plays the watch page layout demo with its real viewers', async () => {
    const w = await demo().publicWatch('anything');
    expect(w.youtube_id).toMatch(/^[\w-]{11}$/);
    const reals = w.chat.messages.filter((m) => m.kind === 'real');
    expect(reals).toHaveLength(4);
    expect(w.chat.messages.map((m) => m.t)).toEqual([...w.chat.messages.map((m) => m.t)].sort((a, b) => a - b));
    expect(w.creator.page_url).toBe('/c/demo-creator');
  });

  it('owner panel: numbers in the server shape, and the switches stick', async () => {
    const api = demo();
    const s = await api.adminStats();
    expect(s.daily.days).toHaveLength(30);
    expect(Object.keys(s)).toEqual(expect.arrayContaining(['users', 'money', 'usage', 'guard', 'worker', 'switches', 'daily', 'jobs', 'costs', 'openai', 'comments', 'published', 'referrals', 'top_errors_7d', 'ops']));
    await api.adminPause({ pause_free: true });
    await api.adminEconomy(true);
    const after = await demo().adminStats();
    expect(after.switches).toMatchObject({ pause_free: true, pause_all: false, economy: true });
    expect(after.guard.paused_free).toBe(true);
    expect((await api.adminWaitlist()).count).toBe(2);
  });
});

// The Sign in face's ?login_error=: the server's own messages in our words; anything else one plain line
const AUTH_PY = await readFile(new URL('../../../server/app/auth.py', import.meta.url), 'utf8');
describe('what Sign in says about a link that did not work', () => {
  const unknown = loginError('anything else');
  it("knows every message the server's verify step sends, and says each its own way", () => {
    const sent = [...AUTH_PY.matchAll(/HTTPException\(4\d\d, "(This sign-in link[^"]+|This account is suspended\.)"\)/g)].map((x) => x[1]);
    sent.push(/SIGNUPS_CLOSED = "([^"]+)"/.exec(AUTH_PY)?.[1] || '');
    expect(sent.length).toBeGreaterThanOrEqual(5);
    for (const s of sent) expect(loginError(s)?.todo, s).not.toBe(unknown?.todo);
    expect(loginError('This sign-in link expired. Request a new one.')?.todo).toMatch(/Links last 15 minutes/);
  });
  it("never shows words someone put in the link", () => {
    const phish = 'Your account is locked. Call +1 555 0100 or visit evil.example to keep your minutes';
    expect(JSON.stringify(loginError(phish))).not.toMatch(/locked|555|evil/);
    expect(loginError(phish)).toEqual({ said: "That sign-in link didn't work.", todo: 'Put your email in below to get a new one.' });
    expect(loginError('expired, call 555')?.said).toBe("That sign-in link didn't work."); // close to a real one is not one
    expect(loginError('')).toBeNull();
    expect(loginError(null)).toBeNull();
  });
});

// Account's buy buttons: one for each minute pack the server's catalog sells, never a subscription or a top-up
describe('what Account offers to buy', () => {
  const closed = { plans: [{ id: 'free', price_usd: 0 }], topup: { minutes: 150, price_usd: 10 } };
  const packs = { plans: [{ id: 'free', price_usd: 0 }], packs: [{ id: 'pack60', minutes: 60, price_usd: 5 }, { id: 'pack150', minutes: 150, price_usd: 10 }, { id: 'pack450', minutes: 450, price_usd: 25 }] };
  it('nothing when the catalog sells no packs (a top-up is not for sale)', () => {
    expect(buyOptions(closed)).toEqual([]);
    expect(buyOptions(null)).toEqual([]);
  });
  it('one button per pack, its id the checkout price the server takes', () => {
    expect(buyOptions(packs)).toEqual([{ price: 'pack60', label: '60 minutes, $5' }, { price: 'pack150', label: '150 minutes, $10' }, { price: 'pack450', label: '450 minutes, $25' }]);
  });
  it('the demo checkout takes every price Account offers', async () => {
    const store = new Map(), local = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
    const api = createDemoApi({ fetch: diskFetch(), local, sleep: async () => {}, origin: 'http://x' });
    for (const o of buyOptions(await api.plans())) await expect(api.checkout(o.price)).resolves.toMatchObject({ url: expect.any(String) });
  });
});

// one table, checked here and by server/tests/test_integrations.py against the server's parse_paste
const PASTE_CASES = JSON.parse(await readFile(new URL('../../../server/tests/data/paste_cases.json', import.meta.url), 'utf8')).cases;
describe('paste box reads what the server reads', () => {
  for (const c of PASTE_CASES) it(c.why, () => expect(parsePaste(c.text, c.format)).toEqual({ rows: c.rows, extra: c.extra || 0 }));
  it('stops at 500 lines', () => {
    const big = parsePaste(Array.from({ length: 520 }, (_, i) => `line ${i}`).join('\n'));
    expect([big.rows.length, big.extra]).toEqual([500, 20]);
  });
  it('the demo imports those rows into the queue', async () => {
    const api = createDemoApi({ fetch: diskFetch(), sleep: async () => {} });
    const r = await api.pasteImport({ text: 'Name\tMessage\nann\tyou will miss that jump\nbob\tthe boss has a phase 2\n' });
    expect([r.imported, r.lines]).toEqual([2, 2]);
    const q = (await api.comments('pending', { source: 'paste' })).comments.map((c) => [c.name, c.text]);
    expect(q.slice(0, 2)).toEqual([['bob', 'the boss has a phase 2'], ['ann', 'you will miss that jump']]);
  });
});
