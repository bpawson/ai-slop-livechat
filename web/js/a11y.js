// Shared accessibility plumbing: screen-reader announcements, focus helpers and the site-wide
// "reduce motion" preference. No dependencies, so every other shared module (toast, dialog, palette, ui) can use it.

const MOTION_KEY = "slop_motion"; // "reduce" | "auto"

// ---------------------------------------------------------------- reduced motion
// The OS setting (prefers-reduced-motion) always wins; on top of it a visitor can switch motion off for this site
// from the command palette. CSS reads :root[data-motion="reduce"]; scripts call prefersReducedMotion().
function readMotionPref() {
  try { return localStorage.getItem(MOTION_KEY) === "reduce"; } catch { return false; }
}
function applyMotionPref(reduce) {
  const root = document.documentElement;
  if (reduce) root.dataset.motion = "reduce"; else delete root.dataset.motion;
}
applyMotionPref(readMotionPref());

export function systemReducedMotion() {
  try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; }
}
export function prefersReducedMotion() { return systemReducedMotion() || readMotionPref(); }
export function siteReducedMotion() { return readMotionPref(); }
export function setReducedMotion(reduce) {
  try { localStorage.setItem(MOTION_KEY, reduce ? "reduce" : "auto"); } catch { /* private mode: this page only */ }
  applyMotionPref(reduce);
  document.dispatchEvent(new CustomEvent("slop:motion", { detail: { reduce: prefersReducedMotion() } }));
}
export const scrollBehavior = () => (prefersReducedMotion() ? "auto" : "smooth");

// ---------------------------------------------------------------- live regions
// Two persistent, visually hidden regions (polite + assertive). They exist before any message is written, which
// is what makes screen readers actually read the change. While a modal <dialog> is open everything outside it is
// inert (and silent), so messages are routed to a pair of regions inside that dialog instead.
function makeRegions(host) {
  const polite = document.createElement("div");
  polite.className = "sr-only a11y-live";
  polite.setAttribute("role", "status");
  polite.setAttribute("aria-live", "polite");
  polite.setAttribute("aria-atomic", "true");
  const assertive = document.createElement("div");
  assertive.className = "sr-only a11y-live";
  assertive.setAttribute("role", "alert");
  assertive.setAttribute("aria-live", "assertive");
  assertive.setAttribute("aria-atomic", "true");
  host.append(polite, assertive);
  return { polite, assertive };
}
let bodyRegions = null;
const dialogRegions = new WeakMap();
function ensureBodyRegions() {
  if (bodyRegions?.polite.isConnected) return bodyRegions;
  if (!document.body) return null;
  bodyRegions = makeRegions(document.body);
  bodyRegions.polite.id = "a11y-live-polite";
  bodyRegions.assertive.id = "a11y-live-assertive";
  return bodyRegions;
}
if (document.body) ensureBodyRegions();
else document.addEventListener("DOMContentLoaded", ensureBodyRegions, { once: true });

// The open modal dialog that currently owns the accessibility tree (the most recently opened one), or null.
export function topModal() {
  const open = [...document.querySelectorAll("dialog[open]")].filter((d) => {
    try { return d.matches(":modal"); } catch { return false; }
  });
  return open.at(-1) || null;
}

/** Element that live regions / floating UI should live in right now: the top modal dialog, else <body>. */
export function liveHost() { return topModal() || document.body; }

function regionsFor(host) {
  if (host === document.body) return ensureBodyRegions();
  let r = dialogRegions.get(host);
  if (!r || !r.polite.isConnected) { r = makeRegions(host); dialogRegions.set(host, r); r.fresh = true; }
  return r;
}

const timers = new WeakMap();
/**
 * Read a short status message to screen-reader users without moving focus.
 * announce("Saved") · announce("Upload failed", "assertive") · announce(msg, { assertive: true })
 */
export function announce(message, politeness = "polite") {
  const text = typeof message === "string" ? message : message?.textContent || String(message ?? "");
  if (!text.trim()) return;
  const assertive = politeness === "assertive" || politeness?.assertive === true;
  const r = regionsFor(liveHost());
  if (!r) return;
  const el = assertive ? r.assertive : r.polite;
  // a region created just now needs a moment in the accessibility tree before it speaks
  const delay = r.fresh ? 150 : 40;
  r.fresh = false;
  clearTimeout(timers.get(el));
  el.textContent = "";
  timers.set(el, setTimeout(() => {
    el.textContent = text;
    // clear later so the same message can be announced again and the virtual cursor doesn't trip over it
    timers.set(el, setTimeout(() => { el.textContent = ""; }, 7000));
  }, delay));
}

// ---------------------------------------------------------------- focus helpers
const FOCUSABLE = [
  "a[href]", "area[href]", "button:not([disabled])", "input:not([disabled]):not([type=hidden])", "select:not([disabled])",
  "textarea:not([disabled])", "iframe", "audio[controls]", "video[controls]", "summary", "[contenteditable]:not([contenteditable=false])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

/** Visible, tabbable elements inside root, in DOM order. */
export function focusables(root) {
  return [...root.querySelectorAll(FOCUSABLE)].filter((el) => {
    if (el.closest("[inert]") || el.closest("[hidden]")) return false;
    if (el.tabIndex < 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 || r.height > 0 || el.getClientRects().length > 0;
  });
}

/**
 * Keep Tab / Shift+Tab cycling inside `root` (native modal dialogs already make the page inert; this also stops
 * focus escaping to the browser chrome, so the order feels the same everywhere). Returns a function that removes it.
 */
export function trapFocus(root) {
  const onKey = (e) => {
    if (e.key !== "Tab") return;
    const items = focusables(root);
    if (!items.length) { e.preventDefault(); return; }
    const first = items[0], last = items.at(-1);
    const active = root.getRootNode().activeElement;
    if (e.shiftKey && (active === first || !root.contains(active))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (active === last || !root.contains(active))) { e.preventDefault(); first.focus(); }
  };
  root.addEventListener("keydown", onKey);
  return () => root.removeEventListener("keydown", onKey);
}

/** Focus el, making it programmatically focusable first if needed (headings, regions, <main>). */
export function focusElement(el, { preventScroll = false } = {}) {
  if (!el) return;
  if (!el.matches(FOCUSABLE) && !el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
  el.focus({ preventScroll });
}

/** Remember what has focus now; call the returned function to put it back (if it's still on the page). */
export function rememberFocus() {
  const back = document.activeElement;
  return () => { if (back && back !== document.body && back.isConnected && typeof back.focus === "function") back.focus(); };
}

// ---------------------------------------------------------------- misc
let uid = 0;
/** Unique id for aria-labelledby / aria-describedby wiring. */
export const uniqueId = (prefix = "ui") => `${prefix}-${Date.now().toString(36)}-${(++uid).toString(36)}`;

/** A visually hidden span (read by screen readers, not shown). */
export function visuallyHidden(text) {
  const s = document.createElement("span");
  s.className = "sr-only";
  s.textContent = text;
  return s;
}

export const isMac = () => /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent || "");
