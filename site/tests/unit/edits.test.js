// The after-a-chat routes (saving edits, redo a part, watch pages) against v1's api-editor.js and publish.js:
// same method, URL and body. And the demo's versions of them.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createRealApi } from '../../src/lib/api.js';
import { createDemoApi } from '../../src/lib/demo/index.js';
import { demoRegenerate } from '../../src/lib/demo/edits.js';
import { recorder, diskFetch, V1 } from './helpers.js';
import { readFile } from 'node:fs/promises';

const chat = { style: 'dynamic', duration: 45, crowd: [{ name: 'a', role: 'viewer' }], messages: [{ t: 1, user: 'a', text: 'hi', kind: 'ai' }], pinned: [] };

let v1;
beforeAll(async () => {
  vi.stubGlobal('location', { search: '', origin: 'http://localhost', href: 'http://localhost/' });
  v1 = (await import(`${V1}js/api-editor.js`)).editorApi;
});
afterAll(() => vi.unstubAllGlobals());

const wire = ({ url, init }) => ({ url, method: init.method, body: init.body ? JSON.parse(init.body) : undefined });

describe('edit routes match v1', () => {
  for (const [name, ...args] of [['saveChat', 'j 1', 3, chat], ['saveChat', 'j1', 3, chat, true], ['regenerateWindow', 'j1', { generation: 2, t0: 4, t1: 34 }]]) {
    it(name, async () => {
      const a = recorder(), b = recorder();
      vi.stubGlobal('fetch', a.fetch);
      await v1[name](...args);
      await createRealApi({ fetch: b.fetch })[name](...args);
      expect(wire(b.calls[0])).toEqual(wire(a.calls[0]));
    });
  }

  it('watch pages use the routes publish.js used', async () => {
    const src = await readFile(`${V1}js/publish.js`, 'utf8');
    const b = recorder(), api = createRealApi({ fetch: b.fetch });
    await api.publish('j/1', { youtube_url: 'x', generation: 2 });
    await api.published();
    await api.updatePublished('ab c', { title: 't' });
    await api.unpublish('abc');
    expect(b.calls.map((c) => `${c.init.method} ${c.url}`)).toEqual(['POST /api/jobs/j%2F1/publish', 'GET /api/published', 'PUT /api/published/ab%20c', 'DELETE /api/published/abc']);
    for (const p of ['"POST", `/api/jobs/${encodeURIComponent(jobId)}/publish`', '"GET", "/api/published"', '"PUT", `/api/published/${encodeURIComponent(slug)}`', '"DELETE", `/api/published/${encodeURIComponent(slug)}`'])
      expect(src).toContain(p);
    expect(JSON.parse(b.calls[0].init.body)).toEqual({ youtube_url: 'x', generation: 2 });
  });
});

describe('demo edits', () => {
  it('redo keeps real and creator lines and stays inside the window', () => {
    const c = { messages: [
      ...Array.from({ length: 20 }, (_, i) => ({ t: i * 2, user: 'u' + i, text: 'line ' + i, kind: 'ai' })),
      { t: 11, user: 'fan', text: 'real one', kind: 'real' }, { t: 12, user: 'me', text: 'mine', kind: 'creator' }] };
    const out = demoRegenerate(c, 10, 20, 7);
    expect(out.messages.filter((m) => m.kind === 'real' || m.kind === 'creator')).toHaveLength(2);
    expect(out.messages.filter((m) => m.t < 10 || m.t >= 20)).toEqual(c.messages.filter((m) => m.t < 10 || m.t >= 20));
    expect(demoRegenerate(c, 10, 20, 7)).toEqual(out);
    expect(out.edits).toEqual([{ regenerated: [10, 20] }]);
  });

  it('a saved edit becomes a new version that chatJson returns as saved', async () => {
    const store = new Map();
    const local = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
    const api = createDemoApi({ fetch: diskFetch(), local, sleep: async () => {} });
    const j = await api.createJob({ duration_s: 45, interval: 4, style: 'dynamic', has_audio: false, title: 'x' });
    const st = JSON.parse(store.get('slop_demo_state_v2'));
    st.jobs[j.id].status = 'ready'; st.jobs[j.id].generations[0].status = 'done';
    store.set('slop_demo_state_v2', JSON.stringify(st));
    const api2 = createDemoApi({ fetch: diskFetch(), local, sleep: async () => {} });
    const edited = { ...chat, messages: [...chat.messages, { t: 2, user: 'me', text: 'added', kind: 'creator' }] };
    const r = await api2.saveChat(j.id, 1, edited);
    expect(r.generation).toBe(2);
    const back = await api2.chatJson(j.id, 2);
    expect(back.messages).toEqual(edited.messages);
    expect(back.duration).toBe(45);
    expect((await api2.chatJson(j.id, 1)).messages.length).toBeGreaterThan(100); // the fixture, untouched
    const auto = await api2.saveChat(j.id, 2, edited, true);
    expect(auto.generation).toBe(3);
    expect((await api2.saveChat(j.id, 3, chat, true)).generation).toBe(3); // an autosave updates itself in place
    const pub = await api2.publish(j.id, { youtube_url: 'https://youtu.be/abcdefghijk', generation: 3 });
    expect((await api2.published()).pages.map((p) => p.slug)).toEqual([pub.slug]);
    await api2.unpublish(pub.slug);
    expect((await api2.published()).used).toBe(0);
  });
});
