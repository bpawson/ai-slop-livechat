// Home, "Put your real viewers in the chat" (#community): the real feature, working, both sides, in this page.
//
//   realViewers(document.getElementById("rv-demo"), { data, more, crowd: () => "brainrot" });
//
// 1 · the viewer: the drop page's form (web/c/index.html, js/drop.js): a name and a message, the same checks, the same
//     words. 2 · the creator: the Community queue (js/dashboard.js): each comment with the filter's verdict, Approve and
//     Reject, keys J K A R U while a comment has focus. 3 · the result: every approved comment woven into the chat by
//     the real overlay renderer (js/chat-overlay.js) at the moment it fits, with its gold ✅, and a mark on the clip's
//     timeline. 4 · settings: the sources (each links to its Help article), the plan's cap, approval (always on).
//
// Nothing is sent anywhere. The filter is the mic card's local blocklist (js/home-say.js, more.json "safe") standing
// in for the server's moderation; its answers are the server's own (server/app/community.py: refused, or queued with
// engine.GAME_TALK_NOTE). Placement is a small local stand-in for the engine's: a line about a kind of moment lands
// right after the clip's biggest moment of that kind, any other prediction right after the biggest moment, the rest
// near the start (help: "Where do real comments land in the chat?"). The demo data is the app demo's (js/api.js).
// The markup is in web/index.html (so the page never moves); this wires it and redraws the parts that change.

import { ChatOverlay } from "./chat-overlay.js";
import { blocklist } from "./home-say.js";
import { setFieldError, clearErrors } from "./form-errors.js";

const NAME_MAX = 22, TEXT_MAX = 180; // server/app/community.py NAME_MAX, TEXT_MAX
const GAME_NOTE = "flagged: violence (gaming?)"; // server/app/engine.py GAME_TALK_NOTE
const REFUSED = "That message can't be posted (no hate, sexual content, harassment or personal info, please).";
const UNCHECKED = "Couldn't check that text right now, try again shortly.";
const CAP = { free: 10, creator: 200, pro: Infinity }; // server/app/plans.py real_comments
const PLAN = { free: "Free", creator: "Creator", pro: "Pro" };
const PAID = ["discord", "youtube", "webhook"]; // plans.py integrations: Free has the drop box and paste
const NEEDS_BOX = ["discord", "webhook"]; // help: the drop box must be on for Discord and the webhook to accept messages
const SRC = { dropbox: ["Drop page", "globe"], paste: ["Paste / CSV", "paste"], replay: ["Premiere replay", "video"],
  discord: ["Discord", "server"], youtube: ["YouTube", "video-comments"], webhook: ["Webhook", "webhook"] };
const POST = "New video Friday: the amusement park run";
// the app demo's comments (js/api.js demoStore), plus help/technical's paste example; `ago` in minutes
const SEED = [
  { id: 3, name: "test_viewer_4", text: "please go to the amusement park this time", source: "dropbox", post: true, ago: 50, status: "approved" },
  { id: 9, name: "canyon_enjoyer", text: "more canyon fights please", source: "dropbox", post: true, ago: 2, note: GAME_NOTE },
  { id: 6, name: "discord_dan", text: "the boss has a second phase, calling it now", source: "discord", post: true, ago: 15 },
  { id: 2, name: "test_viewer_3", text: "stephanie the coach is gonna carry again lol", source: "dropbox", post: true, ago: 58 },
  { id: 7, name: "yt_regular", text: "this series is peak, don't stop", source: "youtube", ago: 10 },
  { id: 8, name: "form_fan", text: "hi from the newsletter form", source: "webhook", ago: 5 },
  { id: 10, name: "xX_sniper_Xx", text: "you are NOT landing that jump", source: "paste", ago: 1 },
];
// a Premiere's own chat replay: real lines at their own times in the clip (seconds from its start)
const REPLAY = [{ t: 4.2, name: "pasta_fan_99", text: "bet he misses the first shot 💀" }, { t: 30.6, name: "mod_dave", text: "chat be nice" }];
const START_ON = { dropbox: true, paste: false, replay: false, discord: true, youtube: false, webhook: false };
const PERSONAL = /\S+@\S+\.\S+|\+?\d[\d\s-]{8,}\d/; // js/drop.js: an email or a phone number
// game talk that the server's moderation flags for violence alone: queued with the note, never refused
const GAME = /\b(kill\w*|shoot\w*|shot|snip\w*|headshot\w*|murder\w*|fights?|elim\w*|destroy\w*|dead|die[ds]?|beam\w*|frag\w*|wipe[ds]?)\b/i;
const PRED = /\b(bet|calling it|called it|gonna|going to|will|predict\w*|i think|watch (?:him|this|me))\b/i;
// what a line is about -> the kind of moment it fits; the clip's moments are data.timing's events, by the same words
const ABOUT = [["high", /\b(high ?ground|height|zone)\b/i],
  ["elim", /\b(kill\w*|elim\w*|shotgun|clutch|win\w*|wipe\w*|fights?|knock\w*|frag\w*|carry|dead)\b/i],
  ["hit", /\b(shield\w*|crack\w*|damage|hit\w*|shot|shoot\w*|beam\w*)\b/i]];
const KIND = (txt) => (/high ground/i.test(txt) ? "high" : /eliminat/i.test(txt) ? "elim" : /shield|crack|shoot/i.test(txt) ? "hit" : null);
const LABEL = { high: "the high ground", elim: "the elimination", hit: "the shield crack" };
const GOLD_AVATAR = "#c99a1e"; // the renderer's real-viewer gold (js/drop.js)

const reducedNow = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "reduce";
const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const ico = (n) => `<svg class="ico" aria-hidden="true"><use href="assets/icons.svg#i-${n}"/></svg>`;
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
// control characters, zero-width and bidi marks out, spaces collapsed, cut to the limit (server: engine.clean_text)
const tidy = (s, n) => [...String(s ?? "").normalize("NFC").replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, " ")
  .replace(/\s+/g, " ").trim()].slice(0, n).join("").trim();
const ago = (m) => (m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`);

export function realViewers(root, { data, more, crowd }) {
  if (!root || root.dataset.wired) return null;
  root.dataset.wired = "1";
  const $ = (id) => root.querySelector(`#${id}`);
  const clip = data.clip, T = data.timing;
  const hypeAt = (t) => (T.hype.find((x) => x[0] === t) || [t, 0])[1];
  const moments = T.events.filter(([t]) => t > clip.start && t < clip.start + clip.len)
    .map(([t, txt]) => ({ t: t - clip.start, at: t, kind: KIND(txt), hype: hypeAt(t) })).filter((m) => m.kind);
  const big = moments.reduce((b, m) => (!b || m.hype > b.hype ? m : b), null);
  const checking = Promise.resolve(more?.()).then((m) => blocklist(m?.safe)).catch(() => null);
  const live = $("rvLive"), form = $("rvForm"), nameIn = $("rvName"), textIn = $("rvText"), count = $("rvCount"), send = $("rvSend");
  const q = $("rvQ"), log = $("rvLog"), track = $("rvTrack");
  const DEFAULTS = { name: nameIn.value, text: textIn.value };
  let S, sayT = 0;

  const fresh = () => ({ plan: "creator", on: { ...START_ON }, list: SEED.map((c) => ({ ...c, status: c.status || "pending" })),
    order: SEED.filter((c) => c.status === "approved").map((c) => c.id), next: 100, last: null, flash: null });
  const say = (msg) => { clearTimeout(sayT); live.textContent = ""; sayT = setTimeout(() => { live.textContent = msg; }, 60); };
  const allowed = (src) => S.plan !== "free" || !PAID.includes(src);
  const flowing = (src) => S.on[src] && allowed(src) && (!NEEDS_BOX.includes(src) || S.on.dropbox);
  const shown = (c) => c.mine || c.touched || (c.status === "pending" && flowing(c.source));
  const byId = (id) => S.list.find((c) => c.id === id);

  // ---------- placement: the moment each approved comment fits, and the plan's cap ----------
  function place(text, taken) {
    const kind = ABOUT.find(([, rx]) => rx.test(text))?.[0], pred = PRED.test(text);
    const same = moments.filter((m) => m.kind === kind);
    const m = same.length ? same.reduce((b, x) => (x.hype > b.hype ? x : b)) : pred ? big : null;
    let t = m ? m.t + 1.4 : 2.6;
    while (taken.some((x) => Math.abs(x - t) < 1.6)) t += 1.6;
    const why = !m ? "near the start: general hype" : `right after ${LABEL[m.kind]} at ${mmss(m.at)}` + (kind && pred ? ": the prediction came true" : "");
    return { t: Math.min(t, clip.len - 0.5), why };
  }
  // queue comments first (in the order you approved them), then the Premiere replay, up to the plan's cap
  function weave() {
    const cap = CAP[S.plan], out = [], taken = S.on.replay ? REPLAY.map((r) => r.t) : [];
    for (const c of S.list) c.at = null;
    for (const id of S.order) {
      const c = byId(id);
      if (!c || c.status !== "approved" || out.length >= cap) continue;
      c.at = place(c.text, taken); taken.push(c.at.t);
      out.push({ id: c.id, t: c.at.t, user: c.name, text: c.text, why: c.at.why, src: c.source });
    }
    if (S.on.replay) for (const r of REPLAY) if (out.length < cap) out.push({ id: `r-${r.t}`, t: r.t, user: r.name, text: r.text, why: "its own timestamp, from your Premiere", src: "replay" });
    return out.sort((a, b) => a.t - b.t);
  }

  // ---------- 1 · the viewer's drop page ----------
  const counter = () => { const n = [...textIn.value].length; count.textContent = `${n}/${TEXT_MAX}`; count.classList.toggle("over", n > TEXT_MAX); };
  textIn.addEventListener("input", () => { counter(); if (textIn.value.trim() && textIn.getAttribute("aria-invalid") === "true") setFieldError(textIn, ""); });
  nameIn.addEventListener("input", () => { if (nameIn.value.trim() && nameIn.getAttribute("aria-invalid") === "true") setFieldError(nameIn, ""); });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (send.getAttribute("aria-busy") === "true") return;
    const name = tidy(nameIn.value, NAME_MAX), text = tidy(textIn.value, TEXT_MAX), errors = [];
    if (!name) errors.push([nameIn, "Add a name for chat (anything, it doesn't have to be real)."]);
    else if (PERSONAL.test(name)) errors.push([nameIn, "That looks like an email or phone number. Pick a nickname instead."]);
    if (!text) errors.push([textIn, "Write a message first."]);
    else if (PERSONAL.test(text)) errors.push([textIn, "Looks like an email or phone number. Please don't share personal info here."]);
    clearErrors(form);
    if (errors.length) {
      errors.forEach(([el, msg]) => setFieldError(el, msg));
      errors[0][0].focus();
      say(errors.length > 1 ? `${errors.length} things to fix: ${errors.map((x) => x[1]).join(" ")}` : errors[0][1]);
      return;
    }
    send.setAttribute("aria-busy", "true"); // (not disabled: focus stays on it)
    // the real page waits for its proof-of-work and the moderation check; here, the local filter and a short beat
    const [check] = await Promise.all([checking, new Promise((r) => setTimeout(r, 650))]);
    send.removeAttribute("aria-busy");
    if (!check) { setFieldError(textIn, UNCHECKED); textIn.focus(); say(UNCHECKED); return; }
    if (check(`${name}: ${text}`) === "block") { // refused: it never reaches the creator's queue
      setFieldError(textIn, REFUSED); textIn.focus(); textIn.select();
      say(`${REFUSED} The filter refused it, so it never reaches the creator.`);
      return;
    }
    const c = { id: S.next++, name, text, source: "dropbox", post: true, ago: 0, status: "pending", mine: true, note: GAME.test(text) ? GAME_NOTE : null };
    S.list.unshift(c); S.flash = c.id;
    renderQueue();
    form.hidden = true; $("rvSent").hidden = false;
    $("rvSentWhy").textContent = c.note ? `The filter passed it with a note for the creator: ${GAME_NOTE}.` : "It passed the filter and waits in the creator's queue.";
    $("rvToQueue").focus();
    say(`Sent. ${c.note ? `The filter queued it with a note for the creator: ${GAME_NOTE}.` : "It passed the filter."} It's waiting in the creator's queue.`);
  });
  $("rvAgain").addEventListener("click", () => {
    $("rvSent").hidden = true; form.hidden = !S.on.dropbox; textIn.value = ""; counter(); textIn.focus();
  });
  $("rvToQueue").addEventListener("click", () => {
    const mine = S.list.find((c) => c.mine && c.status === "pending");
    const btn = mine && q.querySelector(`.rv-row[data-id="${mine.id}"] [data-act="approve"]`);
    if (!btn) return;
    btn.closest(".rv-row").scrollIntoView({ block: "nearest", behavior: reducedNow() ? "instant" : "smooth" });
    btn.focus({ preventScroll: true });
  });
  function renderViewer() {
    $("rvClosed").hidden = S.on.dropbox;
    if (!S.on.dropbox) { form.hidden = true; $("rvSent").hidden = true; } else if ($("rvSent").hidden) form.hidden = false;
  }

  // ---------- 2 · the creator's queue ----------
  const badgeSrc = (src) => `<span class="badge src">${ico(SRC[src][1])}${SRC[src][0]}</span>`;
  function rowHTML(c) {
    const who = esc(c.name);
    const verdict = c.note ? `<span class="badge warn">${ico("info")}${esc(c.note)}</span>` : `<span class="badge ok">${ico("shield")}Filter: passed</span>`;
    const meta = `<span class="rv-name">${who}</span>${badgeSrc(c.source)}`;
    if (c.status === "pending") {
      return `<li class="rv-row${S.flash === c.id ? " is-new" : ""}" data-id="${c.id}"><div class="rv-meta">${meta}${verdict}<span class="rv-ago">${c.mine ? "you, just now" : ago(c.ago)}</span></div>` +
        `<p class="rv-text">${esc(c.text)}</p><p class="rv-on">${c.post ? `on “${POST}”` : "general"}</p>` +
        `<div class="rv-acts"><button class="btn sm approve" type="button" data-act="approve" aria-label="Approve comment from ${who}">${ico("check")}Approve</button>` +
        `<button class="btn sm" type="button" data-act="reject" aria-label="Reject comment from ${who}">${ico("close")}Reject</button></div></li>`;
    }
    const ok = c.status === "approved";
    const state = !ok ? `<span class="badge bad">${ico("close")}Rejected</span><span class="rv-ago">not used</span>`
      : c.at ? `<span class="badge ok">${ico("check")}Approved</span><span class="rv-at">in the chat at ${mmss(clip.start + c.at.t)}</span>`
        : `<span class="badge ok">${ico("check")}Approved</span><span class="rv-ago">in the pile: this chat is at its ${CAP[S.plan]}</span>`;
    return `<li class="rv-row is-done" data-id="${c.id}"><div class="rv-meta">${meta}${state}</div><p class="rv-text">${esc(c.text)}</p>` +
      `<div class="rv-acts">${ok && c.at ? `<button class="btn sm" type="button" data-act="show" aria-label="Show in chat: ${who}'s comment">${ico("eye")}Show in chat</button>` : ""}` +
      `<button class="btn sm ghost" type="button" data-act="undo" aria-label="Undo: put ${who}'s comment back to pending">${ico("refresh")}Undo</button></div></li>`;
  }
  function renderQueue() {
    const rows = S.list.filter(shown).sort((a, b) => a.ago - b.ago || b.id - a.id);
    const pending = rows.filter((c) => c.status === "pending").length;
    q.innerHTML = rows.length ? rows.map(rowHTML).join("")
      : `<li class="rv-empty">Nothing waiting. Turn a source on below, or send a comment from the drop page.</li>`;
    S.flash = null;
    $("rvNPending").textContent = pending;
    $("rvNApproved").textContent = S.list.filter((c) => c.status === "approved").length;
    $("rvNRejected").textContent = S.list.filter((c) => c.status === "rejected").length;
    return pending;
  }
  function nextPending(fromId) { // the pending row after this one, else the one before it
    const rows = [...q.querySelectorAll(".rv-row")], i = rows.findIndex((r) => +r.dataset.id === fromId);
    const isP = (r) => r && !r.classList.contains("is-done") && +r.dataset.id !== fromId;
    return rows.slice(i + 1).find(isP) || rows.slice(0, Math.max(0, i)).reverse().find(isP) || null;
  }
  function decide(id, action) {
    const c = byId(id);
    if (!c) return;
    if (c.status !== "pending") { say(`Already ${c.status}. Press U or Undo to put it back.`); return; }
    const from = q.querySelector(`.rv-row[data-id="${id}"]`)?.getBoundingClientRect();
    const next = nextPending(id)?.dataset.id;
    c.status = action === "approve" ? "approved" : "rejected"; c.touched = true; S.last = id;
    if (action === "approve") S.order = [...S.order.filter((x) => x !== id), id];
    renderAll();
    const left = S.list.filter((x) => shown(x) && x.status === "pending").length, still = left ? `${left} still pending.` : "Nothing left to review.";
    // focus moves on to the next comment waiting (as in the real queue); with none left, to what just happened
    const target = next ? q.querySelector(`.rv-row[data-id="${next}"] [data-act="approve"]`)
      : action === "approve" && c.at ? log.querySelector(`[data-show="${id}"]`) : q.querySelector(`.rv-row[data-id="${id}"] [data-act="undo"]`);
    target?.focus({ preventScroll: !next });
    if (action === "reject") { say(`Rejected ${c.name}'s comment. It won't be used. ${still}`); return; }
    if (!c.at) { say(`Approved ${c.name}'s comment. This chat is at its ${CAP[S.plan]}, so it waits in your pile for the next video. ${still}`); return; }
    say(`Approved. ${c.name}'s comment lands at ${mmss(clip.start + c.at.t)}, ${c.at.why}, with a ✅. ${still}`);
    land(c, from);
  }
  function undo(id) {
    const c = byId(id ?? S.last);
    if (!c || c.status === "pending") { say("Nothing to undo."); return; }
    c.status = "pending"; S.order = S.order.filter((x) => x !== c.id); S.last = null;
    renderAll(); chat.rest();
    q.querySelector(`.rv-row[data-id="${c.id}"] [data-act="approve"]`)?.focus();
    say(`Undone: ${c.name}'s comment is back to pending.`);
  }
  q.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-act]"), id = +b?.closest(".rv-row")?.dataset.id;
    if (!b || !id) return;
    if (b.dataset.act === "undo") undo(id);
    else if (b.dataset.act === "show") showComment(id);
    else decide(id, b.dataset.act);
  });
  // keys while a comment has focus (the real queue's): J/K or the arrows move, A approves, R rejects, U undoes
  q.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const row = e.target.closest(".rv-row");
    if (!row) return;
    const rows = [...q.querySelectorAll(".rv-row")], i = rows.indexOf(row), k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const go = (j) => rows[Math.max(0, Math.min(rows.length - 1, j))]?.querySelector("button")?.focus();
    const act = { j: () => go(i + 1), ArrowDown: () => go(i + 1), k: () => go(i - 1), ArrowUp: () => go(i - 1), Home: () => go(0), End: () => go(rows.length - 1),
      a: () => decide(+row.dataset.id, "approve"), r: () => decide(+row.dataset.id, "reject"), u: () => undo() }[k];
    if (act) { e.preventDefault(); act(); }
  });

  // ---------- 3 · the chat: the real renderer, the timeline, the list of what landed ----------
  const chat = (() => {
    const screen = root.querySelector(".rv-screen"), canvas = screen.querySelector("canvas"), g = canvas.getContext("2d"), tc = $("rvTc");
    const head = track.querySelector(".rv-ph");
    let ov = null, key = "", view = { t: 8, id: null, a: 0 }, raf = 0, onScreen = false, waiting = null;
    const GOLD = getComputedStyle(root).getPropertyValue("--area-real").trim() || "#ffcf5d";
    function size() {
      if (!ov) return;
      const dpr = Math.min(2, devicePixelRatio || 1), r = screen.getBoundingClientRect();
      const W = Math.max(1, Math.round(r.width * dpr)), H = Math.max(1, Math.round(r.height * dpr));
      if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
      const px = r.width < 420 ? 13.5 : 14; // CSS px, as on the drop page's preview
      ov.o.font_scale = (px * dpr) * 1080 / ((ov.o.text_size || 21) * Math.min(W, H));
      ov.resize(W, H, true);
    }
    function set(real) {
      const style = data.styles[crowd?.()] ? crowd() : "brainrot", st = data.styles[style], k = style + JSON.stringify(real.map((r) => [r.id, r.t]));
      if (k === key && ov) return;
      key = k;
      const names = [...new Set(real.map((r) => r.user))];
      ov = new ChatOverlay({ style, label: st.label, accent: st.accent,
        crowd: [...st.hero.crowd.filter((u) => !names.includes(u.name)), ...names.map((n) => ({ name: n, role: "real", avatar: GOLD_AVATAR }))],
        messages: [...st.hero.messages.filter((m) => m.kind !== "real"), ...real.map((r) => ({ t: r.t, user: r.user, text: r.text, kind: "real", rv: r.id }))] },
      { skin: "replay", layout: "landscape", side: "left", width: 1, top: 0, bottom: 1, margin: 0, radius: 0, timestamps: false, fade_top: true,
        animate: !reducedNow(), anim: "scroll", anim_ms: 320 });
      size();
      const o = ov;
      ov.ready().then(() => { if (o === ov) { size(); paint(view.t, view.id, view.a); } });
    }
    // where row k sits at time t (null when it's off the panel)
    function rowAt(t, k) {
      const n = ov.count(t);
      if (k < 0 || k >= n) return null;
      const ah = ov.areaY1 - ov.areaY0, [off] = ov._anim(t, n);
      let y = ah + off;
      for (let i = n - 1; i >= k; i--) y -= ov._row(i).height;
      const h = ov._row(k).height;
      return y + h > 0 ? { y: ov.py + ov.areaY0 + y, h } : null;
    }
    function paint(t, id, a) {
      if (!ov || !ov.W) return;
      g.clearRect(0, 0, canvas.width, canvas.height);
      ov.draw(g, t);
      const k = id == null ? -1 : ov.msgs.findIndex((m) => m.rv === id), r = a > 0 && rowAt(t, k);
      if (r) { // the landed line: a gold wash and edge, so the eye finds it
        const s = ov.s;
        g.save(); g.beginPath(); g.rect(ov.px, ov.py + ov.areaY0, ov.pw, ov.areaY1 - ov.areaY0); g.clip();
        g.globalAlpha = 0.2 * a; g.fillStyle = GOLD; g.fillRect(ov.px, r.y, ov.pw, r.h);
        g.globalAlpha = Math.min(1, a * 1.4); g.fillRect(ov.px, r.y + 3 * s, Math.max(2, Math.round(3 * s)), r.h - 6 * s);
        g.restore();
      }
      tc.textContent = mmss(clip.start + t);
      head.style.left = `${(t / clip.len * 100).toFixed(2)}%`;
    }
    const stop = () => { cancelAnimationFrame(raf); raf = 0; track.classList.remove("playing"); };
    function show(t, id) { stop(); view = { t, id, a: id == null ? 0 : 0.7 }; paint(t, id, view.a); }
    // the landing: chat runs into the moment in real time, the line arrives and glints, then the panel holds on it
    function play(at, id) {
      stop();
      if (reducedNow()) { show(at + 1.2, id); return; }
      const from = Math.max(0, at - 3.2), to = Math.min(clip.len, at + 1.8), t0 = performance.now();
      track.classList.add("playing");
      const step = (now) => {
        const t = Math.min(to, from + (now - t0) / 1000), since = t - at;
        const a = since < 0 ? 0 : since < 0.35 ? since / 0.35 : Math.max(0.7, 1 - (since - 0.35) * 0.3);
        view = { t, id, a }; paint(t, id, a);
        raf = t < to ? requestAnimationFrame(step) : 0;
        if (!raf) track.classList.remove("playing");
      };
      raf = requestAnimationFrame(step);
    }
    // on a phone the chat may be off screen when you approve: the landing waits until it's in view
    function land(at, id) {
      if (onScreen || reducedNow()) { waiting = null; play(at, id); return; }
      waiting = () => play(at, id);
      show(Math.max(0, at - 3.2), null);
    }
    function rest() { // after an undo or a setting: hold where it was, without a line that may be gone
      const real = weave();
      if (view.id != null && !real.some((r) => r.id === view.id)) view = { t: view.t, id: null, a: 0 };
      if (!raf) paint(view.t, view.id, view.a);
    }
    new IntersectionObserver(([e]) => {
      onScreen = e.isIntersecting;
      if (onScreen && waiting) { const w = waiting; waiting = null; w(); }
    }, { threshold: 0.6 }).observe(screen);
    let rw = 0;
    new ResizeObserver(() => { const w = screen.getBoundingClientRect().width; if (w && Math.abs(w - rw) > 1) { rw = w; size(); if (!raf) paint(view.t, view.id, view.a); } }).observe(screen);
    document.fonts?.addEventListener?.("loadingdone", () => { if (!raf) paint(view.t, view.id, view.a); });
    return { set, show, land, rest, get view() { return view; } };
  })();
  function renderChat() {
    const real = weave();
    chat.set(real);
    // the timeline: the clip's moments, and a gold mark where each real message landed
    track.querySelectorAll(".rv-mo, .rv-mk").forEach((x) => x.remove());
    for (const m of moments) track.insertAdjacentHTML("beforeend", `<i class="rv-mo" style="left:${(m.t / clip.len * 100).toFixed(2)}%"></i>`);
    for (const r of real) track.insertAdjacentHTML("beforeend", `<i class="rv-mk${r.src === "replay" ? " replay" : ""}" data-id="${r.id}" style="left:${(r.t / clip.len * 100).toFixed(2)}%"></i>`);
    $("rvLogN").textContent = real.length;
    log.innerHTML = real.length ? real.map((r) => `<li><button class="rv-log-row" type="button" data-show="${r.id}"><span class="sr-only">Show in the chat: </span>` +
      `<span class="rv-log-t">${mmss(clip.start + r.t)}</span><span class="rv-log-who">${esc(r.user)} ✅</span><span class="rv-log-why">${esc(r.why)}</span>${badgeSrc(r.src)}</button></li>`).join("")
      : `<li class="rv-empty">No real messages yet. Approve a comment and it lands here, at the moment it fits.</li>`;
    const cap = CAP[S.plan], n = real.length;
    $("rvCap").textContent = cap === Infinity ? `${n} in this chat · no cap on Pro` : `${n} of ${cap} in this chat`;
    $("rvCapBar").style.setProperty("--f", cap === Infinity ? "0" : Math.min(1, n / cap).toFixed(3));
    return real;
  }
  function showComment(id) {
    const r = weave().find((x) => String(x.id) === String(id));
    if (!r) return;
    root.querySelector(".rv-screen").scrollIntoView({ block: "nearest", behavior: reducedNow() ? "instant" : "smooth" });
    chat.show(Math.min(clip.len, r.t + 1.2), r.id);
    say(`Showing the chat at ${mmss(clip.start + r.t)}: ${r.user} ✅, ${r.why}.`);
  }
  log.addEventListener("click", (e) => { const b = e.target.closest("[data-show]"); if (b) showComment(/^\d+$/.test(b.dataset.show) ? +b.dataset.show : b.dataset.show); });
  // the approved line flies from its row into the chat (only when both are on screen, never with reduced motion)
  function land(c, from) {
    const at = c.at.t, screen = root.querySelector(".rv-screen").getBoundingClientRect();
    track.querySelector(`.rv-mk[data-id="${c.id}"]`)?.classList.add("new");
    const vis = (r) => r && r.bottom > 0 && r.top < innerHeight;
    if (reducedNow() || !vis(from) || !vis(screen)) { chat.land(at, c.id); return; }
    const fly = document.createElement("div");
    fly.className = "rv-fly"; fly.setAttribute("aria-hidden", "true");
    fly.innerHTML = `<b>${esc(c.name)} ✅</b>${esc(c.text)}`;
    const w = Math.min(from.width, screen.width - 24);
    Object.assign(fly.style, { left: `${from.left}px`, top: `${from.top + 8}px`, width: `${w}px` });
    document.body.append(fly);
    const dx = screen.left + 12 - from.left, dy = screen.bottom - 64 - (from.top + 8);
    const a = fly.animate([{ transform: "translate(0, 0) scale(1)", opacity: 1 }, { transform: `translate(${dx}px, ${dy}px) scale(.82)`, opacity: 1, offset: 0.8 },
      { transform: `translate(${dx}px, ${dy + 10}px) scale(.8)`, opacity: 0 }], { duration: 640, easing: "cubic-bezier(.16, 1, .3, 1)" });
    chat.land(at, c.id);
    a.finished.catch(() => {}).then(() => fly.remove());
  }

  // ---------- 4 · settings ----------
  const srcRows = [...root.querySelectorAll(".rv-src > li[data-src]")];
  function renderSettings() {
    for (const li of srcRows) {
      const src = li.dataset.src, box = li.querySelector("input"), st = li.querySelector(".rv-src-st"), ok = allowed(src);
      box.checked = S.on[src] && ok; box.disabled = !ok;
      li.classList.toggle("is-locked", !ok);
      const n = src === "replay" ? (S.on.replay ? REPLAY.length : 0) : S.list.filter((c) => c.source === src && c.status === "pending" && shown(c)).length;
      let txt, kind;
      if (!ok) { txt = "Creator and Pro"; kind = "lock"; }
      else if (!S.on[src]) { txt = "Off"; kind = "off"; }
      else if (NEEDS_BOX.includes(src) && !S.on.dropbox) { txt = "Paused: drop page off"; kind = "pause"; }
      else if (src === "replay") { txt = `On · ${plural(n, "line")} in the chat`; kind = "on"; }
      else { txt = `On · ${n} waiting`; kind = "on"; }
      st.textContent = txt; st.dataset.st = kind;
    }
    planBtns.forEach((b) => { const on = b.dataset.plan === S.plan; b.setAttribute("aria-checked", String(on)); b.tabIndex = on ? 0 : -1; });
  }
  srcRows.forEach((li) => li.querySelector("input").addEventListener("change", (e) => {
    const src = li.dataset.src, on = e.target.checked, [label] = SRC[src];
    S.on[src] = on;
    renderAll(); chat.rest();
    if (src === "replay") { say(on ? `Premiere replay on: ${plural(REPLAY.length, "line")} from your Premiere's own chat join at their own timestamps.` : "Premiere replay off: its lines left the chat."); return; }
    if (src === "dropbox") { say(on ? "Drop page on: viewers can leave comments again." : "Drop page off: the page shows that comments are closed. Discord and the webhook pause too."); return; }
    const n = S.list.filter((c) => c.source === src && c.status === "pending" && shown(c)).length;
    say(on ? `${label} on${flowing(src) ? `: ${plural(n, "comment")} came into the queue.` : ", but paused until the drop page is on."}` : `${label} off: nothing new comes in from it.`);
  }));
  // a radio group of buttons (the app's .seg): one tab stop, the arrows (and Home / End) move and choose
  const planBtns = [...root.querySelectorAll(".rv-plan [role=radio]")];
  root.querySelector(".rv-plan").addEventListener("keydown", (e) => {
    const i = planBtns.indexOf(e.target), d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    const j = i < 0 ? null : d ? (i + d + planBtns.length) % planBtns.length : e.key === "Home" ? 0 : e.key === "End" ? planBtns.length - 1 : null;
    if (j == null) return;
    e.preventDefault(); planBtns[j].focus(); planBtns[j].click();
  });
  planBtns.forEach((b) => b.addEventListener("click", () => {
    if (S.plan === b.dataset.plan) return;
    S.plan = b.dataset.plan;
    renderAll(); chat.rest();
    const cap = CAP[S.plan];
    say(`${PLAN[S.plan]}: ${S.plan === "free" ? "the drop page, paste or CSV and Premiere replay" : "every source"}. ` +
      `${cap === Infinity ? "No cap on real ✅ messages in one chat." : `Up to ${cap} real ✅ messages in one chat.`}`);
  }));
  $("rvReset").addEventListener("click", () => {
    S = fresh();
    clearErrors(form); nameIn.value = DEFAULTS.name; textIn.value = DEFAULTS.text; counter();
    $("rvSent").hidden = true; form.hidden = false;
    renderAll(); chat.show(8, null);
    say("Demo reset.");
  });

  function renderAll() { renderViewer(); renderChat(); renderQueue(); renderSettings(); } // the chat first: it places each approved comment, and the rows show where
  S = fresh();
  counter();
  renderAll();
  chat.show(8, null);
  root.classList.add("is-live");
  return { get state() { return S; }, decide, undo };
}
