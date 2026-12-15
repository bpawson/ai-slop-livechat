// Small shared UI helpers: header, toasts, formatting, auth gate, and the shared accessible components.
// Components live in their own modules (a11y.js, toast.js, dialog.js, tooltip.js, palette.js) and are re-exported
// here, so pages can keep importing everything from "./ui.js".
import { api, DEMO, ApiError } from "./api.js";
import { announce, focusElement, uniqueId, systemReducedMotion } from "./a11y.js";
import { toast } from "./toast.js";
import { initTooltips } from "./tooltip.js";
import { mountPalette, paletteButton, openPalette } from "./palette.js";
import { setFieldError } from "./form-errors.js";
import { logoMark, illustration, ILLUSTRATIONS } from "./visual.js";
import { icon } from "./icons.js";
import { mountEdges } from "./edges.js";
import { wireMenu, wireDrop, fitNav } from "./header-nav.js";
import { initControls } from "./controls.js";

export { announce, prefersReducedMotion, setReducedMotion, scrollBehavior, trapFocus, focusables, focusElement, rememberFocus,
  uniqueId, visuallyHidden, topModal } from "./a11y.js";
export { toast, dismissAllToasts } from "./toast.js";
export { openDialog, confirmDialog, alertDialog, enhanceDialog, showModal } from "./dialog.js";
export { tooltip, initTooltips } from "./tooltip.js";
export { openPalette, closePalette, registerCommands, mountPalette } from "./palette.js";
// visual language: icons, illustrations, components (see /styleguide.html)
export { icon, iconMarkup, hydrateIcons, ICONS, ICON_NAMES, ICON_GROUPS } from "./icons.js";
export { logoMark, illustration, iconTile, featureCard, stepTrack, callout, statChip, badge, checklist, qrFrame, mediaFrame,
  faqVisual, chatBubble, AREAS, ILLUSTRATIONS } from "./visual.js";

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// the control kit's one script part: every slider's level-meter fill (app.css CONTROLS, js/controls.js)
initControls();

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// h("button.btn.primary", {onclick, type:"button"}, "Text", child...)
export function h(tag, attrs = {}, ...kids) {
  const [name, ...cls] = tag.split(".");
  const el = document.createElement(name || "div");
  if (cls.length) el.className = cls.join(" ");
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className += (el.className ? " " : "") + v;
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k === "style" && typeof v === "object") for (const [sk, sv] of Object.entries(v)) { if (sk.startsWith("--")) el.style.setProperty(sk, sv); else el.style[sk] = sv; }
    else if (k in el && typeof v !== "string") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}

export function toastError(e) {
  if (e?.name === "AbortError") return;
  console.warn(e);
  toast(e instanceof ApiError ? e.friendly : (e?.message || String(e)), "error", 6000);
}

export const fmtTime = (s) => {
  if (!isFinite(s)) return "0:00";
  s = Math.max(0, s);
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = Math.floor(s % 60);
  return (hh ? `${hh}:${String(mm).padStart(2, "0")}` : `${mm}`) + `:${String(ss).padStart(2, "0")}`;
};
export const fmtMin = (m) => (m >= 100 ? Math.round(m) : Math.round(m * 10) / 10).toLocaleString();
export const fmtBytes = (b) => (b > 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.round(b / 1e3)} KB`);
export const fmtDate = (ts) => ts ? new Date(ts * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "";
export const fmtAgo = (ts) => {
  const d = Date.now() / 1000 - ts;
  if (d < 60) return "just now";
  if (d < 3600) return `${Math.floor(d / 60)}m ago`;
  if (d < 86400) return `${Math.floor(d / 3600)}h ago`;
  return `${Math.floor(d / 86400)}d ago`;
};

export const PLAN_NAMES = { free: "Free", creator: "Creator", pro: "Pro" };

// ---------- header ----------
// One header on every page with the shared shell. Absolute paths: pages live at /, /legal/, /help/, /account/ ...
// Three zones: logo left · links at the true centre · actions right.
//   signed out: logo ····· Features ▾ · How it works · Pricing · Help ····· Search · Sign in · [▶ Try it free]
//   signed in:  logo ····· Make · Community · Account · Help ····· Search · minutes meter · account menu (Sign out lives there)
// Try it free (the demo on the sample clip: the site's way in, as on Home's hero) is on screen at every width.
// Phones (and any width where it doesn't fit): the links fold into one Menu, which also carries Sign in / Sign out.
export const DEMO_URL = "/app.html?demo=1&sample=1";
export const SETUP_URL = "/start/";
export const NAV_PUBLIC = [["/#how", "How it works"], ["/pricing.html", "Pricing"], ["/help/", "Help"]];
export const NAV_PRODUCT = [["/app.html", "Make"], ["/dashboard.html", "Community"], ["/account/", "Account"], ["/help/", "Help"]];
// Signed out, the centre nav opens with Features: what it does, each in its area colour (app.css VISUAL LANGUAGE), linking
// to its place on Home (#crowd, #look and #export open the hero's tabs; Home maps them, web/index.html) or in Help.
// [href, icon, area, name, one line]
export const NAV_FEATURES = [
  ["/#crowd", "crowd", "ai", "Crowds", "Eight voices, or write your own"],
  ["/#look", "palette", "look", "Looks", "How chat is drawn on your video"],
  ["/#export", "export", "export", "Exports", "MP4, green screen or Shorts"],
  ["/#community", "users", "real", "Real viewers", "Fans drop messages, you approve"],
  ["/help/#integrations-overview", "video-comments", "real", "Discord & YouTube", "Comments from /slop and YouTube"],
  ["/help/#chat-editor", "edit", "editor", "Chat editor", "Fix a line, pin one, add yours"],
];

// "/account/", "account", "/account/index.html" -> "account"; "/help/technical/" -> "help/technical"; "/" -> ""
export const pageKey = (p) => String(p || "").split(/[?#]/)[0].replace(/^\/+/, "").replace(/(^|\/)index\.html$/, "$1").replace(/\/+$/, "");
// aria-current for a nav link: "page" on its own page, "true" on a page inside its section (Help > Technical setup)
function currentFor(href, active) {
  if (!active || href.includes("#")) return null; // "/#how" is a place on Home, not Home itself
  const a = pageKey(active), k = pageKey(href);
  if (a === k) return "page";
  return k && a.startsWith(k + "/") ? "true" : null;
}

const MENU_SVG = '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false"><path d="M3 5.5h14M3 10h14M3 14.5h14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const CHEVRON_SVG = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
let currentMe; // undefined = not known yet, null = signed out (the command palette reads it)

// Last known signed-in state, so a page that has to ask the server first doesn't flash the wrong set of links.
const HINT_KEY = "slop_signed_in";
function signedInHint(value) {
  try {
    if (value === undefined) return localStorage.getItem(HINT_KEY) === "1";
    if (DEMO) return;
    if (value) localStorage.setItem(HINT_KEY, "1"); else localStorage.removeItem(HINT_KEY);
  } catch { return false; }
}

function svgEl(markup) { const t = document.createElement("template"); t.innerHTML = markup.trim(); return t.content.firstChild; }
// (the Menu, the Features disclosure and fitNav live in header-nav.js: Home's static header copy uses them too)

// Browsers honour scroll-padding for anchors but not when Tab lands on something that sits under a sticky header:
// nudge the page so the focused element is fully visible below the bar (WCAG 2.4.11 Focus Not Obscured).
let focusGuard = false;
function keepFocusClearOfHeader(bar) {
  if (focusGuard) return;
  focusGuard = true;
  document.addEventListener("focusin", (e) => {
    const t = e.target;
    if (!(t instanceof Element) || bar.contains(t) || t.closest("dialog, .toast-stack, .tip, [data-sticky]")) return;
    if (getComputedStyle(bar).position !== "sticky" && getComputedStyle(bar).position !== "fixed") return;
    // synchronous: the browser has already done its own scroll-into-view by the time focusin fires
    const r = t.getBoundingClientRect(), hb = bar.getBoundingClientRect().bottom;
    // something taller than the window below the bar can't be fully shown: a click on plain text focuses <main
    // tabindex="-1">, and scrolling to its top would throw the reader back to the top of the page
    if (r.height > innerHeight - hb) return;
    if (r.height && r.top < hb + 4 && r.bottom > -r.height) window.scrollBy({ top: r.top - hb - 16, behavior: "instant" });
  });
}

// Skip link: focus <main> without touching location.hash (the dashboard routes on the hash).
function skipLink() {
  const a = h("a.skip.skip-link", { href: "#main" }, "Skip to content");
  a.addEventListener("click", (e) => {
    const main = document.getElementById("main") || document.querySelector("main") || document.querySelector("h1");
    if (!main) return;
    e.preventDefault();
    main.scrollIntoView({ block: "start", behavior: "instant" });
    focusElement(main, { preventScroll: true });
  });
  return a;
}

// The nav's links for one state. Phone-only extras (.nav-mobile) are added by setAccount once the state is known.
// The first child is the "you are here" marker (.nav-mark): one element under the current link, tied to it by CSS
// anchor positioning, so it can slide to the new link when you change page (route carry, below).
function navLinks(nav, signedIn, active) {
  if (nav.dataset.mode === (signedIn ? "in" : "out")) return;
  nav.dataset.mode = signedIn ? "in" : "out";
  nav.replaceChildren(h("span.nav-mark", { "aria-hidden": "true" }), ...(signedIn ? [] : [featuresMenu()]),
    ...(signedIn ? NAV_PRODUCT : NAV_PUBLIC).map(([href, label]) => h("a", { href, "aria-current": currentFor(href, active) }, label)));
}

// Features (signed out): a disclosure in the centre nav (header-nav.js wireDrop). Wider screens: a panel under the bar,
// six features in two columns and a card that starts the demo; inside the Menu the same list opens in place.
// web/index.html ships a static copy of this markup: keep them in sync.
function featuresMenu() {
  const id = uniqueId("nav-features");
  const wrap = h("div.nav-drop", {},
    h("button.nav-drop-btn", { type: "button", "aria-expanded": "false", "aria-controls": id }, "Features", svgEl(CHEVRON_SVG)),
    h("div.nav-pop", { id, hidden: true },
      h("ul.nav-pop-list", { "aria-label": "Features" }, ...NAV_FEATURES.map(([href, ico, area, name, line]) =>
        h("li", {}, h(`a.nav-feat.area-${area}`, { href },
          h("span.icon-tile", {}, icon(ico)), h("span.nav-feat-name", {}, name), h("span.nav-feat-line", {}, line))))),
      h("div.nav-pop-try", {},
        h("p.nav-pop-kicker", {}, "No account, no card"),
        h("p.nav-pop-title", {}, "Try it on our sample clip"),
        h("p.nav-pop-text", {}, "Pick a crowd, watch chat react."),
        h("a.btn.primary.sm.nav-pop-cta", { href: DEMO_URL }, icon("play"), "Try it free"),
        h("a.nav-pop-more", { href: SETUP_URL }, "Set up your channel", icon("arrow-right")))));
  wireDrop(wrap);
  return wrap;
}

// ---------- route carry (app.css "ROUTE CARRY") ----------
// Cross-document view transitions: the header holds still, the marker slides to the new link, the old page falls back,
// then the new page rises. The view-transition names exist only while a carry runs (html[data-carry]): a named
// element is its own stacking context and backdrop root, which the header's glass must not be the rest of the time.
// No view transitions (Firefox, older Safari) or reduced motion: a plain cut.
const motionOff = () => systemReducedMotion() || document.documentElement.dataset.motion === "reduce";
const carrySlug = (a) => "nav-" + (new URL(a.href, location.href).pathname.replace(/\/(index\.html)?$/, "").replace(/\.html$/, "")
  .replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "home");
function carryNames(on) {
  const seen = new Set();
  for (const a of document.querySelectorAll(".topbar .nav > a:not(.nav-mobile)")) {
    const name = on ? carrySlug(a) : "";
    if (name && seen.has(name)) continue; // names must be unique, or the browser skips the whole transition
    seen.add(name);
    a.style.viewTransitionName = name;
    a.style.viewTransitionClass = on ? "nav-link" : "";
  }
  if (on) document.documentElement.dataset.carry = ""; else delete document.documentElement.dataset.carry;
}
// the old page, just before it is snapshotted / the new page, just before its first frame (pagereveal also fires on a
// back/forward cache restore, with no transition) / a page restored from that cache must not keep the names it left with
addEventListener("pageswap", (e) => { if (e.viewTransition && !motionOff()) carryNames(true); });
addEventListener("pagereveal", (e) => {
  if (!e.viewTransition || motionOff()) { carryNames(false); return; }
  carryNames(true);
  const off = () => carryNames(false); // a skipped carry rejects: handle it, or it lands in the console as an error
  e.viewTransition.finished.then(off, off);
});
addEventListener("pageshow", (e) => { if (e.persisted) carryNames(false); });

// ---------- pressable cards catch your light (app.css "catch your light") ----------
// One passive listener for the whole site: mouse and trackpad only, at most one style write per frame, only on the card
// under the pointer. Reduced motion: no tracking (the pool holds still in the middle).
let lightWired = false;
export function initCatchLight() {
  if (lightWired || !window.matchMedia) return;
  lightWired = true;
  const fine = matchMedia("(hover: hover) and (pointer: fine)"), still = matchMedia("(prefers-reduced-motion: reduce)");
  let raf = 0, last = null;
  document.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse" || !fine.matches || still.matches || document.documentElement.dataset.motion === "reduce") return;
    last = e;
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      const card = last.target instanceof Element && last.target.closest(".catch-light, .topic-tile");
      if (!card) return;
      const r = card.getBoundingClientRect();
      card.style.setProperty("--mx", `${Math.round(last.clientX - r.left)}px`);
      card.style.setProperty("--my", `${Math.round(last.clientY - r.top)}px`);
    });
  }, { passive: true });
}

export function renderHeader({ active = "", me, root = document.body } = {}) {
  queueMicrotask(mountEdges); // the chat edges between sections (js/edges.js), once this page's markup is in
  const nav = h("nav.nav", { id: "main-nav", "aria-label": "Main" });
  nav.dataset.active = active;
  navLinks(nav, me === undefined ? signedInHint() : !!me, active);
  const menu = h("button.btn.ghost.sm.menu-btn", { type: "button", "aria-expanded": "false", "aria-controls": "main-nav" },
    svgEl(MENU_SVG), h("span", {}, "Menu"));
  wireMenu(menu, nav);
  const right = h("div.topbar-right", { id: "topbar-right" });
  right.dataset.active = active;
  // three zones: logo (left) · links (centred) · one group of actions (right), see .topbar in app.css
  const bar = h("header.topbar", {},
    h("a.logo", { href: "/", "aria-label": "AI Slop Livechat home" }, logoMark(), h("span.pill", {}, "AI SLOP LIVECHAT")),
    nav, h("div.topbar-end", {}, paletteButton(), right, menu));
  root.prepend(skipLink(), ...(DEMO ? [h("div.demo-banner", { role: "region", "aria-label": "Demo mode" }, "DEMO MODE: fake backend, sample chats, nothing leaves your browser. ",
    h("a", { href: "?demo=0", style: { color: "#111" } }, "Exit demo"))] : []), bar);
  // sticky header height -> scroll-padding-top, so focused / anchored elements never end up underneath it (WCAG 2.4.11)
  const syncHeight = () => document.documentElement.style.setProperty("--header-h", `${Math.ceil(bar.getBoundingClientRect().height)}px`);
  syncHeight();
  // the bar's own size, not just window "resize": also covers zoom, emulated viewports and scrollbars coming and going
  if ("ResizeObserver" in window) new ResizeObserver(() => { syncHeight(); refitNav(); }).observe(bar);
  keepFocusClearOfHeader(bar);
  refitNav = fitNav(bar, nav, menu);
  mountPalette({ getMe: () => currentMe, logout, demoUrl: DEMO_URL });
  initTooltips();
  initCatchLight();
  autoScrollRegions();
  if (me) setAccount(me);
  else if (me === null) setAccount(null);
  else {
    if (!signedInHint()) setAccount(null); // most visitors: draw the signed-out controls now, not after a round trip
    getMe().then(setAccount, () => setAccount(null)); // page didn't say: ask the server (always-200 session check)
  }
  return bar;
}

// header-nav.js fitNav() sets this once the header is drawn: the width tiers, measured (app.css .topbar tiers)
let refitNav = () => {};

// The minutes meter: name = visible text + hidden context ("Free plan, 12 min left of video. Open your account."),
// so speech-input users can say what they see.
function meter(me) {
  const total = me.balance?.total_minutes ?? 0;
  const cap = Math.max(total, me.limits?.monthly_minutes || me.limits?.one_time_minutes || total || 1);
  const plan = PLAN_NAMES[me.plan] || me.plan || "";
  const pct = Math.min(100, (total / cap) * 100);
  return h("a.meter", { href: "/account/", "data-tooltip": `${plan} plan · ${fmtMin(total)} video minutes left · open your account` },
    h("div.lbl", {}, h("span", {}, plan, h("span.sr-only", {}, " plan, ")), h("span", {}, h("b", {}, fmtMin(total)), h("span.meter-unit", {}, " min left")), h("span.sr-only", {}, " of video. Open your account.")),
    h("div.bar", { "aria-hidden": "true" }, h("i", { style: { width: `${pct}%` } })));
}

// Account menu (wider screens; phones get the same items in the main Menu). A disclosure, not an ARIA menu: the panel
// follows the button in the DOM, so Tab walks into it; Esc / a click outside / tabbing away closes it.
function accountMenu(me, active) {
  const email = me.user?.email || "";
  const plan = PLAN_NAMES[me.plan] || me.plan || "";
  const id = uniqueId("acct-menu");
  const btn = h("button.btn.sm.acct-menu-btn", { type: "button", "aria-expanded": "false", "aria-controls": id },
    h("span.acct-menu-avatar", { "aria-hidden": "true" }, (email.trim()[0] || "?").toUpperCase()),
    h("span.sr-only", {}, "Account menu"), svgEl(CHEVRON_SVG));
  const panel = h("div.acct-menu-pop", { id, hidden: true },
    h("div.acct-menu-pop-head", {},
      h("span.acct-menu-avatar.lg", { "aria-hidden": "true" }, (email.trim()[0] || "?").toUpperCase()),
      h("div", {}, h("span.acct-menu-pop-label", {}, "Signed in as"), h("b.acct-menu-pop-email", {}, email || "your account"),
        plan ? h("span.acct-menu-pop-plan", {}, `${plan} plan`) : null)),
    h("a", { href: "/account/", "aria-current": currentFor("/account/", active) }, icon("user"), "Account & billing"),
    h("a", { href: "/pricing.html", "aria-current": currentFor("/pricing.html", active) }, icon("coins"), "Plans & pricing"),
    h("a", { href: "/help/", "aria-current": currentFor("/help/", active) }, icon("help"), "Help center"),
    h("button.acct-menu-signout", { type: "button", onclick: logout }, icon("sign-out"), "Sign out"));
  const wrap = h("div.acct-menu", {}, btn, panel);
  const set = (open, { focusButton = false } = {}) => {
    panel.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
    if (!open && focusButton) btn.focus();
  };
  btn.addEventListener("click", () => set(panel.hidden));
  wrap.addEventListener("keydown", (e) => { if (e.key === "Escape" && !panel.hidden) { e.preventDefault(); e.stopPropagation(); set(false, { focusButton: true }); } });
  wrap.addEventListener("focusout", (e) => { if (!panel.hidden && e.relatedTarget && !wrap.contains(e.relatedTarget)) set(false); });
  document.addEventListener("pointerdown", (e) => { if (!panel.hidden && !wrap.contains(e.target)) set(false); });
  return wrap;
}

export function setAccount(me) {
  refitNav(); // runs after the controls below are rendered (covers every return path)
  currentMe = me || null;
  signedInHint(!!me);
  const right = document.getElementById("topbar-right");
  const nav = document.getElementById("main-nav");
  if (!right) return;
  const active = right.dataset.active || "";
  // Same person, already rendered: only the meter changes (pages call this after an export or a purchase), so an
  // open account menu and the keyboard focus stay where they are.
  const who = me ? `in:${me.user?.email || ""}` : "out";
  if (me && right.dataset.who === who && right.querySelector(".meter")) {
    right.querySelector(".meter").replaceWith(meter(me));
    return;
  }
  right.dataset.who = who;
  right.replaceChildren();
  if (nav) { navLinks(nav, !!me, active); nav.querySelectorAll(".nav-mobile").forEach((el) => el.remove()); }
  const mobile = (href, label, cls = "") => h(`a.nav-mobile${cls}`, { href, "aria-current": currentFor(href, active) }, label);
  if (!me) {
    // phones: the bar keeps the logo, Try it free and the Menu, so Search and Sign in are in the Menu too
    nav?.append(h("button.nav-mobile.nav-search", { type: "button", onclick: searchFromMenu }, icon("search"), "Search"));
    const loginHref = "/login.html?next=" + encodeURIComponent(location.pathname + location.search);
    if (pageKey(active) !== "login.html") {
      right.append(h("a.btn.sm.ghost.signin-btn", { href: loginHref }, "Sign in"));
      nav?.append(mobile(loginHref, "Sign in"));
    }
    right.append(h("a.btn.primary.sm.try-btn", { href: DEMO_URL }, icon("play"), "Try it free"));
    return;
  }
  right.append(meter(me), accountMenu(me, active));
  nav?.append(h("button.nav-mobile.nav-signout", { type: "button", onclick: logout }, "Sign out"));
  refitNav();
}

// Search from inside the Menu: close the Menu first and leave focus on its button, so closing the search palette
// brings you back there (not to a row that is no longer on screen)
function searchFromMenu() {
  const btn = document.querySelector(".topbar .menu-btn");
  if (btn?.getAttribute("aria-expanded") === "true") btn.click();
  btn?.focus();
  openPalette();
}

export async function logout() {
  signedInHint(false);
  try { await api.logout(); } catch { /* ignore */ }
  location.href = "/login.html?signed_out=1";
}

// Returns /api/me or null when signed out. Other errors propagate.
// Asks /api/auth/session first (always 200), so a signed-out visit doesn't log a 401 in the console.
export async function getMe() {
  const s = await api.session();
  if (!s?.signed_in) return null;
  try { return await api.me(); } catch (e) {
    if (e instanceof ApiError && e.status === 401) return null;
    throw e;
  }
}

// Magic-link sign-in form (login.html, and inline wherever a signed-out visitor needs an account).
// States: form -> "check your inbox" (resend after a cooldown, tips, auto-continue once the link is clicked).
const RESEND_AFTER_S = 30;
const LINK_TTL_MIN = 15;

// Invite-only periods: POST /api/auth/magic-link answers 403 {detail, code: "signups_closed"} for an address that has
// no account and no invite. The form then offers the waitlist (POST /api/waitlist {email} -> {ok: true}).
export const isSignupsClosed = (err) => err instanceof ApiError && err.status === 403 && err.data?.code === "signups_closed";
const CLOSED_FALLBACK = "New accounts are paused for the moment. Existing accounts can still sign in.";

export async function joinWaitlist(email) {
  if (DEMO) { await new Promise((r) => setTimeout(r, 300)); return { ok: true }; }
  let res;
  try {
    res = await fetch("/api/waitlist", { method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) });
  } catch { throw new ApiError(0, "network"); }
  let data = null;
  try { data = await res.json(); } catch { /* not json */ }
  if (!res.ok) throw new ApiError(res.status, typeof data?.detail === "string" && data.detail ? data.detail : `Request failed (${res.status})`, data);
  return data || { ok: true };
}

// Where a sign-in continues. Brand-new accounts start at Easy setup unless they were on their way somewhere specific
// (a checkout, a creator page, a job). The server applies the same rule to the emailed link; /api/auth/session
// reports such an account with new_account: true.
const GENERIC_NEXT = new Set(["", "app.html", "login.html", "start"]);
export function landingAfterSignIn(next, session) {
  const plain = !/[?#]/.test(String(next || ""));
  return session?.new_account && plain && GENERIC_NEXT.has(pageKey(next)) ? SETUP_URL : next;
}

function signInError(err) {
  if (!(err instanceof ApiError)) return String(err?.message || err);
  if (err.status === 429) return "That's a lot of sign-in emails in a short time. Wait about 10 minutes, then try again. Any link we already sent still works for 15 minutes.";
  if (err.status === 503) return "Email sign-in isn't switched on on this server yet. Try the demo meanwhile.";
  if (err.status === 502) return "Our email provider didn't take the message. Try again in a minute.";
  return err.friendly;
}

export function signInForm({ next = location.pathname + location.search, title = "Sign in or create an account", compact = false } = {}) {
  const box = h("div.card.pop.signin", { style: { maxWidth: "460px", margin: "0 auto" } });
  let sentTo = "", timer = 0, poll = 0;

  function showForm(prefill = "") {
    clearInterval(timer); clearInterval(poll);
    const status = h("p.small", { role: "status", "aria-live": "polite" });
    const closed = h("div.notice.info.signin-closed", { hidden: true }); // sign-ups closed: message + waitlist button
    let closedFor = "";
    const email = h("input", { type: "email", id: "signin-email", name: "email", required: true, autocomplete: "email",
      inputmode: "email", placeholder: "you@channel.com", value: prefill, "aria-describedby": "signin-email-hint" });
    const btn = h("button.btn.primary.lg.block", { type: "submit" }, "Email me a sign-in link");
    // novalidate: our own inline, announced message replaces the browser's validation bubble (which isn't read
    // reliably and disappears); the input still carries required/type=email for autofill and assistive tech.
    const form = h("form.stack", { novalidate: true },
      h("h2", {}, title),
      compact ? h("p.muted", {}, "We email you a sign-in link. Click it and you're in, no password. New here? The same form creates your free account with 10 minutes.")
        : h("ol.signin-steps", {},
          h("li", {}, h("span", {}, h("b", {}, "Enter your email."), " New here? This creates your free account with 10 video-minutes, no card.")),
          h("li", {}, h("span", {}, h("b", {}, "Open the email we send you"), " and click the link. It works once, for 15 minutes.")),
          h("li", {}, h("span", {}, h("b", {}, "You're in."), " No password, ever. Next time, same thing."))),
      h("div.field", {}, h("label", { for: "signin-email" }, "Email"), email,
        h("span.sr-only", { id: "signin-email-hint" }, "We'll email you a one-time sign-in link.")),
      btn, status, closed,
      h("p.tiny.faint", {}, "By continuing you agree to the ", h("a", { href: "/legal/terms.html" }, "Terms"), " and ", h("a", { href: "/legal/privacy.html" }, "Privacy Policy"), ". We only email you sign-in links and important account notices."));
    const fieldError = (msg) => {
      setFieldError(email, msg);
      if (msg) { email.focus(); announce(msg, "assertive"); }
    };
    email.addEventListener("input", () => {
      if (email.getAttribute("aria-invalid") === "true" && email.checkValidity() && email.value.trim()) setFieldError(email, "");
      if (!closed.hidden && email.value.trim() !== closedFor) { closed.hidden = true; closed.replaceChildren(); } // a different address may have an account
    });
    // Not live itself: the message is announced once, and the button is the next thing after the submit button.
    function showClosed(addr, msg) {
      closedFor = addr;
      status.className = "small"; status.textContent = "";
      const text = msg && !msg.startsWith("Request failed") ? msg : CLOSED_FALLBACK;
      const note = h("p.small.waitlist-note", {});
      const join = h("button.btn.sm", { type: "button" }, icon("mail"), "Tell me when it opens");
      join.addEventListener("click", async () => {
        setBusy(join, true, "Adding you to the list…");
        note.className = "small waitlist-note"; note.textContent = "";
        try {
          await joinWaitlist(addr);
          const done = h("p.waitlist-done", { tabindex: "-1" }, h("b", {}, "You're on the list. "), "We'll email ", h("b.addr", {}, addr), " once, when new accounts open.");
          closed.className = "notice ok signin-closed";
          closed.replaceChildren(done);
          done.focus(); // the button is gone: keep the keyboard on the result
          announce(`You're on the list. We'll email ${addr} once, when new accounts open.`);
        } catch (err) {
          setBusy(join, false);
          note.className = "small waitlist-note bad-text";
          note.textContent = err instanceof ApiError ? err.friendly : "Couldn't add you just now. Try again in a minute.";
          announce(note.textContent, "assertive");
        }
      });
      closed.className = "notice info signin-closed";
      closed.replaceChildren(h("p.signin-closed-msg", {}, text),
        h("p.small.muted", {}, "Want an email the day it opens? One message, nothing else."), join, note);
      closed.hidden = false;
      announce(`${text} You can ask to be told when it opens.`, "assertive");
    }
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const addr = email.value.trim();
      if (!addr) { fieldError("Enter your email address."); return; }
      if (!email.checkValidity()) { fieldError("Enter a valid email address, like you@example.com."); return; }
      setFieldError(email, "");
      setBusy(btn, true);
      status.className = "small muted"; status.textContent = "Sending your link…";
      try {
        await api.magicLink(addr, next);
        sentTo = addr;
        showSent();
      } catch (err) {
        if (isSignupsClosed(err)) { showClosed(addr, err.message); return; }
        const msg = signInError(err);
        status.className = "notice bad"; status.textContent = msg;
        // a 4xx about the address itself belongs on the field; everything else (rate limits, outages) stays in the notice
        if (err instanceof ApiError && (err.status === 400 || err.status === 422)) fieldError(msg); else announce(msg, "assertive");
      } finally { setBusy(btn, false); }
    });
    box.replaceChildren(form);
    return email;
  }

  function showSent() {
    const status = h("p.small", { role: "status", "aria-live": "polite" });
    const resend = h("button.btn.block", { type: "button", disabled: true }, "");
    let left = RESEND_AFTER_S;
    const tick = () => {
      if (left > 0) { resend.disabled = true; resend.textContent = `Resend link (${left}s)`; left--; }
      else { resend.disabled = false; resend.textContent = "Resend link"; clearInterval(timer); }
    };
    clearInterval(timer); tick(); timer = setInterval(tick, 1000);
    resend.addEventListener("click", async () => {
      resend.disabled = true; status.className = "small muted"; status.textContent = "Sending another link…";
      try {
        await api.magicLink(sentTo, next);
        status.className = "notice ok"; status.textContent = "Sent again. Use the newest email: each link works once.";
        left = RESEND_AFTER_S * 2; clearInterval(timer); tick(); timer = setInterval(tick, 1000);
      } catch (err) { status.className = "notice bad"; status.textContent = signInError(err); resend.disabled = false; }
    });
    const heading = h("h2", { tabindex: "-1" }, "Check your inbox");
    box.replaceChildren(h("div.stack.sent-state", {},
      h("div.mail-ico", { "aria-hidden": "true" }, "✉"),
      heading,
      h("p", {}, "We sent a sign-in link to ", h("b.addr", {}, sentTo), ". Click it and you're signed in. It works once and expires in ", String(LINK_TTL_MIN), " minutes."),
      h("p.small.muted", {}, "Opened it on this device? This page continues on its own. Opened it on your phone? You'll see a Continue button there that signs that device in instead."),
      DEMO ? h("p.notice", {}, "Demo mode: no email is sent and you're already signed in to the demo. ", h("a", { href: DEMO_URL }, "Open the demo")) : null,
      h("div.row", {}, resend, h("button.btn.ghost.block", { type: "button", onclick: () => showForm(sentTo).focus() }, "Use a different email")),
      status,
      h("details.tips", {},
        h("summary", {}, "Didn't get it?"),
        h("ul", {},
          h("li", {}, "Give it a minute, then check spam, junk and the Promotions or Updates tabs. The subject is ", h("i", {}, "Your AI Slop Livechat sign-in link"), "."),
          h("li", {}, "Check the address above for typos. If it's wrong, use a different email."),
          h("li", {}, "Work and school inboxes sometimes hold links for scanning. A personal address is usually faster."),
          h("li", {}, "Resend gives you a fresh link. You can ask for 3 links per 10 minutes."),
          h("li", {}, "Still stuck? ", h("a", { href: "/help/#signin" }, "Sign-in help"), ".")))));
    heading.focus();
    // the link opens in another tab of this browser: notice the new session and carry on
    clearInterval(poll);
    const started = Date.now();
    poll = setInterval(async () => {
      if (document.hidden) return;
      if (Date.now() - started > LINK_TTL_MIN * 60e3) { clearInterval(poll); return; }
      try { const st = await api.session(); if (st?.signed_in && !DEMO) { clearInterval(poll); location.href = landingAfterSignIn(next, st); } } catch { /* offline */ }
    }, 4000);
  }

  showForm();
  return box;
}

// Site footer: the same three short columns on every page, one landmark ("Footer"), a one-line brand and the fine print.
// web/index.html ships a static copy of this markup (and of renderHeader's): keep them in sync.
export const FOOTER_COLS = [
  ["Product", [["/pricing.html", "Pricing"], ["/start/", "Easy setup"], [DEMO_URL, "Try it free"]]],
  ["Help", [["/help/", "Help center"], ["/help/technical/", "Technical setup"], ["/help/#contact", "Contact"]]],
  ["Legal", [["/legal/terms.html", "Terms"], ["/legal/privacy.html", "Privacy"], ["/legal/refunds.html", "Refunds"]]],
];

export function footer() {
  const here = pageKey(location.pathname);
  queueMicrotask(mountEdges); // the footer's own edge, once the caller has appended it
  return h("footer.footer.site-footer", {},
    h("div.foot-brand", {},
      h("a.logo", { href: "/", "aria-label": "AI Slop Livechat home" }, logoMark(), h("span.pill", {}, "AI SLOP LIVECHAT")),
      h("p", {}, "Openly-AI live chat for videos that were never live.")),
    h("nav.foot-nav", { "aria-label": "Footer" },
      ...FOOTER_COLS.map(([title, links]) => {
        const hid = uniqueId("foot-h");
        return h("div.foot-col", {},
          h("h2.foot-h", { id: hid }, title),
          h("ul", { "aria-labelledby": hid }, ...links.map(([href, label]) =>
            h("li", {}, h("a", { href, "aria-current": !href.includes("#") && !href.includes("?") && pageKey(href) === here ? "page" : null }, label)))));
      })),
    h("p.foot-fine", {}, h("span", {}, `© ${new Date().getFullYear()} AI Slop Livechat`),
      h("span", {}, "Every chat it makes is labelled AI."),
      h("span", {}, "Not affiliated with YouTube, Twitch or Discord.")));
}

// keyboard-friendly tabs: [role=tablist] with [role=tab][aria-controls]
export function initTabs(list, onChange) {
  const tabs = $$('[role="tab"]', list);
  const select = (tab, focus = false) => {
    tabs.forEach((t) => {
      const on = t === tab;
      t.setAttribute("aria-selected", on); t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
    });
    if (focus) tab.focus();
    onChange?.(tab);
  };
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => select(t));
    t.addEventListener("keydown", (e) => {
      const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (d) { e.preventDefault(); select(tabs[(i + d + tabs.length) % tabs.length], true); }
      if (e.key === "Home") { e.preventDefault(); select(tabs[0], true); }
      if (e.key === "End") { e.preventDefault(); select(tabs.at(-1), true); }
    });
  });
  select(tabs.find((t) => t.getAttribute("aria-selected") === "true") || tabs[0]);
  return { select: (id) => select(tabs.find((t) => t.id === id)) };
}

export function store(key, val) {
  try {
    if (val === undefined) return JSON.parse(localStorage.getItem(key));
    localStorage.setItem(key, JSON.stringify(val));
  } catch { return undefined; }
}

export async function startCheckout(price, btn) {
  if (btn) btn.disabled = true;
  try {
    const { url } = await api.checkout(price);
    location.href = url;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) { location.href = "/login.html?next=" + encodeURIComponent("/pricing.html"); return; }
    toastError(e);
  } finally { if (btn) btn.disabled = false; }
}

export async function openPortal(btn) {
  if (btn) btn.disabled = true;
  try { const { url } = await api.portal(); location.href = url; } catch (e) { toastError(e); } finally { if (btn) btn.disabled = false; }
}

// ---------- small shared components ----------

/** Copy text to the clipboard. Falls back to a hidden textarea + execCommand for old / insecure contexts. */
export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* permission denied: try the fallback */ }
  const ta = h("textarea", { readonly: true, "aria-hidden": "true", tabindex: "-1", style: { position: "fixed", top: "-1000px", opacity: "0" } });
  ta.value = text;
  const back = document.activeElement;
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  ta.remove();
  back?.focus?.({ preventScroll: true });
  return ok;
}

/**
 * Copy button with visible + announced feedback. text: string or () => string.
 * Optional `source`: an <input>/<textarea> to select when copying fails, so the visitor can press Ctrl/⌘+C.
 */
export function copyButton(text, { label = "Copy", copiedLabel = "Copied", className = "btn sm", source = null, ariaLabel = null } = {}) {
  const lbl = h("span.copy-lbl", {}, label);
  const btn = h(`button.${className.trim().split(/\s+/).join(".")}.copy-btn`, { type: "button", "aria-label": ariaLabel || null },
    h("span.copy-ico", { "aria-hidden": "true" }), lbl);
  let t = 0;
  btn.addEventListener("click", async () => {
    const value = typeof text === "function" ? text() : text;
    const ok = await copyText(String(value ?? ""));
    clearTimeout(t);
    if (ok) {
      btn.classList.add("is-copied"); lbl.textContent = copiedLabel;
      announce(`${copiedLabel} to the clipboard.`);
      t = setTimeout(() => { btn.classList.remove("is-copied"); lbl.textContent = label; }, 2000);
    } else {
      if (source) { source.focus(); source.select?.(); }
      const key = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘+C" : "Ctrl+C";
      toast(source ? `Couldn't copy automatically. The text is selected: press ${key}.` : "Couldn't copy automatically. Select the text and copy it.", "warn");
    }
  });
  return btn;
}

// ---------- one shape per job: Slop in a well for every "nothing here", Slop typing for every wait ----------
// Slop's face says which empty it is, one face per meaning. A face is one of these words or any illustration name.
export const EMPTY_FACES = {
  "nothing-yet": "empty-chat",       // nothing here yet: make one
  "no-results": "mascot-curious",    // a search or filter found nothing
  "all-done": "mascot-celebrate",    // nothing left to do
  "could-not-load": "mascot-lost",   // it failed: say so, offer Try again
};

/**
 * Nothing here: Slop in a well, one bold line, one muted line, at most one action.
 *   emptyState({ face: "no-results", title: "No articles match “zzzz”", body: "Try fewer words.", action: btn })
 * face: "nothing-yet" (default) | "no-results" | "all-done" | "could-not-load" | an illustration name | null (no art).
 * body: a string, or a Node (a fragment with a link, say). action: a Node or an array of Nodes. page: true = 200px Slop
 * for a whole-page empty (128px in a card). compact: a tighter well for small panels. `art` is accepted for `face`.
 */
export function emptyState({ face, art, title = "", body = "", action = null, page = false, compact = false } = {}) {
  const pick = face === undefined ? (art === undefined ? "nothing-yet" : art) : face;
  const name = pick ? (EMPTY_FACES[pick] || pick) : null;
  let bodyEl = null;
  if (body instanceof Element) { body.classList.add("empty-body"); bodyEl = body; }
  else if (body) bodyEl = h("p.empty-body", {}, body);
  return h(`div.empty-state${page ? ".page" : ""}${compact ? ".compact" : ""}`, {},
    name && ILLUSTRATIONS[name] ? illustration(name, { decorative: true, className: "empty-art" }) : null,
    title ? h("p.empty-title", {}, title) : null,
    bodyEl,
    action ? h("div.empty-actions", {}, action) : null);
}

/**
 * A wait: "Slop is typing" (Slop's slime chat bubble with the typing dots, the words beside it). One live region; the
 * words are what a screen reader hears, the bubble is hidden from it.
 *   host.replaceChildren(slopTyping("Loading your videos…", { block: true }))
 * block: true centres it with room around it (a whole panel waiting); inline otherwise (a line in a card).
 */
export function slopTyping(label = "Loading…", { block = false } = {}) {
  return h(`div.slop-typing${block ? ".block" : ""}`, { role: "status" },
    h("span.typing-bubble", { "aria-hidden": "true" }, h("span.typing-dots", {}, h("i"), h("i"), h("i"))),
    h("span.typing-label", {}, label));
}
export { slopTyping as loading };

/** Loading placeholder: `lines` shimmering text bars (+ optional block). Hidden from screen readers; says "Loading…" instead. */
export function skeleton({ lines = 3, block = false, label = "Loading…" } = {}) {
  const el = h("div.skeleton-group", { role: "status" }, h("span.sr-only", {}, label),
    block ? h("div.skeleton.skeleton-block", { "aria-hidden": "true" }) : null,
    ...Array.from({ length: lines }, () => h("div.skeleton.skeleton-text", { "aria-hidden": "true" })));
  return el;
}

/** Busy state for a button (spinner, aria-busy, disabled) while `work` runs. Returns work's result. */
export async function withBusy(btn, work, { label } = {}) {
  setBusy(btn, true, label);
  try { return await work(); } finally { setBusy(btn, false); }
}
export function setBusy(btn, busy, label) {
  if (!btn) return;
  btn.classList.toggle("is-loading", !!busy);
  if (busy) {
    btn.setAttribute("aria-busy", "true");
    btn.dataset.wasDisabled = btn.disabled ? "1" : "";
    btn.disabled = true;
    if (label) announce(label);
  } else {
    btn.removeAttribute("aria-busy");
    btn.disabled = btn.dataset.wasDisabled === "1";
    delete btn.dataset.wasDisabled;
  }
}

/**
 * Horizontally scrolling wrappers (.table-wrap, [data-scroll-region]) that actually overflow become keyboard-scrollable
 * regions: tabindex=0, role=region and a name (table caption or nearest heading) (WCAG 2.1.1 / axe scrollable-region-focusable).
 * Runs on load and resize for pages with the shared header; call it again after rendering a wide table.
 */
export function enhanceScrollRegions(root = document) {
  for (const el of root.querySelectorAll(".table-wrap, [data-scroll-region]")) {
    const overflows = el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1 && getComputedStyle(el).overflowY !== "visible";
    if (overflows && !el.querySelector("a, button, input, select, textarea, [tabindex]")) {
      const set = new Set((el.dataset.autoRegion || "").split(" ").filter(Boolean));
      if (!el.hasAttribute("tabindex")) { el.tabIndex = 0; set.add("tabindex"); }
      if (!el.hasAttribute("role")) { el.setAttribute("role", "region"); set.add("role"); }
      if (!el.hasAttribute("aria-label") && !el.hasAttribute("aria-labelledby")) {
        set.add("aria-label");
        const cap = el.querySelector("caption")?.textContent.trim();
        let head = null;
        for (let n = el; n && !head; n = n.parentElement) {
          let sib = n.previousElementSibling;
          while (sib && !head) { head = sib.matches("h1,h2,h3,h4") ? sib : sib.querySelector?.("h1,h2,h3,h4"); sib = sib.previousElementSibling; }
          if (n.matches?.("section, article, .card, main")) break;
        }
        el.setAttribute("aria-label", `${cap || head?.textContent.trim() || "Table"} (scrolls sideways)`);
      }
      if (set.size) el.dataset.autoRegion = [...set].join(" ");
    } else if (el.dataset.autoRegion && !overflows) {
      el.dataset.autoRegion.split(" ").forEach((a) => el.removeAttribute(a));
      delete el.dataset.autoRegion;
    }
  }
}
let regionsWired = false;
function autoScrollRegions() {
  if (regionsWired) return;
  regionsWired = true;
  const run = () => enhanceScrollRegions();
  if (document.readyState === "complete") setTimeout(run, 0); else window.addEventListener("load", run, { once: true });
  let t = 0;
  window.addEventListener("resize", () => { clearTimeout(t); t = setTimeout(run, 200); });
}
