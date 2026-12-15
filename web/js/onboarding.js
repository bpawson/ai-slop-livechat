// The workspace's empty stage, the 4-step flow bar, the "Finish setup" strip (Make + Community), the keyboard
// shortcuts dialog, and the small accessibility helpers the workspace shares (announcements, radio groups, undo toasts).
import * as ui from "./ui.js";
const { h, store } = ui;

// ---------------------------------------------------------------- a11y helpers
// Prefer the design system's versions (ui.js re-exports a11y.js); keep working with an older ui.js.
export const reducedMotion = () => { if (typeof ui.prefersReducedMotion === "function") return ui.prefersReducedMotion(); try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; } };
export const scrollBehavior = () => (reducedMotion() ? "auto" : "smooth");

// Polite screen-reader announcement. Uses ui.announce() when the design system provides one, else #ws-live.
let liveTimer = 0;
export function announce(msg, { assertive = false } = {}) {
  if (!msg) return;
  if (typeof ui.announce === "function") { try { ui.announce(msg, assertive ? "assertive" : "polite"); return; } catch { /* fall back */ } }
  let el = document.getElementById("ws-live");
  if (!el) { el = h("div.sr-only", { id: "ws-live", "aria-live": "polite", "aria-atomic": "true" }); document.body.append(el); }
  el.setAttribute("aria-live", assertive ? "assertive" : "polite");
  el.textContent = "";
  clearTimeout(liveTimer);
  liveTimer = setTimeout(() => { el.textContent = msg; }, 60); // re-set so the same text is read again
}

// Progress announcements that don't flood a screen reader: a new stage is always read; within a stage, at most
// every `every` ms and only when the percentage moved by `step` points.
export function progressAnnouncer({ every = 10000, step = 25 } = {}) {
  let stage = "", at = 0, pct = -100;
  return (label, frac = null) => {
    const key = String(label).replace(/[\d/%:.…·]+/g, "").trim();
    const p = frac == null ? null : Math.round(frac * 100);
    const now = performance.now();
    if (key !== stage) { stage = key; at = now; pct = p ?? -100; announce(label); return; }
    if (p != null && p - pct >= step && now - at >= every) { at = now; pct = p; announce(label); }
  };
}

// Single-choice group built from buttons: role=radiogroup on the host, role=radio + aria-checked on each item,
// one tab stop (roving tabindex), arrows / Home / End move and select (the APG radio pattern). Items carry
// data-key so focus survives a re-render. Call sync() after re-rendering or changing the selection.
export function radioGroup(host, { item = "[role=radio]" } = {}) {
  const items = () => [...host.querySelectorAll(item)].filter((b) => !b.hidden && !b.closest("[hidden]"));
  const sync = () => {
    const all = items(); if (!all.length) return;
    const on = all.find((b) => b.getAttribute("aria-checked") === "true") || all[0];
    all.forEach((b) => { b.tabIndex = b === on ? 0 : -1; });
  };
  host.addEventListener("keydown", (e) => {
    const all = items(), i = all.indexOf(e.target.closest(item));
    if (i < 0) return;
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    let j = null;
    if (d) j = (i + d + all.length) % all.length;
    else if (e.key === "Home") j = 0;
    else if (e.key === "End") j = all.length - 1;
    else if (e.key === " " || e.key === "Enter") { if (e.target.tagName !== "BUTTON") { e.preventDefault(); all[i].click(); } return; }
    if (j == null) return;
    e.preventDefault();
    const key = all[j].dataset.key;
    all[j].focus();
    if (all[j].getAttribute("aria-disabled") !== "true") all[j].click();
    // the click may have re-rendered the group: put focus back on the same choice
    const again = key ? host.querySelector(`${item}[data-key="${CSS.escape(key)}"]`) : null;
    if (again && document.activeElement !== again) again.focus();
    sync();
  });
  sync();
  return { sync };
}

// Toast with an Undo button (destructive actions that are cheap to take back); Ctrl+Z works too.
const toastHasActions = typeof ui.dismissAllToasts === "function"; // the design system's toast(msg, {action})
export function undoToast(msg, onUndo, ms = 10000) {
  const undo = () => { onUndo(); announce("Undone."); };
  if (toastHasActions) { ui.toast(msg, { kind: "info", timeout: ms, action: { label: "Undo", onClick: undo } }); return; }
  const btn = h("button.btn.sm", { type: "button", onclick: (e) => { undo(); e.currentTarget.closest(".toast")?.remove(); } }, "Undo");
  ui.toast(h("span.toast-undo", {}, h("span", {}, msg, " "), btn), "info", ms);
}

// Native <dialog> opened modally: focus trapped inside, returned to the opener on close.
export function openModal(dlg, focusEl = null) {
  if (typeof ui.showModal === "function") { ui.showModal(dlg, focusEl); return; }
  const back = document.activeElement;
  dlg.addEventListener("close", () => { if (back?.isConnected && typeof back.focus === "function") back.focus(); }, { once: true });
  dlg.showModal();
  (focusEl || dlg.querySelector("[autofocus]"))?.focus();
}

// Accessible confirm (the design system's dialog when present, else window.confirm). Resolves true/false.
export async function confirmAction(message, { title = "Are you sure?", confirmLabel = "Continue", danger = true } = {}) {
  if (typeof ui.confirmDialog === "function") return ui.confirmDialog(message, { title, confirmLabel, cancelLabel: "Cancel", danger });
  return window.confirm(message);
}

// Each step has its area colour + icon, so the flow reads at a glance (and matches the settings tabs).
export const STEPS = [
  { id: "pick", title: "Pick your video", icon: "pick", area: "editor" },
  { id: "look", title: "Crowd & look", icon: "palette", area: "look" },
  { id: "make", title: "Make the chat", icon: "sparkle", area: "ai" },
  { id: "finish", title: "Edit & export", icon: "export", area: "export" },
];

// The empty stage: one heading, the two ways in, and (for brand-new accounts) a quiet way into Easy setup.
// Call .showEasySetup(true) once we know the account is new; .reopen({title, file}) when a saved video is opened
// without its file (the stage then asks for that file, instead of a separate notice saying so).
export function emptyStage({ onPick, onSample }) {
  const alt = h("p.ws-start-alt", { hidden: true }, "New here? ",
    h("a", { href: "/start/" }, "Easy setup", h("span.sr-only", {}, " walks you through it"), ui.icon("arrow-right")));
  const title = h("h2", {}, "Give your video a live chat");
  const sub = h("p.ws-start-sub", {}, "Drop a video here, or pick one. It stays on your device.");
  const pick = h("button.btn.primary.lg", { type: "button", id: "pick-btn", onclick: onPick }, ui.icon("pick"), "Pick your video");
  const sample = h("button.btn.lg", { type: "button", id: "sample-btn", onclick: onSample }, ui.icon("play"), "Try the sample clip");
  const fine = h("p.ws-start-fine", {}, "MP4, MOV, WebM or MKV · the sample clip is free");
  const box = h("div.ws-start", {},
    h("div.ws-start-art", {}, ui.illustration("pick-video", { decorative: true, size: "sm", eager: true })),
    title, sub, h("div.ws-start-cta", {}, pick, sample), fine, alt);
  box.showEasySetup = (on) => { alt.hidden = !on || box.dataset.mode === "reopen"; };
  box.reopen = ({ name, file }) => {
    box.dataset.mode = "reopen";
    title.textContent = file ? `Pick “${file}” again` : "Pick the same video again";
    sub.textContent = `Your chat for “${name}” is saved. The video never left your device, so pick it again to preview and export.`;
    pick.replaceChildren(ui.icon("pick"), "Pick the video");
    sample.hidden = true; fine.hidden = true; alt.hidden = true;
  };
  return box;
}

// ---------------------------------------------------------------- shared copy + components (one source each)
// Make, Community and Easy setup say these things in exactly one way. Change the words here, not on the pages.
export const COPY = {
  realBadge: "Approved viewer comments join your chat with a ✅.",
  integrations: "Bring in comments from where your viewers already talk. Nothing reaches a video until you approve it.",
  teaser: "Tease your next video. The best guesses from viewers can show up in its chat.",
};
// One line per comment source: the Easy setup tiles and the Community integration cards both lead with it.
export const SOURCE_INFO = {
  dropbox: { name: "Drop page", line: "A link-in-bio page where viewers leave comments. No signup for them." },
  discord: { name: "Discord", line: "Viewers type /slop in your server." },
  youtube: { name: "YouTube comments", line: "Import public comments from one of your videos or Shorts." },
  paste: { name: "Paste or CSV", line: "Comments from anywhere, one per line." },
  webhook: { name: "Webhook", line: "Zapier, Make, n8n or a form on your site." },
};
// The line as nodes, with commands like /slop set in <code>.
export function sourceLine(key) {
  const text = SOURCE_INFO[key]?.line || "";
  return text.split(/(\/[a-z-]+)/).filter(Boolean).map((part) => (/^\/[a-z-]+$/.test(part) ? h("code", {}, part) : part));
}
// The one upgrade prompt: "<feature> is on Creator and Pro. See plans". Used in Make, Community and Easy setup.
export function planLock(text, { tag = "p" } = {}) {
  return h(`${tag}.plan-lock`, {}, ui.icon("lock"), h("span", {}, `${text} `, h("a", { href: "/pricing.html" }, "See plans")));
}

// ---------------------------------------------------------------- Easy setup progress (Make + Community)
// /start/ is the one onboarding path. Make and Community only show a small, dismissible "Finish setup" strip.
// Mirrors start.js isDone(): "account" is done once signed in and "done" is the summary, so 5 steps count.
const SETUP_STEPS = ["make", "channel", "community", "biolink", "first"];
export function setupProgress(r) {
  const st = r?.state || {}, f = r?.facts || {};
  const done = new Set(st.done || []), skipped = new Set(st.skipped || []);
  const isDone = {
    make: !!st.preset, channel: !!f.profile, community: done.has("community") || !!f.discord?.linked,
    biolink: done.has("biolink") || (f.open_posts || 0) > 0, first: done.has("first") || (f.jobs || 0) > 0,
  };
  const left = SETUP_STEPS.filter((s) => !isDone[s] && !skipped.has(s)).length;
  const started = !!(st.step || done.size || skipped.size || st.preset);
  return { finished: !!st.finished_at, left, started, jobs: f.jobs || 0, preset: st.preset || null };
}
// GET /api/setup once per page (null when the server has no setup API or it fails: then nothing is shown).
let setupReq = null;
export function loadSetup(api) {
  if (!setupReq) setupReq = (api?.setup ? api.setup().then(setupProgress) : Promise.reject(new Error("no setup api"))).catch(() => null);
  return setupReq;
}

const NUDGE_KEY = "slop_setup_nudge_hidden";
const nudgeHidden = (who) => { const v = store(NUDGE_KEY); return Array.isArray(v) && v.includes(who); };
// The strip itself. `host` is an empty element; it stays hidden unless setup is unfinished and not dismissed.
//   when(p) -> extra condition (e.g. Make leaves brand-new accounts to its empty state's Easy setup link)
export async function mountSetupNudge(host, { api, me, when = () => true } = {}) {
  if (!host || !me) return null;
  const who = String(me.user?.id ?? me.user?.email ?? "me");
  const p = await loadSetup(api);
  if (!p || p.finished || p.left <= 0 || nudgeHidden(who) || !when(p)) { host.hidden = true; return p; }
  const label = p.started ? "Finish setup" : "Easy setup";
  const count = `${p.left} step${p.left === 1 ? "" : "s"} left`;
  const close = h("button.btn.ghost.sm.icon-btn.setup-nudge-x", { type: "button", "aria-label": "Hide the setup reminder" }, ui.icon("close"));
  close.addEventListener("click", () => {
    const v = store(NUDGE_KEY); const list = Array.isArray(v) ? v : [];
    if (!list.includes(who)) list.push(who);
    store(NUDGE_KEY, list.slice(-20));
    host.hidden = true; host.replaceChildren();
    announce("Setup reminder hidden. Easy setup is still at /start/ whenever you want it.");
    document.getElementById("main")?.focus({ preventScroll: true });
  });
  host.className = "setup-nudge area-ai";
  host.setAttribute("role", "region");
  host.setAttribute("aria-label", "Setup reminder");
  host.replaceChildren(
    h("a.setup-nudge-link", { href: "/start/" }, h("span.setup-nudge-ico", { "aria-hidden": "true" }, ui.icon("sparkle")),
      h("b", {}, label), " ", h("span.setup-nudge-n", {}, `(${count})`), ui.icon("arrow-right")),
    close);
  host.hidden = false;
  return p;
}

// The flow bar above the stage: done / current / todo per step; clicking jumps there.
const FLOW_STATE = { done: "done", current: "current step", todo: "to do" };
export function flowBar(onGo) {
  const nav = h("nav.flow", { "aria-label": "Steps" },
    h("ol", {}, STEPS.map((s, i) => h(`li.area-${s.area}`, { "data-step": s.id }, h("button", { type: "button", onclick: () => onGo(s.id) },
      h("span.flow-ico", { "aria-hidden": "true" }, ui.icon(s.icon), h("span.flow-n", {}, i + 1)),
      h("span.flow-t", {}, s.title),
      h("span.sr-only.flow-st", {}, ", to do"))))));
  nav.update = (state) => { // state: {pick: "done"|"current"|"todo", ...}
    for (const li of nav.querySelectorAll("li")) {
      const st = state[li.dataset.step] || "todo";
      li.dataset.state = st;
      const b = li.querySelector("button");
      if (st === "current") b.setAttribute("aria-current", "step"); else b.removeAttribute("aria-current");
      li.querySelector(".flow-st").textContent = `, ${FLOW_STATE[st]}`;
      li.querySelector(".flow-n").replaceChildren(st === "done" ? ui.icon("check") : String(STEPS.findIndex((s) => s.id === li.dataset.step) + 1));
    }
  };
  return nav;
}

export const SHORTCUTS = [
  ["Playback", [["Space / K", "Play / pause"], ["J / L", "Back / forward 5 s"], ["← / →", "Back / forward 5 s (timeline focused; Shift for 1 s)"], ["PgUp / PgDn", "Forward / back 30 s (timeline focused)"], ["Home / End", "Start / end (on the timeline)"]]],
  ["Chat editor", [["E", "Open the editor"], ["N", "New message at the playhead"], ["P", "Pin the selected (or current) message"], ["Enter", "Edit the selected message"], ["Esc", "Cancel editing"], ["Del", "Delete the selected message (undoable)"], ["[ / ]", "Move it 0.5 s earlier / later"], ["↑ / ↓", "Previous / next message (in the list)"], ["Home / End", "First / last message (in the list)"], ["Ctrl+Z", "Undo"], ["Ctrl+Shift+Z / Ctrl+Y", "Redo"], ["Ctrl+S", "Save edits now"]]],
  ["Anywhere", [["?", "This list"]]],
];

let dlg = null;
export function showShortcuts() {
  if (!dlg) {
    dlg = h("dialog", { id: "keys-dlg", "aria-labelledby": "keys-title" },
      h("div.dlg-head", {}, h("h2", { id: "keys-title", style: { margin: 0 } }, "Keyboard shortcuts"),
        h("button.btn.ghost.sm.icon-btn", { type: "button", "aria-label": "Close", autofocus: true, onclick: () => dlg.close() }, ui.icon("close"))),
      h("div.dlg-body", {}, SHORTCUTS.map(([group, rows]) => h("section.keys", {}, h("h4", {}, group),
        h("dl", {}, rows.flatMap(([k, what]) => [h("dt", {}, k.split(" / ").flatMap((x, i) => [i ? " / " : null, h("kbd", {}, x)])), h("dd", {}, what)]))))),
      h("p.tiny.faint", { style: { padding: "0 18px 16px", margin: 0 } }, "Shortcuts are off while you type in a field."));
    document.body.append(dlg);
  }
  if (!dlg.open) openModal(dlg);
}
