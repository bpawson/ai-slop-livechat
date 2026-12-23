import { describe, it, expect } from 'vitest';
import { createHttp, ApiError, detailOf } from '../../src/lib/http.js';
import { recorder, json } from './helpers.js';

const noWait = async () => {};

describe('ApiError', () => {
  it('turns statuses into words a person can read', () => {
    expect(new ApiError(0, 'network').friendly).toMatch(/Can't reach the server/);
    expect(new ApiError(429, 'Request failed (429)').friendly).toMatch(/Slow down/);
    expect(new ApiError(429, 'Rate limit hit').friendly).toMatch(/Slow down/);
    expect(new ApiError(429, 'Only 3 jobs at once.').friendly).toBe('Only 3 jobs at once.');
    expect(new ApiError(502, undefined).friendly).toMatch(/server had a moment/);
    expect(new ApiError(500, 'Engine missing').friendly).toBe('Engine missing');
    expect(new ApiError(404, 'Job not found.', { detail: 'Job not found.' }).data).toEqual({ detail: 'Job not found.' });
  });
  it('reads detail, error or message, and old validation lists', () => {
    expect(detailOf(null, 500)).toBe('Request failed (500)');
    expect(detailOf({ detail: 'nope' }, 400)).toBe('nope');
    expect(detailOf({ error: 'bad' }, 400)).toBe('bad');
    expect(detailOf({ message: 'meh' }, 400)).toBe('meh');
    expect(detailOf({ detail: [{ msg: 'a' }, { loc: 1 }] }, 422)).toBe('a; {"loc":1}');
    expect(detailOf({ detail: '' }, 418)).toBe('Request failed (418)');
  });
});

describe('request', () => {
  it('sends JSON with the content type and same-origin credentials', async () => {
    const r = recorder();
    const req = createHttp({ fetch: r.fetch });
    expect(await req('POST', '/api/x', { json: { a: 1 } })).toEqual({ ok: true });
    expect(r.calls[0].url).toBe('/api/x');
    expect(r.calls[0].init).toMatchObject({ method: 'POST', body: '{"a":1}', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' } });
  });
  it('reads 204 as null, and text / blob on request', async () => {
    const req = createHttp({ fetch: async (u) => (u.endsWith('204') ? new Response(null, { status: 204 }) : new Response('hi')) });
    expect(await req('DELETE', '/204')).toBeNull();
    expect(await req('GET', '/t', { as: 'text' })).toBe('hi');
    expect(await (await req('GET', '/b', { as: 'blob' })).text()).toBe('hi');
  });
  it('throws ApiError with the server detail on a 4xx, without retrying', async () => {
    const r = recorder(() => json({ detail: 'Job not found.' }, 404));
    const err = await createHttp({ fetch: r.fetch, wait: noWait })('GET', '/api/jobs/1').catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect([err.status, err.message, r.calls.length]).toEqual([404, 'Job not found.', 1]);
  });
  it('retries a read on 503 and on a dropped connection, then succeeds', async () => {
    let n = 0;
    const req = createHttp({ wait: noWait, fetch: async () => { n++; if (n === 1) throw new TypeError('fetch failed'); if (n === 2) return json({}, 503); return json({ fine: true }); } });
    expect(await req('GET', '/api/me')).toEqual({ fine: true });
    expect(n).toBe(3);
  });
  it('gives up after the retries with the last error', async () => {
    const r = recorder(() => json({}, 502));
    const err = await createHttp({ fetch: r.fetch, wait: noWait, retries: 2 })('GET', '/x').catch((e) => e);
    expect([err.status, r.calls.length, err.friendly]).toEqual([502, 3, 'The server had a moment. Try again shortly.']);
    const down = await createHttp({ fetch: async () => { throw new TypeError('x'); }, wait: noWait })('GET', '/x').catch((e) => e);
    expect(down.status).toBe(0);
  });
  it('never retries a write', async () => {
    const r = recorder(() => json({}, 503));
    const err = await createHttp({ fetch: r.fetch, wait: noWait })('POST', '/api/jobs', { json: {} }).catch((e) => e);
    expect([err.status, r.calls.length]).toEqual([503, 1]);
    let n = 0;
    const net = await createHttp({ wait: noWait, fetch: async () => { n++; throw new TypeError('x'); } })('PUT', '/x').catch((e) => e);
    expect([net.status, n]).toEqual([0, 1]);
  });
  it('lets an abort through as an AbortError, never as ApiError, and never retries it', async () => {
    let n = 0;
    const req = createHttp({ fetch: async () => { n++; throw new DOMException('Cancelled', 'AbortError'); } });
    const err = await req('GET', '/x').catch((e) => e);
    expect([err.name, n]).toEqual(['AbortError', 1]);
  });
  it('stops waiting between retries when the signal aborts', async () => {
    const ac = new AbortController();
    const req = createHttp({ backoffMs: 10_000, fetch: async () => json({}, 503) });
    const p = req('GET', '/x', { signal: ac.signal }).catch((e) => e);
    ac.abort();
    expect((await p).name).toBe('AbortError');
  });
  it('per-call retries override the default, and base prefixes every path', async () => {
    const r = recorder(() => json({}, 503));
    await createHttp({ fetch: r.fetch, wait: noWait, base: 'http://api.test' })('GET', '/x', { retries: 0 }).catch(() => {});
    expect(r.calls.map((c) => c.url)).toEqual(['http://api.test/x']);
  });
});
