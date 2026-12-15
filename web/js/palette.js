// Global command palette: ⌘K / Ctrl+K (or the Search button in the header) on every page with the shared header.
// Accessible combobox + listbox (WAI-ARIA APG pattern): focus stays in the input, ↑/↓ move the active option
// (aria-activedescendant), Enter opens it, Esc closes and focus returns to where it was. Results count is announced.
//
// Pages can add their own commands:
//   import { registerCommands } from "./palette.js";
//   const off = registerCommands([{ id: "ws-export", label: "Export MP4", group: "Workspace", keywords: "render download",
//                                   run: () => startExport() }]);
import { DEMO } from "./api.js";
import { announce, uniqueId, trapFocus, rememberFocus, isMac, setReducedMotion, siteReducedMotion, systemReducedMotion,
  topModal, scrollBehavior } from "./a11y.js";

const GROUP_ORDER = ["Go to", "Community", "Dashboard", "Actions", "Help articles"];
// shown only once you type: the Community (dashboard) sections and the help articles
const SEARCH_ONLY = new Set(["Community", "Dashboard", "Help articles"]);
const ctx = { getMe: () => undefined, logout: null, demoUrl: "/app.html?demo=1" };
const extra = new Set();
let dlg = null, input = null, list = null, status = null, empty = null, restore = null, untrap = null;
let shown = [], active = -1, help = null, helpLoading = null, statusTimer = 0, mounted = false;

export const paletteShortcutLabel = () => (isMac() ? "⌘K" : "Ctrl K");

/** Add page-specific commands. Each: { id, label, group?, hint?, keywords?, href? | run() }. Returns an unregister function. */
export function registerCommands(cmds) {
  const arr = (Array.isArray(cmds) ? cmds : [cmds]).filter((c) => c && c.label && (c.href || c.run));
  arr.forEach((c) => extra.add(c));
  if (dlg?.open) render({ keep: true });
  return () => { arr.forEach((c) => extra.delete(c)); if (dlg?.open) render({ keep: true }); };
}

function here() { return location.pathname + location.search; }

function baseCommands() {
  const me = ctx.getMe();
  const signedIn = !!me;
  const go = (label, href, keywords = "", hint = "") => ({ id: "go:" + href, group: "Go to", label, href, keywords, hint });
  const dash = (label, sec, keywords = "") => ({ id: "dash:" + sec, group: "Community", label, href: `/dashboard.html#${sec}`, keywords: "community dashboard " + keywords });
  const reduceSite = siteReducedMotion(), reduceOS = systemReducedMotion();
  const cmds = [
    go("Home", "/", "landing start how it works crowds"),
    go("Pricing", "/pricing.html", "plans cost price upgrade buy minutes"),
    go("Help center", "/help/", "faq support questions"),
    go("Help › Technical setup", "/help/technical/", "docs developer api cli obs overlay webhook integration json"),
    go("Try the demo", ctx.demoUrl, "sample free test"),
    ...(signedIn ? [
      go("Make", "/app.html", "workspace app editor upload video make chat export"),
      go("Community", "/dashboard.html", "dashboard comments queue drop page viewers"),
      go("Account", "/account/", "settings billing usage invoices minutes plan referrals export data delete"),
      go("Easy setup", "/start/", "onboarding setup start checklist first run"),
      dash("Comments", "comments", "moderation approve reject queue"),
      dash("Integrations", "integrations", "discord youtube webhook csv"),
      dash("Posts", "posts", "announce teaser"),
      dash("Drop page", "profile", "creator profile link"),
      dash("Videos", "jobs", "analyses chats"),
    ] : []),
    go("Terms of Service", "/legal/terms.html", "legal"),
    go("Privacy Policy", "/legal/privacy.html", "legal gdpr data"),
    go("Refund Policy", "/legal/refunds.html", "legal money back"),
    signedIn
      ? { id: "act:signout", group: "Actions", label: "Sign out", keywords: "log out logout", run: () => ctx.logout?.() }
      : { id: "act:signin", group: "Actions", label: "Sign in or create an account", keywords: "log in login sign up register magic link",
        href: "/login.html?next=" + encodeURIComponent(here()) },
    { id: "act:upgrade", group: "Actions", label: "See plans and upgrade", keywords: "pricing buy minutes subscribe", href: "/pricing.html" },
    { id: "act:copy", group: "Actions", label: "Copy link to this page", keywords: "share url clipboard", run: copyLink },
    {
      id: "act:motion", group: "Actions",
      label: reduceSite ? "Turn animations back on" : "Turn animations off (reduce motion)",
      hint: reduceOS ? "Your system already reduces motion" : (reduceSite ? "Currently off" : ""),
      keywords: "reduce motion animation accessibility a11y vestibular",
      run: () => {
        setReducedMotion(!reduceSite);
        announce(reduceSite ? "Animations are back on for this site." : "Animations are off for this site.");
      },
    },
    { id: "act:top", group: "Actions", label: "Back to top of page", keywords: "scroll up", run: () => {
      window.scrollTo({ top: 0, behavior: scrollBehavior() });
      document.querySelector("#main")?.focus?.({ preventScroll: true });
    } },
    { id: "act:contact", group: "Actions", label: "Contact support", keywords: "email help bug report", href: "/help/#contact" },
  ];
  if (DEMO) cmds.push({ id: "act:demo-exit", group: "Actions", label: "Exit demo mode", keywords: "leave demo real account",
    href: location.pathname + "?demo=0" });
  return cmds;
}

async function copyLink() {
  try { await navigator.clipboard.writeText(location.href); announce("Link copied to the clipboard."); }
  catch { announce("Couldn't copy automatically. The link is in the address bar.", "assertive"); }
}

// ---------------------------------------------------------------- help articles (parsed from /help/, cached)
function parseHelp(doc) {
  const out = [];
  doc.querySelectorAll(".help-sec").forEach((sec) => {
    const secTitle = sec.querySelector("h2")?.textContent.trim() || "";
    if (sec.id && secTitle) out.push({ id: "helpsec:" + sec.id, group: "Help articles", label: secTitle, hint: "Help section",
      href: "/help/#" + sec.id, keywords: "help" });
    sec.querySelectorAll(".art[id]").forEach((art) => {
      const q = art.querySelector("summary")?.textContent.trim();
      if (!q) return;
      const words = (art.querySelector(".art-body")?.textContent || "").replace(/\s+/g, " ").slice(0, 400);
      out.push({ id: "help:" + art.id, group: "Help articles", label: q, hint: secTitle, href: "/help/#" + art.id, keywords: "help " + words });
    });
  });
  return out;
}
function loadHelp() {
  if (help || helpLoading) return helpLoading;
  if (document.querySelector(".help-sec .art")) { help = parseHelp(document); return null; }
  helpLoading = fetch("/help/", { credentials: "same-origin" })
    .then((r) => (r.ok ? r.text() : ""))
    .then((html) => { help = html ? parseHelp(new DOMParser().parseFromString(html, "text/html")) : []; })
    .catch(() => { help = []; })
    .finally(() => { helpLoading = null; if (dlg?.open) render({ keep: true }); });
  return helpLoading;
}

// ---------------------------------------------------------------- search
const norm = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");
function score(cmd, terms) {
  const label = norm(cmd.label), hay = `${label} ${norm(cmd.keywords)} ${norm(cmd.group)} ${norm(cmd.hint)}`;
  let s = 0;
  for (const t of terms) {
    if (!hay.includes(t)) return -1;
    if (label.startsWith(t)) s += 6;
    else if (new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(label)) s += 4;
    else if (label.includes(t)) s += 2;
    else s += 1;
  }
  if (cmd.group === "Help articles") s -= 1; // pages and actions first on ties
  return s;
}

function results(query) {
  const terms = norm(query).trim().split(/\s+/).filter(Boolean);
  const all = [...baseCommands(), ...extra, ...(help || [])];
  if (!terms.length) return all.filter((c) => !SEARCH_ONLY.has(c.group) || c.pinned);
  return all.map((c) => [c, score(c, terms)]).filter(([, s]) => s >= 0)
    .sort((a, b) => b[1] - a[1]).slice(0, 40).map(([c]) => c);
}

// ---------------------------------------------------------------- UI
const SEARCH_SVG = '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false"><circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M13 13l4.5 4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const ARROW_SVG = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false"><path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
export const searchIcon = () => SEARCH_SVG;

function build() {
  dlg = document.createElement("dialog");
  dlg.className = "cmdk";
  dlg.setAttribute("aria-label", "Search pages, help and actions");
  const listId = uniqueId("cmdk-list"), helpId = uniqueId("cmdk-help");
  dlg.innerHTML = `
    <div class="cmdk-head">
      <span class="cmdk-ico">${SEARCH_SVG}</span>
      <input type="text" class="cmdk-input" role="combobox" aria-expanded="true" aria-autocomplete="list" aria-haspopup="listbox"
        aria-controls="${listId}" aria-describedby="${helpId}" autocomplete="off" autocapitalize="off" spellcheck="false"
        enterkeyhint="go" placeholder="Search pages, help and actions…" aria-label="Search pages, help articles and actions">
      <button type="button" class="btn ghost sm cmdk-close" aria-label="Close search, Esc"><kbd aria-hidden="true">Esc</kbd></button>
    </div>
    <div class="cmdk-body" tabindex="0"><!-- focusable, so a long result list can be scrolled from the keyboard too -->
      <div class="cmdk-list" role="listbox" id="${listId}" aria-label="Results"></div>
      <p class="cmdk-empty" hidden></p>
    </div>
    <div class="cmdk-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>Enter</kbd> open</span><span><kbd>Esc</kbd> close</span></div>
    <p class="sr-only" id="${helpId}">Use the up and down arrow keys to choose a result, then press Enter to open it.</p>
    <div class="sr-only" role="status" aria-live="polite" aria-atomic="true"></div>`;
  input = dlg.querySelector("input");
  list = dlg.querySelector('[role="listbox"]');
  empty = dlg.querySelector(".cmdk-empty");
  status = dlg.querySelector('[role="status"]');
  dlg.querySelector(".cmdk-close").addEventListener("click", () => closePalette());
  input.addEventListener("input", () => { render(); });
  input.addEventListener("keydown", onKey);
  list.addEventListener("click", (e) => {
    const opt = e.target.closest('[role="option"]');
    if (opt) choose(shown[Number(opt.dataset.i)], e);
  });
  list.addEventListener("pointermove", (e) => {
    const opt = e.target.closest('[role="option"]');
    if (opt && Number(opt.dataset.i) !== active) setActive(Number(opt.dataset.i), false);
  });
  dlg.addEventListener("close", cleanup);
  dlg.addEventListener("keydown", (e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); closePalette(); } });
  // click on the backdrop closes
  dlg.addEventListener("click", (e) => {
    if (e.target !== dlg) return;
    const r = dlg.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) closePalette();
  });
  document.body.append(dlg);
}

function render({ keep = false } = {}) {
  const q = input.value;
  const keepId = keep && active >= 0 ? shown[active]?.id : null;
  shown = results(q);
  list.replaceChildren();
  const groups = new Map();
  shown.forEach((c) => { const g = c.group || "Actions"; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(c); });
  const order = [...groups.keys()].sort((a, b) => {
    if (q.trim()) return 0; // keep relevance order of the best item per group
    const ia = GROUP_ORDER.indexOf(a), ib = GROUP_ORDER.indexOf(b);
    return (ia < 0 ? 2.5 : ia) - (ib < 0 ? 2.5 : ib);
  });
  const flat = [];
  for (const g of order) {
    const grp = document.createElement("div");
    grp.setAttribute("role", "group");
    const gid = uniqueId("cmdk-g");
    grp.setAttribute("aria-labelledby", gid);
    const head = document.createElement("div");
    head.className = "cmdk-group";
    head.id = gid;
    head.setAttribute("role", "presentation");
    head.textContent = g;
    grp.append(head);
    for (const c of groups.get(g)) {
      const i = flat.length;
      flat.push(c);
      const opt = document.createElement("div");
      opt.setAttribute("role", "option");
      opt.id = `cmdk-opt-${i}`;
      opt.className = "cmdk-opt";
      opt.dataset.i = i;
      opt.setAttribute("aria-selected", "false");
      const label = document.createElement("span");
      label.className = "cmdk-label";
      label.textContent = c.label;
      opt.append(label);
      if (c.hint) {
        const hint = document.createElement("span");
        hint.className = "cmdk-hint";
        hint.textContent = c.hint;
        opt.append(" ", hint);
      }
      const go = document.createElement("span");
      go.className = "cmdk-go";
      go.setAttribute("aria-hidden", "true");
      go.innerHTML = ARROW_SVG;
      opt.append(go);
      grp.append(opt);
    }
    list.append(grp);
  }
  shown = flat;
  list.hidden = !flat.length;
  empty.hidden = !!flat.length;
  if (!flat.length) empty.textContent = helpLoading ? "Searching help articles…" : `Nothing matches “${q.trim()}”. Try other words, or open the Help center.`;
  const kept = keepId ? flat.findIndex((c) => c.id === keepId) : -1;
  setActive(kept >= 0 ? kept : (flat.length ? 0 : -1), kept < 0);
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => {
    status.textContent = q.trim()
      ? (flat.length ? `${flat.length} result${flat.length === 1 ? "" : "s"}.` : "No results.")
      : `${flat.length} suggestions. Type to search pages, help articles and actions.`;
  }, 450);
  if (q.trim() && !help) loadHelp();
}

function setActive(i, scroll = true) {
  list.querySelector('[aria-selected="true"]')?.setAttribute("aria-selected", "false");
  active = i;
  const opt = i >= 0 ? list.querySelector(`#cmdk-opt-${i}`) : null;
  if (opt) {
    opt.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", opt.id);
    if (scroll) opt.scrollIntoView({ block: "nearest" });
  } else input.removeAttribute("aria-activedescendant");
}

function onKey(e) {
  const n = shown.length;
  if (e.key === "ArrowDown") { e.preventDefault(); if (n) setActive((active + 1) % n); }
  else if (e.key === "ArrowUp") { e.preventDefault(); if (n) setActive((active - 1 + n) % n); }
  else if (e.key === "PageDown") { e.preventDefault(); if (n) setActive(Math.min(n - 1, active + 6)); }
  else if (e.key === "PageUp") { e.preventDefault(); if (n) setActive(Math.max(0, active - 6)); }
  else if (e.key === "Enter") { e.preventDefault(); if (active >= 0) choose(shown[active], e); }
}

function choose(cmd, e) {
  if (!cmd) return;
  const newTab = cmd.href && (e?.metaKey || e?.ctrlKey);
  closePalette({ restoreFocus: !cmd.href || newTab });
  if (cmd.href) {
    if (newTab) { window.open(cmd.href, "_blank", "noopener"); return; }
    const url = new URL(cmd.href, location.href);
    if (url.pathname === location.pathname && url.search === location.search && url.hash) {
      location.hash = url.hash; // same page: hash routing (dashboard sections, help articles)
      // after the page's own hashchange handlers have run: open, scroll (instant, honours scroll-padding) and focus
      setTimeout(() => {
        const target = document.getElementById(decodeURIComponent(url.hash.slice(1)));
        if (!target) return;
        if (target.tagName === "DETAILS") target.open = true;
        target.scrollIntoView({ block: "start", behavior: "instant" });
        const focusable = target.tagName === "DETAILS" ? target.querySelector("summary") : target;
        if (!focusable.matches("a, button, summary, input, select, textarea, [tabindex]")) focusable.setAttribute("tabindex", "-1");
        focusable.focus({ preventScroll: true });
      }, 60);
      return;
    }
    location.href = cmd.href;
    return;
  }
  try { cmd.run?.(); } catch (err) { console.warn(err); }
}

export function openPalette(query = "") {
  if (!dlg) build();
  if (dlg.open) { input.focus(); return; }
  restore = rememberFocus();
  input.value = query;
  render();
  dlg.showModal();
  untrap = trapFocus(dlg);
  input.focus();
  document.querySelectorAll(".cmdk-btn").forEach((b) => b.setAttribute("aria-expanded", "true"));
  loadHelp();
}

// runs on close() and again (no-op) on the native "close" event
function cleanup() {
  untrap?.(); untrap = null;
  document.querySelectorAll(".cmdk-btn").forEach((b) => b.setAttribute("aria-expanded", "false"));
  const r = restore; restore = null; r?.();
}

export function closePalette({ restoreFocus = true } = {}) {
  if (!dlg?.open) return;
  if (!restoreFocus) restore = null;
  dlg.close();
  cleanup();
}

/** Called once by renderHeader(). options: { getMe: () => me|null|undefined, logout: fn, demoUrl } */
export function mountPalette(options = {}) {
  Object.assign(ctx, options);
  if (mounted) return;
  mounted = true;
  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.altKey || e.shiftKey || !(e.metaKey || e.ctrlKey) || (e.key || "").toLowerCase() !== "k") return;
    if (dlg?.open) { e.preventDefault(); closePalette(); return; }
    if (topModal()) return; // another dialog owns the page right now
    e.preventDefault();
    openPalette();
  });
}

/** The header trigger: "Search ⌘K". Works with mouse, touch and keyboard. */
export function paletteButton() {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "btn sm cmdk-btn";
  b.setAttribute("aria-haspopup", "dialog");
  b.setAttribute("aria-expanded", "false");
  // the name starts with the words on the button (WCAG 2.5.3): "Search" and, on wider screens, the shortcut
  b.setAttribute("aria-label", `Search, ${paletteShortcutLabel()}`);
  b.setAttribute("aria-keyshortcuts", isMac() ? "Meta+K" : "Control+K");
  b.dataset.tooltip = `Search pages, help and actions · ${paletteShortcutLabel()}`;
  b.innerHTML = `${SEARCH_SVG}<span class="cmdk-btn-label">Search</span> <kbd class="cmdk-kbd" aria-hidden="true">${paletteShortcutLabel()}</kbd>`;
  b.addEventListener("click", () => openPalette());
  return b;
}
