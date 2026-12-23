// Chat-editor calls (server/app/editor.py; plus a probe for server/app/watch.py), same conventions as api.js:
// same-origin fetch, {detail} errors as ApiError, and an in-browser mock in demo mode (?demo=1).
import { DEMO, ApiError } from "./api.js";

async function req(method, path, json) {
  let res;
  try {
    res = await fetch(path, { method, credentials: "same-origin", headers: json ? { "Content-Type": "application/json" } : {}, body: json ? JSON.stringify(json) : undefined });
  } catch (e) { if (e.name === "AbortError") throw e; throw new ApiError(0, "network"); }
  if (!res.ok) {
    let data = null;
    try { data = await res.json(); } catch { /* not json */ }
    const d = data?.detail;
    throw new ApiError(res.status, typeof d === "string" && d ? d : `Request failed (${res.status})`, data);
  }
  return res.json();
}

// Only the editable parts go to the server; metadata always comes from the source generation.
const editable = (chat) => ({ crowd: chat.crowd, messages: chat.messages, pinned: chat.pinned || [] });

const real = {
  // -> {generation, job}
  saveChat: (jobId, generation, chat, auto = false) => req("POST", `/api/jobs/${encodeURIComponent(jobId)}/chat`, { generation, chat: editable(chat), auto }),
  // body {generation, t0, t1, style?, settings?} -> {generation, minutes_charged, job}
  regenerateWindow: (jobId, body) => req("POST", `/api/jobs/${encodeURIComponent(jobId)}/regenerate-window`, body),
  published: () => req("GET", "/api/published"), // probe: is publishing (server/app/watch.py) available here?
};

// ---------------------------------------------------------------- demo (nothing leaves the browser)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let demoN = 100;

// "Redo this part" without a server: the window gets lines borrowed from elsewhere in the same chat, re-timed into
// the window. Real viewers' and the creator's messages stay where they were.
export function demoRegenerate(chat, t0, t1, seed = Date.now()) {
  let s = seed >>> 0 || 1;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const keep = chat.messages.filter((m) => m.t < t0 || m.t >= t1 || m.kind === "real" || m.kind === "creator");
  const pool = chat.messages.filter((m) => (m.t < t0 || m.t >= t1) && m.kind !== "real" && m.kind !== "creator");
  const inWin = chat.messages.filter((m) => m.t >= t0 && m.t < t1 && m.kind !== "real" && m.kind !== "creator").length;
  const n = Math.max(3, Math.round(inWin * (0.8 + rnd() * 0.4)));
  const fresh = [];
  for (let i = 0; i < n && pool.length; i++) {
    const src = pool[Math.floor(rnd() * pool.length)];
    fresh.push({ ...src, t: Math.round((t0 + rnd() * (t1 - t0)) * 1000) / 1000 });
  }
  return { ...chat, messages: [...keep, ...fresh].sort((a, b) => a.t - b.t), edits: [...(chat.edits || []), { regenerated: [t0, t1] }] };
}

const demo = {
  async saveChat(jobId, generation, chat) { await sleep(250); return { generation: ++demoN, job: null, local: true, chat: structuredClone(chat) }; },
  async regenerateWindow(jobId, body, chat) {
    await sleep(1400);
    if (!chat) throw new ApiError(409, "Nothing to redo.");
    return { generation: ++demoN, minutes_charged: 0, job: null, local: true, chat: demoRegenerate(chat, body.t0, body.t1) };
  },
  async published() { return { pages: [], used: 0, limit: "unlimited" }; },
};

export const editorApi = DEMO ? demo : real;
// Local (browser-only) versions: the sample clip and demo mode use these instead of the server.
export const localEditorApi = demo;
