// @ts-check
// The HTTP core: every call to the FastAPI server (routes under /api) goes through request().
// Errors come back as ApiError with a readable message. Reads (GET/HEAD) retry a couple of times on a
// dropped connection or a 502/503/504, with a short backoff; anything that changes state never retries,
// so a slow POST can't run twice.

/**
 * @typedef {'json' | 'blob' | 'text'} ResponseKind
 * @typedef {object} RequestOptions
 * @property {unknown} [json]      sent as a JSON body (sets Content-Type)
 * @property {BodyInit} [body]     sent as-is (FormData, Blob, File)
 * @property {Record<string, string>} [headers]
 * @property {AbortSignal} [signal]
 * @property {ResponseKind} [as]   how to read a 2xx body (default json; 204 gives null)
 * @property {number} [retries]    override the client's retry count for this call
 * @typedef {(method: string, path: string, opts?: RequestOptions) => Promise<any>} Request
 * @typedef {object} HttpOptions
 * @property {typeof fetch} [fetch]  injected for tests; defaults to the global fetch
 * @property {string} [base]         prefix for every path ('' = same origin)
 * @property {number} [retries]      extra attempts for reads (default 2)
 * @property {number} [backoffMs]    first retry delay; doubles each time (default 300)
 * @property {(ms: number, signal?: AbortSignal) => Promise<void>} [wait]
 */

export class ApiError extends Error {
  /**
   * @param {number} status   HTTP status, or 0 when the server couldn't be reached
   * @param {unknown} detail  the server's message (a string), anything else gives a generic one
   * @param {unknown} [data]  the parsed error body, if there was one
   */
  constructor(status, detail, data) {
    super(typeof detail === 'string' ? detail : `Request failed (${status})`);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }

  /** A message fit to show a person. */
  get friendly() {
    if (this.status === 0) return "Can't reach the server. Check your connection and try again.";
    if (this.status === 429) return this.message.includes('ate limit') || this.message === 'Request failed (429)'
      ? 'Slow down a little: too many requests. Try again in a minute.' : this.message;
    if (this.status >= 500 && this.message.startsWith('Request failed')) return 'The server had a moment. Try again shortly.';
    return this.message;
  }
}

/**
 * The readable part of an error body ({detail} from FastAPI; {error} / {message} from older routes).
 * @param {any} data
 * @param {number} status
 * @returns {string}
 */
export function detailOf(data, status) {
  if (!data) return `Request failed (${status})`;
  const d = data.detail ?? data.error ?? data.message;
  if (Array.isArray(d)) return d.map((x) => x.msg || JSON.stringify(x)).join('; '); // old servers; detail is a string now
  return typeof d === 'string' && d ? d : `Request failed (${status})`;
}

const RETRY_STATUS = new Set([502, 503, 504]);
const SAFE = new Set(['GET', 'HEAD']);

/** @param {unknown} e */
const isAbort = (e) => e instanceof Error && e.name === 'AbortError';

/**
 * Waits `ms`, or rejects with the signal's AbortError if it fires first.
 * @param {number} ms
 * @param {AbortSignal} [signal]
 * @returns {Promise<void>}
 */
export function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Cancelled', 'AbortError'));
    const done = () => { signal?.removeEventListener('abort', stop); resolve(); };
    const timer = setTimeout(done, ms);
    const stop = () => { clearTimeout(timer); reject(new DOMException('Cancelled', 'AbortError')); };
    signal?.addEventListener('abort', stop, { once: true });
  });
}

/**
 * Makes the request function every route module is built on.
 * @param {HttpOptions} [options]
 * @returns {Request}
 */
export function createHttp({ fetch: doFetch = (...a) => globalThis.fetch(...a), base = '', retries = 2, backoffMs = 300, wait: pause = wait } = {}) {
  /** @type {Request} */
  async function request(method, path, { json, body, headers = {}, signal, as = 'json', retries: tries } = {}) {
    /** @type {RequestInit & { headers: Record<string, string> }} */
    const init = { method, headers: { ...headers }, credentials: 'same-origin', signal };
    if (json !== undefined) { init.body = JSON.stringify(json); init.headers['Content-Type'] = 'application/json'; }
    else if (body !== undefined) init.body = body;
    const attempts = SAFE.has(method) ? 1 + (tries ?? retries) : 1;

    for (let n = 1; ; n++) {
      const last = n >= attempts;
      /** @type {Response} */
      let res;
      try {
        res = await doFetch(base + path, init);
      } catch (e) {
        if (isAbort(e)) throw e;
        if (last) throw new ApiError(0, 'network');
        await pause(backoffMs * 2 ** (n - 1), signal);
        continue;
      }
      if (!res.ok) {
        if (!last && RETRY_STATUS.has(res.status)) { await pause(backoffMs * 2 ** (n - 1), signal); continue; }
        let data = null;
        try { data = await res.json(); } catch { /* not json */ }
        throw new ApiError(res.status, detailOf(data, res.status), data);
      }
      if (as === 'blob') return res.blob();
      if (as === 'text') return res.text();
      if (res.status === 204) return null;
      return res.json();
    }
  }
  return request;
}
