// Shared test helpers. fixtures/v1 holds the client modules of the site's first version: they are
// the reference the moved code is compared against, so "same endpoints and behaviour" is checked, not assumed.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const SITE = fileURLToPath(new URL('../../', import.meta.url));
export const V1 = fileURLToPath(new URL('../fixtures/v1/', import.meta.url));

/** A fetch stand-in that records every call and answers from `reply(url, init)`. */
export function recorder(reply = () => json({ ok: true })) {
  const calls = [];
  const fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); return reply(String(url), init); };
  return { calls, fetch };
}

/** Routes that v1 called from its page scripts (ui.js, account.js, watch.js, admin.js). */
export const ACCOUNT_ROUTES = ['waitlist', 'exportData', 'deleteAccount', 'publicWatch', 'adminStats', 'adminPause', 'adminEconomy', 'adminTestAlert', 'adminBackup', 'adminWaitlist'];

export const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

/** A fetch that serves files from disk: site paths (/demo/x.json) from public/, and v1's own demo files from there too. The file is read at
 *  once and its answer settles in a microtask, with no real I/O in between, so a session on fake timers advances by
 *  exactly the same steps however busy the machine is. */
export function diskFetch() {
  return async (url) => {
    const u = String(url);
    const path = u.startsWith('file://') ? fileURLToPath(u).replace(`${V1}demo/`, `${SITE}public/demo/`) : `${SITE}public${new URL(u, 'http://x').pathname}`;
    let body;
    try { body = readFileSync(path); } catch { return answer(404, Buffer.from('not found')); }
    return answer(200, body);
  };
}
/** The parts of a Response the demo reads, already in memory. @param {number} status @param {Buffer} body */
const answer = (status, body) => ({
  ok: status < 400, status, headers: new Headers({ 'Content-Type': 'application/json' }),
  json: async () => JSON.parse(body.toString('utf8')), text: async () => body.toString('utf8'),
  blob: async () => new Blob([body]), arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
});

/** Lets a promise that waits on fake timers finish. */
export async function settle(vi, p) {
  let done = false;
  p.then(() => { done = true; }, () => { done = true; });
  while (!done) await vi.advanceTimersByTimeAsync(50);
  return p;
}
