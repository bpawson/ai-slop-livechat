// Creator workspace: pick a local video, tune, analyse (extract + upload), generate, restyle, export.
import { api, DEMO, ApiError, toServerSettings, DEMO_STYLES, demoChatFile } from "./api.js";
import { ChatOverlay, DEFAULT_OVERLAY, SKINS, applySkin, attachToVideo, resolveOverlay } from "./chat-overlay.js";
import { skinThumb } from "./look-gallery.js";
import { $, $$, h, toast, toastError, fmtTime, fmtMin, fmtBytes, renderHeader, getMe, signInForm, initTabs, store, setAccount, PLAN_NAMES,
  icon, illustration, hydrateIcons, statChip, slopTyping } from "./ui.js";
import * as extract from "./extract.js";
import * as exporter from "./export.js";
import { OVERLAY_PRESETS, CONTENT_PRESETS } from "./overlay-presets.js";
import { ChatEditor } from "./chat-editor.js";
import { editorApi, localEditorApi } from "./api-editor.js";
import { ShortsPanel } from "./shorts.js";
import { emptyStage, flowBar, mountSetupNudge, loadSetup, planLock, COPY, showShortcuts, announce, progressAnnouncer, radioGroup, undoToast, openModal, scrollBehavior, confirmAction } from "./onboarding.js";
import { openPublishDialog } from "./publish.js";
import { thinkSteps } from "./make-think.js";
import { castSheet } from "./make-regulars.js";
import { storyStrip } from "./make-timeline.js";
import { goLive } from "./make-live.js";
import { roomPreview } from "./make-room.js";
import { makeTour } from "./make-tour.js";

// ---------------------------------------------------------------- state
const CHAT_DEFAULTS = { density: 1, filler: 1, reaction_delay: 1.4, typing_cps: 7, stream_delay: 0, spam_waves: true, streamer: "", pronouns: "", extra: "" };
// The room (chat engine v2). Engine defaults (slopchat/settings.py); each crowd's style "defaults" overrides the first
// five, so they're only stored (and sent) once you change them: an untouched control keeps following the crowd.
const ROOM_DEFAULTS = { audience: "medium", regulars: 0.5, humor: 0.6, wordiness: 0.25, helpfulness: 0.3, callbacks: true, arcs: true, events: "all", language: "auto", safety: "standard", names: "anyone" };
const ROOM_KEYS = Object.keys(ROOM_DEFAULTS), CROWD_ROOM_KEYS = ["audience", "regulars", "humor", "wordiness", "helpfulness"];
// slopchat/generate.py AUDIENCE (viewers, chatters) and room_note (what each size is like)
const AUDIENCES = [
  { id: "tiny", name: "Tiny", viewers: "~8", chatters: 8, dots: 2, eff: "Calm: chat talks to you by name and notices everyone. No spam walls." },
  { id: "small", name: "Small", viewers: "~40", chatters: 15, dots: 4, eff: "Chat talks to you and to each other. Hardly any spam." },
  { id: "medium", name: "Medium", viewers: "~200", chatters: 30, dots: 7, eff: "The classic mix: reactions, replies, a spam wave on big moments." },
  { id: "big", name: "Big", viewers: "~2k", chatters: 45, dots: 11, eff: "Fast and short: long lines get buried, spam walls on big moments." },
  { id: "huge", name: "Huge", viewers: "~20k", chatters: 60, dots: 17, eff: "Loud and fast: short lines, and spam walls drown the peaks." },
];
// "Crowd size: N chatters" was absolute; it's now a multiplier on the audience preset. An old saved value becomes the
// audience with that many chatters, and is never sent again.
function loadChatSettings() {
  const saved = { ...(store("slop_chat") || {}) };
  if ("crowd_size" in saved) {
    const n = +saved.crowd_size;
    if (!("audience" in saved) && Number.isFinite(n) && n !== 30) saved.audience = AUDIENCES.reduce((a, b) => (Math.abs(b.chatters - n) < Math.abs(a.chatters - n) ? b : a)).id;
    delete saved.crowd_size;
  }
  return { ...CHAT_DEFAULTS, ...saved };
}
const ANALYSIS_DEFAULTS = { context: "gameplay recording", interval: 4 };
const HEX = /^#[0-9a-f]{6}$/i;
const accentOf = (x, dflt = "#5bfd28") => (HEX.test(x?.accent || "") ? x.accent : dflt); // API-validated #rrggbb only
const S = {
  me: null,
  styles: { presets: DEMO_STYLES.map((s) => ({ ...s, allowed: true })), custom: [], can_create_custom: false },
  style: store("slop_style") || { name: "brainrot", custom_id: null },
  chatSettings: loadChatSettings(),
  analysis: { ...ANALYSIS_DEFAULTS, ...(store("slop_analysis") || {}) },
  overlay: { ...DEFAULT_OVERLAY, ...(store("slop_overlay") || {}), label: DEFAULT_OVERLAY.label },
  file: null, fileUrl: null, probe: null,
  chat: null, chatIsSample: true, overlayObj: null, detach: null,
  job: null, activeGen: null, busy: false, abort: null,
  premiere: null, posts: [],
  exportJob: null,
  sampleClip: false,      // the bundled 45 s Fortnite clip + its fixture chat (no server, edits stay local)
  localVersions: [],      // demo mode: edited versions kept in memory [{n, chat, label}]
  visitedLook: !!store("slop_visited_look"),
  presetUndo: null,
  publishApi: null,       // null = unknown, true/false after probing /api/published
};
const video = $("#video"), canvas = $("#overlay");
const sampleCache = new Map();
const SAMPLE_CLIP = { url: "assets/landing/clip.mp4", data: "assets/landing/data.json", name: "sample-fortnite-clip.mp4" };
let editor = null, shorts = null, tabs = null, flow = null, stageEmpty = null, editorPickAction = null, editorMakeAction = null;
let think = null, castEl = null; // the run's steps (make-think.js) and the regulars under "Your chat is ready" (make-regulars.js)
let storyEl = null, liveNow = null; // the plan on the timeline (make-timeline.js) and "your chat goes live" (make-live.js)
let tour = null, touring = false; // the "Show me around" tour (make-tour.js); touring: a tab it opened isn't a visit
// test hooks and ?video= are for a local dev server only (demo mode is reachable by anyone with ?demo=1)
const DEV_HOST = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);

// ---------------------------------------------------------------- boot
boot().catch((e) => { toastError(e); $("#loading").textContent = "Couldn't load Make. Refresh to try again."; });

async function boot() {
  hydrateIcons(document); // <span data-icon> placeholders in app.html
  let me = null;
  try { me = await getMe(); } catch (e) { toastError(e); }
  renderHeader({ active: "app.html", me });
  $("#loading").hidden = true;
  if (!me) {
    $("#gate").hidden = false;
    $("#gate").append(h("div.gate-art", {}, illustration("mascot-wave", { decorative: true, size: "sm", eager: true })), h("div", { style: { paddingTop: "8px" } }, signInForm({ title: "Sign in to Make" })),
      h("p.center.small.muted.gate-more", {}, "New here? ", h("a", { href: "/start/" }, "Easy setup"), " · Just looking? ", h("a", { href: "/app.html?demo=1&sample=1" }, "Try the demo")));
    return;
  }
  S.me = me;
  $("#workspace").hidden = false;
  $("#paused-note").hidden = !me.service?.paused;
  document.fonts?.load?.('500 21px "Noto Sans"').then(() => S.overlayObj?.setOverlay({})).catch(() => {});

  wireEditor(); wireShorts();
  tabs = initTabs($(".tabs[role=tablist]"), onTab);
  wireFile(); wireChatSettings(); wireOverlay(); wireReal(); wireExport(); wireKeys(); wireCustomDialog(); wirePresets(); wireFlow();
  renderStyles();
  loadStyles();
  renderPipeline();
  probePublish();
  if (DEV_HOST) window.__ws = { S, editor, shorts }; // test hook (local dev server only)
  window.addEventListener("beforeunload", (e) => { if (editor?.dirty || S.busy || S.exportJob) { e.preventDefault(); e.returnValue = ""; } });

  const qs = new URLSearchParams(location.search);
  const jobId = qs.get("job");
  let ready = null;
  if (jobId) reopenJob(jobId);
  else if (qs.get("sample") === "1") ready = loadSampleClip();
  startPreset(qs);
  setupNudge();
  wireTour(qs, ready);
}

// "Show me around": offered once (above the stage), replayed from Tour beside Shortcuts or "Take the tour" on the
// empty stage; ?tour=1 (Home's "Open Make with the sample") opens it once the sample is in.
function wireTour(qs, ready) {
  const visible = (el) => el && !el.closest("[hidden]") && el.getClientRects().length > 0;
  tour = makeTour({
    selectTab: (id) => { touring = true; try { tabs.select(id); } finally { touring = false; } },
    currentTab: () => $(".side .tabs [role=tab][aria-selected=true]")?.id,
    hasFile: () => !!S.file,
    isSample: () => S.sampleClip,
    loadSample: () => loadSampleClip(),
    fallbackFocus: () => [$("#tour-btn"), $("#tour-stage-btn"), $("#main")].find(visible)?.focus({ preventScroll: true }),
  });
  $("#tour-btn").addEventListener("click", () => tour.start());
  stageEmpty?.querySelector(".ws-start-fine")?.after(h("p.ws-start-tour", {},
    h("button.btn.ghost.sm", { type: "button", id: "tour-stage-btn", onclick: () => tour.start() }, icon("help"), "Take the tour (6 steps)")));
  if (qs.get("tour") === "1") {
    qs.delete("tour"); history.replaceState(history.state, "", `${location.pathname}${qs.size ? `?${qs}` : ""}${location.hash}`);
    Promise.resolve(ready).catch(() => {}).then(() => tour.start());
  } else tour.offer($("#tour-offer"));
}

// Easy setup (/start/) is the one onboarding path. Started-but-unfinished setup gets a small dismissible strip; a
// brand-new account (setup never opened, no videos yet) gets an "Easy setup" link in the empty stage instead.
function setupNudge() {
  mountSetupNudge($("#setup-nudge"), { api, me: S.me, when: (p) => p.started || p.jobs > 0 });
  loadSetup(api).then((p) => { if (p && !p.finished && !p.started && !p.jobs) stageEmpty?.showEasySetup(true); });
}

// Easy setup (/start/) hands over a content preset: ?preset=ID applies it once (undoable, like clicking it); a browser
// that has never picked one takes the account default saved in setup (GET /api/setup -> state.preset).
async function startPreset(qs) {
  let id = qs.get("preset");
  if (id) { qs.delete("preset"); history.replaceState(history.state, "", `${location.pathname}${qs.size ? `?${qs}` : ""}${location.hash}`); }
  else if (!store("slop_preset") && api.setup) { try { id = (await api.setup()).state?.preset; } catch { return; } }
  const p = CONTENT_PRESETS.find((x) => x.id === id);
  if (p && !qs.get("job")) applyPreset(p);
}

// Keep the live panels fresh when their tab opens.
const AREAS = ["area-ai", "area-look", "area-real", "area-editor", "area-export"];
function onTab(tab) {
  // the side card stands on the open tab's area ladder (app.css area ladders): its surfaces change colour with the tab
  const area = AREAS.find((a) => tab.classList.contains(a));
  if (area) { const side = $(".side"); side.classList.remove(...AREAS); side.classList.add(area); }
  if (tab.id === "tab-export") refreshExportUI();
  if (tab.id === "tab-real") loadPosts();
  if (tab.id === "tab-shorts") shorts?.refresh();
  else shorts?.stopPreview();
  if (tabs && !touring && (tab.id === "tab-style" || tab.id === "tab-overlay")) { S.visitedLook = true; store("slop_visited_look", true); updateFlow(); }
  if (tab.id === "tab-edit") editor?.render(true);
  if (tab.id === "tab-chat") syncRoom(); // roving tabindex of its radio groups needs the panel visible
  drawStrip();
  // A panel full of controls isn't a tab stop itself (Tab lands on its first control, and axe's target-size check
  // stops counting the whole panel as a neighbour of every small checkbox in it); an empty one stays one, so its
  // text can still be reached from the tab.
  const panel = document.getElementById(tab.getAttribute("aria-controls"));
  if (panel) panel.tabIndex = panel.querySelector("button:not([disabled]), input:not([disabled]):not([type=hidden]), select, textarea, a[href], [tabindex='0']") ? -1 : 0;
}
const tabOpen = (id) => document.getElementById(id)?.getAttribute("aria-selected") === "true";
// Switch tabs from a button elsewhere: the panel gets focus (so keyboard users land where the content is).
function goTab(id, { focus = true } = {}) {
  tabs.select(id);
  const panel = document.getElementById(document.getElementById(id)?.getAttribute("aria-controls"));
  if (matchMedia("(max-width: 1080px)").matches) $(".side").scrollIntoView({ behavior: scrollBehavior(), block: "start" });
  if (focus && panel) panel.focus({ preventScroll: matchMedia("(max-width: 1080px)").matches });
}

// ---------------------------------------------------------------- styles
async function loadStyles() {
  try { S.styles = await api.styles(); } catch (e) { if (!(e instanceof ApiError && e.status === 401)) toastError(e); }
  if (!S.styles.presets.some((p) => p.name === S.style.name && p.allowed) && !S.style.custom_id) S.style = { name: S.styles.presets.find((p) => p.allowed)?.name || "brainrot", custom_id: null };
  renderStyles();
  syncRoom();
  refreshSample();
}

function styleMeta() {
  if (S.style.custom_id) {
    const c = S.styles.custom.find((x) => x.id === S.style.custom_id);
    return c ? { label: c.name, accent: accentOf(c), base: c.base } : null;
  }
  return S.styles.presets.find((p) => p.name === S.style.name);
}

// Crowds are a radio group (one choice; arrows move + pick). Custom crowds are a second group with their own Edit
// buttons beside (not inside) each choice. Locked presets stay focusable and say why (aria-disabled + visible lock).
let styleRadios = null, customRadios = null;
function pickStyle(st, label) {
  if (S.style.name === st.name && S.style.custom_id === st.custom_id) return;
  S.style = st; store("slop_style", S.style); renderStyles(); syncRoom(); refreshSample(); renderPipeline();
  announce(`${label} crowd selected.${S.job ? " Restyle to hear from them." : ""}`);
}
// One sample line per crowd: a tiny chat preview on each crowd card (decorative; the tagline is the text alternative).
const CROWD_LINES = {
  brainrot: ["theDeluluLord", "that was clean fr 💀"], cynical: ["LateCritic", "launched with zero dignity"],
  devotional: ["humblePilgrim", "we are blessed to witness this"], dynamic: ["BeanOwl", "ok that chest better be good"],
  sportscaster: ["rookiedad", "AND THE ODDS JUST FLIPPED"], wholesome: ["warm.teacup", "hugs for the loot pile 🥰"],
  backseat: ["trade.gm", "launch pad = vertical advantage"], studyhall: ["syllabusKeeper", "shield potions + medkit 📝"],
};
// Home's order (web/index.html ORDER), with the crowds your plan allows first
const CROWD_ORDER = ["brainrot", "dynamic", "cynical", "devotional", "wholesome", "sportscaster", "backseat", "studyhall"];
const crowdRank = (p) => (p.allowed ? 0 : 100) + (CROWD_ORDER.includes(p.name) ? CROWD_ORDER.indexOf(p.name) : 50);
function crowdPreview(name, fallback) {
  const [who, text] = CROWD_LINES[name] || ["chat", fallback || ""];
  return h("span.sc-chat", { "aria-hidden": "true" }, h("b", {}, who), " ", text);
}
function renderStyles() {
  const grid = $("#style-grid");
  grid.replaceChildren(...[...S.styles.presets].sort((a, b) => crowdRank(a) - crowdRank(b)).map((p) => {
    const on = !S.style.custom_id && S.style.name === p.name;
    const b = h("button.style-card.catch-light", { type: "button", role: "radio", "data-key": p.name, "aria-checked": String(on), "aria-disabled": p.allowed ? null : "true", style: { "--acc": accentOf(p) },
      onclick: () => {
        if (!p.allowed) { toast(`${p.label} is on Creator and Pro. Upgrade to unlock every style.`, "warn"); return; }
        pickStyle({ name: p.name, custom_id: null }, p.label);
      } },
    h("span.sc-top", {}, h("i.sc-dot", { "aria-hidden": "true" }), h("b", {}, p.label), h("span.sc-on", { "aria-hidden": "true" }, icon("check-circle"))),
    crowdPreview(p.name, p.tagline), h("span.sr-only", {}, `: ${p.tagline || ""}`),
    p.allowed ? null : h("span.badge.lock", {}, icon("lock"), "Creator plan"));
    return b;
  }));
  styleRadios ||= radioGroup(grid); styleRadios.sync();
  const cg = $("#custom-grid"), ca = $("#custom-actions");
  const customAllowed = S.me?.limits?.custom_styles !== 0;
  cg.hidden = !S.styles.custom.length;
  cg.replaceChildren(...S.styles.custom.map((c) => {
    const on = S.style.custom_id === c.id;
    return h("div.style-card-wrap", {},
      h("button.style-card.catch-light", { type: "button", role: "radio", "data-key": `c${c.id}`, "aria-checked": String(on), style: { "--acc": accentOf(c) },
        onclick: () => pickStyle({ name: c.base, custom_id: c.id }, c.name) },
      h("span.sc-top", {}, h("i.sc-dot", { "aria-hidden": "true" }), h("b", {}, c.name), h("span.sc-on", { "aria-hidden": "true" }, icon("check-circle"))),
      h("span.sc-sub", {}, `${c.label} · based on ${c.base}`)),
      h("button.btn.ghost.sm.icon-btn.edit", { type: "button", "aria-label": `Edit ${c.name}`, "data-tip": "Edit this style", onclick: () => openCustomDialog(c) }, icon("edit")));
  }));
  customRadios ||= radioGroup(cg); customRadios.sync();
  ca.replaceChildren();
  if (!customAllowed) ca.append(planLock("Writing your own crowd is on Creator and Pro."));
  else if (S.styles.can_create_custom) ca.append(h("button.btn.sm.new-style", { type: "button", "data-tip": S.styles.custom.length ? null : "Write your own crowd's voice, rules and catchphrases. Moderation checks it when you save.", onclick: () => openCustomDialog(null) }, icon("plus"), "New custom style"));
  else ca.append(h("p.small.muted", {}, `You've used all ${S.styles.custom_limit} custom styles on your plan.`));
}

function wireCustomDialog() {
  const dlg = $("#custom-dlg"), form = $("#custom-form");
  $("#cs-base").replaceChildren(...S.styles.presets.map((p) => h("option", { value: p.name }, p.label)));
  const voice = $("#cs-voice");
  voice.addEventListener("input", () => { $("#cs-voice-count").textContent = `${voice.value.length}/800`; });
  // inline validation: a message under each field, shown on submit and cleared as soon as it's fixed
  const rules = [
    ["cs-name", (v) => (v.trim() ? "" : "Give the style a name.")],
    ["cs-label", (v) => (v.trim() ? "" : "Add the small label shown under AI SLOP LIVECHAT on the panel.")],
    ["cs-voice", (v) => (v.trim().length >= 10 ? "" : `Describe how this chat talks in at least 10 characters (${v.trim().length} so far).`)],
  ];
  const check = (id, fn, show) => {
    const el = $("#" + id), err = $(`#${id}-err`), msg = fn(el.value);
    if (!msg) { el.removeAttribute("aria-invalid"); err.hidden = true; return true; }
    if (show) { el.setAttribute("aria-invalid", "true"); err.textContent = msg; err.hidden = false; }
    return false;
  };
  for (const [id, fn] of rules) $("#" + id).addEventListener("input", () => { if ($("#" + id).getAttribute("aria-invalid")) check(id, fn, true); });
  form.addEventListener("submit", async (e) => {
    if (e.submitter?.value !== "save") return;
    e.preventDefault();
    const bad = rules.filter(([id, fn]) => !check(id, fn, true));
    if (bad.length) { $("#" + bad[0][0]).focus(); return; }
    const body = {
      name: $("#cs-name").value.trim(), label: $("#cs-label").value.trim(), base: $("#cs-base").value,
      voice: $("#cs-voice").value.trim(), accent: $("#cs-accent").value,
      rules: $("#cs-rules").value.split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 8),
      filler: $("#cs-filler").value.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 40),
    };
    $("#cs-save").disabled = true; $("#cs-error").hidden = true; $("#cs-save").textContent = "Saving…";
    try {
      const saved = dlg.dataset.id ? await api.updateCustomStyle(+dlg.dataset.id, body) : await api.createCustomStyle(body);
      dlg.close(); toast(`“${body.name}” saved and selected. Moderation passed ✔`, "ok");
      S.style = { name: saved.base, custom_id: saved.id }; store("slop_style", S.style);
      await loadStyles();
    } catch (err) { $("#cs-error").textContent = (err instanceof ApiError ? err.friendly : String(err)) + " Your text is still here: change it and save again."; $("#cs-error").hidden = false; }
    finally { $("#cs-save").disabled = false; $("#cs-save").textContent = "Save style"; }
  });
  $("#cs-delete").addEventListener("click", async () => {
    if (!(await confirmAction(`“${$("#cs-name").value}” will be gone for good. Chats already made with it keep their lines.`, { title: "Delete this custom style?", confirmLabel: "Delete style" }))) return;
    try { await api.deleteCustomStyle(+dlg.dataset.id); dlg.close(); if (S.style.custom_id === +dlg.dataset.id) S.style = { name: "brainrot", custom_id: null }; await loadStyles(); } catch (e) { toastError(e); }
  });
}
function openCustomDialog(c) {
  const dlg = $("#custom-dlg");
  $("#cs-base").replaceChildren(...S.styles.presets.filter((p) => p.allowed).map((p) => h("option", { value: p.name }, p.label)));
  dlg.dataset.id = c?.id || "";
  $("#cs-name").value = c?.name || ""; $("#cs-label").value = c?.label || ""; $("#cs-base").value = c?.base || "dynamic";
  $("#cs-voice").value = c?.voice || ""; $("#cs-accent").value = c?.accent || "#5bfd28";
  $("#cs-rules").value = (c?.rules || []).join("\n"); $("#cs-filler").value = (c?.filler || []).join(", ");
  $("#cs-delete").hidden = !c; $("#cs-error").hidden = true;
  $("#cs-voice-count").textContent = `${$("#cs-voice").value.length}/800`;
  for (const id of ["cs-name", "cs-label", "cs-voice"]) { $("#" + id).removeAttribute("aria-invalid"); $(`#${id}-err`).hidden = true; }
  $("#custom-title").textContent = c ? `Edit “${c.name}”` : "New custom style";
  openModal(dlg, $("#cs-name"));
}

// ---------------------------------------------------------------- sample chat & overlay
async function sampleChat(name) {
  const key = demoChatFile(DEMO_STYLES.some((s) => s.name === name) ? name : "dynamic", roomNow()); // a variant answers Audience / Language
  sampleFile = key;
  if (!sampleCache.has(key)) sampleCache.set(key, fetch(`demo/chat.${key}.json`).then((r) => { if (!r.ok) throw new Error("sample chat missing"); return r.json(); }));
  return sampleCache.get(key);
}

// The sample clip is seconds [start, start+len) of the 5-minute fixture source: shift + trim its chat to match.
let clipInfo = null;
async function sampleClipInfo() {
  if (!clipInfo) clipInfo = fetch(SAMPLE_CLIP.data).then((r) => r.json()).then((d) => ({ start: d.clip?.start ?? 128, len: d.clip?.len ?? 45, hype: d.timing?.hype || [] }))
    .catch(() => ({ start: 128, len: 45, hype: [] }));
  return clipInfo;
}
function trimToClip(chat, { start, len }) {
  if (!chat || (chat.duration || 0) <= len + 5) return chat; // already clip-length
  const inClip = (t) => Number.isFinite(t) && t >= start && t < start + len, sh = (t) => Math.round((t - start) * 1000) / 1000;
  const at = (t) => (inClip(t) ? sh(t) : null);
  const plan = chat.plan && { ...chat.plan, // the plan's times too: only what happens inside the clip
    cast: (chat.plan.cast || []).map((x) => {
      const said = x.bet ? (x.bet.said_t ?? x.bet.t) : null, end = x.bet ? (x.bet.settled_t ?? x.bet.resolve_t) : null;
      const bet = x.bet && inClip(said) ? (inClip(end) ? { ...x.bet, t: sh(x.bet.t), said_t: at(x.bet.said_t), settled_t: at(x.bet.settled_t), resolve_t: at(x.bet.resolve_t) }
        : { ...x.bet, t: sh(x.bet.t), said_t: at(x.bet.said_t), settled_t: null, resolve_t: null, right: null, outcome: "never_settled" }) : null;
      return { ...x, bet, turn: x.turn && inClip(x.turn.said_t ?? x.turn.t) ? { ...x.turn, t: sh(x.turn.t), said_t: at(x.turn.said_t) } : null };
    }),
    bits: (chat.plan.bits || []).map((b) => ({ ...b, beats: (b.beats || []).filter((x) => inClip(x.t)).map((x) => ({ ...x, t: sh(x.t) })) })).filter((b) => b.beats.length),
    lore: (chat.plan.lore || []).filter((x) => inClip(x.t)).map((x) => ({ ...x, t: sh(x.t) })) };
  const story = chat.story && {
    acts: (chat.story.acts || []).filter((a) => a.t1 > start && a.t0 < start + len).map((a) => ({ ...a, t0: Math.max(0, sh(a.t0)), t1: Math.min(len, sh(a.t1)) })),
    moments: (chat.story.moments || []).filter((m) => inClip(m.t)).map((m) => ({ ...m, t: sh(m.t) })) };
  return { ...chat, duration: len, ...(plan ? { plan } : {}), ...(story ? { story } : {}),
    messages: chat.messages.filter((m) => inClip(m.t)).map((m) => ({ ...m, t: sh(m.t) })),
    pinned: (chat.pinned || []).filter((p) => p.t_end > start && p.t_start < start + len)
      .map((p) => ({ ...p, t_start: Math.max(0, p.t_start - start), t_end: Math.min(len, p.t_end - start) })) };
}
const sampleEdits = () => store("slop_sample_edits") || {};

async function refreshSample() {
  if (!S.chatIsSample) return;
  if (editor?.dirty && !(await confirmDiscard("Switching the sample crowd"))) return;
  const meta = styleMeta();
  try {
    let chat = structuredClone(await sampleChat(meta?.base || S.style.name));
    if (S.style.custom_id && meta) { chat.label = meta.label; chat.accent = meta.accent; }
    if (S.sampleClip) {
      chat = trimToClip(chat, await sampleClipInfo());
      const kept = sampleEdits()[chat.style];
      if (kept?.messages) { chat = { ...chat, crowd: kept.crowd, messages: kept.messages, pinned: kept.pinned || [] }; toast("Loaded the edits you kept for this sample crowd."); }
    }
    setChat(chat, true);
  } catch (e) { console.warn(e); }
}

const editorMode = () => (S.job && !S.chatIsSample && !DEMO ? "server" : "local");
// Your own video before its first chat: the sample chat was written for another clip, so it isn't shown over yours
// (nor offered to edit, cut into Shorts or export). The panel stays, empty, with a note where the chat will be. The
// sample clip keeps its sample chat (that's the demo).
const chatPending = () => S.chatIsSample && !S.sampleClip && !!S.file;
const shownChat = () => (chatPending() ? null : S.chat);
function setChat(chat, isSample, { label = "" } = {}) {
  S.chatIsSample = isSample;
  liveNow?.remove(); liveNow = null; $("#strip-cell .gl-star")?.remove(); // "goes live" belongs to the chat it started
  showChat(chat);
  renderCast();
  editor?.load(chat, { mode: editorMode(), label });
  if (editor) editor.emptyAction = chatPending() ? editorMakeAction : editorPickAction;
  editor?.setEmpty(!S.file ? "Pick a video to edit its chat in sync with the picture."
    : chatPending() ? "Press Make the chat first. Then every line shows up here to edit, in sync with your video." : null);
  if (tabOpen("tab-shorts")) shorts?.refresh();
  updateFlow();
}

// Show a chat on the player (also used for every editor change).
function showChat(chat) {
  S.chat = chat;
  S.detach?.();
  const pending = chatPending();
  // pending: the crowd's panel (label, skin, place) with no lines in it
  S.overlayObj = new ChatOverlay(pending ? { ...chat, messages: [], pinned: [] } : chat, S.overlay);
  const resize = S.overlayObj.resize.bind(S.overlayObj); // every re-layout (Look tab, video size, fonts) moves the note
  S.overlayObj.resize = (...a) => { resize(...a); placeChatNote(); };
  if (S.file) S.detach = attachToVideo(video, canvas, S.overlayObj);
  const tag = $("#sample-tag");
  tag.hidden = !S.chatIsSample || !S.file || pending;
  tag.textContent = S.sampleClip ? "Sample clip · sample chat" : "Sample chat · make yours to replace it";
  placeChatNote();
  drawStrip();
  renderStory();
  refreshExportUI();
}
// The plan on the timeline: the story's acts, the running jokes' arcs and the lore flags, for your own chat only.
function renderStory() {
  if (!storyEl) return;
  if (S.chatIsSample || chatPending() || !S.file || !S.chat) { storyEl.clear(); return; }
  storyEl.render(S.chat, video.duration || S.chat.duration);
}
// The note sits exactly over the panel's message area (ChatOverlay.resize: px/py/pw, areaY0/areaY1 in canvas pixels).
function placeChatNote() {
  const note = $("#chat-note"), o = S.overlayObj;
  const show = chatPending() && !!o?.W;
  note.hidden = !show;
  if (!show) return;
  const f = (v, of) => `${(100 * v) / of}%`;
  Object.assign(note.style, { left: f(o.px, o.W), top: f(o.py + o.areaY0, o.H), width: f(o.pw, o.W), height: f(o.areaY1 - o.areaY0, o.H) });
}

// The one real "are you sure": unsaved editor edits would be thrown away. Resolves true to go ahead.
function confirmDiscard(what) {
  return confirmAction(`${what} drops your unsaved chat edits. To keep them, cancel and press “Save now” in the Edit tab.`,
    { title: "Discard your unsaved edits?", confirmLabel: "Discard edits" });
}

const labelScale = () => (S.me?.limits?.label_large ? 1.5 : 1); // Free plan: bigger label
function resolved() {
  const v = $("#video");
  return resolveOverlay(S.overlay, v?.videoWidth || 1920, v?.videoHeight || 1080);
}

function applyOverlay(patch, save = true) {
  Object.assign(S.overlay, patch, { label: DEFAULT_OVERLAY.label, label_scale: labelScale() }); // the label can't be hidden or renamed
  if (S.overlay.top > S.overlay.bottom - 0.1) S.overlay.bottom = Math.min(1, S.overlay.top + 0.1);
  S.overlayObj?.setOverlay(S.overlay);
  if (save) store("slop_overlay", S.overlay);
}

// ---------------------------------------------------------------- file picking & player
function wireFile() {
  const input = $("#file-input"), dz = $("#dropzone"), stage = $("#stage");
  stageEmpty = emptyStage({ onPick: () => input.click(), onSample: () => loadSampleClip() });
  dz.replaceChildren(stageEmpty);
  input.addEventListener("change", () => { if (input.files[0]) loadFile(input.files[0]); input.value = ""; });
  $("#change-btn").addEventListener("click", () => input.click());
  $("#player-loading").replaceChildren(slopTyping("Loading the video…"));
  // Drag a file anywhere on the page: the whole player area lights up as the drop target. (Buttons above are the
  // keyboard / file-picker way in.) Only real file drags count, not text or links being dragged around.
  const isFileDrag = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
  let depth = 0;
  const setOver = (on) => { stage.classList.toggle("dropping", on); dz.classList.toggle("over", on); };
  document.addEventListener("dragenter", (e) => { if (!isFileDrag(e)) return; e.preventDefault(); depth++; setOver(true); });
  document.addEventListener("dragover", (e) => { if (!isFileDrag(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; });
  document.addEventListener("dragleave", (e) => { if (!isFileDrag(e)) return; depth = Math.max(0, depth - 1); if (!depth) setOver(false); });
  document.addEventListener("drop", (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault(); depth = 0; setOver(false);
    const files = [...(e.dataTransfer?.files || [])];
    const f = files.find((f) => f.type.startsWith("video/") || /\.(mp4|mov|mkv|webm|m4v)$/i.test(f.name));
    if (f) loadFile(f);
    else if (files.length) toast(`“${files[0].name}” isn't a video. Drop an MP4, MOV, WebM or MKV file.`, "error");
  });
  video.addEventListener("timeupdate", updateTime);
  video.addEventListener("seeked", updateTime);
  video.addEventListener("pause", () => castEl?.tick(video.currentTime, false)); // typing only lights up during playback

  // testing hook: ?video=<path> loads a clip without the file picker. Same-origin /assets/ paths in demo mode (the
  // landing page's "try it" link), any same-origin path on a localhost dev server; never another site.
  const vurl = new URLSearchParams(location.search).get("video");
  const vsrc = (() => { try { const u = new URL(vurl || "", location.href); return u.origin === location.origin ? u : null; } catch { return null; } })();
  const vok = vurl && vsrc && (DEV_HOST || (DEMO && /^\/assets\/[\w./-]+\.(mp4|webm|mov|m4v)$/i.test(vsrc.pathname) && !vsrc.pathname.includes("..")));
  if (vok) fetch(vsrc.href, { credentials: "same-origin" }).then((r) => r.blob()).then((b) => loadFile(new File([b], vurl.split("/").pop() || "clip.mp4", { type: b.type || "video/mp4" }))).catch(toastError);
}

async function loadSampleClip() {
  if (S.busy) { toast("Wait for the current upload to finish first.", "warn"); return; }
  if (editor?.dirty && !(await confirmDiscard("Loading the sample clip"))) return;
  const btn = $("#sample-btn"); if (btn) { btn.disabled = true; btn.textContent = "Loading the sample…"; }
  announce("Loading the sample clip…");
  try {
    const r = await fetch(SAMPLE_CLIP.url);
    if (!r.ok) throw new Error("Couldn't load the sample clip.");
    const blob = await r.blob();
    if (S.job) await newJob(true);
    await loadFile(new File([blob], SAMPLE_CLIP.name, { type: "video/mp4" }), { sample: true });
    toast("Sample loaded. Press play, then try the Edit and Shorts tabs.");
  } catch (e) { toastError(e); }
  finally { if (btn) { btn.disabled = false; btn.replaceChildren(icon("play"), "Try the sample clip"); } }
}

async function loadFile(file, { sample = false } = {}) {
  if (S.busy) { toast("Wait for the current upload to finish first.", "warn"); return; }
  if (!sample && editor?.dirty && !(await confirmDiscard("Changing the video"))) return;
  const wasSample = S.sampleClip;
  S.sampleClip = sample;
  if (wasSample !== sample && S.chatIsSample) S.chat = null; // the sample clip's chat doesn't belong on your video (and back)
  if (S.fileUrl) URL.revokeObjectURL(S.fileUrl);
  S.file = file; S.fileUrl = URL.createObjectURL(file); S.probe = null;
  video.src = S.fileUrl;
  const focusWasOnStage = $("#stage").contains(document.activeElement) || document.activeElement === document.body;
  $("#dropzone").hidden = true; $("#player").hidden = false; $("#strip-wrap").hidden = false; $("#file-meta").hidden = false;
  $("#player-loading").hidden = false;
  $("#file-name").textContent = file.name; $("#file-name").title = file.name;
  try {
    await new Promise((res, rej) => { video.onloadedmetadata = res; video.onerror = () => rej(new Error(`This browser can't play “${file.name}”. Try an MP4 (H.264) or WebM, or use “Change video”.`)); });
  } catch (e) { $("#player-loading").hidden = true; toastError(e); $("#change-btn").focus(); return; }
  $("#player-loading").hidden = true;
  $("#player").style.aspectRatio = `${video.videoWidth} / ${video.videoHeight}`;
  $("#player").style.maxWidth = `calc(72vh * ${video.videoWidth / video.videoHeight})`;
  $("#file-info").textContent = `${fmtTime(video.duration)} · ${video.videoWidth}×${video.videoHeight} · ${fmtBytes(file.size)}`;
  $("#tc-dur").textContent = fmtTime(video.duration);
  $("#ex-end").value = Math.min(10, Math.floor(video.duration * 10) / 10);
  // fit the overlay preset to the video shape the first time
  if (!store("slop_overlay") && video.videoHeight > video.videoWidth) applyOverlay(OVERLAY_PRESETS.find((p) => p.id === "shorts").o);
  const chatReady = S.chat ? setChat(S.chat, S.chatIsSample, { label: S.activeGen && !S.chatIsSample ? `#${S.activeGen}` : "" }) : refreshSample();
  if (sample) Promise.resolve(chatReady).then(openSampleOnChat); // the sample opens on a moment with chat (not 0:00)
  if (S.job) { const loc = (store("slop_jobfiles") || {})[S.job.id]; if (loc && (loc.name !== file.name || Math.abs(loc.duration - video.duration) > 1)) toast("Heads up: this doesn't look like the video this chat was made for.", "warn"); }
  renderPipeline(); refreshExportUI(); updateFlow();
  extract.probe(file, video).then((p) => { S.probe = p; renderPipeline(); }).catch((e) => console.warn(e));
  announce(`${sample ? "Sample clip" : file.name} loaded, ${fmtTime(video.duration)} long.${!S.chatIsSample ? "" : sample ? " A sample chat is playing on it." : " Your chat appears on it after you press Make the chat."}`);
  if (focusWasOnStage) video.focus({ preventScroll: true }); // the button that was focused is gone: land on the player
}

function updateTime() {
  $("#tc-now").textContent = fmtTime(video.currentTime);
  castEl?.tick(video.currentTime, !video.paused);
  const s = $("#strip"); s.setAttribute("aria-valuenow", Math.round(video.currentTime)); s.setAttribute("aria-valuetext", stripText());
  drawStrip();
  editor?.tick();
}

// "0:12 of 0:45, 6 chat lines in the 5 s around here, 1 real comment"
function stripText() {
  const t = video.currentTime || 0, chat = shownChat(), dur = video.duration || chat?.duration || 0;
  let n = 0, real = 0;
  for (const m of chat?.messages || []) if (m.t >= t - 2.5 && m.t < t + 2.5) { n++; if (m.kind === "real") real++; }
  const pin = (chat?.pinned || []).some((p) => p.t_start <= t && p.t_end > t);
  return `${fmtTime(t)} of ${fmtTime(dur)}${chat ? `, ${n} chat line${n === 1 ? "" : "s"} around here${real ? `, ${real} real` : ""}${pin ? ", a pin is showing" : ""}` : ""}`;
}

// The strip's paint comes from the design tokens (app.css), read once: the canvas can't use var().
let stripInk = null;
const inkOf = () => (stripInk ||= (() => {
  const cs = getComputedStyle(document.documentElement), v = (n, d) => cs.getPropertyValue(n).trim() || d;
  return { sample: v("--faint", "#9c9fab"), real: v("--gold", "#ffcf5d"), pin: v("--brand-hot", "#76ff54"), redo: v("--focus", "#ff85df"), head: v("--text", "#f3f3f8") };
})());
// chat activity timeline under the player (click / keys to seek)
function drawStrip() {
  const c = $("#strip"); if (!c || $("#strip-wrap").hidden) return;
  const dur = video.duration || S.chat?.duration || 1;
  const W = c.clientWidth * devicePixelRatio, H = c.clientHeight * devicePixelRatio;
  if (!W) return;
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  c.setAttribute("aria-valuemax", Math.round(dur));
  const g = c.getContext("2d");
  g.clearRect(0, 0, W, H);
  if (shownChat()) { // not the sample's bars under your own video (chatPending)
    const bins = new Array(Math.max(10, Math.floor(W / (3 * devicePixelRatio)))).fill(0), real = [];
    for (const m of S.chat.messages) { if (m.t > dur) continue; bins[Math.min(bins.length - 1, Math.floor((m.t / dur) * bins.length))]++; if (m.kind === "real") real.push(m.t); }
    const max = Math.max(1, ...bins), bw = W / bins.length;
    const ink = inkOf();
    g.fillStyle = S.chatIsSample ? ink.sample : (S.chat.accent || "#5bfd28");
    g.globalAlpha = S.chatIsSample ? 0.5 : 1;
    bins.forEach((b, i) => { const bh = (b / max) * (H - 6); g.fillRect(i * bw + 0.5, H - bh - 3, Math.max(1, bw - 1), bh); });
    g.globalAlpha = 1;
    g.fillStyle = ink.real;
    for (const t of real) g.fillRect((t / dur) * W - devicePixelRatio, 0, 2 * devicePixelRatio, 7 * devicePixelRatio);
    g.fillStyle = ink.pin; // pins (and the creator's own lines) along the bottom edge
    for (const p of S.chat.pinned || []) g.fillRect((p.t_start / dur) * W, H - 4 * devicePixelRatio, Math.max(2, ((p.t_end - p.t_start) / dur) * W), 3 * devicePixelRatio);
    for (const m of S.chat.messages) if (m.kind === "creator") g.fillRect((m.t / dur) * W - devicePixelRatio, H - 9 * devicePixelRatio, 2 * devicePixelRatio, 5 * devicePixelRatio);
  }
  const rr = editor?.redoOpen && tabOpen("tab-edit") ? editor.redoRange : null;
  if (rr) { // the "redo this part" window
    const ink = inkOf();
    g.fillStyle = ink.redo; g.globalAlpha = 0.18; g.fillRect((rr[0] / dur) * W, 0, ((rr[1] - rr[0]) / dur) * W, H); g.globalAlpha = 1;
    g.fillRect((rr[0] / dur) * W, 0, devicePixelRatio, H); g.fillRect((rr[1] / dur) * W - devicePixelRatio, 0, devicePixelRatio, H);
  }
  g.fillStyle = inkOf().head;
  g.fillRect((video.currentTime / dur) * W - devicePixelRatio, 0, 2 * devicePixelRatio, H);
}
function wireStrip() {
  const c = $("#strip");
  storyEl = storyStrip({ cell: $("#strip-cell"), ss: $("#ss"), seek: (t) => { video.currentTime = Math.min(t, Math.max(0, (video.duration || t) - 0.05)); },
    now: () => video.currentTime || 0, announce });
  const seekTo = (e) => { const r = c.getBoundingClientRect(); if (video.duration) video.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * video.duration; };
  let drag = false;
  c.addEventListener("pointerdown", (e) => { drag = true; c.setPointerCapture(e.pointerId); seekTo(e); });
  c.addEventListener("pointermove", (e) => drag && seekTo(e));
  c.addEventListener("pointerup", () => { drag = false; });
  c.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 1 : 5;
    const d = { ArrowLeft: -step, ArrowDown: -step, ArrowRight: step, ArrowUp: step, PageDown: -30, PageUp: 30 }[e.key];
    if (d) { e.preventDefault(); video.currentTime = Math.max(0, Math.min(video.duration || 0, video.currentTime + d)); }
    if (e.key === "Home") { e.preventDefault(); video.currentTime = 0; }
    if (e.key === "End") { e.preventDefault(); video.currentTime = Math.max(0, (video.duration || 0) - 0.05); }
  });
  new ResizeObserver(drawStrip).observe(c);
}

function wireKeys() {
  wireStrip();
  $("#keys-btn").addEventListener("click", showShortcuts);
  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented) return; // a widget (editor list, timeline, radio group) already handled it
    const inField = e.target.closest("input, textarea, select, [contenteditable]");
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && editor?.doc && !e.target.closest("dialog")) {
      if (k === "s") { e.preventDefault(); editor.save(); return; } // never the browser's "save page"
      if (inField) return; // text fields keep their own undo
      if (k === "z" && !e.shiftKey) { if (editor.undo()) e.preventDefault(); return; }
      if ((k === "z" && e.shiftKey) || k === "y") { if (editor.redo()) e.preventDefault(); return; }
      return;
    }
    if (inField || e.target.closest("dialog") || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "?") { e.preventDefault(); showShortcuts(); return; }
    if (!S.file) return;
    const onButton = e.target.closest("button, a, [role=button], [role=tab], [role=slider]");
    if (k === "k" || (e.key === " " && !onButton && e.target !== video)) { e.preventDefault(); video.paused ? video.play() : video.pause(); }
    else if (k === "j") video.currentTime = Math.max(0, video.currentTime - 5);
    else if (k === "l") video.currentTime = Math.min(video.duration, video.currentTime + 5);
    else if (k === "e") goTab("tab-edit");
    else if (k === "n") { e.preventDefault(); goTab("tab-edit"); editor?.focusAdd(); }
    else if (k === "p" && editor?.doc && !editor.emptyMsg) { editor.pin(editor.current()); } // not while the Edit tab says "nothing to edit"
    else if ((e.key === "Delete" || e.key === "Backspace") && editor?.sel && tabOpen("tab-edit")) { e.preventDefault(); editor.remove(editor.sel); }
    else if ((e.key === "[" || e.key === "]") && editor?.sel) editor.nudge(editor.sel, e.key === "[" ? -0.5 : 0.5);
  });
}

// ---------------------------------------------------------------- settings widgets
// Range slider: a visible label + value readout, and aria-valuetext with units ("23%", "1.4 s") for screen readers.
// Optional: `say` (a fuller aria-valuetext), `ends` (the two extremes, under the track) and `effect` (a one-line
// "what this does at this value", kept up to date as it moves; it's the slider's description).
function slider(host, { key, label, min, max, step, value, fmt = (v) => v, say = null, onInput, help = "", ends = null, effect = null }) {
  const id = `sl-${key}`;
  const out = h("output", { for: id, "aria-hidden": "true" }, fmt(value));
  const desc = !!(help || effect);
  const inp = h("input", { type: "range", id, min, max, step, value: String(value), "aria-valuetext": String((say || fmt)(+value)), "aria-describedby": desc ? `${id}-help` : null });
  inp.value = value;
  const helpEl = desc ? h("p.tiny.muted.sl-help", { id: `${id}-help` }, effect ? effect(+value) : help) : null;
  const show = (v) => { out.textContent = String(fmt(+v)); inp.setAttribute("aria-valuetext", String((say || fmt)(+v))); if (effect) helpEl.textContent = effect(+v); };
  inp.addEventListener("input", () => { show(inp.value); onInput(+inp.value); });
  const wrap = h("div.slider", {}, h("div.sl-head", {}, h("label", { for: id }, label), out), inp,
    ends ? h("div.sl-ends", { "aria-hidden": "true" }, h("span", {}, ends[0]), h("span", {}, ends[1])) : null, helpEl);
  host.append(wrap);
  return { set: (v) => { inp.value = v; show(v); }, input: inp, wrap };
}

const chatSliders = {};
function wireChatSettings() {
  const cs = S.chatSettings, host = $("#chat-sliders");
  const save = () => store("slop_chat", S.chatSettings);
  save(); // an old "crowd size" is migrated once (loadChatSettings)
  wireRoom();
  const defs = [
    { key: "density", label: "Chat speed (AI messages)", min: 0.2, max: 3, step: 0.1, fmt: (v) => `${v.toFixed(1)}×`, help: "On top of the audience size: 1.0× is that room's normal pace." },
    { key: "filler", label: "Filler (lol, W, emotes)", min: 0, max: 3, step: 0.1, fmt: (v) => `${v.toFixed(1)}×` },
    { key: "reaction_delay", label: "Reaction delay", min: 0, max: 10, step: 0.1, fmt: (v) => `${v.toFixed(1)} s` },
    { key: "typing_cps", label: "Typing speed", min: 2, max: 20, step: 0.5, fmt: (v) => `${v} chars/s` },
    { key: "stream_delay", label: "Stream delay", min: 0, max: 10, step: 0.5, fmt: (v) => `${v.toFixed(1)} s`, help: "How far behind the picture the whole chat runs, like a real stream." },
  ];
  for (const d of defs) chatSliders[d.key] = slider(host, { ...d, value: cs[d.key], onInput: (v) => { cs[d.key] = v; save(); } });
  const bindText = (id) => { const el = $("#" + id); el.value = cs[id] || ""; el.addEventListener("input", () => { cs[id] = el.value; save(); if (id === "extra") $("#extra-count").textContent = `${el.value.length}/300`; }); };
  bindText("streamer"); bindText("pronouns"); bindText("extra");
  $("#extra-count").textContent = `${(cs.extra || "").length}/300`;
  $("#spam_waves").checked = cs.spam_waves !== false;
  $("#spam_waves").addEventListener("change", (e) => { cs.spam_waves = e.target.checked; save(); });
  const ctx = $("#context"); ctx.value = S.analysis.context; ctx.addEventListener("input", () => { S.analysis.context = ctx.value; store("slop_analysis", S.analysis); });
  chatSliders.interval = slider($("#analysis-sliders"), { key: "interval", label: "Frame interval", min: 3, max: 10, step: 0.5, value: S.analysis.interval, fmt: (v) => `every ${v} s`,
    onInput: (v) => { S.analysis.interval = v; store("slop_analysis", S.analysis); renderPipeline(); } });
  $("#chat-reset").addEventListener("click", () => {
    const before = { ...cs };
    for (const k of ROOM_KEYS) delete cs[k]; // the room goes back to the crowd's own starting values
    Object.assign(cs, CHAT_DEFAULTS); save();
    const sync = () => {
      for (const k of Object.keys(chatSliders)) if (k in cs) chatSliders[k].set(cs[k]);
      $("#streamer").value = cs.streamer || ""; $("#pronouns").value = cs.pronouns || ""; $("#extra").value = cs.extra || ""; $("#spam_waves").checked = cs.spam_waves !== false; $("#extra-count").textContent = `${(cs.extra || "").length}/300`;
      syncRoom(); refreshSampleVariant();
    };
    sync();
    undoToast("Chat settings reset: the room is back to your crowd's.", () => { for (const k of ROOM_KEYS) delete cs[k]; Object.assign(cs, before); save(); sync(); });
  });
}

// ---------------------------------------------------------------- the room (chat engine v2)
// Audience + Regulars + Humour + Line length up front, the rest under Advanced. Every control starts at the picked crowd's own room
// (GET /api/styles presets[].defaults) and shows what it does in one line. Only what you change is sent.
const EVENT_GROUPS = [ // slopchat/showrunner.py EVENT_TYPES (dynamics.py / showrunner.py: what each one does)
  ["Arrivals & goodbyes", [["first", "First!", "“first”, “hi chat” at the start"], ["latecomers", "Latecomers", "“what did I miss?”, and chat fills them in"],
    ["leavers", "Goodbyes", "“gtg” on the way out"]]],
  ["Talking with you", [["questions", "Your questions", "chat answers what you ask it"], ["polls", "Polls & predictions", "votes and bets that pay off later"],
    ["backseat", "Backseating", "calls and tips from the sidelines"], ["settings", "Settings asks", "“what sens?”, and someone answers"]]],
  ["Crowd noise", [["clips", "Clip calls", "“clip that 2:13”"], ["emotes", "Emote walls", "on the big moments"],
    ["agree", "“^” chains", "piling on under a good line"], ["copypasta", "Copypasta", "pasted by several people"]]],
  ["Between chatters", [["threads", "Side threads", "rivals and besties argue"], ["mod", "The mod", "calms the spam"]]],
];
const EVENT_IDS = EVENT_GROUPS.flatMap(([, items]) => items.map(([id]) => id));
// slopchat/showrunner.py LANGUAGES: Latin-script only (the overlay fonts draw them); anything else falls back to English
const LANGUAGES = [["en", "English"], ["es", "Español", "Spanish"], ["pt", "Português", "Portuguese"], ["fr", "Français", "French"], ["de", "Deutsch", "German"],
  ["it", "Italiano", "Italian"], ["nl", "Nederlands", "Dutch"], ["pl", "Polski", "Polish"], ["tr", "Türkçe", "Turkish"], ["id", "Bahasa Indonesia", "Indonesian"],
  ["tl", "Filipino"], ["sv", "Svenska", "Swedish"], ["da", "Dansk", "Danish"], ["no", "Norsk", "Norwegian"], ["fi", "Suomi", "Finnish"], ["ro", "Română", "Romanian"],
  ["cs", "Čeština", "Czech"], ["hu", "Magyar", "Hungarian"], ["vi", "Tiếng Việt", "Vietnamese"]];
const SAFETY = { standard: "Some swearing is fine. Hate, threats, sexual stuff, links and personal info never get through.",
  strict: "No swearing, innuendo, drugs or drinking jokes either. For young audiences." };
// chat.names (slopchat/generate.py name_scrubber): creator_only swaps other people's names for their role
const NAMES = { anyone: "Chat can use any name it hears or sees, like a teammate or coach you talk to.",
  creator_only: "Only you: other people you name (a teammate, a coach) become “your teammate”, “the coach” and so on." };
const pct = (v) => `${Math.round(v * 100)}%`;
const EFFECT = {
  regulars: (v) => (v >= 0.66 ? "Tight community: regulars know each other by name, with inside jokes and rivalries."
    : v <= 0.33 ? "Strangers: one-line drive-bys and “first time here”, a few regulars at most." : "A core of regulars who know each other, plus drive-by viewers."),
  humor: (v) => `About ${Math.round(25 + 50 * v)}% of lines try to be funny${v >= 0.7 ? ", with more running bits and “^” chains" : v < 0.3 ? "; the rest react straight" : ""}.`,
  wordiness: (v) => `Most lines are about ${lineChars(v)} characters${v < 0.4 ? ", like a real chat" : v < 0.75 ? ": roomier jokes, a bit longer than a real chat" : ": wittier, but longer than any real chat"}.`,
  helpfulness: (v) => (v < 0.15 ? "Chat isn't here to help: the odd tip is a joke."
    : `About ${Math.round(4 + 30 * v)}% of lines give a real read, tip or answer, only from what's on screen or said.`),
  language: (c) => {
    if (c === "auto") return "Auto: the language you speak in the video (English if it can't tell).";
    const l = LANGUAGES.find((x) => x[0] === c);
    return l ? `Chat writes in ${l[2] || l[1]}, slang and all. Usernames stay as they are.` : "Not a language the overlay can draw: chat falls back to English.";
  },
};
const regWord = (v) => (v >= 0.66 ? "tight community" : v <= 0.33 ? "mostly strangers" : "a mix");
// chat.wordiness -> typical line length the engine's lines come out at (slopchat/settings.py + generate.py notes:
// 0 ~20-28 chars, 0.25 ~30, 1 ~40+), piecewise through those points
const lineChars = (v) => Math.round(v <= 0.25 ? 24 + 24 * v : 30 + 16 * (v - 0.25));

function crowdPreset() { // the picked crowd (a custom crowd starts from its base crowd's room)
  const name = S.style.custom_id ? (S.styles.custom.find((x) => x.id === S.style.custom_id)?.base || S.style.name) : S.style.name;
  return S.styles.presets.find((p) => p.name === name) || DEMO_STYLES.find((p) => p.name === name);
}
function crowdRoom() {
  const d = crowdPreset()?.defaults || {}, out = { ...ROOM_DEFAULTS };
  for (const k of CROWD_ROOM_KEYS) if (d[k] !== undefined && d[k] !== null) out[k] = d[k];
  return out;
}
function roomNow() { const base = crowdRoom(), cs = S.chatSettings; return Object.fromEntries(ROOM_KEYS.map((k) => [k, k in cs ? cs[k] : base[k]])); }
// What Make sends: the room exactly as shown (the crowd's own values for anything untouched). Sending it whole means a
// restyle never inherits a room the job was first made with but the screen no longer shows (generation settings are
// laid over the job's on the server). A crowd key the server's /api/styles doesn't list yet (wordiness, before the
// server knows it) and you haven't touched is left out, so the server uses that crowd's own value, not the engine's.
const serverSettings = () => {
  const room = roomNow(), d = crowdPreset()?.defaults || {};
  for (const k of CROWD_ROOM_KEYS) if (!(k in S.chatSettings) && (d[k] === undefined || d[k] === null)) delete room[k];
  return toServerSettings({ ...S.chatSettings, ...room });
};
function parseEvents(raw) { // like slopchat/generate.py parse_events: "all" / "none" / a list, "-x" removes one
  const on = new Set();
  for (const tok of String(raw ?? "all").toLowerCase().split(",").map((x) => x.trim()).filter(Boolean)) {
    if (tok === "all") EVENT_IDS.forEach((e) => on.add(e));
    else if (tok === "none") on.clear();
    else if (tok.startsWith("-")) on.delete(tok.slice(1));
    else if (EVENT_IDS.includes(tok)) on.add(tok);
  }
  return on;
}
function eventsValue(on) {
  if (on.size === EVENT_IDS.length) return "all";
  if (!on.size) return "none";
  const off = EVENT_IDS.filter((e) => !on.has(e));
  return off.length <= on.size ? ["all", ...off.map((e) => `-${e}`)].join(",") : EVENT_IDS.filter((e) => on.has(e)).join(",");
}
// A value equal to the crowd's own goes back to "follow the crowd" (so switching crowds moves it with them).
function setRoom(k, v) {
  if (v === crowdRoom()[k]) delete S.chatSettings[k]; else S.chatSettings[k] = v;
  store("slop_chat", S.chatSettings);
  syncRoom();
  if (k === "audience" || k === "language") refreshSampleVariant();
}
function resetRoom() {
  const before = Object.fromEntries(CROWD_ROOM_KEYS.filter((k) => k in S.chatSettings).map((k) => [k, S.chatSettings[k]]));
  const label = styleMeta()?.label || "your crowd";
  for (const k of CROWD_ROOM_KEYS) delete S.chatSettings[k];
  store("slop_chat", S.chatSettings); syncRoom(); refreshSampleVariant();
  room.aud.querySelector("[aria-checked=true]")?.focus(); // the Reset button is gone: land on the room's first control
  undoToast(`Room reset to ${label}'s starting values.`, () => { Object.assign(S.chatSettings, before); store("slop_chat", S.chatSettings); syncRoom(); refreshSampleVariant(); });
}
// The sample chat (before you make your own) has a few variants made with other settings: show the one that matches.
let sampleFile = null;
function refreshSampleVariant() {
  if (!S.chatIsSample) return;
  const meta = styleMeta(), name = meta?.base || S.style.name;
  const f = demoChatFile(DEMO_STYLES.some((s) => s.name === name) ? name : "dynamic", roomNow());
  if (f !== sampleFile) refreshSample();
}

const room = { ready: false };
function wireRoom() {
  const main = $("#room-main"), adv = $("#room-adv-body");
  // Audience: five sizes, each a little crowd of dots
  room.audEff = h("p.tiny.muted.room-eff", { id: "aud-eff" });
  room.aud = h("div.aud-grid", { role: "radiogroup", "aria-labelledby": "aud-lbl", "aria-describedby": "aud-eff" },
    AUDIENCES.map((a) => h("button.aud", { type: "button", role: "radio", "data-key": a.id, "aria-checked": "false",
      "aria-label": `${a.name}, about ${{ "~8": "8", "~40": "40", "~200": "200", "~2k": "2,000", "~20k": "20,000" }[a.viewers]} viewers, ${a.chatters} chatters`,
      onclick: () => setRoom("audience", a.id) },
    h("span.aud-dots", { "aria-hidden": "true" }, Array.from({ length: a.dots }, () => h("i"))),
    h("b", { "aria-hidden": "true" }, a.name), h("small", { "aria-hidden": "true" }, a.viewers))));
  main.append(h("div.room-lbl", { id: "aud-lbl" }, "Audience"), room.aud, room.audEff);
  room.audRadios = radioGroup(room.aud);
  const r0 = roomNow();
  room.regulars = slider(main, { key: "regulars", label: "Regulars", min: 0, max: 1, step: 0.05, value: r0.regulars, fmt: pct, say: (v) => `${pct(v)}, ${regWord(v)}`,
    ends: ["Strangers", "Tight community"], effect: EFFECT.regulars, onInput: (v) => setRoom("regulars", v) });
  room.humor = slider(main, { key: "humor", label: "Humour", min: 0, max: 1, step: 0.05, value: r0.humor, fmt: pct,
    ends: ["Straight", "All jokes"], effect: EFFECT.humor, onInput: (v) => setRoom("humor", v) });
  // chat.wordiness: starts at the crowd's own (cynical / studyhall 0.35, backseat 0.2, the rest 0.25)
  room.wordiness = slider(main, { key: "wordiness", label: "Line length", min: 0, max: 1, step: 0.05, value: r0.wordiness, fmt: pct,
    say: (v) => `${pct(v)}, most lines about ${lineChars(v)} characters`,
    ends: ["Short & snappy", "Wordier jokes"], effect: EFFECT.wordiness, onInput: (v) => setRoom("wordiness", v) });

  // Advanced
  room.help = slider(adv, { key: "helpfulness", label: "Helpfulness", min: 0, max: 1, step: 0.05, value: r0.helpfulness, fmt: pct,
    ends: ["Just vibes", "Real tips"], effect: EFFECT.helpfulness, onInput: (v) => setRoom("helpfulness", v) });
  room.langEff = h("p.tiny.muted.room-eff", { id: "room-lang-eff" });
  room.lang = h("select", { id: "room-lang", "aria-describedby": "room-lang-eff", onchange: (e) => setRoom("language", e.target.value) },
    h("option", { value: "auto" }, "Auto: the video's language"),
    LANGUAGES.map(([code, native, en]) => h("option", { value: code, lang: code }, en ? `${native} (${en})` : native)));
  adv.append(h("div.field.room-field", {}, h("label", { for: "room-lang" }, "Language ", h("span.hint", {}, "Latin-script languages")), room.lang, room.langEff));
  room.safetyEff = h("p.tiny.muted.room-eff", { id: "safety-eff" });
  room.safety = h("div.seg", { role: "radiogroup", "aria-labelledby": "safety-lbl", "aria-describedby": "safety-eff" },
    [["standard", "Standard"], ["strict", "Strict, for young audiences"]].map(([v, t]) =>
      h("button", { type: "button", role: "radio", "data-key": v, "data-safety": v, "aria-checked": "false", onclick: () => setRoom("safety", v) }, t)));
  adv.append(h("div.field.room-field", {}, h("span.room-lbl", { id: "safety-lbl" }, "Safety"), room.safety, room.safetyEff));
  room.safetyRadios = radioGroup(room.safety);
  // chat.names: a two-way choice like Safety (anyone | creator_only)
  room.namesEff = h("p.tiny.muted.room-eff", { id: "names-eff" });
  room.names = h("div.seg", { role: "radiogroup", "aria-labelledby": "names-lbl", "aria-describedby": "names-eff" },
    [["anyone", "Anyone in the video"], ["creator_only", "Only you"]].map(([v, t]) =>
      h("button", { type: "button", role: "radio", "data-key": v, "aria-checked": "false", onclick: () => setRoom("names", v) }, t)));
  adv.append(h("div.field.room-field", {}, h("span.room-lbl", { id: "names-lbl" }, "Who chat can name"), room.names, room.namesEff));
  room.namesRadios = radioGroup(room.names);
  const toggle = (key, title, eff) => {
    const inp = h("input", { type: "checkbox", id: `room-${key}`, "aria-describedby": `room-${key}-eff`, onchange: (e) => setRoom(key, e.target.checked) });
    room[key] = inp;
    return h("div.room-toggle", {}, h("label.check", {}, inp, h("b", {}, title)), h("p.tiny.muted", { id: `room-${key}-eff` }, eff));
  };
  adv.append(toggle("callbacks", "Running jokes & lore", "Bits set up early and pay off later, plus copypasta and “2:13” flashbacks."),
    toggle("arcs", "Regulars with storylines", "A cast with stances, catchphrases, rivals and bets that pay off; doubters can turn believers."));
  room.evEff = h("p.tiny.muted.room-eff", { id: "ev-eff" });
  const onEv = () => setRoom("events", eventsValue(new Set($$("#room-adv-body [data-ev]").filter((c) => c.checked).map((c) => c.dataset.ev))));
  adv.append(h("fieldset.bare.ev-box", { "aria-describedby": "ev-eff" },
    h("legend.room-lbl", {}, "Chat moments"),
    h("div.ev-quick", {}, h("button.btn.sm.ghost", { type: "button", onclick: () => setRoom("events", "all") }, "All on"),
      h("button.btn.sm.ghost", { type: "button", onclick: () => setRoom("events", "none") }, "All off")),
    EVENT_GROUPS.map(([g, items]) => h("fieldset.bare.ev-group", {}, h("legend", {}, g),
      items.map(([id, name, ex]) => h("label.check.ev", {}, h("input", { type: "checkbox", "data-ev": id, onchange: onEv }), h("span", {}, h("b", {}, name), " ", h("span.ev-ex", {}, ex)))))),
    room.evEff));
  // what changing it costs on an analysed video (renderRoomCost)
  room.costText = h("span");
  room.costBtn = h("button.btn.sm", { type: "button", onclick: () => restyle() }, icon("palette"), h("span"));
  $("#room-cost").replaceChildren(icon("refresh"), room.costText, room.costBtn);
  // "See the room": a live picture of the room above the dials, from the engine's own sizing (make-room.js)
  room.preview = roomPreview({ read: roomNow, crowd: () => crowdPreset()?.name || "dynamic",
    minutes: () => (Number.isFinite(video.duration) && video.duration > 0 ? video.duration / 60 : 5), you: () => ($("#streamer").value || "").trim() });
  $("#room-from").after(room.preview.el);
  $("#streamer").addEventListener("input", () => room.preview.render());
  video.addEventListener("loadedmetadata", () => room.preview.render()); // "planned for this N-minute video"
  room.ready = true;
  syncRoom();
}

function syncRoom() {
  if (!room.ready) return;
  const r = roomNow();
  room.aud.querySelectorAll(".aud").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.key === r.audience)));
  room.audRadios.sync();
  const a = AUDIENCES.find((x) => x.id === r.audience);
  room.audEff.textContent = a ? `${a.viewers} viewers · ${a.chatters} chatters. ${a.eff}` : `About ${r.audience} viewers (set outside Make).`;
  room.regulars.set(r.regulars); room.humor.set(r.humor); room.wordiness.set(r.wordiness); room.help.set(r.helpfulness);
  if (![...room.lang.options].some((o) => o.value === r.language)) room.lang.append(h("option", { value: r.language }, r.language)); // a code set elsewhere
  room.lang.value = r.language; room.langEff.textContent = EFFECT.language(r.language);
  room.safety.querySelectorAll("[role=radio]").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.key === r.safety)));
  room.safetyRadios.sync();
  room.safetyEff.textContent = SAFETY[r.safety] || SAFETY.standard;
  const names = r.names === "creator_only" ? "creator_only" : "anyone";
  room.names.querySelectorAll("[role=radio]").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.key === names)));
  room.namesRadios.sync();
  room.namesEff.textContent = NAMES[names];
  room.callbacks.checked = r.callbacks !== false; room.arcs.checked = r.arcs !== false;
  const on = parseEvents(r.events);
  $$("#room-adv-body [data-ev]").forEach((c) => { c.checked = on.has(c.dataset.ev); });
  room.evEff.textContent = `${on.size} of ${EVENT_IDS.length} on.` + (on.size === EVENT_IDS.length ? " Everything a real chat does." : !on.size ? " Chat only reacts to the video and to you." : " The rest never happen.");
  // where the values come from, and a way back
  const meta = styleMeta(), p = crowdPreset(), label = meta?.label || p?.label || "your crowd";
  const changed = CROWD_ROOM_KEYS.some((k) => k in S.chatSettings);
  $("#room-from").replaceChildren(h("i.sc-dot", { "aria-hidden": "true", style: { "--acc": accentOf(meta || p) } }),
    h("span", {}, changed ? `Changed from ${label}'s starting room` : `Starting room: ${label}'s`),
    ...(changed ? [h("button.btn.sm.ghost", { type: "button", onclick: resetRoom, "aria-label": `Reset the room to ${label}'s starting values` }, icon("refresh"), "Reset")] : []));
  const advChanged = ROOM_KEYS.filter((k) => !CROWD_ROOM_KEYS.includes(k) || k === "helpfulness").filter((k) => k in S.chatSettings).length;
  $("#room-adv .room-adv-sub").textContent = advChanged ? `${advChanged} changed` : "helpfulness, language, safety, names, chat moments";
  room.preview?.render();
  renderRoomCost();
}

// On an analysed video a change is heard only after a restyle (a new version): say what that costs, like the pipeline.
function renderRoomCost() {
  const el = $("#room-cost"); if (!el || !room.ready) return;
  const j = S.job, show = !!j && j.status === "ready" && j.state !== "generating" && !S.busy;
  if (!show && el.contains(document.activeElement)) $("#p-chat").focus({ preventScroll: true }); // its Restyle was pressed
  el.hidden = !show;
  if (!show) return;
  const n = j.included_generations_left, incl = n > 0;
  room.costText.textContent = `On this video, changes here need a restyle (a new version): ${incl ? `${n} included restyle${n === 1 ? "" : "s"} left.`
    : j.extra_generation_minutes != null ? `${fmtMin(j.extra_generation_minutes)} min each, refunded if it fails.` : "it uses your minutes."}`;
  room.costBtn.querySelector("span").textContent = `Restyle as ${styleMeta()?.label || "…"}`;
}

function lockAnalysis(locked) {
  $("#analysis-lock").hidden = !locked;
  $("#context").disabled = locked; chatSliders.interval.input.disabled = locked;
  if (locked && S.job) { $("#context").value = S.job.context || ""; chatSliders.interval.set(S.job.interval); }
}

const ovSliders = {};
let sideRadios = null, skinRadios = null;
function wireOverlay() {
  const host = $("#ov-sliders"), pct = (v) => `${Math.round(v * 100)}%`;
  const defs = [
    { key: "width", label: "Width", min: 0.12, max: 0.7, step: 0.01, fmt: pct },
    { key: "top", label: "Top edge", min: 0, max: 0.9, step: 0.01, fmt: pct },
    { key: "bottom", label: "Bottom edge", min: 0.1, max: 1, step: 0.01, fmt: pct },
    { key: "margin", label: "Edge margin", min: 0, max: 0.06, step: 0.002, fmt: pct },
    { key: "font_scale", label: "Text size", min: 0.5, max: 2.2, step: 0.05, fmt: (v) => `${v.toFixed(2)}×` },
    { key: "opacity", label: "Panel opacity", min: 0, max: 1, step: 0.01, fmt: pct },
  ];
  const r0 = resolved();
  for (const d of defs) ovSliders[d.key] = slider(host, { ...d, value: r0[d.key], onInput: (v) => { applyOverlay({ [d.key]: v }); if (d.key === "top" || d.key === "bottom") syncOverlayUI(); } });
  ovSliders.anim_ms = slider($("#anim-slider"), { key: "anim_ms", label: "Animation speed", min: 0, max: 600, step: 10, value: r0.anim_ms, fmt: (v) => `${v} ms`, onInput: (v) => applyOverlay({ anim_ms: v }) });
  const sdefs = [
    { key: "text_size", label: "Font size", min: 10, max: 34, step: 1, fmt: (v) => `${v}px` },
    { key: "line_height", label: "Line spacing", min: 1.1, max: 2.2, step: 0.02, fmt: (v) => `${v.toFixed(2)}×` },
    { key: "radius", label: "Corner radius", min: 0, max: 28, step: 1, fmt: (v) => `${v}px` },
    { key: "outline", label: "Text outline", min: 0, max: 6, step: 0.5, fmt: (v) => (v ? `${v}px` : "off") },
    { key: "bubble_opacity", label: "Bubble opacity", min: 0, max: 1, step: 0.01, fmt: pct },
  ];
  for (const d of sdefs) ovSliders[d.key] = slider($("#ov-style-sliders"), { ...d, value: r0[d.key], onInput: (v) => applyOverlay({ [d.key]: v }) });
  wireSkins();
  $$("[data-side]").forEach((b) => { b.dataset.key = b.dataset.side; b.addEventListener("click", () => { applyOverlay({ side: b.dataset.side }); syncOverlayUI(); }); });
  sideRadios = radioGroup($("[data-side]").parentElement);
  $("#ov-avatars").addEventListener("change", (e) => applyOverlay({ avatars: e.target.checked }));
  $("#ov-animate").addEventListener("change", (e) => applyOverlay({ animate: e.target.checked }));
  $("#ov-sublabel").addEventListener("input", (e) => applyOverlay({ sublabel: e.target.value }));
  $("#ov-reset").addEventListener("click", () => {
    const before = { ...S.overlay };
    applyOverlay({ ...DEFAULT_OVERLAY }); syncOverlayUI();
    undoToast("Overlay reset to the default look and placement.", () => { applyOverlay({ ...before }); syncOverlayUI(); });
  });
  $("#ov-presets").replaceChildren(...OVERLAY_PRESETS.map((p) => h("button.btn.sm", { type: "button", "data-tip": p.hint, onclick: () => {
    const before = { ...S.overlay };
    applyOverlay({ ...p.o }); syncOverlayUI(); // placement keys only: your look and colours stay
    undoToast(`Placement: ${p.name}.`, () => { applyOverlay({ ...before }); syncOverlayUI(); });
  } }, p.name)));
  $("#label-plan").textContent = S.me?.limits?.label_restyle ? "Colour and position restyling is coming to your plan." : "";
  syncOverlayUI();
}
function syncOverlayUI() {
  const r = resolved(); // show what's on screen: skin + layout + your overrides
  for (const [k, s] of Object.entries(ovSliders)) s.set(r[k]);
  $$("[data-side]").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.side === r.side)));
  sideRadios?.sync();
  $("#ov-avatars").checked = !!r.avatars; $("#ov-animate").checked = !!r.animate;
  $("#ov-sublabel").value = S.overlay.sublabel || "";
  $("#ov-font").value = r.font;
  $("#ov-names").value = r.name_colors.startsWith("#") ? "single" : r.name_colors;
  $("#ov-namecol").value = r.name_colors.startsWith("#") ? r.name_colors : "#e2e2ea";
  $("#ov-namecol").closest(".field").hidden = !r.name_colors.startsWith("#");
  $("#ov-textcol").value = r.text_color; $("#ov-panelcol").value = r.panel_color;
  $("#ov-anim").value = r.animate ? r.anim : "none";
  for (const [id, k] of [["ov-bubbles", "bubbles"], ["ov-colon", "colon"], ["ov-timestamps", "timestamps"], ["ov-badges", "badges"], ["ov-fadetop", "fade_top"]]) $("#" + id).checked = !!r[k];
  if (ovSliders.bubble_opacity) ovSliders.bubble_opacity.input.closest(".slider").hidden = !r.bubbles;
  $$("#ov-skins [data-skin]").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.skin === (S.overlay.skin || "replay"))));
  skinRadios?.sync();
}

const SAMPLE_CHAT = {
  style: "dynamic", label: "Preview", accent: "#ff4fd8",
  crowd: [{ name: "nightOwl", role: "mod", avatar: "#3f51b5" }, { name: "pixel_fox", role: "member", avatar: "#009688" },
          { name: "toastrider", role: "viewer", avatar: "#ff5722" }, { name: "real_viewer", role: "real", avatar: "#ff9800" }],
  messages: [{ t: 0, user: "toastrider", text: "W play 🔥" }, { t: 0.1, user: "pixel_fox", text: "clip that" },
             { t: 0.2, user: "real_viewer", text: "hi from the drop page" }, { t: 0.3, user: "nightOwl", text: "chat behave 😤" }],
};
function wireSkins() {
  const host = $("#ov-skins");
  host.replaceChildren(...Object.entries(SKINS).map(([id, sk]) => {
    const cv = h("canvas", { width: 360, height: 220, "aria-hidden": "true" });
    const look = /^#[0-9a-f]{6}$/i.test(sk.values?.name_colors || "") ? sk.values.name_colors : "var(--area-look)"; // the light pool (card 15)
    const b = h("button.skin.catch-light", { type: "button", role: "radio", "data-skin": id, "data-key": id, "data-tip": sk.blurb || null, "aria-checked": "false", style: { "--light": look },
      onclick: () => {
        if ((S.overlay.skin || "replay") === id) return;
        applyOverlay(applySkin(S.overlay, id)); syncOverlayUI(); announce(`${sk.label} look.`);
      } }, cv, h("span", {}, sk.label));
    skinThumb(cv, SAMPLE_CHAT, id); // the same tile renderer as the Home page's look gallery
    return b;
  }));
  skinRadios = radioGroup(host);
  const set = (k) => (e) => applyOverlay({ [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  $("#ov-font").addEventListener("change", set("font"));
  $("#ov-textcol").addEventListener("input", set("text_color"));
  $("#ov-panelcol").addEventListener("input", (e) => { applyOverlay({ panel_color: e.target.value, ...(resolved().opacity < 0.3 ? { opacity: 0.8 } : {}) }); syncOverlayUI(); });
  $("#ov-namecol").addEventListener("input", (e) => applyOverlay({ name_colors: e.target.value }));
  $("#ov-names").addEventListener("change", (e) => { applyOverlay({ name_colors: e.target.value === "single" ? $("#ov-namecol").value : e.target.value }); syncOverlayUI(); });
  $("#ov-anim").addEventListener("change", (e) => { const v = e.target.value; applyOverlay(v === "none" ? { animate: false } : { animate: true, anim: v }); syncOverlayUI(); });
  for (const [id, k] of [["ov-bubbles", "bubbles"], ["ov-colon", "colon"], ["ov-timestamps", "timestamps"], ["ov-badges", "badges"], ["ov-fadetop", "fade_top"]])
    $("#" + id).addEventListener("change", (e) => { applyOverlay({ [k]: e.target.checked }); syncOverlayUI(); });
}

// ---------------------------------------------------------------- "What are you making?" presets (undoable)
function wirePresets() {
  const grid = $("#content-presets");
  grid.replaceChildren(...CONTENT_PRESETS.map((p) => h("button.cp", { type: "button", "data-preset": p.id, "data-tip": p.context, "aria-pressed": "false",
    onclick: () => applyPreset(p) }, h("span.cp-ico", { "aria-hidden": "true" }, p.icon), h("span", {}, p.name))));
  markPreset(store("slop_preset"));
}
function markPreset(id) { $$("#content-presets [data-preset]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.preset === id))); }

function applyPreset(p) {
  const before = { overlay: { ...S.overlay }, context: S.analysis.context, style: { ...S.style }, preset: store("slop_preset") || null };
  const notes = [];
  // placement + look: the preset's spot, keeping your sub-label; portrait presets stay "auto" so landscape videos still work
  const keepPlace = p.portrait && S.file && video.videoWidth > video.videoHeight; // a vertical layout on a landscape video
  if (keepPlace) notes.push("the vertical placement applies to vertical videos; the Shorts tab cuts vertical clips from this one");
  applyOverlay({ ...applySkin({ ...DEFAULT_OVERLAY, sublabel: S.overlay.sublabel }, p.skin), ...(keepPlace ? {} : p.overlay) });
  // analysis context (fixed once a video is analysed)
  if (!(S.job && S.job.status !== "failed")) { S.analysis.context = p.context; store("slop_analysis", S.analysis); $("#context").value = p.context; }
  else notes.push("this video's analysis is already done, so its context stays");
  // crowd
  const st = S.styles.presets.find((x) => x.name === p.style);
  if (st?.allowed) { S.style = { name: p.style, custom_id: null }; store("slop_style", S.style); }
  else if (st) notes.push(`the ${st.label} crowd is on Creator and Pro, so your crowd stays`);
  store("slop_preset", p.id); markPreset(p.id);
  S.presetUndo = before;
  renderStyles(); syncOverlayUI(); refreshSample(); renderPipeline();
  S.visitedLook = true; store("slop_visited_look", true); updateFlow();
  const undo = h("button.btn.sm", { type: "button", onclick: () => undoPreset() }, "Undo");
  $("#preset-undo").hidden = false;
  $("#preset-undo").replaceChildren(h("span.muted", {}, `Applied ${p.name}: context, chat spot, ${st?.allowed ? `${st.label} crowd, ` : ""}${SKINS[p.skin]?.label || p.skin} look. `), undo);
  undoToast(`${p.name} preset applied${notes.length ? ` (${notes.join("; ")})` : ""}.`, () => undoPreset());
}

function undoPreset() {
  const b = S.presetUndo; if (!b) return;
  S.presetUndo = null;
  Object.assign(S.overlay, b.overlay); S.overlayObj?.setOverlay(S.overlay); store("slop_overlay", S.overlay);
  if (!(S.job && S.job.status !== "failed")) { S.analysis.context = b.context; store("slop_analysis", S.analysis); $("#context").value = b.context; }
  S.style = b.style; store("slop_style", S.style);
  store("slop_preset", b.preset); markPreset(b.preset);
  renderStyles(); syncOverlayUI(); refreshSample(); renderPipeline();
  const hadFocus = $("#preset-undo").contains(document.activeElement);
  $("#preset-undo").hidden = true;
  if (hadFocus) $("#content-presets [aria-pressed=true], #content-presets button")?.focus();
  toast("Preset undone.");
}

// ---------------------------------------------------------------- the 4-step flow bar
function goMake() { $("#pipeline").scrollIntoView({ behavior: scrollBehavior(), block: "center" }); $("#pipe-actions button")?.focus({ preventScroll: true }); }
function wireFlow() {
  flow = flowBar((id) => {
    if (id === "pick") { if (S.file) { $("#file-meta").scrollIntoView({ behavior: scrollBehavior(), block: "center" }); $("#change-btn").focus({ preventScroll: true }); } else $("#file-input").click(); }
    else if (id === "look") goTab("tab-style");
    else if (id === "make") goMake();
    else goTab(S.file ? "tab-edit" : "tab-export");
  });
  $("#flow-host").replaceChildren(flow);
  updateFlow();
}
function updateFlow() {
  if (!flow) return;
  $("#flow-host").hidden = !S.file && !S.job; // the empty stage already says "pick your video"
  const made = !!S.chat && (!S.chatIsSample || S.sampleClip);
  const picked = !!S.file, look = S.visitedLook || !!S.job || S.sampleClip;
  flow.update({
    pick: picked ? "done" : "current",
    look: look && picked ? "done" : picked ? "current" : "todo",
    make: made && !S.chatIsSample ? "done" : S.busy ? "current" : picked && look && !made ? "current" : made ? "done" : "todo",
    finish: picked && made ? "current" : "todo",
  });
}

// ---------------------------------------------------------------- chat editor
function wireEditor() {
  editor = new ChatEditor({
    host: $("#p-edit"), video,
    onChange: (chat) => { showChat(chat); if (tabOpen("tab-shorts")) shorts?.refresh(); },
    onSave: saveEdits,
    onRedo: redoPart,
    redoInfo,
    creatorName: () => store("slop_creator_name") || S.chatSettings.streamer || "",
    toast: (m, k) => toast(m, k || "info"),
    // Signed-in edits of your own chat save themselves 4 s after you stop (at most every 15 s); autosaves keep
    // updating one "autosave" version on the server, Ctrl+S makes a new checkpoint. Sample-clip edits stay local.
    autosave: () => (editorMode() === "server" || (S.job && DEMO) ? { idle: 4000, gap: 15000 } : S.sampleClip && S.chatIsSample ? { idle: 1200, gap: 0 } : null),
  });
  editor.onRangeChange = drawStrip;
  // one way in from here; the stage beside it already offers the sample clip
  editor.emptyAction = editorPickAction = h("div.row", { style: { justifyContent: "center" } },
    h("button.btn.primary.sm", { type: "button", onclick: () => $("#file-input").click() }, icon("pick"), "Pick your video"));
  // your own video, no chat yet (chatPending): the way in is the pipeline's Make button, like the flow bar's step 3
  editorMakeAction = h("div.row", { style: { justifyContent: "center" } },
    h("button.btn.primary.sm", { type: "button", onclick: goMake }, icon("sparkle"), "Go to Make the chat"));
  editor.setEmpty("Pick a video to edit its chat in sync with the picture.");
}

async function saveEdits(chat, { auto = false } = {}) {
  const me = chat.crowd.find((u) => u.role === "creator");
  if (me) store("slop_creator_name", me.name);
  if (editor.mode === "server") {
    const r = await editorApi.saveChat(S.job.id, S.activeGen, chat, auto); // autosave updates its own version
    S.job = r.job; S.activeGen = r.generation;
    renderGens(); renderPipeline();
    if (!auto) toast(`Saved as version #${r.generation}. Exports and published pages use it.`);
    return `#${r.generation}`;
  }
  if (S.job) { // demo job: keep the version in memory
    const r = await localEditorApi.saveChat(S.job.id, S.activeGen, chat);
    S.localVersions.push({ n: r.generation, chat: r.chat, from: S.activeGen });
    S.activeGen = r.generation; renderGens();
    if (!auto) toast(`Kept as version #${r.generation} (demo: in this tab only).`);
    return `#${r.generation} (demo)`;
  }
  // sample chat: remember per crowd in this browser
  const all = sampleEdits();
  if (S.sampleClip) {
    all[chat.style] = { crowd: chat.crowd, messages: chat.messages, pinned: chat.pinned || [] };
    if (store("slop_sample_edits", all) === undefined && JSON.stringify(store("slop_sample_edits")) !== JSON.stringify(all)) throw new Error("This browser wouldn't store the edits (private mode or full storage). They stay in this tab until you reload.");
  }
  if (!auto) toast(S.sampleClip ? "Edits kept in this browser for the sample clip." : "This is the sample chat: edits stay in this tab. Make your own chat to save edits to your account.");
  return S.sampleClip ? "" : "this tab only";
}

function redoInfo(t0, t1) {
  const len = t1 - t0;
  if (!(len >= 2)) return { ok: false, why: "Pick at least 2 seconds." };
  if (len > 120.01) return { ok: false, why: "Redo at most 2 minutes at a time." };
  if (editor.mode !== "server") return { ok: true, note: S.job || DEMO ? "Demo: lines are reshuffled locally (free)." : "Sample: lines are reshuffled locally (free). On your own video the AI rewrites the part." };
  if (S.job?.expires_at && S.job.expires_at < Date.now() / 1000) return { ok: false, why: "This video's analysis has expired, so parts can't be redone." };
  const f = S.me?.limits?.extra_generation_factor ?? 0.25;
  const cost = Math.max(0.05, (len / 60) * f), left = S.me?.balance?.total_minutes ?? 0;
  if (left < cost) return { ok: false, why: `Needs about ${fmtMin(cost)} min; you have ${fmtMin(left)}.` };
  return { ok: true, note: `Costs about ${cost < 1 ? (Math.ceil(cost * 100) / 100).toFixed(2) : fmtMin(cost)} min of your ${fmtMin(left)} (refunded if it fails).${editor.dirty ? " Your unsaved edits are saved first (free)." : ""}` };
}

async function redoPart({ t0, t1, chat, dirty }) {
  if (editor.mode !== "server") {
    const r = await localEditorApi.regenerateWindow(S.job?.id, { t0, t1 }, chat);
    return r.chat;
  }
  let n = S.activeGen;
  if (dirty) { const r = await editorApi.saveChat(S.job.id, n, chat); n = r.generation; S.job = r.job; S.activeGen = n; renderGens(); }
  const r = await editorApi.regenerateWindow(S.job.id, { generation: n, t0, t1 });
  S.job = r.job; S.activeGen = r.generation;
  renderGens(); refreshMe();
  const fresh = await api.chatJson(S.job.id, r.generation);
  fresh.__saved = `#${r.generation}`;
  return fresh;
}

// ---------------------------------------------------------------- shorts
function wireShorts() {
  shorts = new ShortsPanel({
    host: $("#p-shorts"), video,
    getFile: () => S.file, getChat: shownChat, getOverlay: () => ({ ...S.overlay, label: DEFAULT_OVERLAY.label, label_scale: labelScale() }), getMe: () => S.me,
    getHype: () => (S.sampleClip && sampleHype) || null,
    isBusy: () => !!S.exportJob, setJob: (j) => { S.exportJob = j; refreshExportUI(); },
    toast: (m, k, ms) => toast(m, k || "info", ms), toastError,
    support: () => exportSupport,
    fileBase: () => (S.file?.name || "video").replace(/\.[^.]+$/, ""),
  });
  sampleClipInfo().then((c) => { sampleHype = c.hype.filter(([t]) => t >= c.start && t < c.start + c.len).map(([t, v]) => [t - c.start, v]); });
}
let sampleHype = null;

// ---------------------------------------------------------------- publish (watch pages, server/app/watch.py)
async function probePublish() {
  if (DEMO) { S.publishApi = false; return; }
  try { await editorApi.published(); S.publishApi = true; } catch (e) { S.publishApi = !(e instanceof ApiError && (e.status === 404 || e.status === 405)); }
}

// The dialog lives in publish.js (watch-pages agent): it finds an existing page for this generation, updates or
// unpublishes it, shows the plan limit and copies the link. Publishing copies the chat as it is now, so after saving
// edits (a new version) the creator re-publishes; the dialog updates the existing page.
function canPublish() { return !!(S.publishApi && S.job && S.activeGen && !S.chatIsSample && editorMode() === "server"); }
function openPublish() {
  if (!canPublish()) { toast("Make (or save) your own chat first, then publish it.", "warn"); return; }
  if (editor?.dirty) { toast("Save your edits first (Edit tab → Save edits), so the page shows them.", "warn"); return; }
  openPublishDialog({ jobId: S.job.id, generation: S.activeGen, overlay: S.overlay, title: S.job.title || "" }).catch(toastError);
}

// ---------------------------------------------------------------- your regulars (make-regulars.js)
// Under "Your chat is ready": the cast of the chat on the player (it follows the version you pick). Not for a sample.
function renderCast({ deal = false } = {}) {
  castEl?.remove(); castEl = null;
  if (S.chatIsSample || !S.job || !S.chat) return;
  castEl = castSheet(S.chat, { deal, onJump: (t) => {
    video.currentTime = Math.max(0, Math.min((video.duration || t + 2) - 0.05, t - 1.5)); // 1.5 s early so you hear it land
    $("#player").scrollIntoView({ behavior: scrollBehavior(), block: "nearest" });
  } });
  if (!castEl) return;
  $("#success").after(castEl);
  castEl.tick(video.currentTime || 0, !video.paused);
}

// ---------------------------------------------------------------- your chat goes live (make-live.js)
function startLive(gen) {
  if (!S.file || S.chatIsSample || !S.chat) return;
  const st = S.styles.presets.find((p) => p.name === gen?.style) || S.styles.custom.find((c) => `custom:${c.id}` === gen?.style);
  liveNow = goLive({ chat: S.chat, label: `#${gen?.n ?? S.activeGen ?? 1} ${st?.label || S.chat.label || "your crowd"}`, player: $("#player"), video,
    star: (t) => {
      const dur = video.duration || S.chat.duration; if (!dur) return;
      $("#strip-cell .gl-star")?.remove();
      $("#strip-cell").append(h("span.gl-star", { "aria-hidden": "true", title: `Best bit · ${fmtTime(t)}`, style: { left: `${(100 * Math.min(t, dur)) / dur}%` } }, icon("star")));
    } });
}

// ---------------------------------------------------------------- success screen
function showSuccess(gen) {
  const box = $("#success");
  const n = gen?.message_count;
  // each next step wears its area colour (edit = orange, crowd = slime, shorts/export = cyan, publish = gold)
  const btn = (label, ico, fn, cls = "") => h(`button.btn.sm${cls}`, { type: "button", onclick: fn }, icon(ico), label);
  box.hidden = false;
  const title = h("h3.success-title", { id: "success-title", tabindex: "-1" }, "Your chat is ready!");
  box.setAttribute("role", "region"); box.setAttribute("aria-labelledby", "success-title");
  box.replaceChildren(
    h("div.success-head", {},
      illustration("mascot-celebrate", { decorative: true, className: "success-art" }),
      h("div", {}, title, h("p.small.muted", {}, `${n ? `${n.toLocaleString()} messages` : "A fresh chat"} reacting to your video.`),
        h("div.success-acts", {},
          btn("Watch it", "play", () => { video.currentTime = 0; video.play().catch(() => {}); $("#player").scrollIntoView({ behavior: scrollBehavior(), block: "center" }); video.focus({ preventScroll: true }); }, ".primary"),
          btn("Edit lines", "edit", () => goTab("tab-edit"), ".area-editor"),
          btn("Another crowd", "crowd", () => goTab("tab-style"), ".area-ai"),
          btn("Make Shorts", "shorts", () => goTab("tab-shorts"), ".area-export"),
          btn("Export", "export", () => goTab("tab-export"), ".area-export"),
          // Publish: watch pages (server/app/watch.py). Shown only when that API answers on this server.
          canPublish() ? h("button.btn.sm.area-real", { type: "button", onclick: openPublish, "data-tip": "Puts this chat beside your YouTube upload at a shareable link (labelled AI; the over-the-video layout assumes 16:9)." }, icon("globe"), "Publish watch page") : null)),
      h("button.btn.ghost.sm.icon-btn", { type: "button", "aria-label": "Close the “chat is ready” box", onclick: () => { box.hidden = true; $("#pipe-title").setAttribute("tabindex", "-1"); $("#pipe-title").focus(); } }, icon("close"))));
  renderCast({ deal: true }); // "Meet your regulars", dealt once when the chat is ready
  announce(`Your chat is ready${n ? `: ${n.toLocaleString()} messages` : ""}. Press play to watch it.`);
  // move focus only when it would otherwise be lost (the Cancel button it was on is gone)
  if (!document.activeElement || document.activeElement === document.body) title.focus();
}

// ---------------------------------------------------------------- real comments
let postsLoaded = false;
function wireReal() {
  $("#p-real .p-head p").textContent = COPY.realBadge; // same words as Community → Comments
  $("#p-real .p-illo")?.replaceWith(illustration("real-viewers", { decorative: true, className: "p-illo" }));
  $$("input[name=real-src]").forEach((r) => r.addEventListener("change", () => { $("#post-pick").hidden = realSource() !== "post"; }));
  $("#premiere-file").addEventListener("change", async (e) => {
    const f = e.target.files[0]; if (!f) return;
    if (f.size > 20 * 1024 * 1024) { toast("That replay file is over 20 MB. Trim it or use a shorter Premiere.", "error"); e.target.value = ""; return; }
    const comments = extract.parseLiveChat(await f.text());
    if (!comments.length) { $("#premiere-info").textContent = `No chat messages found in “${f.name}”. Is it the .live_chat.json file from yt-dlp? Try picking it again.`; $("#premiere-file").setAttribute("aria-invalid", "true"); S.premiere = null; return; }
    $("#premiere-file").removeAttribute("aria-invalid");
    S.premiere = { name: f.name, file: f, comments, sentTo: null };
    $("#premiere-info").textContent = `${comments.length.toLocaleString()} messages from ${new Set(comments.map((c) => c.name)).size} viewers, ${fmtTime(comments[0].t)}–${fmtTime(comments.at(-1).t)}. They'll get the ✅ badge.`;
    $("#premiere-clear").hidden = false;
  });
  $("#premiere-clear").addEventListener("click", () => { S.premiere = null; $("#premiere-file").value = ""; $("#premiere-info").textContent = ""; $("#premiere-clear").hidden = true; });
}
const realSource = () => $("input[name=real-src]:checked").value;
async function loadPosts() {
  if (postsLoaded) return; postsLoaded = true;
  const counting = slopTyping("Counting your approved comments…"); // "Slop is typing"; #real-count is already the live region
  counting.removeAttribute("role");
  $("#real-count").replaceChildren(counting);
  $("#real-post").replaceChildren(h("option", { value: "" }, "Loading posts…"));
  try {
    const [{ posts }, cm] = await Promise.all([api.posts(), api.comments("approved", { unused: 1 })]);
    S.posts = posts || [];
    $("#real-post").replaceChildren(...(S.posts.length ? S.posts.map((p) => h("option", { value: p.id }, `${p.title} (${p.comment_counts?.approved ?? 0} approved)`)) : [h("option", { value: "" }, "No posts yet")]));
    const n = cm.counts?.approved_unused ?? (cm.comments || []).length;
    const cap = S.me?.limits?.real_comments;
    $("#real-count").textContent = `${n} approved comment${n === 1 ? "" : "s"} waiting to be used.${cap && cap !== "unlimited" ? ` Your plan weaves up to ${cap} per chat.` : ""}`;
  } catch (e) {
    const soon = e instanceof ApiError && (e.status === 404 || e.status === 405);
    $("#real-count").replaceChildren(soon ? "Community features are rolling out soon; your drop page isn't live yet." : "Couldn't load your comments right now. ",
      soon ? null : h("button.btn.sm.ghost", { type: "button", onclick: (ev) => { ev.preventDefault(); loadPosts(); } }, "Try again"));
    $("#real-post").replaceChildren(h("option", { value: "" }, "No posts loaded"));
    postsLoaded = false;
  }
}
function realOptions() {
  const src = realSource(), out = { source: src, replay: !!S.premiere };
  if (src === "post") { out.post_id = +$("#real-post").value || null; if (!out.post_id) out.source = "none"; }
  return out;
}
// The replay file is uploaded per job (PUT /replay); re-send when the file or offset changed.
async function syncReplay(jobId) {
  const off = +$("#premiere-offset").value || 0;
  if (S.premiere) {
    const key = `${jobId}:${off}`;
    if (S.premiere.sentTo === key) return;
    const r = await api.uploadReplay(jobId, S.premiere.file, off);
    S.premiere.sentTo = key;
    $("#premiere-info").textContent += ` Sent ${r.messages} to the server.`;
  } else if (S.job?.replay?.messages) {
    await api.deleteReplay(jobId).catch(() => {});
  }
}

// ---------------------------------------------------------------- pipeline
function estimateMinutes() { return video.duration ? Math.ceil(video.duration / 6) / 10 : 0; }

// Small screens: the main action (make / restyle / cancel) is also pinned to the bottom of the screen.
function renderMobileBar() {
  const bar = $("#m-bar"); if (!bar) return;
  const main = $("#pipe-actions button");
  bar.hidden = !S.file;
  if (bar.hidden) return;
  const mirror = main ? h(`button.${[...main.classList].join(".")}`, { type: "button", disabled: main.disabled, title: main.title || null,
    onclick: () => main.click() }, main.textContent) : null;
  mirror?.classList.remove("lg");
  bar.replaceChildren(...[mirror, h("button.btn", { type: "button", onclick: () => goTab("tab-export") }, "Export")].filter(Boolean));
}

function renderPipeline() {
  // the action buttons are rebuilt on every state change: keep keyboard focus in the same place
  const act = document.activeElement, inActs = $("#pipe-actions").contains(act), inBar = $("#m-bar").contains(act);
  const idx = inActs ? [...$("#pipe-actions").querySelectorAll("button")].indexOf(act) : inBar ? [...$("#m-bar").querySelectorAll("button")].indexOf(act) : -1;
  try { renderPipelineInner(); } finally { renderMobileBar(); renderRoomCost(); }
  if ((inActs || inBar) && !act.isConnected) {
    const list = [...(inBar && !$("#m-bar").hidden ? $("#m-bar") : $("#pipe-actions")).querySelectorAll("button:not([disabled])")];
    const t = $("#pipe-title");
    if (list.length) list[Math.min(Math.max(0, idx), list.length - 1)].focus({ preventScroll: true });
    else { t.setAttribute("tabindex", "-1"); t.focus({ preventScroll: true }); }
  }
}
// At-a-glance numbers above the pipeline message (time, cost, crowd). Hidden while a run is in progress.
function setChips(list, note = "") {
  const host = $("#pipe-chips");
  host.hidden = !list.length;
  host.replaceChildren(...list.map((c) => statChip(c)),
    note ? h("button.info-tip", { type: "button", "aria-label": "What's included", "data-tip": note }, icon("info")) : "");
}
const etaShort = (dur) => { const t = etaText(dur); return t === "about a minute" ? "~1 min" : t.replace("about ", "~").replace(" minutes", " min"); };

function renderPipelineInner() {
  const actions = $("#pipe-actions"), msg = $("#pipe-msg");
  $("#pipeline").hidden = !S.file && !S.job && !S.busy;
  actions.replaceChildren();
  setChips([]);
  if (!S.busy) showPaused(false);
  const j = S.job;
  lockAnalysis(!!j && j.status !== "failed");
  if (S.busy) {
    if (S.abort) actions.append(h("button.btn.danger", { type: "button", onclick: cancelRun }, icon("close"), "Cancel upload")); // only while uploading
    return;
  }
  const meta = styleMeta();
  if (!j || j.status === "failed" || j.status === "expired" || j.status === "purged") {
    $("#steps").hidden = !j; $("#gens-wrap").hidden = true;
    const est = estimateMinutes(), left = S.me?.balance?.total_minutes ?? 0;
    const enough = left >= est;
    msg.replaceChildren(!S.file ? "Pick the video this chat was made for to keep going."
      : S.sampleClip ? "The sample already has a chat to edit and export. Or let the AI write a fresh one."
      : "The AI watches your video once, then writes the chat.",
      S.file ? h("span.sr-only", {}, ` Uses about ${est} of your ${fmtMin(left)} minutes and takes ${etaText(video.duration)}. ${includedNote(est)}`) : "");
    if (S.file) setChips([
      { icon: "crowd", value: meta?.label || "…", label: "crowd", area: "ai" },
      { icon: "coins", value: `${est} min`, label: `of ${fmtMin(left)} left`, area: "real" },
      { icon: "clock", value: etaShort(video.duration), label: "to make", area: "look" },
    ], includedNote(est));
    if (j?.status === "failed") msg.prepend(h("b.pipe-failed", {}, icon("warning"), `Last run failed: ${j.error || "unknown error"}. Your minutes were refunded. `));
    if (S.file && !enough) msg.append(h("b.pipe-short", {}, ` You need ${fmtMin(est)} min for this video.`));
    const why = !S.file ? "Pick a video first" : !enough ? "Not enough minutes" : S.me?.service?.paused ? "New jobs are paused for a moment" : "";
    const go = h("button.btn.primary.lg", { type: "button", disabled: !!why, onclick: runNew, title: why || null, "aria-describedby": "pipe-msg" }, icon("zap"), "Make the chat");
    actions.append(go);
    if (S.file && !enough) actions.append(h("a.btn.lime", { href: "/account/#plan" }, icon("coins"), "Get more minutes"));
    return;
  }
  // existing job
  $("#gens-wrap").hidden = !j.generations?.length;
  renderGens();
  const ready = j.status === "ready", gen = j.state === "generating";
  if (ready && !gen) {
    const incl = j.included_generations_left > 0;
    msg.replaceChildren("This video is analysed. Restyle it with any crowd or settings, no new analysis needed.",
      h("span.sr-only", {}, incl ? ` ${j.included_generations_left} included restyle${j.included_generations_left === 1 ? "" : "s"} left.` : ` Included restyles used up: each extra one costs ${fmtMin(j.extra_generation_minutes)} min (refunded if it fails).`));
    setChips([
      { icon: "check-circle", value: "Analysed", label: "cached for this video", area: "export" },
      { icon: "crowd", value: meta?.label || "…", label: "next crowd", area: "ai" },
      incl ? { icon: "refresh", value: String(j.included_generations_left), label: `included restyle${j.included_generations_left === 1 ? "" : "s"} left`, area: "real" }
        : { icon: "coins", value: `${fmtMin(j.extra_generation_minutes ?? 0)} min`, label: "per extra restyle", area: "real" },
    ], incl ? "" : "Refunded if a restyle fails.");
    const paid = !incl && j.extra_generation_minutes != null;
    actions.append(h("button.btn.primary", { type: "button", onclick: restyle,
      title: paid ? `This restyle uses ${fmtMin(j.extra_generation_minutes)} of your ${fmtMin(S.me?.balance?.total_minutes ?? 0)} minutes` : "Included with this video" },
      icon("palette"), `Restyle as ${meta?.label || "…"}`, paid ? h("span.cost", {}, ` · ${fmtMin(j.extra_generation_minutes)} min`) : null),
      ...(canPublish() ? [h("button.btn", { type: "button", onclick: openPublish, title: `Publish version #${S.activeGen} as a watch page beside your YouTube video` }, icon("globe"), "Publish")] : []),
      h("button.btn.ghost", { type: "button", onclick: () => newJob() }, icon("plus"), "New video"));
  } else if (gen) msg.textContent = "Writing a new chat…";
}

// "Includes this chat and 1 restyle; extra restyles cost a quarter of the video's minutes (≈ 0.3 min)." From /api/me limits.
function includedNote(videoMin) {
  const n = S.me?.limits?.included_generations, f = S.me?.limits?.extra_generation_factor;
  if (!n) return "";
  const restyles = n - 1;
  const inc = restyles > 0 ? `Includes this chat and ${restyles} restyle${restyles === 1 ? "" : "s"}` : "Includes this chat";
  if (!f) return `${inc}.`;
  const share = { 0.5: "half", 0.25: "a quarter", 0.2: "a fifth", 0.1: "a tenth" }[f] || `${Math.round(f * 100)}%`;
  return `${inc}; extra restyles cost ${share} of the video's minutes${videoMin ? ` (≈ ${fmtMin(Math.ceil(videoMin * f * 100) / 100)} min)` : ""}.`;
}

function renderGens() {
  const j = S.job, wrap = $("#gens");
  if (!j) return;
  const local = S.localVersions.map((v) => ({ n: v.n, style: v.chat.style, status: "done", message_count: v.chat.messages.length, edit: { from: v.from, kind: "save" }, local: true }));
  wrap.replaceChildren(...[...(j.generations || []), ...local].map((g) => {
    const st = S.styles.presets.find((p) => p.name === g.style) || S.styles.custom.find((c) => `custom:${c.id}` === g.style);
    const label = st?.label || st?.name || g.style;
    const done = g.status === "done";
    const ed = g.edit ? (g.edit.kind === "window" ? `⟳ redo of #${g.edit.from}` : `✎ edit of #${g.edit.from}`) : "";
    return h("button.gen-chip", { type: "button", disabled: !done, "aria-pressed": String(S.activeGen === g.n && !S.chatIsSample),
      title: done ? `${g.message_count || ""} messages${ed ? ` · ${ed}` : ""}${g.local ? " (demo, this tab only)" : ""}` : g.status === "failed" ? (g.error || "failed") : g.status === "editing" ? "Redoing a part…" : g.retry_in_s != null ? "Waiting for OpenAI (retrying automatically)" : g.status,
      onclick: () => loadGeneration(g.n) },
    h("i", { style: { background: accentOf(st, "#888") }, "aria-hidden": "true" }), `#${g.n} ${label}`, ed ? [h("span.gen-ed", { "aria-hidden": "true" }, g.edit.kind === "window" ? "⟳" : "✎"), h("span.sr-only", {}, g.edit.kind === "window" ? " (part redone)" : " (edited)")] : null,
    done ? null : g.status === "failed" ? h("span.badge.bad", {}, "failed") : [h("span.spinner", { "aria-hidden": "true" }), h("span.sr-only", {}, g.status)]);
  }));
  const left = j.included_generations_left;
  $("#gens-note").textContent = left == null ? "" : left > 0 ? `· ${left} included restyle${left === 1 ? "" : "s"} left`
    : j.extra_generation_minutes != null ? `· extra restyles ${fmtMin(j.extra_generation_minutes)} min each` : "";
}

// "Watch it think" (make-think.js): the steps of a run, fed from the places that report progress below.
function mountThink(steps) {
  think?.destroy();
  think = thinkSteps($("#steps"), { steps, duration: video.duration || 0 });
  return think;
}
function endThink() { $("#steps").hidden = true; think?.destroy(); think = null; }
const thinking = () => !!think && !$("#steps").hidden;

async function runNew() {
  if (!S.file || S.busy) return;
  if (editor?.dirty && !(await confirmDiscard("Making a new chat"))) return;
  S.busy = true; S.abort = new AbortController();
  const signal = S.abort.signal;
  $("#success").hidden = true; castEl?.remove(); castEl = null; showPipeError(null); // the steps take over until it's ready
  renderPipeline(); updateFlow();
  $("#pipe-actions button")?.focus(); // "Make the chat" became "Cancel upload": keep focus on the action
  const view = mountThink(["snap", "send", "watch", "story", "cast", "write"]);
  live("Getting ready…", null, "Keep this tab open until the upload finishes. After that you can close it and come back.");
  let job = null;
  try {
    const probe = S.probe || (S.probe = await extract.probe(S.file, video));
    const meta = styleMeta();
    const body = {
      duration_s: Math.round(video.duration * 1000) / 1000, interval: S.analysis.interval, context: (S.analysis.context || "").trim() || "gameplay recording",
      settings: serverSettings(), has_audio: probe.hasAudio, audio_format: probe.audioFormat || "webm",
      width: video.videoWidth, height: video.videoHeight, title: S.file.name.replace(/\.[^.]+$/, "").slice(0, 120),
      real: realOptions(),
      ...(S.style.custom_id ? { custom_style_id: S.style.custom_id } : { style: S.style.name }),
    };
    if (!probe.hasAudio) body.audio_format = "webm";
    try { job = await api.createJob(body); } catch (e) {
      // a moderation hiccup ("Couldn't check that text right now") is usually gone a few seconds later: retry once
      if (!(e.status === 503 && /check that text/i.test(e.message))) throw e;
      live("Checking your text took a moment, trying again…");
      await new Promise((r) => setTimeout(r, 4000));
      job = await api.createJob(body);
    }
    S.job = job; rememberJobFile(job.id);
    history.replaceState(null, "", `?${new URLSearchParams({ ...(DEMO ? {} : {}), job: job.id })}`);
    const plan = job.upload;
    // adaptive sampling: listen to the audio on the device first, then grab a few extra frames at its sudden loud
    // moments (fast kills / jumpscares can fall between the regular frames). Extras are optional and upload after the
    // audio, so they can never use up upload budget the audio needs.
    view.listening();
    live("Listening for the loud moments…", null, "Keep this tab open until the upload finishes.");
    const sampling = await extract.adaptiveTimes(S.file, probe, plan.frames, { signal, duration: video.duration });
    const times = sampling.times, nRegular = plan.frames.timestamps.length, nFrames = times.length;
    const total = nFrames + (plan.audio.required ? plan.audio.segments.length : 0);
    let uploaded = 0;
    let framesDone = false;
    const bumpUpload = (n) => { uploaded += n; if (framesDone) view.sending(uploaded, total); };

    // frames: extract -> upload in batches (keep each request well under the size cap)
    let batch = [], bytes = 0, k = 0;
    const pending = [], extras = [];
    const flush = (optional = false) => {
      if (!batch.length) return;
      const b = batch; batch = []; bytes = 0;
      pending.push(api.uploadFrames(job.id, b, signal).then(() => bumpUpload(b.length), (e) => {
        if (!optional || e?.name === "AbortError") throw e;
        console.warn("extra frames skipped:", e); bumpUpload(b.length); // the analysis works without them
      }));
    };
    const add = (f, optional) => {
      batch.push(f); bytes += f.blob.size;
      if (batch.length >= 40 || bytes > (plan.max_request_bytes || 10e6) * 0.6) flush(optional);
    };
    for await (const f of extract.frames(S.file, times, { width: plan.frames.width || 512, maxBytes: plan.frames.max_frame_bytes, signal })) {
      if (k++ < nRegular) add(f, false); else extras.push(f);
      view.frame(f, { loud: k > nRegular, total: nFrames }); // the extras were grabbed at the loud moments
      live(`Reading frames… ${k}/${nFrames}`, k / nFrames, "Keep this tab open until the upload finishes.");
      if (pending.length > 2) await pending.shift();
    }
    flush();
    view.framesDone(); framesDone = true;
    view.sending(uploaded, total);

    // audio segments
    if (plan.audio.required) {
      const segs = plan.audio.segments;
      let n = 0;
      for await (const a of extract.audioSegments(S.file, segs, plan.audio.format, probe.audioPath, { signal,
        onProgress: (seg, p) => { const pct = Math.round(((n + p) / segs.length) * 100); view.sending(uploaded, total, `the audio, ${pct}% · ${uploaded}/${total} files`); live(`Extracting the audio… ${pct}%`, (n + p) / segs.length, "Keep this tab open until the upload finishes."); } })) {
        n++;
        if (a.blob.size > (plan.max_request_bytes || 10e6)) throw new Error(`Audio segment ${a.seg} is too large to upload (${fmtBytes(a.blob.size)}).`);
        pending.push(api.uploadAudio(job.id, a.seg, a.blob, signal).then(() => bumpUpload(1)));
        if (pending.length > 2) await pending.shift();
      }
    }
    for (const f of extras) add(f, true);
    flush(true);
    live(`Uploading… ${uploaded}/${total}`, uploaded / total, "Almost there: keep this tab open until the upload finishes.");
    await Promise.all(pending);
    if (S.premiere) await syncReplay(job.id);
    view.sent(total);

    S.abort = null; renderPipeline();
    job = await api.startJob(job.id);
    S.job = job;
    toast("Uploaded. The server is watching your video now. You can close this tab and come back.");
    refreshMe();
    await pollJob(view, null, { goesLive: true });
    endThink(); // done: "Your chat is ready" takes over from the progress list
  } catch (e) {
    if (e.name === "AbortError") {
      toast("Cancelled. Nothing was charged.", "warn");
      if (job && S.job?.status === "created") { try { await api.deleteJob(job.id); } catch { /* best effort */ } }
      S.job = null; endThink(); history.replaceState(null, "", location.pathname + (DEMO ? "" : ""));
    } else {
      think?.fail();
      if (job && S.job?.status === "created") { try { await api.deleteJob(job.id); } catch { /* */ } S.job = null; }
      showPipeError(e, S.job ? null : runNew);
    }
  } finally {
    S.busy = false; S.abort = null;
    refreshMe(); renderPipeline();
  }
}

function cancelRun() { S.abort?.abort(); }

async function pollJob(view, wantGen = null, { goesLive = false } = {}) {
  for (;;) {
    await new Promise((r) => setTimeout(r, document.hidden ? 5000 : 1800));
    let j;
    try { j = await api.getJob(S.job.id); } catch (e) { if (e instanceof ApiError && (e.status >= 500 || e.status === 0 || e.status === 429)) continue; throw e; } // blips: keep polling
    S.job = j;
    const pct = Math.round((j.progress || 0) * 100);
    // High demand: the server holds queued work (status stays queued / the generation stays queued) and resumes it
    // by itself. That's a wait, not an error.
    const paused = isPausedJob(j);
    // OpenAI itself is down: the server holds the work (minutes too) and tries again by itself (worker.OUTAGE_STAGE)
    const outage = j.waiting?.reason === "openai" ? j.waiting : null;
    const stage = stageText(j);
    const target = wantGen ? j.generations.find((g) => g.n === wantGen) : j.generations.at(-1);
    view?.job(j, target);
    if (outage) live(outage.message.replace(/\.$/, "…"), null, "Nothing to do on your side.");
    else if (j.status === "analyzing") live(`${stage || "Watching the video"}…`, Math.min(0.99, (j.progress || 0) / 0.7), "You can close this tab; it keeps going on the server.");
    else if (j.status === "queued") live(paused ? "Waiting in line (high demand)…" : "Waiting for a free spot…", null, "It starts by itself.");
    else if (j.status === "ready" && "peek" in j && !(j.peek?.cast && j.peek.cast.gen === target?.n)) live("Casting the room…", null, "Names, grudges and bets, before anyone types.");
    else if (j.status === "ready") live(`Writing the chat… ${fmtTime((Date.now() - (pollJob.t0 ||= Date.now())) / 1000)}`, null, "Usually 20–60 s. Every line is timed to the moment it reacts to.");
    showPaused(paused, outage);
    if (j.status === "failed") { showPaused(false); throw new Error(j.error || "Analysis failed. Your minutes were refunded."); }
    renderGens(); $("#gens-wrap").hidden = !j.generations?.length;
    if (j.status === "ready" && target && (target.status === "done" || target.status === "failed")) {
      showPaused(false);
      if (target.status === "failed") throw new Error(target.error || "Generating the chat failed. You weren't charged for it.");
      view?.finish(target);
      pollJob.t0 = 0;
      await loadGeneration(target.n, { force: true });
      showFirstLines();
      toast("Chat ready. Hit play! 🎉");
      showSuccess(target);
      if (goesLive) startLive(target); // the first finish of a new job: start at the best bit
      return j;
    }
  }
}

// The sample clip is the first impression of the product, so it opens paused on a moment with chat already on screen
// (like Home's poster frame, POSTER_T), not on an empty panel at 0:00: the first time where 4-6 lines show (5 if it
// can), once the newest has faded in. Only the sample clip, and only while nobody has pressed play or seeked yet;
// your own video starts where it starts.
function openSampleOnChat() {
  const times = (shownChat()?.messages || []).map((m) => m.t).filter(Number.isFinite).sort((a, b) => a - b);
  if (!S.sampleClip || !video.paused || video.currentTime > 0.05 || times.length < 4 || !(video.duration > 0)) return;
  const shown = (t) => times.filter((x) => x <= t).length; // the overlay stacks every line up to t (none had to scroll off yet)
  const at = [5, 4, 6].map((k) => times[k - 1] + 0.5).find((t) => Number.isFinite(t) && t < video.duration - 0.05 && shown(t) >= 4 && shown(t) <= 6);
  video.currentTime = Math.min(video.duration - 0.05, at ?? times[Math.min(4, times.length - 1)] + 0.5);
}

// A new chat on a paused player still at a moment before anyone types would sit there empty: move the paused
// playhead to where its first few lines are on screen. It never starts playback, and a playing video (or one already
// past the first lines) is left where it is.
function showFirstLines() {
  const times = (S.chat?.messages || []).map((m) => m.t).filter(Number.isFinite).sort((a, b) => a - b);
  if (!S.file || !video.paused || !times.length || !(video.duration > 0) || video.currentTime >= times[0]) return;
  video.currentTime = Math.min(video.duration - 0.05, times[Math.min(2, times.length - 1)] + 0.5); // + the lines' fade-in
}

const isPausedJob = (j) => /paused/i.test(j?.stage || "") && (j.status === "queued" || j.state === "generating");
// The note is a status region: its text stays the same while it shows (the countdown lives in #pipe-msg), so screen
// readers hear it once, not on every poll.
function showPaused(on, outage = null) {
  const el = $("#queue-note"); if (!el) return;
  el.hidden = !on && !outage;
  const upTo = Math.max(1, Math.round((outage?.max_wait_s || 1800) / 60));
  const text = outage ? `OpenAI, the AI service we use, is having trouble right now. Your video is safe and your minutes are held for it: we'll keep retrying automatically for up to ${upTo} minutes, and refund the minutes if it still can't be done. You can close this tab and come back later.`
    : "Lots of people are making chats right now, so yours is waiting in line. It starts by itself; your minutes are held for it. You can close this tab and come back later from the Community page.";
  if (!el.hidden && el.textContent !== text) el.textContent = text;
}

async function loadGeneration(n, { force = false } = {}) {
  if (!force && S.activeGen === n && !S.chatIsSample) return;
  if (!force && editor?.dirty && !(await confirmDiscard("Switching versions"))) return;
  try {
    const localV = S.localVersions.find((v) => v.n === n);
    let chat = localV ? structuredClone(localV.chat) : await api.chatJson(S.job.id, n);
    if (DEMO && S.sampleClip) chat = trimToClip(chat, await sampleClipInfo()); // demo fixtures cover the 5-min source
    S.activeGen = n;
    setChat(chat, false, { label: `#${n}` });
    renderGens(); updateFlow();
  } catch (e) { toastError(e); }
}

async function restyle() {
  if (S.busy) return;
  if (editor?.dirty && !(await confirmDiscard("Restyling"))) return;
  S.busy = true; renderPipeline(); $("#success").hidden = true; castEl?.remove(); castEl = null; // the steps take over until it's ready
  try {
    await syncReplay(S.job.id);
    const body = { settings: serverSettings(), real: realOptions(), ...(S.style.custom_id ? { custom_style_id: S.style.custom_id } : { style: S.style.name }) };
    const j = await api.generate(S.job.id, body);
    S.job = j;
    const n = Math.max(...j.generations.map((g) => g.n));
    renderGens(); live("Writing a new crowd with the cached analysis…", null, "Usually 20–60 s.");
    const view = mountThink(["cast", "write"]); // the video is already analysed: it starts at casting the room
    await pollJob(view, n);
    endThink();
  } catch (e) { think?.fail(); showPipeError(e, restyle); renderCast(); } finally { S.busy = false; refreshMe(); renderPipeline(); }
}

// Inline error under "Make the chat", with what to do next (try again / top up / pick another file).
function showPipeError(e, retry = null) {
  const box = $("#pipe-error");
  if (!e) { box.hidden = true; box.replaceChildren(); return; }
  if (e?.name === "AbortError") return;
  console.warn(e);
  const msg = e instanceof ApiError ? e.friendly : (e?.message || String(e));
  const money = e instanceof ApiError && e.status === 402;
  box.hidden = false;
  // the Cancel button that had focus is gone once the run ends: land on "Try again"
  setTimeout(() => { if (!document.activeElement || document.activeElement === document.body) (box.querySelector("button") || box).focus(); }, 0);
  box.replaceChildren(illustration("mascot-lost", { decorative: true, className: "pe-art" }), h("div", {}, h("b", {}, "That didn't work. "), msg, " ",
    h("div.row.tight", { style: { marginTop: "8px" } },
      retry ? h("button.btn.sm", { type: "button", onclick: () => { showPipeError(null); retry(); } }, icon("refresh"), "Try again") : null,
      money && S.me ? h("a.btn.sm.lime", { href: "/account/#plan" }, icon("coins"), "Get more minutes") : null,
      h("button.btn.sm.ghost", { type: "button", onclick: () => showPipeError(null) }, "Dismiss"),
      h("a.small", { href: "/help/#getting-started" }, "Help"))));
}

async function newJob(quiet = false) {
  if (!quiet && editor?.dirty && !(await confirmDiscard("Starting a new video"))) return;
  S.job = null; S.activeGen = null; S.localVersions = []; history.replaceState(null, "", location.pathname + (DEMO ? "?demo=1" : ""));
  endThink(); $("#success").hidden = true; S.chatIsSample = true;
  if (!quiet) { if (editor) editor.savedRev = editor.rev; refreshSample(); }
  renderPipeline(); updateFlow();
}

// Live progress line under "Make the chat": what's happening + time left (from the step's own progress rate).
let liveT = { label: "", t0: 0 };
const sayProgress = progressAnnouncer({ every: 15000, step: 20 });
function live(label, frac, sub = "") {
  if (!thinking()) sayProgress(label, frac); // the steps announce their own changes (make-think.js), once each
  const key = label.replace(/[\d/%:.…]+/g, "");
  if (key !== liveT.label) liveT = { label: key, t0: performance.now() };
  const el = (performance.now() - liveT.t0) / 1000;
  const eta = frac > 0.04 && frac < 1 && el > 2 ? el / frac - el : null;
  const msg = $("#pipe-msg");
  msg.replaceChildren(h("span", {}, h("b", {}, label), eta != null ? h("span.muted", {}, ` · about ${fmtTime(eta + 1)} left`) : null, sub ? h("span.muted", {}, ` ${sub}`) : null));
}
const STAGES = { transcribing: "Transcribing what's said", describing: "Watching the frames", "describing frames": "Watching the frames", queued: "Waiting for a free spot", analyzed: "Analysed" };
function stageText(j) { const s = (j.stage || "").toLowerCase(); return STAGES[s] || (s.startsWith("generating") ? "Writing the crowd" : j.stage || ""); }
// Rough end-to-end estimate before starting (frames on this device + server analysis + writing).
function etaText(dur) {
  const frames = Math.ceil(dur / (S.analysis.interval || 4));
  const secs = 15 + frames * 0.15 + (dur / 60) * 9 + 30;
  return secs < 90 ? "about a minute" : `about ${Math.round(secs / 60)} minutes`;
}

function rememberJobFile(id) {
  const m = store("slop_jobfiles") || {};
  m[id] = { name: S.file.name, size: S.file.size, duration: video.duration, w: video.videoWidth, h: video.videoHeight };
  const keys = Object.keys(m); if (keys.length > 60) delete m[keys[0]];
  store("slop_jobfiles", m);
}

async function reopenJob(id) {
  try {
    const j = await api.getJob(id);
    S.job = j;
    const loc = (store("slop_jobfiles") || {})[id];
    if (!S.file) stageEmpty?.reopen({ name: j.title || id, file: loc?.name || "" }); // the empty stage asks for the file
    if (j.status === "ready") {
      const done = j.generations.filter((g) => g.status === "done").at(-1);
      if (done) await loadGeneration(done.n);
      if (j.state === "generating") { S.busy = true; renderPipeline(); $("#pipe-msg").textContent = "Writing a new chat…"; const view = mountThink(["cast", "write"]); pollJob(view).then(endThink, (e) => { think?.fail(); toastError(e); }).finally(() => { S.busy = false; renderPipeline(); }); }
    } else if (j.status === "queued" || j.status === "analyzing") {
      S.busy = true; renderPipeline(); $("#pipe-msg").textContent = "The server is working on this video. You can close this tab and come back.";
      const view = mountThink(["watch", "story", "cast", "write"]);
      pollJob(view).then(endThink, (e) => { think?.fail(); toastError(e); }).finally(() => { S.busy = false; renderPipeline(); });
    } else if (j.status === "created") {
      toast("That upload never finished. Start again with the video.", "warn"); S.job = null;
    }
    renderPipeline();
  } catch (e) { toastError(e); }
}

async function refreshMe() {
  try { const me = await api.me(); S.me = me; setAccount(me); } catch { /* keep old */ }
}

// ---------------------------------------------------------------- export
let exportSupport = null;
function wireExport() {
  $$("input[name=ex-kind]").forEach((r) => r.addEventListener("change", refreshExportUI));
  $$("[data-range]").forEach((b) => { b.dataset.key = b.dataset.range; b.addEventListener("click", () => {
    $$("[data-range]").forEach((x) => x.setAttribute("aria-checked", String(x === b)));
    rangeRadios.sync();
    $("#range-fields").hidden = b.dataset.range !== "custom";
    checkRange(false);
  }); });
  const rangeRadios = radioGroup($("[data-range]").parentElement);
  $$("[data-now]").forEach((b) => b.addEventListener("click", () => { $("#" + b.dataset.now).value = video.currentTime.toFixed(1); checkRange(false); announce(`${b.dataset.now === "ex-start" ? "Start" : "End"} set to ${video.currentTime.toFixed(1)} seconds.`); }));
  for (const id of ["ex-start", "ex-end"]) $("#" + id).addEventListener("input", () => checkRange(false));
  $("#ex-go").addEventListener("click", runExport);
  $("#ex-cancel").addEventListener("click", () => S.exportJob?.cancel());
  exporter.support().then((s) => { exportSupport = s; refreshExportUI(); });
}

function exportKind() { return $("input[name=ex-kind]:checked").value; }
const customRange = () => $("[data-range=custom]").getAttribute("aria-checked") === "true";
// inline range check: {start, end} or null (and the message under the fields)
function checkRange(strict = true) {
  const duration = video.duration || S.chat?.duration || 0;
  const err = $("#ex-range-err"), a = $("#ex-start"), b = $("#ex-end");
  let msg = "";
  checkRange.bad = null;
  if (customRange()) {
    const s = +a.value, e = +b.value;
    if (a.value === "" || !isFinite(s)) { msg = "Enter where the part starts, in seconds."; checkRange.bad = a; }
    else if (b.value === "" || !isFinite(e)) { msg = "Enter where the part ends, in seconds."; checkRange.bad = b; }
    else if (s < 0) { msg = "Start can't be before 0."; checkRange.bad = a; }
    else if (duration && s >= duration) { msg = `Start must be before the end of the video (${duration.toFixed(1)} s).`; checkRange.bad = a; }
    else if (!(e > s + 0.2)) { msg = "End must be after the start."; checkRange.bad = b; }
  }
  const show = !!msg && (strict || err.dataset.shown === "1");
  err.hidden = !show; err.textContent = show ? msg : ""; err.dataset.shown = show ? "1" : "";
  for (const el of [a, b]) if (show) el.setAttribute("aria-invalid", "true"); else el.removeAttribute("aria-invalid");
  if (msg) return null;
  return customRange() ? { start: Math.max(0, +a.value), end: Math.min(duration || Infinity, +b.value) } : { start: 0, end: duration };
}
function gate() { return exporter.parseGate(S.me?.limits?.export); }

function refreshExportUI() {
  if (!S.me) return;
  const kind = exportKind(), g = gate(), greenOk = !!S.me.limits?.green_screen;
  const kg = $("#kind-green"); kg.setAttribute("aria-disabled", String(!greenOk));
  kg.querySelector("input").disabled = !greenOk;
  $("#green-lock").replaceChildren(greenOk ? "" : h("span.badge.lock", {}, icon("lock"), "Creator"));
  $("#ex-video-opts").hidden = kind === "json";
  $("#solid-wrap").hidden = kind !== "green";
  const srcW = video.videoWidth || S.chat?.width || 1920, srcH = video.videoHeight || 1080, srcShort = Math.min(srcW, srcH);
  const res = $("#ex-res"), prev = res.value;
  const opts = [2160, 1440, 1080, 720, 480].filter((r) => r <= srcShort || r === 480);
  const planName = (r) => (r > 1080 ? "Pro" : r > 720 ? "Creator" : "");
  res.replaceChildren(...[h("option", { value: "source", disabled: srcShort > g.short }, `Source (${srcW}×${srcH})${srcShort > g.short ? ` · ${planName(srcShort)}` : ""}`),
    ...opts.filter((r) => r !== srcShort).map((r) => h("option", { value: r, disabled: r > g.short }, `${r}p${r > g.short ? ` · ${planName(r)} 🔒` : ""}`))]);
  res.value = [...res.options].some((o) => o.value === prev && !o.disabled) ? prev : ([...res.options].find((o) => !o.disabled)?.value || "480");
  const fps = $("#ex-fps"), pf = fps.value;
  fps.replaceChildren(h("option", { value: 60, disabled: g.fps < 60 }, `60${g.fps < 60 ? " · Creator 🔒" : ""}`), h("option", { value: 30 }, "30"));
  fps.value = pf && !(+pf > g.fps) ? pf : String(Math.min(60, g.fps));
  if (kind === "green") { fps.value = "30"; fps.disabled = true; } else fps.disabled = false;
  $("#ex-gate-note").textContent = `Your ${PLAN_NAMES[S.me.plan] || ""} plan exports up to ${S.me.limits?.export || "720p30"}.`;
  const sup = $("#export-support");
  const needsVideo = kind === "burned" && !S.file;
  if (kind !== "json" && exportSupport && !exportSupport.ok) { sup.hidden = false; sup.className = "notice bad"; sup.textContent = exportSupport.why; }
  else if (needsVideo) { sup.hidden = false; sup.className = "notice ex-need"; sup.replaceChildren(icon("pick"), "Pick your video first (it stays on your device)."); }
  else sup.hidden = true;
  const noChat = !S.chat || chatPending(); // your own video before its first chat: nothing of yours to export yet
  $("#ex-go").disabled = noChat || needsVideo || (kind !== "json" && exportSupport && !exportSupport.ok) || !!S.exportJob;
  $("#ex-go").replaceChildren(icon(kind === "json" ? "download" : "export"), kind === "json" ? "Download chat.json" : kind === "green" ? "Export green-screen MP4" : "Export MP4");
  if (chatPending()) $("#ex-gate-note").textContent += " Make the chat first, then export it.";
  else if (S.chatIsSample && kind !== "json" && !S.sampleClip) $("#ex-gate-note").textContent += " (You're exporting the sample chat; make yours first for the real thing.)";
  if (editor?.dirty) $("#ex-gate-note").textContent += " Includes your unsaved chat edits.";
}

async function runExport() {
  const kind = exportKind();
  const base = (S.file?.name || S.job?.title || "video").replace(/\.[^.]+$/, "");
  const styleName = S.chat?.style || "chat";
  if (kind === "json") {
    exporter.download(new Blob([JSON.stringify(S.chat, null, 1)], { type: "application/json" }), `${base}.aisloplivechat.${styleName}.chat.json`);
    return;
  }
  const g = gate();
  const srcW = video.videoWidth || 1920, srcH = video.videoHeight || 1080;
  const resVal = $("#ex-res").value;
  const cap = Math.min(g.short, resVal === "source" ? Math.min(srcW, srcH) : +resVal);
  const fps = Math.min(g.fps, +$("#ex-fps").value || 30);
  const duration = video.duration || S.chat.duration;
  const custom = customRange();
  const range = checkRange(true);
  if (!range) { checkRange.bad?.focus(); return; }
  const fname = `${base}.aisloplivechat.${styleName}${kind === "green" ? ".greenscreen" : ""}.mp4`;
  // Long exports stream straight to disk (Chrome/Edge) instead of holding the whole file in memory.
  let handle = null;
  if (range.end - range.start > 150 && exportSupport?.saveToDisk) {
    try { handle = await exporter.pickSaveFile(fname); } catch (e) { if (e.name === "AbortError") return; }
  }
  const overlay = { ...S.overlay, label: DEFAULT_OVERLAY.label, label_scale: labelScale(), ...(kind === "green" && $("#ex-solid").checked ? { opacity: 1 } : {}) };
  $("#ex-progress").hidden = false; $("#ex-result").hidden = true; $("#ex-bar").style.width = "0%"; $("#ex-pbar").setAttribute("aria-valuenow", 0);
  const t0 = performance.now();
  const say = progressAnnouncer({ every: 10000, step: 25 });
  say("Export started. Keep this tab open and visible.");
  const onProgress = (p) => {
    const pct = Math.round(p * 100);
    $("#ex-bar").style.width = `${pct}%`; $("#ex-pbar").setAttribute("aria-valuenow", pct);
    const el = (performance.now() - t0) / 1000, eta = p > 0.02 ? el / p - el : null;
    const txt = `${pct}%${eta != null ? ` · about ${fmtTime(eta)} left` : ""}`;
    $("#ex-status").textContent = txt;
    say(`Export started. Keep this tab open and visible. ${txt}`, p);
  };
  if (kind === "burned") {
    S.exportJob = exporter.burnedIn({ file: S.file, chat: S.chat, overlay, cap, maxFps: fps, range: custom ? range : null, handle, onProgress });
  } else {
    const { width, height } = exporter.capSize(srcW, srcH, cap);
    S.exportJob = exporter.greenScreen({ chat: S.chat, overlay, width, height, fps: 30, range, handle, onProgress });
  }
  refreshExportUI();
  $("#ex-cancel").focus(); // the Export button is disabled now: keep focus on something useful
  try {
    const r = await S.exportJob.promise;
    const secs = (performance.now() - t0) / 1000;
    const res = $("#ex-result"); res.hidden = false;
    if (r.blob) {
      exporter.download(r.blob, fname);
      const url = URL.createObjectURL(r.blob);
      res.replaceChildren(illustration("mascot-celebrate", { decorative: true, className: "or-art" }),
        h("div.or-body", {}, h("span.badge.ok", {}, icon("check"), "Exported"), h("span.small", {}, `${r.width}×${r.height} · ${fmtBytes(r.blob.size)} · ${secs.toFixed(1)} s`),
          h("a.btn.sm", { href: url, download: fname }, icon("download"), "Download again")));
    } else res.replaceChildren(illustration("mascot-celebrate", { decorative: true, className: "or-art" }),
      h("div.or-body", {}, h("span.badge.ok", {}, icon("check"), "Saved"), h("span.small", {}, `${fname} · ${r.width}×${r.height} · ${secs.toFixed(0)} s`)));
    r.warnings.forEach((w) => toast(w, "warn", 8000));
    toast(`Export finished: ${fname} is in your downloads.`, "ok");
    if (DEV_HOST) window.__lastExport = { ...r, blob: undefined, size: r.blob?.size, seconds: secs, kind };
  } catch (e) {
    if (e.name === "AbortError" || e.name === "ConversionCanceledError" || /cancel/i.test(e.message)) toast("Export cancelled.", "warn");
    else {
      toastError(e); if (DEV_HOST) window.__lastExport = { error: e.message };
      const res = $("#ex-result"); res.hidden = false;
      res.replaceChildren(h("div.or-body", {}, h("span.badge.bad", {}, icon("warning"), "Failed"), h("span.small", {}, `${e?.message || "The export stopped."} Try a lower resolution or a shorter part.`),
        h("button.btn.sm", { type: "button", onclick: runExport }, icon("refresh"), "Try again")));
    }
  } finally {
    const hadFocus = $("#ex-progress").contains(document.activeElement) || document.activeElement === document.body;
    S.exportJob = null; $("#ex-progress").hidden = true; refreshExportUI();
    if (hadFocus) ($("#ex-result:not([hidden]) button, #ex-result:not([hidden]) a") || $("#ex-go")).focus();
  }
}
