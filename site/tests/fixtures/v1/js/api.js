// The one place the frontend talks to the backend (FastAPI, routes under /api).
// If a route changes on the server, fix it here. Demo mode (?demo=1) swaps every call for an in-browser mock
// backed by the fixture chats in /demo, so the workspace can be tried with no server and no login.

const qs = new URLSearchParams(location.search);

function detectDemo() {
  try {
    if (qs.get("demo") === "0") sessionStorage.removeItem("slop_demo");
    else if (qs.get("demo") === "1") sessionStorage.setItem("slop_demo", "1");
    return sessionStorage.getItem("slop_demo") === "1";
  } catch { return qs.get("demo") === "1"; }
}
export const DEMO = detectDemo();

export class ApiError extends Error {
  constructor(status, detail, data) {
    super(typeof detail === "string" ? detail : `Request failed (${status})`);
    this.status = status; this.data = data;
  }
  get friendly() {
    if (this.status === 0) return "Can't reach the server. Check your connection and try again.";
    if (this.status === 429) return this.message.includes("ate limit") || this.message === `Request failed (429)`
      ? "Slow down a little: too many requests. Try again in a minute." : this.message;
    if (this.status >= 500 && this.message.startsWith("Request failed")) return "The server had a moment. Try again shortly.";
    return this.message;
  }
}

function detailOf(data, status) {
  if (!data) return `Request failed (${status})`;
  const d = data.detail ?? data.error ?? data.message;
  if (Array.isArray(d)) return d.map((x) => x.msg || JSON.stringify(x)).join("; "); // old servers; detail is a string now
  return typeof d === "string" && d ? d : `Request failed (${status})`;
}

async function req(method, path, { json, body, headers = {}, signal, as = "json" } = {}) {
  const init = { method, headers: { ...headers }, credentials: "same-origin", signal };
  if (json !== undefined) { init.body = JSON.stringify(json); init.headers["Content-Type"] = "application/json"; }
  else if (body !== undefined) init.body = body;
  let res;
  try { res = await fetch(path, init); } catch (e) {
    if (e.name === "AbortError") throw e;
    throw new ApiError(0, "network");
  }
  if (!res.ok) {
    let data = null;
    try { data = await res.json(); } catch { /* not json */ }
    throw new ApiError(res.status, detailOf(data, res.status), data);
  }
  if (as === "blob") return res.blob();
  if (as === "text") return res.text();
  if (res.status === 204) return null;
  return res.json();
}

// ---- settings shaping: UI settings -> what the server whitelists (server/API.md, settings.chat) ----
const CHAT_KEYS = ["density", "filler", "crowd_size", "reaction_delay", "typing_cps", "stream_delay", "streamer",
  "pronouns", "extra", "spam_waves", "seed",
  // chat engine v2 (server/app/engine.py ALLOWED_SETTINGS + CHOICES). Make sends the whole room as shown: the crowd's
  // own starting room (its style "defaults") for anything you didn't change (app.js serverSettings)
  "audience", "regulars", "humor", "helpfulness", "callbacks", "arcs", "events", "language", "safety",
  "wordiness", "names"]; // line length 0-1 (a crowd default, like humor) and anyone | creator_only

export function toServerSettings(ui = {}) {
  const chat = {};
  for (const k of CHAT_KEYS) if (ui[k] !== undefined && ui[k] !== null) chat[k] = typeof ui[k] === "string" ? ui[k].trim() : ui[k];
  return { chat };
}

// ---- real API ----
const real = {
  me: () => req("GET", "/api/me"),
  session: () => req("GET", "/api/auth/session"), // always 200: {signed_in, user?} (no console 401 when signed out)
  plans: () => req("GET", "/api/plans"),
  magicLink: (email, next) => req("POST", "/api/auth/magic-link", { json: { email, next } }),
  logout: () => req("POST", "/api/auth/logout"),
  usage: () => req("GET", "/api/usage"),

  styles: () => req("GET", "/api/styles"),
  createCustomStyle: (s) => req("POST", "/api/styles/custom", { json: s }),
  updateCustomStyle: (id, s) => req("PUT", `/api/styles/custom/${id}`, { json: s }),
  deleteCustomStyle: (id) => req("DELETE", `/api/styles/custom/${id}`),

  // body: {duration_s, interval, context, settings, style|custom_style_id, has_audio, audio_format, width, height, title,
  //        real: {source: none|post|unused, post_id?, replay?}}
  createJob: (body) => req("POST", "/api/jobs", { json: body }),
  uploadAudio: (id, seg, blob, signal) => req("PUT", `/api/jobs/${id}/audio/${seg}`,
    { body: blob, headers: { "Content-Type": blob.type || "application/octet-stream" }, signal }),
  uploadFrames: (id, frames, signal) => { // frames: [{t, blob}]
    const fd = new FormData();
    frames.forEach((f, i) => fd.append("files", f.blob, `f${i}.jpg`));
    fd.append("timestamps", JSON.stringify(frames.map((f) => f.t)));
    return req("POST", `/api/jobs/${id}/frames`, { body: fd, signal });
  },
  startJob: (id) => req("POST", `/api/jobs/${id}/start`),
  getJob: (id) => req("GET", `/api/jobs/${id}`),
  listJobs: (limit = 50) => req("GET", `/api/jobs?limit=${limit}`),
  deleteJob: (id) => req("DELETE", `/api/jobs/${id}`),
  chatJson: (id, generation) => req("GET", `/api/jobs/${id}/chat.json${generation ? `?generation=${generation}` : ""}`),
  // body: {style|custom_style_id, settings, real: {source, post_id?, replay?}}
  generate: (id, body) => req("POST", `/api/jobs/${id}/generate`, { json: body }),
  // YouTube Premiere / live replay (yt-dlp *.live_chat.json, <= 20 MB), shifted by offset_s onto the video
  uploadReplay: (id, file, offset = 0) => req("PUT", `/api/jobs/${id}/replay?offset_s=${encodeURIComponent(offset)}`,
    { body: file, headers: { "Content-Type": "application/json" } }),
  deleteReplay: (id) => req("DELETE", `/api/jobs/${id}/replay`),

  checkout: (price) => req("POST", "/api/billing/checkout", { json: { price } }),
  portal: () => req("POST", "/api/billing/portal"),

  // ---- community drop box ----
  publicPage: (handle) => req("GET", `/api/public/${encodeURIComponent(handle)}`),
  challenge: (handle) => req("GET", `/api/public/${encodeURIComponent(handle)}/challenge`),
  // body: {name<=22, text<=180, post_id?, challenge, nonce, website: ""}  (website = honeypot)
  postComment: (handle, body) => req("POST", `/api/public/${encodeURIComponent(handle)}/comments`, { json: body }),
  profile: () => req("GET", "/api/creator/profile"), // -> {profile|null, suggested_handle}
  saveProfile: (p) => req("PUT", "/api/creator/profile", { json: p }), // -> {profile}
  posts: () => req("GET", "/api/creator/posts"),
  createPost: (p) => req("POST", "/api/creator/posts", { json: p }),
  updatePost: (id, p) => req("PUT", `/api/creator/posts/${id}`, { json: p }),
  deletePost: (id) => req("DELETE", `/api/creator/posts/${id}`),
  comments: (status = "pending", extra = {}) => req("GET", `/api/creator/comments?${new URLSearchParams({ status, limit: 100, ...extra })}`),
  decideComments: (ids, action) => req("POST", "/api/creator/comments/decide", { json: { ids, action } }), // approve|reject|delete
  blockAuthors: (ids) => req("POST", "/api/creator/comments/block", { json: { ids } }), // Discord / YouTube authors

  // ---- community integrations (all feed the same comment queue, tagged with `source`) ----
  integrations: () => req("GET", "/api/creator/integrations"),
  discordInfo: () => req("GET", "/api/integrations/discord/info"),
  discordLinkCode: () => req("POST", "/api/creator/integrations/discord/link-code"), // -> {code, expires_at, command}
  discordSettings: (s) => req("PUT", "/api/creator/integrations/discord", { json: s }), // {restrict_channel?, label?}
  discordUnlink: () => req("DELETE", "/api/creator/integrations/discord"),
  youtubeImport: (body) => req("POST", "/api/creator/integrations/youtube/import", { json: body }), // {url, post_id?}
  pasteImport: (body) => req("POST", "/api/creator/integrations/paste", { json: body }), // {text, format?, post_id?}
  webhookCreate: () => req("POST", "/api/creator/integrations/webhook"), // create or rotate; token shown once
  webhookRevoke: () => req("DELETE", "/api/creator/integrations/webhook"),
  clearBlocks: () => req("DELETE", "/api/creator/integrations/blocks"),
};

// ---- demo mock ----
// mirrors GET /api/styles (slopchat/styles/*.json: label, tagline, accent, and "defaults" = the crowd's starting room)
// (wordiness: slopchat/settings.py 0.25 unless the style sets its own)
const room = (audience, regulars, humor, helpfulness, wordiness = 0.25) => ({ audience, regulars, humor, helpfulness, wordiness });
export const DEMO_STYLES = [
  { name: "backseat", label: "Backseat Pros", tagline: "sharp callouts, real reads, zero chill", accent: "#3ec7ff", defaults: room("medium", 0.6, 0.5, 0.85, 0.2) },
  { name: "brainrot", label: "Brain-rot", tagline: "skibidi sigma ohio chat, fully cooked", accent: "#a3ff12", defaults: room("medium", 0.4, 0.8, 0.15) },
  { name: "cynical", label: "Cynical", tagline: "dry, unimpressed, has seen it all", accent: "#9aa4b2", defaults: room("medium", 0.7, 0.7, 0.35, 0.35) },
  { name: "devotional", label: "Devotional", tagline: "a congregation that worships your every move", accent: "#ffd36e", defaults: room("medium", 0.8, 0.55, 0.2) },
  { name: "dynamic", label: "Dynamic", tagline: "a real mixed crowd whose mood swings with the game", accent: "#ff4fd8", defaults: room("medium", 0.5, 0.6, 0.35) },
  { name: "sportscaster", label: "Sports-caster", tagline: "play-by-play commentary from the cheap seats", accent: "#ff8a1f", defaults: room("medium", 0.45, 0.65, 0.4) },
  { name: "studyhall", label: "Study Hall", tagline: "a curious class taking notes on your every word", accent: "#ffb347", defaults: room("small", 0.75, 0.4, 0.9, 0.35) },
  { name: "wholesome", label: "Wholesome", tagline: "the kindest chat on the internet", accent: "#6fe3a3", defaults: room("medium", 0.85, 0.5, 0.45) },
];
const FREE_PRESETS = ["brainrot", "dynamic", "wholesome"];
// demo only; the real numbers come from the server (plans.py INCLUDED_GENERATIONS / EXTRA_GENERATION_FACTOR)
const DEMO_INCLUDED_GENERATIONS = 2, DEMO_EXTRA_GENERATION_FACTOR = 0.25;
const PLAN_LIMITS = {
  free: { id: "free", name: "Free", price_usd: 0, monthly_minutes: 0, one_time_minutes: 10, max_video_minutes: 10, presets: FREE_PRESETS, custom_styles: 0, export: "720p30", green_screen: false, label_restyle: false, label_large: true, priority: false, concurrent_jobs: 1, can_buy_topup: false, real_comments: 10, integrations: ["dropbox", "paste"] },
  creator: { id: "creator", name: "Creator", price_usd: 9, monthly_minutes: 120, one_time_minutes: 0, max_video_minutes: 45, presets: "all", custom_styles: 3, export: "1080p60", green_screen: true, label_restyle: true, label_large: false, priority: false, concurrent_jobs: 2, can_buy_topup: true, real_comments: 200, integrations: ["dropbox", "discord", "youtube", "paste", "webhook"] },
  pro: { id: "pro", name: "Pro", price_usd: 24, monthly_minutes: 500, one_time_minutes: 0, max_video_minutes: 180, presets: "all", custom_styles: "unlimited", export: "2160p60", green_screen: true, label_restyle: true, label_large: false, priority: true, concurrent_jobs: 2, can_buy_topup: true, real_comments: "unlimited", integrations: ["dropbox", "discord", "youtube", "paste", "webhook"] },
};
export const PUBLIC_PLANS = PLAN_LIMITS; // pricing page fallback when /api/plans is unreachable

const demoPlan = () => {
  let p = qs.get("plan");
  try { if (p) sessionStorage.setItem("slop_demo_plan", p); p = sessionStorage.getItem("slop_demo_plan"); } catch { /* */ }
  return PLAN_LIMITS[p] ? p : "pro";
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => Math.floor(Date.now() / 1000);

export function sampleTimes(duration, interval) { // mirrors slopchat.analyze.sample_times (demo only; server plan wins)
  const n = Math.max(1, Math.floor(duration / interval) + ((duration % interval) > interval * 0.4 ? 1 : 0));
  return Array.from({ length: n }, (_, k) => Math.round(Math.min(duration - 0.05, (k + 0.5) * interval) * 100) / 100);
}

function demoIntegrations() {
  return {
    discord: { linked: true, label: "Slop Squad", guild_id_hint: "…4821", channel_name: "slop-chat", restrict_channel: true, linked_at: now() - 5 * 86400 },
    webhook: { active: true, hint: "x9Qa", created_at: now() - 7 * 86400, last_used_at: now() - 3600 },
    youtubeSeen: [], blocked: [],
  };
}
const DEMO_SOURCES = ["dropbox", "discord", "youtube", "paste", "webhook"];
const demoAllowed = () => Object.fromEntries(DEMO_SOURCES.map((k) => [k, demoPlan() !== "free" || k === "dropbox" || k === "paste"]));
const demoGate = (k) => { if (!demoAllowed()[k]) throw new ApiError(403, `The ${k} integration needs the Creator or Pro plan.`); };
const demoInt = () => { const st = demoStore.get(); st.integrations ||= demoIntegrations(); return st.integrations; };
function demoAdd(rows, source, post_id = null) { // demo only: no moderation, pending like the server
  const st = demoStore.get();
  let imported = 0, skipped = 0;
  for (const [name, text, extra] of rows) {
    const t = String(text || "").replace(/\s+/g, " ").trim();
    if (!t || t.length > 180) { skipped++; continue; }
    st.comments.unshift({ id: st.nextId++, name: String(name || "viewer").replace(/^@/, "").replace(/[^\w.\- ]/g, "").trim().replace(/ /g, "_").slice(0, 22) || "viewer",
      text: t, post_id, status: "pending", created_at: now(), decided_at: null, used_at: null, used_in_job: null, source, ...(extra || {}) });
    imported++;
  }
  demoStore.save();
  return { imported, skipped };
}

const demoStore = (() => {
  const KEY = "slop_demo_state_v2";
  const fresh = () => ({
    jobs: {}, minutes: 500,
    profile: { handle: "demo-creator", display_name: "Demo Creator", bio: "I make gaming videos. The chat in them is AI slop (clearly labelled). Leave a comment here and it might show up for real ✅", avatar_url: null, avatar_color: "#5bfd28", dropbox_open: true, show_comments: true, page_url: "/c/demo-creator" },
    posts: [
      { id: 1, title: "New video Friday: the amusement park run", body: "Drop your predictions. Best ones show up in the chat.", created_at: now() - 86400, open: true },
      { id: 2, title: "Premiere next week", body: "What should I try next? Wrong answers only.", created_at: now() - 3 * 86400, open: true },
    ],
    comments: [
      { id: 1, name: "test_viewer_2", text: "bet you get a shotgun kill in the first minute", post_id: 1, status: "pending", created_at: now() - 4000 },
      { id: 2, name: "test_viewer_3", text: "stephanie the coach is gonna carry again lol", post_id: 1, status: "pending", created_at: now() - 3500 },
      { id: 3, name: "test_viewer_4", text: "please go to the amusement park this time", post_id: 1, status: "approved", created_at: now() - 3000 },
      { id: 4, name: "test_viewer_5", text: "top 10 or riot", post_id: null, status: "pending", created_at: now() - 2000 },
      { id: 5, name: "spam_bot", text: "free robux at my site", post_id: null, status: "rejected", created_at: now() - 1000 },
      { id: 6, name: "discord_dan", text: "the boss has a second phase, calling it now", post_id: 1, status: "pending", created_at: now() - 900, source: "discord", can_block: true },
      { id: 7, name: "yt_regular", text: "this series is peak, don't stop", post_id: null, status: "pending", created_at: now() - 600, source: "youtube", can_block: true },
      { id: 8, name: "form_fan", text: "hi from the newsletter form", post_id: null, status: "approved", created_at: now() - 300, source: "webhook" },
      { id: 9, name: "canyon_enjoyer", text: "more canyon fights please", post_id: 1, status: "pending", created_at: now() - 120, mod_note: "flagged: violence (gaming?)" },
    ],
    nextId: 100,
    integrations: demoIntegrations(),
  });
  let s;
  try { s = JSON.parse(localStorage.getItem(KEY)) || fresh(); } catch { s = fresh(); }
  return { get: () => s, save: () => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* */ } }, reset: () => { s = fresh(); } };
})();

// Real engine outputs for the demo (tools/build_landing_data.py): one per crowd, plus variants made with other
// settings, so the demo answers the Audience and Language pickers: every crowd has a tiny room (~8 viewers, regulars 1)
// and a huge one (~20k viewers, regulars 0); dynamic also has Spanish. Other picks: the crowd's usual chat.
const DEMO_VARIANTS = [
  { style: "dynamic", when: (c) => c.language === "es", file: "dynamic.es" },
  ...DEMO_STYLES.flatMap(({ name }) => [
    { style: name, when: (c) => c.audience === "tiny", file: `${name}.tiny` },
    { style: name, when: (c) => c.audience === "huge", file: `${name}.huge` },
  ]),
];
export function demoChatFile(style, chat = {}) {
  const name = DEMO_STYLES.some((s) => s.name === style) ? style : "brainrot";
  return DEMO_VARIANTS.find((v) => v.style === name && v.when(chat || {}))?.file || name;
}
async function demoChat(style, settings) {
  const res = await fetch(new URL(`../demo/chat.${demoChatFile(style, settings?.chat)}.json`, import.meta.url));
  return res.json();
}

function demoJobView(j) {
  return {
    ...j, state: j.status === "ready" ? (j.generations.some((g) => g.status === "running") ? "generating" : "done")
      : j.status === "created" ? "awaiting_upload" : j.status,
    included_generations_left: Math.max(0, DEMO_INCLUDED_GENERATIONS - j.generations.length), extra_generation_minutes: +(j.declared_s / 60 * DEMO_EXTRA_GENERATION_FACTOR).toFixed(2),
    generations: j.generations.map((g) => ({ ...g, chat_url: g.status === "done" ? `demo:${j.id}:${g.n}` : null })),
  };
}

// the fake worker's clock (seconds): analysis = queued, transcribing, watching batch by batch, reading the story;
// a generation = casting the room, then writing in parts (paced so "Watch it think" has something to show)
const DEMO_T = { queued: 1, transcribed: 2.2, watched: 7.2, analysed: 8.4, cast: 2.4, writing: 3.8, done: 7.2 };
function tickDemoJob(j) { // fake worker: advance by wall clock
  const age = Date.now() / 1000 - (j._started || 0);
  if (j.status === "queued" && age > DEMO_T.queued) Object.assign(j, { status: "analyzing", stage: "transcribing", progress: 0.15 });
  if (j.status === "analyzing") {
    j.progress = Math.min(0.68, 0.15 + age * 0.065);
    j.stage = age < DEMO_T.transcribed ? "transcribing" : "describing frames";
    if (age > DEMO_T.analysed) Object.assign(j, { status: "ready", stage: "analyzed", progress: 0.7, analyzed_at: now() });
  }
  if (j.status === "ready") {
    for (const g of j.generations) {
      if (g.status === "queued") { g.status = "running"; g._t = Date.now() / 1000; }
      if (g.status === "running" && Date.now() / 1000 - g._t > DEMO_T.done) {
        Object.assign(g, { status: "done", finished_at: now(), message_count: 300 });
        j.progress = 1; j.stage = "done"; j.finished_at = now();
      }
    }
  }
}

// ---- demo: the live peek (server/app/worker.py update_peek), played back from the fixture video's own analysis
// (web/demo/analysis.json, tools/build_demo_analysis.py) and the generation's fixture chat ----
let demoAnalysisP = null;
const demoAnalysis = () => (demoAnalysisP ||= fetch(new URL("../demo/analysis.json", import.meta.url)).then((r) => (r.ok ? r.json() : null)).catch(() => null));
const demoChats = new Map(); // fixture file -> its chat (the cast, the bits, the lines)
function demoGenChat(g) {
  const f = demoChatFile(g.style, g.settings?.chat);
  if (!demoChats.has(f)) demoChats.set(f, demoChat(g.style, g.settings).catch(() => null));
  return demoChats.get(f);
}
let demoClipStartP = null; // the sample clip is [start, start + len) of the fixture video (assets/landing/data.json)
function demoOffset(j) {
  if (!/sample-fortnite-clip/.test(j.title || "")) return Promise.resolve(0);
  return (demoClipStartP ||= fetch(new URL("../assets/landing/data.json", import.meta.url)).then((r) => r.json()).then((d) => d.clip?.start ?? 128).catch(() => 128));
}
const r1 = (t) => Math.round(t * 10) / 10;
function demoCastPeek(chat, n, off, dur) {
  const plan = chat?.plan || {}, inClip = (t) => t != null && t >= off && t < off + dur;
  const avatar = Object.fromEntries((chat?.crowd || []).map((u) => [u.name, u.avatar]));
  return { gen: n,
    regulars: (plan.cast || []).slice(0, 12).map((x) => ({ user: x.user, stance: x.stance, avatar: avatar[x.user] || "#7a7d8a",
      ...(x.pal ? { pal: x.pal, pal_type: x.pal_type === "bestie" ? "bestie" : "rival" } : {}), ...(x.bet && inClip(x.bet.t) ? { bet: x.bet.text } : {}) })),
    bits: (plan.bits || []).map((b) => ({ name: b.bit, beats: (b.beats || []).filter((x) => inClip(x.t)).map((x) => r1(x.t - off)) })).filter((b) => b.beats.length).slice(0, 6),
    lore: (plan.lore || []).filter((x) => inClip(x.t)).length,
    room: (chat?.crowd || []).filter((u) => !u.drive_by && u.role !== "real" && u.role !== "creator").length };
}
function demoPeek(j, A, chats, off) {
  if (!A || !j._started || j.status === "created") return null;
  const dur = j.declared_s, age = Date.now() / 1000 - j._started, p = { v: 1 };
  const finds = A.finds.filter((f) => f.t >= off && f.t < off + dur).map((f) => ({ ...f, t: r1(f.t - off) }));
  const k = j.status === "ready" ? 1 : j.status === "analyzing" ? Math.max(0, Math.min(1, (age - DEMO_T.transcribed) / (DEMO_T.watched - DEMO_T.transcribed))) : 0;
  if (k > 0) {
    const total = Math.max(1, Math.ceil((j._frames || Math.ceil(dur / 4)) / 8)), done = Math.max(1, Math.round(total * k));
    const got = finds.filter((f) => f.t <= (dur * done) / total), keep = j.status === "ready" ? 2 : 9;
    const q = got.filter((f) => f.k === "q"), r = got.filter((f) => f.k === "r"), pick = ({ t, text }) => ({ t, text });
    p.watch = { done, total, upto: r1((dur * done) / total), heard: q.length, read: r.length, quotes: q.slice(-keep).map(pick), reads: r.slice(-keep).map(pick) };
  }
  const g = j.generations.filter((x) => x.status === "running" || x.status === "done").at(-1);
  const ga = g ? (g.status === "done" ? 1e9 : Date.now() / 1000 - (g._t || 0)) : -1;
  if (j.status === "ready") {
    const acts = (A.story?.acts || []).filter((a) => a.t1 > off && a.t0 < off + dur).map((a) => ({ t0: r1(Math.max(0, a.t0 - off)), t1: r1(Math.min(dur, a.t1 - off)), label: a.label }));
    p.story = ga >= DEMO_T.cast ? { acts } : { summary: A.story?.summary || "", acts };
  }
  const chat = g && chats.get(g.n);
  if (chat && ga >= DEMO_T.cast) {
    p.cast = demoCastPeek(chat, g.n, off, dur);
    const total = Math.max(2, Math.round(dur / 22)), part = Math.max(0, Math.min(total, Math.ceil(((ga - DEMO_T.writing) / (DEMO_T.done - DEMO_T.writing)) * total)));
    if (part > 0) {
      const t1 = off + (dur * part) / total, t0 = off + (dur * (part - 1)) / total;
      const avatar = Object.fromEntries((chat.crowd || []).map((u) => [u.name, u.avatar]));
      p.write = { gen: g.n, done: part, total, lines: (chat.messages || []).filter((m) => m.kind === "ai" && m.t >= t0 && m.t < t1)
        .slice(-4).map((m) => ({ user: m.user, text: m.text.slice(0, 80), avatar: avatar[m.user] || "#7a7d8a" })) };
    }
  }
  return p;
}

const demo = {
  async me() {
    const plan = demoPlan(), st = demoStore.get(), L = PLAN_LIMITS[plan];
    return {
      user: { id: 1, email: "demo@example.com", created_at: now() - 86400 * 30, is_admin: false }, plan,
      limits: { ...L, custom_styles_used: 0, max_video_seconds: L.max_video_minutes * 60, included_generations: DEMO_INCLUDED_GENERATIONS, extra_generation_factor: DEMO_EXTRA_GENERATION_FACTOR },
      balance: { total_minutes: st.minutes, plan_minutes: plan === "free" ? 0 : st.minutes, topup_minutes: 0, free_minutes: plan === "free" ? st.minutes : 0, admin_minutes: 0,
        buckets: [{ kind: plan === "free" ? "free" : "plan", remaining_minutes: st.minutes, amount_minutes: plan === "free" ? 10 : L.monthly_minutes, expires_at: plan === "free" ? null : now() + 20 * 86400 }] },
      subscription: { status: plan === "free" ? null : "active", plan, current_period_end: now() + 20 * 86400, has_billing_account: plan !== "free" },
      service: { paused: false }, demo: true,
    };
  },
  async session() { return { signed_in: true, user: { id: 1, email: "demo@example.com", plan: demoPlan(), is_admin: false } }; },
  async plans() { return { plans: Object.values(PLAN_LIMITS), topup: { minutes: 150, price_usd: 10, valid_days: 365, subscribers_only: true }, included_generations: DEMO_INCLUDED_GENERATIONS, extra_generation_factor: DEMO_EXTRA_GENERATION_FACTOR }; },
  async magicLink() { await sleep(400); return { ok: true }; },
  async logout() { return { ok: true }; },
  async usage() {
    const st = demoStore.get();
    const ledger = Object.values(st.jobs).flatMap((j) => [{ minutes: -+(j.declared_s / 60).toFixed(2), reason: "settle", job_id: j.id, at: j.created_at }]);
    ledger.push({ minutes: 500, reason: "grant:plan", job_id: null, at: now() - 10 * 86400 });
    return { balance: (await demo.me()).balance, used_minutes_30d: ledger.filter((l) => l.minutes < 0).reduce((a, l) => a - l.minutes, 0), ledger };
  },
  async styles() {
    const plan = demoPlan();
    return { presets: DEMO_STYLES.map((s) => ({ ...s, allowed: plan !== "free" || FREE_PRESETS.includes(s.name) })), custom: [], custom_limit: PLAN_LIMITS[plan].custom_styles, can_create_custom: plan !== "free" };
  },
  async createCustomStyle() { throw new ApiError(501, "Custom styles need the real backend (not available in demo mode)."); },
  async updateCustomStyle() { throw new ApiError(501, "Not available in demo mode."); },
  async deleteCustomStyle() { return { ok: true }; },

  async createJob(body) {
    await sleep(250);
    const plan = demoPlan(), L = PLAN_LIMITS[plan], st = demoStore.get();
    if (body.duration_s > L.max_video_minutes * 60 + 1) throw new ApiError(403, `The ${L.name} plan handles videos up to ${L.max_video_minutes} minutes.`);
    const id = "demo" + Math.random().toString(36).slice(2, 10);
    const segS = body.audio_format === "wav" ? 240 : 600, nseg = body.has_audio === false ? 0 : Math.ceil(body.duration_s / segS);
    const times = sampleTimes(body.duration_s, body.interval);
    const j = {
      id, status: "created", stage: "awaiting upload", progress: 0, error: null, title: body.title || null, declared_s: body.duration_s,
      measured_s: null, minutes_charged: +(body.duration_s / 60).toFixed(2), interval: body.interval, context: body.context,
      has_audio: body.has_audio !== false, api_usd: 0, created_at: now(), started_at: null, finished_at: null, expires_at: null,
      generations: [{ n: 1, style: body.style || "brainrot", custom_style_id: null, status: "waiting", error: null, api_usd: 0, minutes_charged: 0, message_count: null, created_at: now(), finished_at: null, real: body.real || null, settings: body.settings || null }],
      replay: null,
      _frames: 0, _segs: [],
    };
    st.jobs[id] = j; demoStore.save();
    const segs = Array.from({ length: nseg }, (_, i) => ({ seg: i, start: i * segS, duration: +Math.min(segS, body.duration_s - i * segS).toFixed(3) }));
    return { ...demoJobView(j), upload: {
      max_total_bytes: 50e6, max_request_bytes: 10 * 1024 * 1024,
      audio: { required: j.has_audio, format: body.audio_format, file_extension: "." + body.audio_format, segment_seconds: segS, segments: segs, put_url: `/api/jobs/${id}/audio/{seg}` },
      frames: { interval: body.interval, width: 512, format: "image/jpeg", max_frame_bytes: 400 * 1024, count: times.length, timestamps: times, post_url: `/api/jobs/${id}/frames`, min_required_fraction: 0.8,
        extra: { max: Math.max(1, Math.floor((15 * times.length + 50) / 100)), min_gap_s: 0.25, optional: true } }, // adaptive sampling, as the server
      start_url: `/api/jobs/${id}/start`,
    } };
  },
  async uploadAudio(id, seg, blob) {
    await sleep(120);
    const j = demoStore.get().jobs[id]; j._segs.push(seg); demoStore.save();
    if (!blob || !blob.size) throw new ApiError(400, "Empty upload.");
    return { ok: true, seg, bytes: blob.size };
  },
  async uploadFrames(id, frames) {
    await sleep(80);
    const j = demoStore.get().jobs[id]; j._frames += frames.length; demoStore.save();
    return { ok: true, received: frames.length, frames_total: j._frames };
  },
  async startJob(id) {
    const st = demoStore.get(), j = st.jobs[id];
    Object.assign(j, { status: "queued", stage: "queued", progress: 0.02, started_at: now(), measured_s: j.declared_s, _started: Date.now() / 1000 });
    j.generations.forEach((g) => { if (g.status === "waiting") g.status = "queued"; });
    st.minutes = Math.max(0, +(st.minutes - j.declared_s / 60).toFixed(2));
    demoStore.save();
    return demoJobView(j);
  },
  async getJob(id) {
    const j = demoStore.get().jobs[id];
    if (!j) throw new ApiError(404, "Job not found.");
    tickDemoJob(j); demoStore.save();
    const [A, off] = await Promise.all([demoAnalysis(), demoOffset(j)]);
    const chats = new Map();
    for (const g of j.generations) if (g.status === "running" || g.status === "done") chats.set(g.n, await demoGenChat(g));
    return { ...demoJobView(j), peek: demoPeek(j, A, chats, off) };
  },
  async listJobs() { return { jobs: Object.values(demoStore.get().jobs).sort((a, b) => b.created_at - a.created_at).map((j) => { tickDemoJob(j); return demoJobView(j); }) }; },
  async deleteJob(id) { delete demoStore.get().jobs[id]; demoStore.save(); return { ok: true }; },
  async chatJson(id, n) {
    const j = demoStore.get().jobs[id];
    if (!j) throw new ApiError(404, "Job not found.");
    const g = n ? j.generations.find((x) => x.n === n) : j.generations.filter((x) => x.status === "done").at(-1);
    if (!g || g.status !== "done") throw new ApiError(404, "No finished chat for that generation.");
    const chat = await demoChat(g.style, g.settings);
    if (g.real) weaveDemoReal(chat, g.real, j);
    chat.story ||= (await demoAnalysis())?.chat_story || undefined; // the fixtures predate chat.json "story"
    return chat;
  },
  async generate(id, body) {
    const j = demoStore.get().jobs[id];
    if (j.status !== "ready") throw new ApiError(409, "The video must finish analysing first.");
    const n = Math.max(...j.generations.map((g) => g.n)) + 1;
    j.generations.push({ n, style: body.style || "brainrot", custom_style_id: null, status: "queued", error: null, api_usd: 0, minutes_charged: 0, message_count: null, created_at: now(), finished_at: null, real: body.real || null,
      settings: { chat: { ...(j.generations[0]?.settings?.chat || {}), ...(body.settings?.chat || {}) } } }); // like the server: the job's settings, then this restyle's
    demoStore.save();
    return demoJobView(j);
  },
  async uploadReplay(id, file, offset = 0) {
    const { parseLiveChat } = await import("./extract.js");
    const msgs = parseLiveChat(await file.text(), +offset || 0);
    const j = demoStore.get().jobs[id];
    j._replay = msgs.slice(0, 300); j.replay = { messages: msgs.length, first_t: msgs[0]?.t ?? null, last_t: msgs.at(-1)?.t ?? null };
    demoStore.save();
    return { ok: true, messages: msgs.length, first_t: j.replay.first_t, last_t: j.replay.last_t };
  },
  async deleteReplay(id) { const j = demoStore.get().jobs[id]; delete j._replay; j.replay = null; demoStore.save(); return { ok: true }; },
  async checkout(price) { await sleep(300); return { url: `pricing.html?checkout=demo&price=${encodeURIComponent(price)}`, id: "cs_demo" }; },
  async portal() { await sleep(300); return { url: "dashboard.html?portal=demo" }; },

  async publicPage(handle) {
    const st = demoStore.get();
    if (handle && handle !== st.profile.handle && handle !== "demo") throw new ApiError(404, "Creator not found.");
    const approved = st.comments.filter((c) => c.status === "approved");
    return { profile: { ...st.profile, page_url: `/c/${st.profile.handle}` },
      posts: st.posts.filter((p) => p.open !== false).map((p) => ({ id: p.id, title: p.title, body: p.body, open: p.open, created_at: p.created_at, updated_at: p.created_at, approved_count: approved.filter((c) => c.post_id === p.id).length })),
      approved_count: approved.length, general_approved_count: approved.filter((c) => !c.post_id).length,
      ...(st.profile.show_comments ? { comments: approved.slice(0, 100).map(({ name, text, created_at }) => ({ name, text, created_at })) } : {}) };
  },
  async challenge() {
    if (!demoStore.get().profile.dropbox_open) throw new ApiError(403, "This creator's drop box is closed right now.");
    return { token: "demo." + Math.random().toString(36).slice(2), difficulty: 12, min_wait_ms: 1500, expires_in: 600, algorithm: "sha256-leading-zero-bits" };
  },
  async postComment(handle, body) {
    await sleep(350);
    if (!body.challenge || body.nonce == null) throw new ApiError(400, "Missing challenge.");
    if (body.website) return { ok: true, status: "pending" }; // honeypot: pretend success
    const st = demoStore.get();
    st.comments.unshift({ id: st.nextId++, name: body.name, text: body.text, post_id: body.post_id || null, status: "pending", created_at: now(), decided_at: null, used_at: null, used_in_job: null });
    demoStore.save();
    return { ok: true, status: "pending" };
  },
  async profile() { return { profile: demoStore.get().profile, suggested_handle: null }; },
  async saveProfile(p) {
    const st = demoStore.get();
    if (p.handle !== undefined && !/^[a-z0-9_-]{3,30}$/.test(p.handle)) throw new ApiError(422, "Handle: 3-30 characters, a-z, 0-9, - and _.");
    Object.assign(st.profile, p, { page_url: `/c/${p.handle || st.profile.handle}` }); demoStore.save(); return { profile: st.profile };
  },
  async posts() {
    const st = demoStore.get();
    return { posts: st.posts.map((p) => ({ ...p, updated_at: p.updated_at || p.created_at, comment_counts: ["pending", "approved", "rejected"].reduce((o, k) => ({ ...o, [k]: st.comments.filter((c) => c.post_id === p.id && c.status === k).length }), {}) })) };
  },
  async createPost(p) { const st = demoStore.get(); const post = { id: st.nextId++, created_at: now(), updated_at: now(), open: true, ...p }; st.posts.unshift(post); demoStore.save(); return post; },
  async updatePost(id, p) { const st = demoStore.get(); const post = st.posts.find((x) => x.id === id); Object.assign(post, p, { updated_at: now() }); demoStore.save(); return post; },
  async deletePost(id) { const st = demoStore.get(); st.posts = st.posts.filter((x) => x.id !== id); demoStore.save(); return { ok: true }; },
  async comments(status = "pending", extra = {}) {
    const st = demoStore.get();
    let list = st.comments.filter((c) => status === "all" || c.status === status).map((c) => ({ source: "dropbox", can_block: false, ...c }));
    if (extra.unused) list = list.filter((c) => !c.used_at);
    if (extra.source) list = list.filter((c) => c.source === extra.source);
    if (extra.post_id) list = list.filter((c) => c.post_id === +extra.post_id);
    const cnt = (k) => st.comments.filter((c) => c.status === k).length;
    return { comments: list, counts: { pending: cnt("pending"), approved: cnt("approved"), rejected: cnt("rejected"), approved_unused: st.comments.filter((c) => c.status === "approved" && !c.used_at).length }, pending_cap: 500 };
  },
  async decideComments(ids, action) {
    const st = demoStore.get(), set = new Set(ids);
    if (action === "delete") st.comments = st.comments.filter((c) => !set.has(c.id));
    else st.comments.forEach((c) => { if (set.has(c.id)) Object.assign(c, { status: action === "approve" ? "approved" : "rejected", decided_at: now() }); });
    demoStore.save();
    return { ok: true, updated: ids.length };
  },
  async blockAuthors(ids) {
    const st = demoStore.get(), set = new Set(ids), I = demoInt();
    const names = new Set(st.comments.filter((c) => set.has(c.id) && c.can_block).map((c) => c.name));
    let rejected = 0;
    st.comments.forEach((c) => { if (names.has(c.name) && c.can_block && c.status === "pending") { c.status = "rejected"; c.decided_at = now(); rejected++; } });
    names.forEach((n) => { if (!I.blocked.includes(n)) I.blocked.push(n); });
    demoStore.save();
    return { ok: true, blocked: names.size, rejected };
  },

  // ---- integrations (demo: fake Discord link, fake YouTube comments, nothing leaves the browser) ----
  async integrations() {
    const I = demoInt(), st = demoStore.get();
    const counts = Object.fromEntries(DEMO_SOURCES.map((k) => [k, st.comments.filter((c) => (c.source || "dropbox") === k).length]));
    return { allowed: demoAllowed(), discord: { configured: true, code_pending_until: I.code_until && I.code_until > now() ? I.code_until : null, ...I.discord },
      youtube: { configured: true, available: true, max_comments: 500 }, paste: { max_lines: 500 }, webhook: I.webhook,
      blocked_authors: I.blocked.length, comment_counts_by_source: counts };
  },
  async discordInfo() {
    return { configured: true, app_id: "000000000000000000", invite_url: "https://discord.com/oauth2/authorize?client_id=000000000000000000&scope=applications.commands",
      commands: [
        { name: "slop", description: "Comment for the creator's next video. Text + display name may show with a ✅ badge.", managers_only: false },
        { name: "slop-teaser", description: "See the creator's latest post (only you see the reply)", managers_only: false },
        { name: "slop-link", description: "Link this server to an AI Slop Livechat creator (one-time code from their Community page)", managers_only: true },
        { name: "slop-channel", description: "Choose where /slop works in this server", managers_only: true },
        { name: "slop-unlink", description: "Unlink this server from its AI Slop Livechat creator", managers_only: true }] };
  },
  async discordLinkCode() {
    demoGate("discord"); await sleep(250);
    const A = "ABCDEFGHJKMNPQRSTUVWXYZ23456789", c = Array.from({ length: 8 }, () => A[Math.floor(Math.random() * A.length)]).join("");
    const code = `${c.slice(0, 4)}-${c.slice(4)}`, I = demoInt();
    I.code_until = now() + 600; demoStore.save();
    return { code, expires_at: I.code_until, expires_in: 600, command: `/slop-link code:${code}` };
  },
  async discordSettings(s) {
    const I = demoInt();
    if (!I.discord.linked) throw new ApiError(404, "No Discord server is linked.");
    if (s.restrict_channel !== undefined) I.discord.restrict_channel = !!s.restrict_channel;
    if (s.label !== undefined) I.discord.label = String(s.label).trim().slice(0, 40) || null;
    demoStore.save();
    return { discord: { configured: true, ...I.discord } };
  },
  async discordUnlink() { const I = demoInt(); I.discord = { linked: false }; I.code_until = null; demoStore.save(); return { ok: true, unlinked: 1 }; },
  async youtubeImport({ url, post_id = null }) {
    demoGate("youtube"); await sleep(700);
    const m = String(url || "").match(/(?:v=|youtu\.be\/|shorts\/|live\/|embed\/)([A-Za-z0-9_-]{11})/) || String(url || "").trim().match(/^([A-Za-z0-9_-]{11})$/);
    if (!m) throw new ApiError(422, "That doesn't look like a YouTube video link.");
    const I = demoInt(), vid = m[1];
    if (I.youtubeSeen.includes(vid)) return { ok: true, video_id: vid, fetched: 14, pages: 1, more_available: false, received: 14, imported: 0, flagged: 0, duplicates: 13, skipped: 1, skip_reasons: { too_long: 1 } };
    I.youtubeSeen.push(vid);
    const fake = ["first time catching the upload this early", "the ending had me screaming", "bro really said 'trust the process' 💀", "part 2 when??", "my favourite series on this app",
      "that jump at the start was insane", "the editing on this one is crazy good", "chat is gonna lose it at the boss", "I watched this 3 times", "underrated channel fr",
      "who's here from the short?", "the commentary is the best part"];
    const r = demoAdd(fake.map((t, i) => [`@fan${100 + i}`, t, { can_block: true }]), "youtube", post_id);
    return { ok: true, video_id: vid, fetched: 14, pages: 1, more_available: false, received: 14, imported: r.imported, flagged: 1, duplicates: 0, skipped: 1, skip_reasons: { too_long: 1 } };
  },
  async pasteImport({ text, post_id = null }) {
    await sleep(300);
    const lines = String(text || "").split(/\r?\n/).filter((l) => l.trim());
    if (!lines.length) throw new ApiError(422, "Nothing to import: paste one comment per line (\"name: message\" or just the message).");
    const rows = lines.slice(0, 500).map((l) => { const mm = l.match(/^\s*([^:]{1,30}?)\s*:\s+(\S.*)$/); return mm && !/http/i.test(mm[1]) ? [mm[1], mm[2]] : ["viewer", l]; });
    const r = demoAdd(rows, "paste", post_id ? +post_id : null);
    const extra = Math.max(0, lines.length - 500);
    return { ok: true, lines: lines.length, truncated: extra, received: rows.length, imported: r.imported, flagged: 0, duplicates: 0, skipped: r.skipped + extra, skip_reasons: {} };
  },
  async webhookCreate() {
    demoGate("webhook"); await sleep(200);
    const token = "slopwh_demo" + Math.random().toString(36).slice(2, 14) + Math.random().toString(36).slice(2, 14), I = demoInt();
    I.webhook = { active: true, hint: token.slice(-4), created_at: now(), last_used_at: null }; demoStore.save();
    return { url: `${location.origin}/api/integrations/webhook/${token}`, token, ...I.webhook };
  },
  async webhookRevoke() { const I = demoInt(); I.webhook = { active: false }; demoStore.save(); return { ok: true, revoked: true, webhook: I.webhook }; },
  async clearBlocks() { const I = demoInt(), n = I.blocked.length; I.blocked = []; demoStore.save(); return { ok: true, removed: n }; },
  resetDemo() { demoStore.reset(); demoStore.save(); },
};

function weaveDemoReal(chat, real, job) { // demo only: sprinkle approved comments / replay chat in as ✅ messages
  const st = demoStore.get();
  const dur = Math.min(job.declared_s, chat.duration);
  const picks = [];
  if (real.source && real.source !== "none") {
    st.comments.filter((c) => c.status === "approved" && (real.source !== "post" || c.post_id === real.post_id))
      .forEach((c, i) => picks.push({ name: c.name, text: c.text, t: 3 + ((i * 7.3) % Math.max(5, dur - 5)), source: c.source || "dropbox" }));
  }
  if (real.replay && job._replay) job._replay.forEach((c) => picks.push({ ...c, source: "replay" }));
  for (const p of picks) { // like the server: crowd entries and messages carry the viewer's source
    if (!chat.crowd.some((u) => u.name === p.name)) chat.crowd.push({ name: p.name, role: "real", avatar: "#ffb300", source: p.source });
    chat.messages.push({ t: p.t, user: p.name, text: p.text, kind: "real", source: p.source });
  }
  chat.messages.sort((a, b) => a.t - b.t);
}

export const api = DEMO ? demo : real;
export const realApi = real;
export const demoApi = demo;

// ---- easy setup (/start, web/js/start.js) and the one-click Discord install; see server/API.md "Easy setup" ----
Object.assign(real, {
  setup: () => req("GET", "/api/setup"), // -> {state, steps, presets, facts}
  saveSetup: (patch) => req("PUT", "/api/setup", { json: patch }), // {step?, done?, skipped?, preset?, finished?} -> {state}
  checkHandle: (h) => req("GET", `/api/setup/handle?h=${encodeURIComponent(h)}`), // -> {handle, valid, available, message, alternatives?}
  youtubeChannel: (input) => req("POST", "/api/setup/youtube-channel", { json: { input } }),
  discordOAuthStart: (returnTo = "start") => req("POST", "/api/creator/integrations/discord/oauth/start", { json: { return_to: returnTo } }), // -> {url}
});

// demo: the setup record lives with the rest of the demo state; the "channel" and the Discord install are faked
const DEMO_TAKEN = ["mrbeast", "admin", "slopchat", "coolguy"];
const demoSetupState = () => { const st = demoStore.get(); st.setup ||= {}; return st.setup; };
function demoHandleCheck(raw) {
  const handle = String(raw || "").trim().toLowerCase().replace(/^@/, "").replace(/[\s.]+/g, "-").replace(/[^a-z0-9_-]/g, "").replace(/^[-_]+|[-_]+$/g, "").slice(0, 30);
  const valid = /^[a-z0-9][a-z0-9_-]{1,28}[a-z0-9]$/.test(handle);
  const own = demoStore.get().profile?.handle === handle;
  const taken = !own && DEMO_TAKEN.includes(handle.replace(/[-_]/g, ""));
  const out = { handle, valid, available: valid && !taken, message: !valid ? "Use 3-30 characters: a-z, 0-9, - and _." : taken ? "Taken (or too close to one that is)." : null };
  if (!out.available) { const b = (handle || "creator").slice(0, 24); out.alternatives = [`${b}tv`, `${b}live`, `${b}plays`].filter((x) => x.length >= 3); }
  return out;
}
Object.assign(demo, {
  async setup() {
    const plan = demoPlan(), st = demoStore.get(), I = demoInt();
    return { state: { ...demoSetupState() }, steps: ["account", "make", "channel", "community", "biolink", "first", "done"],
      presets: ["fortnite", "minecraft", "valorant", "cs2", "apex", "rocketleague", "lol", "gtarp", "chatting", "irl", "reaction", "shorts"],
      facts: { plan, allowed: demoAllowed(), profile: st.profile_deleted ? null : { ...st.profile, page_url: `${location.origin}/c/${st.profile.handle}` },
        suggested_handle: "demo-creator", discord: { configured: true, oauth: true, linked: !!I.discord?.linked, label: I.discord?.label || null },
        youtube: { configured: true, available: true }, open_posts: st.posts.filter((p) => p.open !== false).length, jobs: Object.keys(st.jobs).length } };
  },
  async saveSetup(patch) {
    const s = demoSetupState();
    for (const [k, v] of Object.entries(patch || {})) {
      if (k === "finished") { if (v) s.finished_at = now(); else delete s.finished_at; } else if (v === "" || v === null) delete s[k]; else s[k] = v;
    }
    demoStore.save();
    return { state: { ...s } };
  },
  async checkHandle(h) { await sleep(150); return demoHandleCheck(h); },
  async youtubeChannel(input) {
    await sleep(600);
    const raw = String(input || "").trim();
    if (!/youtu|^@|^[A-Za-z0-9._-]{3,30}$|^UC/.test(raw)) throw new ApiError(422, "Paste your channel link (youtube.com/@you), your @handle, or a link to one of your videos.");
    const name = (raw.match(/@([A-Za-z0-9._-]{3,30})/) || [null, raw.replace(/^.*\//, "")])[1] || "demochannel";
    const chk = demoHandleCheck(name), plan = demoPlan();
    const alts = chk.available ? [] : chk.alternatives;
    const sug = chk.available ? chk.handle : alts[0];
    demoSetupState().channel_id = "UCdemo000000000000000000"; demoStore.save();
    return { channel_id: "UCdemo000000000000000000", title: name.replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()), handle: name.toLowerCase(),
      avatar_url: null, latest_video: { id: "dQw4w9WgXcQ", title: "I tried the amusement park run (it went badly)", thumb: null, url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" },
      handle_suggestion: sug, handle_available: chk.available, handle_alternatives: alts.slice(1), has_profile: !demoStore.get().profile_deleted, can_import: plan !== "free" };
  },
  async discordOAuthStart() {
    demoGate("discord"); await sleep(300);
    const I = demoInt(); I.discord = { linked: true, label: "Slop Squad", guild_id_hint: "…4821", channel_name: null, restrict_channel: false, linked_at: now() }; demoStore.save();
    return { url: "/start/?discord=linked#community", expires_in: 600 }; // the real one goes to Discord and back
  },
});

// ---- Account page (web/js/account.js): referrals, plus demo-mode returns that now land on Account ----
Object.assign(real, {
  referrals: () => req("GET", "/api/referrals"), // -> {code, link, enabled, reward: {...}, stats: {...}, referred}
});
Object.assign(demo, {
  async portal() { await sleep(300); return { url: "/account/?portal=demo#plan" }; }, // billing lives on Account now
  async referrals() {
    await sleep(120);
    return { code: "demo42", link: `${location.origin}/?ref=demo42`, enabled: true,
      reward: { referrer_minutes: 60, referee_minutes: 30, valid_days: 180, monthly_cap: 10 },
      stats: { signed_up: 3, pending: 2, rewarded: 1, blocked: 0, minutes_earned: 60, rewards_left_this_month: 9 }, referred: null };
  },
});
