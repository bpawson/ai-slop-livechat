// Easy setup (/start/): sign in -> what you make -> your channel -> your community -> your bio link -> first chat.
// One thing per screen, every step skippable, at most two short lines of copy. Progress is saved on the server
// (GET/PUT /api/setup) with a localStorage copy, so it resumes on any device (and works signed out / in the demo).
// Everything technical lives on /help/technical/ (technical setup). Finishing lands in Make (/app.html) with the
// chosen preset (?preset=ID); Make and Community then stop showing their "Finish setup" strip.
import { api, ApiError, DEMO, DEMO_STYLES } from "./api.js";
import { renderHeader, footer, h, toast, toastError, announce, copyButton, signInForm, getMe, setBusy, store,
  registerCommands, prefersReducedMotion } from "./ui.js";
import { setFieldError } from "./form-errors.js";
import { CONTENT_PRESETS } from "./overlay-presets.js";
import { planLock, SOURCE_INFO, sourceLine, COPY } from "./onboarding.js";
import { SKINS } from "./skins.js";
import { icon as sharedIcon, illustration } from "./visual.js";
import { qrSvg } from "../start/qr.js";

const STEPS = [
  { id: "account", title: "Let's get you set up", nav: "Sign in", ico: "wave", illo: "mascot-wave" },
  { id: "make", title: "What do you make?", nav: "What you make", ico: "game" },
  { id: "channel", title: "Your channel", nav: "Your channel", ico: "tv", illo: "mascot-curious" },
  { id: "community", title: "Bring your community", nav: "Your community", ico: "chat", illo: "real-viewers" },
  { id: "biolink", title: "Your bio link", nav: "Bio link", ico: "link", illo: "export-share" },
  { id: "first", title: "Make your first chat", nav: "First chat", ico: "spark" },
  { id: "done", title: "You're all set", nav: "Done", ico: "party", illo: "setup-done" },
];
const COUNTED = STEPS.length - 1; // "done" is the summary, not a step
const LOCAL_KEY = DEMO ? "slop_setup_demo_v1" : "slop_setup_v1"; // the demo never mixes with a real account
const CROWD = Object.fromEntries(DEMO_STYLES.map((s) => [s.name, s.label]));
const PAGE_BASE = () => (W.facts?.profile?.page_url || `${location.origin}/c/`).replace(/\/c\/.*$/, "/c/");

const W = {
  me: null, facts: null, state: { done: [], skipped: [] }, step: null, discordResult: null,
  channel: null, manual: false, editChannel: false, handleOk: null, posted: null,
};

// ---------------------------------------------------------------- tiny icon set (decorative, aria-hidden)
const ICONS = {
  wave: '<path d="M7 12.5 5.2 10.7a1.6 1.6 0 0 1 2.3-2.3l3 3M10 9.6 7.4 7a1.6 1.6 0 0 1 2.3-2.3l3.9 3.9M12.2 7.2l-.9-.9a1.6 1.6 0 0 1 2.3-2.3l4.6 4.6c2.6 2.6 2.6 6.4 0 9s-6.4 2.6-9 0L5 13.4a1.6 1.6 0 0 1 2.3-2.3l1.2 1.2"/>',
  game: '<rect x="2.5" y="7" width="19" height="11" rx="5"/><path d="M7.5 10.5v4M5.5 12.5h4"/><circle cx="15.5" cy="11.5" r=".9" fill="currentColor"/><circle cx="17.8" cy="13.7" r=".9" fill="currentColor"/>',
  tv: '<rect x="2.5" y="5" width="19" height="13" rx="3"/><path d="m10 9 5 2.5-5 2.5z" fill="currentColor"/><path d="M8 21h8"/>',
  chat: '<path d="M4 5.5h12a2 2 0 0 1 2 2V14a2 2 0 0 1-2 2H9l-4 3.5V16H4a2 2 0 0 1-2-2V7.5a2 2 0 0 1 2-2z"/><path d="M18 9h2a2 2 0 0 1 2 2v6.5a2 2 0 0 1-2 2h-1V22l-3-2.5h-4"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3.2-3.2a4 4 0 0 0-5.7-5.7l-1.4 1.4"/><path d="M14 10a4 4 0 0 0-5.7 0l-3.2 3.2a4 4 0 0 0 5.7 5.7l1.4-1.4"/>',
  spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
  party: '<path d="m4 20 5-13 8 8z"/><path d="M14 4c0 2 1 3 3 3M19 10c1-1 2-1 3 0M16 2.5l.5 1.5M20.5 6.5 22 6"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  skip: '<path d="M6 12h12"/>',
  discord: '<path d="M8.5 6.5c-1.7.3-3 .9-4 1.6C3 10.6 2.5 13.4 2.7 16.6c1.3 1 2.8 1.7 4.3 2.1l1-1.6M15.5 6.5c1.7.3 3 .9 4 1.6 1.5 2.5 2 5.3 1.8 8.5-1.3 1-2.8 1.7-4.3 2.1l-1-1.6M7.5 16.5c2.8 1.3 6.2 1.3 9 0M8.5 6.5l.6 1.2a13 13 0 0 1 5.8 0l.6-1.2"/><circle cx="9.3" cy="12.5" r="1.3" fill="currentColor"/><circle cx="14.7" cy="12.5" r="1.3" fill="currentColor"/>',
  inbox: '<path d="M3 13.5 5.5 5h13l2.5 8.5V19H3z"/><path d="M3 13.5h5l1.5 2.5h5L16 13.5h5"/>',
  paste: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M8.5 10h7M8.5 13.5h7M8.5 17h4"/>',
  hook: '<circle cx="6" cy="17" r="3"/><circle cx="18" cy="17" r="3"/><circle cx="12" cy="6" r="3"/><path d="m10.5 8.6-3 5.7M13.5 8.6l3 5.7M9 17h6"/>',
  yt: '<rect x="2.5" y="5.5" width="19" height="13" rx="4"/><path d="m10 9.5 4.5 2.5L10 14.5z" fill="currentColor"/>',
  x: '<path d="M4 4l16 16M20 4 4 20"/>',
  pin: '<path d="M9 3h6l-1 6 3 3H7l3-3zM12 12v9"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  doc: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>',
  play: '<path d="M7 5v14l12-7z" fill="currentColor"/>',
  qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM18 18h3v3h-3z"/>',
};
// the shared icon set (icons.js) where it has the glyph; the few setup-only ones above otherwise
const SHARED = { check: "check", arrow: "arrow-right", back: "arrow-left", link: "link", paste: "paste", hook: "webhook", qr: "qr",
  pin: "pin", chat: "chat", spark: "sparkle", tv: "video", x: "share", doc: "code", yt: "video-comments", user: "user" };
function icon(name, cls = "ico") {
  if (SHARED[name]) { try { return sharedIcon(SHARED[name], { className: cls.replace(/^ico\s*/, "") }); } catch { /* fall back */ } }
  const t = document.createElement("template");
  t.innerHTML = `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[name] || ""}</svg>`;
  return t.content.firstChild;
}

// ---------------------------------------------------------------- state
const stepIndex = (id) => STEPS.findIndex((s) => s.id === id);
const stepById = (id) => STEPS.find((s) => s.id === id);
const local = () => store(LOCAL_KEY) || {};

function isDone(id) {
  const st = W.state, f = W.facts;
  const marked = (st.done || []).includes(id);
  switch (id) {
    case "account": return !!W.me;
    case "make": return !!st.preset;
    case "channel": return !!f?.profile;
    case "community": return marked || !!f?.discord?.linked;
    case "biolink": return marked || (f?.open_posts || 0) > 0;
    case "first": return marked || (f?.jobs || 0) > 0;
    case "done": return !!st.finished_at;
    default: return marked;
  }
}
const isSkipped = (id) => !isDone(id) && (W.state.skipped || []).includes(id);
const status = (id) => (isDone(id) ? "done" : isSkipped(id) ? "skipped" : "todo");

function save(patch) {
  for (const [k, v] of Object.entries(patch)) {
    if (k === "finished") { if (v) W.state.finished_at = Math.floor(Date.now() / 1000); else delete W.state.finished_at; } else if (v === "" || v == null) delete W.state[k];
    else W.state[k] = v;
  }
  store(LOCAL_KEY, W.state);
  if (W.me) return api.saveSetup(patch).then((r) => { if (r?.state) { W.state = { done: [], skipped: [], ...r.state }; store(LOCAL_KEY, W.state); } }, () => { /* kept locally */ });
  return Promise.resolve();
}
function mark(id, how = "done") {
  const done = new Set(W.state.done || []), skipped = new Set(W.state.skipped || []);
  if (how === "done") { done.add(id); skipped.delete(id); } else { skipped.add(id); }
  return save({ done: STEPS.map((s) => s.id).filter((s) => done.has(s)), skipped: STEPS.map((s) => s.id).filter((s) => skipped.has(s)) });
}

async function refresh() {
  if (!W.me) return;
  try {
    const r = await api.setup();
    W.facts = r.facts;
    W.state = { done: [], skipped: [], ...r.state };
  } catch (e) { if (!(e instanceof ApiError && e.status === 401)) console.warn(e); }
}

function firstOpenStep() {
  if (W.state.finished_at) return "done";
  if (!W.me) return "account";
  const want = W.state.step;
  if (want && stepById(want) && want !== "account" && !isDone(want)) return want;
  return STEPS.find((s) => s.id !== "done" && status(s.id) === "todo")?.id || "done";
}

// ---------------------------------------------------------------- shell
const el = {};
function shell() {
  const main = document.getElementById("main");
  el.rail = h("ol.st-rail-list");
  el.stage = h("div.st-stage-body");
  el.progress = h("div.st-progress", { "aria-hidden": "true" }, h("i"));
  el.count = h("p.st-count");
  el.nav = h("div.st-nav");
  el.status = h("p.sr-only", { role: "status", "aria-live": "polite" });
  main.replaceChildren(
    h("div.st-shell", {},
      h("aside.st-rail", {},
        h("p.st-eyebrow", {}, "Easy setup"),
        h("nav", { "aria-label": "Setup steps" }, el.rail),
        h("a.st-tech", { href: "/help/technical/" }, icon("doc"), h("span", {}, "Technical setup"), h("span.sr-only", {}, " (all the details)"))),
      h("section.st-stage", { "aria-labelledby": "st-title" }, el.progress, el.count, el.stage, el.nav)),
    el.status);
}

function renderRail() {
  el.rail.replaceChildren(...STEPS.map((s, i) => {
    const st = status(s.id), current = s.id === W.step;
    const label = s.id === "done" ? "Done" : s.nav;
    const sr = current ? " (current step)" : st === "done" ? " (done)" : st === "skipped" ? " (skipped)" : "";
    return h(`li.st-rail-item.is-${st}${current ? ".is-current" : ""}`, {},
      h("a", { href: `#${s.id}`, "aria-current": current ? "step" : null },
        h("span.st-dot", { "aria-hidden": "true" }, st === "done" ? icon("check") : st === "skipped" ? icon("skip") : s.id === "done" ? icon("party") : String(i + 1)),
        h("span.st-rail-label", {}, label), h("span.sr-only", {}, sr)));
  }));
}

function go(id, { focus = true, replace = false } = {}) {
  if (!stepById(id)) id = "account";
  if (location.hash !== `#${id}`) history[replace ? "replaceState" : "pushState"](null, "", `${location.pathname}${location.search}#${id}`);
  show(id, { focus });
}

function show(id, { focus = true } = {}) {
  const prev = W.step;
  W.step = id;
  const s = stepById(id), i = stepIndex(id);
  if (id !== "done" && W.me && W.state.step !== id) save({ step: id });
  const counted = id === "done" ? COUNTED : i + 1;
  el.progress.firstChild.style.width = `${Math.round((id === "done" ? 1 : i / COUNTED) * 100)}%`;
  el.count.textContent = id === "done" ? "Setup complete" : `Step ${counted} of ${COUNTED}`;
  document.title = `${id === "done" ? "Done" : `Step ${counted} of ${COUNTED}: ${s.title}`} · Easy setup · AI Slop Livechat`;
  const view = VIEWS[id]();
  const title = h("h1", { id: "st-title", tabindex: "-1" }, s.title);
  let illo = null;
  if (s.illo) { try { illo = illustration(s.illo, { decorative: true, size: "sm", eager: true, className: "st-illo" }); } catch { illo = null; } }
  const head = h("header.st-head", {}, h("span.st-badge", { "aria-hidden": "true" }, icon(s.ico, "ico lg")),
    h("div.st-head-text", {}, title, view.lede ? h("p.st-lede", {}, view.lede) : null), illo);
  const body = h("div.st-view", { dataset: { step: id } }, head, view.body);
  if (prev && prev !== id && !prefersReducedMotion()) body.classList.add(stepIndex(prev) < i ? "from-right" : "from-left");
  el.stage.replaceChildren(body);
  renderNav(view);
  renderRail();
  if (focus) title.focus({ preventScroll: false });
  view.after?.();
}

function renderNav(view) {
  const i = stepIndex(W.step);
  const back = i > 0 ? h("button.btn.ghost", { type: "button", onclick: () => go(STEPS[i - 1].id) }, icon("back"), "Back") : h("span");
  const right = h("div.st-nav-right");
  if (view.skip !== false && W.step !== "done") {
    right.append(h("button.btn.ghost", { type: "button", onclick: async () => { await mark(W.step, "skip"); toast(`Skipped “${stepById(W.step).nav}”. It's in the list whenever you want it.`); next(); } },
      view.skipLabel || "Skip for now"));
  }
  if (view.primary) {
    const btn = h(`${view.primary.href ? "a" : "button"}.btn.primary.lg.st-go`, { type: view.primary.href ? null : "button", href: view.primary.href || null },
      view.primary.label, view.primary.noArrow ? null : icon("arrow"));
    btn.addEventListener("click", async (e) => {
      if (view.primary.href && !view.primary.run) return;
      e.preventDefault();
      if (btn.getAttribute("aria-busy") === "true") return;
      setBusy(btn, true);
      try { const ok = await view.primary.run(); if (ok !== false && view.primary.href) location.href = view.primary.href; } catch (err) { toastError(err); } finally { setBusy(btn, false); }
    });
    right.append(btn);
  }
  el.nav.replaceChildren(back, right);
}

async function next() {
  const i = stepIndex(W.step);
  const after = STEPS.slice(i + 1).find((s) => s.id === "done" || status(s.id) !== "done");
  go(after ? after.id : "done");
}
async function completeAndNext() { await mark(W.step, "done"); next(); }

// ---------------------------------------------------------------- shared bits
function needAccount(what) {
  return {
    lede: `Sign in first to ${what}. It takes one email.`,
    body: h("div.st-card.st-center", {}, h("p", {}, "This step saves things to your account."),
      h("button.btn.primary", { type: "button", onclick: () => go("account") }, "Sign in or sign up")),
    primary: null,
  };
}

function presetById(id) { return CONTENT_PRESETS.find((p) => p.id === id) || null; }

// a little 16:9 (or 9:16) screen with the chat panel where this preset puts it
function miniScreen(p, { large = false } = {}) {
  const o = p.overlay, portrait = !!p.portrait;
  const panel = h("span.ms-panel", { style: {
    [o.side === "left" ? "left" : "right"]: `${o.margin * 100}%`, width: `${o.width * 100}%`,
    top: `${o.top * 100}%`, height: `${(o.bottom - o.top) * 100}%` } },
  h("i"), h("i"), h("i"), h("i"));
  const skin = SKINS[p.skin]?.values || {};
  if (skin.opacity === 0 || skin.bubbles) panel.classList.add("is-bare");
  return h(`span.ms${portrait ? ".is-portrait" : ""}${large ? ".is-large" : ""}`, { "aria-hidden": "true", dataset: { preset: p.id } },
    h("span.ms-frame", { dataset: { side: o.side } }, h("span.ms-ico", {}, p.icon), panel));
}

function setText(node, text, cls) { node.textContent = text; if (cls !== undefined) node.className = cls; }

// ---------------------------------------------------------------- views
const VIEWS = {
  account() {
    if (W.me) {
      return {
        lede: "You're signed in. Five quick steps and your channel is ready.",
        body: h("div.st-card.st-signed", {}, icon("check", "ico ok"),
          h("p", {}, "Signed in as ", h("b", {}, W.me.user?.email || "you"), h("span.st-chip", {}, `${W.me.limits?.name || W.facts?.plan || ""} plan`))),
        primary: { label: "Let's go", run: () => completeAndNext() },
        skip: false,
      };
    }
    const form = signInForm({ next: "/start/?signed_in=1#make", compact: true, title: "Sign in or sign up" });
    return {
      lede: "Enter your email and we send a one-time sign-in link. New accounts get 10 free minutes.",
      body: h("div.st-signin", {}, form),
      skipLabel: "Just look around",
      after: () => document.getElementById("signin-email")?.focus(),
    };
  },

  make() {
    const chosen = W.state.preset;
    const err = h("p.field-error", { id: "make-err", hidden: true });
    const grid = h("div.st-presets", { role: "radiogroup", "aria-labelledby": "st-title", "aria-describedby": "make-err" },
      CONTENT_PRESETS.map((p) => {
        const input = h("input.st-radio", { type: "radio", name: "preset", value: p.id, id: `pre-${p.id}`, checked: p.id === chosen });
        input.addEventListener("change", () => {
          err.hidden = true;
          save({ preset: p.id });
          setText(el.status, `${p.name} picked. ${CROWD[p.style] || p.style} crowd, ${SKINS[p.skin]?.label || p.skin} look.`);
          renderRail();
        });
        return h("label.st-preset", { for: `pre-${p.id}` }, input, miniScreen(p),
          h("span.st-preset-name", {}, p.name),
          h("span.st-preset-meta", {}, `${CROWD[p.style] || p.style} · ${SKINS[p.skin]?.label || p.skin}`));
      }));
    return {
      lede: "Pick the closest match. It places the chat clear of your HUD and picks a crowd.",
      body: h("div", {}, grid, err),
      primary: { label: "Continue", run: async () => {
        if (!W.state.preset) { err.hidden = false; err.textContent = "Pick one of these, or skip this step."; grid.querySelector("input")?.focus(); announce(err.textContent, "assertive"); return false; }
        await completeAndNext();
      } },
    };
  },

  channel() {
    if (!W.me) return needAccount("set up your page");
    const prof = W.facts?.profile;
    if (prof && !W.editChannel) {
      return {
        lede: "Your drop page is ready. Viewers leave comments there.",
        body: h("div.st-card.st-profile", {},
          avatar(prof.avatar_url, prof.display_name || prof.handle),
          h("div.st-profile-text", {}, h("p.st-profile-name", {}, prof.display_name || prof.handle),
            h("p.st-mono", {}, `${PAGE_BASE().replace(/^https?:\/\//, "")}${prof.handle}`)),
          h("button.btn.sm", { type: "button", onclick: () => { W.editChannel = true; show("channel"); } }, "Change")),
        primary: { label: "Continue", run: () => completeAndNext() },
      };
    }
    return channelEditor(prof);
  },

  community() {
    if (!W.me) return needAccount("connect your community");
    const f = W.facts || {}, allowed = f.allowed || {}, prof = f.profile;
    const tiles = [];
    // drop box: a real switch
    const on = !!prof?.dropbox_open;
    const sw = h("button.st-switch", { type: "button", role: "switch", "aria-checked": String(on), "aria-labelledby": "t-dropbox", "aria-describedby": "t-dropbox-d" }, h("span.st-switch-knob"));
    sw.addEventListener("click", async () => {
      const want = sw.getAttribute("aria-checked") !== "true";
      sw.setAttribute("aria-checked", String(want)); sw.disabled = true;
      try { await ensureProfile({ dropbox_open: want }); await refresh(); setText(el.status, want ? "Drop page open." : "Drop page closed."); }
      catch (e) { sw.setAttribute("aria-checked", String(!want)); toastError(e); } finally { sw.disabled = false; }
    });
    tiles.push(tile("inbox", "t-dropbox", SOURCE_INFO.dropbox.name, sourceLine("dropbox"), sw));
    // Discord
    if (allowed.discord) {
      let action;
      if (f.discord?.linked) action = h("span.st-ok", {}, icon("check"), `Linked${f.discord.label ? ` to ${f.discord.label}` : ""}`);
      else if (f.discord?.oauth) {
        action = h("button.btn.st-discord", { type: "button", onclick: (e) => startDiscord(e.currentTarget) }, icon("discord"), "Add to Discord");
      } else if (f.discord?.configured) action = h("a.btn.sm", { href: "/dashboard.html#integrations" }, "Link with a code", h("span.sr-only", {}, " in Community"));
      else action = h("span.small.muted", {}, "Not on this server yet");
      tiles.push(tile("discord", "t-discord", SOURCE_INFO.discord.name, sourceLine("discord"), action));
    }
    tiles.push(tile("paste", "t-paste", SOURCE_INFO.paste.name, sourceLine("paste"), h("a.btn.sm", { href: "/dashboard.html#integrations" }, "Open", h("span.sr-only", {}, " in Community"))));
    if (allowed.webhook) tiles.push(tile("hook", "t-hook", SOURCE_INFO.webhook.name, sourceLine("webhook"), h("a.btn.sm", { href: "/dashboard.html#integrations" }, "Open", h("span.sr-only", {}, " in Community"))));
    return {
      lede: COPY.integrations,
      body: h("div", {}, discordNotice(), h("ul.st-tiles", { role: "list" }, tiles),
        allowed.discord ? null : planLock("Discord, YouTube import and the webhook are on Creator and Pro.")),
      primary: { label: "Continue", run: () => completeAndNext() },
    };
  },

  biolink() {
    if (!W.me) return needAccount("get your link");
    const prof = W.facts?.profile;
    if (!prof) {
      return {
        lede: "First, a page for your link. We can make it right now.",
        body: h("div.st-card.st-center", {},
          h("p", {}, "Your page: ", h("b.st-mono", {}, `${PAGE_BASE().replace(/^https?:\/\//, "")}${W.facts?.suggested_handle || "you"}`)),
          h("div.row", {}, h("button.btn.primary", { type: "button", onclick: async (e) => { setBusy(e.currentTarget, true); try { await ensureProfile({ dropbox_open: true }); await refresh(); show("biolink"); } catch (err) { toastError(err); } finally { setBusy(e.currentTarget, false); } } }, "Create my page"),
            h("button.btn", { type: "button", onclick: () => go("channel") }, "Choose a different name"))),
        primary: null,
      };
    }
    const url = prof.page_url || `${location.origin}/c/${prof.handle}`;
    const field = h("input.st-link-input", { type: "text", readOnly: true, value: url, id: "bio-url", "aria-label": "Your drop page link", onfocus: (e) => e.target.select() });
    const qrBox = h("div.st-qr");
    try { const t = document.createElement("template"); t.innerHTML = qrSvg(url, { title: `QR code for ${url}` }); qrBox.append(t.content.firstChild); } catch { qrBox.hidden = true; }
    const tips = h("ul.st-tips", { role: "list" },
      h("li", {}, icon("yt"), h("span", {}, h("b", {}, "YouTube"), " Studio → Customization → Links")),
      h("li", {}, icon("pin"), h("span", {}, h("b", {}, "Discord"), " Pin it in your server")),
      h("li", {}, icon("x"), h("span", {}, h("b", {}, "X, TikTok, Instagram"), " Paste it in your bio")));
    return {
      lede: "Put this link everywhere. Viewers' comments can end up in your videos.",
      body: h("div.st-bio", {},
        h("div.st-bio-main", {},
          h("div.st-link", {}, field, copyButton(() => url, { label: "Copy link", className: "btn primary", source: field }),
            h("a.btn", { href: url.replace(/^https?:\/\/[^/]+/, ""), target: "_blank", rel: "noopener" }, "Open", h("span.sr-only", {}, " your page (new tab)"))),
          tips, teaserBox()),
        h("figure.st-qr-wrap", {}, qrBox,
          h("figcaption", {}, h("span", {}, "Scan to open"),
            h("button.btn.sm", { type: "button", onclick: () => downloadQr(url, prof.handle) }, icon("qr"), "Save QR")))),
      primary: { label: "Continue", run: () => completeAndNext() },
    };
  },

  first() {
    const p = presetById(W.state.preset) || CONTENT_PRESETS[0];
    const qs = new URLSearchParams({ sample: "1", preset: p.id });
    const href = W.me ? `/app.html?${qs}` : `/app.html?demo=1&${qs}`;
    const mins = W.me?.balance?.total_minutes;
    return {
      lede: "We'll open Make with a sample clip and your preset. Then try your own video.",
      body: h("div.st-first", {},
        h("a.st-first-card", { href, onclick: (e) => { e.preventDefault(); finishTo(href); } },
          miniScreen(p, { large: true }),
          h("span.st-first-play", { "aria-hidden": "true" }, icon("play")),
          h("span.st-first-cap", {}, h("b", {}, "Sample clip"), ` · ${p.name} preset`)),
        h("ul.st-facts", { role: "list" },
          h("li", {}, h("b", {}, "Free to try"), " The sample costs no minutes"),
          W.me ? h("li", {}, h("b", {}, mins != null ? `${Math.round(mins * 10) / 10} min` : "Your minutes"), " left for your own videos") : h("li", {}, h("b", {}, "No account?"), " It opens the demo"),
          h("li", {}, h("b", {}, "Undo anything"), " Presets and looks are one click to change")),
        W.me ? h("p.small", {}, h("a", { href: `/app.html?preset=${p.id}`, onclick: (e) => { e.preventDefault(); finishTo(`/app.html?preset=${p.id}`); } }, "Use my own video instead"))
          : h("p.small", {}, h("a", { href: "#account" }, "Sign in to use your own video"))),
      primary: { label: "Open Make", href, run: async () => { await finishAll(); return true; } },
    };
  },

  done() {
    if (!W.state.finished_at && W.me) save({ finished: true });
    const make = W.state.preset ? `/app.html?preset=${encodeURIComponent(W.state.preset)}` : "/app.html";
    // the step list beside this already shows done / skipped: here only what's still open, each with its action
    const open = STEPS.filter((s) => s.id !== "done" && status(s.id) !== "done");
    const rows = open.map((s) => {
      const st = status(s.id);
      return h(`li.st-sum.is-${st}`, {},
        h("span.st-dot", { "aria-hidden": "true" }, st === "skipped" ? icon("skip") : String(stepIndex(s.id) + 1)),
        h("span.st-sum-label", {}, s.nav, h("span.sr-only", {}, st === "skipped" ? ": skipped" : ": not done yet")),
        h("a.btn.sm", { href: `#${s.id}` }, "Do it now", h("span.sr-only", {}, `: ${s.nav}`)));
    });
    return {
      lede: open.length ? "You're ready to make chats. The rest can wait until you want it." : "Everything is ready. Change any of it later in Community or Account.",
      body: h("div.st-done", {},
        open.length ? h("div", {}, h("h2.st-sub", {}, "Left for later"), h("ol.st-summary", {}, rows)) : null,
        h("div.st-next", {},
          nextCard("/dashboard.html#comments", "chat", "Community", "Approve what viewers send"),
          nextCard("/account/", "user", "Account", "Plan, minutes and billing"))),
      skip: false,
      primary: { label: "Start making", href: make },
    };
  },
};

function nextCard(href, ico, title, sub) {
  return h("a.st-next-card", { href }, icon(ico, "ico lg"), h("span", {}, h("b", {}, title), h("span.small.muted", {}, sub)));
}

function tile(ico, id, title, desc, action) {
  return h("li.st-tile", {}, h("span.st-tile-ico", { "aria-hidden": "true" }, icon(ico, "ico lg")),
    h("span.st-tile-text", {}, h("b", { id }, title), h("span.small.muted", { id: `${id}-d` }, desc)),
    h("span.st-tile-act", {}, action));
}

function avatar(url, name) {
  if (url) return h("img.st-avatar", { src: url, alt: "", width: 56, height: 56, referrerpolicy: "no-referrer" });
  return h("span.st-avatar.is-initial", { "aria-hidden": "true" }, String(name || "?").trim().charAt(0).toUpperCase() || "?");
}

async function ensureProfile(patch = {}) {
  if (W.facts?.profile) return api.saveProfile(patch);
  return api.saveProfile({ dropbox_open: true, ...patch }); // the server picks a free handle from the email
}

async function startDiscord(btn) {
  setBusy(btn, true, "Opening Discord…");
  try {
    if (!W.facts?.profile) { await ensureProfile({ dropbox_open: true }); }
    const { url } = await api.discordOAuthStart("start");
    location.href = url;
  } catch (e) { toastError(e); setBusy(btn, false); }
}

const DISCORD_RESULTS = {
  linked: ["ok", "Discord is linked. Members can send comments with /slop."],
  cancelled: ["info", "No problem: Discord wasn't added. Try again whenever you like."],
  expired: ["bad", "That took a little too long. Press Add to Discord again."],
  signin: ["bad", "You were signed out on the way back. Sign in, then press Add to Discord again."],
  taken: ["bad", "That server is linked to another creator. A server manager can run /slop-unlink there first."],
  plan: ["bad", "Discord is on Creator and Pro."],
  noguild: ["bad", "We couldn't tell which server you picked. Try again, or link it with a code in Community → Integrations."],
  config: ["bad", "One-click Discord isn't switched on here. Link it with a code in Community → Integrations instead."],
  error: ["bad", "Something went wrong linking Discord. Try again, or link it with a code in Community → Integrations."],
};
function discordNotice() {
  const r = W.discordResult;
  if (!r || !DISCORD_RESULTS[r]) return null;
  const [kind, msg] = DISCORD_RESULTS[r];
  return h(`div.notice.${kind}.st-notice`, { role: kind === "bad" ? "alert" : "status" }, msg,
    kind === "bad" && r !== "plan" ? h("span", {}, " ", h("a", { href: "/help/technical/#discord-troubleshooting" }, "Troubleshooting")) : null);
}

function teaserBox() {
  if (W.posted) {
    return h("div.st-teaser.is-done", {}, icon("check", "ico ok"), h("p", {}, "Posted: ", h("b", {}, W.posted), ". It's on your page now."));
  }
  const input = h("input", { type: "text", id: "teaser", maxlength: 100, placeholder: "e.g. Amusement park run, Friday", autocomplete: "off" });
  const form = h("form.st-teaser", { novalidate: true },
    h("label", { for: "teaser" }, "What's your next video?"),
    h("div.st-teaser-row", {}, input, h("button.btn", { type: "submit" }, "Post it")),
    h("p.tiny.faint", { id: "teaser-hint" }, COPY.teaser));
  input.setAttribute("aria-describedby", "teaser-hint");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const title = input.value.trim();
    if (!title) { setFieldError(input, "Type a few words about it first."); input.focus(); return; }
    setFieldError(input, "");
    const btn = form.querySelector("button");
    setBusy(btn, true);
    try {
      await api.createPost({ title, body: "Drop your predictions. The best ones might show up in the chat ✅", open: true });
      W.posted = title; await refresh(); mark("biolink");
      const done = teaserBox(); done.tabIndex = -1;
      form.replaceWith(done); done.focus();
      setText(el.status, "Your post is on your page now.");
    } catch (err) {
      setFieldError(input, err instanceof ApiError ? err.friendly : String(err?.message || err)); input.focus();
    } finally { setBusy(btn, false); }
  });
  return form;
}

function downloadQr(url, handle) {
  const t = document.createElement("template");
  t.innerHTML = qrSvg(url);
  const svg = t.content.firstChild, size = 720;
  const img = new Image();
  img.onload = () => {
    const c = document.createElement("canvas"); c.width = c.height = size;
    const ctx = c.getContext("2d"); ctx.imageSmoothingEnabled = false; ctx.drawImage(img, 0, 0, size, size);
    c.toBlob((blob) => {
      if (!blob) return;
      const a = h("a", { href: URL.createObjectURL(blob), download: `drop-page-${handle}-qr.png` });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      setText(el.status, "QR code saved as a PNG.");
    }, "image/png");
  };
  img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(svg));
}

// Opening Make from the last step finishes setup (the summary at #done still lists anything skipped).
function finishAll() { return Promise.all([mark("first"), save({ step: "done", ...(W.me ? { finished: true } : {}) })]); }
function finishTo(href) { finishAll().finally(() => { location.href = href; }); }

// ---------------------------------------------------------------- channel step (lookup + handle)
function channelEditor(prof) {
  const yt = W.facts?.youtube || {};
  const canLookup = yt.configured && !W.manual;
  const wrap = h("div.st-channel");
  const res = W.channel;
  const handleIn = h("input.st-handle-input", { type: "text", id: "handle", autocomplete: "off", spellcheck: "false", maxlength: 30,
    value: res?.handle_suggestion || prof?.handle || W.facts?.suggested_handle || "", "aria-describedby": "handle-status" });
  const nameIn = h("input", { type: "text", id: "dname", maxlength: 40, autocomplete: "nickname",
    value: res?.title || prof?.display_name || "" });
  const hStatus = h("p.st-handle-status", { id: "handle-status", role: "status", "aria-live": "polite" });
  const alts = h("div.st-alts");
  let timer = 0, seq = 0;
  const check = () => {
    clearTimeout(timer);
    const v = handleIn.value.trim();
    W.handleOk = null;
    if (!v) { setText(hStatus, "Pick a name for your page.", "st-handle-status"); alts.replaceChildren(); return; }
    setText(hStatus, "Checking…", "st-handle-status is-wait");
    timer = setTimeout(async () => {
      const my = ++seq;
      try {
        const r = await api.checkHandle(v);
        if (my !== seq) return;
        W.handleOk = r.available ? r.handle : null;
        if (r.available) setText(hStatus, r.handle === v.toLowerCase() ? "Available" : `Available as ${r.handle}`, "st-handle-status is-ok");
        else setText(hStatus, r.message || "Not available", "st-handle-status is-bad");
        alts.replaceChildren(...(r.alternatives || []).map((a) => h("button.st-alt", { type: "button", onclick: () => { handleIn.value = a; check(); handleIn.focus(); } },
          a, h("span.sr-only", {}, " (use this name)"))));
        if (r.alternatives?.length) alts.prepend(h("span.small.muted", {}, "Try: "));
      } catch (e) { if (my === seq) setText(hStatus, e instanceof ApiError ? e.friendly : "Couldn't check right now.", "st-handle-status is-bad"); }
    }, 300);
  };
  handleIn.addEventListener("input", check);

  const handleField = h("div.field.st-handle", {},
    h("label", { for: "handle" }, "Your page"),
    h("div.st-handle-row", {}, h("span.st-handle-prefix", { "aria-hidden": "true" }, PAGE_BASE().replace(/^https?:\/\//, "")), handleIn),
    hStatus, alts);

  if (canLookup && !res) {
    const input = h("input", { type: "text", id: "yt-input", placeholder: "youtube.com/@yourchannel", autocomplete: "off", spellcheck: "false", inputmode: "url" });
    const btn = h("button.btn.primary", { type: "submit" }, "Find my channel");
    const form = h("form.st-lookup", { novalidate: true },
      h("label", { for: "yt-input" }, "Channel link or @handle"),
      h("div.st-lookup-row", {}, input, btn));
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const v = input.value.trim();
      if (!v) { setFieldError(input, "Paste your channel link, like youtube.com/@you."); input.focus(); return; }
      setFieldError(input, "");
      setBusy(btn, true, "Looking up your channel…");
      try {
        W.channel = await api.youtubeChannel(v);
        show("channel", { focus: false });
        document.getElementById("handle")?.focus();
        setText(el.status, `Found ${W.channel.title}. Your page name is filled in.`);
      } catch (err) {
        if (err instanceof ApiError && err.status === 503) { W.manual = true; show("channel", { focus: false }); toast("Channel lookup isn't available here. Fill it in by hand."); return; }
        setFieldError(input, err instanceof ApiError ? err.friendly : String(err?.message || err)); input.focus();
      } finally { setBusy(btn, false); }
    });
    wrap.append(form, h("p.small", {}, h("button.linkish", { type: "button", onclick: () => { W.manual = true; show("channel", { focus: false }); document.getElementById("dname")?.focus(); } }, "Type it in by hand instead")));
    return {
      lede: "Paste your YouTube channel. We fill in your name, picture and page link.",
      body: wrap, primary: null, after: () => input.focus(),
    };
  }

  if (res) {
    wrap.append(h("div.st-card.st-found", {},
      avatar(res.avatar_url, res.title),
      h("div.st-profile-text", {}, h("p.st-profile-name", {}, res.title), res.handle ? h("p.small.muted", {}, `@${res.handle}`) : null),
      h("button.btn.sm.ghost", { type: "button", onclick: () => { W.channel = null; show("channel", { focus: false }); document.getElementById("yt-input")?.focus(); } }, "Not you?")));
  }
  wrap.append(h("div.field", {}, h("label", { for: "dname" }, "Display name"), nameIn), handleField);
  if (res?.latest_video && res.can_import) wrap.append(importBox(res.latest_video));
  if (!res && yt.configured) wrap.append(h("p.small", {}, h("button.linkish", { type: "button", onclick: () => { W.manual = false; show("channel", { focus: false }); } }, "Look up my channel instead")));
  queueMicrotask(check);
  return {
    lede: res ? "Check your page name, then save. You can change it later." : "Name your page. This is the link viewers use.",
    body: wrap,
    primary: { label: prof ? "Save changes" : "Save my page", run: async () => {
      const name = nameIn.value.trim();
      const want = handleIn.value.trim();
      if (!want) { setFieldError(handleIn, "Pick a name for your page."); handleIn.focus(); return false; }
      setFieldError(handleIn, "");
      try {
        const body = { handle: W.handleOk || want, display_name: name || undefined };
        if (res?.avatar_url && !prof?.avatar_url) body.avatar_url = res.avatar_url;
        if (!prof) body.dropbox_open = true;
        await api.saveProfile(body);
      } catch (err) {
        const msg = err instanceof ApiError ? err.friendly : String(err?.message || err);
        if (err instanceof ApiError && [409, 422].includes(err.status)) { setFieldError(handleIn, msg); handleIn.focus(); announce(msg, "assertive"); return false; }
        throw err;
      }
      W.editChannel = false;
      await refresh();
      toast("Your page is saved.");
      await completeAndNext();
    } },
  };
}

function importBox(v) {
  const out = h("p.small", { role: "status" });
  const btn = h("button.btn", { type: "button" }, icon("yt"), "Import comments from your latest video");
  btn.addEventListener("click", async () => {
    setBusy(btn, true, "Importing comments…");
    try {
      const r = await api.youtubeImport({ url: v.url });
      out.textContent = r.imported ? `${r.imported} comments are waiting for your review in Community.` : "No new comments to import from that video.";
      btn.hidden = true;
    } catch (e) { out.textContent = e instanceof ApiError ? e.friendly : String(e?.message || e); } finally { setBusy(btn, false); }
  });
  return h("div.st-card.st-import", {},
    v.thumb ? h("img.st-thumb", { src: v.thumb, alt: "", width: 120, height: 68, referrerpolicy: "no-referrer" }) : h("span.st-thumb.is-empty", { "aria-hidden": "true" }, icon("yt", "ico lg")),
    h("div", {}, h("p.st-import-title", {}, h("span.small.muted", {}, "Latest video: "), v.title || v.id), btn, out));
}

// ---------------------------------------------------------------- boot
(async function boot() {
  const qs = new URLSearchParams(location.search);
  W.discordResult = (qs.get("discord") || "").slice(0, 20) || null;
  if (qs.has("discord") || qs.has("signed_in")) {
    qs.delete("discord"); qs.delete("signed_in");
    history.replaceState(null, "", `${location.pathname}${qs.size ? `?${qs}` : ""}${location.hash}`);
  }
  try { W.me = await getMe(); } catch { W.me = null; }
  renderHeader({ active: "/start/", me: W.me });
  document.body.append(footer());
  shell();
  W.state = { done: [], skipped: [], ...local() };
  if (W.me) {
    const before = { ...W.state };
    await refresh();
    // picked things before signing in (or offline): carry them over once
    if (before.preset && !W.state.preset) save({ preset: before.preset });
  }
  if (W.discordResult === "linked") await mark("community");
  const hash = location.hash.slice(1);
  const start = W.discordResult ? "community" : stepById(hash) ? hash : firstOpenStep();
  go(start, { replace: true, focus: !!(hash || W.discordResult || qs.size) });
  window.addEventListener("popstate", () => { const id = location.hash.slice(1); if (stepById(id) && id !== W.step) show(id); });
  window.addEventListener("hashchange", () => { const id = location.hash.slice(1); if (stepById(id) && id !== W.step) show(id); });
  registerCommands(STEPS.map((s) => ({ id: `setup:${s.id}`, group: "Go to", label: `Easy setup: ${s.nav}`, keywords: "setup onboarding start wizard", run: () => go(s.id) })));
  if (DEMO) setText(el.status, "Demo mode: nothing is saved to a server.");
})();
