// Watch-with-chat page (/w/{slug}): the creator's YouTube video (IFrame Player API, youtube-nocookie.com) with the
// AI chat replaying in sync, beside the player (like a YouTube chat replay) or over it. Nothing is rendered or
// uploaded: ChatOverlay.draw(ctx, t) is stateless in t, so every animation frame just draws the current time.
// Everything user-supplied is drawn with fillText / set with textContent (server/API.md, Frontend rules).
import { ChatOverlay } from "./chat-overlay.js";
import { hypeOf } from "./moments.js";
import { announce, prefersReducedMotion } from "./a11y.js";

const DEMO_VIDEO = "M7lc1UVf-VE"; // the IFrame API docs' own sample video: public and embeddable (layout demo only)
const DEMO_CHAT = "/demo/chat.brainrot.json";
// the layout demo's real ✅ viewers: the drop page demo's own made-up names, so the credits and hype map have something
const DEMO_REAL = [[17.6, "test_viewer_2", "bet you get a shotgun kill in the first minute"], [46, "test_viewer_4", "please go to the amusement park this time"],
  [93, "pasta_fan_99", "bet he misses the first shot 💀"], [151, "yt_regular", "this series is peak, don't stop"]];
const MOBILE = window.matchMedia("(max-width: 900px)");
const HEX = /^#[0-9a-f]{6}$/i;
// the letter on an avatar: dark ink on a light colour (the default slime), white on a dark one (WCAG relative luminance)
const inkOn = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "#031400" : "#fff";
};
const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const $ = (s) => document.querySelector(s);

const qs = new URLSearchParams(location.search);
const slug = (() => {
  const m = location.pathname.match(/^\/w\/([a-z0-9]{10})\/?$/);
  return m ? m[1] : (qs.get("s") || "").match(/^[a-z0-9]{10}$/)?.[0] || "";
})();
const demo = !slug && qs.get("demo") === "1";

// ?t= opens the video and the chat at a moment, in YouTube's own forms: 90, 90s, 1m23s, 1h2m3s. Anything else
// (or past 12 hours) is ignored and the page starts at the beginning.
function parseStart(raw) {
  const s = String(raw ?? "").trim().toLowerCase();
  if (!s || s.length > 16) return 0;
  let sec = 0;
  if (/^\d+s?$/.test(s)) sec = parseInt(s, 10);
  else {
    const m = s.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
    if (!m || !(m[1] || m[2] || m[3])) return 0;
    sec = (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0);
  }
  return Number.isSafeInteger(sec) && sec > 0 && sec <= 12 * 3600 ? sec : 0;
}
const START = parseStart(qs.get("t"));

const S = { data: null, player: null, side: null, over: null, offset: 0, overMode: false, raf: 0,
  // started: playback has begun at least once (until then a ?t= start time holds the clock, see polledTime)
  clock: { base: START, at: 0, last: -1, playing: false, started: false, rate: 1, shown: START }, drawn: { side: NaN, over: NaN }, dirty: true };

// ?debug=1 on a local dev host only: expose the player + the chat clock for checking sync from the console
const DEV_HOST = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) || location.hostname.endsWith(".localhost");
if (DEV_HOST && qs.get("debug") === "1") window.__watch = { player: () => S.player, chatTime: () => S.clock.shown - S.offset, state: S };

main().catch((e) => { console.warn(e); fail("Couldn't load this page. Try again in a moment."); });

async function main() {
  let data;
  if (slug) {
    const res = await fetch(`/api/public/watch/${slug}`, { credentials: "same-origin" });
    if (res.status === 404) return missing();
    if (!res.ok) {
      let d = null;
      try { d = await res.json(); } catch { /* not json */ }
      return fail(typeof d?.detail === "string" ? d.detail : `Couldn't load this page (${res.status}).`);
    }
    data = await res.json();
  } else if (demo) {
    const chat = await (await fetch(DEMO_CHAT)).json();
    chat.messages = [...chat.messages, ...DEMO_REAL.map(([t, user, text]) => ({ t, user, text, kind: "real" }))].sort((a, b) => a.t - b.t);
    chat.crowd = [...(chat.crowd || []), ...DEMO_REAL.map(([, name]) => ({ name, role: "real", avatar: "#c99a1e" }))];
    data = { title: "Layout demo · sample chat (Brain-rot style)", youtube_id: DEMO_VIDEO, offset_s: 0, creator: null,
      layout: qs.get("layout") === "overlay" ? "overlay" : "side", overlay: { label: "AI SLOP LIVECHAT" }, chat, made_with_url: "/" };
    $("#demo-banner").hidden = false;
  } else return missing();

  if (!YT_ID.test(data.youtube_id || "")) return fail("This page's video link is broken.");
  S.data = data;
  S.offset = Number.isFinite(data.offset_s) ? data.offset_s : 0;
  render(data);
  setupOverlays(data);
  setupText(data);
  setupHype(data);
  setupCredits(data);
  await loadPlayer(data.youtube_id);
}

function missing() {
  $("#loading").hidden = true; $("#missing").hidden = false;
  document.title = "Not found · AI Slop Livechat";
}

function fail(msg) {
  $("#loading").hidden = true; $("#missing").hidden = false;
  $("#missing-text").textContent = msg;
}

// ---------------------------------------------------------------- page chrome
function render(d) {
  $("#loading").hidden = true; $("#page").hidden = false;
  const title = (d.title || "").trim();
  $("#title").textContent = title || (d.creator ? `${d.creator.display_name || d.creator.handle}'s video` : "Watch with AI chat");
  $("#crumb").textContent = title || "Watch with AI chat";
  if (!demo) document.title = `${$("#title").textContent} · watch with AI chat`;
  const yt = $("#yt-link");
  yt.href = youtubeUrl(d.youtube_id); yt.hidden = false;

  const made = /^\/(\?ref=[a-z2-9]{8})?$/.test(d.made_with_url || "") ? d.made_with_url : "/";
  $("#made-with").href = made; $("#home-link").href = made;
  if (made !== "/") $("#try-link").href = `/app.html?demo=1&sample=1&${made.slice(2)}`; // the creator's referral code too

  const c = d.creator;
  if (c && /^[a-z0-9_-]{3,30}$/.test(c.handle || "")) {
    const link = $("#creator");
    link.hidden = false; link.href = `/c/${c.handle}`;
    $("#cname").textContent = c.display_name || c.handle;
    $("#chandle").textContent = `@${c.handle}`;
    const av = $("#avatar");
    av.style.background = HEX.test(c.avatar_color || "") ? c.avatar_color : "var(--brand)";
    av.style.color = inkOn(HEX.test(c.avatar_color || "") ? c.avatar_color : "#5bfd28");
    const initial = () => { av.textContent = ((c.display_name || c.handle).trim()[0] || "?").toUpperCase(); };
    if (c.avatar_url && /^https:\/\//.test(c.avatar_url)) {
      const img = document.createElement("img");
      img.alt = ""; img.referrerPolicy = "no-referrer"; img.src = c.avatar_url;
      img.addEventListener("error", () => { img.remove(); initial(); });
      av.append(img);
    } else initial();
    if (c.dropbox_open) { const drop = $("#drop-link"); drop.hidden = false; drop.href = `/c/${c.handle}`; }
  }

  S.overMode = d.layout === "overlay";
  const tog = $("#over-toggle");
  tog.checked = S.overMode;
  tog.addEventListener("change", () => { S.overMode = tog.checked; applyMode(); });
  MOBILE.addEventListener("change", applyMode);
  applyMode();
}

// side column on desktop unless the page (or the viewer) puts the chat over the video; phones always get the
// chat below the player (an overlay would be unreadably small on a 375 px video)
function applyMode() {
  const over = S.overMode && !MOBILE.matches;
  $("#stage").classList.toggle("ov", over);
  $("#chat-col").classList.toggle("hidden", over);
  $("#ov-canvas").hidden = !over;
  S.dirty = true;
  requestAnimationFrame(() => { sizeAll(); S.dirty = true; });
}

// ---------------------------------------------------------------- chat overlays
function setupOverlays(d) {
  const look = { ...(d.overlay || {}), label: "AI SLOP LIVECHAT" }; // the label is never optional
  // Side panel: the whole canvas is the panel (portrait canvas sized to the column)
  S.side = new ChatOverlay(d.chat, { ...look, layout: "landscape", side: "left", width: 1, top: 0, bottom: 1, margin: 0, radius: 0 });
  S.sideScale = clamp(Number(look.font_scale) || 1, 0.8, 1.3);
  // Over the video: the creator's own placement, as in their exported video
  S.over = new ChatOverlay(d.chat, look);
  for (const ov of [S.side, S.over]) ov.ready().then(() => { sizeAll(); S.dirty = true; });
  const ro = new ResizeObserver(() => { sizeAll(); S.dirty = true; });
  ro.observe($("#chat-box")); ro.observe($("#player-box"));
  document.fonts?.addEventListener?.("loadingdone", () => { S.dirty = true; });
  sizeAll();
  S.raf = requestAnimationFrame(tick);
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function fitCanvas(canvas, box) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const r = box.getBoundingClientRect();
  const W = Math.max(1, Math.round(r.width * dpr)), H = Math.max(1, Math.round(r.height * dpr));
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  return { W, H, dpr, cssMin: Math.min(r.width, r.height) };
}

function sizeAll() {
  if (!S.side) return;
  const sideCol = $("#chat-col");
  if (!sideCol.classList.contains("hidden") || MOBILE.matches) {
    const { W, H, dpr } = fitCanvas($("#chat-canvas"), $("#chat-box"));
    // readable text whatever the column size: ~14 CSS px (x the creator's own font scale, kept within reason)
    const target = (MOBILE.matches ? 13.5 : 14) * S.sideScale * dpr;
    S.side.o.font_scale = target * 1080 / ((S.side.o.text_size || 21) * Math.min(W, H));
    S.side.resize(W, H, true);
  }
  if (!$("#ov-canvas").hidden) {
    const { W, H } = fitCanvas($("#ov-canvas"), $("#player-box"));
    S.over.resize(W, H, true);
  }
}

const youtubeUrl = (id) => `https://www.youtube.com/watch?v=${id}${START ? `&t=${START}s` : ""}`;

// ---------------------------------------------------------------- clock (player time, interpolated)
// getCurrentTime() only changes a few times a second (the player posts its state over postMessage), so between
// updates the time is extrapolated from the last change at the playback rate. A seek shows up as a jump in the
// polled value and simply re-anchors; small backward corrections while playing are absorbed so chat never jitters.
// The player's time, or null. Before the first play a cued video can report 0 even with a ?t= start, so until then
// the start time holds (the chat shows that moment from the first frame).
function polledTime() {
  const p = S.player;
  let t = null;
  try { t = p && typeof p.getCurrentTime === "function" ? p.getCurrentTime() : null; } catch { t = null; }
  if (typeof t !== "number" || !Number.isFinite(t)) return null;
  return !S.clock.started && START && t < START - 1 ? START : t;
}

function now() {
  const c = S.clock;
  const t0 = performance.now();
  const polled = polledTime();
  if (polled !== null && polled !== c.last) { c.last = polled; c.base = polled; c.at = t0; }
  let t = c.base;
  if (c.playing) t += Math.min(1.5, (t0 - c.at) / 1000) * c.rate; // never run away if updates stall
  if (c.playing && t < c.shown && c.shown - t < 0.3) t = c.shown;
  c.shown = t;
  return t;
}

function reanchor() {
  const c = S.clock, p = polledTime();
  if (p !== null) { c.base = p; c.last = p; c.at = performance.now(); c.shown = p; }
  S.dirty = true;
}

function tick() {
  S.raf = requestAnimationFrame(tick);
  const t = now() - S.offset;
  const showSide = !$("#chat-col").classList.contains("hidden") || MOBILE.matches;
  const showOver = !$("#ov-canvas").hidden;
  if (showSide && (S.dirty || t !== S.drawn.side)) {
    const cv = $("#chat-canvas"), ctx = cv.getContext("2d");
    ctx.clearRect(0, 0, cv.width, cv.height);
    S.side.draw(ctx, t);
    S.drawn.side = t;
  }
  if (showOver && (S.dirty || t !== S.drawn.over)) {
    const cv = $("#ov-canvas"), ctx = cv.getContext("2d");
    ctx.clearRect(0, 0, cv.width, cv.height);
    S.over.draw(ctx, t);
    S.drawn.over = t;
  }
  S.dirty = false;
  updateText(t);
  updateHype(t);
  const note = $("#sync-note");
  const msg = t < 0 ? `Chat starts at ${fmt(S.offset)}` : "";
  if (note.textContent !== msg) note.textContent = msg;
  // the panel's empty state, until the first message is on screen
  const empty = $("#chat-empty"), first = X.msgs[0];
  const wait = !first ? (S.clock.started ? "" : "Chat starts when you press play")
    : t >= first.t ? "" : S.clock.started ? `Chat starts at ${fmt(Math.max(0, first.t + S.offset))}` : "Chat starts when you press play";
  if (empty.textContent !== wait && wait) empty.textContent = wait;
  if (empty.hidden !== !wait) empty.hidden = !wait;
}

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

// ---------------------------------------------------------------- chat as text (the canvas's accessible twin)
// Collapsed by default. While open it lists the last few messages up to the current video time, appending as the
// chat moves (a seek rebuilds it). "Read new messages aloud" makes the list a polite live region; off by default
// because a busy crowd posts about a message a second.
const TEXT_MAX = 12;
const X = { msgs: [], roles: {}, open: false, shown: -1, at: 0 };

function setupText(d) {
  X.msgs = [...(d.chat?.messages || [])].filter((m) => typeof m.t === "number").sort((a, b) => a.t - b.t);
  X.roles = Object.fromEntries((d.chat?.crowd || []).map((u) => [u.name, u.role]));
  const box = $("#chat-text"), live = $("#chat-text-live"), list = $("#chat-text-list");
  box.addEventListener("toggle", () => { X.open = box.open; X.shown = -1; X.at = 0; });
  live.addEventListener("change", () => {
    if (live.checked) { list.setAttribute("aria-live", "polite"); list.setAttribute("aria-relevant", "additions"); }
    else { list.removeAttribute("aria-live"); list.removeAttribute("aria-relevant"); }
  });
}

function lastIndexAt(t) { // last message with m.t <= t, or -1
  let lo = 0, hi = X.msgs.length - 1, ans = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (X.msgs[mid].t <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
  return ans;
}

function textItem(m) {
  const li = document.createElement("li");
  const real = m.kind === "real" || X.roles[m.user] === "real";
  if (real) li.className = "real";
  const time = document.createElement("time");
  time.textContent = fmt(Math.max(0, m.t + S.offset));
  const who = document.createElement("b");
  who.textContent = real ? `${m.user} ✅` : X.roles[m.user] === "creator" ? `${m.user} (creator)` : m.user;
  const colon = document.createElement("span");
  colon.className = "sr-only"; colon.textContent = ":";
  li.append(time, " ", who, colon, " ", m.text);
  if (real) li.append(" (real viewer)");
  return li;
}

function updateText(t) {
  if (!X.open) return;
  const nowMs = performance.now();
  if (nowMs - X.at < 250) return; // a few times a second is plenty
  X.at = nowMs;
  const i = lastIndexAt(t);
  if (i === X.shown) return;
  const list = $("#chat-text-list");
  const jump = X.shown < 0 || i < X.shown || i - X.shown > TEXT_MAX;
  if (jump) {
    // rebuild quietly: a seek shouldn't read a dozen old messages out
    const liveAttr = list.getAttribute("aria-live");
    if (liveAttr) list.removeAttribute("aria-live");
    list.replaceChildren(...X.msgs.slice(Math.max(0, i - TEXT_MAX + 1), i + 1).map(textItem));
    if (liveAttr) requestAnimationFrame(() => list.setAttribute("aria-live", liveAttr));
  } else {
    for (let k = X.shown + 1; k <= i; k++) list.append(textItem(X.msgs[k]));
    while (list.children.length > TEXT_MAX) list.firstElementChild.remove();
  }
  X.shown = i;
  $("#chat-text-empty").hidden = i >= 0;
  list.scrollTop = list.scrollHeight;
}

// ---------------------------------------------------------------- jumping to a moment
// Seek the player (and start it: the viewer asked to see that moment) and move the chat clock with it straight away,
// so the chat doesn't wait for the player's next time update. `at` is chat time.
function jumpTo(at, say) {
  const v = Math.max(0, at + S.offset);
  try { S.player?.seekTo?.(v, true); S.player?.playVideo?.(); } catch { /* player not ready: the clock still moves */ }
  const c = S.clock;
  c.base = c.shown = v; c.at = performance.now(); c.started = true;
  S.dirty = true;
  if (say) announce(say);
}

// reduced motion, read once and kept up to date (tick() asks every frame)
let REDUCED = prefersReducedMotion();
try { matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change", () => { REDUCED = prefersReducedMotion(); }); } catch { /* old browser */ }
document.addEventListener("slop:motion", () => { REDUCED = prefersReducedMotion(); });

// ---------------------------------------------------------------- hype map
// A strip under the video: the chat's loudness over the whole video (message density, js/moments.js), 🔥 bubbles on
// the loudest peaks, a gold dot per real ✅ comment. Marks are buttons (one tab stop, arrow keys walk them); a click
// anywhere else on the strip seeks there (keyboard users have the player's own seek bar). The REPLAY dot beats once
// per arriving message: a pure function of the video time, so it holds still when paused. No new request: it's built
// from the chat this page already loaded. Nothing is written while the strip is off screen or the time is still.
const HM = { on: false, n: 1, times: [], last: NaN, visible: true, playing: null };

function setupHype(d) {
  const msgs = d.chat?.messages || [];
  if (msgs.length < 3) return;
  const H = hypeOf(d.chat);
  const strip = $("#hype");
  const fmtAt = (t) => fmt(Math.max(0, t + S.offset));
  strip.innerHTML = `
    <div class="hm-chip" aria-hidden="true"><b><i class="hm-dot"></i>Replay</b><span class="hm-time">0:00</span></div>
    <div class="hm-track" role="group" aria-label="Chat hype map: jump to the loudest moments and to real ✅ comments">
      <svg class="hm-svg" aria-hidden="true" focusable="false" preserveAspectRatio="none"><path class="hm-area"/><path class="hm-line"/></svg>
      <div class="hm-played" aria-hidden="true"><svg class="hm-svg" focusable="false" preserveAspectRatio="none"><path class="hm-area"/><path class="hm-line"/></svg></div>
      <i class="hm-head" aria-hidden="true"></i>
      <div class="hm-tip" aria-hidden="true" hidden></div>
    </div>`;
  if (HEX.test(d.chat?.accent || "")) strip.style.setProperty("--hm-accent", d.chat.accent);
  const track = strip.querySelector(".hm-track"), tip = strip.querySelector(".hm-tip");
  const marks = [
    ...H.peaks.map((p) => ({ t: p.t, at: p.at, kind: "peak", text: p.why })),
    ...H.reals.map((r) => ({ t: Math.max(0, r.t - 1), at: r.t, kind: "real", text: `${r.user} ✅ “${r.text}”` })),
  ].sort((a, b) => a.at - b.at);
  const label = (m, more = 0) => `Jump to ${fmtAt(m.t)}: ${m.text}${more ? ` (and ${more} more here)` : ""}`;
  const btns = marks.map((m, i) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = `hm-mark ${m.kind}`; b.tabIndex = i === 0 ? 0 : -1;
    b.style.setProperty("--x", (m.at / Math.max(1, H.n - 1)).toFixed(4));
    const dot = document.createElement("span");
    dot.setAttribute("aria-hidden", "true");
    if (m.kind === "peak") dot.textContent = "🔥";
    b.append(dot);
    b.addEventListener("click", (e) => { e.stopPropagation(); jumpTo(m.t, label(m).replace(/^Jump to/, "Jumped to")); });
    b.addEventListener("pointerenter", () => showTip(b, m));
    b.addEventListener("pointerleave", () => { if (document.activeElement !== b) tip.hidden = true; });
    b.addEventListener("focus", () => showTip(b, m));
    b.addEventListener("blur", () => { tip.hidden = true; });
    track.append(b);
    return b;
  });
  function showTip(b, m) {
    const more = Number(b.dataset.n || 1) - 1;
    tip.textContent = `${fmtAt(m.t)} · ${m.text}${more ? ` (+${more})` : ""}`;
    tip.hidden = false;
    const r = track.getBoundingClientRect();
    tip.style.setProperty("--tx", `${Math.round(b.getBoundingClientRect().left + b.offsetWidth / 2 - r.left)}px`);
  }
  // roving tabindex: one tab stop; arrows, Home and End walk the moments
  track.addEventListener("keydown", (e) => {
    const on = btns.filter((b) => !b.hidden), i = on.indexOf(document.activeElement);
    if (i < 0) return;
    const j = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: on.length - 1 }[e.key];
    if (j === undefined) return;
    e.preventDefault();
    const k = Math.max(0, Math.min(on.length - 1, j));
    on[i].tabIndex = -1; on[k].tabIndex = 0; on[k].focus();
  });
  track.addEventListener("click", (e) => {
    const r = track.getBoundingClientRect();
    jumpTo(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * H.n);
  });

  // the curve, drawn once per size (sqrt lifts the quiet parts so the shape reads at 50 px tall)
  const lvl = (t) => Math.sqrt(H.dens[Math.max(0, Math.min(H.n - 1, Math.round(t)))] || 0);
  function draw() {
    const w = Math.max(1, track.clientWidth), hgt = Math.max(1, track.clientHeight);
    const top = 9, base = hgt - 13, amp = base - top;
    const X = (t) => (t / Math.max(1, H.n - 1)) * w, Y = (t) => base - lvl(t) * amp;
    const step = Math.max(1, Math.ceil(H.n / w));
    let line = "";
    for (let i = 0; i < H.n; i += step) line += `${line ? "L" : "M"}${X(i).toFixed(1)},${Y(i).toFixed(1)}`;
    const area = `${line}L${w},${base}L0,${base}Z`;
    for (const svg of strip.querySelectorAll(".hm-svg")) {
      svg.setAttribute("viewBox", `0 0 ${w} ${hgt}`);
      svg.querySelector(".hm-area").setAttribute("d", area);
      svg.querySelector(".hm-line").setAttribute("d", line);
    }
    // 🔥 bubbles sit on their peak, ✅ dots just under the baseline. Two marks of a kind closer than a 26 px target
    // merge into one (WCAG 2.5.8): the first stays, says how many, and jumps to the earliest.
    const lastX = { peak: -99, real: -99 }, lead = {};
    btns.forEach((b, i) => {
      const m = marks[i], x = X(m.at);
      b.style.top = `${Math.round(m.kind === "peak" ? Math.max(-6, Y(m.at) - 14) : base - 6)}px`;
      const merge = x - lastX[m.kind] < 26;
      b.hidden = merge;
      if (merge) {
        const L = lead[m.kind]; L.n++;
        L.b.dataset.n = L.n; L.b.setAttribute("aria-label", label(L.m, L.n - 1));
        if (m.kind === "real") L.b.firstChild.textContent = L.n;
        return;
      }
      lastX[m.kind] = x; lead[m.kind] = { b, m, n: 1 };
      delete b.dataset.n; b.setAttribute("aria-label", label(m));
      if (m.kind === "real") b.firstChild.textContent = "";
    });
    if (!btns.some((b) => !b.hidden && b.tabIndex === 0)) { btns.forEach((b) => { b.tabIndex = -1; }); const f = btns.find((b) => !b.hidden); if (f) f.tabIndex = 0; }
    HM.last = NaN;
  }
  new ResizeObserver(draw).observe(track);
  if ("IntersectionObserver" in window) new IntersectionObserver((es) => { HM.visible = es.some((e) => e.isIntersecting); HM.last = NaN; }).observe(strip);
  Object.assign(HM, { on: true, n: H.n, times: X.msgs.map((m) => m.t), strip, track, chip: strip.querySelector(".hm-chip"),
    dot: strip.querySelector(".hm-dot"), time: strip.querySelector(".hm-time"), head: strip.querySelector(".hm-head"),
    played: strip.querySelector(".hm-played") });
  strip.hidden = false;
  $("#stage").classList.add("has-hm");
  $("#page").classList.add("has-hm");
  draw();
}

function updateHype(t) {
  if (!HM.on || !HM.visible) return;
  const playing = !!S.clock.playing;
  if (playing !== HM.playing) { HM.playing = playing; HM.chip.classList.toggle("is-paused", !playing); HM.last = NaN; }
  if (t === HM.last) return;
  HM.last = t;
  const x = Math.max(0, Math.min(1, t / HM.n));
  HM.head.style.transform = `translateX(${(x * HM.track.clientWidth).toFixed(1)}px)`;
  HM.played.style.clipPath = `inset(0 ${((1 - x) * 100).toFixed(2)}% 0 0)`;
  const label = fmt(Math.max(0, t + S.offset));
  if (HM.time.textContent !== label) HM.time.textContent = label;
  // the beat: a kick on every message, decaying over 260 ms of video time
  const k = lastIndexAt(t) + 1, since = k ? t - HM.times[k - 1] : 9;
  const beat = REDUCED || !playing ? 0 : Math.exp(-since / 0.26);
  HM.dot.style.transform = beat > 0.01 ? `scale(${(1 + 0.6 * beat).toFixed(3)})` : "";
  HM.dot.style.boxShadow = beat > 0.01 ? `0 0 0 ${(5 * beat).toFixed(1)}px color-mix(in srgb, var(--hm-accent) 35%, transparent)` : "";
}

// ---------------------------------------------------------------- "In this chat for real" + the share card
// Under the video: the real viewers whose ✅ comments are in this chat (names already public in it and in "Chat as
// text"). Picking one jumps the video to that moment and draws a share card on this device: Slop lifting a gold ✅,
// the six AI lines before theirs and their gold line (the real renderer), the video and a link that opens at that
// moment (?t=). Share (the phone's share sheet), Save image, Copy link. Nothing is uploaded.
const CARD_ART = ["/assets/illustrations/slop-trophy.webp", "/assets/illustrations/slop-trophy.png"]; // Slop lifting a gold ✅

function setupCredits(d) {
  const reals = X.msgs.filter((m) => m.kind === "real" || X.roles[m.user] === "real");
  if (!reals.length) return;
  const sec = $("#credits");
  const head = document.createElement("div");
  head.className = "fm-head";
  head.innerHTML = '<span class="fm-check" aria-hidden="true">✅</span><div><h2 id="fm-h">In this chat for real</h2><p></p></div>';
  head.querySelector("p").textContent = `${reals.length === 1 ? "1 viewer comment" : `${reals.length} viewer comments`} made it in. Yours? Tap it to jump there and get your card.`;
  const list = document.createElement("ul");
  list.className = "fm-list";
  for (const m of reals) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "fm-name";
    // the visible words lead the accessible name (WCAG 2.5.3); the rest is for screen readers only
    const name = document.createElement("b"); name.textContent = m.user;
    const badge = document.createElement("span"); badge.setAttribute("aria-hidden", "true"); badge.textContent = "✅";
    const time = document.createElement("time"); time.textContent = fmt(Math.max(0, m.t + S.offset));
    const more = document.createElement("span"); more.className = "sr-only"; more.textContent = `: “${m.text}”. Jump there and make a share card`;
    b.append(name, " ", badge, " ", time, more);
    b.addEventListener("click", () => openCard(d, m, b));
    const li = document.createElement("li");
    li.append(b);
    list.append(li);
  }
  sec.replaceChildren(head, list);
  sec.hidden = false;
  (window.requestIdleCallback || ((f) => setTimeout(f, 1500)))(() => shapes()); // the card's wait shape, ready before a tap
  const dlg = $("#fm-dlg");
  $("#fm-x").addEventListener("click", () => dlg.close());
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); }); // a tap on the backdrop
  dlg.addEventListener("close", () => { CARD.from?.focus(); });
}

const CARD = { url: "", src: "", file: null, from: null, seq: 0 };

function shareLink(at) {
  const t = Math.max(0, Math.floor(at + S.offset));
  if (slug) return `${location.origin}/w/${slug}${t ? `?t=${t}` : ""}`;
  return `${location.origin}${location.pathname}?demo=1${t ? `&t=${t}` : ""}`; // the layout demo
}

async function openCard(d, m, from) {
  const lead = Math.max(0, m.t - 2); // a 2 s lead-in, so the line arrives on screen
  jumpTo(lead); // the dialog opening says what happened
  const dlg = $("#fm-dlg"), img = $("#fm-card"), share = $("#fm-share"), save = $("#fm-save"), note = $("#fm-note");
  const seq = ++CARD.seq;
  CARD.from = from; CARD.url = shareLink(lead);
  const canShare = typeof navigator.share === "function";
  share.hidden = !canShare;
  share.autofocus = canShare; save.autofocus = !canShare; // land on the action, not on Close
  note.textContent = "";
  img.hidden = true; $("#fm-wait").hidden = false;
  const ui = await shapes();
  $("#fm-wait").replaceChildren(ui ? ui.slopTyping("Making your card…", { block: true }) : "Making your card…");
  if (!dlg.open) dlg.showModal();
  let blob;
  try { blob = await drawCard(d, m, CARD.url); } catch (e) { console.warn(e); }
  if (seq !== CARD.seq) return; // another name was picked meanwhile
  if (!blob) {
    const msg = "Copy link still works: it opens the video at your moment.";
    $("#fm-wait").replaceChildren(ui ? ui.emptyState({ face: "could-not-load", compact: true, title: "Couldn't make the card on this device", body: msg }) : msg);
    return;
  }
  if (CARD.src) URL.revokeObjectURL(CARD.src);
  CARD.src = URL.createObjectURL(blob);
  CARD.file = new File([blob], `in-the-chat-${m.user.replace(/[^\w.-]+/g, "_")}.png`, { type: "image/png" });
  img.src = CARD.src;
  img.alt = `Share card: ${m.user} ✅ “${m.text}”, in ${d.creator ? `${d.creator.display_name || d.creator.handle}'s` : "this"} video at ${fmt(lead + S.offset)}. Labelled AI SLOP LIVECHAT: AI chat, real ✅ comment.`;
  save.href = CARD.src; save.download = CARD.file.name;
  $("#fm-wait").hidden = true; img.hidden = false;
}

// the shared wait and empty shapes (ui.js slopTyping / emptyState), loaded on first use: the watch page keeps ui.js
// off its first load
let uiMod = null;
const shapes = () => (uiMod ||= import("./ui.js").catch(() => null));

function wireCardActions() {
  const note = $("#fm-note");
  $("#fm-share").addEventListener("click", async () => {
    const title = "I made it into the chat ✅";
    const files = CARD.file && navigator.canShare?.({ files: [CARD.file] }) ? [CARD.file] : null;
    try { await navigator.share(files ? { files, title, url: CARD.url } : { title, url: CARD.url }); }
    catch (e) { if (e?.name !== "AbortError") note.textContent = "Couldn't open sharing here. Use Save image or Copy link."; }
  });
  $("#fm-save").addEventListener("click", (e) => { if (!CARD.file) e.preventDefault(); });
  $("#fm-copy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(CARD.url); note.textContent = "Link copied. It opens the video at your moment."; }
    catch { note.textContent = `Copy this link: ${CARD.url}`; }
  });
}
wireCardActions();

// colours for canvases, read from the site's tokens (app.css :root), with the shipped values if a token is missing
function tokens() {
  const cs = getComputedStyle(document.documentElement), v = (n, f) => cs.getPropertyValue(n).trim() || f;
  return { bg: v("--bg", "#0d120e"), well: v("--well", "#060709"), text: v("--text", "#f1f2f7"), muted: v("--muted", "#b3b5bf"),
    faint: v("--faint", "#9598a4"), brand: v("--brand", "#5bfd28"), brandInk: v("--brand-ink", "#031400"), gold: v("--gold", "#ffcf5d") };
}
// a #rrggbb token at some opacity (canvas gradients need a colour, not a var())
const alpha = (hex, a) => (/^#[0-9a-f]{6}$/i.test(hex) ? `rgba(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(",")},${a})` : `rgba(0,0,0,${a})`);

// 1080 × 1350 (4:5 sits in a feed and in a story)
let cardArt = null;
async function drawCard(d, m, url) {
  await Promise.all(["400 84px 'Dela Gothic One'", "700 34px Onest", "500 28px Onest"].map((f) => document.fonts?.load(f))).catch(() => {});
  for (const src of cardArt ? [] : CARD_ART) { // webp, else the png
    const im = new Image(); im.src = src;
    if (await im.decode().then(() => true, () => false)) { cardArt = im; break; }
  }
  cardArt ||= new Image();
  const C = document.createElement("canvas"); C.width = 1080; C.height = 1350;
  const g = C.getContext("2d");
  const T = tokens(); // the site's colours (app.css), so the card matches the page it came from
  // ground: the page, a gold glow behind Slop (gold = the real viewer) fading through the brand into it
  g.fillStyle = T.bg; g.fillRect(0, 0, 1080, 1350);
  const glow = g.createRadialGradient(540, 330, 40, 540, 330, 620);
  glow.addColorStop(0, alpha(T.gold, 0.30)); glow.addColorStop(.45, alpha(T.brand, 0.22)); glow.addColorStop(1, alpha(T.bg, 0));
  g.fillStyle = glow; g.fillRect(0, 0, 1080, 1350);
  // the badge always reads AI SLOP LIVECHAT
  g.font = "700 30px Onest, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
  const bw = g.measureText("AI SLOP LIVECHAT").width + 48;
  g.fillStyle = T.brand; g.beginPath(); g.roundRect(540 - bw / 2, 56, bw, 56, 28); g.fill();
  g.fillStyle = T.brandInk; g.fillText("AI SLOP LIVECHAT", 540, 85);
  if (cardArt.naturalWidth) {
    const k = 410 / Math.max(cardArt.naturalWidth, cardArt.naturalHeight);
    g.drawImage(cardArt, 540 - cardArt.naturalWidth * k / 2, 136, cardArt.naturalWidth * k, cardArt.naturalHeight * k);
  }
  g.fillStyle = T.gold; g.font = "400 84px 'Dela Gothic One', sans-serif"; g.fillText("I MADE IT", 540, 628);
  g.fillStyle = T.text; g.font = "400 62px 'Dela Gothic One', sans-serif"; g.fillText("INTO THE CHAT", 540, 704);
  // the chat, drawn by the real renderer: the six AI lines before theirs, then theirs, landed
  const i = X.msgs.indexOf(m);
  const before = X.msgs.slice(0, Math.max(0, i)).filter((x) => x.kind !== "real" && X.roles[x.user] !== "real").slice(-6);
  const sub = { ...d.chat, messages: [...before, m], pinned: [] };
  const PW = 940, PH = 430, PY = 768;
  const panel = document.createElement("canvas"); panel.width = PW; panel.height = PH;
  const ov = new ChatOverlay(sub, { ...(d.overlay || {}), label: "AI SLOP LIVECHAT", layout: "landscape", side: "left", width: 1, top: 0, bottom: 1,
    margin: 0, radius: 22, font_scale: 31 * 1080 / (((d.overlay || {}).text_size || 21) * PH), opacity: 0.94, fade_top: true, animate: false, timestamps: false });
  await ov.ready(); ov.resize(PW, PH, true);
  ov.draw(panel.getContext("2d"), m.t + 2);
  g.save(); g.shadowColor = "rgba(0,0,0,.55)"; g.shadowBlur = 40; g.shadowOffsetY = 16; g.drawImage(panel, 70, PY); g.restore();
  const r = ov._row(ov.msgs.length - 1), ry = PY + ov.areaY1 - r.height;
  g.strokeStyle = T.gold; g.lineWidth = 4; g.beginPath(); g.roundRect(78, ry - 2, 924, r.height + 4, 14); g.stroke();
  // where and who
  const fit = (s, w) => { if (g.measureText(s).width <= w) return s; while (s.length > 3 && g.measureText(`${s}…`).width > w) s = s.slice(0, -1); return `${s}…`; };
  g.textAlign = "left"; g.textBaseline = "alphabetic";
  g.fillStyle = T.text; g.font = "700 34px Onest, sans-serif";
  g.fillText(fit($("#title").textContent || "Watch with AI chat", 940), 70, 1240);
  g.fillStyle = T.muted; g.font = "500 28px Onest, sans-serif";
  const handle = d.creator && /^[a-z0-9_-]{3,30}$/.test(d.creator.handle || "") ? `@${d.creator.handle} · ` : "";
  g.fillText(fit(`${handle}at ${fmt(Math.max(0, m.t + S.offset))} · ${url.replace(/^https?:\/\//, "")}`, 940), 70, 1286);
  g.fillStyle = T.faint; g.font = "500 22px Onest, sans-serif"; g.textAlign = "right";
  g.fillText("AI chat, real ✅ comment", 1010, 1324);
  return new Promise((res) => C.toBlob(res, "image/png"));
}

// ---------------------------------------------------------------- YouTube IFrame Player API
function loadApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  return new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { prev?.(); resolve(window.YT); };
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    s.async = true;
    s.onerror = () => reject(new Error("YouTube player failed to load"));
    document.head.append(s);
  });
}

async function loadPlayer(videoId) {
  let YT;
  try { YT = await loadApi(); } catch {
    return playerError("The YouTube player couldn't load (blocked by an extension or network?).");
  }
  const c = S.clock;
  S.player = new YT.Player("player", {
    host: "https://www.youtube-nocookie.com",
    videoId,
    playerVars: { playsinline: 1, rel: 0, modestbranding: 1, origin: location.origin, enablejsapi: 1, ...(START ? { start: START } : {}) },
    events: {
      onReady: () => {
        try { c.rate = S.player.getPlaybackRate() || 1; } catch { /* default */ }
        try { S.player.getIframe().title = `YouTube video player: ${$("#title").textContent}`; } catch { /* old API */ }
        reanchor();
      },
      onStateChange: (e) => {
        c.playing = e.data === YT.PlayerState.PLAYING;
        if (c.playing) c.started = true;
        reanchor();
      },
      onPlaybackRateChange: (e) => { c.rate = Number(e.data) || 1; reanchor(); },
      onError: (e) => {
        const why = { 2: "The video link is invalid.", 5: "This video can't be played in the browser player.",
          100: "This video was removed or made private.", 101: "The creator turned off embedding for this video.",
          150: "The creator turned off embedding for this video.", 153: "YouTube refused to play the video here." }[e.data];
        playerError(`${why || "The video can't be played here."} You can still watch it on YouTube.`);
      },
    },
  });
}

function playerError(msg) {
  const box = document.createElement("div");
  box.className = "w-err";
  const p = document.createElement("p");
  p.textContent = msg;
  const a = document.createElement("a");
  a.className = "btn"; a.target = "_blank"; a.rel = "noopener noreferrer";
  a.href = youtubeUrl(S.data.youtube_id); a.textContent = "Open on YouTube";
  const inner = document.createElement("div");
  inner.append(p, a);
  box.append(inner);
  $("#player-box").append(box);
}

// Keyboard focus inside the YouTube player is in another site's frame, so neither :focus-visible nor :focus-within
// reaches it from here: when Tab takes focus into the frame, the frame wears the ring itself (.w-player.is-kb-focus).
(() => {
  let kb = false;
  addEventListener("keydown", (e) => { if (e.key === "Tab") kb = true; }, true);
  addEventListener("pointerdown", () => { kb = false; }, true);
  const mark = (on) => document.querySelector(".w-player")?.classList.toggle("is-kb-focus", on);
  addEventListener("blur", () => setTimeout(() => { const f = document.activeElement; mark(kb && f?.tagName === "IFRAME" && !!f.closest(".w-player")); }));
  addEventListener("focus", () => mark(false));
  document.addEventListener("focusin", () => mark(false));
})();
