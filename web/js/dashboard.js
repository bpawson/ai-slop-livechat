// Community (dashboard.html): comments (the moderation queue), integrations, drop page, posts, videos.
// Plan, minutes, billing and usage live on the Account page (/account/); old #usage links are forwarded there.
// User-generated strings (viewer names, comment text, post titles) only ever reach the DOM as text (h() / textContent).
import { api, ApiError, DEMO } from "./api.js";
import { $, $$, h, toast, toastError, renderHeader, getMe, signInForm, fmtMin, fmtTime, footer, store,
  announce, confirmDialog as sharedConfirm, copyButton as sharedCopyButton, showModal, enhanceDialog, registerCommands,
  icon, iconTile, illustration, statChip, hydrateIcons, prefersReducedMotion, emptyState, slopTyping } from "./ui.js";
import { mountSetupNudge, planLock, sourceLine, SOURCE_INFO, COPY } from "./onboarding.js";

const SECTIONS = ["comments", "integrations", "profile", "posts", "jobs"];
const TITLES = { comments: "Comments", integrations: "Integrations", profile: "Drop page", posts: "Posts", jobs: "Videos" };
const STATUSES = ["pending", "approved", "rejected", "all"];
const SOURCE_LABELS = { dropbox: "Drop page", discord: "Discord", youtube: "YouTube", paste: "Paste / CSV", webhook: "Webhook" };
// generic glyphs only (never third-party logos): Discord = a community server, YouTube = video comments
const SOURCE_ICONS = { dropbox: "globe", discord: "server", youtube: "video-comments", paste: "paste", webhook: "webhook" };
const PAGE = 100;
const UNDO_MS = 10000;
const isMissing = (e) => e instanceof ApiError && (e.status === 404 || e.status === 405);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const D = {
  me: null, posts: [], profile: undefined, intStatus: null,
  // comment queue
  f: { status: "pending", source: "", post: "", unused: false, q: "" },
  comments: [], counts: null, hasMore: false, selected: new Set(), cursor: -1, anchor: -1, seq: 0, state: "idle",
  dirty: new Set(),
};

boot().catch(toastError);

// Usage & billing moved to Account: forward old links (#usage, Stripe / demo portal returns) before anything renders.
function forwardToAccount() {
  const qs = new URLSearchParams(location.search);
  const keep = new URLSearchParams();
  for (const k of ["checkout", "session_id", "portal"]) if (qs.has(k)) keep.set(k, qs.get(k));
  if (location.hash === "#usage" || keep.size) { location.replace(`/account/${keep.size ? `?${keep}` : ""}#${location.hash === "#usage" ? "usage" : "plan"}`); return true; }
  return false;
}

async function boot() {
  if (forwardToAccount()) return;
  hydrateIcons(document); // <span data-icon> placeholders in dashboard.html
  const me = await getMe().catch((e) => { toastError(e); return null; });
  renderHeader({ active: "dashboard.html", me });
  document.body.append(footer());
  if (!me) {
    $("#gate").hidden = false;
    $("#gate").append(h("div.gate-art", {}, illustration("real-viewers", { decorative: true, size: "sm", eager: true })), signInForm({ title: "Sign in to Community" }),
      h("p.center.small.muted.gate-more", {}, "New here? ", h("a", { href: "/start/" }, "Easy setup"), " gets your drop page and community ready in a few steps."));
    return;
  }
  D.me = me;
  $("#dash").hidden = false;
  mountSetupNudge($("#setup-nudge"), { api, me });
  // shared copy (onboarding.js): said the same way in Make and Easy setup
  $("#sec-comments .sec-lede").textContent = `Approve what viewers send. ${COPY.realBadge}`;
  $("#sec-integrations .sec-lede").textContent = COPY.integrations;
  $("#sec-profile .sec-lede").textContent = SOURCE_INFO.dropbox.line;
  $("#sec-posts .sec-lede").textContent = COPY.teaser;
  readFilters();
  wireDialogs(); wireComments(); wirePosts(); wireProfile();
  window.addEventListener("hashchange", () => route(true));
  window.addEventListener("beforeunload", (e) => { if (D.dirty.size) { e.preventDefault(); e.returnValue = ""; } });
  route(false);
  // filter counts: comment totals by source (integrations) and by post
  api.integrations().then((st) => { D.intStatus = st; fillSourceFilter(); }, () => {});
}

let current = "";
function route(fromHash) {
  if (location.hash === "#usage") { location.assign("/account/#usage"); return; }
  const sec = SECTIONS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "comments";
  const changed = sec !== current;
  current = sec;
  $$("[data-section]").forEach((s) => { s.hidden = s.id !== `sec-${sec}`; });
  $$(".dash-nav a").forEach((a) => { if (a.dataset.sec === sec) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  const nav = $(".dash-nav"), on = $(".dash-nav a[aria-current]"); // phones: the nav scrolls sideways; keep the current section in view
  if (nav && on && nav.scrollWidth > nav.clientWidth) nav.scrollTo({ left: Math.max(0, on.offsetLeft - nav.offsetLeft - 16) });
  document.title = `${TITLES[sec]} · Community · AI Slop Livechat`;
  if (changed && fromHash) { const h1 = $(`#sec-${sec} h1`); h1.tabIndex = -1; h1.focus({ preventScroll: false }); }
  ({ comments: () => loadComments(), integrations: loadIntegrations, posts: loadPosts, profile: loadProfile, jobs: loadJobs })[sec]();
}

// ---------------------------------------------------------------- small shared bits
const live = (msg) => announce(msg);

const RTF = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
const DTF = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const DF = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
function relTime(ts) {
  const s = ts - Date.now() / 1000, a = Math.abs(s);
  if (a < 45) return "just now";
  for (const [unit, sec] of [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]]) {
    if (a >= sec) return RTF.format(Math.round(s / sec), unit);
  }
  return "just now";
}
const fullDate = (ts) => (ts ? DTF.format(new Date(ts * 1000)) : "");
// visible relative time, full timestamp in title and for screen readers
function timeEl(ts, { dateOnly = false } = {}) {
  if (!ts) return h("span.faint", {}, "–");
  const d = new Date(ts * 1000);
  const full = dateOnly ? DF.format(d) : DTF.format(d);
  return h("time", { datetime: d.toISOString(), title: full }, dateOnly ? full : relTime(ts), dateOnly ? null : h("span.sr-only", {}, ` (${full})`));
}

function flash(msg) { const f = $("#flash"); f.hidden = false; f.textContent = msg; }

async function busy(btn, label, fn) {
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = label; btn.setAttribute("aria-busy", "true");
  try { return await fn(); } finally { btn.disabled = false; btn.textContent = old; btn.removeAttribute("aria-busy"); }
}

// copy with visible + announced feedback (shared component); falls back to selecting the field
function copyButton(getValue, { label = "Copy", input = null, cls = "btn" } = {}) {
  return sharedCopyButton(getValue, { label, className: cls, source: input });
}
function copyRow(value, label, what) {
  const input = h("input", { type: "text", readOnly: true, value, "aria-label": label, onfocus: (e) => e.target.select() });
  return h("div.copy-row", {}, input, copyButton(() => value, { what, input }));
}

// ---- accessible confirm (shared <dialog>: focus trap, Esc, focus return; destructive ones start on Cancel)
function confirmDialog({ title, body, confirm = "Confirm", cancel = "Cancel", danger = true }) {
  return sharedConfirm(body, { title, confirmLabel: confirm, cancelLabel: cancel, danger });
}

function wireDialogs() {
  const keys = $("#dlg-keys");
  const on = store("slop_dash_keys") !== false;
  $("#keys-on").checked = on;
  $("#keys-on").addEventListener("change", (e) => { store("slop_dash_keys", e.target.checked); live(e.target.checked ? "Single-key shortcuts on." : "Single-key shortcuts off."); });
  enhanceDialog(keys);
  const openKeys = () => showModal(keys, $("#keys-close"));
  $("#cm-keys").addEventListener("click", openKeys);
  wireDialogs.openKeys = openKeys;
  // The palette already lists every Community section on every page (palette.js "dash:*"): only this page's actions here.
  registerCommands([
    { id: "dash-pending", group: "Community", label: "Review pending comments", keywords: "queue inbox moderate approve", run: () => goQueue({ status: "pending" }) },
    { id: "dash-unused", group: "Community", label: "Approved comments not used yet", keywords: "unused queue", run: () => goQueue({ status: "approved", unused: true }) },
    { id: "dash-keys", group: "Community", label: "Comment keyboard shortcuts", keywords: "help keys", run: () => { location.hash = "comments"; setTimeout(openKeys, 50); } },
  ]);
}
const keysOn = () => $("#keys-on").checked;

// ================================================================ COMMENT QUEUE
// Filters live in the URL (?status=&source=&post=&unused=1&q=#comments) so a view can be bookmarked or shared.
function readFilters() {
  const q = new URLSearchParams(location.search);
  D.f = {
    status: STATUSES.includes(q.get("status")) ? q.get("status") : "pending",
    source: SOURCE_LABELS[q.get("source")] ? q.get("source") : "",
    post: /^\d+$/.test(q.get("post") || "") ? q.get("post") : "",
    unused: q.get("unused") === "1",
    q: (q.get("q") || "").slice(0, 100),
  };
}
function writeFilters() {
  const q = new URLSearchParams(location.search);
  const set = (k, v) => (v ? q.set(k, v) : q.delete(k));
  set("status", D.f.status === "pending" ? "" : D.f.status);
  set("source", D.f.source); set("post", D.f.post); set("unused", D.f.unused ? "1" : ""); set("q", D.f.q);
  const s = q.toString();
  history.replaceState(history.state, "", `${location.pathname}${s ? `?${s}` : ""}${location.hash || "#comments"}`);
}
function syncFilterControls() {
  $$("#cm-status [data-status]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.status === D.f.status)));
  $("#cm-source").value = D.f.source;
  if ([...$("#cm-post").options].some((o) => o.value === D.f.post)) $("#cm-post").value = D.f.post;
  $("#cm-unused").checked = D.f.unused;
  if ($("#cm-q").value !== D.f.q) $("#cm-q").value = D.f.q;
  $("#cm-clear").hidden = !(D.f.source || D.f.post || D.f.unused || D.f.q);
}
const serverFiltersActive = () => !!(D.f.source || D.f.post || D.f.unused);

function wireComments() {
  syncFilterControls();
  $$("#cm-status [data-status]").forEach((b) => b.addEventListener("click", () => setFilter({ status: b.dataset.status })));
  $("#cm-source").addEventListener("change", (e) => setFilter({ source: e.target.value }));
  $("#cm-post").addEventListener("change", (e) => setFilter({ post: e.target.value }));
  $("#cm-unused").addEventListener("change", (e) => setFilter({ unused: e.target.checked }));
  let qt = 0;
  $("#cm-q").addEventListener("input", (e) => {
    clearTimeout(qt);
    qt = setTimeout(() => { D.f.q = e.target.value.trim(); writeFilters(); syncFilterControls(); D.selected.clear(); renderComments(); announceShown(); }, 180);
  });
  $("#cm-q").addEventListener("keydown", (e) => {
    if (e.key === "Escape" && e.target.value) { e.preventDefault(); e.stopPropagation(); e.target.value = ""; e.target.dispatchEvent(new Event("input")); }
    if (e.key === "Enter") { e.preventDefault(); focusRow(0); }
  });
  $("#cm-clear").addEventListener("click", () => { $("#cm-q").value = ""; setFilter({ source: "", post: "", unused: false, q: "" }); $("#cm-q").focus(); });
  $("#cm-all").addEventListener("change", (e) => {
    const vis = visibleComments();
    D.selected = e.target.checked ? new Set(vis.map((c) => c.id)) : new Set();
    renderSelection();
    live(e.target.checked ? `All ${plural(vis.length, "comment")} shown selected.` : "Selection cleared.");
  });
  $("#cm-unselect").addEventListener("click", () => { clearSelection(); $("#cm-all").focus(); });
  $$("[data-bulk]").forEach((b) => b.addEventListener("click", () => act([...D.selected], b.dataset.bulk)));
  $("#cm-more").addEventListener("click", () => loadComments({ more: true }));
  document.addEventListener("keydown", onQueueKey);
  wireSwipe();
  // never lose a decision: commit pending (undoable) actions when the page goes away
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushNow(); });
  window.addEventListener("pagehide", flushNow);
}


function setFilter(patch) {
  const statusChanged = patch.status && patch.status !== D.f.status;
  Object.assign(D.f, patch);
  writeFilters(); syncFilterControls();
  if (statusChanged) fillPostFilter();
  if ("q" in patch && Object.keys(patch).length === 1) { renderComments(); return; }
  loadComments();
}

// ---- data
async function ensurePosts() {
  if (D.postsLoaded) return;
  D.postsLoaded = true;
  try { D.posts = (await api.posts()).posts; fillPostFilter(); } catch { /* posts unavailable: titles fall back */ }
}

async function loadComments({ more = false } = {}) {
  await flushAll();
  const seq = ++D.seq;
  if (!more) { D.selected.clear(); D.cursor = -1; D.anchor = -1; showSkeleton(); }
  else { $("#cm-more").disabled = true; $("#cm-more").textContent = "Loading…"; }
  ensurePosts();
  try {
    const extra = { limit: PAGE };
    if (D.f.post) extra.post_id = D.f.post;
    if (D.f.source) extra.source = D.f.source;
    if (D.f.unused) extra.unused = 1;
    if (more && D.comments.length) extra.before_id = D.comments.at(-1).id;
    const r = await api.comments(D.f.status, extra);
    if (seq !== D.seq) return;
    const known = new Set(D.comments.map((c) => c.id));
    const fresh = more ? r.comments.filter((c) => !known.has(c.id)) : r.comments;
    const firstNew = D.comments.length;
    D.comments = more ? D.comments.concat(fresh) : r.comments;
    D.hasMore = r.comments.length >= PAGE && fresh.length > 0;
    D.state = "ok";
    setCounts(r.counts);
    renderComments();
    if (more) {
      live(`Loaded ${plural(fresh.length, "more comment")}. ${D.comments.length} shown.`);
      const vis = visibleComments();
      const idx = vis.findIndex((c) => c.id === D.comments[firstNew]?.id);
      if (idx >= 0) focusRow(idx); else if (!$("#cm-more").hidden) $("#cm-more").focus();
    } else if (!$("#sec-comments").hidden) announceShown();
  } catch (e) {
    if (seq !== D.seq) return;
    D.state = "error";
    showError(e, more);
  } finally {
    $("#cm-more").disabled = false; $("#cm-more").textContent = "Load more";
  }
}

async function refreshCounts() {
  try { const r = await api.comments("pending", { limit: 1 }); setCounts(r.counts); } catch { /* not available */ }
}

function setCounts(c) {
  if (!c) return;
  D.counts = { ...c };
  const all = (c.pending || 0) + (c.approved || 0) + (c.rejected || 0);
  for (const k of STATUSES) {
    const el = $(`[data-count=${k}]`);
    const n = k === "all" ? all : c[k];
    if (el) { el.textContent = n != null ? String(n) : ""; }
  }
  $("#cm-unused-n").textContent = c.approved_unused != null ? `(${c.approved_unused} approved)` : "";
  renderQueueStats(c);
  const p = $("#nav-pending");
  p.hidden = !c.pending;
  p.replaceChildren(c.pending > 99 ? "99+" : String(c.pending || 0), h("span.sr-only", {}, " pending"));
}

// At-a-glance queue numbers: waiting for you, the next-video pile, already in videos.
function renderQueueStats(c) {
  const host = $("#cq-stats"); if (!host) return;
  const used = c.approved != null && c.approved_unused != null ? Math.max(0, c.approved - c.approved_unused) : null;
  host.hidden = !((c.pending || 0) + (c.approved || 0) + (c.rejected || 0)); // a brand-new queue shows its empty state instead of three zeros
  const review = statChip({ icon: "clock", value: String(c.pending || 0), label: "to review", area: "real" });
  if (c.approved_unused == null) { // an older server without the unused count: the plain chips
    host.classList.remove("pile-row");
    host.replaceChildren(review, statChip({ icon: "check-circle", value: String(c.approved || 0), label: "approved", area: "real" }));
    return;
  }
  const inVideos = statChip({ icon: "film", value: String(used), label: "used in videos", area: "real" });
  // built once, then updated in place (the pile is a button: re-creating it would drop keyboard focus)
  if (!PILE.el) { PILE.el = pileButton(); host.classList.add("pile-row"); host.replaceChildren(review, PILE.el, inVideos); }
  else { host.children[0].replaceWith(review); host.children[2].replaceWith(inVideos); }
  renderPile();
}

// ---- the next-video pile: approved comments not used in a video yet, drawn as the chat lines they will become
// (gold name, ✅). Approving sends the line flying onto it (Web Animations, transform / opacity only); the count ticks
// when it lands; undo takes it back off. Reduced motion, or the pile off screen: no flight, the line just appears.
const PILE = { el: null, lines: null, loading: null, hold: 0, n: null, fetchedAt: null };
const SHOW_LINES = 3;
const reduced = () => prefersReducedMotion();
// the site's one motion language (app.css :root): durations and curves come from the tokens, not from here
const tok = (name, fallback) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
const ms = (name, fallback) => parseFloat(tok(name, "")) || fallback;

function pileButton() {
  const b = h("button.pile", { type: "button", id: "cq-pile",
    onclick: () => { setFilter({ status: "approved", unused: true }); live("Showing approved comments not used in a video yet."); } },
    h("span.pile-stack", { "aria-hidden": "true" }),
    h("span.pile-head", {}, h("span.pile-n", {}, "0"), h("span.pile-t", {}, " ready for your next video"),
      h("span.pile-tag", { "aria-hidden": "true" }, "AI SLOP LIVECHAT")),
    h("span.pile-lines", { "aria-hidden": "true" }),
    h("span.sr-only.pile-sr"));
  return b;
}

async function loadPile() {
  if (PILE.loading) return PILE.loading;
  PILE.loading = (async () => {
    try {
      const r = await api.comments("approved", { unused: 1, limit: 30 });
      PILE.lines = r.comments.filter((c) => !c.used_at).sort((a, b) => (b.decided_at || b.created_at || 0) - (a.decided_at || a.created_at || 0))
        .map(({ id, name, text }) => ({ id, name, text }));
    } catch { PILE.lines ||= []; }
    PILE.loading = null;
    renderPile();
  })();
  return PILE.loading;
}

function renderPile({ flash = false } = {}) {
  const b = PILE.el;
  if (!b || PILE.hold) return; // a line is still in the air: the pile changes when it lands
  flash ||= PILE.joined; PILE.joined = false; // a new line on top gets the glint (reduced motion: a still gold edge)
  const n = D.counts?.approved_unused || 0, lines = (PILE.lines || []).slice(0, SHOW_LINES);
  // first look, or the local list ran short of what the server counts: fetch it (once per count)
  if (PILE.lines === null || (lines.length < Math.min(SHOW_LINES, n) && PILE.fetchedAt !== n)) { PILE.fetchedAt = n; loadPile(); }
  const nEl = b.querySelector(".pile-n"), old = PILE.n;
  nEl.textContent = String(n);
  if (old !== null && old !== n && !reduced())
    nEl.animate([{ transform: `translateY(${n > old ? 10 : -10}px)`, opacity: 0.2 }, { transform: "none", opacity: 1 }], { duration: ms("--dur-enter", 280), easing: tok("--ease-out", "ease-out") });
  PILE.n = n;
  b.querySelector(".pile-sr").textContent = `: ${n === 1 ? "1 approved comment" : `${n} approved comments`}${lines[0] ? `, newest from ${lines[0].name}` : ""}. Show them.`;
  const box = b.querySelector(".pile-lines");
  box.replaceChildren(...(lines.length ? lines.map((c, i) => h(`span.pile-line${i === 0 && flash ? ".is-new" : ""}`, {},
    h("i.pile-av", {}, (c.name.trim()[0] || "?").toUpperCase()), h("b", {}, c.name), h("span.pile-ck", {}, "✅"), h("span.pile-txt", {}, c.text)))
    : [h("span.pile-empty", {}, PILE.lines === null ? "" : "Approve a comment and it lands here.")]));
  b.classList.toggle("is-deep", n > 1);
}

// local pile bookkeeping for a decision (dir +1) or its undo / failure (dir -1)
function pileApply(op, dir) {
  if (!PILE.lines) return;
  const to = NEW_STATUS[op.action];
  for (const { c } of op.snap) {
    if (c.used_at) continue;
    const joins = to === "approved" && c.status !== "approved", leaves = c.status === "approved" && to !== "approved";
    if ((dir > 0 && joins) || (dir < 0 && leaves)) { PILE.lines = PILE.lines.filter((x) => x.id !== c.id); PILE.lines.unshift({ id: c.id, name: c.name, text: c.text }); PILE.joined = dir > 0; }
    if ((dir > 0 && leaves) || (dir < 0 && joins)) PILE.lines = PILE.lines.filter((x) => x.id !== c.id);
  }
}

// grab the rows' name + text before the list re-renders; fly them once it has (bulk: up to 6, staggered)
function prepFlight(ids) {
  const target = PILE.el?.querySelector(".pile-lines")?.getBoundingClientRect();
  const inView = (r) => r && r.height && r.bottom > 0 && r.top < innerHeight;
  if (!target || !inView(target) || reduced()) return null;
  const items = ids.slice(0, 6).map((id) => {
    const row = $(`#cm-list > .cq-row[data-id="${id}"]`), c = D.comments.find((x) => x.id === id);
    const r = row?.querySelector(".cq-main")?.getBoundingClientRect();
    return c && inView(r) ? { rect: r, c } : null;
  }).filter(Boolean);
  if (!items.length) return null;
  PILE.hold += 1;
  return () => {
    let left = items.length;
    const flight = ms("--dur-spring", 520); // the line settles onto the pile
    const landed = () => { if (--left) return; PILE.hold = Math.max(0, PILE.hold - 1); renderPile({ flash: true }); bump(); };
    items.forEach(({ rect, c }, i) => {
      const t = PILE.el.querySelector(".pile-lines").getBoundingClientRect();
      const ghost = h("div.pile-ghost", { "aria-hidden": "true" }, h("b", {}, c.name), h("span.pile-ck", {}, "✅"), h("span", {}, c.text));
      Object.assign(ghost.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px` });
      document.body.append(ghost);
      const dx = t.left - rect.left, dy = t.top - rect.top, k = Math.min(1, t.width / Math.max(1, rect.width));
      const a = ghost.animate([
        { transform: "translate(0,0) scale(1)", opacity: 1 },
        { transform: `translate(${dx * 0.45}px, ${dy * 0.45 - 36}px) scale(${(1 + k) / 2})`, opacity: 1, offset: 0.55 },
        { transform: `translate(${dx}px, ${dy}px) scale(${k})`, opacity: 0.85 },
      ], { duration: flight, delay: i * 70, easing: tok("--ease-out", "ease-out"), fill: "both" });
      let done = false; // once, whether the animation finishes or the tab is hidden mid-flight (timelines pause)
      const finish = () => { if (done) return; done = true; ghost.remove(); landed(); };
      a.finished.then(finish, finish); setTimeout(finish, flight + i * 70 + 900);
    });
  };
}
function bump() {
  if (!reduced()) PILE.el?.animate([{ transform: "scale(1)" }, { transform: "scale(1.025)" }, { transform: "scale(1)" }], { duration: ms("--dur-move", 200), easing: tok("--ease-lift", "ease-out") });
}

function fillSourceFilter() {
  const by = D.intStatus?.comment_counts_by_source;
  if (!by) return;
  for (const o of $("#cm-source").options) {
    if (!o.value) continue;
    o.textContent = `${SOURCE_LABELS[o.value]} (${by[o.value] ?? 0} total)`;
  }
}
function fillPostFilter() {
  const sel = $("#cm-post");
  const st = D.f.status;
  const n = (p) => {
    const c = p.comment_counts; if (!c) return "";
    const v = st === "all" ? (c.pending || 0) + (c.approved || 0) + (c.rejected || 0) : c[st] ?? 0;
    return ` (${v} ${st === "all" ? "total" : st})`;
  };
  sel.replaceChildren(h("option", { value: "" }, "All posts"),
    ...D.posts.map((p) => h("option", { value: String(p.id) }, `${p.title}${n(p)}`)));
  if (D.f.post && !D.posts.some((p) => String(p.id) === D.f.post)) sel.append(h("option", { value: D.f.post }, `Post #${D.f.post}`));
  sel.value = D.f.post;
}

// ---- view
const matchesQ = (c) => { const q = D.f.q.toLowerCase(); return !q || c.name.toLowerCase().includes(q) || c.text.toLowerCase().includes(q); };
const visibleComments = () => D.comments.filter(matchesQ);
const postTitle = (id) => D.posts.find((p) => p.id === id)?.title;
const statusTotal = () => {
  const c = D.counts; if (!c) return null;
  return D.f.status === "all" ? (c.pending || 0) + (c.approved || 0) + (c.rejected || 0) : c[D.f.status];
};

function listLabel() {
  const s = { pending: "Pending", approved: "Approved", rejected: "Rejected", all: "All" }[D.f.status];
  return `${s} comments`;
}

function showSkeleton() {
  const body = $("#cm-body");
  body.setAttribute("aria-busy", "true");
  body.replaceChildren(h("p.sr-only", {}, "Loading comments…"),
    h("ul.cq-list.cq-skel", { "aria-hidden": "true" }, [0, 1, 2, 3].map((i) => h("li.cq-row", {},
      h("span.sk.sk-box"), h("div.cq-main", {}, h("span.sk.sk-line", { style: { width: `${30 + i * 7}%` } }), h("span.sk.sk-line", { style: { width: `${80 - i * 9}%` } })), h("span.sk.sk-btn")))));
  $("#cm-bar").hidden = true; $("#cm-more").hidden = true;
}

function showError(e, more) {
  const body = $("#cm-body");
  body.removeAttribute("aria-busy");
  if (more) { toastError(e); return; }
  $("#cm-bar").hidden = true; $("#cm-more").hidden = true;
  if (isMissing(e)) { body.replaceChildren(notHereYet("The comment queue isn't available on this server yet.")); return; }
  const retry = h("button.btn.sm", { type: "button", onclick: () => loadComments() }, icon("refresh"), "Try again");
  body.replaceChildren(errorBox("Couldn't load your comments.", e, retry));
}

// one shape per job (ui.js): Slop in a well for every "nothing here" (the face says which), Slop typing for every wait.
// Which face fits an empty queue view: searching or filtering = no-results, all caught up = all-done, rejected =
// Slop asleep, nothing yet = an empty chat.
function emptyFace(f) {
  if (f.q || f.source || f.post || f.unused) return "no-results";
  if (f.status === "pending") return D.counts && (D.counts.approved || D.counts.rejected) ? "all-done" : "nothing-yet";
  if (f.status === "rejected") return "mascot-sleep";
  return "nothing-yet";
}
// a feature this server doesn't have yet (an older backend): Slop asleep
const notHereYet = (body) => emptyState({ face: "mascot-sleep", title: "Not here yet", body });
// a failed load: Slop lost, what went wrong, one Try again
function errorBox(title, e, retry) {
  const box = emptyState({ face: "could-not-load", title, body: e instanceof ApiError ? e.friendly : String(e?.message || e), action: retry });
  box.setAttribute("role", "alert");
  return box;
}

function queueEmpty() {
  const f = D.f;
  const go = (patch, label) => h("button.btn.sm", { type: "button", onclick: () => { setFilter(patch); $("#cm-status [aria-pressed=true]")?.focus(); } }, label);
  const well = (title, body, action) => emptyState({ face: emptyFace(f), title, body, action });
  if (f.q && D.comments.length) {
    return well(`No loaded comments match “${f.q}”.`, D.hasMore ? "Search only looks at comments loaded so far. Load more, or narrow it down with the filters." : "Try a shorter word, or a viewer's name.",
      h("button.btn.sm", { type: "button", onclick: () => { $("#cm-q").value = ""; setFilter({ q: "" }); $("#cm-q").focus(); } }, "Clear search"));
  }
  if (f.source) {
    const name = SOURCE_LABELS[f.source];
    return well(`No ${f.status === "all" ? "" : `${f.status} `}comments from ${name}.`,
      f.source === "dropbox" ? "These comments come from your drop page." : `Set up ${name} in Integrations to pull comments in.`,
      f.source === "dropbox" ? h("a.btn.sm", { href: "#profile" }, "Your drop page") : h("a.btn.sm", { href: "#integrations" }, "Open Integrations"));
  }
  const clear = h("button.btn.sm.ghost", { type: "button", onclick: () => $("#cm-clear").click() }, "Clear filters");
  if (f.post) return well("No comments on this post with these filters yet.", "Share the post's link on your drop page to collect predictions.", clear);
  if (f.unused) return well("No unused comments here.", "Every approved comment in this view has already been woven into a video.", clear);
  if (f.status === "pending") {
    const caught = D.counts && (D.counts.approved || D.counts.rejected);
    const slot = h("div.cq-share");
    const box = well(caught ? "All caught up!" : "No comments yet",
      h("div", {}, h("p", { style: { margin: "0 0 10px" } }, "Share your drop page link in video descriptions and socials to collect more."), slot),
      D.counts?.approved ? go({ status: "approved" }, `See ${plural(D.counts.approved, "approved comment")}`) : null);
    dropLink().then((url) => {
      if (url) slot.replaceChildren(copyRow(url, "Your drop page link", "drop page link"));
      else slot.replaceChildren(h("div.row", { style: { justifyContent: "center" } }, h("a.btn.sm.primary", { href: "#profile" }, icon("globe"), "Set up your drop page")));
    });
    return box;
  }
  if (f.status === "approved") return well("Nothing approved yet.", "Approve pending comments and they show up here, ready to weave into your next chat.", go({ status: "pending" }, "Review pending"));
  if (f.status === "rejected") return well("No rejected comments.", "Rejected comments stay here for 30 days, then they're deleted.");
  return well("No comments yet.", "Share your drop page or connect an integration to get some.", h("a.btn.sm", { href: "#integrations" }, "Integrations"));
}

async function dropLink() {
  if (D.profile === undefined) { try { D.profile = (await api.profile()).profile; } catch { D.profile = null; } }
  const p = D.profile;
  return p ? new URL(p.page_url || `/c/${p.handle}`, location.origin).href : "";
}

function renderComments() {
  const body = $("#cm-body");
  body.removeAttribute("aria-busy");
  if (D.state === "error") return;
  const vis = visibleComments();
  const visIds = new Set(vis.map((c) => c.id));
  for (const id of D.selected) if (!visIds.has(id)) D.selected.delete(id);
  $("#cm-bar").hidden = !vis.length;
  $("#cm-more").hidden = !D.hasMore;
  if (!vis.length) { body.replaceChildren(queueEmpty()); renderSelection(); return; }
  if (D.cursor >= vis.length) D.cursor = vis.length - 1;
  const list = h("ul.cq-list", { id: "cm-list", "aria-label": listLabel() }, vis.map((c, i) => commentRow(c, i)));
  body.replaceChildren(list);
  renderSelection();
}

function rowLabel(c) {
  const bits = [c.name, `via ${SOURCE_LABELS[c.source || "dropbox"] || c.source}`];
  if (D.f.status === "all" || c.status !== D.f.status) bits.push(c.status);
  if (c.used_at) bits.push("used in a video");
  if (c.mod_note) bits.push(c.mod_note);
  bits.push(relTime(c.created_at));
  return `${bits.join(", ")}: ${c.text}`;
}

function commentRow(c, i) {
  const src = c.source || "dropbox";
  const sel = D.selected.has(c.id);
  const box = h("input", { type: "checkbox", id: `cs-${c.id}`, checked: sel, "aria-label": `Select comment from ${c.name}`,
    onclick: (e) => { toggleSelect(c.id, e.target.checked, e.shiftKey); } });
  const row = h("li.cq-row", { dataset: { id: c.id }, tabindex: i === Math.max(D.cursor, 0) ? "0" : "-1", "aria-label": rowLabel(c),
    class: sel ? "is-sel" : null,
    onfocusin: () => { if (D.cursor !== i) setCursor(i, false); },
    onclick: (e) => { if (!e.target.closest("button, a, input, label")) setCursor(i, true); } },
  // a click on the label round the box (not the box itself) toggles it here, so Shift+click still selects a range
  h("label.cq-sel", { onclick: (e) => { if (e.target !== box) { e.preventDefault(); box.checked = !box.checked; toggleSelect(c.id, box.checked, e.shiftKey); } } }, box),
  h("div.cq-main", {},
    h("div.cq-meta", {},
      h("span.cq-who", {}, c.name),
      h("span.badge.src", { dataset: { src } }, ic(SOURCE_ICONS[src] || "chat"), SOURCE_LABELS[src] || src),
      c.status !== "pending" ? h(`span.badge.${c.status === "approved" ? "ok" : "bad"}`, {}, ic(c.status === "approved" ? "check" : "close"), c.status === "approved" ? "approved" : "rejected") : null,
      c.used_at ? h("span.badge.used", { title: c.used_in_job ? `Used in ${c.used_in_job}` : "Used in a video" }, ic("film"), "used") : null,
      // why moderation let a flagged line through to you (server: engine.GAME_TALK_NOTE, game talk like "canyon fights")
      c.mod_note ? h("span.badge.warn.cq-note", {}, ic("info"), c.mod_note) : null),
    h("p.cq-txt", {}, c.text),
    h("p.cq-sub", {}, timeEl(c.created_at), " · ", c.post_id ? `on “${postTitle(c.post_id) || "a post"}”` : "general")),
  h("div.cq-acts", {},
    c.status !== "approved" ? h("button.btn.sm.approve", { type: "button", "aria-label": `Approve comment from ${c.name}`, onclick: () => act([c.id], "approve") }, ic("check"), "Approve") : null,
    c.status !== "rejected" ? h("button.btn.sm", { type: "button", "aria-label": `Reject comment from ${c.name}`, onclick: () => act([c.id], "reject") }, ic("close"), "Reject") : null,
    h("button.btn.sm.ghost.danger", { type: "button", "aria-label": `Delete comment from ${c.name}`, onclick: () => act([c.id], "delete") }, ic("trash"), "Delete"),
    c.can_block ? h("button.btn.sm.ghost", { type: "button", "aria-label": `Block ${c.name}`, title: "Their pending comments are rejected and new ones are dropped", onclick: () => blockAuthor(c) }, "Block") : null));
  return row;
}

const rows = () => $$("#cm-list > .cq-row");
// row icons are cloned from one parsed copy (a page of 100 rows re-renders on every decision)
const ICO = {};
const ic = (name) => (ICO[name] ||= icon(name)).cloneNode(true);

function setCursor(i, focus) {
  const r = rows();
  if (!r.length) return;
  i = Math.max(0, Math.min(r.length - 1, i));
  D.cursor = i;
  r.forEach((el, k) => { el.tabIndex = k === i ? 0 : -1; el.classList.toggle("is-cur", k === i); });
  if (focus) { r[i].focus(); r[i].scrollIntoView({ block: "nearest" }); }
}
function focusRow(i) { setCursor(i, true); }

function toggleSelect(id, on, range) {
  const vis = visibleComments();
  const idx = vis.findIndex((c) => c.id === id);
  if (range && D.anchor >= 0 && D.anchor < vis.length) {
    const [a, b] = [Math.min(D.anchor, idx), Math.max(D.anchor, idx)];
    for (let k = a; k <= b; k++) on ? D.selected.add(vis[k].id) : D.selected.delete(vis[k].id);
    live(`${b - a + 1} comments ${on ? "selected" : "unselected"}. ${D.selected.size} selected in total.`);
  } else {
    on ? D.selected.add(id) : D.selected.delete(id);
  }
  D.anchor = idx;
  D.cursor = idx;
  renderSelection();
}
function clearSelection() { if (!D.selected.size) return; D.selected.clear(); renderSelection(); live("Selection cleared."); }

function renderSelection() {
  const vis = visibleComments();
  const n = D.selected.size;
  const all = $("#cm-all");
  all.checked = n > 0 && n === vis.length;
  all.indeterminate = n > 0 && n < vis.length;
  $("#cm-all-label").textContent = n ? `${n} of ${vis.length} selected` : `Select all ${vis.length}`;
  all.setAttribute("aria-label", n === vis.length && n ? "Unselect all" : `Select all ${plural(vis.length, "comment")} shown`);
  $("#cm-bulk").hidden = !n;
  $("#cm-selcount").textContent = `${n} selected:`;
  const st = new Set(D.comments.filter((c) => D.selected.has(c.id)).map((c) => c.status));
  $("[data-bulk=approve]").hidden = st.size === 1 && st.has("approved");
  $("[data-bulk=reject]").hidden = st.size === 1 && st.has("rejected");
  const r = rows();
  r.forEach((el) => {
    const id = +el.dataset.id, on = D.selected.has(id);
    el.classList.toggle("is-sel", on);
    const box = el.querySelector("input[type=checkbox]"); if (box) box.checked = on;
    const c = D.comments.find((x) => x.id === id);
    if (c) el.setAttribute("aria-label", rowLabel(c) + (on ? " (selected)" : ""));
  });
  // roving tabindex only; D.cursor stays -1 until the moderator actually moves to a row
  const cur = Math.min(Math.max(D.cursor, 0), r.length - 1);
  r.forEach((el, k) => { el.tabIndex = k === cur ? 0 : -1; el.classList.toggle("is-cur", D.cursor >= 0 && k === cur); });
  renderShown();
}

function renderShown() {
  const vis = visibleComments(), total = statusTotal();
  let t;
  if (D.f.q) t = `${vis.length} of ${D.comments.length} loaded match`;
  else if (!serverFiltersActive() && total != null && total > D.comments.length) t = `Showing ${D.comments.length} of ${total}`;
  else t = `${plural(vis.length, "comment")}`;
  $("#cm-shown").textContent = t;
}
function announceShown() {
  const vis = visibleComments();
  live(vis.length ? `${listLabel()}: ${$("#cm-shown").textContent}.` : $("#cm-body .empty-title")?.textContent || "No comments.");
}

// ---- swipe (touch screens): right approves, left rejects. The row's content slides and the row behind it says what
// letting go will do. The buttons and the A / R keys stay the non-gesture way (WCAG 2.5.1); vertical scrolling stays
// native (touch-action: pan-y) and the sliding row never widens the page.
function wireSwipe() {
  const body = $("#cm-body");
  let sw = null, eatClick = false;
  const set = (r, dx, w) => {
    r.style.setProperty("--sx", `${Math.round(dx)}px`);
    r.style.setProperty("--sp", Math.min(1, Math.abs(dx) / (w * 0.32)).toFixed(3));
    if (dx) r.dataset.swipe = dx > 0 ? "approve" : "reject"; else delete r.dataset.swipe;
  };
  body.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "touch" || !e.isPrimary) return;
    const r = e.target.closest("#cm-list > .cq-row");
    if (!r || e.target.closest("button, a, input, label, select, textarea")) return;
    sw = { r, id: +r.dataset.id, x: e.clientX, y: e.clientY, dx: 0, on: false, w: r.offsetWidth };
  });
  body.addEventListener("pointermove", (e) => {
    if (!sw || !e.isPrimary) return;
    const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
    if (!sw.on) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { sw = null; return; } // a scroll: leave it to the browser
      if (Math.abs(dx) < 12) return;
      sw.on = true; sw.r.classList.add("is-swiping");
    }
    const c = D.comments.find((x) => x.id === sw.id);
    const stuck = (dx > 0 && c?.status === "approved") || (dx < 0 && c?.status === "rejected"); // nothing to do that way
    sw.dx = stuck ? 0 : dx;
    set(sw.r, stuck ? dx / 5 : dx, sw.w);
  });
  const end = (cancel) => {
    if (!sw) return;
    const { r, id, dx, w, on } = sw; sw = null;
    if (!on) return;
    eatClick = true; setTimeout(() => { eatClick = false; }, 400);
    r.classList.remove("is-swiping");
    const action = !cancel && Math.abs(dx) > w * 0.32 ? (dx > 0 ? "approve" : "reject") : null;
    if (action) { act([id], action); return; } // the row re-renders
    set(r, 0, w);
  };
  body.addEventListener("pointerup", () => end(false));
  body.addEventListener("pointercancel", () => end(true));
  body.addEventListener("click", (e) => { if (eatClick) { eatClick = false; e.stopPropagation(); e.preventDefault(); } }, true); // the tap that ends a swipe
}

// ---- keyboard
const TYPING = new Set(["text", "search", "url", "email", "number", "password", "tel", "date", "time", "datetime-local", "month", "week", "color", "file"]);
function isTyping(el) {
  if (!el) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === "TEXTAREA" || el.tagName === "SELECT") return true;
  return el.tagName === "INPUT" && TYPING.has((el.type || "text").toLowerCase());
}

function onQueueKey(e) {
  if ($("#sec-comments").hidden || document.querySelector("dialog[open]")) return;
  if (e.defaultPrevented || e.altKey) return;
  if (isTyping(e.target)) return;
  // Ctrl/Cmd+Z undo works even with single-key shortcuts off (it's a modifier shortcut)
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") { if (OPS.length) { e.preventDefault(); undoLast(); } return; }
  if (e.ctrlKey || e.metaKey) return;
  if (!keysOn()) return;
  if (e.key === "?" || (e.key === "/" && e.shiftKey)) { e.preventDefault(); wireDialogs.openKeys(); return; }
  const r = rows(), inRow = e.target.closest?.(".cq-row");
  const cur = () => (D.cursor >= 0 ? D.cursor : 0);
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const targetIds = () => {
    if (D.selected.size) return [...D.selected];
    const id = r[cur()] ? +r[cur()].dataset.id : null;
    return id ? [id] : [];
  };
  const fire = (action) => {
    const ids = targetIds();
    if (!ids.length) { live("Nothing to act on. Use J and K to move to a comment, X to select."); return; }
    act(ids, action);
  };
  switch (k) {
    case "j": case "ArrowDown":
      if (k === "ArrowDown" && !inRow) return;
      e.preventDefault(); if (r.length) focusRow(D.cursor < 0 ? 0 : cur() + 1); break;
    case "k": case "ArrowUp":
      if (k === "ArrowUp" && !inRow) return;
      e.preventDefault(); if (r.length) focusRow(cur() - 1); break;
    case "Home": case "End":
      if (!inRow) return;
      e.preventDefault(); focusRow(k === "Home" ? 0 : r.length - 1); break;
    case " ":
      if (e.target !== inRow) return; // Space on a focused row toggles it, like the checkbox
    // fallthrough
    case "x": {
      if (!r.length) return;
      e.preventDefault();
      const i = cur(), id = +r[i].dataset.id, on = !D.selected.has(id);
      toggleSelect(id, on, e.shiftKey);
      if (!e.shiftKey) live(`${on ? "Selected" : "Unselected"}. ${D.selected.size} selected.`);
      if (!inRow) focusRow(i); else r[i].focus();
      break;
    }
    case "a": e.preventDefault(); fire("approve"); break;
    case "r": e.preventDefault(); fire("reject"); break;
    case "Delete": case "#": e.preventDefault(); fire("delete"); break;
    case "u": e.preventDefault(); if (OPS.length) undoLast(); else live("Nothing to undo."); break;
    case "/": e.preventDefault(); $("#cm-q").focus(); $("#cm-q").select(); break;
    case "Escape": if (D.selected.size) { e.preventDefault(); clearSelection(); } break;
    default:
  }
}

// ---- decisions with undo
// The server has no "back to pending" action, so a decision is held client-side for UNDO_MS (undo = just don't send it),
// then committed. Anything still held is committed when the view reloads or the page is hidden / closed.
const OPS = [];
const VERB = { approve: "approved", reject: "rejected", delete: "deleted" };
const NEW_STATUS = { approve: "approved", reject: "rejected" };

function act(ids, action) {
  ids = ids.filter((id) => {
    const c = D.comments.find((x) => x.id === id);
    return c && (action === "delete" || c.status !== NEW_STATUS[action]);
  });
  if (!ids.length) { live(`Already ${VERB[action]}.`); return; }
  const vis = visibleComments();
  const focusIdx = (() => {
    const idxs = ids.map((id) => vis.findIndex((c) => c.id === id)).filter((i) => i >= 0);
    return idxs.length ? Math.min(...idxs) : Math.max(D.cursor, 0);
  })();
  const hadFocusInList = !!document.activeElement?.closest?.("#cm-list, #cm-bar");
  const snap = ids.map((id) => { const index = D.comments.findIndex((c) => c.id === id); return { index, c: { ...D.comments[index] } }; }).sort((a, b) => a.index - b.index);
  const op = { ids, action, snap, left: UNDO_MS, started: Date.now(), timer: 0, done: false };
  const fly = action === "approve" ? prepFlight(ids) : null; // before the rows go
  applyLocal(op, +1);
  OPS.push(op);
  arm(op);
  renderComments();
  fly?.();
  const left = visibleComments().length;
  if (left) { if (hadFocusInList) focusRow(Math.min(focusIdx, left - 1)); else setCursor(Math.min(focusIdx, left - 1), false); }
  else if (hadFocusInList) { $("#cm-status [aria-pressed=true]").focus(); }
  showUndo(op);
}

function applyLocal(op, dir) {
  pileApply(op, dir);
  const c = D.counts || { pending: 0, approved: 0, rejected: 0, approved_unused: 0 };
  for (const { c: old } of op.snap) {
    const to = NEW_STATUS[op.action];
    const unusedApproved = (s) => (s === "approved" && !old.used_at ? 1 : 0);
    c[old.status] = (c[old.status] || 0) - dir;
    c.approved_unused = (c.approved_unused || 0) - dir * unusedApproved(old.status);
    if (to) { c[to] = (c[to] || 0) + dir; c.approved_unused += dir * unusedApproved(to); }
  }
  setCounts(c);
  if (dir > 0) {
    const set = new Set(op.ids);
    const stays = (x) => op.action !== "delete" && D.f.status === "all";
    D.comments = D.comments.flatMap((x) => (!set.has(x.id) ? [x] : stays(x) ? [{ ...x, status: NEW_STATUS[op.action], decided_at: Date.now() / 1000 }] : []));
    op.ids.forEach((id) => D.selected.delete(id));
  } else {
    const set = new Set(op.ids);
    D.comments = D.comments.filter((x) => !set.has(x.id));
    for (const { index, c: old } of op.snap) D.comments.splice(Math.min(index, D.comments.length), 0, old);
  }
}

function arm(op) { clearTimeout(op.timer); op.started = Date.now(); op.timer = setTimeout(() => commit(op), op.left); }
function pauseOp(op, pause) {
  if (op.done) return;
  if (pause) { if (op.started) { clearTimeout(op.timer); op.left = Math.max(1500, op.left - (Date.now() - op.started)); op.started = 0; } }
  else if (!op.started) arm(op);
}

async function commit(op) {
  if (op.done) return;
  op.done = true; clearTimeout(op.timer);
  OPS.splice(OPS.indexOf(op), 1);
  op.toast?.dismiss();
  try {
    await api.decideComments(op.ids, op.action);
  } catch (e) {
    applyLocal(op, -1); renderComments();
    toast(`Couldn't ${op.action} ${plural(op.ids.length, "comment")}: ${e instanceof ApiError ? e.friendly : e?.message || e}. They're back in the list.`, "error", 8000);
  }
}
function undoLast() {
  const op = OPS.at(-1);
  if (!op || op.done) return;
  op.done = true; clearTimeout(op.timer);
  OPS.pop();
  applyLocal(op, -1);
  renderComments();
  const vis = visibleComments();
  const i = vis.findIndex((c) => c.id === op.snap[0].c.id);
  op.toast?.dismiss();
  if (i >= 0) focusRow(i); else $("#cm-status [aria-pressed=true]")?.focus();
  live(`Undone: ${plural(op.ids.length, "comment")} back as ${op.snap[0].c.status}.`);
}
async function flushAll() { await Promise.all(OPS.slice().map(commit)); }
// page hidden / closing: send what's held right away (keepalive so it survives the unload)
function flushNow() {
  if (!OPS.length) return;
  for (const op of OPS.splice(0)) {
    op.done = true; clearTimeout(op.timer); op.toast?.dismiss();
    if (DEMO) { api.decideComments(op.ids, op.action); continue; }
    try {
      fetch("/api/creator/comments/decide", { method: "POST", keepalive: true, credentials: "same-origin",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: op.ids, action: op.action }) });
    } catch { /* best effort */ }
  }
}

// undo lives in a shared toast; its timer is mirrored here so the decision is only sent once the toast is gone
function showUndo(op) {
  const n = op.ids.length;
  const msg = `${n === 1 ? `Comment from ${op.snap[0].c.name}` : `${n} comments`} ${VERB[op.action]}.`;
  op.toast = toast(msg, { kind: "ok", timeout: UNDO_MS, announce: false, action: { label: "Undo", onClick: () => { if (OPS.includes(op)) { OPS.splice(OPS.indexOf(op), 1); OPS.push(op); undoLast(); } } } });
  const el = op.toast.el;
  el.addEventListener("mouseenter", () => pauseOp(op, true));
  el.addEventListener("mouseleave", () => { if (!el.contains(document.activeElement)) pauseOp(op, false); });
  el.addEventListener("focusin", () => pauseOp(op, true));
  el.addEventListener("focusout", (e) => { if (!el.contains(e.relatedTarget) && !el.matches(":hover")) pauseOp(op, false); });
  el.querySelector(".toast-x")?.addEventListener("click", () => commit(op)); // dismissed = keep the change
  live(`${msg} Press U or Control+Z to undo.`);
}

async function blockAuthor(c) {
  const ok = await confirmDialog({
    title: `Block ${c.name}?`,
    body: `Their pending comments are rejected and anything they send later through ${SOURCE_LABELS[c.source] || c.source} is dropped quietly. You can unblock everyone from Integrations.`,
    confirm: "Block",
  });
  if (!ok) return;
  try {
    const r = await api.blockAuthors([c.id]);
    toast(`Blocked ${c.name}. ${plural(r.rejected, "pending comment")} rejected.`);
    live(`Blocked ${c.name}.`);
    await loadComments();
  } catch (e) { toastError(e); }
}

// ================================================================ INTEGRATIONS
// Discord, YouTube import, paste/CSV and the webhook all feed the same queue (comments carry a `source`).
const INT = { status: null, info: null, code: null, codeTimer: null, pollTimer: null, webhookSecret: null, reveal: false, results: {} };

async function loadIntegrations() {
  const grid = $("#int-grid");
  if (!INT.status) grid.replaceChildren(...[0, 1].map(() => h("div.card.int-card.int-skel", { "aria-hidden": "true" }, h("span.sk.sk-line", { style: { width: "40%" } }), h("span.sk.sk-line"), h("span.sk.sk-line", { style: { width: "70%" } }))),
    h("p.sr-only", {}, "Loading integrations…"));
  try {
    const [st, info] = await Promise.all([api.integrations(), INT.info ? INT.info : api.discordInfo().catch(() => null)]);
    INT.status = st; INT.info = info; D.intStatus = st; fillSourceFilter();
    await ensurePosts();
    renderIntegrations();
  } catch (e) {
    if (isMissing(e)) { grid.replaceChildren(notHereYet("Integrations aren't available on this server yet.")); return; }
    grid.replaceChildren(errorBox("Couldn't load integrations.", e, h("button.btn.sm", { type: "button", onclick: loadIntegrations }, icon("refresh"), "Try again")));
  }
}

function renderIntegrations() {
  const st = INT.status;
  const focusId = document.activeElement?.id;
  $("#int-grid").replaceChildren(discordCard(st), youtubeCard(st), pasteCard(st), webhookCard(st));
  if (focusId && document.getElementById(focusId)) document.getElementById(focusId).focus();
  const blocked = $("#int-blocked");
  blocked.hidden = !st.blocked_authors;
  blocked.replaceChildren(h("p.small.muted", {}, `${plural(st.blocked_authors || 0, "person", "people")} blocked (Discord / YouTube). `),
    h("button.btn.sm.ghost", { type: "button", onclick: async () => {
      const ok = await confirmDialog({ title: "Unblock everyone?", body: "Their future comments will reach your queue again. Comments that were rejected when you blocked them stay rejected.", confirm: "Unblock all" });
      if (!ok) return;
      try { await api.clearBlocks(); toast("Everyone unblocked."); live("Everyone unblocked."); loadIntegrations(); } catch (e) { toastError(e); }
    } }, "Unblock all"));
}

// status line: icon + text, never colour alone
const STATE_ICON = { on: "check-circle", off: "minus", locked: "lock", na: "info" };
function statusLine(state, text) {
  return h("p.int-status", { dataset: { state } }, icon(STATE_ICON[state] || "info"), h("span.sr-only", {}, "Status: "), text);
}
// brand-neutral glyph in a tile (generic server for Discord, video comments for YouTube: never third-party logos)
function intHead(src, _letter, title, id, status) {
  return h("div.int-head", {}, h("h2", { id }, iconTile(SOURCE_ICONS[src] || "link", { size: "sm" }), title), status);
}

function gate(name) { return planLock(`${name} is on Creator and Pro.`); } // the shared upgrade prompt
function postPicker(id) {
  return h("div.field", {}, h("label", { for: id }, "Tag them with a post ", h("span.hint", {}, "optional")),
    h("select", { id }, h("option", { value: "" }, "General (no post)"), ...D.posts.map((p) => h("option", { value: p.id }, p.title))));
}
function summary(r) {
  if (!r) return null;
  const bits = [["imported", r.imported], ["skipped", r.skipped], ["flagged", r.flagged]];
  if (r.duplicates) bits.push(["already imported", r.duplicates]);
  return h("div", {},
    h("ul.int-sum", { "aria-label": "Import result" }, bits.map(([k, v]) => h("li", {}, h("b", {}, String(v ?? 0)), k))),
    r.note ? h("p.small.muted", { style: { margin: "8px 0 0" } }, r.note) : null,
    r.imported ? h("p.small", { style: { margin: "8px 0 0" } }, h("a.more-link", { href: "?status=pending#comments", onclick: (e) => { e.preventDefault(); goQueue({ status: "pending" }); } }, "Review them in the comment queue", icon("arrow-right"))) : null);
}
function goQueue(patch) {
  Object.assign(D.f, { source: "", post: "", unused: false, q: "", ...patch });
  writeFilters(); syncFilterControls(); fillPostFilter();
  location.hash = "comments";
}
function skipNote(r) {
  const why = r.skip_reasons || {}, out = [];
  if (why.too_long) out.push(`${why.too_long} longer than 180 characters`);
  if (why.empty) out.push(`${why.empty} empty`);
  if (why.queue_full) out.push(`${why.queue_full} didn't fit (your pending queue is full: review some first)`);
  if (why.blocked_author) out.push(`${why.blocked_author} from blocked people`);
  if (why.over_line_cap) out.push(`${why.over_line_cap} past the 500-line limit`);
  return out.length ? `Skipped: ${out.join(", ")}.` : "";
}
function fieldError(input, msg) {
  const id = `${input.id}-err`;
  let el = document.getElementById(id);
  if (!el) {
    el = h("p.field-err", { id, hidden: true });
    input.insertAdjacentElement("afterend", el);
    input.setAttribute("aria-describedby", [input.getAttribute("aria-describedby"), id].filter(Boolean).join(" "));
  }
  el.hidden = !msg; el.textContent = msg || ""; // the "!" badge is the style's own (app.css .field-err)
  if (msg) input.setAttribute("aria-invalid", "true"); else input.removeAttribute("aria-invalid");
  return !msg;
}

// ---- Discord
function discordCard(st) {
  const d = st.discord || {}, allowed = st.allowed?.discord;
  const configured = d.configured !== false && INT.info?.configured !== false;
  const status = !allowed ? statusLine("locked", "Locked") : !configured ? statusLine("na", "Not available yet")
    : d.linked ? statusLine("on", "Connected") : statusLine("off", INT.code ? "Waiting for you" : "Not connected");
  const card = h("article.card.int-card", { "aria-labelledby": "int-discord" }, intHead("discord", "D", "Discord", "int-discord", status),
    h("p", {}, ...sourceLine("discord"), " ",
      h("button.info-tip", { type: "button", "aria-label": "What viewers are told", "data-tip": "They're told it may appear in your videos with their display name and a ✅ badge." }, icon("info"))));
  if (!allowed) { card.append(gate("Discord")); return card; }
  if (!configured) { card.append(h("div.notice", {}, "Discord isn't set up on this server yet: the site owner needs to add the Discord app keys.")); return card; }
  if (d.linked) {
    clearInterval(INT.codeTimer); clearInterval(INT.pollTimer); INT.code = null;
    const label = h("input", { type: "text", id: "dc-label", maxLength: 40, value: d.label || "", placeholder: "e.g. Slop Squad" });
    const restrict = h("input", { type: "checkbox", id: "dc-restrict", checked: !!d.restrict_channel, disabled: !d.channel_name,
      onchange: async (e) => {
        try { const r = await api.discordSettings({ restrict_channel: e.target.checked }); INT.status.discord = { ...INT.status.discord, ...r.discord }; const m = e.target.checked ? `/slop now only works in #${d.channel_name}.` : "/slop now works in every channel."; toast(m); live(m); }
        catch (err) { e.target.checked = !e.target.checked; toastError(err); }
      } });
    card.append(
      h("dl.int-linked", {},
        h("dt", {}, "Linked server"), h("dd", {}, h("b", {}, d.label || "Discord server"), " ", h("span.small.muted", {}, `(ID ${d.guild_id_hint || "…"})`)),
        h("dt", {}, "Linked"), h("dd", {}, timeEl(d.linked_at), d.channel_name ? ` from #${d.channel_name}` : "")),
      h("label.check", {}, restrict, d.channel_name ? `Only accept /slop in #${d.channel_name}` : "Only accept /slop in one channel"),
      h("p.small", {}, "To pick another channel, run ", h("code", {}, "/slop-channel where:Only this channel"), " in it (needs Manage Server)."),
      h("form.field", { onsubmit: async (e) => {
        e.preventDefault();
        await busy(e.currentTarget.querySelector("button"), "Saving…", async () => {
          try { const r = await api.discordSettings({ label: label.value }); INT.status.discord = { ...INT.status.discord, ...r.discord }; renderIntegrations(); toast("Saved."); live("Server name saved."); } catch (err) { toastError(err); }
        });
      } }, h("label", { for: "dc-label" }, "Name in Community ", h("span.hint", {}, "only you see this")),
      h("div.copy-row", {}, label, h("button.btn", { type: "submit" }, "Save name"))),
      h("div.row", {}, h("button.btn.sm.danger", { type: "button", id: "dc-unlink", onclick: async () => {
        const ok = await confirmDialog({ title: "Unlink this Discord server?", body: "/slop there will stop sending you comments. Comments already in your queue stay. You can link it again later with a new code.", confirm: "Unlink server" });
        if (!ok) return;
        try { await api.discordUnlink(); toast("Discord unlinked."); live("Discord unlinked."); await loadIntegrations(); $("#dc-gen")?.focus(); } catch (e) { toastError(e); }
      } }, "Unlink server")),
      commandList());
    return card;
  }
  const codeBox = h("div.int-code-box", { id: "dc-code" });
  const invite = INT.info?.invite_url;
  const step = INT.code ? 3 : 1;
  const li = (n, ...kids) => h("li", { "aria-current": n === step ? "step" : null, class: n === 2 && INT.code ? "done" : null },
    ...kids, n === 2 && INT.code ? h("span.sr-only", {}, " (done)") : null);
  card.append(h("ol.int-steps", { "aria-label": "Link your Discord server in 3 steps" },
    li(1, h("b", {}, "Add the app to your server."), " You need Manage Server there. It only adds slash commands: no bot user, no permissions.",
      h("div.row", {}, invite ? h("a.btn.sm.primary", { href: invite, target: "_blank", rel: "noopener noreferrer",
        onclick: (e) => { if (DEMO) { e.preventDefault(); toast("Demo mode: this opens Discord's “Add app” screen."); } } }, "Add to Discord ", icon("external"), h("span.sr-only", {}, "(opens in a new tab)"))
        : h("span.small.muted", {}, "Invite link unavailable."))),
    li(2, h("b", {}, "Get a one-time link code."), " It works once, for 10 minutes.",
      h("div.row", {}, h("button.btn.sm", { type: "button", id: "dc-gen", onclick: (e) => linkCode(e.currentTarget) }, INT.code ? "Get a new code" : "Generate code")),
      codeBox),
    li(3, h("b", {}, "Paste the command in any channel of your server."), " This page notices the link by itself.",
      INT.code ? h("div.small.int-wait", {}, slopTyping("Waiting for the command in Discord…")) : null)),
  commandList());
  if (INT.code) showCode(codeBox);
  return card;
}
function commandList() {
  const cmds = INT.info?.commands || [];
  if (!cmds.length) return null;
  return h("details", {}, h("summary", {}, "Commands in your server"),
    h("ul.int-cmds", {}, cmds.map((c) => h("li", {}, h("code", {}, `/${c.name}`), " ", c.description, c.managers_only ? " (server managers)" : ""))));
}
async function linkCode(btn) {
  await busy(btn, "Generating…", async () => {
    try {
      INT.code = await api.discordLinkCode();
      clearInterval(INT.pollTimer);
      INT.pollTimer = setInterval(pollLinked, 4000);
      renderIntegrations();
      $("#dc-cmd")?.focus();
      live(`Link code ready: ${INT.code.code}. Copy the command and paste it in your Discord server. It expires in 10 minutes.`);
    } catch (e) { toastError(e); }
  });
}
function showCode(box) {
  if (!box || !INT.code) return;
  const input = h("input", { type: "text", id: "dc-cmd", readOnly: true, value: INT.code.command, "aria-label": "Link command for Discord", onfocus: (e) => e.target.select() });
  const left = h("p.small.muted", { "aria-live": "off" });
  const exp = new Date(INT.code.expires_at * 1000);
  box.replaceChildren(h("div.copy-row", {}, input, copyButton(() => INT.code.command, { label: "Copy command", what: "link command", input })),
    left, h("p.sr-only", {}, `Expires at ${exp.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}.`));
  const tick = () => {
    const s = Math.max(0, INT.code.expires_at - Math.floor(Date.now() / 1000));
    left.textContent = s ? `Code ${INT.code.code} · expires in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : "This code expired. Generate a new one.";
    if (!s) { clearInterval(INT.codeTimer); clearInterval(INT.pollTimer); live("The link code expired. Generate a new one."); }
  };
  clearInterval(INT.codeTimer); tick(); INT.codeTimer = setInterval(tick, 1000);
}
async function pollLinked() {
  if ($("#sec-integrations").hidden || !INT.code) { clearInterval(INT.pollTimer); return; }
  try {
    const st = await api.integrations();
    if (st.discord?.linked) { INT.status = st; INT.code = null; clearInterval(INT.pollTimer); renderIntegrations(); toast("Discord linked ✅"); live("Discord linked. Comments sent with /slop now land in your queue."); }
  } catch { /* keep polling until the code expires */ }
}

// ---- YouTube
function youtubeCard(st) {
  const y = st.youtube || {}, allowed = st.allowed?.youtube;
  const status = !allowed ? statusLine("locked", "Locked") : !y.configured ? statusLine("na", "Not available yet")
    : y.available === false ? statusLine("off", "Daily limit reached") : statusLine("on", "Ready");
  const card = h("article.card.int-card", { "aria-labelledby": "int-youtube" },
    intHead("youtube", "▶", "YouTube comments", "int-youtube", status),
    h("p", {}, ...sourceLine("youtube"), " ",
      h("button.info-tip", { type: "button", "aria-label": "What is imported", "data-tip": `The top ${y.max_comments || 500}, sorted by relevance; names and text only. They arrive as pending.` }, icon("info"))));
  if (!allowed) { card.append(gate("YouTube import")); return card; }
  if (!y.configured) { card.append(h("div.notice", {}, "YouTube import isn't set up on this server yet: the site owner needs to add a YouTube API key.")); return card; }
  const url = h("input", { type: "url", id: "yt-url", placeholder: "https://youtube.com/watch?v=… or /shorts/…", autocomplete: "off", spellcheck: "false", inputMode: "url", required: true,
    oninput: (e) => { if (e.target.getAttribute("aria-invalid")) fieldError(e.target, ""); } });
  const out = h("div", { id: "yt-out", role: "status" }, summary(INT.results.youtube));
  const form = h("form", { class: "stack", novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const v = url.value.trim();
    if (!v) { fieldError(url, "Paste a YouTube video or Short link."); url.focus(); return; }
    if (!/^(https?:\/\/)?([\w-]+\.)?(youtube\.com|youtu\.be)\//i.test(v) && !/^[\w-]{11}$/.test(v)) { fieldError(url, "That doesn't look like a YouTube link. It should start with https://youtube.com/ or https://youtu.be/."); url.focus(); return; }
    fieldError(url, "");
    await busy($("#yt-go"), "Importing…", async () => {
      try {
        const r = await api.youtubeImport({ url: v, post_id: +$("#yt-post").value || null });
        const note = [r.more_available ? `That video has more comments; this import took the top ${r.fetched}.` : "", skipNote(r),
          r.flagged ? `${r.flagged} didn't pass moderation.` : ""].filter(Boolean).join(" ");
        INT.results.youtube = { ...r, note };
        out.replaceChildren(summary(INT.results.youtube));
        toast(r.imported ? `${plural(r.imported, "YouTube comment")} added to your queue.` : "No new comments to add.");
        refreshCounts();
      } catch (err) { if (err instanceof ApiError && err.status === 422) fieldError(url, err.friendly); else toastError(err); }
    });
  } },
  h("div.field", {}, h("label", { for: "yt-url" }, "Video or Short link"), url),
  postPicker("yt-post"),
  h("div.row", {}, h("button.btn.primary", { type: "submit", id: "yt-go", disabled: y.available === false }, "Import comments"),
    y.available === false ? h("span.small.muted", {}, "Today's YouTube import limit is used up; try again tomorrow.") : null));
  card.append(form, out);
  return card;
}

// ---- Paste / CSV
function pasteCard(st) {
  const max = st.paste?.max_lines || 500;
  const ta = h("textarea", { id: "pa-text", maxLength: 200000, spellcheck: "false", placeholder: "alice: you're gonna miss that jump\nfirst!!\nbob: the boss has a second phase",
    oninput: (e) => { if (e.target.getAttribute("aria-invalid")) fieldError(e.target, ""); } });
  const file = h("input", { type: "file", id: "pa-file", accept: ".csv,.txt,text/csv,text/plain", onchange: async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    if (f.size > 200000) { fieldError(e.target, "That file is too big (200 KB max). Split it up."); e.target.value = ""; return; }
    fieldError(e.target, "");
    ta.value = await f.text();
    if (/\.csv$/i.test(f.name)) $("#pa-format").value = "auto";
    live(`Loaded ${f.name}: ${plural(ta.value.split(/\n/).filter((l) => l.trim()).length, "line")}. Check it, then import.`);
  } });
  const out = h("div", { role: "status" }, summary(INT.results.paste));
  const allowed = st.allowed?.paste !== false;
  const card = h("article.card.int-card", { "aria-labelledby": "int-paste" },
    intHead("paste", "P", "Paste or CSV", "int-paste", allowed ? statusLine("on", "Ready") : statusLine("locked", "Locked")),
    h("p", {}, ...sourceLine("paste"), " As ", h("code", {}, "name: message"), ", or a CSV with ", h("code", {}, "name,message"), ` columns. Up to ${max} lines. `,
      h("button.info-tip", { type: "button", "aria-label": "Format details", "data-tip": "A line with no name is posted as “viewer”. Everything is moderated and lands as pending." }, icon("info"))));
  if (!allowed) { card.append(gate("Paste import")); return card; }
  card.append(h("form", { class: "stack", novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    if (!ta.value.trim()) { fieldError(ta, "Paste some comments, or load a file below."); ta.focus(); return; }
    await busy($("#pa-go"), "Importing…", async () => {
      try {
        const r = await api.pasteImport({ text: ta.value, format: $("#pa-format").value, post_id: +$("#pa-post").value || null });
        INT.results.paste = { ...r, note: [r.truncated ? `Only the first ${max} lines were read.` : "", skipNote(r)].filter(Boolean).join(" ") };
        out.replaceChildren(summary(INT.results.paste));
        if (r.imported) ta.value = "";
        toast(`${plural(r.imported, "comment")} added to your queue.`);
        refreshCounts();
      } catch (err) { toastError(err); }
    });
  } },
  h("div.field", {}, h("label", { for: "pa-text" }, "Comments"), ta),
  h("div.grid2", {},
    h("div.field", {}, h("label", { for: "pa-file" }, "…or load a .csv / .txt file"), file),
    h("div.field", {}, h("label", { for: "pa-format" }, "Format"), h("select", { id: "pa-format" },
      h("option", { value: "auto" }, "Detect"), h("option", { value: "lines" }, "One per line"), h("option", { value: "csv" }, "CSV")))),
  postPicker("pa-post"),
  h("div.row", {}, h("button.btn.primary", { type: "submit", id: "pa-go" }, "Import"))),
  out);
  return card;
}

// ---- Webhook
function curlExample(url) {
  return `curl -X POST '${url}' \\\n  -H 'Content-Type: application/json' \\\n  -d '{"name": "viewer123", "text": "you will fall off the bridge"}'`;
}
const maskUrl = (u) => u.replace(/([^/]{0,7})([^/]*)([^/]{4})$/, (_, a, mid, z) => `${a}${"•".repeat(Math.min(16, Math.max(6, mid.length)))}${z}`);
function webhookCard(st) {
  const w = st.webhook || {}, allowed = st.allowed?.webhook;
  const status = !allowed ? statusLine("locked", "Locked") : w.active ? statusLine("on", "Active") : statusLine("off", "Off");
  const card = h("article.card.int-card", { "aria-labelledby": "int-webhook" },
    intHead("webhook", "W", "Webhook", "int-webhook", status),
    h("p", {}, ...sourceLine("webhook"), " They POST ", h("code", {}, '{"name", "text"}'), " to your secret URL. ",
      h("button.info-tip", { type: "button", "aria-label": "Webhook details", "data-tip": "Send one comment or a list of up to 50. They're moderated and land as pending; your drop box has to be open." }, icon("info"))));
  if (!allowed) { card.append(gate("The webhook")); return card; }
  const create = async (btn, rotate) => {
    if (rotate) {
      const ok = await confirmDialog({ title: "Make a new webhook URL?", body: "The current URL stops working immediately. Update your Zapier / Make / n8n steps with the new one.", confirm: "Make new URL" });
      if (!ok) return;
    }
    await busy(btn, "Working…", async () => {
      try {
        const r = await api.webhookCreate();
        INT.webhookSecret = r.url; INT.reveal = false;
        INT.status.webhook = { active: true, hint: r.hint, created_at: r.created_at, last_used_at: r.last_used_at };
        renderIntegrations();
        $("#wh-secret-h")?.focus();
      } catch (e) { toastError(e); }
    });
  };
  if (INT.webhookSecret) {
    const secret = INT.webhookSecret;
    const input = h("input", { type: "text", id: "wh-url", readOnly: true, value: INT.reveal ? secret : maskUrl(secret), "aria-label": INT.reveal ? "Webhook URL" : "Webhook URL (hidden)",
      onfocus: (e) => e.target.select(), spellcheck: "false", autocomplete: "off" });
    const reveal = h("button.btn", { type: "button", "aria-pressed": String(INT.reveal), "aria-controls": "wh-url", onclick: () => {
      INT.reveal = !INT.reveal;
      input.value = INT.reveal ? secret : maskUrl(secret);
      input.setAttribute("aria-label", INT.reveal ? "Webhook URL" : "Webhook URL (hidden)");
      reveal.setAttribute("aria-pressed", String(INT.reveal)); reveal.textContent = INT.reveal ? "Hide" : "Show";
      live(INT.reveal ? "Webhook URL shown." : "Webhook URL hidden.");
    } }, INT.reveal ? "Hide" : "Show");
    card.append(h("div.secret-box", { role: "region", "aria-labelledby": "wh-secret-h" },
      h("h3", { id: "wh-secret-h", tabindex: "-1" }, icon("warning"), "Copy your webhook URL now"),
      h("p", {}, "It's shown only this once. It works like a password: anyone who has it can post comments into your queue, so keep it private. Lost it? Make a new one."),
      h("div.copy-row", {}, input, reveal, copyButton(() => secret, { label: "Copy URL", what: "webhook URL", input, cls: "btn primary" })),
      h("button.btn.sm.ghost", { type: "button", onclick: () => { INT.webhookSecret = null; INT.reveal = false; renderIntegrations(); $("#int-webhook")?.setAttribute("tabindex", "-1"); $("#int-webhook")?.focus(); live("Webhook URL hidden for good."); } }, "I've saved it, hide it")));
  }
  if (w.active) {
    card.append(h("dl.int-linked", {},
      h("dt", {}, "URL"), h("dd", {}, h("span.mono", {}, `…${w.hint}`), h("span.small.muted", {}, " (the rest is secret)")),
      h("dt", {}, "Created"), h("dd", {}, timeEl(w.created_at)),
      h("dt", {}, "Last used"), h("dd", {}, w.last_used_at ? timeEl(w.last_used_at) : "not used yet")),
    h("div.row", {},
      h("button.btn.sm", { type: "button", id: "wh-rotate", onclick: (e) => create(e.currentTarget, true) }, "Make a new URL"),
      h("button.btn.sm.danger", { type: "button", id: "wh-off", onclick: async () => {
        const ok = await confirmDialog({ title: "Turn the webhook off?", body: "The URL stops working immediately and your automations will get errors. You can make a new URL any time.", confirm: "Turn off" });
        if (!ok) return;
        try { await api.webhookRevoke(); INT.webhookSecret = null; INT.status.webhook = { active: false }; renderIntegrations(); toast("Webhook turned off."); live("Webhook turned off."); $("#wh-create")?.focus(); } catch (e) { toastError(e); }
      } }, "Turn off")));
  } else {
    card.append(h("div.row", {}, h("button.btn.primary", { type: "button", id: "wh-create", onclick: (e) => create(e.currentTarget, false) }, "Create webhook URL")));
  }
  const example = INT.webhookSecret && INT.reveal ? INT.webhookSecret : w.active ? `<your webhook URL ending in …${w.hint}>` : "<your webhook URL>";
  card.append(h("details", {}, h("summary", {}, "Example request"),
    h("pre.int-curl", { tabindex: "0", "aria-label": "Example curl request" }, curlExample(example)),
    h("p.small.muted", { style: { margin: "8px 0 0" } }, "Optional per comment: ", h("code", {}, "post_id"), " (one of your posts) and ",
      h("code", {}, "id"), " (your own id, so a retried step isn't imported twice). Zapier: Webhooks by Zapier → POST, payload type JSON. Make: HTTP → Make a request. n8n: HTTP Request node.")));
  return card;
}

// ================================================================ forms: dirty tracking, inline errors, save state
function trackDirty(key, form, snapshot) {
  const base = { v: snapshot() };
  const update = () => {
    const dirty = snapshot() !== base.v;
    dirty ? D.dirty.add(key) : D.dirty.delete(key);
    $$(`[data-dirty-for="${key}"]`).forEach((el) => { el.hidden = !dirty; });
    form.classList.toggle("is-dirty", dirty);
    trackDirty.onChange?.[key]?.(dirty);
  };
  form.addEventListener("input", update); form.addEventListener("change", update);
  return { reset: () => { base.v = snapshot(); update(); }, update };
}
trackDirty.onChange = {};

function saveState(el, kind, text) {
  el.className = `save-state small ${kind}`;
  el.textContent = text;
}

// ================================================================ POSTS
let editing = null, postDirty;
const postSnap = () => JSON.stringify([$("#post-title").value, $("#post-body").value, $("#post-open").checked, editing]);
function wirePosts() {
  const body = $("#post-body");
  const count = () => { $("#post-count").textContent = `${body.value.length} of 1000 characters`; };
  body.addEventListener("input", count);
  $("#post-title").addEventListener("input", (e) => { if (e.target.value.trim()) fieldError(e.target, ""); });
  postDirty = trackDirty("post", $("#post-form"), postSnap);
  $("#post-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const title = $("#post-title");
    if (!title.value.trim()) { fieldError(title, "Give the post a title."); title.focus(); return; }
    const p = { title: title.value.trim(), body: body.value.trim(), open: $("#post-open").checked };
    const btn = $("#post-save"), was = editing;
    saveState($("#post-state"), "busy", was ? "Saving…" : "Publishing…");
    btn.disabled = true;
    try {
      if (was) await api.updatePost(was, p); else await api.createPost(p);
      resetPostForm();
      saveState($("#post-state"), "ok", was ? "✓ Changes saved." : "✓ Post published.");
      await loadPosts();
    } catch (err) {
      saveState($("#post-state"), "bad", `Not saved: ${err instanceof ApiError ? err.friendly : err?.message || err}`);
    } finally { btn.disabled = false; }
  });
  $("#post-cancel").addEventListener("click", async () => {
    if (D.dirty.has("post") && !(await confirmDialog({ title: "Discard your changes?", body: "Your edits to this post will be lost.", confirm: "Discard", cancel: "Keep editing" }))) return;
    const id = editing;
    resetPostForm(); saveState($("#post-state"), "", "");
    $(`[data-post="${id}"] .post-edit`)?.focus();
  });
}
function resetPostForm() {
  editing = null; $("#post-form").reset(); $("#post-open").checked = true;
  fieldError($("#post-title"), "");
  $("#post-form-title").textContent = "New post"; $("#post-save").textContent = "Publish post"; $("#post-cancel").hidden = true; $("#post-count").textContent = "0 of 1000 characters";
  postDirty.reset();
}
async function loadPosts() {
  const host = $("#post-list");
  if (!D.postsLoaded) host.replaceChildren(slopTyping("Loading posts…", { block: true }));
  try {
    const { posts } = await api.posts();
    D.posts = posts; D.postsLoaded = true; fillPostFilter();
    if (!posts.length) { host.replaceChildren(emptyState({ face: "nothing-yet", title: "No posts yet", body: "Write one above: it shows on your drop page and collects predictions for your next video." })); return; }
    host.replaceChildren(h("ul.post-list", {}, posts.map((p) => h("li.post", { dataset: { post: p.id } },
      h("div.row.post-top", {}, h("span.post-ico", { "aria-hidden": "true" }, icon("zap")), h("h3", {}, p.title),
        p.open ? h("span.badge.ok", {}, icon("unlock"), "open") : h("span.badge", {}, icon("lock"), "closed")),
      p.body ? h("p.body", {}, p.body) : null,
      h("p.row.small.muted", {}, h("span", {}, "Posted ", timeEl(p.created_at)),
        p.comment_counts ? h("a.post-counts", { href: `?post=${p.id}#comments`, onclick: (e) => { e.preventDefault(); goQueue({ post: String(p.id), status: "pending" }); } },
          h("span.pc.pc-pending", {}, icon("clock"), `${p.comment_counts.pending} pending`), h("span.pc.pc-ok", {}, icon("check-circle"), `${p.comment_counts.approved} approved`),
          h("span.sr-only", {}, ` comments on “${p.title}”`)) : null),
      h("div.row.tight", {},
        h("button.btn.sm.post-edit", { type: "button", "aria-label": `Edit “${p.title}”`, onclick: () => editPost(p) }, icon("edit"), "Edit"),
        h("button.btn.sm", { type: "button", "aria-label": `${p.open ? "Close comments on" : "Reopen comments on"} “${p.title}”`, onclick: async (e) => {
          await busy(e.currentTarget, "Saving…", async () => {
            try { await api.updatePost(p.id, { title: p.title, body: p.body, open: !p.open }); live(p.open ? "Comments closed." : "Comments reopened."); await loadPosts(); $(`[data-post="${p.id}"] .post-edit`)?.focus(); } catch (err) { toastError(err); }
          });
        } }, icon(p.open ? "lock" : "unlock"), p.open ? "Close comments" : "Reopen"),
        h("button.btn.sm.danger", { type: "button", "aria-label": `Delete “${p.title}”`, onclick: async () => {
          const ok = await confirmDialog({ title: `Delete “${p.title}”?`, body: "The post disappears from your drop page. Comments on it stay in your queue.", confirm: "Delete post" });
          if (!ok) return;
          try { await api.deletePost(p.id); toast("Post deleted."); live("Post deleted."); await loadPosts(); $("#post-title").focus(); } catch (err) { toastError(err); }
        } }, icon("trash"), "Delete"))))));
  } catch (e) {
    if (isMissing(e)) host.replaceChildren(notHereYet("Posts aren't available on this server yet."));
    else host.replaceChildren(errorBox("Couldn't load your posts.", e, h("button.btn.sm", { type: "button", onclick: loadPosts }, icon("refresh"), "Try again")));
  }
}
async function editPost(p) {
  if (D.dirty.has("post") && !(await confirmDialog({ title: "Discard your changes?", body: "You have unsaved text in the post form.", confirm: "Discard", cancel: "Keep editing" }))) return;
  editing = p.id;
  $("#post-title").value = p.title; $("#post-body").value = p.body || ""; $("#post-open").checked = !!p.open;
  $("#post-count").textContent = `${(p.body || "").length} of 1000 characters`;
  $("#post-form-title").textContent = "Edit post"; $("#post-save").textContent = "Save changes"; $("#post-cancel").hidden = false;
  saveState($("#post-state"), "", "");
  postDirty.reset();
  $("#post-form").scrollIntoView({ block: "start", behavior: "smooth" });
  $("#post-title").focus();
}

// ================================================================ PROFILE
let pfDirty;
const pfSnap = () => JSON.stringify(["pf-handle", "pf-name", "pf-bio", "pf-avatar", "pf-color"].map((id) => $(`#${id}`).value).concat([$("#pf-open").checked, $("#pf-show").checked]));
function validateHandle() {
  const el = $("#pf-handle"), v = el.value;
  if (!v) return fieldError(el, "Pick a handle.");
  if (v.length < 3) return fieldError(el, "At least 3 characters.");
  if (!/^[a-z0-9_-]+$/.test(v)) return fieldError(el, "Only lowercase letters, numbers, - and _.");
  return fieldError(el, "");
}
function validateAvatar() {
  const el = $("#pf-avatar"), v = el.value.trim();
  if (v && !/^https:\/\/[^\s]+\.[^\s]+/.test(v)) return fieldError(el, "Use a full https:// image link, or leave it empty.");
  return fieldError(el, "");
}
function wireProfile() {
  const bioCount = () => { $("#pf-bio-count").textContent = `${$("#pf-bio").value.length} of 300 characters`; };
  $("#pf-bio").addEventListener("input", bioCount);
  $("#pf-handle").addEventListener("input", (e) => {
    const v = e.target.value, clean = v.toLowerCase().replace(/[^a-z0-9_-]/g, "");
    if (v !== clean) { e.target.value = clean; live("Handles use lowercase letters, numbers, - and _ only."); }
    $("#pf-handle-echo").textContent = clean || "handle";
    if (e.target.getAttribute("aria-invalid")) validateHandle();
  });
  $("#pf-handle").addEventListener("blur", validateHandle);
  $("#pf-avatar").addEventListener("blur", validateAvatar);
  $("#pf-avatar").addEventListener("input", (e) => { if (e.target.getAttribute("aria-invalid")) validateAvatar(); });
  $("#pf-copy").replaceWith(copyButton(() => $("#pf-link").value, { label: "Copy link", what: "drop page link", input: $("#pf-link") }));
  pfDirty = trackDirty("profile", $("#pf-form"), pfSnap);
  trackDirty.onChange.profile = (dirty) => { $("#pf-reset").hidden = !dirty; if (dirty) saveState($("#pf-state"), "warn", "Unsaved changes"); else if ($("#pf-state").classList.contains("warn")) saveState($("#pf-state"), "", ""); };
  $("#pf-reset").addEventListener("click", () => { fillProfile(D.profile, D.suggested); saveState($("#pf-state"), "", "Changes discarded."); $("#pf-handle").focus(); });
  $("#pf-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const okH = validateHandle(), okA = validateAvatar();
    if (!okH || !okA) { (!okH ? $("#pf-handle") : $("#pf-avatar")).focus(); saveState($("#pf-state"), "bad", "Fix the highlighted field."); return; }
    const avatar = $("#pf-avatar").value.trim();
    const body = { handle: $("#pf-handle").value.trim(), display_name: $("#pf-name").value.trim(), bio: $("#pf-bio").value.trim(),
      avatar_url: avatar || null, avatar_color: $("#pf-color").value, dropbox_open: $("#pf-open").checked, show_comments: $("#pf-show").checked };
    const btn = $("#pf-save");
    btn.disabled = true; saveState($("#pf-state"), "busy", "Saving…");
    try {
      const r = await api.saveProfile(body);
      fillProfile(r.profile);
      saveState($("#pf-state"), "ok", `✓ Saved at ${new Date().toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`);
    } catch (err) {
      const msg = err instanceof ApiError ? err.friendly : String(err?.message || err);
      if (err instanceof ApiError && (err.status === 409 || /handle/i.test(msg))) { fieldError($("#pf-handle"), msg); $("#pf-handle").focus(); }
      else if (err instanceof ApiError && /avatar/i.test(msg)) { fieldError($("#pf-avatar"), msg); $("#pf-avatar").focus(); }
      saveState($("#pf-state"), "bad", `Not saved: ${msg}`);
    } finally { btn.disabled = false; }
  });
}
async function loadProfile() {
  const art = $("#pf-art");
  if (art && !art.childElementCount) art.append(illustration("real-viewers", { decorative: true }));
  if (D.dirty.has("profile")) return; // keep unsaved edits when coming back to this section
  try {
    const r = await api.profile();
    D.suggested = r.suggested_handle;
    fillProfile(r.profile, r.suggested_handle);
  } catch (e) {
    if (isMissing(e)) $("#pf-form").replaceChildren(notHereYet("The drop page isn't available on this server yet."));
    else saveState($("#pf-state"), "bad", `Couldn't load your drop page: ${e instanceof ApiError ? e.friendly : e?.message || e}`);
  }
}
function fillProfile(p, suggested) {
  D.profile = p;
  $("#pf-handle").value = p?.handle || suggested || "";
  $("#pf-handle-echo").textContent = $("#pf-handle").value || "handle";
  $("#pf-name").value = p?.display_name || ""; $("#pf-bio").value = p?.bio || "";
  $("#pf-bio-count").textContent = `${(p?.bio || "").length} of 300 characters`;
  $("#pf-avatar").value = p?.avatar_url || ""; $("#pf-color").value = p?.avatar_color || "#5bfd28";
  $("#pf-open").checked = p ? !!p.dropbox_open : true; $("#pf-show").checked = !!p?.show_comments;
  fieldError($("#pf-handle"), ""); fieldError($("#pf-avatar"), "");
  $("#pf-save").textContent = p ? "Save changes" : "Claim handle & create page";
  const url = p ? new URL(p.page_url || `/c/${p.handle}`, location.origin).href : "";
  $("#pf-link-card").hidden = !p; $("#pf-view").hidden = !p;
  if (p) { $("#pf-link").value = url; $("#pf-view").href = DEMO ? `c/index.html?h=${encodeURIComponent(p.handle)}` : url; }
  pfDirty?.reset();
}

// ================================================================ sortable, responsive tables
// cols: [{key, label, sort?: row => value, cell: row => node|string, cls?, num?}]
function dataTable({ id, caption, cols, rows, sort, empty }) {
  const state = { key: sort?.key, dir: sort?.dir || "desc" };
  const wrap = h("div.table-wrap.rtable-wrap");
  const capId = `${id}-cap`;
  function render(announce) {
    const col = cols.find((c) => c.key === state.key);
    const sorted = col?.sort ? rows.slice().sort((a, b) => {
      const x = col.sort(a), y = col.sort(b);
      const r = typeof x === "string" ? x.localeCompare(y, undefined, { sensitivity: "base", numeric: true }) : (x ?? -Infinity) - (y ?? -Infinity);
      return state.dir === "asc" ? r : -r;
    }) : rows;
    const sortText = col?.sort ? `, sorted by ${col.label.toLowerCase()} ${state.dir === "asc" ? "ascending" : "descending"}` : "";
    const table = h("table.table.rtable", { id, role: "table" },
      h("caption.sr-only", { id: capId }, `${caption}${sortText}`),
      h("thead", { role: "rowgroup" }, h("tr", { role: "row" }, cols.map((c) => {
        const on = c.key === state.key;
        const th = h("th", { scope: "col", role: "columnheader", class: [c.num ? "num" : "", c.sort ? "sortable" : "", c.label ? "" : "no-label"].filter(Boolean).join(" ") || null,
          "aria-sort": on && c.sort ? (state.dir === "asc" ? "ascending" : "descending") : null });
        if (!c.sort) { th.append(c.label ? c.label : h("span.sr-only", {}, "Actions")); return th; }
        th.append(h("button.th-sort", { type: "button", onclick: () => {
          state.dir = on ? (state.dir === "asc" ? "desc" : "asc") : (c.defaultDir || "asc");
          state.key = c.key; render(true);
          wrap.querySelector(`th[data-k="${c.key}"] button`)?.focus();
        } }, c.label, h("span.sort-ico", { "aria-hidden": "true" }, on ? (state.dir === "asc" ? "▲" : "▼") : "↕")));
        th.dataset.k = c.key;
        return th;
      }))),
      h("tbody", { role: "rowgroup" }, sorted.length ? sorted.map((r) => h("tr", { role: "row" }, cols.map((c) => h("td", { role: "cell", class: [c.cls, c.num ? "num" : ""].filter(Boolean).join(" ") || null, dataset: { label: c.label || "" } }, c.cell(r)))))
        : h("tr", { role: "row" }, h("td.rt-empty", { role: "cell", colSpan: cols.length }, empty))));
    wrap.replaceChildren(table);
    fitWrap();
    if (announce) live(`Sorted by ${col.label}, ${state.dir === "asc" ? "ascending" : "descending"}.`);
  }
  // only a scrolling wrapper needs to be a focusable region (keyboard scrolling)
  function fitWrap() {
    requestAnimationFrame(() => {
      if (!wrap.isConnected) { window.removeEventListener("resize", fitWrap); return; }
      const scrolls = wrap.scrollWidth > wrap.clientWidth + 1;
      if (scrolls) { wrap.tabIndex = 0; wrap.setAttribute("role", "region"); wrap.setAttribute("aria-label", `${caption} (scrolls sideways)`); }
      else { wrap.removeAttribute("tabindex"); wrap.removeAttribute("role"); wrap.removeAttribute("aria-label"); }
    });
  }
  window.addEventListener("resize", fitWrap);
  render(false);
  return wrap;
}

// ================================================================ JOBS
const STATE_BADGE = { done: "ok", failed: "bad", expired: "", purged: "", generating: "warn", analyzing: "warn", queued: "warn", awaiting_upload: "" };
const JOB_ICON = { done: "check", failed: "warning", generating: "sparkle", analyzing: "eye", queued: "clock", expired: "clock", purged: "trash", awaiting_upload: "upload" };
async function loadJobs() {
  const host = $("#jobs-host");
  host.replaceChildren(slopTyping("Loading your videos…", { block: true }));
  try {
    const { jobs } = await api.listJobs(100);
    if (!jobs.length) { host.replaceChildren(emptyState({ face: "pick-video", title: "No videos yet", body: "Pick a video in Make and the AI crowd reacts to it.", action: h("a.btn.sm.primary", { href: "/app.html" }, icon("sparkle"), "Make your first chat") })); return; }
    const doneOf = (j) => j.generations.filter((g) => g.status === "done");
    host.replaceChildren(dataTable({
      id: "jobs-table", caption: "Your videos", sort: { key: "created", dir: "desc" }, empty: "No videos.",
      rows: jobs,
      cols: [
        { key: "title", label: "Video", sort: (j) => (j.title || j.id), cell: (j) => h("div.job-t", {}, h("span.job-ico", { "aria-hidden": "true" }, icon("film")), h("div", {}, h("b", {}, j.title || j.id), j.context ? h("div.tiny.muted", {}, j.context) : null)) },
        { key: "len", label: "Length", num: true, cls: "mono", sort: (j) => j.measured_s || j.declared_s || 0, cell: (j) => fmtTime(j.measured_s || j.declared_s) },
        { key: "state", label: "Status", sort: (j) => j.state, cell: (j) => [
          h(`span.badge.${STATE_BADGE[j.state] || ""}`, { title: j.error || j.stage || "" }, JOB_ICON[j.state] ? icon(JOB_ICON[j.state]) : null, j.state.replace("_", " ")),
          j.error ? h("div.tiny.muted", {}, j.error) : null,
          /paused/i.test(j.stage || "") && (j.status === "queued" || j.state === "generating") ? h("div.tiny.muted", {}, "waiting in line (high demand), starts by itself") : null,
          j.waiting?.message ? h("div.tiny.muted", {}, j.waiting.message) : null, // an OpenAI outage being waited out
          j.expires_at && j.status === "ready" ? h("div.tiny.muted", {}, "kept until ", timeEl(j.expires_at, { dateOnly: true })) : null] },
        { key: "chats", label: "Chats", num: true, sort: (j) => doneOf(j).length, cell: (j) => { const d = doneOf(j); return [String(d.length), d.length ? h("div.tiny.muted", {}, [...new Set(d.map((g) => g.style))].join(", ")) : null]; } },
        { key: "min", label: "Minutes", num: true, cls: "mono", sort: (j) => j.minutes_charged || 0, cell: (j) => fmtMin(j.minutes_charged || 0) },
        { key: "created", label: "Created", defaultDir: "desc", sort: (j) => j.created_at, cell: (j) => timeEl(j.created_at) },
        { key: "acts", label: "", cell: (j) => {
          const canOpen = ["ready", "queued", "analyzing"].includes(j.status);
          const canDel = !["queued", "analyzing", "purged"].includes(j.status) && j.state !== "generating";
          return h("div.row.tight", {},
            canOpen ? h("a.btn.sm.accent", { href: `app.html?job=${encodeURIComponent(j.id)}`, "aria-label": `Open ${j.title || j.id}` }, icon("external"), "Open") : null,
            canDel ? h("button.btn.sm.danger", { type: "button", "aria-label": `Delete ${j.title || j.id}`, onclick: async () => {
              const ok = await confirmDialog({ title: `Delete “${j.title || j.id}”?`, body: "Its analysis and every chat made from it are deleted now. This can't be undone. Your video file is not affected (it never left your device).", confirm: "Delete video" });
              if (!ok) return;
              try { await api.deleteJob(j.id); toast("Deleted."); live("Video deleted."); await loadJobs(); $("#h-jobs").focus(); } catch (e) { toastError(e); }
            } }, icon("trash"), "Delete") : null);
        } },
      ],
    }));
  } catch (e) {
    host.replaceChildren(errorBox("Couldn't load your videos.", e, h("button.btn.sm", { type: "button", onclick: loadJobs }, icon("refresh"), "Try again")));
  }
}
