// Public creator drop page (/c/{handle}): profile, the newest post as an "up next" card, a no-signup comment box
// (honeypot + proof-of-work) with a live "see it in chat" preview, and the real comments already approved.
import { api, ApiError, DEMO } from "./api.js";
import { $, h, fmtAgo, icon, prefersReducedMotion, emptyState } from "./ui.js";
import { showErrors, clearErrors, setFieldError } from "./form-errors.js";

const handle = (() => {
  const m = location.pathname.match(/\/c\/([^/?#]+)\/?$/);
  const fromPath = m && !/\.html?$/i.test(m[1]) ? decodeURIComponent(m[1]) : ""; // /c/index.html?h= is the static fallback
  const raw = fromPath || new URLSearchParams(location.search).get("h") || "";
  return raw.trim().toLowerCase();
})();

const C = { postId: null, challenge: null, solving: null, fetchedAt: 0, profile: null, fetching: null };
const HEX = /^#[0-9a-f]{6}$/i;
// the letter on an avatar: dark ink on a light colour (the default slime), white on a dark one (WCAG relative luminance)
const inkOn = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "#031400" : "#fff";
};

main();

async function main() {
  if (!handle) return missing();
  let page;
  try { page = await api.publicPage(handle); } catch (e) {
    if (e instanceof ApiError && e.status === 404) return missing();
    const box = emptyState({ face: "could-not-load", title: "Couldn't load this page", page: true,
      body: e instanceof ApiError ? e.friendly : "Check your connection and try again in a moment.",
      action: h("button.btn", { type: "button", onclick: () => location.reload() }, "Try again") });
    box.setAttribute("role", "alert");
    $("#loading").replaceWith(box);
    return;
  }
  $("#loading").hidden = true; $("#page").hidden = false;
  const p = C.profile = page.profile;
  document.title = `Leave a comment for ${p.display_name || p.handle} · AI Slop Livechat`; // same as the server-rendered <title>
  const av = $("#avatar");
  av.style.background = HEX.test(p.avatar_color || "") ? p.avatar_color : "var(--brand)"; // only the API-validated #rrggbb
  av.style.color = inkOn(HEX.test(p.avatar_color || "") ? p.avatar_color : "#5bfd28");
  if (p.avatar_url && /^https:\/\//.test(p.avatar_url)) av.append(h("img", { src: p.avatar_url, alt: "", referrerpolicy: "no-referrer", onerror: (e) => { e.target.remove(); av.textContent = initial(p); } }));
  else av.textContent = initial(p);
  $("#name").textContent = p.display_name || p.handle;
  $("#handle").textContent = `@${p.handle}`;
  $("#bio").textContent = p.bio || "";
  if (DEMO) $("#handle").append(" · ", h("span.badge.gold", {}, "demo"));

  // a closed drop box: Slop asleep in a well (shown whenever the server says the box is closed)
  $("#closed").replaceChildren(emptyState({ face: "mascot-sleep", compact: true, title: "Not taking comments right now",
    body: `${p.display_name || p.handle} has closed the drop box for now. Check back later.` }));
  renderPosts(page.posts || []);
  renderWall(page.comments, page.posts);
  if (p.dropbox_open === false) { $("#cform").hidden = true; $("#closed").hidden = false; }
  else { wireForm(); getChallenge(); setupPreview(page.preview); }
}

const initial = (p) => ((p.display_name || p.handle || "?").trim()[0] || "?").toUpperCase();

function missing() {
  $("#loading").hidden = true; $("#missing").hidden = false;
  document.title = "Not found · AI Slop Livechat";
}

function renderPosts(posts) {
  const open = posts.filter((x) => x.open !== false);
  // post picker in the form: General + each open post
  if (open.length) {
    $("#post-pick-wrap").hidden = false;
    const opts = [{ id: null, title: "General" }, ...open];
    const pick = $("#post-pick");
    const draw = () => {
      const had = pick.contains(document.activeElement) ? [...pick.children].indexOf(document.activeElement) : -1;
      pick.replaceChildren(...opts.map((o) => h("button", { type: "button", "aria-pressed": String(C.postId === o.id), title: o.title,
        onclick: () => { C.postId = o.id; draw(); } }, icon(o.id ? "pin" : "chat"), h("span", {}, o.id ? o.title : "General"))));
      if (had >= 0) pick.children[had]?.focus(); // keep keyboard focus on the button that was pressed
      // the box asks for what it's for: a prediction for that post, or anything at all
      const chosen = open.find((o) => o.id === C.postId);
      $("#ctext").placeholder = chosen ? `Your prediction for “${shortTitle(chosen.title)}”` : PLACEHOLDER;
    };
    draw();
    C.redrawPick = draw;
    // the newest open post is the first thing on the page; the teaser cards below it go (they moved up)
    renderUpNext([...open].sort((a, b) => (b.created_at || 0) - (a.created_at || 0)));
    $("#posts").hidden = true;
    return;
  }
  // only closed posts: keep them as cards so their text isn't lost
  $("#posts").replaceChildren(...posts.map((post) => h("article.drop-card.teaser", { "aria-labelledby": `post-${post.id}` },
    h("div.teaser-head", {}, h("span.icon-tile.sm", {}, icon("pin")), h("h2", { id: `post-${post.id}`, style: { margin: 0 } }, post.title)),
    post.body ? h("div.body", {}, post.body) : null,
    post.comments?.length ? h("div.realchat", {}, post.comments.slice(0, 5).map((c) => h("div", {}, h("b", {}, `${c.name} ✅`), c.text))) : null,
    h("div.foot", {}, h("span", {}, `${fmtAgo(post.created_at)}${post.approved_count ? ` · ${post.approved_count} in the pile` : ""}`),
      h("span.badge", {}, "closed")))));
}

const PLACEHOLDER = "bet he misses the first shot 💀";
// "New video Friday: the amusement park run" -> "the amusement park run" (the question, not the announcement)
const shortTitle = (t) => { const s = String(t || "").replace(/^[^:]{2,40}:\s+/, "").trim(); return s || String(t || ""); };
const reduced = () => prefersReducedMotion();

// Reply / Predict: pick that post in the form, glide to the form, then into the message box
function replyTo(post) {
  C.postId = post.id; C.redrawPick?.();
  const smooth = !reduced();
  $("#form-card").scrollIntoView({ behavior: smooth ? "smooth" : "instant", block: "start" });
  setTimeout(() => $("#ctext").focus({ preventScroll: true }), smooth ? 350 : 0);
}

// "Up next": the creator's newest post as a starting-soon title card (question first, pile count, one Predict),
// the other open posts under it as "Also asking". A closed drop box keeps the card but has no buttons.
function renderUpNext([post, ...more]) {
  const closed = C.profile.dropbox_open === false;
  const n = post.approved_count || 0;
  const nEl = h("b.un-n", { "aria-hidden": "true" }, String(n));
  const count = n
    ? h("p.un-count", {}, nEl, h("span.sr-only", {}, `${n} `), n === 1 ? "prediction in the pile ✅" : "predictions in the pile ✅")
    : h("p.un-count", {}, "No predictions yet. Be the first ✅");
  const scene = h("div.un-scene", {},
    h("p.un-eyebrow", {}, h("span.un-chip", {}, "Up next"), h("span.un-ask", {}, "Asking you")),
    h("h2.un-title", { id: "un-h" }, post.title),
    post.body ? h("p.un-body", {}, post.body) : null,
    h("div.un-foot", {}, count,
      closed ? null : h("button.btn.primary.lg.un-go", { type: "button", "aria-label": `Predict: reply to “${post.title}”`, onclick: () => replyTo(post) },
        icon("edit"), "Predict")),
    h("picture.un-slop", { "aria-hidden": "true" }, h("source", { srcset: "/assets/illustrations/mascot-point.webp", type: "image/webp" }),
      h("img", { src: "/assets/illustrations/mascot-point.png", alt: "", width: "466", height: "380", decoding: "async" })));
  const sec = h("section.upnext.area-ai", { "aria-labelledby": "un-h" }, scene, // posts are AI hype: the AI ladder (blacklight indigo, slime on top)
    more.length ? h("ul.un-more", { "aria-label": "Also asking" }, more.map((p) => h("li", {},
      h("span.un-more-l", { "aria-hidden": "true" }, "Also asking"), h("b", {}, p.title),
      closed ? null : h("button.btn.sm", { type: "button", "aria-label": `Reply to “${p.title}”`, onclick: () => replyTo(p) }, "Reply")))) : null);
  $(".drop-head").after(sec);
  // the count arrives with the page, once, and only once it's on screen; reduced motion shows the number
  if (n > 1 && !reduced() && "IntersectionObserver" in window) {
    nEl.textContent = "0";
    const io = new IntersectionObserver((es) => {
      if (!es.some((e) => e.isIntersecting)) return;
      io.disconnect();
      const t0 = performance.now(), dur = Math.min(900, 300 + n * 60);
      const step = (now) => {
        const p = Math.min(1, (now - t0) / dur);
        nEl.textContent = String(Math.round(n * (1 - Math.pow(1 - p, 3))));
        if (p < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    io.observe(nEl);
  }
}

// "Already in chat ✅": general comments plus each post's (the post cards that used to show them moved up)
function renderWall(comments, posts) {
  const seen = new Set(), all = [];
  for (const c of [...(comments || []), ...(posts || []).flatMap((p) => p.comments || [])]) {
    const k = `${c.name}\u0000${c.text}\u0000${c.created_at}`;
    if (!seen.has(k)) { seen.add(k); all.push(c); }
  }
  if (!all.length) return;
  all.sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
  $("#realwall").hidden = false;
  $("#wall").replaceChildren(...all.slice(0, 30).map((c) => h("div", {}, h("b", {}, `${c.name} ✅`), c.text)));
}

// ---------------------------------------------------------------- "see it in chat"
// While a viewer types, their line appears in a mini AI SLOP LIVECHAT panel drawn by the real renderer, gold name
// and ✅ included, so they see exactly what they're making. The AI lines are the creator's own (page.preview, from
// their newest published chat), else this sample. chat-overlay.js loads only when the form comes near the screen.
// Motion answers typing and nothing else: the line slides in once, the message lands with one gold glint.
const SAMPLE = { style: "brainrot", label: "Brain-rot", accent: "#a3ff12", lines: [
  { user: "theDeluluLord", text: "bro see em? 😭", avatar: "#ff5722" },
  { user: "sigmaMain420", text: "it’s always ohio pathing 🔥", avatar: "#795548" },
  { user: "mogger.gamer", text: "mid? no wait that was actually tuff", avatar: "#3f51b5" },
  { user: "tuff.gremlin", text: "loot on ground… free dopamine", avatar: "#03a9f4", role: "member" },
  { user: "CrustyGod", text: "rope climb supremacy 🗿", avatar: "#9c27b0" },
  { user: "bombardiroKid36", text: "called it called it", avatar: "#4caf50" },
  { user: "ratio_demon", text: "LETS GOOO", avatar: "#e91e63" },
] };
const YOU_AT = 30, SLIDE_MS = 320, GLINT_MS = 900;

function setupPreview(preview) {
  const wrap = $("#sic"), canvas = wrap?.querySelector("canvas");
  if (!canvas) return;
  const src = preview?.lines?.length >= 3 ? preview : SAMPLE;
  let started = false;
  const start = () => {
    if (started) return;
    started = true; io?.disconnect();
    import("./chat-overlay.js").then(({ ChatOverlay }) => runPreview(ChatOverlay, src, wrap, canvas)).catch(() => { wrap.hidden = true; });
  };
  const io = "IntersectionObserver" in window
    ? new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) start(); }, { rootMargin: "240px 0px" }) : null;
  if (io) io.observe(wrap); else start();
  $("#cform").addEventListener("focusin", start, { once: true });
}

async function runPreview(ChatOverlay, src, wrap, canvas) {
  const text = $("#ctext"), name = $("#cname"), ctx = canvas.getContext("2d");
  const crowd = src.lines.map((l) => ({ name: l.user, role: ["member", "mod"].includes(l.role) ? l.role : "viewer", ...(HEX.test(l.avatar || "") ? { avatar: l.avatar } : {}) }));
  const messages = src.lines.map((l, i) => ({ t: 2 + i * 2, user: l.user, text: l.text, kind: "ai" }));
  const chat = { style: src.style, label: src.label, accent: HEX.test(src.accent || "") ? src.accent : "#a3ff12", crowd,
    messages: [...messages, { t: YOU_AT, user: "you", text: "typing…", kind: "real" }] };
  const ov = new ChatOverlay(chat, { ...(src.overlay || {}), layout: "landscape", side: "left", width: 1, top: 0, bottom: 1,
    margin: 0, radius: 0, animate: true, anim: "scroll", anim_ms: SLIDE_MS, timestamps: false, fade_top: true,
    label: "AI SLOP LIVECHAT", sublabel: "Preview · AI-generated" }); // a screenshot of the preview still says what it is
  const YOU = ov.msgs.length - 1;
  // colours: the panel behind the canvas is the renderer's own (the creator's skin), so its edge never shows; the
  // glint is the site's gold (app.css --gold). The "you" avatar is the renderer's real-viewer gold, as in a video.
  if (HEX.test(ov.o.panel_color || "")) wrap.style.background = ov.o.panel_color;
  const GOLD = getComputedStyle(document.documentElement).getPropertyValue("--gold").trim() || "#ffd666";
  const S = { shown: false, filled: false, raf: 0, t0: 0, glintAt: 0 };

  const size = () => {
    const dpr = Math.min(2, devicePixelRatio || 1), r = wrap.getBoundingClientRect();
    const W = Math.max(1, Math.round(r.width * dpr)), H = Math.max(1, Math.round(r.height * dpr));
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    ov.o.font_scale = (13.5 * dpr) * 1080 / ((ov.o.text_size || 21) * Math.min(W, H)); // ~13.5 CSS px, as on the watch page
    ov.resize(W, H, true);
  };
  // the "you" line, straight from the two inputs
  const sync = () => {
    const n = name.value.trim().slice(0, 22), m = text.value.trim(), row = ov.msgs[YOU], who = n || "you";
    if (row.user !== who) { ov.roles[who] = { name: who, role: "real", avatar: "#c99a1e" }; row.user = who; }
    row.text = m || "typing…";
    ov.rows.delete(YOU); // rows are cached by index: re-measure only this one
    return { has: !!(n || m), filled: !!m };
  };
  const paint = (t, glint) => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ov.draw(ctx, t);
    if (!(glint > 0)) return;
    // the landing glint: a gold wash and edge on the new line, fading out, so the eye finds it once
    const r = ov._row(YOU), y = ov.py + ov.areaY1 - r.height, s = ov.s;
    ctx.save();
    ctx.globalAlpha = 0.22 * glint; ctx.fillStyle = GOLD; ctx.fillRect(ov.px, y, ov.pw, r.height);
    ctx.globalAlpha = glint; ctx.fillRect(ov.px, y + 3 * s, Math.max(2, Math.round(3 * s)), r.height - 6 * s);
    ctx.restore();
  };
  const still = () => paint(S.shown ? YOU_AT + 5 : YOU_AT - 1, 0);
  // one short burst of frames per arrival, then nothing (no idle loop)
  const animate = (slide, glint) => {
    cancelAnimationFrame(S.raf);
    if (reduced()) { S.raf = 0; still(); return; }
    const now0 = performance.now();
    if (slide) S.t0 = now0;
    if (glint) S.glintAt = now0;
    const step = (now) => {
      const p = Math.min(1, (now - S.t0) / SLIDE_MS), k = S.glintAt ? 1 - (now - S.glintAt) / GLINT_MS : 0;
      paint(YOU_AT + p * (SLIDE_MS / 1000), k);
      S.raf = p < 1 || k > 0 ? requestAnimationFrame(step) : 0;
      if (!S.raf) S.glintAt = 0;
    };
    S.raf = requestAnimationFrame(step);
  };
  const update = () => {
    const { has, filled } = sync();
    const slide = has && !S.shown, glint = filled && !S.filled;
    S.shown = has; S.filled = filled;
    if (!has) { cancelAnimationFrame(S.raf); S.raf = 0; S.glintAt = 0; still(); }
    else if (slide || glint) animate(slide, glint);
    else if (!S.raf) still(); // in place, or the burst already running picks the change up
  };
  text.addEventListener("input", update);
  name.addEventListener("input", update);
  C.previewUpdate = update; // "Send another" clears the box from code
  await ov.ready();
  size();
  const first = sync();
  S.shown = first.has; S.filled = first.filled; // a remembered name is already there: no entrance for it
  still();
  new ResizeObserver(() => { size(); if (!S.raf) still(); }).observe(wrap);
  document.fonts?.addEventListener?.("loadingdone", () => { if (!S.raf) still(); });
}

// ---------------------------------------------------------------- proof of work
async function solve(token, bits) {
  const enc = new TextEncoder();
  for (let n = 0; ; n++) {
    const d = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(`${token}:${n}`)));
    let z = 0;
    for (const b of d) { if (b === 0) { z += 8; continue; } z += Math.clz32(b) - 24; break; }
    if (z >= bits) return String(n);
  }
}

// A challenge is good for one POST, and is spent as soon as the server verifies it, even when the comment is then
// refused (422 moderation, 503, 429...). So after any failed send we throw it away and fetch a fresh one.
function getChallenge() {
  C.challenge = null; C.solving = null;
  const p = C.fetching = (async () => {
    try {
      const ch = await api.challenge(handle);
      if (C.fetching !== p) return null; // superseded by a newer request
      C.challenge = ch; C.fetchedAt = Date.now();
      C.solving = solve(ch.token, ch.difficulty);
      return ch;
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) { $("#cform").hidden = true; $("#closed").hidden = false; }
      return null;
    } finally { if (C.fetching === p) C.fetching = null; }
  })();
  return p;
}

// ---------------------------------------------------------------- form
function wireForm() {
  const text = $("#ctext"), count = $("#ccount"), name = $("#cname");
  try { name.value = localStorage.getItem("slop_drop_name") || ""; } catch { /* */ }
  text.addEventListener("input", () => {
    count.textContent = `${text.value.length}/180`; count.classList.toggle("over", text.value.length > 180);
    if (text.value.trim() && text.getAttribute("aria-invalid") === "true") setFieldError(text, "");
  });
  name.addEventListener("input", () => { if (name.value.trim() && name.getAttribute("aria-invalid") === "true") setFieldError(name, ""); });
  $("#cform").addEventListener("submit", send);
  $("#again").addEventListener("click", () => {
    $("#sent").hidden = true; $("#cform").hidden = false; text.value = ""; count.textContent = "0/180"; C.previewUpdate?.(); text.focus();
  });
}

function showError(msg) { const el = $("#cerror"); el.textContent = msg; el.hidden = !msg; }

async function send(e) {
  e.preventDefault();
  const name = $("#cname").value.trim(), text = $("#ctext").value.trim();
  const form = $("#cform"), errors = [];
  const personal = (v) => /\S+@\S+\.\S+|\+?\d[\d\s-]{8,}\d/.test(v);
  if (!name) errors.push({ input: $("#cname"), msg: "Add a name for chat (anything, it doesn't have to be real)." });
  else if (personal(name)) errors.push({ input: $("#cname"), msg: "That looks like an email or phone number. Pick a nickname instead." });
  if (!text) errors.push({ input: $("#ctext"), msg: "Write a message first." });
  else if (personal(text)) errors.push({ input: $("#ctext"), msg: "Looks like an email or phone number. Please don't share personal info here." });
  showError("");
  if (errors.length) { showErrors(form, errors); return; }
  clearErrors(form);
  const btn = $("#csend");
  btn.disabled = true; btn.textContent = "Sending…";
  try {
    if (C.fetching) await C.fetching; // a fresh challenge is already on its way
    if (!C.challenge || Date.now() - C.fetchedAt > (C.challenge.expires_in || 600) * 1000 - 5000) await getChallenge();
    if (!C.challenge) throw new ApiError(503, "Comments are unavailable right now. Try again in a bit.");
    const token = C.challenge.token;
    const wait = (C.challenge.min_wait_ms || 0) - (Date.now() - C.fetchedAt);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait + 50));
    const nonce = await C.solving;
    C.challenge = null; // spent from here on, whatever the answer
    await api.postComment(handle, { name, text, post_id: C.postId || undefined, challenge: token, nonce, website: $("#website").value });
    try { localStorage.setItem("slop_drop_name", name); } catch { /* */ }
    $("#cform").hidden = true; $("#sent").hidden = false; $("#sent").querySelector("button").focus();
    getChallenge(); // one comment per challenge: get the next one ready
  } catch (err) {
    let msg = err instanceof ApiError ? err.friendly : "Couldn't send. Check your connection and try again.";
    if (err instanceof ApiError && err.status === 429 && !/full/i.test(err.message)) msg = "You're sending comments quickly. Take a breather and try again in a few minutes.";
    if (err instanceof ApiError && err.status === 400 && /slow/i.test(err.message)) msg = "Whoa, fast fingers. Wait a second and hit send again.";
    if (err instanceof ApiError && err.status === 403 && /drop box/i.test(err.message)) { $("#cform").hidden = true; $("#closed").hidden = false; msg = ""; }
    getChallenge(); // any error: the old challenge may be spent, so always start a new one before a retry
    showError(msg);
  } finally { btn.disabled = false; btn.textContent = "Send comment"; }
}
